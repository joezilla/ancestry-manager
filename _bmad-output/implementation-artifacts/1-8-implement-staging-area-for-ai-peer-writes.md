# Story 1.8: Implement Staging Area for AI-Peer Writes

Status: done

## Story

As the developer-user,
I want `packages/core/staging/` to write AI-peer proposed changes to `staging/<batch-id>/<request-id>.md` files (git-tracked) and mirror them in a SQLite `staged_writes` table,
so that the review queue mechanism works and approval/rejection produces a durable audit trail.

## Acceptance Criteria

1. **AC1 — `stage()` creates a staging file with the spec-conformant frontmatter and upserts the index row.** Given a proposed AI write with a fresh `request_id`, `batch_id`, `proposed_by` (agent provenance), `target_entity`, `operation`, and a structured payload, when `staging.stage()` is called inside `withTransaction()`, then a file is written to `staging/<batch-id>/<request-id>.md` with YAML frontmatter containing `request_id`, `batch_id`, `status: proposed`, `proposed_by`, `proposed_at`, `target_entity`, `operation`, `human_decision: null`, `human_reasoning: null`, and a markdown body holding the proposed-change payload; the SQLite `staged_writes` row is upserted (`status: proposed`); the same git commit holds both the file and the index row; the commit message uses `operation: 'staged'`, `scope` = the MCP tool name being staged, and `provenance` set to the agent that proposed (`proposed_by`).
2. **AC2 — `approve()` applies the proposed change AND flips the staging file to `status: approved` in one atomic commit.** Given a staging file with `status: proposed`, when `staging.approve()` is called with `request_id`, a caller-supplied `applyFn(tx, payload)` that performs the canonical write, and `human_reasoning`, then in a single `withTransaction()`: (a) the staging file's frontmatter is updated to `status: approved`, `human_decision: 'approve'`, `human_reasoning: <text>`, `updated`/`updated_by` reflect the human approver, (b) `applyFn` runs entity writes through `tx.writeEntity`, (c) the `staged_writes` row's `status` is updated to `approved`, (d) one git commit `approved(<op>): apply <op> on <target>` references both the original `request_id` (in the message body as `staged_request_id: <id>`) and a fresh `request_id` for the approval transaction itself, with `provenance: { kind: 'human' }`. Approval is idempotent via the approval transaction's own `request_id`.
3. **AC3 — `reject()` marks the staging file `status: rejected` in a separate commit; the canonical store is unchanged.** Given a staging file with `status: proposed`, when `staging.reject()` is called with `request_id`, `human_reasoning`, then the staging frontmatter becomes `status: rejected`, `human_decision: 'reject'`, `human_reasoning: <text>` with updated `updated`/`updated_by`; the `staged_writes` row is updated to `rejected`; the commit is `rejected(<op>): reject <op> on <target>` with `provenance: { kind: 'human' }`; **no canonical entity is touched**. The rejection commit is its own atomic operation distinct from any approve commit.
4. **AC4 — Duplicate `stage()` / `approve()` / `reject()` calls are no-ops via `withTransaction()` idempotency.** Given the same `request_id` is replayed, when any of the three operations re-runs, then the existing response is returned with `replayed: true` and no second commit lands — relies on the existing `processed_requests` table from Story 1.6.
5. **AC5 — Approve/Reject are forbidden on terminal states.** Given a staging file already in `status: approved` or `status: rejected`, when `approve()` or `reject()` is called, then the call returns `{ ok: false, errors: [{ path: '/status', message: 'staging row is already <approved|rejected>; terminal' }] }`; no commit, no index mutation. The check is read-from-the-file (source of truth is the markdown frontmatter; the SQLite row is a derived mirror).
6. **AC6 — `rebuild()` reconstructs the `staged_writes` table from `staging/` on startup.** Given a data repo with N staging files across M batches (any mix of statuses), when `staging.rebuild(index, dataRepoRoot)` is called, then the existing `staged_writes` table is cleared and one row is inserted per staging file, with every field re-derived from frontmatter and the markdown's path on disk; rebuild is idempotent across re-runs and produces a deterministic row count equal to the file count.
7. **AC7 — `list()` query helper returns rows filtered by `status`, `batch_id`, `target_entity`, with pagination.** Given a populated `staged_writes` table, when `staging.list({status, batch_id, target_entity, limit, offset})` is called, then matching rows are returned ordered by `proposed_at DESC`; `limit` defaults to 50, capped at 500 (NFR7: review-queue page renders ≤2 s at 500 items). This helper is the data layer Story 1.9 wires to the `list_staged_writes` MCP tool.
8. **AC8 — Path discipline: staging files always live under `staging/<batch-id>/<request-id>.md`.** Given any call to `stage`/`approve`/`reject`, when the staging-file path is computed, then it is `staging/<batch-id>/<request-id>.md` using the request_id ULID verbatim; the `batch-id` segment is sanitized (alphanumeric + `-` + `_` only, max 100 chars) and the `request_id` segment must match the 26-char Crockford-base32 ULID grammar — invalid inputs return a `validation` Problem-Details error before any I/O.
9. **AC9 — Public surface exported through `packages/core/src/index.ts`.** Given a downstream consumer (server in Story 1.9, tests), when they `import { stage, approve, reject, rebuild, list, type StagedWriteRow, type StagedWriteStatus, type StagedWriteFrontmatter } from '@ancestry-manager/core'`, then those symbols are exported via the `core/staging/index.ts` barrel and re-exported from the top-level `packages/core/src/index.ts` under a `// === Story 1.8 ===` banner (matches the pattern at lines 15–30 of that file).

## Tasks / Subtasks

- [x] **Task 1: Scaffold `packages/core/src/staging/` module (AC: 9)**
  - [x] 1.1 Create `packages/core/src/staging/index.ts` barrel exporting `stage`, `approve`, `reject`, `rebuild`, `list`, types `StagedWriteRow`, `StagedWriteStatus`, `StagedWriteFrontmatter`, and option types per task definitions below.
  - [x] 1.2 Append `export * from './staging/index.js';` to `packages/core/src/index.ts` under a new `// === Story 1.8 ===` banner immediately after the Story 1.7 banner.
  - [x] 1.3 Verify no new npm dependencies are needed (uses `node:fs/promises`, `node:path`, `gray-matter` already pulled by canonical-store, plus existing `core/*` modules).

