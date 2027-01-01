# Story 35.4: Git ref and ledger races

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story on dev, authorised by the owner; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.4; architecture-review-2027-01-01.md Top 10 #4, I-4, I-5, I-6; deferred-work.md "Deferred from: code review of 35-2" (item 1) and "… of 35-3" (item 3). Surveyed on dev at e3645ae. -->

## Story

As the owner of an archive that syncs to GitHub and that agents change on branches over retries,
I want sync, update-from-main, discard and retried direct writes to record exactly what happened,
so that a write landing at the wrong moment never produces a false "re-clone" alarm, a fake success, a silently lost commit, or a replay that answers something the first call never did.

## Scope

**In:** three ref/ledger races in `packages/core/src/git/` (sync push sha, `update_branch_from_main` ledger order, discard blocks writes before reading the tip), each with a deterministic regression test that fails on the old code; the 35.2/35.3 deferral on `_request_id` replays that flip between direct and staged (`packages/server/src/routes/write-route-helper.ts`, `operations/execute.ts`).

**Out:** refs sync (`sync-refs.ts`, already pushes by SHA since 29.10), git helper consolidation (35.11), `update_staged_payload` (35.7), error redaction (35.6). No new routes, tools, capabilities, settings, schema fields or dependencies.

## Evidence (verified against the code at e3645ae)

