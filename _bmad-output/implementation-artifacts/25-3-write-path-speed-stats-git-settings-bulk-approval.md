# Story 25.3: Write-path speed: bulk approval, batch commits, stats

Status: done

<!-- Created 2026-12-23 by bmad-create-story. Epic 25 (rescoped 2026-12-23). Sprint plan S1. -->

## Story

As the owner of the archive,
I want bulk approvals and batch commits to finish quickly and the stats page to stop re-reading the whole git history after every commit,
so that writers waiting their turn under the 25.2 write lock wait milliseconds rather than seconds, and approving a 200-item AI batch never gets near an MCP timeout.

## Context: what the 25.2 measurements show

From `_bmad-output/implementation-artifacts/perf/25-2-after-2026-12-23T23-00-44-326Z.{md,json}` (S1, one agent, 4 closed-loop readers):

| Cost | Now | Where the time goes |
|---|---|---|
| Bulk approval of 200 staged writes | 11.0 s (8.7 s in an earlier run) | 4 chunks × ~2.74 s under the write lock. Per chunk: `tx.fs_write` ≈ 1.34 s (≈ 100 files written **one await at a time**), `tx.user_fn` ≈ 1.15 s (per item, sequentially: load the staging file, `apply` reads the target entity), git add + commit ≈ 0.3 s. |
| Batch (chunk) flush | p50 225 ms | `git commit` p50 134 ms (index refresh over 53k tracked files; pathspec `--only` commit), `git add` 52 ms, `git diff --cached` 22 ms, `rev-parse` 9 ms. |
| `/api/stats` during writes | p95 ≈ 300 ms (17 ms idle) | `stats.ts` drops its cache on every commit, and the next call runs `git log --since=1y` over 13k commits (p50 80 ms, up to 280 ms), plus `rev-list --count` and a root-commit `log`. 112 `git log` calls in S1. |

**Why sequential awaits hurt:** with concurrent request traffic, every `await` on file I/O waits its turn on the event loop. The 25.2 hung-approval root cause was the extreme case of the same pattern (36k sequential awaits). A chunk of 50 items issues ~200 sequential awaits.

## Acceptance Criteria

1. **The transaction writes its files concurrently.**
   - `withTransaction` applies its queued writes and deletes concurrently, bounded at 16 at a time.
   - Only the **last** queued operation per path is applied (write, delete, file write, file delete), so two writes to one entity in one transaction still end with the later content, exactly as today.
   - Rollback (snapshot), validation, index update and commit behaviour are unchanged.
   - Test: a transaction that writes the same entity twice, then a third time, ends with the last version on disk and in the commit.
2. **Bulk chunks prefetch their staging files.**
   - Before the per-item loop, bulk approve and bulk reject load the chunk's staging files concurrently (bounded at 16), still inside the chunk's lock.
   - The per-item loop then uses the prefetched data, keeping today's per-item validation and error handling, including a missing or unparseable file → that item fails, the rest go on.
   - Item order and `apply` semantics are unchanged (applies stay sequential, because chained operations depend on order).
3. **Bulk approval meets a measured target.**
   - In the `perf:baseline` S1 scenario, `bulk_approve_staged_writes` of 200 items takes **≤ 4 s** (stretch: ≤ 3 s), down from 8.7–11.0 s.
   - `write_lock.held{label=bulk_approve}` p50 ≤ 1 s per 50-item chunk.
   - If the target is missed, the report says by how much and which phase dominates (from spans). No silent pass.