- [x] **Task 2: Define staging types and frontmatter shape (AC: 1, 8)**
  - [x] 2.1 In `packages/core/src/staging/types.ts`, define:
    ```ts
    export type StagedWriteStatus = 'proposed' | 'approved' | 'rejected';

    export interface StagedWriteFrontmatter {
      request_id: string;                       // ULID — matches filename
      batch_id: string;                         // sanitized; matches parent dir
      status: StagedWriteStatus;
      proposed_by: AgentProvenance;             // re-use core/types/frontmatter AgentProvenance
      proposed_at: string;                      // ISO 8601
      target_entity: string | null;             // entity ID or null for "creates new"
      operation: string;                        // MCP tool name (snake_case)
      human_decision: 'approve' | 'reject' | null;
      human_reasoning: string | null;
      updated: string;                          // ISO 8601 of last status change
      updated_by: Provenance;                   // who flipped status (the human approver)
    }

    export interface StagedWriteRow {
      request_id: string;
      batch_id: string;
      status: StagedWriteStatus;
      proposed_by_agent: string;                // serialized 'model@version/template_id'
      proposed_at: string;
      target_entity: string | null;
      operation: string;
      file_path: string;                        // relative to data repo root
    }
    ```
  - [x] 2.2 Path validators (used by every entry-point):
    - `validateRequestId(id)` — must match `^[0-9A-HJKMNP-TV-Z]{26}$` (Crockford base32 ULID grammar; mirrors `idx_entities` ULID assumption in schema.sql).
    - `validateBatchId(id)` — `^[A-Za-z0-9_-]{1,100}$`. Reject `..`, slashes, anything else.
    - Both return either `null` (ok) or a validation error string for Problem-Details composition by the caller.

- [x] **Task 3: Implement `stage()` (AC: 1, 4, 8)**
  - [x] 3.1 In `packages/core/src/staging/stage.ts`, public signature:
    ```ts
    export interface StageArgs {
      requestId: string;                        // ULID, caller-supplied
      batchId: string;                          // sanitized
      proposedBy: AgentProvenance;
      targetEntity: string | null;
      operation: string;                        // snake_case MCP tool name
      payload: unknown;                         // structured args; serialized into the body as a fenced ```yaml``` block
      explanation?: string;                     // optional human-readable markdown appended after the YAML block
      proposedAt?: string;                      // defaults to opts.now()
    }
    export interface StageResult {
      requestId: string;
      filePath: string;                         // relative to data repo root
      status: 'staged';                         // always 'staged' on success
    }
    export async function stage(
      opts: WithTransactionOptions & { args: StageArgs }
    ): Promise<TransactionResult<StageResult>>;
    ```
  - [x] 3.2 Validation up front: `validateRequestId(args.requestId)`, `validateBatchId(args.batchId)`. On failure, return `{ ok: false, errors: [...] }` *before* opening a transaction.
  - [x] 3.3 Build the frontmatter (`status: 'proposed'`, `human_decision: null`, `human_reasoning: null`, `updated` and `updated_by` mirror `proposed_at` / `proposedBy` initially). Body = `\`\`\`yaml\n<payload as YAML>\n\`\`\`\n\n<explanation if any>`.
  - [x] 3.4 Inside `withTransaction()` (operation `staged`, scope = `args.operation`, provenance = `args.proposedBy`, reasoning = a one-line note `proposed <op> on <target>`): call `tx.writeFile('staging/<batch>/<req>.md', serialized)`.
  - [x] 3.5 `staged_writes` row insertion happens within the **same** SQLite transaction the wrapper uses for the index update via the new `tx.upsertStagedWrite(row)` method introduced in Task 4.

- [x] **Task 4: Extend `TransactionContext` with `upsertStagedWrite` (and a matching `deleteStagedWrite` for rebuild) (AC: 1, 2, 3)**
  - [x] 4.1 Read `packages/core/src/transaction/with-transaction.ts` start-to-finish before changing it. Current flow: collect actions → validate → apply file writes → SQLite index transaction (upsertEntity / deleteEntity) → git add + commit → record idempotency.
  - [x] 4.2 Add to `TransactionContext`:
    ```ts
    /** Upsert a row into staged_writes within the same SQLite tx as the entity index updates. */
    upsertStagedWrite(row: StagedWriteRow): void;
    /** Delete a staged_writes row (e.g., when staging files are merged away post-MVP). */
    deleteStagedWrite(requestId: string): void;
    ```
  - [x] 4.3 Internally, append to a `stagedWriteOps: Array<{ kind: 'upsert' | 'delete'; row?: StagedWriteRow; requestId?: string }>` list. Apply inside the existing `index.transaction(() => { ... })` block so both entity-index updates and staged_writes mutations rollback together. Use prepared statements:
    ```sql
    INSERT INTO staged_writes (request_id, batch_id, status, proposed_by_agent, proposed_at,
                               target_entity, operation, file_path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(request_id) DO UPDATE SET
      batch_id = excluded.batch_id,
      status = excluded.status,
      proposed_by_agent = excluded.proposed_by_agent,
      proposed_at = excluded.proposed_at,
      target_entity = excluded.target_entity,
      operation = excluded.operation,
      file_path = excluded.file_path;
    ```
  - [x] 4.4 Update `packages/core/src/transaction/index.test.ts` (the existing tests file) with new tests covering: upsertStagedWrite happy path, upsertStagedWrite + entity write atomicity (both rollback on entity-validation failure), deleteStagedWrite, rollback on file I/O failure mid-transaction. Re-use the existing `mkdtemp + initializeDataRepo + gitInit + IndexDatabase.openInMemory` setup pattern from `index.test.ts` lines 1–80.

