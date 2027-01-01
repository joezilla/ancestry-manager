# Story 35.7: `update_staged_payload` through `withTransaction`

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story on dev, authorised by the owner; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.7; architecture-review-2027-01-01.md Top 10 #7, I-8. Surveyed on dev at 31604c2. -->

## Story

As the owner of an archive whose proposals I tidy up before deciding them (the inbox bulk-tag flow),
I want an edit of a staged proposal to be one committed write like every other,
so that main is never left dirty, sync is never blocked by it, the edit survives a restart or a re-clone, and history says who made it.

## Scope

**In:** `POST /api/update_staged_payload` (`packages/server/src/routes/update-staged-payload.ts`) moves its file write into `withTransaction` through a new core entry point beside `reject` (`packages/core/src/staging/update-payload.ts`); request-id replay through the 35.4 direct ledger; attribution per 35.2; the live-update notice comes from the transaction.

**Out:** the patch whitelist (still `create_source.tags` only), the web bulk-tag UI (no change needed: it already sends a fresh request id per call), MCP (there is no `update_staged_payload` tool), the 35.3 policy entry (`'POST /api/update_staged_payload': approve`, unchanged), new routes/tools/capabilities/dependencies/schema fields.

## Evidence (verified against the code at 31604c2)

- **#7 / I-8 confirmed.** `routes/update-staged-payload.ts` loads the staging file under `withRepoWriteLock('staged_payload')`, then `fs.writeFile`s the tracked `staging/<batch>/<id>.md` (≈`:282`), upserts the `staged_writes` row directly (with `proposed_at: now`) and calls `notifyCommitted` itself with "this write doesn't go through withTransaction" (≈`:315`). No `git add`/`commit`: main's checkout stays dirty until an unrelated commit sweeps the file in, and `git/sync.ts` refuses to sync with uncommitted tracked changes.
- **Untracked proposals.** Inbox uploads stage `create_source` in a batch whose files may still sit in the `BatchCommitBuffer` (untracked). A transaction that commits the edited file would sweep the proposal into the editor's commit. Decisions solve this with `flushBatchesOf(ctx, [batch])` (server) and `commitUntrackedProposals` (core) before the decision's transaction — the edit must do the same.
- **Attribution.** `updated_by: { kind: 'human' }` is hard-coded (no `user`, and a personal token is recorded as a person — against 35.2). `actingHumanProvenance()` answers the person (`{kind:'human', user}` in auth mode) or the token's agent provenance inside `runAsTokenWrite`; `actingIdentityOpt(ctx)` gives the commit author (+ Via-Token).
- **Replays.** No ledger: the test "replay-safety … last-writer-wins" re-applies a repeated `x-request-id`. 35.4's `direct-ledger.ts` (`directLedgerData`, `directReplay`, `ledgerPrincipalOf`, `oneDirectCallAtATime`) is the pattern for "applied at once" writes.
- **Branches.** `ctx.dataRepoRoot`/`ctx.index` follow the request's branch (`branch/acting-branch.ts`); proposals already on a branch stay decidable there (git-refs-spec §3, Story 29.4). `withTransaction` on the branch's root commits in that worktree.
- **Concurrency.** Approve/reject run under the same repo write lock (re-entrant); `withTransaction` takes it too. With load + transaction inside one lock hold, an approve either sees the edited file (applies the edit) or runs first (the edit answers 409 terminal).

## Acceptance Criteria