- **I-4 / #4a confirmed (line numbers moved).** `git/sync.ts` `syncWithRemote.run`: inside `withRepoWriteLock('git-sync')` the callback decides `push: ahead > 0` (~`:346`); after the lock, `git push … HEAD:refs/heads/<branch>` (~`:356`) and then `update-ref refs/remotes/<remote>/<branch> HEAD` (~`:362`). A write committing on main between the push resolving HEAD and the `update-ref` makes the remote-tracking ref name a commit the remote never got. Next run: `before` = that commit, the fetch brings the real remote tip, `before` is not an ancestor → `blocked` "GitHub's history was rewritten; re-clone" (~`:303`), and the scheduler pauses.
- **I-5 / #4b confirmed.** `git/merge.ts` `updateBranchFromMain`: `withTransaction({ skipGitCommit: true })` returns `{ operation, fingerprint, result: summary }`, and `with-transaction.ts:612` records the ledger row `{ ok: true, data }` (no `commitSha`) before the caller's `write-tree` / `commit-tree` / `update-ref` (~`merge.ts:890-900`). If those fail, files are rolled back but the row stays; a retry's `replayOf` (~`:439-446`) rebuilds `entry` from `prior.data` and answers `summary` — no commit, no `status`: a fake success.
- **I-6 / #4c confirmed.** `git/branches.ts` `discardBranch` (~`:201-233`): under main's `refs` lock it reads `tip`, reads meta and `promoted`, then calls `opts.forget(name)` — the step that refuses while a write lease is live (`branch-context.ts` `forget`: pins, leases, dirty). A branch write that commits in the worktree between the tip read and `forget` is not in the `discarded/` tag and `git branch -D` drops it (reflog only). After `forget` the worktree is gone, and reopening the branch needs main's `refs` lock (held by the discard), so no write can land after `forget`.
- **Deferral (35.2 #1, 35.3 #3) confirmed.** The direct path in `write-route-helper.ts` runs `existing`, `buildPayload` and `withTransaction` with no ledger check; on `result.replayed` it answers `{ status: 'applied', ...directResultIds(payload) }` with ids minted by the retry's `buildPayload`, checking neither operation nor fingerprint. A call first staged (row from `stage()`) and retried direct (token gained `approve`, workspace off) answers `applied` although nothing was applied. The reverse (first direct, retry staged) is refused 409 by `stageOperation`'s replay check ("a different kind of write") on `stage()`, but on main `existing` runs first and can answer `unchanged` instead.

## Acceptance Criteria

1. **Sync records the pushed sha (I-4).** `syncWithRemote` resolves the sha to push inside the `git-sync` lock, pushes `<sha>:refs/heads/<branch>` (not `HEAD:`), and records `refs/remotes/<remote>/<branch>` as that sha. A commit landing during the push stays local and is pushed by the next run (`pushed`), never `blocked` "history was rewritten". Regression test: a test-only hook between the push and the record lands a commit; on the old code the next sync is `blocked`.
2. **Update-from-main ledger after the commit (I-5).** `update_branch_from_main` records its ledger row only after `update-ref` succeeded: `withTransaction` gets an option to not record (new `recordRequest: false`, default unchanged), used only by `updateBranchFromMain`. `replayOf` also treats a legacy transaction row for `update_branch_from_main` without a commit as "not done" (the retry runs again), so rows written by the old code heal. Regression test: the branch ref's lock file makes `update-ref` fail; the retry (lock removed) really updates (`status: 'updated'`, a commit on the branch); on the old code it answers a summary with no commit.
3. **Discard blocks writes first (I-6).** `discardBranch` checks the branch exists (404 otherwise), calls `opts.forget(name)`, and only then reads the tip, meta and `promoted` tag; all inside main's `refs` lock as before. A refusal from `forget` still changes nothing. Regression test: a `forget` that lands a commit on the branch before it returns (a write finishing just before writes are blocked); the `discarded/` tag keeps that commit. On the old code the tag misses it.
4. **Direct replays answer what happened (deferral).** The direct path records `{ mode: 'direct', operation, fingerprint, ids }` as its transaction result and checks the ledger after `parseArgs`, before `validateAsync`/`existing`/`buildPayload`:
   - same operation and fingerprint, first call direct → `{ status: 'applied', ...ids of the first call }`, `x-replayed: true`;
   - first call staged (a staged-write row for the id) → `409` `request_mode_changed` ("was staged for review the first time, nothing was applied; see the Review queue; mint a fresh ULID for a new call");
   - other operation/arguments, or a row without the direct marker (legacy or another kind of write) → `409` `request_id_reused`;
   - the same checks on the transaction's own replay (a concurrent retry that waited for the lock).
   On main's staged path, a retry whose first call was direct → `409` `request_mode_changed` before `existing` (HTTP and MCP both use `stageOperation`).
5. Regression tests for AC4 (HTTP, inject): direct → direct retry answers the first ids; staged → direct retry (token gains `approve`) answers 409 `request_mode_changed` and applies nothing; direct → staged retry (token loses `approve`) answers 409 `request_mode_changed`; direct retry with other args answers 409 `request_id_reused`.
6. Race tests are deterministic (hooks/barriers or lock files, no sleeps), use temp repos and local bare remotes only.
7. **Docs:** git-refs-spec as-built notes (§9 update ledger, §10 sync push sha, §3/§11 discard order, §6 retries); deferred-work items marked resolved; no new routes/tools/capabilities; `permissions.ts`, `local-mode-routes.txt` and the MCP tool pin unchanged.

## Tasks / Subtasks

- [x] T1 sync: resolve push sha in the lock, push and record it; `SyncOptions.testHooks.afterPush` (test only) (AC 1)
- [x] T2 withTransaction `recordRequest: false`; `updateBranchFromMain` uses it; `replayOf` rejects commit-less legacy update rows (AC 2)
- [x] T3 discard: exists check → `forget` → tip/meta/promoted (AC 3)
- [x] T4 direct-path ledger check + marker; staged path mode check (AC 4)
- [x] T5 tests: sync race, update retry, discard race (core); replay matrix (server) (AC 1-6)
- [x] T6 docs + deferred-work (AC 7)
- [x] T7 full verification: build, typecheck (exit code), lint, vitest, Playwright

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor): 11 patch, 2 defer, 9 dismissed.

