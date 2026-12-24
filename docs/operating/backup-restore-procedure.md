# Backup and restore procedure

Story 26.8 adds a full export and a verified import. Epic 10 builds on them: 10.2 encrypts an export and 10.3 restores an encrypted one. This page covers the unencrypted commands. Run them from the app's root folder.

## Export

```sh
pnpm backup:export --repo ~/src/<data repo> --out /Volumes/Backup/ancestry-export-2026-12-23
```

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
| `blobs/<aa>/<bb>/<sha256>` | blob-store files (Epic 26); empty while binaries still live in git |
| `manifest.json` | format version, git object format, the refs, a sha256 for the bundle and each blob, and file counts per entity type. It is written last, so its presence marks a finished export. |

An export does not check itself; the **import** verifies everything before restoring.

### What is deliberately left out

- **`.ancestry-manager-state/`:**
  - the SQLite index and thumbnails, which are rebuilt automatically;
  - `mcp-http.json`, which holds the MCP access token, a secret. After a restore, generate a new token on the Settings screen.
- **Remote URLs** (they can contain credentials). The manifest records only remote names.
- **Refs other than local branches and tags:** remote-tracking refs, stashes, `refs/notes/*`, `refs/replace/*` and any custom refs. The app uses none of them.
- **Files that are not committed:** untracked or git-ignored files in the working tree.

## Import (restore)

```sh
pnpm backup:import --from /Volumes/Backup/ancestry-export-2026-12-23 --to ~/src/restored-data
```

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