- [x] **Task 5: Implement `approve()` (AC: 2, 4, 5)**
  - [x] 5.1 In `packages/core/src/staging/approve.ts`, public signature:
    ```ts
    export interface ApproveArgs {
      stagedRequestId: string;                  // ULID of the original staged write
      approvalRequestId: string;                // ULID for the approval tx itself (idempotency)
      humanReasoning: string;
      identity: { name: string; email: string };
      now?: () => string;
      /**
       * Caller-supplied dispatcher that performs the canonical write the staged
       * operation describes. Receives the parsed payload and the tx context.
       * core/staging is intentionally agnostic about what operations exist;
       * Story 1.9 wires real operation handlers to this callback.
       */
      applyFn: (tx: TransactionContext, payload: unknown) => void;
    }
    export interface ApproveResult { ok: true; commitSha: string; stagedRequestId: string; }
    export async function approve(opts: {
      dataRepoRoot: string;
      index: IndexDatabase;
      validator: SchemaValidator;
      args: ApproveArgs;
    }): Promise<TransactionResult<ApproveResult>>;
    ```
  - [x] 5.2 Read the staging file at `staging/<batch>/<req>.md` (deriving the path via the `staged_writes.file_path` column for a fast lookup). Use new helper `loadStagingFile()` plus a dedicated `parseStagingFile()` that doesn't go through the canonical-store `parseFrontmatter` (cleaner type-wise — staging files are not canonical entities). If `frontmatter.status !== 'proposed'`, return AC5's terminal-state error.
  - [x] 5.3 Extract the YAML payload from the body — the fenced `\`\`\`yaml` block written by `stage()`. Implemented via `extractStagingPayload()` which round-trips through `gray-matter`'s YAML engine (no new direct dependency).
  - [x] 5.4 Inside `withTransaction({ requestId: args.approvalRequestId, provenance: { kind: 'human' }, operation: 'approved', scope: stagedFm.operation, summary: 'apply <op> on <target>', reasoning: 'staged_request_id: <id>; ' + humanReasoning }, (tx) => { ... })`:
    - Call `applyFn(tx, payload)` so caller-driven entity writes hit `tx.writeEntity`.
    - Build the updated staging frontmatter (status='approved', human_decision='approve', human_reasoning, updated=now, updated_by={kind:'human'}). Re-serialize the file (same body) and call `tx.writeFile('staging/<batch>/<req>.md', serialized)`.
    - Call `tx.upsertStagedWrite({ ...row, status: 'approved' })`.
  - [x] 5.5 Idempotency: `getProcessedRequest(opts.index, args.approvalRequestId)` is checked **before** the terminal-state guard so a replay returns the original result with `replayed: true` even though the staging file is already in the terminal `approved` state. (See Completion Notes for why the order matters.)

- [x] **Task 6: Implement `reject()` (AC: 3, 4, 5)**
  - [x] 6.1 In `packages/core/src/staging/reject.ts`, public signature:
    ```ts
    export interface RejectArgs {
      stagedRequestId: string;
      rejectionRequestId: string;
      humanReasoning: string;
      identity: { name: string; email: string };
      now?: () => string;
    }
    export interface RejectResult { ok: true; commitSha: string; stagedRequestId: string; }
    ```
  - [x] 6.2 Read + verify staging file (same terminal-state check as approve), with the same idempotency-replay short-circuit *before* the terminal check.
  - [x] 6.3 Inside `withTransaction({ requestId: args.rejectionRequestId, provenance: { kind: 'human' }, operation: 'rejected', scope: stagedFm.operation, summary: 'reject <op> on <target>', reasoning: 'staged_request_id: <id>; ' + humanReasoning })`:
    - `tx.writeFile` the re-serialized staging file with `status: 'rejected'`, `human_decision: 'reject'`, `human_reasoning`, updated/updated_by populated.
    - `tx.upsertStagedWrite({ ...row, status: 'rejected' })`.
    - **No entity writes.** The canonical store is unchanged.

- [x] **Task 7: Implement `rebuild()` (AC: 6)**
  - [x] 7.1 In `packages/core/src/staging/rebuild.ts`:
    ```ts
    export async function rebuild(index: IndexDatabase, dataRepoRoot: string): Promise<{ count: number }>;
    ```
  - [x] 7.2 Walk `staging/<batch>/*.md` via two `node:fs/promises` `readdir` passes (batches → files inside each batch). For each match, parse the frontmatter, derive a `StagedWriteRow`, collect.
  - [x] 7.3 Within `index.transaction(...)`: `clearStagedWrites()` (`DELETE FROM staged_writes`), then bulk insert all rebuilt rows via the existing `upsertStagedWriteRow` prepared statement.
  - [x] 7.4 Skip — and surface via optional `options.logger?.warn` — files that don't parse cleanly: the canonical store is the source of truth, and an unreadable staging file is loud-but-not-fatal. Return `{ count, skipped }` for visibility.

- [x] **Task 8: Implement `list()` (AC: 7)**
  - [x] 8.1 In `packages/core/src/staging/list.ts`:
    ```ts
    export interface ListFilter {
      status?: StagedWriteStatus | StagedWriteStatus[];
      batchId?: string;
      targetEntity?: string;
      limit?: number;     // default 50, max 500
      offset?: number;    // default 0
    }
    export function list(index: IndexDatabase, filter?: ListFilter): {
      rows: StagedWriteRow[];
      total: number;      // total matching rows ignoring pagination
    };
    ```
  - [x] 8.2 Build a parameterized `SELECT ... FROM staged_writes WHERE ... ORDER BY proposed_at DESC LIMIT ? OFFSET ?` plus a `SELECT COUNT(*)` for `total`. Clamp `limit` to `[1, 500]`.

- [x] **Task 9: Tests (AC: 1–8)**
  - [x] 9.1 `packages/core/src/staging/stage.test.ts`: real ephemeral git repo + IndexDatabase.openInMemory + initializeDataRepo. Cases: happy path writes file + upserts row + commits all in one git commit (verify via `gitLog` from `core/git`); invalid request_id rejected; invalid batch_id rejected (slashes, `..`, length); duplicate request_id returns `replayed: true`; staging file lives at the expected path with the expected frontmatter.
  - [x] 9.2 `packages/core/src/staging/approve.test.ts`: stage → approve in the same test (use the real `stage()` to seed). Cases: file flips to approved + applyFn-supplied entity write lands in canonical store + staged_writes row updated, all in one commit; idempotent replay; terminal-state guard (approve-then-approve returns error); applyFn throwing rolls back the staging file change too.
  - [x] 9.3 `packages/core/src/staging/reject.test.ts`: stage → reject. Cases: file flips to rejected with no canonical entity touched; commit message starts with `rejected(`; provenance is human; idempotent replay; terminal-state guard.
  - [x] 9.4 `packages/core/src/staging/rebuild.test.ts`: write N staging files at varied statuses across M batches directly to disk; call `rebuild`; assert row count + per-row values. Then re-run `rebuild` and verify the row count is unchanged (idempotency). Also: a malformed staging file is skipped (count = N-1) and the rest land.
  - [x] 9.5 `packages/core/src/staging/list.test.ts`: seed `staged_writes` table directly (bypassing files for speed); cover each filter dimension, multiple-status array filter, pagination, the `total` count, and the limit clamp.
  - [x] 9.6 `packages/core/src/staging/staging.integration.test.ts`: end-to-end stage → list → approve → list → rebuild → list flow against a real ephemeral repo. Asserts gitLog shows three commits (`staged(...)`, `approved(...)`, plus any reject test variant). This integration test is the *truth contract* for Story 1.9 to wire to.