- [x] [Review][Patch] Discard: fallible steps ran after `forget` closed the worktree (meta read, tag write), so a failure left a half-discarded branch against Review 29.8's "a failure stops the discard" [packages/core/src/git/branches.ts `discardBranch`] — the open commit is read, the tag name checked free and the message file made before `forget`; meta is read again for the final tip after it.
- [x] [Review][Patch] Spec §11 contradicted itself on discard order (Review 29.8 bullet still said "read before anything changes") [docs/design/git-refs-spec.md]
- [x] [Review][Patch] Update from main: a stop or ledger failure between `update-ref` and the row let a retry answer `up_to_date` or run a second update under the same id [packages/core/src/git/merge.ts `updateBranchFromMain`] — the row (with its commit) is written just before `update-ref` and answers only once that commit is on the branch; a row whose commit never got there is dropped and the update runs; a failed `update-ref` drops it.
- [x] [Review][Patch] `recordRequest: false` released the request-id claim before the update's row existed, so another branch could apply the same id in between [packages/core/src/git/merge.ts] — `updateBranchFromMain` holds `claimRequest` for the whole update.
- [x] [Review][Patch] Direct replays and their 409 details were not scoped to the principal: another account got the first caller's answer (its ids, `x-replayed`) or learned the operation [packages/server/src/operations/direct-ledger.ts, execute.ts, apply-on-branch.ts, routes] — rows record `ledgerPrincipalOf` (the account; a user's tokens are one principal); another principal gets a plain `409 request_id_reused`.
- [x] [Review][Patch] A direct retry sent while the first call was still running could answer `existing`'s `unchanged`/`exists` or a validation error for a write that landed [packages/server/src/routes/write-route-helper.ts, create-person.ts, attach-portrait-to-person.ts] — direct calls with one request id run one after the other (`oneDirectCallAtATime`), so the retry answers from the ledger.
- [x] [Review][Patch] On a branch, a retry switching between direct and the staged form answered `applied` without ids (direct first) or `409 request_id_reused` (staged form first) [packages/server/src/operations/direct-ledger.ts, apply-on-branch.ts] — both shapes are one family there and answer the first call's ids.
- [x] [Review][Patch] Staged → direct answered `request_mode_changed` for any operation/arguments, and fell to a generic 409 once the proposal was approved or rejected (its staged-write row removed) [packages/server/src/operations/direct-ledger.ts `directReplay`] — compares the stored fingerprint/operation (else `request_id_reused`) and recognises the staged ledger row itself.
- [x] [Review][Patch] The staged path ran `validateAsync` before the mode check, so a staged retry of a direct call could get a validation error instead of `request_mode_changed` [packages/server/src/operations/execute.ts]
- [x] [Review][Patch] Sync: `ahead` after a push was counted against a tracking ref whose update error was swallowed, and the update could move a newer tracking tip back [packages/core/src/git/sync.ts] — `update-ref` only over the value read in the lock; `ahead` counts commits beyond the pushed sha.
- [x] [Review][Patch] The direct ledger row stores `answer`, not `ids` as AC4 says, without a deviation note [story Completion Notes] — deviation (g) added.
- [x] [Review][Defer] Every `withTransaction` write records its ledger row after its git commit; a stop in between makes a retry apply again [packages/core/src/transaction/with-transaction.ts] — deferred, pre-existing since 7.2
- [x] [Review][Defer] Staged replays on main are not scoped to a principal (answer is only `staged`, nothing applied) [packages/server/src/operations/execute.ts] — deferred, pre-existing (`stage()` stores no principal)

Dismissed (9): possible deadlock of discard's `refs` lock against a pool open (`forget` already refuses while an open is pending under the lock, Review 29.2); the legacy-row drop hitting finished pre-35.4 updates (same-branch rows are upserted, so a finished update's row was overwritten with its commit); a staged and a direct call with one id both landing (both go through the transaction lock and ledger; the second answers a 409); raw-args fingerprints (both paths fingerprint the body without `direct_execute`/`_provenance`/`_batch_id` with the same stable function); sync pushing `HEAD` (the lock checks HEAD is `refs/heads/main`); the "cannot lock ref" retry pattern (pre-existing, one harmless extra round); the direct pre-check answering before permission checks (routes are gated before the handler; scoping covered by the principal patch); legacy pre-35.4 direct rows answering `request_id_reused` (deviation (d), conservative); T1 ticked without `testHooks.afterPush` (deviation (a)).

## Dev Notes

### Current state and what changes

