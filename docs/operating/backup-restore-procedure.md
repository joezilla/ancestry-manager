# Backup and restore procedure

Story 26.8 adds a full export and a verified import. Epic 10 builds on them: 10.2 encrypts an export and 10.3 restores an encrypted one. This page covers the unencrypted commands. Encryption (10.2) is not built yet: an export is your whole archive in plain files, so keep it on storage only you can read. Run them from the app's root folder.

## Export

```sh
# full backup: git and every file in the blob store
pnpm backup:export --repo ~/src/<data repo> --out /Volumes/Backup/ancestry-export-2026-12-25 --with-blobs
# data only: git, without the blob-store files
pnpm backup:export --repo ~/src/<data repo> --out /Volumes/Backup/ancestry-data-2026-12-25
```

- **Two modes (Story 26.7 T10a):**
  - **Full** (`--with-blobs`): downloads every file from the configured blob store (the same settings the app uses; load `.env` first) and checks each one against its sha256 as it arrives. Before copying, it checks that every file an attachment record needs is in the store with the right size; if one isn't, the export refuses instead of being quietly incomplete. Plan disk space and time for the whole store.
  - **Data only** (default): the git repo only. It prints how many files the records need that it left out.

- **Safe while the server is running.** The export reads only committed git state and never changes the repo.
- **Uncommitted changes stop it**, for example while an AI batch is still writing. Wait for the batch to finish, or pass `--allow-dirty`; uncommitted changes are never exported, and the manifest records how many there were.
- **`--repo` must be the repository's top-level folder.** A subfolder or a bare repository is refused.
- **`--out` must be new or empty, a real folder (not a symlink), and outside the data repo.**
- **How it writes:**
  - Everything goes into `<out>.partial`, created exclusively, so two exports to the same place can't mix.
  - Every file is flushed to disk; then the manifest is written last and the folder is renamed to `<out>`.
- **If it fails:**
  - An error removes `<out>.partial`.
  - A killed process (Ctrl-C, crash, power loss) leaves it behind. The next export to the same place refuses and asks you to remove it.

### What an export contains

| Item | Contents |
|---|---|
| `repo.bundle` | all local branches, all tags and HEAD, with their full history. This includes today's binaries under `attachments/`. |
| `blobs/<aa>/<bb>/<sha256>` | the blob-store files, in a full export; empty in a data-only one |
| `manifest.json` | format version, git object format, the refs, a sha256 for the bundle and each blob, the mode (`blobs_mode`: `full` or `data-only`), how many files the records need (`blobs_referenced`), and file counts per entity type. It is written last, so its presence marks a finished export. |

**Looking inside an export:** your Markdown files and their full history are packed in `repo.bundle` (git's single-file format), not stored as loose files. To browse them without restoring, unpack a copy: `git clone <export>/repo.bundle ~/tmp/peek`. The attachment files are in `blobs/`, named by their sha256 (the `sha256` field of each attachment record).

An export does not check itself; the **import** verifies everything before restoring.

### What is deliberately left out

- **`.ancestry-manager-state/`:**
  - the SQLite index and thumbnails, which are rebuilt automatically;
  - `mcp-http.json`, which holds the MCP access token, a secret. After a restore, generate a new token on the Settings screen.
- **Remote URLs** (they can contain credentials). The manifest records only remote names.
- **Refs other than local branches and tags:** remote-tracking refs, stashes, `refs/notes/*`, `refs/replace/*` and any custom refs. None of them holds app data: since Story 29.4 (ADR-P6) the app keeps everything under branches and tags (branches, `snap/…` snapshots, and discarded and merged tips as `discarded/…` and `merged/…` tags), so an export carries every branch and snapshot. (Before 29.4, a discarded tip under `refs/discarded/*` was left out; the app moves those to tags at start.) Since Story 29.10 the same branches and tags are also pushed to GitHub by every sync.
- **Files that are not committed:** untracked or git-ignored files in the working tree.

## Import (restore)

```sh
pnpm backup:import --from /Volumes/Backup/ancestry-export-2026-12-25 --to ~/src/restored-data [--skip-blobs]
```

- **Files go into the blob store configured where you import** (environment or `[blob_store]`). Attachment records name their file only by sha256 and size, never by bucket, key or URL, so a full export restores into any store: a new R2 bucket, another S3 bucket, or a local folder. Files the store already has are skipped.
- **No blob store configured:** an export with files is refused, unless you pass `--skip-blobs` to restore git only (the files are still checked).
- **A data-only export** restores git only; the report's `blobs.not_in_export` says how many files the records need that weren't in it. They must already be in the configured store.
- The import builds the index in the restored folder: point `ANCESTRY_DATA_REPO_ROOT` at it and start the app.

1. **Before anything is written,** the import checks:
   - the sha256 of the bundle and of every blob;
   - that the manifest's refs and HEAD match what the bundle holds;
   - `git bundle verify`, which checks only the bundle header and prerequisites.

   A damaged, incomplete or inconsistent export is refused, and no target folder is created.
2. **The repository is restored** with exactly the exported branches, tags and HEAD, a detached HEAD included.
   - Unpacking the bundle verifies every object in it. A damaged pack is reported as `bundle_invalid`, and the half-made target is removed.
   - Line-ending conversion and your git hooks are turned off for the restore.
3. **The restore is then proven:**
   - every ref and HEAD equal the export;
   - a full index build succeeds, with no entity or staging file failing to load;
   - `git fsck --connectivity-only` passes;
   - the counts per entity type, staging and tracked files match the manifest. These are consistency checks: the content itself is proven by the pack verification in step 2 and by the index build.
4. **Only then are blobs written to the blob store,** each checked against its sha256 while it streams. A failed restore never changes the blob store.

If any check in step 3 or 4 fails, the restored folder is **kept** for inspection. It contains a `.ancestry-import-in-progress` marker, and the JSON report has `"ok": false`, `"target_kept": true` and a `problems` list. A killed import leaves the same marker; remove the folder before retrying.

**Where you can restore to:**
- a new or empty folder;
- **not** into, inside or above the data repo configured for the app (`ANCESTRY_DATA_REPO_ROOT` or `.ancestry-manager.toml`);
- **not** inside any git repository, unless you pass `--allow-inside-repo` (for example when your home folder is kept in git).

**The JSON report on stdout** lists refs matched, counts expected vs found, index entities, blobs written, the fsck result, timings, and the remotes to re-add.

### After a restore

```sh
cd ~/src/restored-data
git remote add origin <url>   # see "remotes_to_readd" in the report
```

To run the app on the restored copy, point `ANCESTRY_DATA_REPO_ROOT` (or `data_repo_root` in `.ancestry-manager.toml`) at the restored folder.

## Restore tests

A restore that has never been tested is not a backup (PRD NFR12). Rehearsal reports live in `_bmad-output/implementation-artifacts/backup/`. The first one is Story 26.8's rehearsal on the real archive.