4. **git's file-change cache is evaluated, and kept only if it helps.**
   - The server can run git with `core.fsmonitor=true` and `core.untrackedCache=true`, applied **per command** through `-c` (no permanent change to the data repo's `.git/config`).
   - Controlled by `ANCESTRY_GIT_FSMONITOR`: `1` on, `0` off. The default is decided by measurement:
     - **on** for macOS/Windows if `staging.flush` p50 improves by ≥ 20 % in S1;
     - otherwise **off**, with the measurement recorded.
   - Linux doesn't have the built-in monitor: there, only `core.untrackedCache` applies.
   - When on, shutdown stops the monitor daemon (`git fsmonitor--daemon stop`, best effort), so no background process is left running against the repo.
   - Report `staging.flush` and `git.commit` p50/p95 with the cache on and off.
5. **The stats page updates its history incrementally.**
   - `getActivity` keeps its parsed log entries, the HEAD they cover, the total commit count and the first-commit date.
   - After a commit it marks itself stale (instead of discarding everything). The next call reads only the new commits (`git log <last-head>..HEAD`), adds them, drops entries older than one year, and recomputes the summary in memory.
   - **Amended 2026-12-23 (code review decision 1):** a summary computed less than 5 s ago may be served after a commit, so the activity summary may lag a commit by up to 5 s.
   - It falls back to a full read when the old HEAD is not an ancestor of the new one (history rewrite), or when there is no cache.
   - The result is identical to a full recompute. Test: incremental and full give the same `ActivityStats` after a series of commits, including a rewrite fallback.
   - Target: `/api/stats` p95 during S1 ≤ 50 ms (from ~300 ms), and `git.log` calls in S1 ≤ 10 % of today's count (or each call < 15 ms).
6. **No regressions.**
   - Every 25.2 guarantee still holds: S2 has 0 lock conflicts, 0 rollbacks, 0 timeouts, all approvals complete, and `uncommitted_after` = 0.
   - Reads and loop delay stay within NFR30.
   - The full suite passes; typecheck and lint are clean on touched files; core tests use real temporary git repos.
7. **Measured and reported.**
   - Fresh sandbox, `perf:baseline` with defaults (and once with `ANCESTRY_GIT_FSMONITOR` set the other way for AC 4).
   - Keep the report as `perf/25-3-after-<stamp>.*` with Findings and Recommendation.
   - No entity content in the report.

## Tasks / Subtasks

- [x] **T1 — Concurrent file writes in `withTransaction`** (AC 1)
  - [x] Build an ordered op list (entity write, entity delete, file write, file delete) with each op's absolute path; keep the last op per path; run them through a small concurrency-limited `mapLimit` helper (no new dependency; put it in `core/src/util/` or locally).
  - [x] Keep `writtenPaths` (for commit and the caller) as the set of touched paths; keep phase spans (`tx.fs_write`).
  - [x] Test: same entity written three times → last wins on disk and in the commit; mixed write then delete of one path → deleted.
- [x] **T2 — Prefetch staging files in bulk chunks** (AC 2)
  - [x] In `processChunkLocked` (approve and reject): `await mapLimit(chunk, 16, loadStagingFile…)` into a `Map<stagedRequestId, loaded | Error>` before `withTransaction`, then use it in the loop.
  - [x] Keep every per-item result, problem message and the single-item retry unchanged; the existing bulk tests must pass unmodified.
- [x] **T3 — git file-change cache** (AC 4)
  - [x] `core/src/git/exec.ts`: an optional global `-c` prefix taken from a setting (core exposes `configureGitPerformance({ fsmonitor, untrackedCache })`; the server calls it at startup from `ANCESTRY_GIT_FSMONITOR` and the platform).
  - [x] The server shutdown stops the daemon when fsmonitor was on.
  - [x] Measure on/off (AC 7) and set the default from the result; document it in Completion Notes.
- [x] **T4 — Incremental stats** (AC 5)
  - [x] `server/src/quality/stats.ts`: a cache with `entries`, `head`, `total`, `first` and a `stale` flag; the commit listener sets `stale`; `getActivity` reads incrementally when stale, does a full read otherwise or on ancestry failure (`git merge-base --is-ancestor <old> HEAD`).
  - [x] Test: equality of incremental and full results; the rewrite fallback.
- [x] **T5 — Measure** (AC 3, 4, 7)
  - [x] Fresh sandbox; baseline with the chosen default and once with the opposite fsmonitor setting; keep the main report; write Findings and Recommendation; delete the sandbox.
- [x] **T6 — Verify** (AC 6)
  - [x] Full suite, typecheck, lint on touched files.

### Review Findings

<!-- Code review 2026-12-23 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 2 decision-needed, 14 patch, 0 defer, 6 dismissed. -->

- [x] [Review][Decision] The 5 s stats reuse departs from AC 5 — **resolved 2026-12-23: option (a).** Keep it and amend AC 5: the activity summary may lag a commit by up to 5 s. Becomes part of the report/record patch.
- [x] [Review][Decision] The AC 3 target is narrowly missed — **resolved 2026-12-23: option (a).** Accept the miss and add follow-up Story 25.6 (prefetch target entities before the `apply` loop; bulk approval ≤ 3 s).
- [x] [Review][Patch] Add Story 25.6 to epics.md and sprint-status (bulk approval ≤ 3 s: prefetch target entities) [epics.md, sprint-status.yaml]
- [x] [Review][Patch] When one parallel write fails, the rest keep writing after the rollback ran and the lock was released. Fix: `mapLimit` stops taking new items after the first error and waits for in-flight work before rethrowing; add a test (a write fails mid-pool → no stray files after rollback) [util/map-limit.ts, with-transaction.ts]
- [x] [Review][Patch] The AC 1 test checks the commit but not the file on disk; add the on-disk assertion [staging/concurrency.test.ts]
- [x] [Review][Patch] `ANCESTRY_GIT_FSMONITOR=1` on git < 2.36 runs `true` as the fsmonitor hook (could hide changes). Fix: check `git version` ≥ 2.36 and daemon support at startup, otherwise force it off and warn. Also correct the comment: `core.untrackedCache` does write an index extension [server/index.ts, core/git/exec.ts]
- [x] [Review][Patch] The fsmonitor daemon is stopped only on SIGINT/SIGTERM. Fix: also stop it on `exit` and `uncaughtException` (synchronous, best effort) [server/index.ts]
- [x] [Review][Patch] Stats miss commits that don't notify (chunk flush, bulk commits) for up to the TTL. Fix: once the reuse window has passed, a read cheaply compares `HEAD` with the cached head and refreshes if it moved [quality/stats.ts]
- [x] [Review][Patch] Concurrent `getActivity` calls can finish out of order and store older stats. Fix: share one in-flight refresh per state [quality/stats.ts]
- [x] [Review][Patch] A failed range read (or any git error) caches zero stats for the TTL. Fix: an incremental failure falls back to a full read; a total failure keeps the previous value [quality/stats.ts]
- [x] [Review][Patch] `first_commit` is never recomputed while the cache lives (a merge of unrelated history). Fix: a full read when the TTL expires [quality/stats.ts]
- [x] [Review][Patch] Entries with an unparseable date are dropped by the 1-year filter (they were kept before). Fix: keep them [quality/stats.ts]
- [x] [Review][Patch] Last op per path is keyed on the exact string; two spellings of one file (case or Unicode form on macOS/Windows) run concurrently. Fix: fold the dedupe key (NFC + lowercase) on case-insensitive platforms [with-transaction.ts]
- [x] [Review][Patch] The JSDoc of `git()` ended up on the new perf settings block [core/git/exec.ts]
- [x] [Review][Patch] The new prefetch has no span, so ~370 ms per chunk is unattributed. Fix: a `bulk.prefetch` span [bulk-approve.ts, bulk-reject.ts]
- [x] [Review][Patch] S1 loop-delay p99 fails NFR30 (58 ms, vs 45 ms in 25.2); concurrent write bursts are suspected. Fix: measure concurrency 8 vs 16 and keep the better setting, or report the miss as an AC 6 failure, not a "watch item" [with-transaction.ts, report]
- [x] [Review][Patch] Report and record corrections: AC 4 p95 and means for the cache on and off from the kept comparison runs, with the histogram-resolution caveat (123 vs 134 ms is within one bucket); state the S1 loop-delay failure plainly; the "four runs" claim names only the runs that were kept; record the AC 5 deviation per the decision [perf/25-3-after-*.md, story record]

## Dev Notes

- **Files to update:**
  - `core/src/transaction/with-transaction.ts` (the "Apply file writes" block; preserve the snapshot, rollback, `writtenPaths` and phase spans);
  - `core/src/staging/bulk-approve.ts` and `bulk-reject.ts` (`processChunkLocked`);
  - `core/src/git/exec.ts`;
  - `server/src/index.ts` (startup config, shutdown daemon stop);
  - `server/src/quality/stats.ts` (`getActivity`, `stateFor`).
- **Same-path ordering is the trap in T1.** The pending overlay (Story 20.3) makes later writes build on earlier ones, so the last queued write per path holds the complete content. Writing them concurrently without deduplication would let an earlier one land last.
- **Prefetch must stay inside the chunk's lock** (staleness), and `loadStagingFile` is read-only.
- **fsmonitor:** the built-in daemon exists on macOS and Windows (git ≥ 2.36). `-c core.fsmonitor=true` starts it on first use. A per-command `-c` keeps the user's repo config untouched. `core.untrackedCache` needs no daemon.
- **Stats:** `summariseLog` already computes everything from `entries` plus `now`; keep it, and feed it the cached entries filtered to the last 365 days. `git log A..B` with the same `--format` gives the new entries, newest first.
- **Don't:** change chunk size, the commit-message formats, the API shapes, or any 25.2 lock and rollback semantics.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 25.3]
- [Source: _bmad-output/implementation-artifacts/perf/25-2-after-2026-12-23T23-00-44-326Z.md]
- [Source: _bmad-output/implementation-artifacts/25-2-serialize-git-writes-and-fix-hung-approval.md (Dev Agent Record, Code review fixes)]
- [Source: _bmad-output/project-context.md]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), via bmad-dev-story, on the `dev` branch (worktree `~/src/ancestry_manager-dev`).