- `packages/core/src/git/sync.ts` — `run(attempt)`: fetch outside the lock, merge/ff inside `git-sync` lock, push outside. The locked callback already reads `now = HEAD` after the merge; return it as `pushSha`. Keep the single rejection retry (`run(1)`), the `pushOnly` path, index-head writes and `MAIN_SYNCED` refs step unchanged.
- `packages/core/src/transaction/with-transaction.ts` — line ~612 `recordProcessedRequest`. New option only skips that line; claim/replay at entry unchanged (the caller's `replayOf` is the one that answers update retries).
- `packages/core/src/git/merge.ts` — `updateBranchFromMain` already records `{ operation, fingerprint, result }` after `update-ref` (line ~904); with the tx row gone that row is the only one. `merge_branch` and `undo_merge` commit inside the transaction (`commitSha` present) — unchanged.
- `packages/core/src/git/branches.ts` — `discardBranch`; `forget` is re-entrant on main's `refs` lock (`branch-context.ts:398`). Meta read failing after `forget` leaves the branch (worktree closed, reopens on next use) — acceptable, nothing lost.
- `packages/server/src/routes/write-route-helper.ts` — direct branch; follow `operations/apply-on-branch.ts` (stored `{ operation, fingerprint, ids }`, 409 on mismatch). Fingerprint via `requestFingerprint(op.name, args)` (`operations/execute.ts`).
- `packages/server/src/operations/execute.ts` — on main (no acting branch), before `existing`: a prior row whose data has `mode: 'direct'` → 409 `request_mode_changed`.

### Must preserve

- Replays of staged writes (same call → `{status:'staged'}`, other call → 409) and branch writes (apply-on-branch) unchanged; `x-replayed` header.
- `RequestIdReusedError` across branches still maps to 409 `request_id_reused` (error-handler).
- Sync outcomes, counts and the refs step unchanged for every non-racing case.

### Testing

- Core: vitest in `packages/core/src/git/{sync,merge,branches}.test.ts` with `test-repo.ts` helpers; temp repos, local bare remotes.
- Server: inject tests beside the 35.2 token-direct tests (`packages/server/src/routes/*token*.test.ts` or similar).

### References

- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md#Top 10 #4, I-4, I-5, I-6]
- [Source: docs/design/git-refs-spec.md §9, §10, §3]
- [Source: _bmad-output/implementation-artifacts/deferred-work.md — 35-2 item 1, 35-3 item 3]
- [Source: _bmad-output/implementation-artifacts/29-5-*, 29-6-*, 29-10-* — ledger per branch, replayOf under the lock, push by SHA for branches]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Each regression test was run red against the old code first: sync (recorded `refs/remotes/origin/main` was the mid-push commit), update retry (answered a summary with no `status`/`commit`), discard (tag missed the late commit), server replay matrix (retry answered a freshly minted album id; stash of the four server sources).

### Completion Notes List

- **Race 1, sync (I-4):** `syncWithRemote` returns `pushSha` (main's tip resolved inside the `git-sync` lock) from the locked step; the push sends `<pushSha>:refs/heads/<branch>` and `update-ref refs/remotes/<remote>/<branch> <pushSha>`. The result's `ahead` after a push is now computed (1 when a commit landed mid-push) instead of a fixed 0.
- **Race 2, update from main (I-5):** new `withTransaction` option `recordRequest` (default true; `false` skips the ledger row), used only by `updateBranchFromMain`, whose own row is written after `update-ref`. `replayOf` drops a commit-less update row left by earlier code (new `dropProcessedRequest` in `transaction/idempotency.ts`, internal, not exported from the package index) and runs the update; `updateBranchFromMain` never commits from a replayed (unapplied) transaction (409 `request_id_reused`).
- **Race 3, discard (I-6):** `discardBranch` checks existence (404), calls `forget`, then reads tip, meta and the promoted tag — all under main's `refs` lock as before.
- **Deferral (35.2 #1 / 35.3 #3):** new `server/src/operations/direct-ledger.ts`. All three direct paths (`registerWriteRoute` `allowDirect`, `create-person`, `attach-portrait-to-person`) record `{ mode: 'direct', operation, fingerprint, answer }` and check the ledger right after `parseArgs` (before `validateAsync`/`existing`/`buildPayload`), and again on the transaction's own replay. Same call → the first answer (`x-replayed: true`); first staged → `409 request_mode_changed`; other args/operation or an unmarked row → `409 request_id_reused`. `stageOperation` on main: a retry of a direct call → `409 request_mode_changed` (or `request_id_reused` for other args) before `existing`.
- **Deviations (conservative):** (a) the sync race test uses a git `pre-push` hook to land the commit mid-push, so no test-only hook was added to `SyncOptions` (T1's `testHooks.afterPush` not needed); (b) the update failure is injected with git's own `refs/heads/b1.lock` file, no code hook; (c) `create-person` and `attach-portrait` direct paths were fixed too (same bug; 35.10 will fold them into `registerWriteRoute`); (d) a direct write recorded before 35.4 (no marker) answers `409 request_id_reused` on retry rather than a guessed answer; (e) a new Problem code `request_mode_changed` (409) — no new routes, tools, capabilities or dependencies; (f) if reading branch meta fails after `forget`, the worktree is already closed (it reopens on next use; nothing lost).
- **Tests added:** core `sync.test.ts` (commit landing during the push), `merge.test.ts` (retry after failed update-ref; legacy commit-less row), `branches.test.ts` (write landing before forget is in the tag; a held lease refuses the discard, nothing changed); server `auth/tokens.test.ts` (direct→direct first ids, other args 409, direct→staged 409, staged→direct 409 for albums and create_person).
- **Verification:** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 468 files passed / 2 skipped, 4373 tests passed / 34 skipped; Playwright (own server, :3997) 189 passed / 3 skipped.
- **Deviation (g):** the direct ledger row stores the whole first `answer` (status and ids), not only `ids` as AC4 words it; a replay returns exactly the first response.
- **Code review (2027-01-01), 11 patches:** discard tries its fallible steps (open commit, tag name free, message file) before `forget` and reads meta again after it; an update's ledger row (with its commit) is written just before `update-ref` and answers only once that commit is on the branch (a row whose commit never got there is dropped and the update runs; a failed `update-ref` drops it), and the request id stays claimed for the whole update; direct rows name their principal (`ledgerPrincipalOf`: the account, a user's tokens are one), so another principal gets a plain `409 request_id_reused` and no replay; direct calls with one request id run one after the other (`oneDirectCallAtATime`); on a branch direct and staged-form retries answer the first call's ids; staged → direct compares operation/fingerprint and recognises the staged ledger row after review; the staged path checks the mode before `validateAsync`; sync moves the tracking ref only from the value read in the lock and counts `ahead` against the pushed sha; spec §6/§9/§10/§11 as-built notes. Behaviour changes: a discard whose tag name is taken is `409 branch_conflict` with nothing changed; a direct retry of another account's id is `409 request_id_reused` (was the first answer); a staged → direct retry with other arguments is `request_id_reused` (was `request_mode_changed`), and after the proposal was reviewed still `request_mode_changed` (was `request_id_reused`). Tests (each red on the reviewed code): core `merge.test.ts` (recorded commit not on the branch runs again, then replays after main moves; claim held for the whole update), `branches.test.ts` (taken tag name stops before `forget`), `sync.test.ts` (`ahead` against the pushed sha when the tracking ref can't be updated); server `auth/tokens.test.ts` (other principal, staged-then-reviewed, staged with other args, concurrent retry), new `operations/direct-ledger.test.ts` (one call at a time per id, staged mode check before `validateAsync`, branch flip both ways). 2 deferred (deferred-work.md).
- **Review verification:** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 469 files passed / 2 skipped, 4381 tests passed / 34 skipped; Playwright (own server, :3997) 189 passed / 3 skipped.

### File List

- packages/core/src/git/sync.ts
- packages/core/src/git/sync.test.ts
- packages/core/src/git/merge.ts
- packages/core/src/git/merge.test.ts
- packages/core/src/git/branches.ts
- packages/core/src/git/branches.test.ts
- packages/core/src/transaction/with-transaction.ts
- packages/core/src/transaction/idempotency.ts
- packages/server/src/operations/direct-ledger.ts (new)
- packages/server/src/operations/execute.ts
- packages/server/src/routes/write-route-helper.ts
- packages/server/src/routes/create-person.ts
- packages/server/src/routes/attach-portrait-to-person.ts
- packages/server/src/auth/tokens.test.ts
- packages/server/src/operations/direct-ledger.test.ts (new, code review)
- packages/server/src/operations/apply-on-branch.ts (code review)
- docs/design/git-refs-spec.md
- _bmad-output/implementation-artifacts/deferred-work.md
- _bmad-output/implementation-artifacts/35-4-git-ref-and-ledger-races.md (new)
- _bmad-output/implementation-artifacts/sprint-status.yaml (gitignored)

## Change Log

- 2027-01-01: Story 35.4 implemented — sync pushes and records the sha resolved in the lock; update-from-main ledger row after the commit; discard blocks writes before reading the tip; direct-write replays answer the first call or 409 (`request_mode_changed` / `request_id_reused`). Status → review.
- 2027-01-01: Code review: 11 patches applied, 2 deferred, 9 dismissed. Status → done.
