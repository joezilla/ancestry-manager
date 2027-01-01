# Command-line tools

Run them from the app folder with your settings loaded (`set -a; . ./.env; set +a`). Each prints progress to stderr and its result to stdout (JSON, except `blobs:audit` without `--json`). Give paths as absolute or `~/…` (the `blobs:` tools run from `scripts/`, so a relative path would resolve there). Tools that change the data repo refuse while the app server runs on it: **stop the app first**. None of them ever pushes.

## Backup and restore

An export is a folder you can keep anywhere (an external disk, another machine). It comes in two modes:

| Mode | Command | Holds | Use it for |
|---|---|---|---|
| **data only** (default) | `backup:export` | the git repo: every entity, proposal and commit, with full history | quick, small snapshots; your files stay in the blob store |
| **full** | `backup:export --with-blobs` | the git repo **and every file in the blob store** | a complete backup that restores on a new system, with no dependence on your current bucket |

**`pnpm backup:export --repo <data repo> --out <new folder> [--with-blobs] [--allow-dirty]`**
- Writes `repo.bundle` (every local branch and tag with full history), `blobs/<aa>/<bb>/<sha256>` (the files, full mode only) and `manifest.json` (checksums, counts and the mode, written last).
- `--with-blobs` downloads every file from the configured blob store and checks each one against its sha256 as it arrives. If a file an attachment record needs is missing from the store, or has the wrong size, the export refuses: a full export is never quietly incomplete. Plan disk space for the whole store (about 3 GB for a typical archive).
- Without `--with-blobs`, it tells you how many files the records need that it left out.
- Safe while the app runs; reads only committed state and never changes the repo.
- Uncommitted changes stop it; `--allow-dirty` exports anyway (without them).
- `--out` must be new or empty, and outside the data repo. It writes into `<out>.partial` and renames it when done.

**`pnpm backup:import --from <export folder> --to <new folder> [--skip-blobs] [--allow-inside-repo]`**
- Restores an export into a new folder and proves it: checksums of the bundle and every file, refs, a full index build, `git fsck`, and counts against the manifest. A damaged export is refused before anything is written.
- **Files go into the blob store configured for the system you import on.** Attachment records name their file only by sha256 and size (no bucket, key or URL), so a full export restores into any store: a new R2 bucket, another S3 bucket, or a local folder (`ANCESTRY_BLOB_DRIVER=local`). Files the store already has are skipped.
- `--skip-blobs` restores the git repo only (the files are still checked).
- A data-only export restores the git repo; the import reports how many files the records need that it didn't contain (they must already be in the store).
- It refuses a target that overlaps a configured data repo, or (unless `--allow-inside-repo`) one inside another git work tree.