1. **One write, one commit.** A successful edit writes the staging file and the `staged_writes` row inside `withTransaction` (via `tx.writeFile` / `tx.upsertStagedWrite`) and makes exactly one git commit (`update_staged_payload(<op>): …`, `request_id`, `batch_id` of the proposal, `provenance`, trailer `staged_request_id`). `git status --porcelain` is clean afterwards. No direct `fs.writeFile` in the route; the manual `notifyCommitted` is gone (the transaction notifies).
2. **Durable.** The edit survives an index rebuild from the files (restart) and a fresh clone of the repo: the staging file at HEAD carries the new payload, `updated`, `updated_by`; a rebuilt `staged_writes` row equals the live one (the row keeps the proposal's `proposed_at` — see deviation (b)).
3. **No sweeping.** A proposal whose batch is still buffered is flushed as its proposer first (`flushBatchesOf`), and any still-unrecorded staging file is committed by `commitUntrackedProposals` before the edit's transaction; the edit commit changes only that staging file.
4. **Approve vs edit never loses either.** Load, terminal check and transaction run in one hold of the repo write lock. Edit-then-approve applies the edited payload; approve-then-edit answers `409` (terminal) and the approval stands. Tested with both orders started concurrently.
5. **Replays.** The edit records `{ mode: 'direct', operation: 'update_staged_payload', fingerprint, answer, principal }` in the request ledger (35.4 shape). A retry with the same request id (`x-request-id`) and the same arguments answers the first answer with `x-replayed: true` and makes no second commit — also after the proposal was approved since. Other arguments → `409 request_id_reused`; another principal → `409 request_id_reused` without details. Calls with one request id run one at a time (`oneDirectCallAtATime`). `_batch_id` is not part of the fingerprint (as in 35.4).
6. **Attributed.** `updated_by` is `actingHumanProvenance()` (the person, with `user` in auth mode; a personal token's agent provenance for a token), the commit's `provenance` line the same, the commit author `actingIdentity` (Via-Token for a token). The original `proposed_by` is untouched.
7. **Main and branch.** Works on main and on a branch holding a proposal (`X-Rootline-Branch`): the commit lands on that branch, main unchanged.
8. **Errors unchanged:** 400 body validation, 404 unknown id, 409 decided, 400 op mismatch, 500 non-object payload; a failed transaction leaves the file, row and git as before (transaction rollback).
9. **Docs/pins:** project-context Top-10 #1 violation gone; git-refs-spec/IA spec unchanged except an as-built note in the review doc is not required. `permissions.ts`, `local-mode-routes.txt`, the MCP pin and `HTTP_WRITE_POLICY` unchanged (no route/tool change).

## Tasks / Subtasks

- [x] T1 core `updateStagedPayload` (`staging/update-payload.ts`, exported from `staging/index.ts`): lock → ledger replay → load → op/terminal checks → `commitUntrackedProposals` → `withTransaction` (writeFile + upsertStagedWrite) (AC 1-4, 8)
- [x] T2 route: parse → `oneDirectCallAtATime` → ledger pre-check (`directReplay`) → `flushBatchesOf` → core call with `actingHumanProvenance`/`actingIdentityOpt` → map errors → replay on tx replay (AC 5-6, 8)
- [x] T3 core tests: commit made + clean tree; rebuild equals live row; clone sees edit; untracked proposal committed first; replay no second commit (AC 1-3, 5)
- [x] T4 server tests: clean tree, replay + `x-replayed`, other args 409, approve/edit both orders, auth-mode attribution (person and token), branch (AC 4-7)
- [x] T5 update the old "last-writer-wins" test; full verification

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor): 11 patches applied, 5 deferred, 4 dismissed.

- [x] [Review][Patch] Core replay answered any ledger row under the request id (no operation, fingerprint or principal check): a second core caller could get another call's answer and lose its edit [packages/core/src/staging/update-payload.ts] — required `replayMatches`; a mismatch is `request_id_reused` with the stored row (the route turns it into the 35.4 409). Test: core "not the identical call".
- [x] [Review][Patch] The patch could change any payload key (id, target, relations) while the queue row kept the old target, and the patched payload was never checked [update-payload.ts] — required `fields` (route: the whitelist); any other key that changes is `invalid`, nothing written; the route still validates the `tags` values. Test: core "outside `fields`".
- [x] [Review][Patch] A throwing or non-object patch escaped as an unhandled 500 [update-payload.ts] — `invalid` (400), nothing written. Same test.
- [x] [Review][Patch] An edit that changes nothing still made a timestamp-only commit [update-payload.ts, routes/update-staged-payload.ts] — `{ ok: true, unchanged: true }` without commit or ledger row; the route answers `status: 'unchanged'` (web type widened). Tests: core + server "changes nothing".
- [x] [Review][Patch] The proposal's open batch was flushed before anything was checked, also for edits then refused [routes/update-staged-payload.ts] — flush only for an open proposal of the requested operation. Test: server "refused edit does not flush".
- [x] [Review][Patch] A failed commit's cause was never logged (the generic 35.6 body points at the log) [routes/update-staged-payload.ts] — `update_staged_payload_failed` at error level with the cause (redacted by the logger), Problem `markLogged`. Test: server "failed commit is a generic 500".
- [x] [Review][Patch] AC8 rollback untested [update-payload.test.ts, update-staged-payload-tx.test.ts] — pre-commit hook refuses the commit: file, row, HEAD and tree as before, the proposal still editable.
- [x] [Review][Patch] AC4 "both orders started concurrently" not proven (the race loop accepts either winner) [update-payload.test.ts] — both calls queued on the held write lock in each order: edit first → approval applies the edit; approve first → edit `decided`, approval stands.
- [x] [Review][Patch] AC1/AC6 commit `provenance:` and `batch_id:` lines not asserted [update-payload.test.ts, update-staged-payload-tx.test.ts, auth/tokens.test.ts] — asserted for a person (`human`) and a token (`agent:…/tok-v1`).
- [x] [Review][Patch] T3 listed core rebuild and clone cases that were only in the server test [update-payload.test.ts] — core "survives an index rebuild (equal row) and a fresh clone".
- [x] [Review][Patch] Commit subject built from file- and caller-derived strings without stripping newlines (trailer forgery) [update-payload.ts] — control characters become spaces. Test: core "subject stays one line".
- [x] [Review][Defer] Pre-commit of an unbuffered proposal attributed to the editor, and kept after a failed edit — deferred, pre-existing (Story 26.9 decisions)
- [x] [Review][Defer] Row without its staging file answers 404 and stays queued — deferred, pre-existing (`loadStagingFile`)
- [x] [Review][Defer] Edited open proposals look unedited on the Review screen — deferred, UI story
- [x] [Review][Defer] Proposal on another branch than the acting one answers 404 without naming it — deferred, pre-existing (approve/reject too)
- [x] [Review][Defer] Approve/reject subjects interpolate `target_entity` unsanitised — deferred, pre-existing
- Dismissed: lock-order deadlock (the repo lock is re-entrant; nothing holds it while waiting on `oneDirectCallAtATime`; only the edited file is committed); replay after a later edit/decision answers "updated" (35.4 replay semantics); branch-scoped ledger (one ledger across branches since 29.5, `RequestIdReusedError`); AC1 "exactly one commit" wording vs. the pre-edit commit (recorded as behaviour change 4).

## Dev Notes

### Current state / what changes / must preserve

- `packages/server/src/routes/update-staged-payload.ts` — keep `parseBody`, the whitelist and response shape `{ request_id, staged_request_id, status: 'updated', batch_id? }`; keep the 409/404/400/500 mappings and the batch-id log line. Replace the write section with the core call.
- `packages/core/src/staging/reject.ts` — model for the new core function (lock, replay short-circuit before load, `loadStagingFile`, `commitUntrackedProposals`, `withTransaction`, row restore on failure).
- `packages/server/src/operations/direct-ledger.ts` — reuse unchanged.
- `packages/server/src/operations/flush-batch.ts` — `flushBatchesOf` before the core call (as approve/reject do).
- `write-lock.test.ts` "a staged-payload edit waits for the write lock" and `staging-archive-26-9.test.ts` must still pass.

### Testing

- Server inject tests beside `routes/update-staged-payload.test.ts` (temp repos, invented data). Auth mode: follow `auth/tokens.test.ts` helpers. Branch: follow an existing branch route test (`X-Rootline-Branch`, `enableBranches`).
- Core tests in `packages/core/src/staging/update-payload.test.ts` with the staging test helpers.

### References

- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md#Top 10 #7, I-8]
- [Source: _bmad-output/project-context.md Top-10 #1]
- [Source: docs/design/git-refs-spec.md §3, §6 (35.4 as-built)]
- [Source: _bmad-output/implementation-artifacts/35-4-git-ref-and-ledger-races.md (direct ledger), 35-2 (token attribution)]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- The six new server tests (5 in `update-staged-payload-tx.test.ts` other than the race, 1 in `auth/tokens.test.ts`) were run red against the old route (HEAD copy swapped in): all failed; the race test passed on the old code too (the write lock already serialised them) and stays as a guard.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created
- **What was wrong:** the route rewrote the tracked `staging/<batch>/<id>.md` with `fs.writeFile` under the lock and never committed it (dirty checkout, sync blocked, edit lost on re-clone), stamped `updated_by: { kind: 'human' }` for everyone (tokens too), had no request ledger (a repeated request id re-applied), and notified listeners by hand.
- **Built:** core `updateStagedPayload` (`packages/core/src/staging/update-payload.ts`, exported): under the repo write lock — ledger replay first (answers even after the proposal was decided) → `loadStagingFile` → terminal / operation / object checks → `commitUntrackedProposals` → `withTransaction` (`tx.writeFile` + `tx.upsertStagedWrite`), one commit `update_staged_payload(<op>): edit proposed <op> (tags)` with `batch_id` of the proposal and a `staged_request_id` trailer; row restored on failure. The route keeps parsing/whitelist/response/status codes and now: `oneDirectCallAtATime` → ledger pre-check with 35.4's `directReplay` → `flushBatchesOf` (the proposal's waiting batch is committed as its proposer) → core call with `actingHumanProvenance()` (person, or the token's agent provenance) and `actingIdentityOpt(ctx)` (author, Via-Token); it stores `directLedgerData('update_staged_payload', fingerprint, answer, principal)`.
- **Behaviour changes:** (1) every edit is a git commit; (2) a repeated `x-request-id` with the same arguments answers the first answer with `x-replayed: true` (was: applied again); with other arguments, or from another principal, `409 request_id_reused`; (3) `updated_by` / commit provenance are the acting person (`user` in auth mode) or the token; (4) an unflushed batch is committed before the edit; (5) 500 on a failed commit is a generic "could not be committed" (no raw error text, in line with 35.6).
- **Deviations (conservative):** (a) request id is the existing `x-request-id` header (the web client already sends a fresh one per call); no body `_request_id` added, since there is no MCP tool and no new field; (b) the `staged_writes` row keeps the proposal's `proposed_at` (it used to be set to the edit time, which a rebuild from the files undid — the row must equal what a rebuild gives); an edited proposal no longer jumps in the queue's time order; (c) the ledger row uses the 35.4 direct shape (`mode: 'direct'`) so the existing replay/409 rules apply unchanged; (d) no doc change beyond code comments: no route, tool, capability or policy changed (`permissions.ts`, `local-mode-routes.txt`, MCP pin, `HTTP_WRITE_POLICY` untouched).
- **Tests:** core `staging/update-payload.test.ts` (4: one commit + clean tree + attribution + `proposed_at` kept; replay without a second commit; decided/unknown/other op refused with nothing changed; untracked proposal committed first). Server `routes/update-staged-payload-tx.test.ts` (6: structured commit with only the staging file; rebuild row equals live + fresh clone has the edit; replay, 409 on other args, replay after approval, concurrent retries one commit; approve vs edit both orders and 4 races; buffered batch flushed first; branch commit lands on `dev`, main untouched, 404 on main). `auth/tokens.test.ts` 35.7 case (session = person with `user`, author; token = agent + user, Via-Token; other principal's id 409). The Story 6.3 "last-writer-wins" test now passes as a true replay (unchanged).
- **Code review (2027-01-01):** decisions, conservative: (1) core only edits the caller's `fields` and replays only what `replayMatches` accepts, so the 35.3 policy plus the route stay the one place for who may edit what; (2) value validation stays in the route (`validateTagsArray`, as before) — core refuses any other key changing, so nothing unvalidated is committed; (3) a no-op edit answers `status: 'unchanged'` (new response value, as other writes answer) with no commit and no ledger row; (4) a refused edit no longer flushes the proposal's open batch; (5) a failed commit logs its cause (`update_staged_payload_failed`) and keeps the generic 35.6 body. Review verification: build 0, typecheck 0, lint 0 errors (4 pre-existing warnings), vitest 479 files passed + known blob-maintenance flake (passes alone) / 4493 tests passed, 34 skipped; Playwright 189 passed / 3 skipped.
- **Verification:** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 480 files passed / 2 skipped, 4483 tests passed / 34 skipped; Playwright (own server, :3997) 189 passed / 3 skipped.

### File List

- packages/core/src/staging/update-payload.ts (new)
- packages/core/src/staging/update-payload.test.ts (new)
- packages/core/src/staging/index.ts
- packages/server/src/routes/update-staged-payload.ts
- packages/server/src/routes/update-staged-payload-tx.test.ts (new)
- packages/server/src/auth/tokens.test.ts
- packages/web/src/api/entities.ts (review: `status: 'unchanged'`)
- _bmad-output/implementation-artifacts/deferred-work.md (review)
- _bmad-output/implementation-artifacts/35-7-update-staged-payload-transaction.md (new)
- _bmad-output/implementation-artifacts/sprint-status.yaml (gitignored)

## Change Log

- 2027-01-01: Story 35.7 implemented — `update_staged_payload` is one committed write through core `updateStagedPayload`/`withTransaction`, replayed by request id (35.4 ledger), attributed per 35.2, proposal batches flushed first; works on branches. Status → review.
- 2027-01-01: Code review: 11 patches applied, 5 deferred, 4 dismissed. Status → done.
