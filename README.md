# ancestry_manager

[![CI](https://github.com/joezilla/ancestry-manager/actions/workflows/ci.yml/badge.svg)](https://github.com/joezilla/ancestry-manager/actions/workflows/ci.yml)

A personal-first ancestry and artifact archive that you own. Your family tree, sources, documents and photos live as plain-text files in your own git repository. Your attachments (scans, photos, PDFs, audio) live in your own blob store (Cloudflare R2, any S3 bucket, or a local folder). A web app lets you browse and edit everything. An **MCP server** lets an AI peer, such as Claude, research alongside you: it reads the tree, proposes changes, and cites its sources the same way you do.

> **Status:** v1.5 (platform) in development on the `dev` branch; `main` is fast-forwarded after each finished story.

## Principles

- **You own the data, in plain text.** Every person, source, place, attachment record, to-do and saved view is one Markdown file with YAML front matter, in a git repository you control. The app's SQLite index is a cache: it can always be rebuilt from the files.
- **Stable ids.** Every entity has a ULID-based id (`P-…` for a person, `S-…` for a source, and so on) that never changes, so links survive edits, merges and moves.
- **A GEDCOM 7 superset.** The schema covers what GEDCOM 7 does, plus evidence, artifacts and attachments. GEDCOM files can be imported and round-tripped, and the spec (`packages/schema/spec/SPEC.md`) is complete enough to re-implement the app from.
- **Every claim is sourced: by people and AI alike.** An AI is a peer researcher held to the same discipline as a human. Facts link to evidence, evidence links to sources, and an AI's work carries its provenance (model, version, prompt template).
- **Nothing changes behind your back.** AI changes arrive as **proposals** (staged writes) that you, or an agent you allow, approve or reject, one at a time or as a whole batch. Each decision is a git commit; decided proposals leave `staging/` but stay readable from history.
- **Binaries outside git.** Attachments live in a content-addressed blob store (keyed by SHA-256, written once, never changed), so the data repo stays small and fast. The app keeps a local cache and an offline upload queue.
- **Everything is checkable.** Migrations, backups and restores verify their own results (checksums, index rebuilds, read-backs) before they report success, and their reports hold counts, not your data.

## Repositories

| Repository | What it holds |
|---|---|
| this repo (`ancestry-manager`) | the application code; never holds user data |
| your data repo (for example `my-family-tree-data`) | your entity files, in their own private git repository |
| your blob store (R2 bucket, S3 bucket or folder) | the attachment binaries, keyed by SHA-256 |

Layout of a data repo:

```
people/<b>/P-<id>.md            one file per person (<b> = hash bucket: the id's last character)
sources/<b>/S-<id>.md           sources
places/<b>/…  artifacts/<b>/…  todos/<b>/…  saved-views/<b>/…
attachment-records/<b>/…        one record per attachment: sha256, size, kind, storage (blob or git)
attachments/text/…              text attachments, kept in git
staging/<batch>/…               open proposals only
.ancestry-manager-state/        local, gitignored: index.db, thumbnails, locks, MCP token
```

## Getting started

Requires **Node 24** (`nvm use`, see `.nvmrc`), **pnpm 9+** (`corepack enable pnpm`) and **git 2.40+**. Optional: `ffprobe` (from `ffmpeg`) for audio/video metadata.

```sh
pnpm install
pnpm build
```

### Configure

Settings come from environment variables, or from `.ancestry-manager.toml` in the app folder. The environment wins. Keep secrets in a gitignored `.env` file in the app folder, and load it into your shell before running anything:

```sh
set -a; . ./.env; set +a
```

| Setting | Meaning |
|---|---|
| `ANCESTRY_DATA_REPO_ROOT` | the data repo folder (or `data_repo_root = "…"` in the toml). Use a full path: a `~` inside the toml, or in quotes, is not expanded |
| `ANCESTRY_BLOB_DRIVER` | `s3` or `local`; unset means no blob store |
| `ANCESTRY_S3_ENDPOINT`, `ANCESTRY_S3_BUCKET`, `ANCESTRY_S3_ACCESS_KEY_ID`, `ANCESTRY_S3_SECRET_ACCESS_KEY`, `ANCESTRY_S3_REGION` | the S3/R2 bucket (region `auto` for R2) |
| `ANCESTRY_BLOB_DIR` | the folder for the `local` driver (absolute path, outside the data repo) |
| `ANCESTRY_BLOB_CACHE_DIR`, `ANCESTRY_BLOB_CACHE_MAX_BYTES` | local cache of R2 files (default cap 10 GiB) |
| `ANCESTRY_BLOB_REDIRECT`, `ANCESTRY_SIGNED_URL_SECONDS`, `ANCESTRY_SIGNED_URL_MEDIA_SECONDS` | how files are served: redirect to signed links (default) or streamed |
| `PORT`, `HOST` | the server's port (default 3000) and bind address (default `127.0.0.1`) |
| `MCP_TRANSPORT`, `MCP_HTTP_TOKEN` | MCP over `stdio` (default), `streamable-http`, or `both`; the shared token for `/mcp` in local mode (in auth mode `/mcp` takes personal tokens, and `MCP_HTTP_TOKEN` is refused) |
| `ANCESTRY_AUTH` | `on` turns on logins and roles (default `off`: single-user, no login, exactly as before). In auth mode the web app shows login, first-owner setup, account, users and personal-token screens |
| `ANCESTRY_TRUST_PROXY`, `ANCESTRY_PUBLIC_ORIGIN` | behind a reverse proxy (auth mode only): the proxy addresses to trust (comma-separated IPs or CIDRs) and the address people use, such as `https://tree.example.com` |
| `ANCESTRY_SESSION_IDLE_DAYS`, `ANCESTRY_SESSION_MAX_DAYS` | how long a login lasts: 7 days without use, 30 days at most (defaults) |
| `LOG_LEVEL` | server log level (logs go to stderr) |

Setting up R2, CORS for the PDF viewer, and every blob-store setting: [docs/operating/blob-store.md](docs/operating/blob-store.md).

### Run the app

```sh
pnpm dev        # server with auto-reload + web app rebuilt on change; open http://localhost:3000
pnpm start      # the built server (after pnpm build)
```

Only one server may run per data repo (it holds `.ancestry-manager-state/server.lock`). A fresh `git clone` of a data repo needs `pnpm index:rebuild --repo <data repo>` once before the first start (`backup:import` builds it for you).

### Connect an AI peer (MCP)

In the app, open **Settings** (avatar, top right): turn on **MCP over HTTP**, generate a token, and copy the ready-made Claude Code or Claude Desktop config. Details and the environment variables: [docs/operating/mcp-over-http.md](docs/operating/mcp-over-http.md).

### Using the app

- **People** and the **Tree**: browse, edit facts and relationships, save tree views.
- **Sources**, **Places**, **Artifacts**, **Albums**: the evidence and where it lives. Attach images, PDFs, audio and video; keep transcriptions and translations beside the document.
- **Review queue**: approve or reject what an AI peer proposed, one at a time or a whole batch.
- **Quality**: worklists of unsourced facts, conflicts, duplicates and missing records.
- **Search** across people, sources and transcribed text; **Smart groups** and categories.

## Running it as a server (Docker)

Every push to `main` that passes CI publishes the server image `ghcr.io/joezilla/ancestry-manager:latest` (linux/amd64). It holds only code: settings, state and your data repo checkout are three mounted folders, and a first-run setup in the browser asks for the rest (owner account, data repo with a generated deploy key, R2, basics).

- **Unraid:** install from the template `docker/unraid/ancestry-manager.xml`, then update with Unraid's Update button. See [`docs/operating/unraid.md`](docs/operating/unraid.md).
- **Any Docker host:** [`docs/operating/running-with-docker.md`](docs/operating/running-with-docker.md); all settings are listed in `docker/stack.env.example`.
- **Pipeline and image tags:** [`docs/operating/ci-cd.md`](docs/operating/ci-cd.md).

## Command-line tools

Run them from the app folder with your settings loaded (`set -a; . ./.env; set +a`). Each prints progress to stderr and its result to stdout (JSON, except `blobs:audit` without `--json`). Give paths as absolute or `~/…` (the `blobs:` tools run from `scripts/`, so a relative path would resolve there). Tools that change the data repo refuse while the app server runs on it: **stop the app first**. None of them ever pushes.

### Backup and restore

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

Moving to a new system: set up the app and its blob store there, run `backup:import` from a full export (it builds the index too), point `ANCESTRY_DATA_REPO_ROOT` at the new folder, and start the app. Full procedure: [docs/operating/backup-restore-procedure.md](docs/operating/backup-restore-procedure.md).

### Index and staging

**`pnpm index:rebuild --repo <data repo>`**
Rebuilds the local SQLite index from the files: entities, open proposals, and decided proposals from git history. Run it after cloning a data repo, or whenever the index seems out of step with the files. Prints counts only.

**`pnpm staging:archive --repo <data repo> [--dry-run]`**
Moves every decided proposal out of `staging/` in one commit. Their content stays in git history, and the index recovers them from there.

### Users and login (auth mode)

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

All of these work while the app is running. Turning auth mode on, the first-owner setup code, personal tokens, and running behind a proxy: [docs/operating/auth-mode.md](docs/operating/auth-mode.md).

### Blob store

**`pnpm --filter @ancestry-manager/scripts blobs:smoke`**
Checks the configured bucket: writes one random 4 KiB file, reads it back whole and in part, opens it through a signed link, deletes it, and reports whether the CORS rule lets the PDF viewer read it (origin from `ANCESTRY_SMOKE_ORIGIN`, default `http://localhost:5173`).

**`pnpm --filter @ancestry-manager/scripts blobs:audit --repo <data repo> [--verify] [--json]`**
Read-only comparison of the blob store with the attachment records: missing, unreferenced, size mismatches, shared. `--verify` also downloads and re-hashes every file.

**`pnpm --filter @ancestry-manager/scripts blobs:gc --repo <data repo> [--grace-days N] [--delete --yes]`**
Lists unreferenced blobs older than the grace period (default 7 days). With `--delete --yes` (app stopped) it deletes them and commits a report. It refuses unless the repo is level with its upstream, and re-checks each blob before deleting it.

### Development and acceptance

| Command | What it does |
|---|---|
| `pnpm test` | the whole test suite (Vitest) |
| `pnpm typecheck`, `pnpm lint` | TypeScript and ESLint over every package |
| `pnpm --filter @ancestry-manager/scripts perf:prepare --from <data repo> --to <sandbox> [--skip-attachments]` | a throwaway sandbox clone for load tests |
| `pnpm --filter @ancestry-manager/scripts perf:baseline --sandbox <dir> [--writes 200] [--readers 4] [--idle-seconds 60] [--timeout-ms 60000] [--out <dir>]` | runs the load scenarios against a sandbox |
| `pnpm acceptance:path-a`, `acceptance:path-b-verify`, `acceptance:report` | the v0.1 acceptance gate (GEDCOM round-trip, AI-peer extraction) |

## Code layout

```
packages/
  schema/    the GEDCOM-7-superset spec and JSON Schemas
  core/      the data library: canonical store, git, SQLite index, staging, blob store, backup, migrations
  server/    Fastify HTTP API + MCP server; serves the built web app
  web/       React + MUI single-page app
scripts/     the command-line tools above
docs/        operating guides (docs/operating) and design specs (docs/design)
_bmad-output/  planning (PRD, architecture, epics) and implementation artifacts (stories, reports)
_bmad/       BMad Method scaffolding
```

Reading order for contributors: `_bmad-output/project-context.md` (the rules digest), then the PRD, architecture and epics under `_bmad-output/planning-artifacts/`, and the schema spec `packages/schema/spec/SPEC.md`.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See `LICENSE` for the full text.

Copyright 2026 Toppe//Digital.