**Looking inside an export:** your Markdown files and their full history are packed in `repo.bundle` (git's single-file format), not stored as loose files. To browse them without restoring, unpack a copy: `git clone <export>/repo.bundle ~/tmp/peek`. The attachment files are in `blobs/`, named by their sha256 (the `sha256` field of each attachment record).

Moving to a new system: set up the app and its blob store there, run `backup:import` from a full export (it builds the index too), point `ANCESTRY_DATA_REPO_ROOT` at the new folder, and start the app. Full procedure: [backup-restore-procedure.md](backup-restore-procedure.md).

## Index and staging

**`pnpm index:rebuild --repo <data repo>`**
Rebuilds the local SQLite index from the files: entities, open proposals, and decided proposals from git history. Run it after cloning a data repo, or whenever the index seems out of step with the files. Prints counts only.
PDF text (what search finds inside PDFs) comes back from the text cache in the state folder (`attachment-text/`, written whenever a PDF's text is read; readable by the app's user only), so a rebuild reads no PDF for it. Text of attachments that no longer exist is dropped from the index; their cache files are removed at the server's next start (unless a branch still refers to them). PDFs with no cached text (a fresh clone, a restored backup), or whose text no longer matches their record, are counted as `pdf_text.missing` (outdated text stays searchable until then); the server reads those at its next start, in the background, one at a time and after any upload waiting for its text, and caches them. If the store does not answer, it pauses, tries again a few times, then leaves the rest for the next start. `pdf_text.cache_failed` counts texts that could not be saved to the cache (check that the state folder is writable by the user that runs the command and the server).

**`pnpm staging:archive --repo <data repo> [--dry-run]`**
Moves every decided proposal out of `staging/` in one commit. Their content stays in git history, and the index recovers them from there.

**`pnpm artifacts:prefix-check --repo <data repo>`**
Counts the artifact files by id prefix: `AR-` (what new artifacts get) and the older `A-` (artifacts created with version 2.1 or earlier and not renamed by the one-time 2026-05 migration). Both are valid for good and are never renamed; the check only reads files, so it can run while the server is up. Prints counts only.

## Users and login (auth mode)

**`pnpm auth:add-user --repo <data repo> --username <name> --role owner|editor|viewer [--display-name <name>]`**
Adds a user. The password is asked for twice (not shown), or read as one line from stdin; it is never a command-line argument. Use it to create the first owner on a server without a browser.

**`pnpm auth:set-password --repo <data repo> --username <name>`**
Sets a new password, clears a lockout, and ends that user's logins. This is how you get back in if you forget your password.

**`pnpm auth:list-users --repo <data repo>`**
Lists usernames, roles and last logins.

**`pnpm auth:create-token --repo <data repo> --username <name> --name <token name> [--scopes read,write,approve] [--expires-days 30|90|365|none]`**
Creates a personal token for MCP or the API and prints it once (the only time it is shown). Scopes default to `read` and can't exceed the user's role; `none` (no expiry) is for owners only. Commits made with tokens need git 2.32 or newer.

**`pnpm auth:list-tokens --repo <data repo> [--username <name>]`** and **`pnpm auth:revoke-token --repo <data repo> --id TK-…`**
List tokens (last 4 characters only) and revoke one immediately.

All of these work while the app is running. Turning auth mode on, the first-owner setup code, personal tokens, and running behind a proxy: [auth-mode.md](auth-mode.md).

## Blob store

**`pnpm --filter @ancestry-manager/scripts blobs:smoke`**
Checks the configured bucket: writes one random 4 KiB file, reads it back whole and in part, opens it through a signed link, deletes it, and reports whether the CORS rule lets the PDF viewer read it (origin from `ANCESTRY_SMOKE_ORIGIN`, default `http://localhost:5173`).

**`pnpm --filter @ancestry-manager/scripts blobs:audit --repo <data repo> [--verify] [--json]`**
Read-only comparison of the blob store with the attachment records: missing, unreferenced, size mismatches, shared. `--verify` also downloads and re-hashes every file.

**`pnpm --filter @ancestry-manager/scripts blobs:gc --repo <data repo> [--grace-days N] [--delete --yes]`**
Lists unreferenced blobs older than the grace period (default 7 days). With `--delete --yes` (app stopped) it deletes them and commits a report. It refuses unless the repo is level with its upstream, and re-checks each blob before deleting it.

## Development and acceptance

| Command | What it does |
|---|---|
| `pnpm test` | the whole test suite (Vitest) |
| `pnpm typecheck`, `pnpm lint` | TypeScript and ESLint over every package |
| `pnpm --filter @ancestry-manager/scripts perf:prepare --from <data repo> --to <sandbox> [--skip-attachments]` | a throwaway sandbox clone for load tests |
| `pnpm --filter @ancestry-manager/scripts perf:baseline --sandbox <dir> [--writes 200] [--readers 4] [--idle-seconds 60] [--timeout-ms 60000] [--out <dir>]` | runs the load scenarios against a sandbox |
| `pnpm acceptance:path-a`, `acceptance:path-b-verify`, `acceptance:report` | the v0.1 acceptance gate (GEDCOM round-trip, AI-peer extraction) |
