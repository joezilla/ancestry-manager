# Story 35.17: Sync and index performance

Status: review

<!-- Created 2027-01-01 by bmad-create-story in lane C (worktree ~/src/am-lane-c, branch lane/c = dev at 26b2163, which includes 35.9–35.11 and 35.19; lanes A (server, 35.12 review) and B (web, 35.13 review fixes) work in parallel). Conservative choices recorded instead of stopping to ask. Source: epics.md Story 35.17 ("`index-head` advances on the app's own commits; branch-list git calls are batched; the blob audit is bounded", I-13, I-14); architecture-review-2027-01-01.md I-13, I-14 and the 35.17 row; deferred-work.md (35.11: the `reasoning: |` readers in log.ts and staging/history.ts, "decide with 35.17"). Surveyed and measured at 26b2163. -->

## Story

As the owner whose server syncs with GitHub every few minutes,
I want sync to skip the work the app already did, the branch list to ask git fewer questions, and the blob audit to read only what differs between refs,
so that sync never holds the write lock to re-index my own writes, the branch screen stays quick with many branches, and blob clean-up does not list the whole archive once per tag.

## Scope

**In:** `packages/core` — `index-head` advanced after the app's own commits (main and open branch worktrees); the live index made equal to what a re-index of the written files gives (the precondition for skipping that re-index); a batched branch list in core (the server's list switched to it, nothing else in the server); the blob audit's ref scan bounded (one full listing plus tree diffs) and blob GC listing the store once; a bench with a generated invented archive and a table-by-table index comparison; decision on the deferred `reasoning: |` readers.

**Out:** new routes, tools, settings or dependencies; changes to the bytes written to the data repo or to commit messages; sync's fetch/merge/push order; `runTransaction` split; `merge.ts`, `archive.ts` and the server's recovery commits advancing `index-head` (rare; they keep the old behaviour, see AC 3); `packages/web`.

## Evidence (verified against the code at 26b2163, measured on a generated archive)

- **I-13 confirmed.** `index-head` is written only by `catchUpIndex`, `catchUpLocalIndex`, sync and branch seeding (`git/sync.ts:205-247`, `git/branches.ts:116-130`, `git/branch-context.ts:325`). No app commit moves it. So `syncWithRemote` finds `readIndexHead !== HEAD` inside the `git-sync` write lock after every app write (`sync.ts:292`) and runs `catchUpIndex`: `git diff` of index-head..HEAD, a read + parse + upsert of every changed entity file, and `refreshStagedWritesForRange` walking every commit in the range (`staging/history.ts` `forEachDecidedFromHistory`); past 2,000 paths a full `rebuildIndex` (`sync.ts:128`). Branch worktrees: their `index-head` (own state folder) also stays at the seed, so every reopen re-indexes all branch commits since the seed.
- **The live index is not always what a re-index gives.** `withTransaction` upserts the in-memory `EntityFile` (`transaction/with-transaction.ts` index step), while a re-index or rebuild parses the written file (`serializeFrontmatter` → `parseFrontmatter`). Measured: an entity written with `body: ''` is indexed with body `''` live and `'\n'` after a re-index (entity_fts). Sync used to paper over this; skipping the re-index would keep the live form. Everything else (entities, tags, backlinks, attachment refs, staged_writes from stage/approve/reject, collections, photos) matched table by table.
- **Commit sites.** `with-transaction.ts` (`gitCommit`, `gitCommitEmpty`), `staging/decide-helpers.ts` `commitUntrackedProposals` (before a decision), `staging/flush-batch-commits.ts` (batched proposals), `staging/bulk-approve.ts` / `bulk-reject.ts` (per chunk, after a `skipGitCommit` transaction). Each updates the index before or with its commit. Others (`merge.ts`, `archive.ts`, migrations, `server/src/recovery.ts`, `operations/execute.ts` post-close recovery, `branch-open.ts` empty commits on branch refs) are rare or not on a checked-out index.
- **I-14 branch list confirmed.** `server/src/routes/branches.ts` `listBranches` = `branchStatus` (per branch: `log --format=%s main..b` + `rev-list --count b..main`) then `readBranchMeta` per branch, four at a time (`rev-parse`, `log main..b` again, `show -s` bodies, `merge-base`, `diff --diff-filter=A -- staging/`): 7 spawns per branch, `log main..b` twice.
- **I-14 blob audit confirmed.** `attachments/audit.ts` `refReferences`: one `ls-tree -r <ref>^{tree} -- attachment-records/ staging/` per local branch, `discarded/`, `merged/`, `snap/` tag and remote-tracking ref, each listing the whole attachment folder (100 MB `maxBuffer`). `deleteUnreferencedBlobs` runs `classifyUnreferenced` (which lists the store) and then `storedBlobs` again: two full store listings (two R2 sweeps).
- **Deferred (35.11):** `log.ts` `parseCommitMeta` and `staging/history.ts` read `reasoning: |` line by line with other fields. Not a performance item.

