# Moving to Otlet from ancestry-manager (Rootline)

After version 2.1.0 the app is called **Otlet**. The screens, the MCP server, the image, the repo and the settings use the new name. A server updated without any change keeps working: the old names are still read for one release, with a warning in the log for each one. Rename them at your own pace, then the warnings stop.

Your archive does not change. Record ids, the files in your data repo, backups (older backups still import), tokens, sign-ins and the MCP tool names all stay as they are.

## What is renamed

| Before | Now | What happens with the old name |
|---|---|---|
| Rootline, ancestry-manager (in the app, tab title, About) | Otlet | — |
| image `ghcr.io/joezilla/ancestry-manager` | `ghcr.io/joezilla/otlet` | Still published with every release, until the CHANGELOG says it stops |
| repo `joezilla/ancestry-manager` | `joezilla/otlet` | GitHub redirects old web and git addresses |
| Unraid template `docker/unraid/ancestry-manager.xml` | `docker/unraid/otlet.xml` | The old file stays and points to the new image and template |
| `ANCESTRY_*` environment variables | `OTLET_*` (table below) | Read for one release; one warning per old name at start (the name only, never the value). If both are set, `OTLET_*` wins and the old one is reported as ignored. |
| `.ancestry-manager.toml` (settings file) | `.otlet.toml` | Read when there is no `.otlet.toml`, with a warning. Never renamed for you. Both present: the server refuses to start until you remove one. |
| `<data repo>/.ancestry-manager-state/` (state folder) | `<data repo>/.otlet-state/` | Renamed once, on the first start of the new version (see below) |
| MCP server name `ancestry-manager` | `otlet`, with the app's real version | Clients connected under any label keep working |
| `X-Rootline-Branch` request header | `X-Otlet-Branch` | Read for one release |
| Browser preferences (dark mode, hidden panels, the saved-views column, the lineage anchor) | `otlet.*` keys | Carried over once on the first visit |
| GEDCOM source `ancestry_manager`, export names `ancestry-manager-<time>.ged` | `Otlet`, `otlet-<time>.ged` | — |
| compose project and container `ancestry-manager` | `otlet` | See "Docker Compose" below |

## Environment variables

Every `ANCESTRY_<NAME>` is now `OTLET_<NAME>`: only the prefix changes.

| Old name | New name |
|---|---|
| `ANCESTRY_DATA_REPO_ROOT` | `OTLET_DATA_REPO_ROOT` |
| `ANCESTRY_CONFIG_DIR` | `OTLET_CONFIG_DIR` |
| `ANCESTRY_STATE_DIR` | `OTLET_STATE_DIR` |
| `ANCESTRY_SERVER_MODE` | `OTLET_SERVER_MODE` |
| `ANCESTRY_AUTH` | `OTLET_AUTH` |
| `ANCESTRY_APP_VERSION` | `OTLET_APP_VERSION` (set by the image) |
| `ANCESTRY_PUSH_INTERVAL_MINUTES` | `OTLET_PUSH_INTERVAL_MINUTES` |
| `ANCESTRY_GIT_NAME`, `ANCESTRY_GIT_EMAIL` | `OTLET_GIT_NAME`, `OTLET_GIT_EMAIL` |
| `ANCESTRY_GIT_FSMONITOR` | `OTLET_GIT_FSMONITOR` |
| `ANCESTRY_BLOB_DRIVER`, `ANCESTRY_BLOB_DIR`, `ANCESTRY_BLOB_REDIRECT` | `OTLET_BLOB_DRIVER`, `OTLET_BLOB_DIR`, `OTLET_BLOB_REDIRECT` |
| `ANCESTRY_BLOB_CACHE_DIR`, `ANCESTRY_BLOB_CACHE_MAX_BYTES` | `OTLET_BLOB_CACHE_DIR`, `OTLET_BLOB_CACHE_MAX_BYTES` |
| `ANCESTRY_S3_ENDPOINT`, `ANCESTRY_S3_BUCKET`, `ANCESTRY_S3_REGION` | `OTLET_S3_ENDPOINT`, `OTLET_S3_BUCKET`, `OTLET_S3_REGION` |
| `ANCESTRY_S3_ACCESS_KEY_ID`, `ANCESTRY_S3_SECRET_ACCESS_KEY` | `OTLET_S3_ACCESS_KEY_ID`, `OTLET_S3_SECRET_ACCESS_KEY` |
| `ANCESTRY_SIGNED_URL_SECONDS`, `ANCESTRY_SIGNED_URL_MEDIA_SECONDS` | `OTLET_SIGNED_URL_SECONDS`, `OTLET_SIGNED_URL_MEDIA_SECONDS` |
| `ANCESTRY_SESSION_IDLE_DAYS`, `ANCESTRY_SESSION_MAX_DAYS` | `OTLET_SESSION_IDLE_DAYS`, `OTLET_SESSION_MAX_DAYS` |
| `ANCESTRY_PUBLIC_ORIGIN`, `ANCESTRY_TRUST_PROXY` | `OTLET_PUBLIC_ORIGIN`, `OTLET_TRUST_PROXY` |
| `ANCESTRY_WRITE_LOCK_TIMEOUT_MS`, `ANCESTRY_TX_WRITE_CONCURRENCY`, `ANCESTRY_BATCH_CHUNK_SIZE` | `OTLET_WRITE_LOCK_TIMEOUT_MS`, `OTLET_TX_WRITE_CONCURRENCY`, `OTLET_BATCH_CHUNK_SIZE` |
| `ANCESTRY_MAX_OPEN_BRANCHES`, `ANCESTRY_BRANCH_IDLE_MINUTES` | `OTLET_MAX_OPEN_BRANCHES`, `OTLET_BRANCH_IDLE_MINUTES` |
| `ANCESTRY_MIGRATION_REPORTS` | `OTLET_MIGRATION_REPORTS` |
| `ANCESTRY_PERF`, `ANCESTRY_PERF_INTERVAL_MS`, `ANCESTRY_PERF_SLOW_SQL_MS` | `OTLET_PERF`, `OTLET_PERF_INTERVAL_MS`, `OTLET_PERF_SLOW_SQL_MS` |
| Compose and scripts: `ANCESTRY_APPDATA`, `ANCESTRY_IMAGE`, `ANCESTRY_PORT`, `ANCESTRY_CONTAINER`, `ANCESTRY_ENV_FILE` | `OTLET_APPDATA`, `OTLET_IMAGE`, `OTLET_PORT`, `OTLET_CONTAINER`, `OTLET_ENV_FILE` |
| Development only: `ROOTLINE_SOURCEMAP`, `ANCESTRY_TEST_*` | `OTLET_SOURCEMAP`, `OTLET_TEST_*` (no fallback) |