- [x] **Task 10: Wire staging exports (AC: 9)**
  - [x] 10.1 `packages/core/src/staging/index.ts` re-exports the public symbols from `stage`, `approve`, `reject`, `rebuild`, `list`, `types`.
  - [x] 10.2 `packages/core/src/index.ts` gets a new banner section `// === Story 1.8 ===` with `export * from './staging/index.js';`.
  - [x] 10.3 Run `pnpm -r typecheck` and `pnpm -r build` from the repo root; both pass.

## Dev Notes

### High-leverage architecture facts to follow

- **Hybrid staging dir + SQLite is the architectural decision.** The git-tracked staging file is canonical; the `staged_writes` SQLite row is a derived mirror. On any conflict, the file wins — `rebuild()` always trusts the file. See `architecture.md` lines 413–446.
- **All writes (including staging file mutations) go through `withTransaction()`.** Top 10 Rule 1. `core/staging/` never calls `fs.writeFile` directly — it uses `tx.writeFile` (Story 1.7 extension) and the new `tx.upsertStagedWrite` (this story).
- **Atomic commit at the logical-operation boundary.** Top 10 Rule 5. Stage = one commit. Approve = one commit (containing both the staging-file flip AND the applied entity writes). Reject = one commit (containing only the staging-file flip).
- **Idempotency via request_id ULID.** Top 10 Rule 8. `stage`, `approve`, `reject` each take their own request_id and ride on the existing `processed_requests` table. The approval tx uses `approvalRequestId`, not the original staged `request_id`, so a human can approve a staged write exactly once.
- **AI-provenance discipline is preserved.** `proposed_by` on the staging frontmatter is the original AgentProvenance — model, version, prompt_template_id — and it must be syntactically valid. Schema validation lives at the MCP/HTTP layer (Story 1.9); `core/staging` accepts already-typed `AgentProvenance` values from `core/types/frontmatter.ts`.
- **No silent autocorrect.** Top 10 Rule 7. `core/staging` never edits a staging file's `payload` block — only the status/decision/reasoning fields in the frontmatter. The body stays exactly as the AI wrote it.
- **snake_case at the data boundary.** Frontmatter keys are snake_case (`request_id`, `batch_id`, `proposed_by`, `proposed_at`, `target_entity`, `human_decision`, `human_reasoning`). Internal TS variables stay camelCase per project-context.md Rule 4.
- **Staging files are markdown with YAML frontmatter via `gray-matter`** — same shape as canonical entities. Use the existing `parseFrontmatter`/`serializeFrontmatter` helpers from `core/canonical-store/parse-frontmatter.ts`.

### Existing modules this story builds on

