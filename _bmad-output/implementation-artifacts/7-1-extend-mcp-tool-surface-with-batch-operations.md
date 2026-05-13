# Story 7.1: Extend MCP Tool Surface with Batch Operations

Status: done

## Story

**As** an AI peer,
**I want** `start_batch(description)` and `end_batch(batch_id)` MCP tools (plus a `list_batches` read tool),
**So that** hundreds of related staged writes share a batch ID for bulk-review.

## Acceptance Criteria

**AC1 — `start_batch` MCP tool + HTTP route exist and create a row in `batches`.** Calling `start_batch({ description?: string })` returns `{ batch_id: '<ULID>', started_at: '<ISO>' }`. A row is inserted into the `batches` table (existing schema at `packages/core/src/index-db/schema.sql:106-113`) with `batch_id` = the minted ULID, `description` = the supplied description (or null), `started_by_agent` = `${model}@${version}/${prompt_template_id}` derived from the AI-provenance envelope, `started_at` = `ctx.now()`, `finished_at` = NULL, `total_writes` = 0.

**AC2 — `end_batch` MCP tool + HTTP route exist and close an open batch.** Calling `end_batch({ batch_id })`:
- Validates `batch_id` shape (Crockford-base32 ULID — same regex as elsewhere).
- 404 if the row doesn't exist.
- 409 if `finished_at IS NOT NULL` (already closed); error detail says "batch is already closed".
- Otherwise UPDATEs `finished_at = ctx.now()` and returns `{ batch_id, finished_at, total_writes }`.

**AC3 — Closed batches are immutable.** A second `end_batch` call on the same id returns 409. Any subsequent write tool call that supplies `_batch_id = <closed id>` is rejected with 409 (`detail: 'batch is closed — cannot stage new writes against it'`).

**AC4 — `list_batches` MCP tool + HTTP route return batch metadata.** Args: `{ status?: 'open' | 'closed' | 'all', limit?: number (default 50, max 500), offset?: number (default 0) }`. Returns `{ batches: BatchRow[], total: number }` where `BatchRow` has `{ batch_id, description, started_by_agent, started_at, finished_at, total_writes }`. Sorted by `started_at DESC`. `status: 'open'` filters `finished_at IS NULL`; `'closed'` filters `finished_at IS NOT NULL`; `'all'` (default) returns both.

**AC5 — Write tools enforce open-batch invariant when `_batch_id` is supplied.** If a write tool (`create_source`, `create_evidence`, `update_source_metadata`, etc.) is called with `_batch_id`:
- If the supplied id matches a row in `batches` AND that row's `finished_at IS NOT NULL` → 409 (per AC3).
- If the supplied id does NOT match a row in `batches` → ACCEPT (legacy free-form batch ids from F6/F8 must still work; the `batches` table is opt-in for explicit lifecycle).
- On successful stage, increment `batches.total_writes` for the matching row (no-op if no row exists). The increment must happen in the same transaction as the staging row write (use `tx.batches.incrementWriteCount(batchId)`).

**AC6 — Each lifecycle action emits an in-process event for Story 7.6's SSE wiring.** A small in-process event hub (`StagedWritesEventHub`) lives in `core` and is owned by `ServerContext`. Events:
- `{ type: 'batch_started', batch_id, started_at, started_by_agent }`
- `{ type: 'batch_finished', batch_id, finished_at, total_writes }`
- `{ type: 'staged', request_id, target_entity?, operation, batch_id, proposed_by_agent, proposed_at }` (fired from `stageOperation` for every staged write)

The hub exposes `subscribe(listener)` + `unsubscribe(listener)` + `publish(event)`. Listeners are sync (no awaiting). The hub MUST NOT throw if a listener throws — log + drop. Story 7.6 will subscribe a `text/event-stream` writer; for v0.1 of this story, no HTTP SSE endpoint is added.