### Implementation Plan

- **T1:** `core/src/util/map-limit.ts` (a bounded pool that keeps result order). `withTransaction` builds the last operation per path in the old category order (entity writes → deletes → file writes → file deletes) and runs them 16 at a time. Snapshot, rollback, index update, commit and phase spans are unchanged.
- **T2:** bulk approve/reject `processChunkLocked` prefetches the chunk's staging files with `mapLimit(…, 16)` (under the chunk lock). The loop uses the prefetched file, or loads it again so a failed item fails exactly as before.
- **T3:** `core/src/git/exec.ts` gains `configureGitPerformance({ fsmonitor, untrackedCache })`, which adds per-command `-c` options, so the repo config is never touched. The server resolves `ANCESTRY_GIT_FSMONITOR` and the platform (`resolveGitPerformance`; fsmonitor never on Linux) and stops the daemon at shutdown when it was on. **Default: off** (measured, see below).
- **T4:** `server/src/quality/stats.ts` caches the parsed history with its HEAD, total and first commit. The commit listener marks it stale; a stale read runs `git log <head>..HEAD` after `merge-base --is-ancestor`, or a full read otherwise. A summary under 5 s old is reused after a commit (`STALE_REUSE_MS`, with a test hook).

### Debug Log References

- The first baseline run's `--out` with a relative path resolved against `scripts/` (the pnpm filter cwd). The files were moved into `_bmad-output/implementation-artifacts/perf/` and the stray folder removed; later runs use an absolute path.
- **fsmonitor measurement (S1, on vs off):** `staging.flush` p50 224.9 vs 224.9 ms; `git commit` p50 123 vs 134 ms (~8 %). That's below the AC 4 bar of 20 %, so the default is off. `pgrep` found no `fsmonitor--daemon` left after the "on" run.
- **Stats:** a first version (incremental only) still had S1 p95 112 ms, because every request after a commit ran three small git commands. Reusing a summary under 5 s old brought `git log` calls in S1 down to 1.

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).
- **Final results** (`perf/25-3-after-2026-12-23T23-58-17-801Z.*`, after the code-review fixes, default settings; this replaces the first 25.3 report):
  - **AC 3:** bulk approval of 200 (S1) **3.52 s, met** (≤ 4 s); chunk lock hold p50 0.97 s, met (≤ 1 s). The first 25.3 run (before the review fixes) measured 4.11 s; the five runs since measured 3.49–3.78 s. The ≤ 3 s stretch is not met, so follow-up **Story 25.6** was added (prefetch target entities).
  - **AC 4:** measured on and off with p50, p95 and means. The gain is ≤ 4 % by mean (histogram buckets are ~9 %, so p50 differences are noise), so the default is off. The fsmonitor version check and the daemon stop on every exit path were added.
  - **AC 5:** stats incremental, with a HEAD check for commits that don't notify, one shared refresh, a full read when the TTL expires, and fallback or kept-previous on errors. The 5 s reuse is an amendment to AC 5, approved in review. `git log` calls in S1: 1 (from 112). **The `/api/stats` p95 target of ≤ 50 ms is not met** (87 ms); the quality page, which uses no git, is 105 ms in the same run, so the remainder is general load.
  - **AC 6:** S2 8.8 s with 0 conflicts, rollbacks, timeouts and errors; `uncommitted_after` 0; reads within NFR30. **S1 loop-delay p99 is not met:** 63 ms (58–61 ms in the comparison runs) vs 45 ms in 25.2. Write concurrency was ruled out (8 vs 16 equal). The most likely cause is the same write work packed into half the time (S1 16.5 s → 8.7 s; reads/s 157 → 129). This is an inference; 25.4 targets it.