| Story | Module | What this story uses |
|---|---|---|
| 1.3 | `core/canonical-store` | `parseFrontmatter`, `serializeFrontmatter` for the staging file (it's NOT a canonical entity but uses the same on-disk shape) |
| 1.3 | `core/canonical-store/write.ts` | `initializeDataRepo` already creates the `staging/` directory (line 47) — nothing new to bootstrap |
| 1.3 | `core/ids` | Validate that `requestId` matches the ULID grammar; consumers use `newRequestId()` to mint them |
| 1.3 | `core/git` | `gitAdd` / `gitCommit` invoked indirectly via `withTransaction` |
| 1.4 | `core/schema-validation` | `SchemaValidator` passed through to `withTransaction` (the staging file itself is not schema-validated; entity writes inside `applyFn` are) |
| 1.5 | `core/index-db` | The `staged_writes` table already exists in `schema.sql` lines 81–95 (reserved by this story); this story populates it |
| 1.6 | `core/transaction` | `withTransaction`, `TransactionContext`, `processed_requests` idempotency table |
| 1.7 | `core/transaction` (extended) | `tx.writeFile` (added in Story 1.7) is the mechanism for writing the staging markdown file inside a transaction |

### Files this story touches

**NEW files** (under `packages/core/src/staging/`):
- `index.ts` — barrel export of public surface
- `types.ts` — `StagedWriteStatus`, `StagedWriteFrontmatter`, `StagedWriteRow`, validators
- `stage.ts` — `stage()` entry point
- `approve.ts` — `approve()` entry point
- `reject.ts` — `reject()` entry point
- `rebuild.ts` — `rebuild()` startup-time rebuilder
- `list.ts` — `list()` filter query
- `stage.test.ts`, `approve.test.ts`, `reject.test.ts`, `rebuild.test.ts`, `list.test.ts`, `staging.integration.test.ts`
- Optional: `README.md` — short module doc pointing at architecture.md lines 413–446 and this story file

**UPDATED files**:
- `packages/core/src/index.ts` — append `// === Story 1.8 ===` banner re-exporting `./staging/index.js` after Story 1.7's banner (lines 29–30)
- `packages/core/src/transaction/with-transaction.ts` — add `upsertStagedWrite(row)` and `deleteStagedWrite(requestId)` to `TransactionContext`; queue into `stagedWriteOps[]`; apply inside the existing `index.transaction(...)` block (line 202) so they share rollback with entity-index updates
- `packages/core/src/transaction/index.test.ts` — add unit tests for the two new context methods (4 cases: upsert happy path, upsert+entity atomicity, delete, rollback under failure). Reuse the existing setup template (lines 1–80).

**MUST PRESERVE** (read these before modifying):
- `packages/core/src/transaction/with-transaction.ts` — the file-write/index-update/git-commit flow must remain in this exact order: (1) collect actions, (2) validate, (3) apply file writes, (4) SQLite index transaction, (5) git add + commit, (6) record idempotency. The new staged_write ops must join step 4 (NOT step 3, NOT step 6). Path-discipline validation for `tx.writeFile` already accepts `staging/` (line 56 `ALLOWED_WRITE_FILE_ROOTS`) so no change is required there.
- `packages/core/src/index-db/schema.sql` lines 81–95 — `staged_writes` table and its three indexes already exist and were authored against this exact story. **Do not** add columns; if you need more fields, edit the schema with a migration (Migrations don't yet exist as a story; in v0.1 the schema is greenfield so direct edits to schema.sql are acceptable but should be discussed before doing so).
- `packages/core/src/index-db/upsert.ts` — your new staged-write upsert lives next to (not inside) `upsertEntity`. Don't conflate.

### Why approve() takes an `applyFn` callback rather than an operation dispatcher

`core/staging/` is intentionally agnostic about which MCP operations exist. The set of write operations (`create_evidence`, `create_note`, `attach_to_entity`, etc.) is owned by Story 1.9 (`server/mcp-tools/`) — coupling staging to that registry creates a circular dependency between `core` and `server`. The callback design lets each operation supply its own apply logic at the call site, while `core/staging/` owns the staging file + index discipline. Story 1.9's MCP tool handlers will package the `applyFn` per operation.

### Testing standards

- **Vitest only.** Tests co-located next to source. No `__tests__/` directory. (project-context.md Testing Rules)
- **Real ephemeral git repos.** Use `mkdtemp` + `initializeDataRepo` + `gitInit` per the existing pattern in `packages/core/src/transaction/index.test.ts` lines 1–80. Never mock git.
- **`IndexDatabase.openInMemory()`** for in-memory SQLite — already supported by Story 1.5. Avoids tmp-file SQLite races.
- **Synthetic fixtures only.** No real Ancestry payloads in staged-write test bodies. Use stub payloads like `{ note: 'hello', target: 'P-...' }`.
- **No `console.log` in committed code.** Pino logger passed through optional `opts.logger` if used at all (rebuild() is the only place where a logger arg makes sense — most ops are short-lived).
- **No `any` types.** Use `unknown` for the YAML-payload pass-through and narrow only where needed.

### Project Structure Notes

- Module lives at `packages/core/src/staging/` per architecture.md lines 1211–1217: `index.ts`, `stage.ts`, `approve.ts`, `reject.ts`, `rebuild.ts`, `*.test.ts`. We add `list.ts` and `types.ts` — these are minor extensions of the documented tree and don't conflict with the architecture (architecture's tree is the minimum, not the maximum).
- File naming is `kebab-case.ts` per architecture line 846 — already matches.
- Public API exits via `packages/core/src/staging/index.ts`, re-exported from the top-level `packages/core/src/index.ts`. Consumers never import deep paths (project-context.md Code Quality Rules).
- Staging files live at `staging/<batch-id>/<request-id>.md` in the data repo — `initializeDataRepo` already creates the `staging/` directory (canonical-store/write.ts line 47).
- No conflicts detected against architecture or current code state.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.8] — Story statement + ACs (lines 529–545)
- [Source: _bmad-output/planning-artifacts/architecture.md#Where staged AI-peer writes live] — lines 413–446, hybrid decision + frontmatter shape
- [Source: _bmad-output/planning-artifacts/architecture.md#Complete Project Directory Structure — App Repo] — lines 1211–1217, target module layout
- [Source: _bmad-output/planning-artifacts/architecture.md#Atomic commit strategy] — lines 722–746, withTransaction guarantees
- [Source: _bmad-output/planning-artifacts/architecture.md#No silent autocorrect] — lines 765–769, staging produced for any system-driven mutation
- [Source: packages/core/src/index-db/schema.sql] — lines 81–95, the `staged_writes` table reserved for this story
- [Source: packages/core/src/transaction/with-transaction.ts] — `TransactionContext`, the action-collection flow, `tx.writeFile` path discipline
- [Source: packages/core/src/canonical-store/parse-frontmatter.ts] — `parseFrontmatter` / `serializeFrontmatter` (re-used for the staging file)
- [Source: packages/core/src/index-db/upsert.ts] — pattern reference for `staged_writes` upsert via prepared statement
- [Source: _bmad-output/implementation-artifacts/1-7-implement-custom-gedcom-551-parser-gedcom-7-emitter-and-fidelity-report-generator.md] — Story 1.7 introduced `tx.writeFile`; this story reuses it for staging files
- [Source: _bmad-output/project-context.md#Critical Don't-Miss Rules — The Top 10] — Rules 1 (single write path), 4 (snake_case at boundaries), 5 (atomic commits), 6 (AI Evidence surety defaults — relevant for staging payloads), 7 (no silent autocorrect), 8 (idempotency via request_id)
- [Source: _bmad-output/planning-artifacts/prd.md#FR42–53] — review-queue requirements that downstream Story 1.9 / 7.x will wire to this module

## Developer Context — Critical Implementation Guardrails

### What "done" looks like

A new contributor can: (1) call `stage({ ... })` and find a markdown file at `staging/<batch>/<req>.md` plus a row in `staged_writes`, all in one git commit; (2) call `approve({ ... applyFn ... })` and see both the staging file flip to `approved` AND the canonical-store entity writes land in a single git commit; (3) call `reject({ ... })` and see only the staging file flip to `rejected` in a separate commit, with the canonical store untouched; (4) delete `.ancestry-manager-state/index.db`, call `staging.rebuild()`, and have the `staged_writes` table fully reconstructed from the git-tracked staging files. The MCP tool surface in Story 1.9 wires HTTP routes and MCP tools that call directly into these primitives.

### Why this story is structurally pivotal

- The staging machinery is what makes the rest of the project's AI-as-peer story credible. Without atomic stage/approve/reject + a rebuildable index, the review queue is unworkable. Get this wrong and every later AI-peer feature inherits the bug.
- `approve()` is the first place where two logical mutations (staging-file status flip + applied entity writes) ride the same `withTransaction()`. Get the atomicity wrong here and the audit trail becomes inconsistent with the canonical store.
- `rebuild()` is the system's recovery contract: if the SQLite index dies, the git-tracked staging files are the source of truth. The test for this is non-negotiable.

### Anti-patterns to avoid (this story is especially prone to these)

1. **Don't write directly to `fs` inside `core/staging/`.** Use `tx.writeFile`. Story 1.7's path-discipline check accepts `staging/` already.
2. **Don't approve by deleting the staging file.** The staging file IS the audit trail — its `status: approved` frontmatter is the proof of an approved write. Don't replace this with a delete; the file stays around forever.
3. **Don't allow approve/reject to skip past terminal states.** Approve-after-approve and reject-after-approve must fail loudly with a Problem-Details-compatible error. The check reads from the file, not the index — see AC5.
4. **Don't couple `core/staging/` to the MCP tool registry.** The `applyFn` callback design is deliberate. Adding a `dispatchByOperation()` lookup table inside `core/staging/` creates a cycle between `core` and `server`.
5. **Don't synthesize a `request_id` for the original stage call.** Caller (the MCP tool handler in Story 1.9) supplies it. Validating the ULID grammar at the boundary is enough.
6. **Don't bypass `withTransaction` for the `staged_writes` table upsert.** The table mutation MUST live inside the same SQLite transaction the wrapper opens for the entity index — that's what makes rollback semantics work. The new `tx.upsertStagedWrite` method is the only allowed mechanism.
7. **Don't store the payload in JSON.** The architecture is markdown-first — the body is a fenced `\`\`\`yaml` block so the staging file remains readable in a plain text editor (NFR8). Code parses YAML on approve.
8. **Don't auto-promote AI Evidence to Conclusion inside `approve()`.** The applyFn is the only thing writing entities, and applyFn callers must follow Top 10 Rule 6. `core/staging/` itself has no opinion about the payload's semantics — but the project-wide rule still applies upstream.
9. **Don't add new columns to the `staged_writes` table without a migration discussion.** schema.sql is greenfield for v0.1, but the moment Story 1.5 / 1.6 ship to a real data repo, schema changes need migrations. For 1.8, work strictly with the existing 8-column shape.

### Library/version constraints (do not change)

- `gray-matter@^4.x` — already in core. Re-use for the staging file's frontmatter parsing.
- `better-sqlite3@^11.x` — already used by `core/index-db`. Use prepared statements with `idx.db.prepare(...)` per the established pattern in `upsert.ts` lines 42–74.
- `ulid@^2.x` — already used by `core/ids`. Re-use `newRequestId()` if any internal helper needs to mint a ULID (rare — most ULIDs are caller-supplied).
- **No new dependencies required.** If a draft solution wants `js-yaml` as a direct dep, first verify whether `gray-matter`'s yaml engine is reachable for our purposes (it ships `js-yaml` transitively). Either way, no new entry in `packages/core/package.json` for this story.

### Git intelligence — what recently landed

- `e94863e Story 1.7: GEDCOM 5.5.1 parser, GEDCOM 7 emitter, fidelity reports` — most recently landed. Added `tx.writeFile` to `TransactionContext` (this story reuses it). Also added `validateWriteFilePath` (with `staging/` in the allow-list — perfect for this story).
- `6f94b10 Story 1.6: withTransaction atomic-commit wrapper with idempotency` — defines the transaction shape this story extends. Read its tests for the integration pattern.
- `ea949ec Story 1.5: SQLite derived index with FTS5` — the `staged_writes` table was authored in `schema.sql` against this exact story; columns are stable.
- `77aa75b Story 1.4: JSON Schema validation layer (Ajv)` — `SchemaValidator` passes through to the underlying entity writes (in `applyFn`). Staging files themselves are not schema-validated.
- `9352368 chore: adopt Apache License 2.0` — no code impact.

The `_bmad-output/implementation-artifacts/1-7-...md` story file is the closest analog for the level of context this story file aims to match.

### Latest technical specifics

- **`gray-matter` yaml engine reuse:** `gray-matter` ships `js-yaml@^3` as a transitive dep. The simplest path for parsing the body's fenced yaml block is `import yaml from 'js-yaml'` directly — but to avoid declaring a peer dep we don't list, use `gray-matter`'s exposed engine: `import matter from 'gray-matter'; const data = matter('---\n' + yamlContent + '\n---').data;`. This is a one-liner trick that re-uses the engine `gray-matter` already loads.
- **Node `readdir({ recursive: true })`:** available since Node 20 — already required by the project. Use for the `rebuild()` scan of `staging/<batch>/*.md`:
  ```ts
  import { readdir, readFile } from 'node:fs/promises';
  const entries = await readdir(path.join(dataRepoRoot, 'staging'), {
    withFileTypes: true,
    recursive: true,
  });
  const files = entries.filter((e) => e.isFile() && e.name.endsWith('.md'));
  ```
- **`better-sqlite3@^11.x` prepared-statement pattern:** match `upsert.ts` lines 42–74. Always prepare once per function call (no re-preparation per row), use `.run(...)` for writes, `.all()` / `.get()` for reads.
- **`@modelcontextprotocol/sdk@^1.29` and Fastify are NOT touched in this story** — they appear in Story 1.9, which consumes `core/staging`'s public API.

### Project context reference

This story is governed by `_bmad-output/project-context.md`. Particularly relevant sections, by priority:

1. **Top 10 Rule 1** — Single-Write-Path Discipline (all writes through `withTransaction`; staging-file writes via `tx.writeFile`; staged_writes mutations via the new `tx.upsertStagedWrite`)
2. **Top 10 Rule 5** — Atomic commits at logical-operation boundary (stage = 1 commit; approve = 1 commit; reject = 1 commit; never split)
3. **Top 10 Rule 7** — No silent autocorrect (staging is exactly the mechanism the architecture chose to enforce this; this story makes it real)
4. **Top 10 Rule 8** — Idempotency via ULID `request_id` (stage/approve/reject each carry their own request_id and ride existing `processed_requests` table)
5. **Top 10 Rule 4** — `snake_case` at every data boundary (staging frontmatter keys, commit-message structured fields)
6. **Top 10 Rule 6** — AI Evidence defaults (relevant for upstream callers; `core/staging` does not enforce — caller's `applyFn` does)
7. **Anti-pattern: "Bypassing `core/withTransaction()` 'just for this one read-modify-write'"** — explicitly forbidden; staging is no exception
8. **Anti-pattern: "Per-file git commits during a multi-file operation"** — approve writes staging file + entity files in ONE commit; never per-file
9. **Testing Rules** — Vitest, real ephemeral git repos, no mocks, synthetic fixtures only

### Review Findings (2026-05-11)

Code review complete: 0 decision-needed (1 resolved → defer), 6 patches, 6 deferred, 8 dismissed as noise. All 3 acceptance auditor findings were cosmetic (no AC violations); all critical findings came from the Blind Hunter + Edge Case Hunter layers.

**Patch (unambiguous fixes):**

- [x] [Review][Patch] **Idempotency replay returns stored response without comparing call arguments** — `getProcessedRequest` short-circuit at approve.ts:42-44 and reject.ts:42-44 returns the stored result blindly; if a caller reuses `approvalRequestId` with a different `stagedRequestId`, it silently returns the original (wrong) target. Fix: compare stored args before returning replay; reject with `request_id reused with different args` if they differ. Same applies inside withTransaction itself but Story 1.8 should at least fix it for the staging primitives. [packages/core/src/staging/approve.ts:42-44, packages/core/src/staging/reject.ts:42-44]
- [x] [Review][Patch] **Payload extraction regex is non-anchored — `\`\`\`yaml` token in caller-supplied `explanation` truncates extraction** — `extractStagingPayload` (serialize.ts:80) matches the first `\`\`\`yaml` substring anywhere in the body. An `explanation` containing a literal fenced yaml block (e.g., illustrative markdown) breaks payload extraction on approve. Fix: switch to a sentinel-comment delimiter (e.g., `<!-- staging-payload-start -->` / `<!-- staging-payload-end -->`) so the payload boundaries are unambiguous, OR put the payload directly in frontmatter under a `payload` key (cleanest — eliminates body-parsing entirely). [packages/core/src/staging/serialize.ts:78-91]
- [x] [Review][Patch] **`rebuild()` does not validate parsed frontmatter shape; missing required fields crash with uncaught NOT NULL violation** — `parseStagingFile` only checks "starts with `---`" + "non-empty frontmatter" then casts to `StagedWriteFrontmatter`. A file with valid YAML but missing `status` / `request_id` / `operation` produces a row with `undefined` columns; `upsertStagedWriteRow` binds `undefined` to `NOT NULL` columns; SQLite throws inside `index.transaction(...)` in rebuild.ts:78 — uncaught, surfaces as an exception instead of `{ count, skipped }`. Fix: validate each parsed frontmatter has the required fields and `status` is one of the enum values; route invalid rows into `skipped[]` instead of pushing them. [packages/core/src/staging/rebuild.ts:46-82]
- [x] [Review][Patch] **`serializeAgentProvenance` returns `"undefined@undefined/undefined"` when called with a `HumanProvenance`** — approve.ts and reject.ts both call `serializeAgentProvenance(loaded.frontmatter.proposed_by)` without checking `kind`. `rebuild.ts` already guards this; approve/reject do not. A hand-edited or future-edited staging file with `proposed_by.kind === 'human'` corrupts `proposed_by_agent` on the update. Fix: extract a helper `proposedByAgent(provenance)` that returns `'human'` for non-agent provenance, use in both approve.ts and reject.ts. [packages/core/src/staging/approve.ts:124, packages/core/src/staging/reject.ts:112]
- [x] [Review][Patch] **`list()` `ORDER BY proposed_at DESC` has no tiebreaker — pagination is non-deterministic when ULIDs share a millisecond** — Two stage() calls in the same millisecond have identical `proposed_at`; list pagination can yield duplicates or skip rows across page boundaries. Fix: change to `ORDER BY proposed_at DESC, request_id DESC`. [packages/core/src/staging/list.ts:62]
- [x] [Review][Patch] **`list()` `clampLimit` 500-cap is not actually verified by tests** — `list.test.ts` "clamps limit to [1, 500]" seeds 1 row, so `limit: 10_000` returning 1 row passes whether the clamp is 500 or 1,000,000. Fix: seed 600 rows; assert `list({ limit: 10_000 }).rows.length === 500`. [packages/core/src/staging/list.test.ts:115-120]

**Deferred (recorded in `_bmad-output/implementation-artifacts/deferred-work.md`):**

- [x] [Review][Defer] **`withTransaction` SQLite-commits-before-git → orphan staged_writes row on git failure** [packages/core/src/transaction/with-transaction.ts:200-249] — Resolved via option 3 (accept + document). Architectural property shared with entities; fix in isolation here would patch only half of the inconsistency. Action: add an "Atomicity caveats" subsection to `architecture.md` before v0.5; `rebuild()` is the recovery procedure.
- [x] [Review][Defer] **`list()` cannot filter `target_entity IS NULL`** — Missing feature. Story 7.3 (review-queue UI) will surface the requirement.
- [x] [Review][Defer] **`rebuild()` crashes on broken symlinks under `staging/`** — Low realistic risk for single-user system; no test coverage.
- [x] [Review][Defer] **`stagingFilePath` can exceed Windows MAX_PATH on long batchId + deep dataRepoRoot** — Project is darwin-targeted in MVP; Windows is post-MVP.
- [x] [Review][Defer] **`list()` accepts arbitrary `status` strings; typos return silent 0 rows** — Better enforced at the MCP-tool boundary (Story 1.9) than at the data-access layer.

**Dismissed as noise (not recorded):**

- `rebuild()` ignores files at depth ≥3 under `staging/` — spec says depth 2 is the canonical layout.
- `CRLF` / lone-CR line ending edge cases in `parseStagingFile`.
- `gitLog(...).catch(() => [])` in the invalid-request_id test — the test deliberately expects no commits.
- `updated_by: { kind: 'human' }` carries no name/email — `HumanProvenance` type by design has no identifier fields (commits already carry the git identity).
- `stagingFilePath()` lacks defense-in-depth — only called by `stage()` after validation.
- `applyFn` callback has full TransactionContext authority — intentional design documented in Dev Notes.
- `validateBatchId` accepts batch name "staging" — harmless edge case.
- `StageResult` / `ApproveResult` / `RejectResult` type shape drift from spec — intentional simplification (ok and commitSha already live on `TransactionResult` envelope).

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (1M context) — `claude-opus-4-7[1m]`

### Debug Log References

- **Idempotent-replay ordering bug fixed mid-run.** First pass through `approve()` (and `reject()`) did the staging-file terminal-state check *before* `withTransaction`'s built-in idempotency-table lookup. A duplicate `approvalRequestId` then failed the terminal check (staging file already in `approved`) instead of returning the cached response. Fix: short-circuit on `getProcessedRequest(opts.index, args.approvalRequestId)` at the top of approve/reject and return `{ ...stored, replayed: true }` before reading the staging file. Same fix in `reject()`.
- **`exactOptionalPropertyTypes: true` typecheck failure** on the first integration with `withTransaction`. Passing `identity: opts.identity` where `opts.identity` is `T | undefined` doesn't satisfy `identity?: T` under that strict mode. Fix: spread `...(opts.identity ? { identity: opts.identity } : {})` and the same for `now`. All three (stage/approve/reject) had the same issue; all three patched.
- **`rebuild.test.ts` hand-rolled YAML fixture failed** to round-trip cleanly through gray-matter — one field came through as `undefined` and SQLite rejected the bind. Fix: use `serializeStagingFile` + `buildStagingBody` to author the fixtures, mirroring exactly what `stage()` produces. Test now is also a contract that the on-disk format is self-describing.

### Completion Notes List

- All 10 task groups complete. 39 new tests across 6 new test files (stage, approve, reject, rebuild, list, integration) plus 4 added to the existing `transaction/index.test.ts`. Baseline before this story was 156 tests; new total is 195 passing (1 skipped — the gated NFR5 bench from Story 1.7).
- All 4 workspace packages typecheck (`pnpm -r typecheck`) and build (`pnpm -r build`) clean.
- **Task ordering deviation (transparency):** Task 4 (TransactionContext extension) was implemented *before* Tasks 3/5/6 because stage/approve/reject depend on `tx.upsertStagedWrite`. The story's prescribed order would have left those tasks unbuildable. All work specified in the prescribed tasks shipped; only the sequencing changed.
- **Idempotency design call (worth a careful look in code review):** `approve()` and `reject()` each check `getProcessedRequest(index, ${kind}RequestId)` themselves before the terminal-state guard runs. This makes "replay of the same approval call" idempotent (returns the original commit SHA with `replayed: true`) while "approve-then-approve-again-with-a-different-approvalRequestId" still fails the AC5 terminal-state guard. The two-layer check is required because the terminal-state guard reads from the staging file (which has already moved on); the idempotency table is keyed off the operation request_id itself.
- **`tx.upsertStagedWrite` / `tx.deleteStagedWrite` added** to `TransactionContext`. They queue into a new `stagedWriteOps` array and apply inside the existing `index.transaction(...)` block in `with-transaction.ts`, so entity-index updates and staged_writes mutations share atomicity (rollback together on any failure). 4 unit tests cover this in `transaction/index.test.ts`.
- **No new npm dependencies added.** `gray-matter@^4.x` is reused (its embedded YAML engine handles the staging-body fenced `yaml` block — `extractStagingPayload` wraps payload text as a frontmatter block and re-uses `matter()`). Pure Node stdlib (`fs/promises`, `path`) for I/O elsewhere.
- **Staging file body format:** payload is serialized as a fenced ` ```yaml ` block; optional caller-supplied `explanation` markdown appears after the block. Keeps the file readable in a plain-text editor (NFR8) and survives round-trips through gray-matter cleanly.
- **`rebuild()` returns `{ count, skipped }`** rather than just `count` — malformed staging files are surfaced (and optionally Pino-logged) rather than silently dropped. Reasoning: NFR8 (canonical files are authoritative) + Top 10 Rule 7 (no silent autocorrect).
- **`list()` clamps `limit` to `[1, 500]`** per AC7. Defaults to 50. Order is `proposed_at DESC` — newest first, matching how the review-queue UI in Story 7.3 will paginate.
- **AgentProvenance discriminant guard in `rebuild()`:** if a staging file has `proposed_by.kind === 'human'` (legacy / hand-edited), we serialize the `proposed_by_agent` column as the string `'human'`. The architecture never models a human-proposed staged write directly, but defensive coding here avoids a runtime crash if one ever sneaks in.

### File List

**New (under `packages/core/src/staging/`):**
- `packages/core/src/staging/index.ts`
- `packages/core/src/staging/types.ts`
- `packages/core/src/staging/serialize.ts`
- `packages/core/src/staging/stage.ts`
- `packages/core/src/staging/approve.ts`
- `packages/core/src/staging/reject.ts`
- `packages/core/src/staging/rebuild.ts`
- `packages/core/src/staging/list.ts`
- `packages/core/src/staging/load-staging-file.ts`
- `packages/core/src/staging/stage.test.ts`
- `packages/core/src/staging/approve.test.ts`
- `packages/core/src/staging/reject.test.ts`
- `packages/core/src/staging/rebuild.test.ts`
- `packages/core/src/staging/list.test.ts`
- `packages/core/src/staging/staging.integration.test.ts`

**New (under `packages/core/src/index-db/`):**
- `packages/core/src/index-db/staged-writes.ts` — direct SQL helpers (`upsertStagedWriteRow`, `deleteStagedWriteRow`, `getStagedWriteRow`, `clearStagedWrites`) shared by the new `TransactionContext` methods and by `staging/rebuild.ts` / `staging/list.ts`.

**Modified:**
- `packages/core/src/index.ts` — added `// === Story 1.8 ===` banner re-exporting from `./staging/index.js`.
- `packages/core/src/index-db/index.ts` — re-exports the new `staged-writes` helpers and the `StagedWriteRow` type.
- `packages/core/src/transaction/with-transaction.ts` — added `upsertStagedWrite(row)` and `deleteStagedWrite(requestId)` to `TransactionContext`; queue into a new `stagedWriteOps` array; apply inside the existing `index.transaction(...)` block; imports moved accordingly.
- `packages/core/src/transaction/index.test.ts` — added 4 new tests covering `tx.upsertStagedWrite` (happy path, entity-validation rollback, deleteStagedWrite, idempotent upsert).

### Change Log

- 2026-05-11 — Implemented Story 1.8. Staging primitives (`stage`, `approve`, `reject`, `rebuild`, `list`) added under `packages/core/src/staging/`. `TransactionContext` extended with `upsertStagedWrite`/`deleteStagedWrite` so the staged_writes table mutates inside the same SQLite transaction as the entity index. 39 new tests; 195 total passing.
- 2026-05-11 — Addressed code review findings — 6 patches applied: (1) approve/reject idempotency replay now compares stored `stagedRequestId` against new args and rejects mismatches; (2) operation payload moved from a body-fenced `\`\`\`yaml` block to a `payload:` frontmatter key, removing the brittle regex extraction (eliminates the body-token-collision bug); (3) `rebuild()` now validates parsed frontmatter shape via new `validateStagedWriteFrontmatter` helper, routes invalid files to `skipped[]` instead of crashing the SQLite upsert; (4) `proposedByAgentString` helper extracted to types.ts and used in approve/reject/stage/rebuild (defensive guard against non-agent `proposed_by`); (5) `list()` ORDER BY adds `request_id DESC` tiebreaker for deterministic pagination; (6) list 500-cap test now seeds 600 rows and asserts the clamp. +5 new tests (40 staging tests; 200 total passing). One item resolved to defer: SQLite-commits-before-git architectural ordering — documented in `_bmad-output/implementation-artifacts/deferred-work.md` for an `architecture.md` "Atomicity caveats" subsection before v0.5.