To rename them in an env file: `sed -i 's/^ANCESTRY_/OTLET_/' <file>`. In Unraid, edit the container and change each variable's *Key* (the value stays).

## The state folder

On its first start the new version renames `<data repo>/.ancestry-manager-state/` to `<data repo>/.otlet-state/` in one step (users, tokens, settings, index and open branches move with it; nobody is signed out). It says so once in the log. In the container, users and the index live in `/state` (not renamed); only the small folder in `/data` that holds the server lock moves.

The server refuses to start, and changes nothing, when:

- **both folders exist.** It cannot tell which one holds the users and index in use. Keep that one, move the other out of the data repo, start again.
- **an older version is still running on the same data repo** (its pid is in the old folder's `server.lock`). Stop it first.

**Going back to an older version** on your own computer: stop the server and rename `.otlet-state` back to `.ancestry-manager-state` first. Without that, the older version finds no state folder and starts with no users and a new index on the same data. In the container the users and index are in `/state`, which is not renamed, so going back to the old image needs nothing.

## Updating a server

**Unraid.** Edit the container and set *Repository* to `ghcr.io/joezilla/otlet:latest`. Keep the container name, the three folders and the variables as they are, then *Apply*. Optional, any time later: change each `ANCESTRY_` key to `OTLET_`. New installs use the Otlet template ([guide](unraid.md)).

**docker run.** Stop and remove the old container, then start the new image with the **same** three folders (see [running with Docker](running-with-docker.md)). The container name is yours to choose.

**Docker Compose.** The compose file's project and container are now called `otlet`. Stop the old stack first, or both would claim the same folders and port: `docker compose -p ancestry-manager down` (or stop it in Compose Manager), then `up -d` with the new file. Your env file keeps working (each setting falls back to its `ANCESTRY_` name) except `ANCESTRY_APPDATA`, which compose itself needs: rename that line to `OTLET_APPDATA`. The appdata folder itself can keep its old path. For `docker/backup-appdata.sh` with the old container name, set `OTLET_CONTAINER=ancestry-manager`.

**On your own computer.** Pull, `pnpm install --frozen-lockfile`, `pnpm build`. Rename `.ancestry-manager.toml` to `.otlet.toml` and your `.env` names when convenient.

## MCP clients

Nothing has to change: the tool names and the `/mcp` address stay, and a client keeps the label you gave it. New setups (Settings, MCP) use the label `otlet`. If you relabel an existing client from `ancestry` to `otlet`, its tools get a new prefix in Claude Code (`mcp__otlet__…` instead of `mcp__ancestry__…`): update saved permissions and any skill that names the tools.

## For the owner: renaming the repo

Do these in order; each step keeps everything working.

1. **Rename the repo first**, before `dev` with the rename is merged to `main`: GitHub, *Settings → General → Repository name* → `otlet`. Old web and git addresses redirect, so the current `main` (which still links to the old name) keeps working. Never create a new repo called `ancestry-manager` afterwards: that breaks the redirects.
2. **Check the ruleset on `main`** (*Settings → Rules → Rulesets*): it moves with the repo; confirm it still requires a pull request and the `Test` check. Check *Settings → Actions → General* and the Claude GitHub App's repository access too.
3. **Update local clones:** `git remote set-url origin git@github.com:joezilla/otlet.git` (or the https form) in each checkout and worktree's main clone.
4. **Merge `dev` into `main`** as usual (pull request, *Create a merge commit*). CI then publishes both `ghcr.io/joezilla/otlet` and `ghcr.io/joezilla/ancestry-manager`.
5. **Make the new image public:** GitHub, your profile → *Packages* → `otlet` → *Package settings*: *Change visibility* to public, and under *Manage Actions access* make sure the `otlet` repo has write access (link the package to the repo if it is not listed).
6. **Unraid template address:** the template's URL is now `https://raw.githubusercontent.com/joezilla/otlet/main/docker/unraid/otlet.xml`. Check that it and the icon URL load after the merge. Then switch the container as in "Updating a server".
7. **Later:** when the old image name stops (see the CHANGELOG), remove `docker/unraid/ancestry-manager.xml` and the old names' fallbacks.