- **Code review:** 2 decisions (AC 5 amended; AC 3 accepted, with follow-up 25.6), 15 patches applied, 6 dismissed (`-c` labels: `gitSubcommand` already skips them; prefetch staleness: every staging write is under the same lock; prefetched-object mutation: no retries, no mutation; half-written paths: rollback restores the snapshot of every intended path; process-wide git settings: by design, opt-in; cross-category order: identical to before).
- **Suite:** **2876 passed / 3 skipped**; typecheck exit 0; ESLint clean on touched files (one existing warning in `server/src/index.ts`).

### File List

New:
- `packages/core/src/util/map-limit.ts`
- `packages/core/src/util/map-limit.test.ts`
- `packages/server/src/quality/stats.test.ts`
- `packages/server/src/git-performance.test.ts`
- `_bmad-output/implementation-artifacts/perf/25-3-after-2026-12-23T23-58-17-801Z.md`
- `_bmad-output/implementation-artifacts/perf/25-3-after-2026-12-23T23-58-17-801Z.json`
- `_bmad-output/implementation-artifacts/perf/25-3-after-2026-12-23T23-58-17-801Z.server-extract.jsonl`

Modified:
- `packages/core/src/transaction/with-transaction.ts`
- `packages/core/src/staging/bulk-approve.ts`
- `packages/core/src/staging/bulk-reject.ts`
- `packages/core/src/staging/concurrency.test.ts`
- `packages/core/src/git/exec.ts`
- `packages/core/src/git/index.ts`
- `packages/server/src/index.ts`
- `packages/server/src/quality/stats.ts`
- `packages/core/src/util/map-limit.test.ts`
- `_bmad-output/planning-artifacts/epics.md` (Story 25.6)
- `_bmad-output/implementation-artifacts/25-3-write-path-speed-stats-git-settings-bulk-approval.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)

## Change Log

- 2026-12-23: Story 25.3 implemented. Concurrent transaction file writes, prefetched bulk staging loads, incremental stats with 5 s reuse, opt-in git speed settings (measured: off by default). Bulk approval 11.0 s → 4.1 s (target missed by ~3 %), S2 15.9 s → 8.8 s, stats `git log` 112 → 1 call. Status → review.
- 2026-12-23: Code review: 2 decisions (AC 5 amended for the 5 s reuse; AC 3 handled by follow-up 25.6), 15 patches (pool stops and settles on error, fsmonitor safety, stats correctness, key folding, prefetch span, report corrections). Re-measured: bulk approval 3.52 s (met); S1 loop delay not met (explained). Status → done.