## Acceptance Criteria

1. **Index-head follows the app's own commits.** After a commit made by `withTransaction`, `commitUntrackedProposals`, a batch flush, or a bulk approve/reject chunk, the recorded `index-head` of that checkout moves to the new commit **only when** it recorded the commit's single parent before (compare-and-set), and only for a checkout whose index-head this process tracks (main after `catchUpIndex` / `catchUpLocalIndex` / sync; a branch worktree after its open catch-up, with its own state folder) and, where the site has it, the same `IndexDatabase`. Any other case (a merge commit, a commit by hand or by another process, an untracked checkout, a failure reading or writing the file) leaves `index-head` where it was: the next sync or start-up catch-up re-indexes from there, as before. A failure here never fails the write.
2. **Sync skips its re-index after app writes.** With only app commits since the last sync, `syncWithRemote` finds `index-head === HEAD` and runs no `catchUpIndex`; after a pull or merge it refreshes exactly as before. Fetch, merge, push order and the never-rebase rule are unchanged; no commit is lost or reordered (existing sync suites unchanged).
3. **Identical index results.** The index after app writes equals, table by table (every table; `index_meta` backfill timestamps excepted), the index a re-index over the same commits gives and the index a full rebuild (`rebuildIndex` + staging `rebuild`) gives. To make that true, `withTransaction` indexes each entity as it reads back from the serialized file (the bytes written are unchanged). Proven by the bench on a generated archive (AC 7) and by a unit test that runs in CI.
4. **Branch list batched.** Core `listBranchesWithMeta(repo)` returns the same `BranchInfo` (`name`, `ahead`, `behind`, same order) and the same `BranchMeta` per branch as `branchStatus` + `readBranchMeta`, with one `log main..b` per branch (shared by `ahead` and the meta), tips from one `for-each-ref`, and the open/review commit bodies of all branches in one `git show`. A branch whose meta can't be read gives `meta: null` (and a flag the server logs by key, as before); counts that fail give 0/0 as before. `readBranchMeta` and the list share one meta builder. The server's `listBranches` uses it (the only server change); its response is unchanged.
5. **Blob audit bounded.** `refReferences` lists one ref's attachment and staging folders in full and, for every other distinct tree (refs and remote tips), only the entries that differ from it (`git diff-tree --stdin -r`, one process); the union of blob ids is exactly what one listing per ref gave. A ref that names no commit is skipped; a commit or remote tip that can't be read still fails the audit (as before). `deleteUnreferencedBlobs` lists the store once.
6. **Deferred readers decided:** `log.ts` and `staging/history.ts` keep their own `reasoning: |` readers (switching changes parsed output for edge messages; not a performance item). Recorded in deferred-work.md as closed-by-decision.
7. **Measured.** A bench (`git/sync-performance.bench.test.ts`, skipped unless `SKIP_BENCH=0`) on a generated archive of invented people (3,000 by default) reports before/after: sync catch-up after 150 app writes plus proposals/decisions; after a 2,100-person app import (full-rebuild threshold); per-write cost; the branch list with 20 branches (time and git spawns); the blob audit over 41 refs. Numbers are recorded in the Dev Agent Record (several runs; the machine is loaded).
8. **Verification:** `pnpm -s build`, `pnpm -s typecheck` exit 0, `pnpm lint` 0 errors, full vitest (`--maxWorkers=2`), full Playwright on `E2E_PORT=3994`. No new dependencies; `permissions.ts`, `local-mode-routes.txt` and the MCP tool pin unchanged; no change to files written to the data repo.

