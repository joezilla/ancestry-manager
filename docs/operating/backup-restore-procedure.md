# Backup and restore procedure

Story 26.8 adds a full export and a verified import. Epic 10 builds on them: 10.2 encrypts an export and 10.3 restores an encrypted one. This page covers the unencrypted commands.

## Export

```sh
pnpm --filter @ancestry-manager/scripts backup:export --repo ~/src/<data repo> --out /Volumes/Backup/ancestry-export-2026-12-24
```

- The export is safe to run while the server is running: it reads only committed git state and never changes the repo.
- It **stops if there are uncommitted changes**, for example while an AI batch is still writing. Wait for the batch to finish, or pass `--allow-dirty`; uncommitted changes are never exported.
- The `--out` folder must be new or empty, and outside the data repo. The export is first written to `<out>.partial`; an interrupted export leaves nothing behind.

### What an export contains

| Item | Contents |
|---|---|
| `repo.bundle` | the whole git history: all local branches, all tags, HEAD, including today's binaries under `attachments/` |
| `blobs/<aa>/<bb>/<sha256>` | blob-store files (Epic 26); empty while binaries still live in git |
| `manifest.json` | format version, the refs, a sha256 for the bundle and each blob, and entity counts per type. It is written last, so its presence marks a finished export. |

### What is deliberately left out

- `.ancestry-manager-state/`, which holds:
  - the SQLite index and thumbnails, which are rebuilt automatically;
  - `mcp-http.json`, which holds the MCP access token, a secret. After a restore, generate a new token on the Settings screen.
- **Remote URLs** (they can contain credentials). The manifest records only remote names.
- Remote-tracking refs and stashes.

## Import (restore)

```sh
pnpm --filter @ancestry-manager/scripts backup:import --from /Volumes/Backup/ancestry-export-2026-12-24 --to ~/src/restored-data
```

1. Every checksum is verified before anything is written. A damaged or incomplete export is refused, and no target folder is created.
2. The repository is restored with exactly the exported branches, tags and HEAD.
3. Then the restore is checked:
   - the entity counts are compared with the manifest;
   - the full index is built (no file may fail);
   - `git fsck --connectivity-only` must pass.

   If any check fails, the restored folder is **kept** for inspection and the report lists the problems.
4. The target must be a new or empty folder. The command refuses to restore into, inside or above the configured data repo.

The JSON report on stdout lists refs matched, counts expected vs found, index entities, timings, and the remotes to re-add.

### After a restore

```sh
cd ~/src/restored-data
git remote add origin <url>   # see "remotes_to_readd" in the report
```

To run the app on the restored copy, point `ANCESTRY_DATA_REPO_ROOT` (or `data_repo_root` in `.ancestry-manager.toml`) at the restored folder.

## Restore tests

A restore that has never been tested is not a backup (PRD NFR12). Rehearsal reports live in `_bmad-output/implementation-artifacts/backup/`. The first one is Story 26.8's rehearsal on the real archive.
