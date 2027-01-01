# Story 29.5: AI works on a branch — `open_branch`, writes apply on a branch, `request_branch_review`, `discard_branch`

Status: review

<!-- Created 2027-01-01 by bmad-create-story (unattended Epic 29 build authorised by the owner on 2026-12-31). Epic 29, fourth build story after 29.4 (80c1def), 29.3 (497e7d5) and 29.2 (d0c3dff + review 8157e08). Contract: docs/design/git-refs-spec.md §2 (ai/ row), §3, §4 (routing rule), §6 (open_branch, discard_branch, request_branch_review, list_branches rows), §11 (open and review commits), §13 (29.5 row); ADR-P6 decisions 3, 4, 7, 14 (architecture.md); project-context.md. Surveyed on dev at 8157e08. Next in the build order: 29.6 (merge per entity). -->

## Story

As an agent working with the owner,
I want to do a bulk import on my own branch and ask for review when I am done,
so that the owner reviews one coherent piece of work instead of hundreds of proposals.

## Scope

**In:**
- core: `openBranch` (ref + the **open commit**, no checkout), `requestBranchReview` (the **review commit**), `readBranchMeta` (title, purpose, kind, opened_by, review requested, pending branch proposals), `countBranchProposals`;
- core: `processed_requests` gains `branch` (schema + migration); one ledger in main's index for every branch (a replay of a `request_id` on another branch → `409 request_id_reused`);
- server: the **routing rule** (spec §4): any write that would stage, when the acting context is a branch, is **applied at once** with full provenance; response `status: "applied"` with `branch`;
- server: `POST /api/branches` takes `title`/`purpose` (and still `name`), agents get `ai/<principal>/<slug>`; `POST /api/branches/review`; discard becomes `write` on your own branch, `approve` otherwise; `GET /api/branches` gains title, purpose, kind, opened_by, review, pending proposals;
- MCP: `open_branch`, `request_branch_review`, `discard_branch` (new), `list_branches` (richer); `start_batch { branch }` pins and groups writes on a branch; instructions text (spec §4);
- server helper for 29.6: `assertNoPendingProposals` (`409 branch_has_pending_proposals`);
- web: History shows a branch's title, purpose, who opened it ("Claude's branch"), review requested with the summary; discard offered for your own branch with `write`;
- docs: spec "as built (29.5)", running-natively "Working on a branch" paragraph on agents.

**Out (later stories):** `merge_branch` and `update_branch_from_main` (29.6), the review queue item for branches (29.7), pushing branches (29.10), `hypo/` (29.8) and `work/` (29.9) kinds.

## Acceptance Criteria