## Tasks / Subtasks

- [x] T1 Bench + table dump helper; baseline numbers before any change (AC 7)
- [x] T2 `git/index-head.ts`: read/write/clear moved from sync.ts (re-exported), `trackIndexHead` / `untrackIndexHead` / `advanceIndexHead`; commit helpers that return the parent(s) without an extra spawn (AC 1)
- [x] T3 Advance at the commit sites (withTransaction, commitUntrackedProposals, flush, bulk approve/reject); track in catchUpIndex / catchUpLocalIndex / sync; untrack on branch close (AC 1, 2)
- [x] T4 withTransaction indexes the read-back form of each written entity (AC 3)
- [x] T5 `listBranchesWithMeta` + shared meta builder; server `listBranches` switched (AC 4)
- [x] T6 Bounded `refReferences`; single store listing in `deleteUnreferencedBlobs` (AC 5)
- [x] T7 Unit tests: index-head advance rules (parent match, merge commit, untracked, branch folder, failure tolerance), sync skips re-index, live == rebuild, branch list equality, ref union equality incl. non-commit refs and unreadable tips (AC 1–5)
- [x] T8 Deferred readers decision + deferred-work note (AC 6)
- [x] T9 After numbers + verification (AC 7, 8)

## Dev Notes

### Current state and what changes

