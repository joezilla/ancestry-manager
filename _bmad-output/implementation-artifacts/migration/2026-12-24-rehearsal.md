# Story 26.7 — full rehearsal on a scratch clone (2026-12-24)

A `git clone --local` of the real data repo (branch `Dec22-2026`, 13,112 commits, `.git` 2.9 GB) in the session scratchpad, with a **local scratch blob store** (never the real R2 bucket). Commands as in `docs/operating/migration-26-7.md`. Counts and timings only. All scratch copies were deleted afterwards.

## Stages

| Stage | Result | Time |
|---|---|---|
| A dry run | 2,438 files checked against their records, 0 mismatches; 1,975 distinct blobs (3.0 GB) to upload; 1 unreferenced file | 2.2 s |
| A | 1,975 uploaded; exit: 1,975 of 1,975 stored with the right size | 28 s |
| export for B | `backup:export` | 18 s |
| B dry run | 2,438 records → blob, 5 → git (text); 1,004 source image paths removed (0 links added: all were linked); 194 filename portraits converted (9 entries added, 179 promoted to `portrait`, 2 other portrait entries demoted); 2,438 binaries out of git; 1 unreferenced file kept | 1.1 s |
| B | one commit; exit: index 0 errors; 425 attachments read back with the right sha256 (every doc and text file plus 200 images), 0 failures; blob audit 0 problems; 0 leftovers | 39 s (+ 43 s export rehearsal) |
| C | 14,139 moves, renames only (R100) plus the marker; counts per type equal; index 14,139 entities, 0 errors | 34 s |
| export for D | `backup:export` | 10 s |
| D | 36,492 decided proposals archived, 1 open kept; staged-writes rows identical (36,493); `staging_count` = open rows = 1 | 37 s (+ 36 s export rehearsal) |

**Server on the migrated clone** (local store): health, person, person gallery, source, image, PDF by range (206), text file, image and PDF thumbnails, and tree all answered 200; 0 error lines in the log.

## History rewrite

- `git clone --mirror`, then `git filter-repo --force --prune-empty never --prune-degenerate never --path attachments/{img,doc,audio,video,gedcom,bin} --invert-paths` (8 s), then `git gc --aggressive --prune=now` (20 s).
- **Size:** 2.8 GB → **46 MB** (objects 45 MB; limit 150 MB).
- **`migrate:verify-rewrite`:** all checks passed (46 s):
  - every ref kept;
  - the live branch's tip tree is identical;
  - 13,115 commits before and after, every message the same in order;
  - `git fsck --full` is clean;
  - under the size limit;
  - a clone rebuilds 14,139 entities and 36,493 staged writes, as before, with 0 errors.
  - One extra ref in the mirror (the clone's remote-tracking `main`) is expected for a clone and reported.
- **Hand-over:**
  - `git clone --branch Dec22-2026` of the mirror; renamed to `main`; remote removed; `.git` 47 MB.
  - `index:rebuild`: 14,139 entities, 36,493 staged writes (36,492 from history), 12 s.
  - Server smoke on it: the same 10 checks answered 200, 0 errors.

## Rollback

- **Each stage's export restore** was rehearsed by the stage itself before B and D (`importArchive` into a scratch folder: passed).
- **Reverting D, C and B in that order:**
  - 2,444 attachment files back in git;
  - flat layout (no marker);
  - 485 staging batch folders back;
  - index 14,139 entities, 0 errors, 36,493 staged writes.

## Bugs found by the rehearsal (fixed before the real run)

1. `holdServerLock` assumed the state folder exists; a fresh clone has none. It now creates the folder with its self-ignoring `.gitignore`.
2. `committablePaths` passed more than 100 untracked-or-deleted paths to `git ls-files` through `--pathspec-from-file`, which `ls-files` doesn't support. git exited, and writing to its stdin crashed Node with an unhandled EPIPE. The crash was mid-stage B, before the commit: the clone's tree was restored by hand. Fixed with argv slices; `git()` now ignores stdin pipe errors, so a failing git surfaces as its own error.
3. filter-repo prunes commits that become empty by default; `--prune-empty never --prune-degenerate never` keeps the commit count and messages identical (added to the runbook).

## Re-rehearsal after the code-review fixes (2026-12-24)

A fresh scratch clone and scratch store; same commands. Counts and timings only. All scratch copies were deleted afterwards.

| Step | Result |
|---|---|
| A | 1,975 uploaded; **every stored file re-read and checked by sha256**: 1,975 of 1,975, 0 corrupt; 29 s |
| B, killed 2 s after it started changing files | the commit had already landed (B writes in under 2 s); the kill hit the exit checks. Re-run with a fresh export: `already_done`, exit ok (index 0 errors, 425 read back, audit clean, 0 leftovers) |
| C, killed 0.3 s after it started moving files | 3,885 of 14,139 files moved, no commit. The next run refused ("interrupted"); `undo-interrupted` restored the tree in 1 s (clean, no marker file) |
| C | 14,139 renames, `destinations_as_planned`, counts equal, index 14,139 / 0 errors; 42 s |
| D | 36,492 archived, 1 open kept, rows identical; 43 s |
| Server on the result | 11 of 11 OK (health, person, gallery, **portrait thumbnail and file**, source, image, PDF range 206, text, PDF thumbnail, tree); 0 errors |
| Rewrite | 46 MB. `migrate:verify-rewrite` with the store: **all 9 checks passed**. 202 commits across history compared, 0 mismatched. 1,975 historical binaries: 1,974 only in the store, 1 (the unreferenced file) in the repo, **0 lost**. Index counts 14,139 / 36,493 before and after |
| New working copy | `.git` 47 MB; `index:rebuild` 14,139 entities, 36,493 staged writes in 12 s; server smoke 11 of 11, 0 errors |
| Rollback through `backup:import` | the pre-D export restored and verified (`ok`, 0 problems, 14,139 entities, 36,493 staging rows, fsck ok) |
| Rollback by revert (D, C, B) | 2,444 attachment files back; index 14,139 entities, 0 errors, 36,493 staged writes |
