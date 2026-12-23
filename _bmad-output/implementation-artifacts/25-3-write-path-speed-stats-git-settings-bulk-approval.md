# Story 25.3: Write-path speed: bulk approval, batch commits, stats

Status: ready-for-dev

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

- [ ] **T1 — Concurrent file writes in `withTransaction`** (AC 1)
  - [ ] Build an ordered op list (entity write, entity delete, file write, file delete) with each op's absolute path; keep the last op per path; run them through a small concurrency-limited `mapLimit` helper (no new dependency; put it in `core/src/util/` or locally).
  - [ ] Keep `writtenPaths` (for commit and the caller) as the set of touched paths; keep phase spans (`tx.fs_write`).
  - [ ] Test: same entity written three times → last wins on disk and in the commit; mixed write then delete of one path → deleted.
- [ ] **T2 — Prefetch staging files in bulk chunks** (AC 2)
  - [ ] In `processChunkLocked` (approve and reject): `await mapLimit(chunk, 16, loadStagingFile…)` into a `Map<stagedRequestId, loaded | Error>` before `withTransaction`, then use it in the loop.
  - [ ] Keep every per-item result, problem message and the single-item retry unchanged; the existing bulk tests must pass unmodified.
- [ ] **T3 — git file-change cache** (AC 4)
  - [ ] `core/src/git/exec.ts`: an optional global `-c` prefix taken from a setting (core exposes `configureGitPerformance({ fsmonitor, untrackedCache })`; the server calls it at startup from `ANCESTRY_GIT_FSMONITOR` and the platform).
  - [ ] The server shutdown stops the daemon when fsmonitor was on.
  - [ ] Measure on/off (AC 7) and set the default from the result; document it in Completion Notes.
- [ ] **T4 — Incremental stats** (AC 5)
  - [ ] `server/src/quality/stats.ts`: a cache with `entries`, `head`, `total`, `first` and a `stale` flag; the commit listener sets `stale`; `getActivity` reads incrementally when stale, does a full read otherwise or on ancestry failure (`git merge-base --is-ancestor <old> HEAD`).
  - [ ] Test: equality of incremental and full results; the rewrite fallback.
- [ ] **T5 — Measure** (AC 3, 4, 7)
  - [ ] Fresh sandbox; baseline with the chosen default and once with the opposite fsmonitor setting; keep the main report; write Findings and Recommendation; delete the sandbox.
- [ ] **T6 — Verify** (AC 6)
  - [ ] Full suite, typecheck, lint on touched files.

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

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).

### File List
