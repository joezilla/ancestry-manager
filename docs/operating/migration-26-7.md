# Runbook: moving the archive to the blob store, then rewriting history (Story 26.7)

This is a one-time job. It moves the attachment binaries out of git into the R2 blob store, moves entity files into hash buckets, archives decided proposals, and finally rewrites git history without the binaries into a **new** repo. Each step can be checked; the old repo stays untouched until you delete it.

Design: [blob-storage-spec.md](../design/blob-storage-spec.md) §8 (stages) and §9 (rewrite).

## Before you start

- **The blob store is configured and works.** Your S3/R2 settings live in the main checkout's `.env` (gitignored). Load them into the shell you run the commands from:
  ```sh
  set -a; . ~/src/ancestry_manager/.env; set +a
  pnpm --filter @ancestry-manager/scripts blobs:smoke   # "ok": true, and cors_for_pdf_viewer allow_origin "ok"
  ```
- **Commands run from the v1.5 app checkout** (`~/src/ancestry_manager-dev`, branch `dev`, or `main` once `dev` is merged), with Node 24 (`nvm use`).
- `DATA=~/src/jto-ancestry-tree-data` in the examples.
- **Stop the app server** before every stage. Each stage refuses while it runs, and holds its lock so it can't start meanwhile.
- **Every stage has a dry run** (`--dry-run`) that changes nothing tracked and prints what it would do. Run it first. (It may write the state folder's own ignored files: the lock, a local details file.)
- **Reports:** each run prints its counts and writes them to `_bmad-output/implementation-artifacts/migration/` in the app checkout. Ids and paths (mismatches, leftovers) go only to `$DATA/.ancestry-manager-state/migration/` (local, never committed).
- **Each stage checks everything it can before its commit**, and re-checks the previous stage's results first.
- **If a stage refuses**, nothing was changed, unless the message says the commit was made. In that case its exit checks failed: read the report and tell Claude. To go back: `git -C $DATA revert HEAD` (B, C and D are one commit each), then `pnpm index:rebuild --repo $DATA`.
- **If a stage was interrupted** (Ctrl-C, a crash, the laptop sleeping) while it changed files, the next run refuses with "interrupted". Run `pnpm migrate:blobs undo-interrupted --repo $DATA`:
  - if the stage's commit had not landed, the repo goes back exactly as it was before the stage;
  - if it had landed, nothing is touched. Then re-run the stage: a finished stage only re-runs its checks.

## Stage A: upload (the repo is not changed)

```sh
pnpm migrate:blobs A --repo $DATA --dry-run
pnpm migrate:blobs A --repo $DATA
```

- Checks every non-text binary against its record (sha256 and size); any mismatch stops the stage before uploading anything.
- Uploads each distinct file once (about 1,975 files, 3.6 GB). It can be re-run: what is stored is skipped.
- After uploading, every stored file is **read back from R2 and checked against its sha256** (about 3 GB of downloads, which R2 doesn't charge for).
- **Check:** `"exit": { "ok": true, "missing": 0, "corrupt": 0 }`.
- Your current app keeps working: nothing in the repo changed.
- **If it refuses:**
  - *"don't match their file"*: a record's sha256 or size disagrees with its file; the ids are in `$DATA/.ancestry-manager-state/migration/`. Tell Claude: nothing was uploaded.
  - *"uploads still queued"*: blob records made by the v1.5 app whose upload hasn't reached R2 yet. Start the app, wait for its upload badge to clear, stop it, and re-run.
  - *"not reachable or not writable"*: check the `.env` settings and `blobs:smoke`.
  - *"have no blob … don't match their sha256"* after uploading: re-run stage A (it skips what is stored correctly).

## Switch the app to v1.5 (before stage B)

From stage B on, the data repo can only be read by the v1.5 app. Before B:

1. Stop the app.
2. Either merge `dev` into `main` in `~/src/ancestry_manager` and rebuild (`pnpm build`), or run the app from `~/src/ancestry_manager-dev`.
3. Start it with the blob-store settings loaded (`set -a; . .env; set +a`), open a few pages, then stop it again for stage B.

## Stage B: records to the blob store, binaries out of git (one commit)

```sh
pnpm backup:export --repo $DATA --out ~/backups/pre-stage-B      # a fresh export: B needs one < 24 h old
pnpm migrate:blobs B --repo $DATA --dry-run
pnpm migrate:blobs B --repo $DATA --export ~/backups/pre-stage-B
```

- Re-checks that every blob is in the store, and rehearses restoring the export, before changing anything.
- **Records:** every attachment record becomes version 2: `storage: blob` (no `local_path`), or `storage: git` for text files (which stay in git).
- **Old references:**
  - source `image_local_path` is removed (the image record is linked in the source's attachments; added if missing);
  - a filename portrait becomes the person's `portrait` attachment entry (any other portrait entry becomes `other`).
  - Anything it can't convert stops the stage.
- **Files:** the uploaded binaries are removed from git. The one file that no record uses moves to `attachments/unreferenced/` and stays in git.
- **Checks** (the report's `exit`):
  - index rebuild: 0 errors;
  - every document and text file, and 200 images, read back with the right sha256;
  - blob audit clean;
  - no leftovers.
- **Then:** start the app, open a source with an image, a PDF, a person with a portrait. Stop it again.
- **If it refuses before its commit:**
  - *"fail to index already"*: some entity files are broken before B touches anything. Fix them first.
  - *"can't be converted"*: an old reference matches no record, or a record has an odd `attachments` value (listed locally).
  - *"open proposal(s) carry legacy file references"*: approve or reject them first.
  - *"export … h old"*, *"HEAD moved"* or *"restore rehearsal failed"*: make a fresh export and re-run.

## Stage C: move entity files into buckets (one commit, renames only)

```sh
pnpm migrate:blobs C --repo $DATA --dry-run
pnpm migrate:blobs C --repo $DATA
```

- First re-runs stage B's checks (index, reading attachments back, audit, leftovers).
- **Check:** `renames_only: true`, `destinations_as_planned: true`, `counts_equal: true`, and an `index_entities` count equal to before.
- **If it refuses:** *"misplaced, duplicate or unbucketable"*: entity files in the wrong folder, the same id twice, or a name that can't be bucketed (listed locally). Fix them first.

## Stage D: archive decided proposals (one commit)

```sh
pnpm backup:export --repo $DATA --out ~/backups/pre-stage-D
pnpm migrate:blobs D --repo $DATA --dry-run
pnpm migrate:blobs D --repo $DATA --export ~/backups/pre-stage-D
```

- **Check:** `rows_identical: true`, and `staging_count` equal to `open_rows` (about 1).
- **If it refuses:** *"staging/ holds … file(s)"*: a file in `staging/` that isn't a readable proposal (listed locally). Move it out first.

## The one-week trial

- Use the app normally on the new layout for a week. Write down the start and end dates here:
  - start: 2026-12-25 (after stage D)
  - end: ____
- Problems found are fixed before the rewrite.
- **Note:** don't run `blobs:gc --delete` (or the maintenance screen's delete) during the trial. It refuses without an upstream; since the live branch was renamed `main` and pushed to the old GitHub repo (2026-12-25), it has one, but nothing needs deleting before the rewrite.

## The history rewrite (after the trial)

Nothing below touches `$DATA`. The rewrite happens in a mirror copy, and the result goes into a new folder and a new GitHub repo.

1. **Install the tool** (once): `brew install git-filter-repo`.
2. **Freeze and back up:** stop the app; `pnpm backup:export --repo $DATA --out ~/backups/pre-rewrite --with-blobs` (a full export: git and every R2 file), then rehearse it: `pnpm backup:import --from ~/backups/pre-rewrite --to /tmp/rehearsal --skip-blobs` must pass (the files are checked; R2 already has them). Delete `/tmp/rehearsal` afterwards.
3. **Mirror** (first make sure nothing exists only on GitHub):
   ```sh
   git -C $DATA fetch origin          # this only checks nothing is missing locally
   git -C $DATA branch -a --no-merged main   # should list nothing you need
   W=~/migration-26-7; mkdir -p $W
   git clone --mirror $DATA $W/mirror.git
   ```
4. **Rewrite:**
   ```sh
   cd $W/mirror.git
   git filter-repo --force --prune-empty never --prune-degenerate never \
     --path attachments/img --path attachments/doc --path attachments/audio \
     --path attachments/video --path attachments/gedcom --path attachments/bin --invert-paths
   git gc --aggressive --prune=now
   ```
   - `--force` is needed because filter-repo expects a fresh clone; the mirror is one.
   - `--prune-empty never --prune-degenerate never` keep every commit, even one that only added a binary, so the history keeps its commit count and messages.
   - `attachments/text/` and `attachments/unreferenced/` stay.
5. **Verify**, with the blob-store settings loaded: `pnpm migrate:verify-rewrite --old $DATA --new $W/mirror.git`. Every check must pass; Claude records the result in the report. It checks:
   - every branch and tag is kept;
   - the live branch's latest tree is identical (older refs, from before stage B, lose their binaries by design and are only reported);
   - the same number of commits for every branch and tag, and every message the same in the same order (commit ids quoted in messages, such as reverts, are compared as ids);
   - across history, each rewritten commit equals the original minus the binary folders (all ref tips plus 200 commits);
   - every binary that was ever in git is in the new repo or in R2;
   - `git fsck --full` is clean, and the repo borrows no objects;
   - the repo is under 150 MB;
   - a fresh clone rebuilds the index with the same entity and staged-write counts.
   If a check fails, stop: the old repo is untouched. Tell Claude.
6. **New working copy** (the live branch is `main`; it was `Dec22-2026` until 2026-12-25):
   ```sh
   git clone --branch main $W/mirror.git ~/src/jto-ancestry-data
   cd ~/src/jto-ancestry-data
   git remote remove origin
   ```
7. **New GitHub repo:** create a new **private** repo on GitHub (for example `jto-ancestry-data`), then:
   ```sh
   git remote add origin git@github.com:<you>/jto-ancestry-data.git
   git push -u origin main
   git push origin --tags
   ```
8. **Switch the app:** point `ANCESTRY_DATA_REPO_ROOT` (or the toml) at the new folder; build its index with `pnpm index:rebuild --repo ~/src/jto-ancestry-data` (the server doesn't build one on its own), then start the app; open the same pages as after stage B.
9. **The old copies:** keep `$DATA` and the old GitHub repo until you're happy. Then archive the old GitHub repo (Settings → Archive this repository). Old copies must never push to the new repo: their history is different.

## Rollback

- **Before the rewrite:** each stage is one commit. Undo them newest first: `git -C $DATA revert <D commit>`, then C, then B, followed by `pnpm index:rebuild --repo $DATA`. Undoing B brings back the v1 records and the binaries, which are still in history. Stage A changed nothing in the repo; its uploads are harmless (`blobs:gc` can remove them).
- **After the rewrite:** `$DATA` and the old GitHub repo are untouched; point the app back at `$DATA`.
- **From an export:** `pnpm backup:import --from ~/backups/pre-rewrite --to <new folder>` restores the exact pre-rewrite state (git, and the files into the configured blob store), verified.

## The home server (Epic 28)

If a server-mode container (Unraid) holds a clone of the data repo, it must be moved to the new repository **by hand**. The rewrite pushes to a new repository and leaves the old one alone, so the server would otherwise keep syncing with the old one. (Its sync only stops on its own when the repository it syncs with is rewritten in place.) The steps are in [`unraid.md` §8](unraid.md#8-history-rewrite-267-t11-checklist-for-the-server):
1. Let it push, then stop it.
2. Rewrite on the Mac.
3. Re-clone the new repository into `data/`.
4. Move the deploy key: delete it from the old repository first, since GitHub refuses a key used elsewhere.
5. Start.