- `git/sync.ts` holds `readIndexHead` / `writeIndexHead` / `clearIndexHead` (exported through `git/index.ts`). `with-transaction.ts` must not import `sync.ts` (it pulls staging rebuild and the whole sync graph): move the index-head file helpers into a leaf `git/index-head.ts` (imports: node, `config/paths.ts` `stateDir`, `config/app-settings.ts` `writeFileAtomic0600`, `index-db/database.ts` `STATE_DIR_GITIGNORE` + type). `sync.ts` re-exports them; the public API is unchanged.
- **Where index-head lives:** main → `stateDir(root)` computed at the time of use (never cached: the state folder can move at run time, `config/state-move.ts`); branch worktree → its own state folder, passed to `catchUpIndex` as `stateFolder`. Never `stateDir(worktreeRoot)` for a branch — `branchOfRoot` maps a registered worktree to **main's** state folder, so a branch commit could otherwise move main's `index-head` (e.g. a branch just opened at main's HEAD: its first commit's parent equals main's index-head).
- **Tracking:** an in-process map keyed by `path.resolve(root)` → `{ index, stateFolder? }`, set by `catchUpIndex` (both main and branch calls), `catchUpLocalIndex` and `syncWithRemote`; removed where branch-context unregisters a closing worktree. Scripts and tests that never catch up never advance (old behaviour).
- **Parents without an extra spawn:** `gitCommit` runs `rev-parse HEAD` after committing; use `rev-list --parents -n 1 HEAD` instead (same one spawn) in a `gitCommitDetailed` that returns `{ sha, parents }`; `gitCommit` keeps its signature. `gitCommitEmpty` knows its parent (`head`). The flush and bulk sites replace their own `rev-parse HEAD` the same way. `commitUntrackedProposals` currently reads no sha: one extra spawn, only when it committed something (rare: proposals are committed when staged unless batched).
- **Why compare-and-set is safe:** invariant "index-head = X ⇒ the index reflects commit X". A site advances from P to C only when C's parent is P and C's index effects were applied by that same site before/with the commit (withTransaction updates the index before the commit; flush/untracked-proposal commits record files whose rows were indexed when staged; bulk chunks commit what their `skipGitCommit` transaction indexed). Under the write lock (all these sites hold it) there is no interleaving; even without it, a stale compare only leaves index-head behind (never ahead).
- **seedIndex comment** (`branch-context.ts:298`) says the app never moves main's `index-head`; after this story it usually matches HEAD but may still lag (untracked commit sites), so seeding from HEAD stays right — reword the comment only.
- **Index read-back (T4):** in `runTransaction`, serialize each entity write once, write those bytes (what `writeEntityFile` did: mkdir + `writeFile(serializeFrontmatter(file))`), and upsert `parseFrontmatter(bytes)`; file bytes identical. The in-memory file stays what validation and callers use.
- **Branch list (T5):** keep `branchStatus` and `readBranchMeta` exported and behaving the same (used by discard, merge, branch-write-policy, openBranch). Factor the body of `readBranchMeta` after the log into a pure builder; `ahead` = commits with a non-empty work subject (`countWorkSubjects` drops empty lines; `meta.changes` does not — keep both rules). Behind stays `rev-list --count b..main` (a `--left-right` log would interleave both sides and risks a different order for the review logic). `refname:short` as `branchStatus` uses it.
- **Blob audit (T6):** `for-each-ref` as today → object ids; one `cat-file --batch-check` of `<oid>^{tree}` (and `<oid>^{commit}` for those that have no tree, to tell "not a commit: skip" from "commit that can't be read: fail"); remote tips must resolve or fail. Base = first distinct tree, `ls-tree -r` of the two folders; then `diff-tree --stdin -r --no-renames -- <attach>/ staging/` with lines `<base> <tree>`; take the new side's blob id of every entry whose new mode is a blob (100644/100755/120000) and id not all zeros. Union = base listing ∪ new sides = ⋃ per-ref listings (files equal to the base are in the base listing).
- Tests use real git in temp repos only; invented names (Reppot is approved); never the owner's data repo or a real remote.

### Project Structure Notes

- New: `packages/core/src/git/index-head.ts`, `packages/core/src/index-db/table-dump.ts` (tests/benches only, like `git/test-repo.ts`), `packages/core/src/git/sync-performance.bench.test.ts`, unit tests beside the code.
- Changed: `git/sync.ts`, `git/branches.ts`, `git/branch-open.ts`, `git/branch-context.ts`, `git/commit.ts`, `git/index.ts` (new exports only), `transaction/with-transaction.ts`, `staging/decide-helpers.ts` (+ callers pass the index), `staging/flush-batch-commits.ts`, `staging/bulk-approve.ts`, `staging/bulk-reject.ts`, `attachments/audit.ts`, `packages/server/src/routes/branches.ts` (`listBranches` only).
- CLAUDE.md: index tables in schema.sql / upsert.ts / rebuild.ts — no table changes in this story.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.17]
- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md — I-13, I-14, 35.17 row]
- [Source: _bmad-output/implementation-artifacts/deferred-work.md — "Deferred from: dev of 35-11-core-git-utilities"]
- [Source: _bmad-output/implementation-artifacts/35-11-core-git-utilities.md — refs-util / ref-names primitives, behaviour-identical discipline]
- [Source: packages/core/src/git/sync.ts, branches.ts, branch-open.ts, branch-context.ts; transaction/with-transaction.ts; attachments/audit.ts; staging/*.ts]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-dev-story in lane C (2027-01-01).

### Debug Log References

- Bench output: `SKIP_BENCH=0 BENCH_OUT=<file> npx vitest --run packages/core/src/git/sync-performance.bench.test.ts` (results are also appended to `BENCH_OUT`, default `$TMPDIR/ancestry-sync-bench.txt`, because vitest hides the output of passing tests).
- First baseline run exposed two live-vs-file index differences: (1) an entity written with `body: ''` is indexed `''` live and `'\n'` after a re-index (entity_fts) — fixed by T4; (2) `upsertEntity` keeps a record's first `created` on update while a rebuild takes the file's — pre-existing and identical with the old sync path (the bench's edits now keep `created`, as the app does; recorded in deferred-work.md). `index_meta` (backfill markers with run times, reset by a full rebuild) is left out of every comparison.

### Measurements (generated archive of 3,000 invented people, 3 runs each, median [runs]; the machine was heavily loaded)

| What | Before (26b2163) | After |
|---|---|---|
| Sync catch-up step after 150 app edits + 20 proposals (8 approved, 8 rejected) | 207.8 ms [190.7, 247.9, 207.8] (a first run: 259.0 ms) | 6.5 ms [6.5, 7.8, 5.6] (index-head = HEAD: two reads, no re-index) |
| The old re-index of those commits, forced (what sync ran inside the write lock) | 232.0 ms [170.2, 232.0, 264.3] | 140.8 ms (still available; no longer run) |
| Sync catch-up after one app import of 2,100 people (past the 2,000-path full-rebuild threshold) | 3,197.1 ms [2,849.9, 3,197.1, 3,940.4] | 6.7 ms [6.7, 6.2, 8.3] |
| Per app write (withTransaction edit) | 105.1 ms [106.4, 96.8, 105.1] | 96.6 ms [95.1, 104.7, 96.6] (no cost from the read-back and the index-head write; within noise) |
| Branch list, 20 branches + main | 580.9 ms, 142 git spawns (second run 398.3 ms) | 202.3 ms, 83 git spawns |
| Blob audit, 3,040 attachment records, 41 refs (20 branches, 20 discarded tags, main) | 842.5 ms [720.9, 868.3, 842.5] | 268.3 ms [268.3, 327.1, 221.7] |

The catch-up cost grows with the size of the range and the history walk (`refreshStagedWritesForRange`); on the real archive (tens of thousands of decided proposals) each sync after app writes paid it inside the write lock, and the full-rebuild path past 2,000 paths was the one tied to the 2026-12-30 memory incident.

### Proof of identical index results

- Bench (all 4 parts pass after the change): after the app writes, the dump of every index table (rowids left out, FTS shadow tables left out, `index_meta` left out) equals the dump after the sync step, after a forced re-index of start..HEAD (the old sync work), and after a full `rebuildIndex` + staging `rebuild`. The branch-list part asserts the batched answer equals `branchStatus` + `readBranchMeta` per branch; the blob-audit part asserts equal reports across runs.
- CI test `git/index-head.test.ts` "the live index equals a re-index and a full rebuild after every kind of app write": edits (one with an empty body), stage, approve, reject, batched stage + flush, bulk approve, bulk reject; asserts index-head = HEAD after all of them (so every site moved it) and zero table differences against a re-index and a full rebuild.
- Before the change the same bench failed only on the empty-body difference (entity_fts), i.e. the re-index sync used to run did change the index; after T4 the live index already equals it.

### Completion Notes List

- **T2/T3 (AC 1, 2):** new leaf `git/index-head.ts` (read/write/clear moved from sync.ts and re-exported there, so the public API is unchanged; `trackIndexHead` / `untrackIndexHead` / `advanceIndexHead` / `headWithParents`). Tracking is set by `catchUpIndex` (main and branch worktrees, with the branch's own state folder), `catchUpLocalIndex` and `syncWithRemote`; removed where branch-context closes a worktree (idle close, `closeAll`, failed open). Main's entry carries no folder (state folder looked up at each use). `advanceIndexHead` moves from the single parent only, only for the tracked index (when the site has one), and never throws. Sites: `withTransaction` (`gitCommitDetailed` / `gitCommitEmptyDetailed`, internal to core: `gitCommit`/`gitCommitEmpty` keep their signatures and now run `rev-list --parents -n 1 HEAD` instead of `rev-parse HEAD`, same one spawn), `commitUntrackedProposals` (new optional `index` argument, passed by approve, reject, bulk approve, bulk reject; one extra spawn only when it committed), `flushBatchCommits` (no index in its options: trusts the root's tracked index, which staged those rows), bulk approve/reject chunks.
- **T4 (AC 3):** `runTransaction` serializes each entity once, writes those bytes (what `writeEntityFile` did: mkdir + writeFile of `serializeFrontmatter`) and upserts `parseFrontmatter` of the same bytes; a file that doesn't read back is a validation error before anything is written. File bytes unchanged.
- **T5 (AC 4):** `listBranchesWithMeta` in `branch-open.ts` (exported from core with `BranchListItem`); `readBranchMeta` now uses the same helpers (`commitsAhead`, `shape`, `bodiesWanted`, `metaOf`), its behaviour unchanged. Per branch: `log main..b` (shared), `rev-list --count b..main`, `merge-base` + `diff` for proposals, six branches at a time; names and tips from one `for-each-ref`; open/review bodies of all branches in one `git show` (falls back to per-branch reads if that call fails, so one bad commit fails only its branch). Server `listBranches` uses it (same response; the failed-read warning by key kept).
- **T6 (AC 5):** `refReferences` uses `refBlobIds` (exported from `attachments/audit.ts` for tests, not from the package): one `cat-file --batch-check` resolves every ref's tree, one `ls-tree -r` of the first distinct tree, one `diff-tree --stdin -r --no-renames` for the others, new-side blob ids of blob-mode entries. Refusals kept (non-commit ref skipped; a commit whose tree is missing or an unreadable remote tip throws `blob audit: cannot read a branch or tag tip…`). `deleteUnreferencedBlobs` reuses the re-check's store listing (`auditWithListing`).
- **T7:** `git/index-head.test.ts` (8), `git/branch-list.test.ts` (2), `attachments/ref-blob-ids.test.ts` (4). `perf/instrumentation.test.ts` pins `git.rev-list` instead of `git.rev-parse` for the post-commit read.
- **T8 (AC 6):** deferred readers kept; recorded with the untracked commit sites, the `created` upsert quirk and the `merge-base`/`diff` choice in deferred-work.md.
- **Deviations / conservative choices:** merge.ts (two-parent merges never move index-head by rule), archive.ts, migrations and the server's recovery commits don't move index-head (the next catch-up re-indexes from the last moved point, as before). `index_meta` is not compared (timestamps). The bench's 2,100 import is one transaction of person files (the import route's own batching was not reproduced). The only server change is `listBranches` in `routes/branches.ts`.

### Verification (lane C worktree, 2027-01-01)

- `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` exit 0 (0 errors, 4 pre-existing `no-console` warnings in scripts and `server/scripts/write-build-info.mjs`).
- `npx vitest --run --maxWorkers=2`: 487 files passed, 3 skipped; 4,568 tests passed, 43 skipped.
- Playwright (`E2E_PORT=3994`): 193 passed (3.6 min).
- Bench (`SKIP_BENCH=0`): 4 of 4 pass after the change (1 of 4 failed before, on the empty-body index difference).

### File List

- packages/core/src/git/index-head.ts (new)
- packages/core/src/git/index-head.test.ts (new)
- packages/core/src/git/branch-list.test.ts (new)
- packages/core/src/git/sync-performance.bench.test.ts (new, skipped unless SKIP_BENCH=0)
- packages/core/src/index-db/table-dump.ts (new, tests and benches only)
- packages/core/src/attachments/ref-blob-ids.test.ts (new)
- packages/core/src/git/sync.ts
- packages/core/src/git/commit.ts
- packages/core/src/git/branches.ts
- packages/core/src/git/branch-open.ts
- packages/core/src/git/branch-context.ts
- packages/core/src/git/index.ts
- packages/core/src/transaction/with-transaction.ts
- packages/core/src/staging/decide-helpers.ts
- packages/core/src/staging/approve.ts
- packages/core/src/staging/reject.ts
- packages/core/src/staging/bulk-approve.ts
- packages/core/src/staging/bulk-reject.ts
- packages/core/src/staging/flush-batch-commits.ts
- packages/core/src/attachments/audit.ts
- packages/core/src/perf/instrumentation.test.ts
- packages/server/src/routes/branches.ts
- _bmad-output/implementation-artifacts/deferred-work.md
- _bmad-output/implementation-artifacts/35-17-sync-and-index-performance.md

### Change Log

- 2027-01-01: Story 35.17 implemented (index-head on the app's own commits, live index = read-back, batched branch list, bounded blob audit, single store listing in GC, bench + identity tests). Status → review.
