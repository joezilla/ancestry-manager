# Story 25.2: Serialize git-touching writes and fix the hung approval

Status: done

<!-- Created 2026-12-23 by bmad-create-story. Epic 25 rescoped from the 25.1 baseline (epics.md "Rescope 2026-12-23"). Sprint plan S1. -->

## Story

As the owner of the archive, running AI agents and the web app against it at the same time,
I want every write that touches git or the canonical store to take its turn, commit only its own files, and roll back only its own files,
so that two agents (or an agent and me in the UI) never corrupt each other's work, no MCP call hangs or times out because of a git lock, and nothing that was staged silently disappears.

## Context: what the 25.1 baseline proved

`_bmad-output/implementation-artifacts/perf/25-1-baseline-2026-12-23T20-45-11-263Z.md` (scenario S2, two agents at once, reproduced in three runs):

- 40 `git.lock_conflict`, 23 failed `git add`, 20 failed `git commit`.
- 1 bulk-approve rollback, whose own `git reset --hard` failed on the lock.
- `end_batch` returned 500 and logged "final flush failed; leaving batch open for retry".
- **One `bulk_approve_staged_writes` call never completed.** The client timed out at 60 s, and the redacted extract `…server-extract.jsonl` has an `mcp_tool` completion line for only one of the two calls.
- With one agent (S1) the event loop is not blocked (net p99 47 ms), so **a mutex is enough. No worker thread.**

Code analysis for this story found **three defects**, not one:

1. **No serialization.** Writers run git concurrently, so `.git/index.lock` conflicts are expected.
2. **Commits sweep in other writers' files.**
   - Bulk approve and bulk reject stage with `git add -A`: `core/src/staging/bulk-approve.ts` ~l.454, `bulk-reject.ts` ~l.321.
   - The comment there assumes "the only dirty files are exactly what we just wrote". That is **false**: batched staging (Story 7.2, `skipGitCommit` plus the `BatchCommitBuffer`) deliberately leaves another batch's staging files uncommitted in the working tree until its chunk flush. `git add -A` commits them under the wrong commit message and provenance.
   - `gitCommit` / the flush commit use `git commit -m` without a pathspec, which commits *everything staged*, including files another writer has `git add`-ed.
3. **Rollbacks delete other writers' files.**
   - Every failure path calls `gitResetHard()` (`git reset --hard HEAD`): `with-transaction.ts` (3×), `bulk-approve.ts`, `bulk-reject.ts`.
   - That deletes **every** uncommitted change, including other batches' pending staging files.
   - Their buffer entries then point at missing files, so the next flush fails. This is the `end_batch` 500 in S2.
   - Likely also part of the hung-approval story, but **verify, don't assume**.

## Acceptance Criteria

