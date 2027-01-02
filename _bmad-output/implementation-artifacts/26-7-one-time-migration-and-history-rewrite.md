# Story 26.7: One-time migration and history rewrite

Status: done

<!-- Created 2026-12-24 by bmad-create-story. Epic 26 (last story). Contract: docs/design/blob-storage-spec.md §8 (stages A–D) and §9 (history rewrite); architecture.md ADR-P1 and ADR-P2; owner answers to Decisions 1–5. Builds on 26.4 (record v2, write path), 26.5 (serving), 26.6 (layout marker, resolver), 26.8 (export/import), 26.9 (staging archive). Before writing, the real data repo was surveyed read-only, counts only. -->

## Story

As the owner,
I want my archive moved to the R2 blob store and onto the new layout in verified stages, then its history rewritten without binaries into a new repo,
so that `.git` shrinks from about 2.9 GB to under 150 MB without losing anything, and I can always go back.

## Context

- **Owner inputs (2026-12-24):**
  - The R2 bucket `jto-ancestry-main` is configured: the S3-style settings are in the main checkout's gitignored `.env`.
  - `blobs:smoke` passes, including CORS for `localhost:3000` and `:5173`.
  - **Decision 5:** there are no other clones (the only copy is this Mac, plus local zip backups). The rewrite goes to **an entirely new repo**; the old one is left untouched as the fallback.