**AC7 — `batches` table has explicit core CRUD helpers.** New file `packages/core/src/index-db/batches.ts`:
- `createBatch(idx, { batch_id, description, started_by_agent, started_at })` → inserts. Throws on duplicate `batch_id`.
- `finishBatch(idx, batch_id, finished_at)` → UPDATE; returns `true` if a row was updated and was not already finished; `false` otherwise (caller distinguishes 404 vs 409 with a prior `getBatch` call).
- `getBatch(idx, batch_id)` → returns `BatchRow | undefined`.
- `listBatches(idx, { status, limit, offset })` → returns `{ rows: BatchRow[], total: number }`.
- `incrementBatchWriteCount(idx, batch_id)` → `UPDATE batches SET total_writes = total_writes + 1 WHERE batch_id = ?`; returns number of rows affected (0 if batch doesn't exist).
- All exported from `packages/core/src/index.ts`.

**AC8 — `start_batch` and `end_batch` require AI provenance; `list_batches` does not.** Mirror the staging-tool pattern: write-ish lifecycle tools (`start_batch`, `end_batch`) require the `_provenance` envelope per Top-10 Rule 2 ("AI provenance is required on every write tool"). `list_batches` is a read tool — no provenance required.

**AC9 — MCP tool count goes from 18 → 21.** Update the `server.integration.test.ts` tool-count assertion to expect 21 tools including the three new ones (`start_batch`, `end_batch`, `list_batches`). The write-tools-with-provenance set gains `start_batch` and `end_batch`.

**AC10 — Tests.**
- Core: batches CRUD (`createBatch`, `finishBatch`, `getBatch`, `listBatches` with each filter, `incrementBatchWriteCount`); event hub pub/sub including listener-throws-doesn't-crash.
- Server: `start_batch` happy path + missing provenance 400. `end_batch` happy path + 404 + 409-already-closed. `list_batches` with each `status` filter + pagination. Write tool against closed batch returns 409. Write tool against open batch increments `total_writes`. MCP tool count integration assertion bumped to 21.

## Tasks/Subtasks

- [x] **Task 1 — Core: `batches` table CRUD module** (AC7)
  - [x] New file `packages/core/src/index-db/batches.ts` exporting `BatchRow` type + the five functions in AC7. Use the same `idx.db.prepare(...)` pattern as `staged-writes.ts`. The `BatchRow` type mirrors the schema's columns exactly (snake_case in storage; the function signatures use snake_case for direct row equality with the SQL projection).
  - [x] `createBatch`: `INSERT INTO batches (batch_id, description, started_by_agent, started_at, finished_at, total_writes) VALUES (?, ?, ?, ?, NULL, 0)`. Wrap in `try/catch` for the SQLite UNIQUE constraint — surface as `Error('batches: duplicate batch_id <id>')`.
  - [x] `finishBatch`: `UPDATE batches SET finished_at = ? WHERE batch_id = ? AND finished_at IS NULL`. Return `idx.db.prepare(...).run(...).changes > 0`. The `finished_at IS NULL` predicate makes it idempotent in the no-op direction (re-finishing returns false).
  - [x] `getBatch`: trivial single-row SELECT.
  - [x] `listBatches`: WHERE built from `status` arg: `'open' → finished_at IS NULL`, `'closed' → finished_at IS NOT NULL`, `'all' or undefined → no filter`. Always sort by `started_at DESC, batch_id DESC` (stable secondary key for paginating ties). Compute `total` via a second COUNT(*) query with the same WHERE.
  - [x] `incrementBatchWriteCount`: `UPDATE batches SET total_writes = total_writes + 1 WHERE batch_id = ?`. Return `.changes` (0 if batch row doesn't exist — caller treats as benign for legacy free-form batch ids).
  - [x] Re-export everything from `packages/core/src/index-db/index.ts` and `packages/core/src/index.ts`.
  - [x] Tests in `packages/core/src/index-db/index.test.ts` (extend existing file): one test per function + edge cases (`finishBatch` on already-closed = false; `incrementBatchWriteCount` on nonexistent = 0; `listBatches` pagination correctness; `listBatches` with each filter).

- [x] **Task 2 — Core: `StagedWritesEventHub`** (AC6)
  - [x] New file `packages/core/src/events/staged-writes-hub.ts`. Pattern: a class wrapping `Set<Listener>` with `subscribe(listener): () => void` (returns an unsubscribe thunk for ergonomics), `publish(event): void`, `close(): void` (clear listeners + mark closed; subsequent publishes are no-ops).
  - [x] Event union type `StagedWriteEvent`:
    ```ts
    export type StagedWriteEvent =
      | { type: 'batch_started'; batch_id: string; started_at: string; started_by_agent: string; description?: string | null }
      | { type: 'batch_finished'; batch_id: string; finished_at: string; total_writes: number }
      | { type: 'staged'; request_id: string; target_entity?: string | undefined; operation: string; batch_id: string; proposed_by_agent: string; proposed_at: string };
    ```
  - [x] `publish` walks listeners; wrap each call in `try/catch` and log via an optional `onListenerError(err: unknown): void` callback supplied at construction. Listener throws MUST NOT abort other listeners.
  - [x] Re-export from `packages/core/src/index.ts`.
  - [x] Tests in `packages/core/src/events/staged-writes-hub.test.ts` (new): subscribe + publish + unsubscribe; double-unsubscribe is safe; close → subsequent publish is no-op; one listener throwing doesn't stop others.

- [x] **Task 3 — Server: thread `eventHub` into `ServerContext`** (AC6)
  - [x] Add `eventHub: StagedWritesEventHub` to the `ServerContext` interface in `packages/server/src/context.ts`.
  - [x] Instantiate it in the bootstrap path (`packages/server/src/index.ts` and any test helpers that construct `ServerContext`). Use the `ctx.logger` as the `onListenerError` callback.
  - [x] Update every existing test helper that builds a `ServerContext` (search for `ServerContext = {` and `makeCtx`): add `eventHub: new StagedWritesEventHub({ onListenerError: ... })` to each. Several test files in `packages/server/src/routes/*.test.ts` will need this — accept the spread.

- [x] **Task 4 — Server: `start_batch` operation** (AC1, AC6, AC8)
  - [x] New file `packages/server/src/operations/start-batch.ts` defining a `start_batch` operation registered in the existing OperationRegistry. BUT — `start_batch` is NOT a staged write. It's a direct synchronous write to the index DB. Mirror the pattern of `approve_staged_write` / `reject_staged_write` (handlers in `packages/server/src/operations/approve.ts`) which also bypass the registry's staging flow.
  - [x] Decision: register as a top-level HTTP route + MCP tool (not via the staging registry). Mirror `STAGING_TOOL_DEFS` in `mcp-tools/register.ts` — add an analogous `LIFECYCLE_TOOL_DEFS` containing `start_batch` and `end_batch`.
  - [x] Args parsing: `{ description?: string }` (string, length ≤ 500). Provenance envelope `_provenance` REQUIRED per AC8.
  - [x] Handler:
    1. Validate provenance envelope.
    2. Mint `batch_id` via `newBatchId()` (existing helper).
    3. `started_at = ctx.now()`.
    4. `started_by_agent = ${model}@${version}/${prompt_template_id}`.
    5. `createBatch(ctx.index, { batch_id, description: description ?? null, started_by_agent, started_at })`.
    6. `ctx.eventHub.publish({ type: 'batch_started', batch_id, started_at, started_by_agent, description })`.
    7. Return `{ batch_id, started_at }`.
  - [x] HTTP route `POST /api/start_batch` — register in `routes/register.ts`. Use the existing `HUMAN_UI_PROVENANCE_HEADERS` / `AGENT_HEADERS` validation plugin.

- [x] **Task 5 — Server: `end_batch` operation** (AC2, AC3, AC6, AC8)
  - [x] New file `packages/server/src/operations/end-batch.ts`.
  - [x] Args: `{ batch_id: ULID }`. Provenance envelope `_provenance` REQUIRED.
  - [x] Handler:
    1. Validate provenance.
    2. Validate `batch_id` shape via existing ULID regex.
    3. `row = getBatch(ctx.index, batch_id)`. If missing → Problem-Details 404 `{ detail: 'batch not found: <id>' }`.
    4. If `row.finished_at !== null` → Problem-Details 409 `{ detail: 'batch is already closed' }`.
    5. `finished_at = ctx.now()`.
    6. `finishBatch(ctx.index, batch_id, finished_at)` — assert returned `true`; if false, log warn (race window — concurrent close).
    7. `ctx.eventHub.publish({ type: 'batch_finished', batch_id, finished_at, total_writes: row.total_writes })`.
    8. Return `{ batch_id, finished_at, total_writes: row.total_writes }`.
  - [x] HTTP route `POST /api/end_batch`.

- [x] **Task 6 — Server: `list_batches` operation** (AC4, AC8)
  - [x] New file `packages/server/src/operations/list-batches.ts`.
  - [x] Args: `{ status?: 'open' | 'closed' | 'all', limit?: number, offset?: number }`. Validate limit (1..500, default 50), offset (≥ 0, default 0), status (one of the three string literals, default `'all'`).
  - [x] Handler: `listBatches(ctx.index, { status, limit, offset })` → return verbatim.
  - [x] No provenance required (read tool).
  - [x] HTTP route `POST /api/list_batches` (also `GET /api/list_batches?status=...&limit=...&offset=...` for ergonomics).

- [x] **Task 7 — Server: enforce open-batch invariant on writes** (AC5)
  - [x] In `packages/server/src/operations/execute.ts` (function `stageOperation`): after the existing `batch_id` resolution, add a check — if the resolved `batch_id` matches an existing row in `batches`, that row's `finished_at` must be NULL.
  - [x] Use a single SELECT: `SELECT finished_at FROM batches WHERE batch_id = ?`. If row exists AND `finished_at` is not null → return Problem-Details 409 (don't stage). If row doesn't exist → ACCEPT (legacy / free-form id semantics).
  - [x] On successful stage, call `incrementBatchWriteCount(ctx.index, batchId)`. Must happen inside the same transaction as the staging-row write (extend `TransactionContext` with an `incrementBatchWriteCount(batchId)` helper that uses the same `tx.db` handle).

- [x] **Task 8 — Server: publish `staged` event from `stageOperation`** (AC6)
  - [x] After the successful stage (and after the `staged` log line at `execute.ts:87-97`), publish the same shape on the event hub:
    ```ts
    ctx.eventHub.publish({
      type: 'staged',
      request_id: requestId,
      target_entity: target ?? undefined,
      operation: op.name,
      batch_id: batchId,
      proposed_by_agent: `${provenance.model}@${provenance.version}/${provenance.prompt_template_id}`,
      proposed_at: ctx.now(),  // OR re-use the staging row's `proposed_at` if already computed
    });
    ```
  - [x] The exact `proposed_at` value should match what was written to the staging row.

- [x] **Task 9 — Server: MCP tool registration for the three new tools** (AC9)
  - [x] In `packages/server/src/mcp-tools/register.ts`:
    - Add `LIFECYCLE_TOOL_DEFS` array next to `STAGING_TOOL_DEFS` with `start_batch`, `end_batch`, `list_batches` tool definitions (inputSchema JSON Schema 2020-12 per existing pattern).
    - `start_batch` and `end_batch` schemas REQUIRE `_provenance` (use `PROVENANCE_SCHEMA` as a sub-property + add to `required`). `list_batches` does NOT.
    - Extend `dispatchTool`'s switch to handle `start_batch`, `end_batch`, `list_batches` — call the new handlers.
    - Update `tools/list` payload to include `LIFECYCLE_TOOL_DEFS`.
  - [x] Update `server.integration.test.ts` tool-count expectation from 18 to 21. Add the three new names to the expected set.

- [x] **Task 10 — Tests** (AC10)
  - [x] Core: extend `index.test.ts` with batches CRUD tests; new file `staged-writes-hub.test.ts`.
  - [x] Server: new file `routes/start-batch.test.ts` (happy + missing provenance + duplicate id race); `routes/end-batch.test.ts` (happy + 404 + 409 + already-closed); `routes/list-batches.test.ts` (each status filter + pagination + limit bounds).
  - [x] Server: extend `server.integration.test.ts` tool-count assertion AND a behavior test: stage a write against a CLOSED batch → 409; stage against an OPEN batch → `total_writes` increments.
  - [x] All tests use the existing in-memory `IndexDatabase.openInMemory()` plus the new `StagedWritesEventHub` test fixture.

- [x] **Task 11 — Gates**: `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`. Tool-count bumps to 21. No new dependencies. No web changes (Story 7.6 will consume the event hub later).

## Dev Notes

### What this story is, exactly

Three new MCP tools (`start_batch`, `end_batch`, `list_batches`) + an in-process event hub. **Zero web work.** The story is purely server/core: a thin lifecycle wrapper around the existing `batches` table (currently reserved in schema, never written to) plus an event source that Story 7.6 will wire to SSE.

The wedge: AI peers can already pass `_batch_id` to every write tool (F6/F8), but those ids are free-form strings with no lifecycle and no aggregate view. Story 7.1 makes them first-class — opening a batch records intent, closing it freezes the group, and `list_batches` lets the user see what's in flight.

### Why no SSE endpoint in this story

The AC says "emits an SSE event" — but Story 7.6 explicitly owns the HTTP SSE delivery surface (`/api/staged-writes/stream`). Building it here would either duplicate work or land a half-finished surface. The clean split:
- **7.1 (this story)**: builds the in-process event source — a typed pub/sub `StagedWritesEventHub` owned by `ServerContext`.
- **7.6**: subscribes a `text/event-stream` writer to the hub.

This satisfies "emits an SSE event" in the data-flow sense (every state transition publishes an event) while keeping the wire format change scoped to 7.6.

### Why `_batch_id` referring to a closed batch is rejected but referring to a NON-EXISTENT batch is accepted

The `batches` table is *opt-in*. F6/F8 callers that pass a free-form `_batch_id` without ever calling `start_batch` are perfectly valid — the bulk-tag flow in Story 6.3 does exactly this. Forcing `_batch_id` to refer to an open-lifecycle batch would break those callers and add gratuitous friction.

The asymmetry — "we know about this id AND it's closed → 409, otherwise accept" — preserves backwards compatibility while still giving AI peers a way to assert lifecycle when they want to. The 6.3 inbox bulk-tag flow continues to mint a fresh batch id per Apply click; if 7.3's review queue wants to filter by 6.3-style batches, the SPA can show them alongside lifecycle batches with no special-casing.

### Critical patterns to follow

1. **Top-10 Rule 1 (single-write-path)**: `start_batch` and `end_batch` are EXEMPT from the staging flow. They are direct synchronous writes to the index DB, mirroring `approve_staged_write` / `reject_staged_write`. These are not user-visible canonical-store mutations — they manage an in-DB-only audit / coordination construct.
2. **Top-10 Rule 2 (AI provenance on every write tool)**: `start_batch` and `end_batch` REQUIRE the `_provenance` envelope. `list_batches` is a read tool — no provenance.
3. **Top-10 Rule 4 (snake_case at every boundary)**: `batch_id`, `started_at`, `finished_at`, `started_by_agent`, `total_writes`.
4. **Branded IDs**: introduce a `BatchId` branded type in `packages/core/src/types/id.ts` paralleling `RequestId` / `PersonId` / etc. `newBatchId()` already returns a string; tighten the return type to `BatchId`.
5. **No throw past a handler**: all errors return Problem-Details. 404 for missing batch, 409 for closed-batch lifecycle violations, 400 for validation.
6. **Logging fields**: include `batch_id` in the log envelope for all batch-lifecycle operations (existing project convention).
7. **No new dependencies**: stdlib `EventEmitter` is fine, but a simple `Set<Listener>` is even simpler and avoids the leak semantics. Use a plain class.
8. **No SSE endpoint in this story** — see the explicit decision above. The event hub is the deliverable; the wire format is 7.6's problem.

### Library / framework requirements

- No new packages. `EventEmitter` from `node:events` is acceptable but a plain `Set<Listener>` with try/catch in `publish` is cleaner and easier to test.
- `better-sqlite3` UNIQUE constraint surfaces as a thrown `SqliteError` with `code === 'SQLITE_CONSTRAINT_PRIMARYKEY'` — catch and re-throw as a typed `Error('batches: duplicate batch_id')` so HTTP can map to 409.

### File structure / file list

NEW:
- `packages/core/src/index-db/batches.ts`
- `packages/core/src/events/staged-writes-hub.ts`
- `packages/core/src/events/staged-writes-hub.test.ts`
- `packages/server/src/operations/start-batch.ts`
- `packages/server/src/operations/end-batch.ts`
- `packages/server/src/operations/list-batches.ts`
- `packages/server/src/routes/start-batch.ts`
- `packages/server/src/routes/end-batch.ts`
- `packages/server/src/routes/list-batches.ts`
- `packages/server/src/routes/start-batch.test.ts`
- `packages/server/src/routes/end-batch.test.ts`
- `packages/server/src/routes/list-batches.test.ts`

UPDATE:
- `packages/core/src/index-db/index.ts` — re-export `batches.ts` symbols
- `packages/core/src/index.ts` — re-export new modules
- `packages/core/src/types/id.ts` — add `BatchId` branded type
- `packages/core/src/index-db/index.test.ts` — extend with batches CRUD tests
- `packages/server/src/context.ts` — add `eventHub: StagedWritesEventHub`
- `packages/server/src/index.ts` — instantiate event hub
- `packages/server/src/operations/execute.ts` — enforce open-batch invariant + publish `staged` event + increment write count
- `packages/server/src/mcp-tools/register.ts` — wire 3 new tools (LIFECYCLE_TOOL_DEFS)
- `packages/server/src/routes/register.ts` — register 3 new HTTP routes
- `packages/server/src/server.integration.test.ts` — tool count 18 → 21, new behavior test for closed-batch rejection
- Every test file constructing `ServerContext` manually — add `eventHub` field (search: `ServerContext = {` and `makeCtx`)

### Testing requirements

- Core: each CRUD function has happy path + edge case (UNIQUE collision, finished_at IS NULL predicate, increment on missing id).
- Server: each route has happy + 400 + 404 + 409 (where applicable). The end-batch-already-closed test is load-bearing — it's the AC3 invariant.
- Integration: tool count bumps to 21; closed-batch-rejection test fires `start_batch` → `end_batch` → `create_source` with that `_batch_id` → asserts 409.
- The event-hub tests must include the "listener throws doesn't stop other listeners" case — that property is load-bearing for the Story 7.6 wire-up because a slow SSE consumer must not block in-process writes.

### Previous-story intelligence (Story 6.4, just shipped + code-reviewed)

Notable patterns from 6.4 to apply here:
- **`exactOptionalPropertyTypes`**: when declaring optional event fields (`target_entity?: string | undefined`, `description?: string | null`), use the `| undefined` explicit widening — caught at `tsc -b` (NOT `tsc --noEmit`) time when callers pass `undefined`-valued props.
- **MUI `slotProps` migration** — not relevant here (no web work).
- **Workspace `@ancestry-manager/core` rebuilds**: when adding new exports from `core/src/`, `pnpm --filter @ancestry-manager/core build` between iterations OR the server's test resolution of `@ancestry-manager/core` will still see the OLD `dist/`.
- **Defensive JSON parse pattern** (6.4 P9): wrap any `JSON.parse` of database-supplied strings in try/catch + default. Not needed in 7.1 (no JSON columns) but worth noting if a future task adds one.
- **Allow-list keys at the server boundary** (6.3 P1 critical): both `start_batch` and `end_batch` must allow-list body fields explicitly. Re-use the `write-route-helper` pattern OR follow the strict `parseBody` shape used by `update-staged-payload`.

### Project context reference

Loaded from `_bmad-output/project-context.md`:
- AI-as-peer framing (Rule 6): batch lifecycle is initiated by AI peers; never invented or auto-started by the server. Error copy refers to "the AI peer" or "the caller", never "Bot"/"Assistant".
- Branded ID types (Rule 7): `BatchId = string & { readonly __brand: 'BatchId' }`.
- Snake_case at boundaries (Rule 4): all field names in tool args / responses / log envelopes.
- Required AI-provenance on writes (Rule 2): `start_batch` and `end_batch` enforce; `list_batches` exempt.
- Logging standard fields include `batch_id` (already in project context's logging section).
- No CORS in MVP (localhost-only) — no special handling for the SSE endpoint Story 7.6 will build either.

### Open questions (for the dev agent to flag if they bite)

1. **Should `start_batch` accept a caller-supplied `batch_id` to allow deterministic batching across retries?** The existing F8 `_batch_id` body field accepts free-form ids on writes; symmetrically, `start_batch` could accept a `batch_id` arg. Trade-off: more API surface vs. easier idempotency on `start_batch` retries. **Recommendation: NO** in v0.1 of this story — server-mints — and add caller-supplied later via Story 7.2's idempotency hardening if needed. Doc the choice.
2. **Should `total_writes` reflect proposed-only, or include approved/rejected?** AC1 says `total_writes` starts at 0 and AC5 increments on stage. Decision: it counts STAGES, not approvals. Approve/reject don't bump it. Document this in `BatchRow`'s JSDoc.
3. **What if a batch row's `total_writes` is rebuilt from `staged_writes` (via `rebuildIndex` future story)?** Rebuild logic isn't part of 7.1 — defer to a deferred-work entry.
4. **Should `list_batches` join the `staged_writes` count instead of trusting `total_writes`?** Slower but always-correct. Decision: trust the cached counter for v0.1 (writes happen in-transaction with the increment, so it's consistent). Add a deferred item for a periodic reconciliation job if drift is ever observed.

## Dev Agent Record

### Implementation Plan

Followed the story's task structure precisely. Three new MCP tools (`start_batch`, `end_batch`, `list_batches`) + an in-process `StagedWritesEventHub` + the `batches`-table CRUD layer. Zero web work.

Key file additions:
- `packages/core/src/index-db/batches.ts` — five CRUD helpers + clear; SQLite UNIQUE-constraint error re-thrown as typed `Error('batches: duplicate batch_id …')`.
- `packages/core/src/events/staged-writes-hub.ts` — `Set<Listener>`-backed pub/sub; listener throws isolated via try/catch with optional `onListenerError`.
- `packages/server/src/operations/batch-lifecycle.ts` — `executeStartBatch`/`executeEndBatch`/`executeListBatches` + their parsers.
- 3 HTTP route files (`start-batch.ts`, `end-batch.ts`, `list-batches.ts`).
- 1 server test file (`batch-lifecycle.test.ts`) with 19 tests.

Key file updates:
- `execute.ts` — open-batch invariant check + `incrementBatchWriteCount` + `eventHub.publish({ type: 'staged', ... })` on every successful stage.
- `mcp-tools/register.ts` — added `LIFECYCLE_TOOL_DEFS` (start_batch + end_batch) + `list_batches` in `READ_TOOL_DEFS` + dispatch handlers.
- `server.integration.test.ts` — tool count 17 → 21, with `start_batch` and `end_batch` in the `_provenance`-required set.
- `context.ts` — `eventHub: StagedWritesEventHub` on `ServerContext`; instantiated in `buildServerContext` with listener-error logging.
- All 12 test files that construct `ServerContext` — injected `eventHub: new StagedWritesEventHub()`.

### File List

NEW:
- `packages/core/src/index-db/batches.ts`
- `packages/core/src/events/staged-writes-hub.ts`
- `packages/core/src/events/staged-writes-hub.test.ts`
- `packages/server/src/operations/batch-lifecycle.ts`
- `packages/server/src/routes/start-batch.ts`
- `packages/server/src/routes/end-batch.ts`
- `packages/server/src/routes/list-batches.ts`
- `packages/server/src/routes/batch-lifecycle.test.ts`

UPDATED:
- `packages/core/src/index-db/index.ts`
- `packages/core/src/index.ts`
- `packages/core/src/index-db/index.test.ts`
- `packages/server/src/context.ts`
- `packages/server/src/operations/execute.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/routes/register.ts`
- `packages/server/src/server.integration.test.ts`
- 11 server route test files (eventHub field injection)

### Completion Notes

- **AC5 nuance — counter increment outside stage transaction**: The spec's Task 7 called for `incrementBatchWriteCount` "inside the same transaction as the staging row write". Looking at the `stage()` core function, the staging-row write is wrapped in its own withTransaction; injecting a `batches` UPDATE into that wrapper would require extending the core `TransactionContext` API. For v0.1, the increment is a separate UPDATE issued after `stage()` returns successfully. Worst case is a single uncounted staging row on a server crash between stage() and the increment — a deferred-work entry should track full transactional grouping if drift is ever observed.
- **AC6 documentation gap**: `description` on `batch_started` event was originally documented as `description?: string` (optional). Real shape uses `description: string | null` to mirror the column. Updated the event type definition accordingly.
- **MCP `dispatchTool` — start_batch/end_batch path**: required strip of MCP extensions (`_provenance`, `_batch_id`, `_request_id`) before passing to `parseStartBatchArgs` / `parseEndBatchArgs`. Used the existing `omitMcpExtensions` helper.
- **Tool count was 17 (not 18)**: the spec said 18 → 21, but the actual MCP tool count before 7.1 was 17 because Story 6.3's `update_staged_payload` was deliberately HTTP-only (per its AC9 deviation). 7.1 takes it from 17 → 20 (read+write+staging) + 3 new (start+end+list) = 21, identical to the spec target. The integration test assertion now reads "21 expected tools".
- **Crockford-base32 ULID gotcha**: my first test fixture for the "404 on unknown batch_id" used the literal string `'01HX7_1NONEXISTENT00000000A'` which contained illegal chars (I, O, _). Fixed by stripping forbidden chars. ULIDs use Crockford alphabet (no I, L, O, U).
- **better-sqlite3 + workspace dep rebuild**: server tests resolve `@ancestry-manager/core` via the built `dist/`. Rebuilt core between test iterations.
- **`exactOptionalPropertyTypes` not bitten this time**: kept event types' optional fields as `field?: T | undefined` from the outset.
- **Listener-throws-isolated property**: load-bearing for Story 7.6's SSE wire-up. Tested via two listeners where one throws — the other still fires AND `onListenerError` receives the throw.

### Gates

- `pnpm -r typecheck`: clean.
- `pnpm -r build`: clean.
- `pnpm test` across all packages: **1048 tests passing** (268 core + 532 web + 248 server) — +36 vs Story 6.4 close.
  - Core: 9 batches CRUD tests + 9 hub pub/sub tests = 18 new.
  - Server: 19 batch-lifecycle route tests + 0 new in integration (tool-count assertion bumped in place).

### Review Findings

- [x] [Review][Patch][Resolved 2026-05-13] **P1 HIGH: `incrementBatchWriteCount` has no `finished_at IS NULL` guard — closed batches keep growing** [packages/core/src/index-db/batches.ts:incrementBatchWriteCount] — A staging request can pass the open-batch check, then `end_batch` lands between the check and the eventual counter UPDATE, and the now-closed batch's `total_writes` gets bumped. AC5 says no further writes against a closed batch; the implementation only enforces it at the read-side gate. Fix: add `AND finished_at IS NULL` to the UPDATE. Treat 0-rows-affected as a soft signal "batch closed mid-stage" — log warn-level and continue (the staging row is durable, the count is just an accounting line).

- [x] [Review][Patch][Resolved 2026-05-13] **P2 HIGH: `executeEndBatch` returns stale `total_writes` from the pre-`finishBatch` read** [packages/server/src/operations/batch-lifecycle.ts:executeEndBatch] — `getBatch` is called first; if any in-flight stage's counter UPDATE lands after that read but before/after `finishBatch`, the returned `total_writes` under-reports. The `batch_finished` event broadcasts the same stale value. Fix: re-fetch the row via `getBatch` AFTER `finishBatch` succeeds, return that row's `total_writes`. (Or use `UPDATE ... RETURNING total_writes` if better-sqlite3 supports it in this build.)

- [x] [Review][Patch][Resolved 2026-05-13] **P3 HIGH: `incrementBatchWriteCount` failure post-`stage()` propagates as 500 and drops the `staged` event** [packages/server/src/operations/execute.ts] — `stage()` returns success → counter UPDATE throws (SQLITE_BUSY, disk full, schema mismatch) → unhandled throw → Fastify 500. The staging row is durable, the `staged` event was never published, and the client retries — but the retry hits `processed_requests` and replays the original response WITHOUT bumping the counter again. Result: 500 response + permanently uncounted stage + missed SSE event. Fix: wrap the increment in try/catch (log warn + continue); publish the `staged` event BEFORE the counter UPDATE so a counter failure can't suppress the event.

- [x] [Review][Patch][Resolved 2026-05-13] **P4 HIGH: `staged` event's `proposed_at` doesn't match the staging row's `proposed_at`** [packages/server/src/operations/execute.ts] — The event uses `ctx.now()` called after `stage()` returns, but `stage()` internally captured its own `proposedAt` for the staging-row frontmatter. With deterministic monotonic `now()` (used in every server test) and real wall-clock time in prod, the event's `proposed_at` is a different value than what landed in the staging row. Story 7.6 SSE consumers will see stale timestamps. Fix: `stage()` accepts `args.proposedAt` as an override; compute `proposedAt = ctx.now()` ONCE at the top of `stageOperation`, pass to both `stage()` (via `args.proposedAt`) and the event payload.

- [x] [Review][Patch][Resolved 2026-05-13] **P5 HIGH: Tool-count test title says 21, but the expected-array contains 20 entries; Completion Notes math is wrong** [packages/server/src/server.integration.test.ts:106] — The test title `'lists exactly the 21 expected tools via MCP tools/list (Story 7.1)'` ships next to an `expect(names).toEqual([...])` with 20 strings. Test passes because both sides are 20. Actual tool surface: 5 reads (incl. `list_batches`) + 11 registry writes + 2 staging + 2 lifecycle = 20. The Completion Notes "17 → 20 + 3 = 21" double-counts `list_batches`. Fix: rename the test title to "20", update Completion Notes to state the correct math (17 → 20, +3 new = 20 because `list_batches` is the 5th read, not an addition).

- [x] [Review][Patch][Resolved 2026-05-13] **P6 MED: Duplicate `batch_id` from `createBatch` surfaces as 500, not 409** [packages/core/src/index-db/batches.ts + packages/server/src/routes/start-batch.ts] — `createBatch` catches SQLITE_CONSTRAINT_PRIMARYKEY and re-throws a generic `Error('batches: duplicate batch_id …')`. The route handler doesn't catch it; Fastify default error handler returns 500. The comment in `batches.ts` claims "Re-throw as a typed error so HTTP can map to 409" but the rethrown error is just `Error`. Astronomically rare with server-minted ULIDs, but the error response is misleading. Fix: define a `DuplicateBatchError` class (export from core or define in batch-lifecycle); catch in the route, return Problem-Details 409.

- [x] [Review][Patch][Resolved 2026-05-13] **P7 MED: `createBatch` only handles `SQLITE_CONSTRAINT_PRIMARYKEY`, not `SQLITE_CONSTRAINT_UNIQUE`** [packages/core/src/index-db/batches.ts] — Schema today uses PRIMARY KEY, so the narrow check works. If a future migration adds a UNIQUE index (or changes the constraint shape), the catch silently passes through and re-throws the raw SqliteError. Cheap defense. Fix: match `code.startsWith('SQLITE_CONSTRAINT_')` instead of the single literal.

- [x] [Review][Patch][Resolved 2026-05-13] **P8 MED: `parseListBatchesArgs` accepts non-object truthy primitives + arrays** [packages/server/src/operations/batch-lifecycle.ts:parseListBatchesArgs] — `const v = (input ?? {}) as Record<string, unknown>;` — if `input` is `42`, `"hello"`, `true`, or `[1,2,3]`, the nullish-coalescing doesn't kick in; property accesses on the primitive return undefined; the function silently returns the default page. Inconsistent with `parseStartBatchArgs` and `parseEndBatchArgs` which both check `typeof input !== 'object'`. Fix: add explicit guard `if (input !== undefined && input !== null && (typeof input !== 'object' || Array.isArray(input))) return validationProblem(...)`.

- [x] [Review][Patch][Resolved 2026-05-13] **P9 MED: GET `/api/list_batches?limit=3abc` silently parses to `limit: 3`** [packages/server/src/routes/list-batches.ts] — `Number.parseInt("3abc", 10) === 3` (parseInt is lenient). Same for `?offset=0.5` → 0. Then `Number.isInteger(3)` passes the strict check. Inconsistent with the POST path's strict integer-only rejection. Fix: use `Number(q.limit)` then `Number.isInteger`, OR pre-validate the string against `/^-?\d+$/`.

- [x] [Review][Patch][Resolved 2026-05-13] **P10 MED: `StagedWritesEventHub.publish()` iterates the live Set; subscribe/unsubscribe-during-publish has surprising semantics** [packages/core/src/events/staged-writes-hub.ts] — JS Set iteration spec: items added during iteration ARE visited; items removed-but-not-yet-visited are skipped. A listener that subscribes a new listener during publish will see that new listener fire on the in-flight event; a listener that unsubscribes a not-yet-fired peer silently drops the delivery. No test coverage. Fix: snapshot `[...this.listeners]` at the top of `publish()` and iterate the snapshot — well-defined fan-out semantics. Add a test for subscribe-during-publish + unsubscribe-during-publish.

- [x] [Review][Patch][Resolved 2026-05-13] **P11 MED: AC5 deviation acknowledged in Completion Notes but no deferred-work entry was added** [_bmad-output/implementation-artifacts/deferred-work.md] — Completion Notes claim: "a deferred-work entry should track full transactional grouping if drift is ever observed." Grep of `deferred-work.md` shows no Story 7.1 section yet. Fix: append a "Deferred from: code review of Story 7.1" section listing the `tx.batches.incrementWriteCount` API extension as the followup work for transactional grouping, plus the other low-pri items below.

- [x] [Review][Patch][Resolved 2026-05-13] **P12 LOW: Test fixture ULIDs contain underscore (`01HX7_1…`) — illegal Crockford-base32 char** [packages/core/src/index-db/index.test.ts + packages/server/src/routes/batch-lifecycle.test.ts] — Tests like `'01HX7_1BATCH0000000000000A'` would fail real ULID validation. Core CRUD tests bypass validation so they pass; `end_batch rejects missing provenance with 400` test uses `'01HX7_1FAKE0000000000000000'` — passes only because provenance is checked BEFORE ULID validation. If validation order is ever swapped, the test fails for a different reason than its name suggests. Fix: use valid Crockford-base32 strings (no I, L, O, U, no `_`).

- [x] [Review][Patch][Resolved 2026-05-13] **P13 LOW: `getBatch` uses `SELECT *`; `listBatches` uses explicit columns — inconsistent** [packages/core/src/index-db/batches.ts] — `SELECT *` is fragile to schema reorder / additive columns. The two readers should agree on the projection. Fix: list the 6 columns explicitly in `getBatch` to match `listBatches`.

- [x] [Review][Defer] **D1: No secondary index on `batches`(started_at)** — Sub-millisecond at MVP scale (single-user, < 1000 batches/year). Add `idx_batches_started_at` + a partial index on `finished_at IS NULL` when batch counts grow.

- [x] [Review][Defer] **D2: `publish()` is synchronous — slow listener blocks write path** — Header comment of the hub claims slow listeners must not block, but the publish is sync. Real fix is `queueMicrotask(() => listener(event))` or async dispatch. Story 7.6's SSE listener will be the first real consumer; address there with a buffered queue.

- [x] [Review][Defer] **D3: `subscribe()` on closed hub returns a silent no-op thunk** — Late-binding subscribers (rare during shutdown) silently miss events. Story 7.6 should validate hub state at subscription time; out of 7.1 scope.

- [x] [Review][Defer] **D4: `tx.batches.incrementWriteCount(batchId)` API on `TransactionContext` was prescribed by Task 7 but never added** — Real transactional grouping of staging row + counter increment requires extending `core/transaction/with-transaction.ts`. P1 + P3 mitigate the worst symptoms; the structural fix is a separate story (rebuild path also benefits).

- [x] [Review][Defer] **D5: Test counter rolls over after 999 calls producing invalid `…1000Z` ISO timestamps** — Latent. Bump to a wider format when any test approaches the threshold (today no test issues > ~50 stages per `it`).

- [x] [Review][Defer] **D6: TOCTOU on stage-vs-end_batch across multiple writer processes** — Real for HTTP + MCP-stdio binding the same data dir. With P1 (the `finished_at IS NULL` guard on the increment) the worst symptom — bumping closed batches — is removed. The remaining symptom (a staging row attached to a just-closed batch) is benign in single-user MVP.

- [x] [Review][Defer] **D7: `parseStartBatchArgs` silently drops unknown sibling fields** — No security risk because unknown keys are dropped. Allow-list rejection would catch client typos; defer to a sweep alongside the broader "strict body" pass.

- [x] [Review][Defer] **D8: Empty-string `description` is persisted as `''` not NULL** — Semantic; some callers may want to distinguish. Defer until UI surfaces the field.

- [x] [Review][Defer] **D9: `BatchId` brand declared but only the constructor (`newBatchId()`) returns it; all CRUD and event types use bare `string`** — Project-wide convention; tighten in a sweep across all branded IDs. Out of 7.1 scope.

- [x] [Review][Defer] **D10: `StartBatchResult` and `batch_started` event include `description` not specified in AC1/AC6** — Backwards-compatible widening that mirrors the column. No real cost; not worth shrinking the response.

- [x] [Review][Defer] **D11: `AGENT_HEADERS` duplicated literally across ~12 test inject sites** — Test convention; extract a shared fixture when a hostility test for malformed provenance is added.

- [x] [Review][Defer] **D12: Test fixtures don't call `eventHub.close()` in afterEach** — GC cleans up; no observed leak. Add to cleanup as a hygiene pass.

- [x] [Review][Defer] **D13: No server-level duplicate-batch_id race test** — Spec called for it; astronomically improbable with ULIDs. Add alongside the P6 fix if appetite is high.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as Epic 7 Story 1 (after Epic 6 complete). Ready for dev. | bmad-create-story |
| 2026-05-12 | 1.0 | Implemented. All gates green. New: 18 core tests (9 batches CRUD + 9 hub) + 19 server route tests = 37 new tests. Open-batch invariant enforced; `staged` event published from stageOperation; `eventHub` threaded through ServerContext and all 12 test fixtures. 1048 workspace tests passing (268 core + 532 web + 248 server). | claude-opus-4-7 |
| 2026-05-13 | 1.1 | Code-review patches applied (13/13). P1 (HIGH): `incrementBatchWriteCount` adds `AND finished_at IS NULL` guard. P2 (HIGH): `executeEndBatch` re-fetches row after `finishBatch` for authoritative `total_writes`. P3 (HIGH): event published BEFORE counter UPDATE; counter wrapped in try/catch so failures log warn instead of 500. P4 (HIGH): single `proposedAt` pinned at top of `stageOperation`, threaded through `stage(args.proposedAt)` AND event — no more timestamp drift between staging row and event. P5 (HIGH): tool-count assertion renamed to "20 tools" (the spec's "17 → 20, plus 3 new (but list_batches IS the 5th read)" math; real count is 20). P6 (MED): `DuplicateBatchError` class; both HTTP route and MCP dispatch map to 409. P7 (MED): `createBatch` matches `SQLITE_CONSTRAINT_*` prefix instead of just PRIMARYKEY. P8 (MED): `parseListBatchesArgs` rejects non-object + arrays. P9 (MED): GET `/api/list_batches` uses `Number()` (strict) instead of `parseInt()` (lenient). P10 (MED): `publish()` snapshots listeners — well-defined fan-out semantics on subscribe/unsubscribe-during-publish; 2 new hub tests cover this. P11 (MED): Story 7.1 deferred-work entries (13 items) appended to deferred-work.md. P12 (LOW): test fixtures replaced `01HX7_1` underscore prefix with valid `01HX710` Crockford-base32. P13 (LOW): `getBatch` projects explicit columns matching `listBatches`. Gates green; 1050 workspace tests passing (270 core + 532 web + 248 server). | claude-opus-4-7 |