1. **One write lock per data repo.** A new core module provides `withRepoWriteLock(dataRepoRoot, label, fn, opts?)`.
   - **Order:** FIFO, per resolved repo path (different repos don't block each other).
   - **Re-entrant:** a nested call inside the same async context (via `AsyncLocalStorage`) runs immediately, so `bulkApprove` → `withTransaction` does not deadlock.
   - **Release:** the lock is released on success, throw and rejection.
   - **Bounded wait:** a waiter that exceeds its timeout is removed from the queue, without disturbing order, and gets `RepoBusyError`. The default comes from `ANCESTRY_WRITE_LOCK_TIMEOUT_MS`, default `30000`.
   - **Idle wait:** `whenRepoIdle(dataRepoRoot)` resolves once the queue is empty.
   - **Perf mode** (Story 25.1 helpers): spans `write_lock.wait` and `write_lock.held{label=…}`, counter `write_lock.timeout`.
2. **Every git-touching or canonical-store writer takes the lock.** Each call site below is covered, with one test per site proving it serializes:
   - `withTransaction`: the **whole** call, user fn included, so read-modify-write is atomic.
   - The chunk flush in `flushBatchCommits`: inside its existing per-batch chain.
   - `bulkApprove` / `bulkReject`: **per chunk** (transaction + commit + recovery), so other writers can interleave between chunks.
   - Startup recovery (`server/src/recovery.ts`).
   - The "batch closed during in-flight stage" single-file commit (`server/src/operations/execute.ts` ~l.290–310).
   - The direct staging-file write in `server/src/routes/update-staged-payload.ts`.

   **Out of scope** (document why in code comments): forward-only migrations in `core/migrations/`. They run at boot before the server serves, under the documented exception.
3. **Commits include only their own paths.**
   - `gitCommit` gains an optional pathspec and commits with `git commit -m <msg> -- <paths>`; `withTransaction` passes exactly the paths it wrote or deleted.
   - The chunk flush commits only the pending entries' paths.
   - Bulk approve/reject no longer use `git add -A`. `withTransaction` returns the repo-relative paths it wrote or deleted (`writtenPaths`, also when `skipGitCommit` is set), and they add and commit exactly those.
   - Recovery and the post-close commit pass their paths too.
   - Deleted files must still commit correctly. Test: a transaction that deletes an entity commits the deletion.
4. **Rollbacks touch only their own paths.**
   - A new `gitRestorePaths(cwd, paths)` replaces `gitResetHard` in `withTransaction` and bulk approve/reject:
     - paths tracked in HEAD are unstaged and restored (`git restore --source=HEAD --staged --worktree -- <paths>`, or the `git reset -q HEAD -- …` + `git checkout HEAD -- …` equivalent);
     - paths new since HEAD are unstaged (`git rm --cached --ignore-unmatch -q`) and deleted from disk.
   - **Regression test:** another batch's pending (uncommitted) staging file survives a failed transaction's rollback, and its later flush commits it.
   - `gitResetHard` stays only for migrations.
5. **The hung approval is explained and fixed.**
   - Reproduce it with the S2 scenario (`pnpm --filter @ancestry-manager/scripts perf:baseline` against a sandbox, see "How to reproduce").
   - Find the root cause with evidence: which await never settles, and why.
   - Fix it, add a regression test that fails before the fix where feasible, and write the root cause and evidence into Completion Notes.
   - If, after AC 1–4, the hang can no longer be reproduced **and** the root cause is shown to be the concurrency defects above, say so with the evidence (before/after runs). "It went away" without a cause is **not** acceptable.
6. **Busy and errors are clear to callers.**
   - `RepoBusyError` becomes Problem Details **503** with a new `ERROR_TYPES.busy` (`https://ancestry-manager.dev/errors/busy`), title "Write queue busy", a `Retry-After: 5` header (HTTP), and a detail stating how long it waited.
   - Mapping: in the HTTP error handler (`plugins/error-handler.ts`), in the MCP CallTool catch (`mcp-tools/register.ts`, as a tool error with that Problem, not `internal`), and in the places that turn `withTransaction` / flush errors into 500s (e.g. `end_batch`), which must pass the busy problem through.
   - No write returns 500 because another writer held the lock.
7. **Shutdown drains the queue.** `index.ts` `shutdown()` flushes pending batches (as today, now through the lock), then awaits `whenRepoIdle(ctx.dataRepoRoot)` with a 30 s cap before closing the index and releasing the PID lock.
8. **Measured acceptance.**
   - Build, prepare a fresh sandbox (`perf:prepare --skip-attachments`), run `perf:baseline` with defaults, and keep the new report (`.md`, `.json`, `.server-extract.jsonl`) under `_bmad-output/implementation-artifacts/perf/`. Add a short Findings/Recommendation as in 25.1.
   - **S2 must show** `git.lock_conflict` = 0, no `tx.rollback_reset` (the counter is renamed, see Tasks), 0 MCP timeouts, 0 MCP errors, both batches fully approved (`writes_accepted` 200/200 and both approvals completed in the extract), and every staging file committed (`git status --porcelain` clean in the sandbox afterwards, reported).
   - **S1 and reads still meet NFR30.** Report `write_lock.wait` p95/p99 for S1 and S2.
9. **No regressions.**
   - The full suite passes; the existing staging, bulk and transaction tests stay green without loosening assertions.
   - Core tests use real temporary git repos and never mock git.
   - Typecheck and lint are clean on touched files.
   - snake_case at every boundary; no `console.*`.

## Tasks / Subtasks

- [x] **T1 — Write lock** (AC 1)
  - [x] `packages/core/src/transaction/repo-write-lock.ts` (+ `repo-write-lock.test.ts`): a per-repo waiter queue (a `Map<string, Waiter[]>` plus a held flag; **not** a promise chain, so timed-out waiters can be removed), with re-entrancy via `AsyncLocalStorage<Set<string>>`, a timeout, `RepoBusyError` (its `waitedMs` and `label` fields), `whenRepoIdle`, and perf spans and counter.
  - [x] Tests: FIFO order across 5 waiters; re-entrant nesting; release on throw; a timeout removes the waiter and the next one proceeds; two repos run in parallel; `whenRepoIdle`.
  - [x] Export from `transaction/index.ts`, and so from `core/src/index.ts`.
- [x] **T2 — Path-scoped git primitives** (AC 3, 4)
  - [x] `git/commit.ts`: `gitCommit(cwd, meta, identity?, paths?)` adds `-- …paths` when given; new `gitRestorePaths(cwd, paths)`. Keep the `gitResetHard` export (migrations).
  - [x] Tests on real temporary repos: commit with a pathspec leaves another staged file staged and uncommitted; restore puts back a modified tracked file, removes a new file, unstages both, and leaves an unrelated dirty file untouched; a deletion commits.
- [x] **T3 — `withTransaction`** (AC 2, 3, 4)
  - [x] Wrap the whole body in `withRepoWriteLock(dataRepoRoot, 'tx', …)`; the idempotency check moves inside the lock, so two retries of the same `request_id` can't both run.
  - [x] Commit with a pathspec (the paths written or deleted).
  - [x] Replace the three `gitResetHard` calls with `gitRestorePaths(writtenPaths)`. Rename the counter `tx.rollback_reset` → `tx.rollback_restore{reason}`, and update `scripts/perf/report.ts` `REQUIRED_COUNTERS` and its tests to match.
  - [x] Return `writtenPaths` in `TransactionResult` (repo-relative, POSIX).
  - [x] **Preserve** phase timings, `skipGitCommit`, `onReplay`, the overlay and the return shapes.
- [x] **T4 — Batch flush, bulk approve/reject** (AC 2, 3, 4)
  - [x] `flushBatchCommits`: take the write lock inside the per-batch chain (`withRepoWriteLock(root, 'flush', () => timeSpan('staging.flush', doFlush))`); commit with the pending paths as pathspec.
  - [x] Re-check the empty-commit trap logic (the `git diff --cached --name-only` check). It must look only at **this flush's** paths (`git diff --cached --name-only -- <paths>`).
  - [x] `bulk-approve.ts` / `bulk-reject.ts`: lock per `processChunk` (the single-item retry inside it is re-entrant); `git add -- <writtenPaths>` instead of `-A`; commit with a pathspec; recovery uses `gitRestorePaths(writtenPaths)`; counter reason `bulk_approve` / `bulk_reject`. Fix the misleading "single-writer" comment.
- [x] **T5 — Other writers** (AC 2)
  - [x] `server/src/recovery.ts`, `server/src/operations/execute.ts` (post-close commit) and `server/src/routes/update-staged-payload.ts` (staging-file write): wrap in the lock with labels `recovery`, `stage_post_close` and `staged_payload`; use pathspec commits where they commit.
  - [x] Grep again for any `git(`, `gitAdd(`, `gitCommit(`, `writeFile(` in `core/src` and `server/src` that writes to the data repo, and list the result in Completion Notes (reads such as `git log` in `quality/stats.ts` need no lock).
- [x] **T6 — The hung approval** (AC 5)
  - [x] Reproduce on the unchanged code first (S2, see "How to reproduce"). Add **temporary** debug logs (`ctx.logger.debug`, never committed) at each await in `executeMcpBulk` → `executeBulkApproveStagedWrites` → core `bulkApprove` → `processChunk` (pre-flight, load staging files, `withTransaction`, `git add`, `git commit`, `rev-parse`, recovery steps, `rebuildStagingIndex`) to find the last step reached. A Node diagnostic report (`node --report-on-signal` + `kill -USR2`) also shows open handles, such as a child process still running.
  - [x] Fix the root cause; add a regression test (core-level, real temporary repo) that reproduces the precondition (e.g. a failed rollback or a missing staging file) and asserts the call settles.
  - [x] Record cause, evidence and fix in Completion Notes.
- [x] **T7 — Busy errors and shutdown** (AC 6, 7)
  - [x] `problem-details.ts`: `ERROR_TYPES.busy` plus a `busyProblem(requestId, waitedMs)` helper.
  - [x] Map `RepoBusyError` in `plugins/error-handler.ts` (503 + `Retry-After`), in the `mcp-tools/register.ts` CallTool catch, and at the error-to-500 sites (`end_batch` flush catch, `write-route-helper`, bulk routes) so busy stays busy.
  - [x] `index.ts` `shutdown()`: await `whenRepoIdle` (30 s cap) after the batch drain.
  - [x] Tests: an HTTP write with the lock held past a short timeout → 503 + `Retry-After` + busy type; the MCP tool → `isError` with the busy problem.
- [x] **T8 — Concurrency integration tests** (AC 2–4, 9)
  - [x] Core, real temporary git repo:
    - (a) 20 concurrent `withTransaction` writes → 20 commits, each with exactly its own file (`git show --name-only`), no errors;
    - (b) a batch with deferred staging files plus a concurrent bulk approval of another batch → the approval commit contains no file of the deferred batch, and the later flush commits all of them;
    - (c) a failed transaction while another batch has pending files → those files survive.
  - [x] Server (`app.inject`): two concurrent bulk approvals of different batches both succeed.
- [x] **T9 — Measure** (AC 8)
  - [x] `pnpm build`; fresh sandbox; `perf:baseline`; keep the report; delete the sandbox; write Findings and Recommendation; copy the key numbers to Completion Notes.
- [x] **T10 — Verify** (AC 9)
  - [x] Full suite, typecheck, lint on touched files.

### Review Findings

<!-- Code review 2026-12-23 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 1 decision-needed, 17 patch, 0 defer, 2 dismissed. -->

- [x] [Review][Decision] Heavy attachment work runs inside the write lock — **resolved 2026-12-23: option (b), fix now in 25.2.** Becomes a patch below.
- [x] [Review][Patch] Move the heavy attachment work out of the lock: compute checksum, ffprobe metadata and PDF text before taking the lock, and re-check cheaply inside (same file, size and sha256) [operations/create-attachment.ts]
- [x] [Review][Patch] Detached work inherits "lock held" and writes without the lock. The extraction queue is enqueued inside the attachment transaction; its `.then()` keeps the AsyncLocalStorage context and its later `withTransaction` skips the lock. Fix: re-entry only while this acquisition still holds the lock (token check), run the extraction queue outside the lock context, and re-enqueue on busy instead of marking the extraction failed [repo-write-lock.ts, attachments/extraction-queue.ts]
- [x] [Review][Patch] Rollback deletes or reverts files it never created. `gitRestorePaths` deletes every path not in HEAD (another batch's untracked staging file, an upload) and restores tracked paths to HEAD, losing earlier uncommitted edits; `intendedRelPaths` includes paths never written; the `ls-tree` catch swallows all errors and C-quotes non-ASCII paths. Fix: snapshot each path's pre-transaction content and restore exactly that (delete only paths that didn't exist before), unstage independently (allSettled), and expose `rollback()` on the transaction result for `skipGitCommit` callers (bulk) [git/commit.ts, with-transaction.ts, bulk-approve.ts, bulk-reject.ts]
- [x] [Review][Patch] An empty path list still commits everything staged. A transaction with no written paths calls `gitCommit` without a pathspec. Fix: `gitCommit` refuses an empty path list [git/commit.ts, with-transaction.ts]
- [x] [Review][Patch] A busy error part-way through a bulk run discards results that are already committed. `RepoBusyError` escapes `bulkApprove`/`bulkReject` after earlier chunks committed and returns 503 "nothing was written"; bulk-reject then skips unlinking binaries. Fix: catch busy per chunk, mark that chunk's items failed with a busy problem, return the partial result, and don't cache idempotency [bulk-approve.ts, bulk-reject.ts]
- [x] [Review][Patch] Shutdown waits for idle while still accepting writes. Fix: stop HTTP/MCP first, then flush buffers, `whenRepoIdle` (cap), then close the index and release the PID lock [server/src/index.ts]
- [x] [Review][Patch] Busy still becomes 500 in places, and the busy response is incomplete. smart-groups, saved-views and export-gedcom catch-alls turn busy into 500; HTTP `end_batch` busy has no `Retry-After`; "waited 0 s" for sub-second waits. Fix: rethrow busy in those catches; `sendProblem` sets `Retry-After` for every busy problem; show ms under 1 s [routes/smart-groups.ts, routes/saved-views.ts, routes/export-gedcom-7.ts, plugins/error-handler.ts, problem-details.ts]
- [x] [Review][Patch] Single approve/reject check the status and build the payload before taking the lock. Concurrent decisions on one staged write can both pass the check. Fix: run core `approve`/`reject` entirely under the lock [staging/approve.ts, staging/reject.ts]
- [x] [Review][Patch] Resync leaves zombie rows for missing staging files. Fix: a missing file (ENOENT) deletes its staged row, as the full rebuild did [staging/rebuild.ts]
- [x] [Review][Patch] `end_batch` and the post-stage batch re-check race outside the lock; flushing from inside a locked context can stall on the per-batch chain. Fix: run flush + `removeBatch` + `finishBatch` under one lock; run the post-stage re-check + `appendPending` (+ flush) under the lock; `flushBatchCommits` uses the repo lock instead of its own per-batch chain [batch-lifecycle.ts, execute.ts, flush-batch-commits.ts]
- [x] [Review][Patch] Git treats paths as globs (`[`, `*`, `?`), which can match another writer's file. Fix: `GIT_LITERAL_PATHSPECS=1` for every git call [git/exec.ts]
- [x] [Review][Patch] add/commit pathspecs have no length limit (E2BIG on large recoveries or imports). Fix: `--pathspec-from-file=- --pathspec-file-nul` through stdin for long lists [git/exec.ts, git/commit.ts, flush, bulk, recovery]
- [x] [Review][Patch] Deleting a path that git never tracked makes add/commit fail ("pathspec did not match"). Fix: leave untracked missing paths out of the add/commit pathspec [git/commit.ts]
- [x] [Review][Patch] Lock robustness: key by realpath, clamp the timeout to `setTimeout`'s maximum, unref waiter timers [repo-write-lock.ts]
- [x] [Review][Patch] An idempotent replay now waits for the lock and can get 503. Fix: check `processed_requests` before taking the lock as a fast path, keeping the check inside the lock [with-transaction.ts]
- [x] [Review][Patch] Report script: H3 must match both counter names; add `write_lock.timeout` to `REQUIRED_COUNTERS`; the harness records the number of uncommitted sandbox files after the run [scripts/perf/report.ts, baseline.ts]
- [x] [Review][Patch] Test gaps: a transaction that deletes an entity (through `withTransaction`); the rollback test continuing with a flush; a flush that waits for the lock; bulk reject commits only its own paths; the regression test skipped when run as root (chmod has no effect there); detached work does not skip the lock; a busy error part-way through a bulk run returns a partial result [tests]
- [x] [Review][Patch] Report and record corrections: add S1 `write_lock.wait`; state that the clean-sandbox figure came from a manual check; correct the AC 5 evidence wording (the loop was not "idle": low delay, utilization ≈ 1 from closed-loop readers; per-await slowness inferred, not measured directly) [perf/25-2-after-*.md, story Dev Agent Record]

## Dev Notes

### How to reproduce (needs the 25.1 harness)

```bash
cd ~/src/ancestry_manager-dev && nvm use && pnpm build
SB=<scratchpad>/perf-sandbox   # never inside either repo
pnpm --filter @ancestry-manager/scripts perf:prepare --from ~/src/jto-ancestry-tree-data --to $SB --skip-attachments
pnpm --filter @ancestry-manager/scripts perf:baseline --sandbox $SB --idle-seconds 0   # S2 is the scenario of interest
```

- The full server log stays in `$SB/.ancestry-manager-state/perf-server-*.log`: it holds URLs, so **never** copy it into the repo. The redacted extract goes to the report folder.
- Use `--writes 20 --idle-seconds 0` for quick iterations; the 10-write smoke run also reproduced the failure.
- Delete the sandbox afterwards (rm -rf).

### Files to UPDATE: current state and what to preserve

- **`core/src/transaction/with-transaction.ts`**: idempotency check → user fn (inside `runWithPendingOverlay`) → validate → file writes → `index.transaction` → (unless `skipGitCommit`) `gitAdd(relPaths)` + `gitCommit` → `recordProcessedRequest` → `notifyCommitted`. Story 25.1 added phase spans (`phase()`, `failed()`). Preserve all of it; the lock wraps the body, and rollback and commit change as described.
  - **Careful:** the idempotency check must be *inside* the lock (two identical retries in flight must not both execute).
- **`core/src/git/commit.ts`**: `gitAdd` (`git add -- paths`), `gitCommit` (`[-c identity] commit -m msg`, then `rev-parse HEAD`), `gitResetHard`, `gitStatus` (recovery only).
- **`core/src/staging/flush-batch-commits.ts`**:
  - A per-batch `inFlight` promise chain; it swallows the previous chain's rejection.
  - `doFlush`: peek chunk index → `gitAdd(pending)` → `git diff --cached --name-only` (empty-commit trap) → `git commit -m` → `rev-parse` → `commitChunkIndex` + `drainEntries`.
  - **Preserve** the P4/P7 review-patch semantics (no holes in chunk indexes; drain on the empty trap). Scope the diff check to its own paths.
- **`core/src/staging/bulk-approve.ts` / `bulk-reject.ts`**:
  - Chunks of `BULK_CHUNK_SIZE` (50), max `BULK_MAX_ITEMS` (500).
  - `processChunk` = `withTransaction(skipGitCommit)` → on failure with more than one item, retry each item → manual `git add -A` + commit → on commit failure: `gitResetHard`, SQLite status revert, maybe `rebuildStagingIndex`, then Problem Details per item.
  - **Preserve** per-item results, the chunk retry and the commit message format (`buildBulkChunkCommitMessage`); change staging, commit and rollback scope.
- **`server/src/operations/batch-lifecycle.ts`**: `end_batch` flushes (500 on throw, batch left open), then `removeBatch` + `finishBatch`. Pass busy through.
- **`server/src/operations/execute.ts`**: the stage path → `appendPending` → flush when `shouldFlush`; the post-close single-file commit (~l.300). Wrap the latter.
- **`server/src/routes/update-staged-payload.ts`**: writes a staging file with `writeFile` and calls `notifyCommitted` directly (no `withTransaction`). Wrap the write in the lock.
- **`server/src/recovery.ts`**: startup: `gitStatus` → commit orphaned staging files. Wrap it.
- **`server/src/index.ts`**: `shutdown()` drains batch buffers, closes the SSE streams, then app, MCP, index and lock. Add the idle wait.
- **`server/src/problem-details.ts`**, **`plugins/error-handler.ts`**, **`mcp-tools/register.ts`** (CallTool catch → `internalProblem` today): add the busy mapping.

### Design notes and pitfalls

- **Why a waiter queue, not a promise chain:** a timed-out waiter must leave without breaking the chain for the waiters behind it. `flushBatchCommits`'s per-batch chain can stay as it is; the repo lock goes *inside* it.
- **Re-entrancy:** `AsyncLocalStorage` holds the set of repos the current async context already holds. Code that runs in the lock and starts work *detached* (e.g. `setImmediate`, the extraction queue) must not inherit "held" for work that outlives the lock. Use `storage.run` only around `fn` itself, and check the extraction queue (`server/src/attachments/extraction-queue.ts`): its writes must take the lock on their own.
- **Lock granularity:** bulk operations lock per chunk (about 50 items, 2–3 s today), not for the whole call, so a UI save waits at most one chunk. Story 25.3 makes chunks faster.
- **Pathspec commits:** `git commit -- <paths>` uses `--only` semantics (it commits those paths' working-tree state). The paths are added first, so the result is the same; deletions work for tracked paths. Test both.
- **Index (SQLite) rollback** is unchanged by this story: the existing per-site behaviour stays.
- **Commit listeners** (`notifyCommitted`) fire inside the lock. They are synchronous and cheap (Story 21); keep them that way.
- **Don't** add a worker thread, change the HTTP/MCP API shapes (other than the new 503 busy), or touch the stats `git log` (Story 25.3).

### Previous story intelligence (25.1)

- Perf helpers: `timeSpan`, `recordSpan`, `countEvent` from core `perf/`; spans appear in `/api/perf_stats` and the baseline report. Use them for the lock spans.
- Report counters: `scripts/perf/report.ts` `REQUIRED_COUNTERS` lists `tx.rollback_reset`. Update it with the rename, and the report tests too.
- Test patterns: real temporary repos (`mkdtemp` + `initializeDataRepo` + `gitInit`), `setPerfEnabledForTests`, `app.inject` contexts need `now`, `validator` and `identity` (see `routes/perf-stats.test.ts`).
- Review lessons: time failures too; never let errors masquerade as success; check privacy (no entity content in logs or reports).

### Architecture compliance

- Package graph unchanged: the lock lives in core (`transaction/`), and the server imports it.
- Every canonical write still goes through `withTransaction` except the documented exceptions (migrations, the staging-payload edit). This story makes those exceptions take the lock as well.
- Problem Details (RFC 9457) for busy; `x-request-id` unchanged.
- No new dependencies.

### Project Structure Notes

- New: `core/src/transaction/repo-write-lock.ts` (+ test), concurrency integration tests next to their modules (`transaction/concurrency.test.ts`, `staging/concurrency.test.ts`).
- kebab-case file names, co-located tests, no `__tests__`.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 25.2]
- [Source: _bmad-output/implementation-artifacts/perf/25-1-baseline-2026-12-23T20-45-11-263Z.md (H3, Recommendation 1)]
- [Source: _bmad-output/implementation-artifacts/25-1-measure-first-instrumentation-and-load-baseline.md (Dev Agent Record, Review Findings)]
- [Source: _bmad-output/project-context.md: withTransaction rule, migrations exception, never mock git, Problem Details]
- [Source: core/src/transaction/with-transaction.ts; core/src/git/commit.ts; core/src/staging/{flush-batch-commits,bulk-approve,bulk-reject}.ts; server/src/{recovery,index}.ts; server/src/operations/{execute,batch-lifecycle}.ts; server/src/routes/update-staged-payload.ts]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), via bmad-dev-story, on the `dev` branch (worktree `~/src/ancestry_manager-dev`).

### Implementation Plan

- **Lock** (`core/src/transaction/repo-write-lock.ts`):
  - A per-repo waiter queue (not a promise chain), so a timed-out waiter leaves without disturbing the order of the others.
  - Re-entrant via `AsyncLocalStorage`; `RepoBusyError`; `whenRepoIdle`; `isRepoWriteLocked`.
  - Perf spans `write_lock.wait{label}` and `write_lock.held{label}`, counter `write_lock.timeout{label}`.
- **Git primitives** (`core/src/git/commit.ts`):
  - `gitCommit(…, paths?)` commits with `-- <paths>`.
  - `gitRestorePaths` restores HEAD content for tracked paths (`git restore --source=HEAD --staged --worktree`), and unstages and deletes new paths. Every other file is left alone.
  - `gitResetHard` is kept for migrations only.
- **`withTransaction`:**
  - The whole call runs under the lock, with the idempotency check inside it.
  - Every path it may touch is computed before any write; rollback restores exactly those.
  - Commits use a pathspec; it returns `writtenPaths`.
  - The counter is renamed `tx.rollback_restore{reason}`.
- **Chunk flush:** the lock sits inside the per-batch chain; the empty-commit check and the commit use this flush's paths only.
- **Bulk approve/reject:**
  - Lock per chunk (`processChunk` → `processChunkLocked`).
  - `gitAdd(writtenPaths)` instead of `git add -A`; pathspec commit; a guard against an empty path list.
  - Rollback via `gitRestorePaths`.
  - Recovery resyncs only the chunk's staging rows (`resyncStagedWriteRows`, new in `staging/rebuild.ts`) instead of a full rebuild.
- **Server:**
  - Writers locked: startup recovery (`recovery`), the post-close commit (`stage_post_close`), the staged-payload edit (`staged_payload`, the whole load → patch → write). All with pathspec commits.
  - New `ERROR_TYPES.busy` + `busyProblem` (503, `Retry-After: 5`, `retry_after_seconds`), mapped in the HTTP error handler, the MCP CallTool catch and the `end_batch` flush catch.
  - `shutdown()` waits for `whenRepoIdle` (30 s cap) before closing.

### Debug Log References

- **Reproduced the hang on the unchanged code** (S2, `--writes 20`) with temporary markers on stderr (removed; never committed):
  - The hung call's last marker was `before rebuildStagingIndex`. Its `git add -A` had hit the lock, then its `git reset --hard` failed on the lock, which put it on the full-rebuild recovery path.
  - Markers inside `rebuild()`: 36,533 files listed in 0.5 s, then ~210 files/s. At 0 s 0 files; at 9.6 s 2,000; at 19.1 s 4,000; at 28.6 s 6,000. 12,000 files when the server was stopped at ~60 s.
  - The same rebuild takes 3.4 s standalone (`perf:prepare`). A Node diagnostic report (`--report-on-signal`, SIGUSR2) was taken during the hang. The event loop's delay was low (net p99 9 ms), but the loop was **busy, not idle**: the closed-loop readers keep utilization at ≈ 1 (corrected after code review).
  - **Root cause:** a full staging rebuild on the request path, made of tens of thousands of sequential awaits, which ran ~50× slower than standalone under concurrent request load, so it took minutes instead of seconds. That each await waited behind queued request work is an inference from those numbers, not a direct measurement. Triggered only after a failed rollback, which itself was caused by concurrent git writers.
- **The regression test was proven to discriminate:** with the old full rebuild temporarily restored, `regression (hung approval)` fails (an unrelated tampered row was reset); with the fix it passes. An earlier version of the test did not discriminate, because git removes its own `index.lock` when a commit fails, so the rollback succeeded. The test now makes the rollback fail with a read-only chunk folder.
- A first assertion in that test expected the chunk's rows to return to `proposed`. When the rollback itself fails, the staging files on disk still say `approved`, and the targeted resync mirrors the disk, as the old rebuild did. The assertion now checks that the index and the disk agree.

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).
- **AC 5, hung approval: root cause found, fixed and tested** (see Debug Log). With AC 1–4 in place our own writers can no longer cause the failed rollback that triggered it, and recovery is now cheap even if something else fails a commit.
- **AC 8, measured** (`perf/25-2-after-2026-12-23T22-30-09-168Z.{md,json,server-extract.jsonl}`, same machine and data as 25.1):
  - **S2 against the 25.1 baseline:** 16.0 s vs 64.0 s; `git.lock_conflict` 0 vs 40; rollbacks 0 vs 1; MCP timeouts/errors 0/0 vs 1/1; both approvals completed (8.4 s, 11.1 s); 200/200 writes; 0 uncommitted files in the sandbox afterwards.
  - **Reads:** within NFR30 (S2 person page p95 93 ms, tree 39 ms, search 27 ms).
  - **Net loop delay p99:** 16, 49 and 39 ms (S0, S1, S2).
  - **Cost of taking turns in S2:** `write_lock.wait{tx}` p50 0.4 ms, p95 11 ms, p99 245 ms; `write_lock.wait{bulk_approve}` up to 2.9 s (waiting for the other agent's chunk). Lock holds: tx p95 3–7 ms, flush ~225 ms, bulk chunk ~2.8 s. Story 25.3 targets these.
- **AC 9:** full suite **2845 passed / 3 skipped** (343 files); `pnpm -r typecheck` exit 0; ESLint clean on touched files except one pre-existing warning (`server/src/index.ts:160`, an unused disable directive on the untouched bootstrap line).
- **Writer sweep (T5):**
  - Every canonical write goes through `withTransaction` (`tx.writeFile` / `writeEntity`), now locked.
  - Direct git writers are all locked: flush, bulk approve/reject, recovery, post-close commit. So is the staged-payload file write.
  - Not locked, by design:
    - forward-only migrations (`core/migrations/`, at boot, under the documented exception);
    - the upload route's binary write (a new, unique, untracked file under `attachments/<kind>/`, no git operation; restores never touch it; Epic 26 moves binaries out of git);
    - the state-folder writers (`server.lock`, MCP settings, PDF thumbnails), which are untracked derived state;
    - reads (`git log` in `quality/stats.ts`).
- **Test deviation from T8 as written:**
  - Core concurrency tests live in `staging/concurrency.test.ts`: 20 concurrent transactions; a bulk approval with another batch's deferred files and an interleaved UI save; a failed transaction with another batch's pending files; the hung-approval regression.
  - The server-level "two concurrent bulk approvals" check is covered end-to-end by the S2 scenario. `app.inject` tests cover concurrent direct writes and busy handling.
  - **Gap:** the post-close commit (`stage_post_close`) is wrapped but has no dedicated test, because it needs a batch closed mid-stage.
  - Per-writer lock tests: transaction, flush with bulk, bulk, startup recovery, staged-payload edit.

### File List

New:
- `packages/core/src/transaction/repo-write-lock.ts`
- `packages/core/src/transaction/repo-write-lock.test.ts`
- `packages/core/src/git/path-scoped.test.ts`
- `packages/core/src/staging/concurrency.test.ts`
- `packages/server/src/write-lock.test.ts`
- `_bmad-output/implementation-artifacts/perf/25-2-after-2026-12-23T22-30-09-168Z.md`
- `_bmad-output/implementation-artifacts/perf/25-2-after-2026-12-23T22-30-09-168Z.json`
- `_bmad-output/implementation-artifacts/perf/25-2-after-2026-12-23T22-30-09-168Z.server-extract.jsonl`

Modified:
- `packages/core/src/git/commit.ts`
- `packages/core/src/git/index.ts`
- `packages/core/src/transaction/index.ts`
- `packages/core/src/transaction/with-transaction.ts`
- `packages/core/src/staging/flush-batch-commits.ts`
- `packages/core/src/staging/bulk-approve.ts`
- `packages/core/src/staging/bulk-reject.ts`
- `packages/core/src/staging/rebuild.ts`
- `packages/core/src/staging/index.ts`
- `packages/core/src/perf/instrumentation.test.ts`
- `packages/server/src/index.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/operations/batch-lifecycle.ts`
- `packages/server/src/operations/execute.ts`
- `packages/server/src/plugins/error-handler.ts`
- `packages/server/src/problem-details.ts`
- `packages/server/src/recovery.ts`
- `packages/server/src/routes/update-staged-payload.ts`
- `scripts/perf/report.ts`
- `scripts/perf/report.test.ts`
- `_bmad-output/implementation-artifacts/25-2-serialize-git-writes-and-fix-hung-approval.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)

## Code review fixes (2026-12-23)

All findings from the review are resolved: 1 decision (heavy attachment work moved out of the lock, done now), 17 patches plus that one, 0 deferred, 2 dismissed (bulk pre-flight runs outside the lock, but bulk re-checks inside the transaction; a busy error swallowed in the post-close commit, which startup recovery covers).

**Fixes:**
- **Lock:** re-entry only while this acquisition still holds the lock (token); `runOutsideWriteLock`; realpath key; timeout clamped to `setTimeout`'s maximum; waiter timers unref'd.
- **Extraction queue:** starts its steps outside the lock context; a busy error re-enqueues (bounded) instead of marking the extraction failed.
- **Rollback:** pre-write snapshot plus `restoreSnapshot` (earlier uncommitted contents come back; only paths that didn't exist are deleted; unstaging is independent and all errors are reported); `TransactionResult.rollback()` for `skipGitCommit` callers; bulk approve/reject use it. `gitRestorePaths` and its `ls-tree` classification are removed.
- **Commits:** `gitCommit` refuses an empty path list; `committablePaths` drops deleted paths git never tracked; `GIT_LITERAL_PATHSPECS=1` for every git call; long path lists go through stdin (`--pathspec-from-file`).
- **Bulk:** a busy error per chunk becomes busy failures for that chunk's items, and the partial result is returned.
- **Single approve/reject:** run entirely under the lock.
- **Resync:** a missing staging file drops its row.
- **Batches:** `end_batch` (flush + `removeBatch` + `finishBatch`) runs under one lock; the post-stage re-check, append and flush run under the lock; `flushBatchCommits` uses the repo lock instead of its per-batch chain.
- **Attachments:** `prepareApply` hook; `create_attachment` computes the checksum, ffprobe metadata and PDF text before the lock, and reuses them inside only if the file is unchanged (inode, size, mtime).
- **Busy responses:** busy in the saved-views, smart-groups and export catch-alls; `Retry-After` on every busy problem (`sendProblem`); sub-second waits shown in ms.
- **Shutdown:** stop HTTP/MCP first, then flush, wait for idle, close.
- **Idempotency:** a replay fast path before the lock.
- **Report script:** H3 matches both counter names; `write_lock.timeout` required; the harness records `uncommitted_after`.
- **Tests added:** transaction deletion; rollback then flush; a deferred file at the chunk's own path restored, not deleted; flush waits for the lock; bulk reject commits only its own paths; busy part-way through a bulk run; detached work and `runOutsideWriteLock`; timeout clamp; literal and glob paths; long path lists; empty path list; `committablePaths`; busy on saved views and HTTP `end_batch`; regression test skipped as root.
- **Lint:** also fixed two existing `import()` type annotations in `create-attachment.ts`.

**Re-measured** (`perf/25-2-after-2026-12-23T23-00-44-326Z.*`; the earlier 25.2 report was replaced):
- **S2:** 15.9 s; 0 lock conflicts, rollbacks, timeouts and errors; both approvals completed (8.1 s, 11.0 s); 200/200 writes; `uncommitted_after` 0 (recorded).
- **Reads and loop delay:** within NFR30.
- **`write_lock.wait`:** S1 tx p95/p99 0.01/0.02 ms; S2 tx p95/p99 22/245 ms.

**Suite:** 2859 passed / 3 skipped; typecheck exit 0; ESLint clean on touched files (one existing warning in `server/src/index.ts`).

**Not covered by a dedicated test:**
- The post-close commit (needs a batch closed mid-stage).
- The extraction queue's own `runOutsideWriteLock` use: the lock-level tests cover the mechanism. The queue itself isn't exercised end-to-end.

## Change Log

- 2026-12-23: Story 25.2 implemented. One write lock per data repo; commits and rollbacks limited to their own paths; hung approval root-caused (full staging rebuild on the request path) and fixed with a targeted resync; 503 busy for HTTP and MCP; shutdown drains the queue. S2 now passes with 0 conflicts, 0 rollbacks, 0 timeouts. Status → review.
- 2026-12-23: Code review: 1 decision + 17 patches applied (detached-work lock leak, snapshot rollback, empty-pathspec guard, bulk partial busy, shutdown order, busy mapping, single approve/reject under the lock, end_batch under the lock, literal pathspecs, long path lists, heavy attachment work out of the lock, and more). Re-measured. Status → done.