- **The real data repo** (`~/src/jto-ancestry-tree-data`), read-only survey, 2026-12-24:
  - **Git:**
    - `.git` 2.9 GB (pack 2.78 GiB); 13,112 commits on the live branch **`Dec22-2026`**, which has no upstream;
    - local `main` is an ancestor of it, 3,637 commits behind;
    - `origin/main` on GitHub has 8,450 commits, so GitHub lacks the last 4,662;
    - 1 tag; a clean tree.
  - **Attachments:**
    - 2,443 attachment records, **all schema_version 1**: 2,218 `img`, 220 `doc`, 5 `text`;
    - 2,444 files tracked under `attachments/` (3.6 GB on disk): every record's `local_path` is tracked, plus 1 orphan document with no record;
    - every record's `sha256` matches its file (26.1 baseline); 285 hashes are shared by 748 records, so stage A uploads about 1,975 distinct blobs.
  - **Legacy path references outside the records** (each resolves to a record by path; counted with core's frontmatter parser):
    - **Sources:** 1,004 have `image_local_path`. Each points at a record that is **already linked** in the source's `attachments`.
    - **People:** 194 have `portrait_attachment_id` holding a **filename** (no `AT-` ids). Each resolves to a record at `attachments/img/<name>`. 185 of those records are already in the person's `attachments`, only 6 of them with role `portrait`; **9 are not linked at all**.
    - No other entity type references `attachments/` paths. The single artifact has none.
  - **Layout:** flat. No `.ancestry-layout.json`.
  - **Staging:** 36,493 files: 36,259 approved, 233 rejected, 1 open (26.9).
- **What exists:**
  - **26.4:** record v2 (`storage: blob|git`), `attachmentContent` / `openAttachment`, `blobs:audit` and `blobs:gc`, and `scripts/blobs/store-cli.ts` (`openStoreForRepo`, `assertDataRepo`, `serverRunning`, the upstream check).
  - **26.6:** the layout marker, the resolver, and `scanEntityFiles` / `countEntityRelPaths`. `reshard-for-tests.ts` is a test-only move helper; production code must not import it.
  - **26.8:** `exportArchive` / `importArchive`. The manifest has `created_at`, `head`, `refs`, `entity_counts`, `staging_count`, `tracked_files` and `blobs`; import proves counts and rebuilds the index.
  - **26.9:** `archiveDecidedStagingFiles` and `pnpm staging:archive`.
  - **Migration framework:** `core/src/migrations/` (forward-only, idempotent, one commit each, with a fidelity report).
- **`git filter-repo` is not installed** on this Mac.
- **The running app is on `main`:** the pre-v1.5 code in the main checkout. That code cannot read v2 records, blob storage or bucketed folders. Stages B, C and D change the data so that only the v1.5 app (branch `dev`) can read it.

## Scope

**In scope:**
- `pnpm migrate:blobs A|B|C|D [--dry-run]` with the entry and exit checks of spec §8.
- The legacy-reference rewrite in B.
- The runbook `docs/operating/migration-26-7.md` (stages, trial, rewrite, rollback).
- Full rehearsals of A–D and of the rewrite on scratch clones.
- **Running A–D on the owner's repo, stage by stage, each only on the owner's go.**
- After the one-week trial, running the rewrite into a new local repo, verifying it, and handing it to the owner to push to a new GitHub repo.
- A report per run in `implementation-artifacts/migration/`.

**Out of scope:**
- Pushing anything (the owner pushes).
- Deleting or archiving the old GitHub repo (owner action; the runbook says how).
- Changing the app's serving or upload code (done in 26.4 and 26.5).
- Merging `dev` into `main` (owner action, see Q1).

## Acceptance Criteria

1. **One command, four stages.**
   - `pnpm migrate:blobs <A|B|C|D> --repo <data repo> [--dry-run] [--export <dir>]`, using the blob store from the environment or `[blob_store]`, through `store-cli.ts`'s `openStoreForRepo`.
   - Every stage:
     - refuses while the server runs (`serverRunning`) and with a dirty tree;
     - takes the repo write lock;
     - prints counts and timings only (no names, ids or paths of people);
     - writes a JSON report into `implementation-artifacts/migration/<date>-<stage>[-dry-run].json` when run from the app checkout;
     - never pushes.
   - `--dry-run` changes nothing (no upload, no write, no commit) and reports exactly what the stage would do.
   - Each stage checks that the previous stage's exit state holds. **A missing check is a refusal, never a skip.**

2. **Fresh export before B and D** (spec §8).
   - B and D require `--export <dir>`, an export of this repo made by `pnpm backup:export` at most 24 hours ago, whose manifest `head.sha` equals the repo's HEAD.
   - The stage **re-runs the import rehearsal itself**: `importArchive` into a scratch folder, which must pass and is deleted afterwards.
   - The stage refuses if any of this fails, naming which check.
   - After stage A the export includes the blobs (26.8 exports blobs from the store).

3. **Stage A: upload and verify.** The repo is not changed.
   - **Entry:** the store is reachable (a put/has/delete probe as in `blobs:smoke`); the tree is clean.
   - **Does:** for every v1 record whose kind is not `text`, read its `local_path`, hash it while streaming, and check that it equals the record's `sha256`.
     - Any mismatch stops the stage with the list, and nothing is uploaded.
     - Otherwise `store.put` each distinct blob, keyed by its sha256. A blob already in the store (`stat`, same size) is skipped.
     - Bounded concurrency (4); resumable (re-running skips what is stored).
   - **Exit:** every non-text v1 record has `store.has(sha256)` with a matching size.
   - **Report:** records checked; distinct blobs; uploaded vs already present; bytes; time. The orphan file is reported and is never uploaded: it goes to the GC report.
   - Expected on the real repo: about 1,975 blobs, about 3.6 GB.

4. **Stage B: rewrite records and legacy references.** One commit.
   - **Entry:** A's exit check passes again, freshly, against the store; a fresh export and rehearsal (AC2).
   - **Does**, in one `withTransaction`-style commit through core's write path. Schema validation must pass for every changed file.
     - **Records:** v1 → v2.
       - Non-text: `schema_version: 2`, `storage: blob`, `local_path` removed.
       - Text: `schema_version: 2`, `storage: git`, `local_path` kept.
       - Nothing else in the record changes.
     - **Sources:** remove `image_local_path`. The survey found every one already linked; any source whose image record is **not** in its `attachments` gets it added (role `primary_scan`, the role the 2026-05-18 migration gave source images), and is counted.
     - **People with a filename portrait:**
       - make sure the resolved record is in the person's `attachments` with role `portrait`: add the entry (9 people) or set the role on the existing entry, demoting any other `portrait` entry as 26.4b's rule does;
       - then clear `portrait_attachment_id`.
     - **Any other legacy reference** found by a full scan for `attachments/<kind>/` paths in entity files is converted the same way or **stops the stage** with the list (no silent leftovers).
     - **Files:** `git rm` every uploaded non-text binary. Text files and the orphan file stay; the orphan is listed in the report for `blobs:gc`.
     - The commit subject is `migrate(blobs): stage B — N records to blob storage, M legacy references`, with counts as trailers.
   - **Exit:**
     - index rebuild with 0 errors;
     - every attachment opens through `openAttachment` (a sample of 200 plus every `doc`, compared by sha256);
     - `blobs:audit` is clean (no missing or mismatched blobs; the orphan only as an unreferenced file);
     - no tracked file remains under `attachments/` except the text files and the orphan;
     - a scan finds no `local_path` on a `storage: blob` record and no `image_local_path` or filename portrait left.

5. **Stage C: reshard.** One commit, rename-only.
   - **Entry:** B's exit holds; layout is flat (no marker).
   - **Does:** `git mv` every entity file into its bucket (26.6 rule) and write `.ancestry-layout.json` (`bucketed-v1`, `since`) **in the same commit**.
     - Use a production move function in core: promote the test helper's logic into `canonical-store/reshard.ts` with the same rules; `reshard-for-tests.ts` then calls it.
     - The commit is checked with `git diff --name-status -M100% HEAD~1 HEAD`: only `R100` renames plus the marker `A`.
     - Misplaced or duplicate files (26.6 warnings) stop the stage with the list.
   - **Exit:** counts per type equal before and after (`countEntityRelPaths` at both commits); index rebuild clean, with the same entity count; 26.8's `countAtRev` matches.

6. **Stage D: archive staging.** One commit.
   - **Entry:** C's exit holds; a fresh export and rehearsal (AC2).
   - **Does:** `archiveDecidedStagingFiles` (26.9).
   - **Exit:** staged-writes rows identical before and after a full rebuild (snapshot as in 26.9 AC5); `countAtRev(HEAD).staging_count` equals the open rows.

7. **Rehearsals on scratch clones before the real run.**
   - The whole sequence A → B → C → D runs on a scratch clone of the real repo (outside both repos, deleted afterwards), with a **separate scratch blob store**: a local-driver folder, or a throwaway R2 prefix only if the owner agrees. Never the real bucket for a rehearsal.
   - Each stage's exit checks pass.
   - The real server is started on the result: health, a person page, a source with image, an opened PDF and a portrait all answer 200.
   - Timings and counts go to `implementation-artifacts/migration/<date>-rehearsal.md`.

8. **Real run, stage by stage.** On the owner's repo, each stage runs only after the owner says go in the conversation.
   - A first; it needs no app switch.
   - Before B, the owner's running app must be the v1.5 build (Q1). The runbook states this as a step, and the stage prints a reminder.
   - Each stage's report is committed to the app repo (`dev`) with the story.

9. **One-week trial.** After D, the owner uses the app on the new layout for a week; issues found are fixed in follow-up commits. The runbook records start and end dates. **The rewrite does not start before the trial ends and the owner says go.**

10. **History rewrite** (spec §9), on a fresh mirror, never in place.
    - **Preparation:**
      - the server is stopped;
      - a fresh 26.8 export and rehearsal pass;
      - `git clone --mirror` to a scratch folder.
    - **The rewrite:**
      - `git filter-repo --path attachments/img --path attachments/doc --path attachments/audio --path attachments/video --path attachments/gedcom --path attachments/bin --invert-paths`;
      - text attachments and the orphan's folder are handled as the spec says: the orphan document is in `attachments/doc/`, so it leaves history too. **It is uploaded to the store first** (a stage-A-style put, recorded in the report) so it isn't lost.
    - **Verification**, each a hard check recorded in the report:
      - the HEAD tree equals the pre-rewrite HEAD tree exactly (compare `git ls-tree -r` listings: path, mode, blob sha);
      - the commit count and every commit message are kept (compare `git log --format=%B` digests, in order);
      - the ref list is the same;
      - `git fsck --full` is clean;
      - `.git` is under 150 MB after `git gc --aggressive --prune=now`;
      - an index rebuild and the staged-writes rebuild on a clone of the result give the same counts as the pre-rewrite repo.
    - **Hand-over:**
      - the rewritten repo is cloned to a new working folder (the owner picks the path) with **`Dec22-2026` as its `main`** (Q2);
      - the owner creates a new private GitHub repo and pushes, using commands the runbook gives;
      - the old repo (local and GitHub) is left untouched. The owner archives the GitHub repo read-only when ready.
    - **Switch-over:** point the app at the new folder (`ANCESTRY_DATA_REPO_ROOT` or the toml), rebuild the index, smoke-test the pages as in AC7. Keep the old working copy until the owner deletes it.
    - **Rollback**, documented and rehearsed: the old working copy and repo are untouched; a pre-rewrite export restores the exact previous state through `backup:import`.

11. **Runbook** `docs/operating/migration-26-7.md`. Step-by-step commands for each stage, the trial, the rewrite and the rollback, each with what to check and what to do if a check fails. It is written before the real run and followed step by step; deviations are recorded in the run report.

12. **Docs:**
    - spec §8 and §9 get "As built" notes with the real numbers;
    - ADR-P1/P2 notes;
    - `docs/operating/blob-store.md` links the runbook;
    - `blobs:smoke` prints `[blobs]` instead of `[backup]` (it uses the backup CLI's `say`).

## Tasks / Subtasks

- [x] **T1 Command skeleton** (AC1, AC2)
  - [x] Write `scripts/migrate/blobs.ts`, plus the root and package scripts.
  - [x] Shared entry checks: server lock, clean tree, write lock, store open.
  - [x] The export freshness check plus the import rehearsal in a scratch folder.
  - [x] Report writer; dry-run plumbing.
- [x] **T2 Stage A** (AC3)
  - [x] Core `migrations/blob-stage-a.ts`: hash-verify, then put distinct blobs (resumable, concurrency 4).
  - [x] Exit check.
  - [x] Tests: the local driver and MinIO where available; a mismatch stops with nothing uploaded; a re-run skips stored blobs; the orphan is not uploaded.
- [x] **T3 Stage B** (AC4)
  - [x] Core `migrations/blob-stage-b.ts`: rewrite the records; legacy references (sources, filename portraits, a scan for any other `attachments/` path); `git rm` the uploaded binaries; one commit.
  - [x] Exit checks (rebuild, `openAttachment` sample, audit, leftover scan).
  - [x] Tests:
    - a v1 fixture with img, doc and text records, a shared hash, a source with `image_local_path`;
    - a filename portrait already linked, one linked with another role, one not linked;
    - an unknown legacy reference stops the stage;
    - the result passes schema validation; `openAttachment` reads every record.
- [x] **T4 Stage C** (AC5)
  - [x] Promote the reshard logic to `canonical-store/reshard.ts`; the test helper delegates to it.
  - [x] Stage C with the rename-only check and the count checks.
  - [x] Tests: renames only (R100) plus the marker; misplaced or duplicate files stop the stage; counts are equal.
- [x] **T5 Stage D** (AC6)
  - [x] Wrap `archiveDecidedStagingFiles` with the rows-identical exit check.
  - [x] Test.
- [x] **T6 Runbook** (AC11)
  - [x] Write `docs/operating/migration-26-7.md`: install `git filter-repo` (Q3); each stage; the app switch before B (Q1); the trial; the rewrite; the push commands; the switch-over; rollback.
- [x] **T7 Rehearsal on a scratch clone** (AC7)
  - [x] Run A–D with a local scratch store.
  - [x] Start the server and smoke-test pages.
  - [x] Rehearse the rewrite on the result: all verification checks, `.git` size.
  - [x] Rehearse a rollback through `backup:import`.
  - [x] Write the report; delete the scratch copies.
- [x] **T8 Code review checkpoint.** Run the BMad code review on T1–T6 before touching the real repo.
- [x] **T9 Real run, A–D** (AC8): each stage on the owner's go, each with its report.
- [x] **T10 Trial** (AC9): 2026-12-25 to 2026-12-31; the app ran on the new layout (and on Unraid from 28.7) with no migration issues.
- [x] **T10a Backup includes the blob store** (found in T9, before T11): `backup:export` never passes a `blobSource`, so since stage B an export holds git only, none of the R2 blobs; `backup:import` must restore them too. Wire both to the configured store (with tests and a rehearsal) before the pre-rewrite export.
- [ ] **T11 Rewrite and hand-over** (AC10): **moved to Story 26.10** (owner, 2026-12-31). Not run: `.git` is still about 2.8 GB.
- [x] **T12 Docs** (AC12): stages A–D done; the rewrite notes go with 26.10.

### Review Findings

Code review 2026-12-24 of the build (T1–T7), by the Blind Hunter, Edge Case Hunter and Acceptance Auditor: 1 decision, 26 patches, 1 deferred, 5 dismissed. Read-only check on the real repo: **0 binaries exist only in old commits** (every binary ever committed is in the current tree), so the rewrite loses nothing that stage A has not uploaded. P2 proves this at rewrite time.

- [x] [Review][Decision] The one unreferenced file — owner chose 1 (2026-12-24): keep it in git under `attachments/unreferenced/` (lossless). Recorded as an approved deviation from AC4/AC10.
- [x] [Review][Patch] P1 Stored bytes checked by sha256, not only size: stage A re-hashes every blob from the store (pre-existing and uploaded) before its exit passes [packages/core/src/migrations/blob-migration.ts:207]
- [x] [Review][Patch] P2 `migrate:verify-rewrite` proves every binary that ever existed under the removed folders is in the new repo or in the store [scripts/migrate/verify-rewrite.ts]
- [x] [Review][Patch] P3 Refused runs never write ids or paths into the counts report (B, C and D entry refusals passed raw details) [scripts/migrate/blobs.ts:45]
- [x] [Review][Patch] P4 Pre-flight before committing: B and C require a clean index rebuild of the current tree; B validates every rewritten file (dry run too); D requires an archive dry run with nothing unreadable or odd in `staging/` [packages/core/src/migrations/blob-migration.ts:400]
- [x] [Review][Patch] P5 The next stage re-verifies the previous stage's exit: C runs B's exit checks; D re-checks C (no flat files left, marker, clean index) [packages/core/src/migrations/blob-migration.ts:647]
- [x] [Review][Patch] P6 Stage B doesn't load about 3 GB of binaries into a rollback snapshot: binaries leave git through `git rm` outside the transaction and are restored from HEAD on failure [packages/core/src/migrations/blob-migration.ts:540]
- [x] [Review][Patch] P7 Interrupted stages (Ctrl-C, crash, out of memory): an in-progress marker, plus `pnpm migrate:blobs undo-interrupted`, which restores the tree to HEAD (only when the marker exists); runbook step [scripts/migrate/blobs.ts]
- [x] [Review][Patch] P8 B and C check whether the commit landed before undoing; the restore is git-based (covers a transaction that throws after writing) [packages/core/src/migrations/blob-migration.ts:582]
- [x] [Review][Patch] P9 Re-running a completed B or C runs only the exit checks (`already_done`); an error after the commit says the commit was made and how to re-check [packages/core/src/migrations/blob-migration.ts:559]
- [x] [Review][Patch] P10 verify-rewrite:
  - commit ids inside messages are normalised (revert commits);
  - tags' history is compared;
  - sampled commits across history are compared through filter-repo's commit-map (old tree minus the removed folders = new tree);
  - the whole git folder is measured; alternates are refused;
  - the old repo is counted in place (no 2.9 GB clone);
  - a detached HEAD needs `--branch`.
  [scripts/migrate/verify-rewrite.ts]
- [x] [Review][Patch] P11 Runbook:
  - fetch before mirroring;
  - push tags;
  - `index:rebuild` after a revert;
  - what to do when each check fails;
  - the rewrite's preparation includes a `backup:import` rehearsal;
  - the filter-repo path list is tested against `BINARY_KINDS`.
  [docs/operating/migration-26-7.md]
- [x] [Review][Patch] P12 v2 `storage: git` records of binary kinds (uploaded without a store) are uploaded in A and converted in B [packages/core/src/migrations/blob-migration.ts:241]
- [x] [Review][Patch] P13 v2 blob records whose blob is not in the store yet (queued in the app's outbox) get a clear refusal: start the app and let uploads finish [packages/core/src/migrations/blob-migration.ts:207]
- [x] [Review][Patch] P14 Path comparisons between records and git are Unicode-normalised (and case-insensitive on macOS) [packages/core/src/migrations/blob-migration.ts:524]
- [x] [Review][Patch] P15 Stage A probes the store with put/has/delete (not in a dry run) [packages/core/src/migrations/blob-migration.ts:237]
- [x] [Review][Patch] P16 A non-array `attachments` value refuses instead of being overwritten; null or empty legacy values are dropped and counted [packages/core/src/migrations/blob-migration.ts:459]
- [x] [Review][Patch] P17 Open staging proposals that carry legacy payloads (an `image_local_path`, a filename portrait, a binary path) stop B [packages/core/src/migrations/blob-migration.ts:452]
- [x] [Review][Patch] P18 C: unbucketable ids refuse (no crash); a tracked flat marker is handled; rename destinations are compared with the plan [packages/core/src/canonical-store/reshard.ts:27]
- [x] [Review][Patch] P19 A detached HEAD is refused at every stage; the export's HEAD is re-checked inside the write lock [packages/core/src/migrations/blob-migration.ts:129]
- [x] [Review][Patch] P20 A report-writing failure after a successful stage only warns; the counts are still printed [scripts/migrate/blobs.ts:110]
- [x] [Review][Patch] P21 Moving an unreferenced file refuses an existing destination [packages/core/src/migrations/blob-migration.ts:555]
- [x] [Review][Patch] P22 A source image already linked under another role is counted in the report (its role is kept) [packages/core/src/migrations/blob-migration.ts:468]
- [x] [Review][Patch] P23 Messages: an export dated in the future; `holdServerLock`'s text; dry-run wording ("changes nothing tracked") [packages/core/src/migrations/blob-migration.ts:170]
- [x] [Review][Patch] P24 Declared deviations recorded: the bare store instead of `openStoreForRepo`; the unreferenced file (per the decision) [_bmad-output/implementation-artifacts/26-7-one-time-migration-and-history-rewrite.md]
- [x] [Review][Patch] P25 Missing tests: a duplicate file stops C; a failing restore rehearsal; D requires `--export` in the CLI; other record fields unchanged by B; refused-report contents; plus a test for each patch [packages/core/src/migrations/blob-migration.test.ts]
- [x] [Review][Patch] P26 Re-rehearse on a scratch clone after the fixes, including a `backup:import` rollback and a portrait thumbnail in the server smoke [_bmad-output/implementation-artifacts/migration/]
- [x] [Review][Defer] Stage A against MinIO or S3 in tests [packages/core/src/migrations/blob-migration.test.ts] — deferred: the S3 driver passes the 26.2 conformance suite through the same BlobStore interface; the real run uses R2 and checks every blob by sha256 (P1)

## Dev Notes

### Guardrails

- **Never touch the owner's real data repo except in T9 and T11, and then only on the owner's go per stage.** Rehearse everything on scratch clones (`git clone --local` into the session scratchpad, as in the 26.6 and 26.9 dry runs) with a scratch store.
- **Never push. Never delete or rewrite the owner's working repo or GitHub repo.** The rewrite happens in a mirror; the old copy stays.
- **Secrets:** the S3 keys come from the environment (the owner's `.env` in the main checkout: `set -a; . .env; set +a` in the command's shell). Never print, log or write them, and never put them in a report. Signed URLs are never logged (26.5 rule).
- **Privacy:** reports and logs hold counts, timings and hashes only. No names, ids, titles or file names of people.
- **One commit per stage** (B, C, D), through core. A failed stage leaves the repo exactly as before (restore the working tree for its paths; never `git reset --hard` the whole repo, since the server's other files may be uncommitted. The clean-tree entry check makes this moot, but keep the restore narrow anyway).
- **Write path:** schema validation for every changed entity file; `exactOptionalPropertyTypes`; no `console.log` (scripts use the CLI `say` helpers); synthetic test data; real git in tests.
- **Production code must not import `reshard-for-tests.ts`** (26.6 path guard). Add the new `reshard.ts` to the path-guard allow-list with a reason.
- **Stage B must leave the app able to read every attachment:** text through `storage: git`, everything else through the store. Run the 26.5 serving checks in the rehearsal.

### Current state (from the survey)

- `attachments/{img,doc,text}` only (no audio, video, gedcom or bin today); the filter-repo paths in spec §9 still list them all.
- **Legacy references:** 1,004 sources (`image_local_path`) and 194 people (filename `portrait_attachment_id`); all resolve to records by `local_path`. 26.4b's portrait rule: a safe legacy filename first, then the first role-`portrait` entry. B moves everyone to the entry form.
- **Dual reads in the app today:** v1 records and v2 records are both read (26.4). Legacy `image_local_path` and filename portraits are served by path (`routes/attachment.ts`), which needs the file in git. B must convert them before `git rm`.
- **The live branch is `Dec22-2026`;** GitHub lacks its last 4,662 commits. The new repo gets this branch as `main` (Q2).

### Previous story intelligence

- **26.9:** a history read is one `git log` plus one `cat-file --batch`; the archive takes about 21 s on the real repo; a full rebuild takes 12.8 s after it. A shallow clone is refused, so the rewrite's verification clone must be full.
- **26.8:** export and import of the real repo were rehearsed (report under `implementation-artifacts/backup/`); import proves counts against the manifest.
- **26.6:** marker plus resolver; dual-layout reads; `gitRevert` refuses across the reshard. The reshard dry run on the real data took 1.3 s to move and 0.7 s to commit; counts were identical.
- **26.4/26.5:** the blob GC needs the clone level with its upstream. The data repo's branch has **no upstream**, and its remotes exist, so `blobs:gc --delete` refuses until the new repo is pushed and tracked. Note this in the runbook.

### References

- `docs/design/blob-storage-spec.md` §4 (record v2), §6 (layout), §7 (staging archive), §8 (stages), §9 (rewrite).
- `_bmad-output/planning-artifacts/architecture.md` ADR-P1, ADR-P2, and "Decisions for the owner (Story 26.1)" (answers 1–5).
- `_bmad-output/planning-artifacts/epics.md` Story 26.7.
- `docs/operating/blob-store.md` (configuration, CORS, smoke, audit, gc).

### Owner answers (2026-12-24): all five defaults accepted — switch the app to v1.5 before B; `Dec22-2026` becomes `main` in the new repo; Homebrew `git filter-repo`; new repo keeps the rewritten history; one story, rewrite after the trial.

### Questions for the owner (defaults in bold; the story is written to the defaults)

1. **App version during the migration:** stages B–D change the data so that only the v1.5 app can read it. **(A) Stage A runs any time; before B, you switch your running app to the v1.5 build (merge `dev` into `main` yourself, or run the app from the dev worktree)**, or (B) another plan.
2. **New repo's main branch:** **(A) your current branch `Dec22-2026` becomes `main` in the new repo; the old local `main` and the GitHub repo stay as they are**, or (B) other.
3. **`git filter-repo`:** **(A) install it with Homebrew (`brew install git-filter-repo`) before the rewrite**, or (B) you install it another way.
4. **"An entirely new git repo":** **(A) a new GitHub repo holding the rewritten history: every commit and message kept, binaries removed** (history holds your review history and audit trail), or (B) a fresh repo with no history. B would lose the decided-proposal history that 26.9 recovers from git.
5. **Story shape:** **(A) one story; the rewrite (T11) runs after the one-week trial, and the story stays in progress until then**, or (B) split the rewrite into its own story.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Rehearsal bug 1: `holdServerLock` assumed `.ancestry-manager-state/` exists (a fresh clone has none). It now creates it with its self-ignoring `.gitignore`.
- Rehearsal bug 2 (an older bug, surfaced by stage B's 2,438 deletions):
  - `committablePaths` passed more than 100 missing paths to `git ls-files --pathspec-from-file`, which `ls-files` doesn't support. git exited, and the stdin write crashed Node with an unhandled EPIPE, mid-transaction, before the commit; the scratch tree was restored by hand.
  - Fixed with argv slices, plus `git()` ignoring stdin pipe errors so the git error surfaces.
- Rehearsal finding 3: filter-repo prunes commits that become empty by default; `--prune-empty never --prune-degenerate never` keeps the commit count and messages.
- The stage modules use the store **itself** (`createBlobStore`), not the app's cache/outbox wrapper, whose `put` only queues locally.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- **Owner answers (all defaults):** switch the app to v1.5 before B; `Dec22-2026` becomes `main`; Homebrew `git filter-repo` (installed: 2.47.0); the new repo keeps the rewritten history; one story, rewrite after the trial.
- **Core** `migrations/blob-migration.ts`:
  - `blobStageA`–`blobStageD`, each under the repo write lock, with a dry run and the entry and exit checks of spec §8;
  - `checkFreshExport` (age ≤ 24 h, manifest head = HEAD, an import rehearsal in a scratch folder);
  - `verifyBlobsStored`, `verifyStageB`, `legacyLeftovers`, `nonRenameEntries`, `stageDExit`;
  - every stage ensures the state folder ignores itself, refuses a dirty tree, and rebuilds the on-disk index after its commit.
- **Stage B legacy references, as built:**
  - Source `image_local_path` removed; its record added as `primary_scan` when not linked;
  - a filename portrait becomes the person's `portrait` entry (promoted, or added), with other portrait entries demoted to `other` (26.4b rule);
  - any `attachments/<binary kind>/` path left in an entity file, body included, stops the stage.
  - **Deviation:** the unreferenced (orphan) file moves to `attachments/unreferenced/` and stays in git (lossless; outside the folders the rewrite removes), instead of going to the GC report or a pre-rewrite upload.
- **Stage C:** `canonical-store/reshard.ts` (`planReshard` / `applyReshard`, the production move; the test helper delegates to it; path-guard allow-listed); one commit with the marker; the rename-only check uses `-M100%`.
- **Stage D:** wraps `archiveDecidedStagingFiles`; the exit compares staged-writes rows before and after.
- **Commands:**
  - `pnpm migrate:blobs <A|B|C|D> --repo [--dry-run] [--export]`: server lock held, B/D need a fresh export (except dry runs), counts report to `implementation-artifacts/migration/` (or `ANCESTRY_MIGRATION_REPORTS`), ids and paths only in the data repo's state folder;
  - `pnpm migrate:verify-rewrite --old --new [--max-mb]`;
  - `pnpm index:rebuild --repo` (**addition:** the server doesn't build an index for a fresh clone, so the switch-over needs it).
  - `blobs:smoke` now prints `[blobs]`.
- **Runbook:** `docs/operating/migration-26-7.md` (every stage, the app switch, the trial, the rewrite with verification, the new repo, the switch-over, rollback).
- **Rehearsal (T7)** on a scratch clone with a scratch store (deleted afterwards); report `implementation-artifacts/migration/2026-12-24-rehearsal.md`, stage JSONs in `migration/rehearsal-2026-12-24/`:
  - A: 1,975 blobs (3.0 GB) in 28 s;
  - B: 2,438 records to blob and 5 to git, 1,004 source paths, 194 portraits; exit ok;
  - C: 14,139 renames, counts equal;
  - D: 36,492 archived, rows identical;
  - server smoke: 10 of 10 checks OK;
  - rewrite: 2.8 GB → **46 MB**, `migrate:verify-rewrite` all checks passed (13,115 commits and messages kept);
  - new working copy: `index:rebuild` 14,139 entities and 36,493 staged writes, server smoke OK;
  - rollback by reverting D, C, B: back to the pre-migration tree, index clean.
- **Checks:**
  - full suite 384 files passed / 2 skipped; 3,283 tests passed / 33 skipped;
  - typecheck and lint clean;
  - mutations M1–M15 on the stage guards, the export checks, the server lock, `committablePaths` and the rewrite verification: 15 of 15 caught (M5, M7 and M11 after adding exit-check tests: a forgetful store, `nonRenameEntries`, `stageDExit`).
- **Next:** T8 code review on the build, then T9 (real run, stage by stage, on the owner's go).

- **Code review (T8, 2026-12-24):** 3 reviewers; 1 decision (owner chose 1: the unreferenced file stays in git under `attachments/unreferenced/`, an approved deviation from AC4/AC10); 26 patches applied; 1 deferred (stage A against MinIO/S3 in tests); 5 dismissed.
  - **Data safety:**
    - stage A re-reads every stored file by sha256;
    - `verify-rewrite` proves every binary ever in git survives (in the repo or the store) and compares sampled commits across history through filter-repo's commit-map;
    - commit ids in messages (reverts) are compared as ids; tags' history is checked; the whole git folder is measured; alternates are refused; the old repo is counted in place.
  - **Failure handling:**
    - each stage re-verifies the previous stage, and runs every check it can before its commit (index pre-flight, schema validation of every rewritten file, D's staging pre-flight);
    - an in-progress marker plus `pnpm migrate:blobs undo-interrupted`;
    - a git-based restore before the commit; never an undo after a landed commit;
    - re-running a finished stage re-checks it (`already_done`); errors after a commit say so;
    - binaries leave git through `git rm` (no 3 GB rollback snapshot in memory).
  - **Edge cases:**
    - v2 `storage: git` records of binary kinds are converted;
    - queued uploads (v2 blob records not in the store yet) are refused with instructions;
    - a put/has/delete probe;
    - NFC-normalised path comparisons (case-folded on macOS);
    - a non-list `attachments` value refuses; empty legacy values are dropped and counted;
    - open proposals with legacy payloads refuse;
    - unbucketable ids refuse;
    - a tracked flat marker is handled; rename destinations are compared with the plan;
    - a detached HEAD refuses; the export's HEAD is re-checked inside the lock;
    - an unreferenced destination that already exists refuses;
    - other-role source links are counted.
  - **Privacy:** refusals write only the stage and reason to the counts report; ids go to the local details file. A report that can't be written after a finished stage is only a warning.
  - **Runbook:**
    - fetch before mirroring; push tags;
    - `index:rebuild` after reverts; `undo-interrupted`;
    - what to do for each refusal;
    - the filter-repo path list is tested against `REWRITE_PATHS`.
  - **Declared deviations:**
    - the stages use the store itself (`createBlobStore`), not `openStoreForRepo`'s cache/outbox wrapper, whose `put` only queues locally;
    - the unreferenced file is kept in git (owner decision);
    - `index:rebuild` added.
  - **Found while fixing:** `git rm` and `git mv` take paths out of git's index, so `committablePaths` dropped them from the commit list. Stage B now commits them directly (caught by the stage tests).
  - **Checks:**
    - full suite 384 files passed / 2 skipped; 3,303 tests passed / 33 skipped (plus 3 tests added after, 64 of 64 in the migration files);
    - typecheck and lint clean;
    - mutations R1–R22 on the new guards: 21 of 21 caught (R1, R10b and R22 after adding tests: a store returning wrong bytes, a rewrite removing a non-binary file from history, a non-proposal file in staging/).
  - **Re-rehearsal (P26),** report appended to `migration/2026-12-24-rehearsal.md`:
    - all stages pass;
    - a kill mid-C restored by `undo-interrupted`; a kill after B's commit re-checked by a re-run;
    - server smoke 11 of 11, including the portrait;
    - rewrite 46 MB with all 9 verification checks; 0 historical binaries lost;
    - rollback by `backup:import` and by revert both verified.

- **T9 real run — stage A (2026-12-24, on the owner's go; server stopped):**
  - dry run: 1,975 distinct blobs (3.0 GB), 0 mismatches, 1 unreferenced file;
  - run: 1,975 uploaded to R2 `jto-ancestry-main`, every one re-read and matched by sha256 (0 missing, 0 corrupt); 295 s;
  - the repo is unchanged (tree clean);
  - reports in `migration/` (counts only).
  - The owner switched the app to the v1.5 build (run from the dev worktree); spot check OK.
- **T9 real run — stage B (2026-12-25, on the owner's go; server stopped):**
  - fresh export `~/backups/pre-stage-B` (18 s); B's restore rehearsal of it passed;
  - dry run (28 s), then run (87 s): 2,438 records to blob, 5 to git; 1,004 source image paths removed (0 entries added); 194 portraits converted (179 promoted, 9 added, 2 other entries demoted); 2,438 binaries removed from git; 1 unreferenced file kept;
  - exit ok: 0 index errors, 425 attachments read back with 0 failures, 0 audit problems, 0 leftovers; one commit on the data repo; tree clean.
  - The owner checked the app after B: source images, PDFs and portraits load from R2.
- **T9 real run — stage C (2026-12-25, on the owner's go; server stopped):**
  - dry run (27 s): 14,139 moves (every entity file), 0 problems;
  - run (62 s): exit ok — renames only, destinations as planned, counts equal; one commit on the data repo; tree clean.
  - The owner checked the app after C: everything fine.
- **T9 real run — stage D (2026-12-25, on the owner's go; server stopped):**
  - fresh export `~/backups/pre-stage-D` (16 s); D's restore rehearsal of it passed;
  - dry run (12 s), then run (49 s): 36,492 decided proposals archived, 1 open kept, 0 unreadable; exit ok — rows identical, staging count 1 = open rows 1; one commit on the data repo; tree clean.
  - **Found:** the export holds 0 blobs since B (`backup:export` never wires the blob store). No risk for D (it touches no attachment; every binary is in R2, re-read, and still in git history). Must be fixed before T11: T10a.
  - T9 done. Next: the one-week trial (T10), T10a, then the rewrite (T11).
- **T10a done (2026-12-25, owner's request: two modes):**
  - `backup:export` is data-only by default; `--with-blobs` downloads every file in the configured store (opened directly, no cache), checks each by sha256, and refuses (`blobs_incomplete`) if a file a `storage: blob` record at the bundle's HEAD needs is missing or has another size.
  - Manifest: `blobs_mode` (`full` | `data-only`) and `blobs_referenced` (optional; older exports still parse). New `blobRefsAtRev` reads the records from git at the bundle HEAD.
  - `backup:import` writes the files into the store configured where it runs (records hold only sha256 + size, so any store works); `--skip-blobs` restores git only (files still checked); a data-only import reports `blobs.not_in_export`. Stage B/D's export rehearsal uses `skipBlobs`.
  - Tests: 7 core + 2 CLI (full export restored into a different, empty local store); 8 of 8 mutations caught; full suite green.
  - README rewritten for the modes; migration section dropped from the README (owner: single user, no other repos to migrate). Backup guide and runbook updated (pre-rewrite export uses `--with-blobs`).

### File List

- `packages/core/src/migrations/blob-migration.ts` (new), `blob-migration.test.ts` (new), `migrations/index.ts`
- `packages/core/src/canonical-store/reshard.ts` (new), `reshard-for-tests.ts`, `path-guard.test.ts`
- `packages/core/src/git/commit.ts`, `packages/core/src/git/exec.ts`
- `packages/core/src/index.ts`
- `packages/server/src/attachments/local-path-guard.test.ts`
- `scripts/migrate/blobs.ts` (new), `scripts/migrate/verify-rewrite.ts` (new), `scripts/migrate/migrate.test.ts` (new)
- `scripts/index/rebuild.ts` (new)
- `scripts/blobs/store-cli.ts`, `scripts/blobs/smoke.ts`
- `scripts/package.json`, `package.json`
- `docs/operating/migration-26-7.md` (new), `docs/operating/blob-store.md`, `docs/design/blob-storage-spec.md`, `_bmad-output/planning-artifacts/architecture.md`
- `_bmad-output/implementation-artifacts/migration/2026-12-24-rehearsal.md` (new), `migration/rehearsal-2026-12-24/*.json` (new)

## Change Log

- 2026-12-24: Story created (bmad-create-story).
- 2026-12-24: Built and rehearsed (T1–T7); owner chose the five defaults. Next: code review (T8), then the real run on the owner's go.
- 2026-12-24: Code review (T8): owner decision 1 (keep the unreferenced file in git); 26 patches applied and re-rehearsed. Next: T9, the real run, stage by stage on the owner's go.
- 2026-12-31: Trial over. Story closed for stages A–D and T10a; the history rewrite (T11) split into Story 26.10 (owner decision).