1. **Core `openBranch(mainRoot, opts)`** (`packages/core/src/git/branches.ts`):
   - `opts = { title, purpose?, kind: 'ai' | 'plain', name?, principal?, from?, by, provenance, identity?, now? }`.
   - Name: `kind: 'ai'` → `ai/<slug(principal)>/<slug(title)>` (slug = `snapshotSlug`, 1–60 `[a-z0-9-]`); `kind: 'plain'` → `name` if given, else `slug(title)`. Title with no letters or digits → `400 invalid_title`; control characters in title (any) or purpose (except newline/tab) → `400 invalid_title` / `400 invalid_purpose`; title ≤ 200, purpose ≤ 2000.
   - Name rules as `createBranch` (reserved `main`, `snap/`, `discarded/`, `merged/`; `validBranchName`; D/F clash → `409 branch_exists`).
   - `from`: `main` (default) or `snap/<slug>` (the snapshot's commit; unknown → `404 snapshot_not_found`).
   - Creates the branch **with** its open commit in one step, under main's `refs` lock, with no checkout: `git commit-tree <from>^{tree} -p <from> -F <msg>` then `git update-ref refs/heads/<name> <commit> ''` (create only).
   - Open commit message (spec §11): `branch(open): <title>` / blank / `branch_title: <title>` / `branch_kind: <kind>` / `branch_purpose: |` + indented lines (omitted when none) / `opened_by: <by>` / `provenance: human` or the agent block (same shape as snapshots).
   - Repeat: the name exists and its open commit has the same title and `opened_by` → `{ status: 'exists' }` (no second commit); otherwise `409 branch_exists`.
   - Returns `{ name, title, purpose, kind, opened_by, commit, status: 'opened' | 'exists' }`.
   - `createBranch` stays (used by tests and `openBranch` internals where useful).
2. **Core `requestBranchReview(root, name, { summary, by, identity? })`**: refuses main (`409`), empty summary (`400 summary_required`), control characters except newline/tab, > 2000 characters; `git commit --allow-empty -F <msg>` **in the branch's worktree** under the worktree's write lock (the server opens the context). Message: `branch(review): <first line of summary>` / blank / `summary: |` block / `review_requested_by: <by>`. Returns `{ name, commit, requested_at }`.
3. **Core `readBranchMeta(mainRoot, name)`** → `{ title, purpose, kind, opened_by, review: { requested: boolean, summary, by, at } | null, changes: number, pending_proposals: number }`:
   - reads commits `main..<name>` (subject, date, body of the two bookkeeping kinds); the open commit is the oldest `branch(open):` one; `kind` defaults from the name (`ai/` → ai, `hypo/` → hypo, `work/` → work, else plain) when there is no open commit (branches made before 29.5: title/purpose/opened_by null);
   - `changes` = commits ahead of main that are not `branch(open)` / `branch(review)` commits;
   - `review.requested` = the newest non-open commit is a `branch(review)` commit (no write since the last request);
   - `pending_proposals` = files added under `staging/` between the merge base and the branch tip (`git diff --name-only --diff-filter=A <base> <tip> -- staging/`): proposals made on the branch and not decided (a decision deletes the file, 26.9). Main's own proposals copied at the fork never count.
   - `branchStatus` gains `ahead` computed as `changes` (bookkeeping commits excluded) so a freshly opened branch says "No changes of its own"; `behind` unchanged.
4. **Ledger** (`packages/core/src/transaction/idempotency.ts`, `index-db/schema.sql`, `index-db/database.ts`):
   - `processed_requests` gains `branch TEXT NOT NULL DEFAULT 'main'` (schema.sql and an additive `ALTER TABLE` migration for existing databases; no index on it).
   - `useLedger(branchIndex, mainIndex, branch)` / `forgetLedger(branchIndex)` (a `WeakMap`); the branch pool registers every context it opens. `getProcessedRequest`, `getProcessedRequestRow` and `recordProcessedRequest` on a registered index use main's index and the branch; on main (or any unregistered index) branch is `main`.
   - A row found for another branch throws `RequestIdReusedError` (`code: 'request_id_reused'`, status 409). HTTP (error handler) and MCP (CallTool catch) map it to a Problem Details 409 with `code: request_id_reused`.
5. **Routing rule** (`packages/server/src/operations/execute.ts`): `stageOperation` on a non-main acting context applies instead of staging:
   - same checks first (parse, batch branch, closed batch, `validateAsync`), `existing` with `{ direct: true }`;
   - payload from `buildPayload` (agent `proposed_by`), `withTransaction` on the branch root/index, commit meta provenance = the agent provenance (with `user` in auth mode); the web's `human-ui` envelope is the human (`actingHumanProvenance()`, and `proposed_by` overwritten as the direct route does);
   - the transaction stores `{ operation, fingerprint }` as data; a replay with the same `request_id` and arguments answers the original result (`status: 'applied'`), other arguments → `409 request_id_reused`;
   - a batch on the branch: counts the write (`incrementBatchWriteCount`), each applied write is **committed at once** (see deviation D3), and the batch pins the context until `end_batch` (29.4);
   - answers `{ request_id, status: 'applied', branch, target_entity?, ...ids }` (ids as the direct route: payload `*_id` fields and `face_ids`);
   - logs `applied_on_branch` with operation, request id, batch id, provenance string (no branch name, NFR21 — the worktree key only).
   - main: unchanged (staged).
6. **Existing branch proposals** (made by 29.4's staging on a branch): `approve_staged_write` / `reject_staged_write` / bulk variants on that branch keep working (table row §4); `assertNoPendingProposals(mainRoot, name)` in `server/src/routes/branches.ts` throws `BranchError(409, 'branch_has_pending_proposals')` with the count — used by 29.6's merge; tested now.
7. **HTTP routes** (`packages/server/src/routes/branches.ts`):
   - `POST /api/branches` body `{ name? , title?, purpose?, kind? }`: at least one of name/title; `kind` only `plain` (others `400 invalid_kind`: hypo 29.8, work 29.9). An agent (token principal) always gets `ai/<principal>/<slug(title)>` (title required; `name` refused `403 not_your_branch`). A human may not create a name under `ai/` (`400 invalid_branch`: reserved for agents). Human provenance, or the `x-ai-*` agent envelope for tokens. `201` on opened, `200` on exists.
   - `POST /api/branches/review { name, summary }` (`write`, own branch or `approve`) → `{ name, commit, requested_at }`.
   - `POST /api/branches/discard` capability becomes `write`; the handler refuses another principal's branch without `approve` → `403 not_your_branch`. "Own" = the open commit's `opened_by` equals the caller's principal name, or the name starts with `ai/<slug(principal)>/`.
   - `GET /api/branches`: every entry `{ name, ahead, behind, open, title, purpose, kind, opened_by, review, pending_proposals }` (main: nulls, kind `plain`).
   - Permissions in `auth/permissions.ts`; `auth/local-mode-routes.txt` regenerated.
8. **MCP tools** (`packages/server/src/mcp-tools/register.ts`), all main-only (no branch lease except where stated):
   - `open_branch { title, purpose?, from?, _provenance, _request_id? }` (`write`): always `ai/<principal>/<slug>`; principal = token name, else username, else `owner`; answers `{ name, title, …, status }`; `_request_id` kept in the ledger like `create_snapshot`.
   - `request_branch_review { summary, name?, _provenance, _request_id? }` (`write`): the branch is `name`, else the call's `branch` argument; main or none → `400 invalid_branch`; own branch or `approve`.
   - `discard_branch { name, reasoning, _provenance, _request_id? }` (`write`, own branch or `approve`).
   - `list_branches`: the richer entries.
   - Tool pin in `server.integration.test.ts` (64 → 67) and descriptions that tell an agent what each does.
   - MCP server instructions (`mcp-text-format.ts`): the Branches paragraph rewritten with spec §4's sentence verbatim: "For bulk or coherent work (an import, a family line, more than about 20 writes), open a branch first (`open_branch`), pass `branch` on every call, and call `request_branch_review` when done." plus: writes on a branch apply at once (`status: applied`), staging stays on main, the owner reviews and merges the branch as a whole.
9. **Web** (`packages/web/src/api/branches.ts`, `features/history/HistoryPage.tsx`): `BranchInfo` gains the new fields; the panel row and detail show the title (fallback: the name), the branch name behind copy in the meta line, "<opened_by>'s branch" for ai branches (ADR-P6 decision 14), purpose as the lead paragraph, a "Review requested" note with the summary, pending proposals count; Discard in the ⋯ menu for `approve`, or `write` on your own branch. No new screen, words per `docs/ui/voice-and-iconography.md`, tokens and Material Symbols only, 360 px.
10. **Tests** (spec §13 29.5 row; real ephemeral git repos, invented names):
   - core: open names (ai/plain, slug, reserved, clash, exists), open commit content, from a snapshot, review commit, meta (title, purpose, kind default, changes excludes bookkeeping, review requested flips after a write, pending proposals count only branch-added staging files), ledger (branch column migration, cross-branch replay throws, main unchanged);
   - server: MCP `open_branch` name under the caller's principal (token), an agent can't choose a name or kind; writes on a branch apply at once with provenance (commit trailers, files on the branch only, main untouched, nothing staged); HTTP agent write on a branch applies; web `human-ui` stage on a branch applies as human; `start_batch { branch }` + writes + `end_batch`; replay same id same branch → same result, other branch → 409 `request_id_reused`; discard own vs other (403), review; `assertNoPendingProposals`; list fields; instructions text; pins;
   - web: History shows title, purpose, opened by, review requested; discard offered for own branch;
   - Playwright: a branch opened with a title and purpose shows both on History (no sideways scroll at 390).
11. **Docs:** spec §4/§6/§11 "As built (29.5)" notes with every deviation; `docs/operating/running-natively.md` "Working on a branch" gains agents' branches; epics/sprint-status updated.

## Tasks / Subtasks

- [x] **T1 Core ledger** (AC4): schema column + migration; `useLedger`/`forgetLedger`, `RequestIdReusedError`; pool registers/forgets; tests.
- [x] **T2 Core open/review/meta** (AC1–3): `openBranch`, `requestBranchReview`, `readBranchMeta`, `branchStatus` ahead; exports; tests.
- [x] **T3 Server routing rule** (AC5, AC6): `stageOperation` branch path; error mapping for `RequestIdReusedError` (HTTP + MCP); `assertNoPendingProposals`; tests.
- [x] **T4 Server routes** (AC7): POST create with title/agent naming, review route, discard ownership, GET fields; permissions; local-mode routes; tests.
- [x] **T5 MCP tools and instructions** (AC8): three tools, list fields, pins, instructions; tests.
- [x] **T6 Web History** (AC9): API types, panel and detail, discard for own branch; tests; Playwright.
- [x] **T7 Docs** (AC11).
- [x] **T8 Full run:** `pnpm build`, `pnpm -s typecheck` (exit code), `pnpm lint`, `npx vitest --run --maxWorkers=4`, Playwright (3997).

## Dev Notes

### Guardrails

- **Spec §4 is the contract.** The routing rule lives in one place (`stageOperation`), so HTTP write routes, MCP write tools and the web's non-direct writes follow it alike. Never stage a new proposal on a branch.
- **Single write path:** every applied write goes through `withTransaction` (branch root and index via the `ctx.dataRepoRoot`/`ctx.index` accessors of 29.4). Ref work (`commit-tree`, `update-ref`, `commit --allow-empty`) is git plumbing in core.
- **Lock order:** main's `refs` lock for creating the ref; the worktree's own lock for the review commit. Never main's lock inside a worktree lock.
- **Privacy / NFR21:** logs carry the worktree key, never a branch name or title. Tests use invented names.
- **No new dependencies.** Schema change additive; the new column has a SQL default (not a JSON-schema `default`).
- **MCP HTTP transport** takes the branch from the tool's `branch` argument or the header default (29.4 review), unchanged.

### What exists today (dev at 8157e08)

| Area | Today | Where |
|---|---|---|
| Branch refs | `createBranch` (no open commit), `discardBranch` (tag + delete), `branchStatus` (raw ahead/behind) | `core/src/git/branches.ts` |
| Pool | `BranchPool.open/acquire/forget`, registers worktree roots | `core/src/git/branch-context.ts` |
| Acting branch | ALS; `ctx.dataRepoRoot`/`ctx.index` accessors; `parseBranchName`; `withBranch` | `server/src/branch/acting-branch.ts` |
| Staging path | `stageOperation` stages everywhere (on a branch: inside the branch, 31.2 behaviour kept by 29.4) | `server/src/operations/execute.ts` |
| Direct path (web) | `registerWriteRoute` `allowDirect` + `direct_execute` → `withTransaction` with human provenance | `server/src/routes/write-route-helper.ts` |
| Ledger | `processed_requests(request_id PK, processed_at, result_json)` per index; seed clears it | `core/src/transaction/idempotency.ts`, `index-db/schema.sql:113`, `branch-context.ts:308` |
| Batches | batch→branch map, pin, flush in its branch, `batch_branch_mismatch` | `server/src/operations/flush-batch.ts`, `batch-lifecycle.ts` |
| MCP | 64 tools; `branch` injected on every schema; `MAIN_ONLY_TOOLS`; `create_snapshot` keeps its result in the ledger | `server/src/mcp-tools/register.ts` |
| Routes | GET/POST `/api/branches`, POST `/api/branches/discard` (approve) | `server/src/routes/branches.ts`, `auth/permissions.ts:165-167` |
| Web | History screen: branches by name, ahead/behind, discard (approve) | `web/src/features/history/HistoryPage.tsx`, `web/src/api/branches.ts` |

### Design notes

- **Why a WeakMap ledger redirect:** `withTransaction`, `stage`, approve/reject and bulk paths all call the idempotency helpers with "their" index. Redirecting by index object keeps every call site unchanged and puts one ledger in main's index, as the spec says. The branch index's own `processed_requests` table stays empty.
- **Why the open commit via `commit-tree`:** no worktree needed to open a branch; ref creation is atomic (`update-ref … ''` refuses an existing ref).
- **`ahead` without bookkeeping commits:** the UI reads `ahead` as "changes of its own"; the open and review commits change no file.
- **Pending proposals from git:** a branch index is a copy of main's (proposals included), so the index cannot tell branch proposals from main's. Files *added* under `staging/` since the merge base can.

### Previous story intelligence

- 29.4: accessors + ALS, leases, batch→branch persistence, `forgetBranchBatches` on discard; name in the body for routes about a branch (slashes).
- 29.2: `create_snapshot` pattern for a main-only MCP write with the ledger; `snapshotProvenanceFromHeaders`; control-character refusal; slug rules; `principalName()` (token name, username, `owner`).
- 29.3: `get_branch_changes` already pages what a branch changed (used by History).
- Reviews keep asking for: Problem Details with `code`, permission tests, table tests imported from registries, Back tests for new URL params (none new here), phone layouts.

### References

- [Source: docs/design/git-refs-spec.md §2, §3, §4, §6, §11, §13]
- [Source: _bmad-output/planning-artifacts/architecture.md#ADR-P6 decisions 3, 4, 7, 14]
- [Source: _bmad-output/planning-artifacts/epics.md#Story 29.5]
- [Source: _bmad-output/project-context.md; docs/ui/ui-rules.md; docs/ui/patterns.md]
- [Source: _bmad-output/implementation-artifacts/29-4-branches.md, 29-2-snapshots.md, 29-3-entity-level-diff.md]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-create-story + bmad-dev-story (unattended).

### Debug Log References

- `readBranchMeta` first returned nulls: NUL in a `--format` argv truncates it; fixed with `%x00`/`%x01`.

### Completion Notes List

- 2027-01-01: Ultimate context engine analysis completed - comprehensive developer guide created.
- Mockup step skipped: owner authorised the unattended Epic 29 build (2026-12-31); UI follows docs/ui/patterns.md (History list row and detail, same header, tokens and Material Symbols only, IdCopy for the branch name, works at 390 px).
- Built: retry ledger per branch in main's index (`processed_requests.branch`, additive migration, `RequestIdReusedError` → 409 `request_id_reused` over HTTP and MCP); core `openBranch` / `requestBranchReview` / `readBranchMeta` / `countBranchProposals` (open and review commits per spec §11); `ahead` leaves out those commits; the routing rule (writes on a branch apply at once with provenance, `status: applied`, over MCP and HTTP; main unchanged); MCP `open_branch`, `request_branch_review`, `discard_branch` (main-only with `list_branches`, all in the ledger); HTTP `POST /api/branches` with title/purpose/kind/from, `POST /api/branches/review`, discard by ownership; `list_branches` fields; MCP instructions sentence (spec §4); History shows title, whose branch, purpose, review request, waiting proposals, discard for your own branch.
- Decisions (for the owner):
  - D1 principal = token name, else username, else `owner` (local mode); slug of it in `ai/<principal>/…` (`agent` if empty).
  - D2 an agent = any MCP caller, or HTTP with agent `x-ai-*` headers; agents can't name a branch or choose a kind (403 not_your_branch); people get `plain` only (hypo/work: 400 invalid_kind until 29.8/29.9), and `ai/` names are refused for them.
  - D3 (deviation from spec §4 "commits on flush") batched writes on a branch commit per write, keeping each write's provenance and no dirty worktree after a crash; the batch still pins the branch and counts writes.
  - D4 `ahead` leaves out `branch(open)` / `branch(review)` commits.
  - D5 ledger redirect by index object (WeakMap) registered when a context opens.
  - D6 (deviation from spec §6 `/:name/…` paths) review and discard routes take the name in the body, as 29.4's discard; MCP review takes `name` or the `branch` argument.
  - D7 discard capability moved from `approve` to `write` plus ownership (approve for anyone's), per spec §6; review likewise.
  - D8 the web's `human-ui` shim without `direct_execute` on a branch applies, recorded as human.
  - D9 pending proposals counted from git (staging files added since the merge base), so a closed branch needs no index.
  - D10 every HTTP branch creation makes the open commit (title = name when only a name is given).
  - D11 new core code in `git/branch-open.ts`.
  - D12 same title by the same opener answers `200 status: exists`.
  - D13 `list_branches` became main-only (it lists refs).
  - Applied responses give the new record's id under its own key (e.g. `person_id`), plus `target_entity` for updates.
- No new dependencies. No schema (JSON) change; one additive SQLite column.
- Verification (2027-01-01): `pnpm build` 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing console warnings in scripts); `npx vitest --run --maxWorkers=4` 448 files passed / 2 skipped, 4030 tests passed / 34 skipped; Playwright (port 3997) 169 passed, 3 skipped.

### File List

- packages/core/src/index-db/schema.sql
- packages/core/src/index-db/database.ts
- packages/core/src/transaction/idempotency.ts
- packages/core/src/transaction/index.ts
- packages/core/src/git/branch-context.ts
- packages/core/src/git/branches.ts
- packages/core/src/git/branch-open.ts (new)
- packages/core/src/git/branch-open.test.ts (new)
- packages/core/src/git/index.ts
- packages/server/src/branch/acting-branch.ts
- packages/server/src/operations/execute.ts
- packages/server/src/operations/apply-on-branch.ts (new)
- packages/server/src/plugins/error-handler.ts
- packages/server/src/mcp-tools/register.ts
- packages/server/src/mcp-text-format.ts
- packages/server/src/routes/branches.ts
- packages/server/src/routes/branch-work.test.ts (new)
- packages/server/src/routes/branches.test.ts
- packages/server/src/routes/snapshots.test.ts
- packages/server/src/routes/blob-maintenance.test.ts
- packages/server/src/server.integration.test.ts
- packages/server/src/auth/permissions.ts
- packages/server/src/auth/local-mode-routes.txt
- packages/web/src/api/branches.ts
- packages/web/src/features/history/HistoryPage.tsx
- packages/web/src/features/settings/branches.test.tsx
- packages/web/e2e/branches.spec.ts
- docs/design/git-refs-spec.md
- docs/operating/running-natively.md
- _bmad-output/planning-artifacts/epics.md

## Change Log

- 2027-01-01: Story created (ready-for-dev).
- 2027-01-01: Implemented (T1–T8); status review.
