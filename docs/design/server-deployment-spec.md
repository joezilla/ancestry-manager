# Server deployment spec (ADR-P5, Epic 28)

Status: Accepted with ADR-P5 (2026-12-25). This is the contract Stories 28.2–28.7 are built from. Where it and the code disagree, fix one of them on purpose and note it here.

Terms:
- **local mode:** today's app on the Mac.
- **server mode:** `OTLET_SERVER_MODE=on`, the Docker container.
- **not-configured:** server mode with no data repo yet.

## 1. Modes and start-up (28.2, 28.3, 28.6)

| | Local mode | Server mode, configured | Server mode, not configured |
|---|---|---|---|
| Turned on by | default | `OTLET_SERVER_MODE=on` (image entrypoint) | same, with no data repo resolved |
| Auth | as configured (default off) | **on** (implied; an explicit `OTLET_AUTH=off` refuses to start) | on |
| Data repo | required (throws at start, as today) | required | none yet |
| State folder | `OTLET_STATE_DIR`, else `<repo>/.otlet-state` | `OTLET_STATE_DIR` (**required**, the image entrypoint sets `/state`) | same |
| Logs | JSON on stderr (as today) | JSON on stderr | JSON on stderr |
| Push | manual (FR56) | scheduler (§6) | none |
| Wizard / Settings → Server | never | Settings → Server | wizard |

Start-up sequence in server mode:

```mermaid
stateDiagram-v2
  [*] --> starting
  starting --> setup_required: no data repo resolved, or the resolved path is not a data repo
  starting --> ready: context built, index ready
  setup_required --> finishing: POST /api/server/finish (owner)
  finishing --> ready: clone/init ok, context built, index rebuilt, schedulers started
  finishing --> setup_required: any step failed (error kept for the UI)
  ready --> [*]: SIGTERM (ordered shutdown, §8)
```

**"Is a data repo":**
- the path exists and is a git work tree (`git rev-parse --is-inside-work-tree` at its top level), and not a shallow clone (26.9 refuses those);
- or an empty folder being initialised by finish.

Anything else (a non-git folder with files, a git repo whose top level is elsewhere) leaves the server in `setup_required`, with the reason shown.

## 2. Volume map (28.2, 28.4)

| Path in the container | File | Mode | Owner module | Back up |
|---|---|---|---|---|
| `/config/.otlet.toml` | Hand-edited settings (optional) | 0644 or 0600 | `core/config/settings.ts` (new; wraps the existing parser) | yes |
| `/config/server-settings.json` | App-written settings (§4) | 0600 | `core/config/app-settings.ts` | yes |
| `/config/secrets.json` | App-written secrets (§4) | 0600 | `core/config/app-settings.ts` | yes |
| `/config/ssh/id_ed25519`, `.pub` | Deploy key (§6) | 0600 / 0644 | `server/git-sync/deploy-key.ts` | yes |
| `/config/ssh/known_hosts` | Pinned host keys (§6) | 0644 | `server/git-sync/deploy-key.ts` | yes |
| `/state/index.db` (+`-wal`, `-shm`) | Derived index | 0644 (today) | `core/index-db/database.ts` | optional (rebuildable) |
| `/state/auth.db` (+WAL) | Users, sessions, tokens, audit | 0600 | `core/auth/store.ts` | **yes** |
| `/data/.otlet-state/server.lock` | One process per **data repo**: always in the repo's own ignored folder, whatever `OTLET_STATE_DIR` says, so a server and a CLI with different environments still see each other (28.2 review) | 0644 | `core/config/paths.ts` `serverLockPath` | no |
| `/state/state-owner.json` | The data repo this state folder belongs to; another repo is refused (28.2 review) | 0644 | `core/config/paths.ts` | yes |
| `/state/mcp-http.json` | 11.4 Settings-screen token | 0600 | `server/settings/mcp-http-settings.ts` | yes |
| `/state/blob-outbox/` | **Uploads not yet in the remote store** | as today | `core/blobs` | **yes** |
| `/state/blob-cache/` | Read-through cache | as today | `core/blobs` | no |
| `/state/blob-uploads.log` | GC grace ledger (26.4) | as today | `core/attachments/upload-ledger.ts` | yes |
| `/state/thumbs/`, `/state/thumbs-retired` | Legacy thumbnails and marker | as today | `server/attachments/thumbnails.ts`, `server/context.ts` | no |
| `/state/.gitignore` | `*` (`STATE_DIR_GITIGNORE`) | 0644 | `core/index-db/database.ts` | no |
| `/state/home/`, `/state/tmp/` | `HOME`, `TMPDIR` for the non-root user (§9) | 0700 | entrypoint (28.4) | no |
| `/state/git-sync.json` | Push scheduler status (§6) | 0600 | `server/git-sync/scheduler.ts` | no |
| `/data/` | The data repo checkout (tracked files, `.git`, `.ancestry-layout.json`) | git | `core` | GitHub is the backup |
| `/blobs/` (optional) | Local blob driver folder | as today | `core/blobs/local-driver` | yes, if used |

Rules:
- Every module that builds a path inside the state folder gets it from **one resolver**, `stateDir(dataRepoRoot)` in `core/config/paths.ts` (28.2).
- A grep test fails if `'.otlet-state'` appears outside that resolver, its tests, and the migration and backup code that must know the legacy location.

## 3. Settings table (28.2, 28.3, 28.5, 28.6)

Precedence: **env > `.otlet.toml` > `server-settings.json` / `secrets.json` > default**.
- An empty environment variable counts as unset (as today).
- *Wizard* names the step that can write the field; `env only` fields are never written by the app.
- *Scope*: L = local mode, S = server mode.

| Setting | Env var | toml key | App file key | Wizard | Default | Secret | Scope |
|---|---|---|---|---|---|---|---|
| Server mode | `OTLET_SERVER_MODE` | – | – | env only | off (image: on) | no | S |
| Config folder | `OTLET_CONFIG_DIR` | – | – | env only | `process.cwd()` (image: `/config`) | no | L S |
| State folder | `OTLET_STATE_DIR` | – | – | env only | `<repo>/.otlet-state` (image: `/state`) | no | L S |
| Data repo root | `OTLET_DATA_REPO_ROOT` | `data_repo_root` | `data_repo_root` | 3 repo | none (image: `/data`) | no | L S |
| Commit name | `OTLET_GIT_NAME` | `git_identity_name` | `git_identity_name` | 5 basics | none | no | L S |
| Commit email | `OTLET_GIT_EMAIL` | `git_identity_email` | `git_identity_email` | 5 basics | none | no | L S |
| Push interval (min) | `OTLET_PUSH_INTERVAL_MINUTES` | `push_interval_minutes` | `push_interval_minutes` | 5 basics | 15 (1–1440) | no | S |
| Auth | `OTLET_AUTH` | `[auth] enabled` | – | env only | off (server mode: on) | no | L S |
| Trust proxy | `OTLET_TRUST_PROXY` | `[auth] trust_proxy` | – | env only | none | no | L S |
| Public origin | `OTLET_PUBLIC_ORIGIN` | `[auth] public_origin` | – | env only | none | no | L S |
| Session idle / max days | `OTLET_SESSION_IDLE_DAYS` / `_MAX_DAYS` | `[auth] session_idle_days` / `session_max_days` | – | env only | 7 / 30 | no | L S |
| Blob driver | `OTLET_BLOB_DRIVER` | `[blob_store] driver` | `blob_store.driver` | 4 binaries | none | no | L S |
| Local blob folder | `OTLET_BLOB_DIR` | `[blob_store] dir` | `blob_store.dir` | 4 binaries | none | no | L S |
| S3 endpoint | `OTLET_S3_ENDPOINT` | `[blob_store] s3_endpoint` | `blob_store.s3_endpoint` | 4 binaries | none | no | L S |
| S3 bucket | `OTLET_S3_BUCKET` | `[blob_store] s3_bucket` | `blob_store.s3_bucket` | 4 binaries | none | no | L S |
| S3 region | `OTLET_S3_REGION` | `[blob_store] s3_region` | `blob_store.s3_region` | 4 binaries | `auto` | no | L S |
| S3 access key id | `OTLET_S3_ACCESS_KEY_ID` | `[blob_store] s3_access_key_id` | `secrets.s3_access_key_id` | 4 binaries | none | **yes** | L S |
| S3 secret key | `OTLET_S3_SECRET_ACCESS_KEY` | `[blob_store] s3_secret_access_key` | `secrets.s3_secret_access_key` | 4 binaries | none | **yes** | L S |
| Blob cache folder | `OTLET_BLOB_CACHE_DIR` | `[blob_store] cache_dir` | – | env only | `<state>/blob-cache` | no | L S |
| Blob cache cap | `OTLET_BLOB_CACHE_MAX_BYTES` | `[blob_store] cache_max_bytes` | – | env only | 10 GiB | no | L S |
| Uploads sent at once | `OTLET_BLOB_UPLOAD_CONCURRENCY` | `[blob_store] upload_concurrency` | – | env only | 2 (1–16) | no | L S |
| Outbox free-space floor | `OTLET_BLOB_OUTBOX_MIN_FREE_BYTES` | `[blob_store] outbox_min_free_bytes` | – | env only | 2 GiB (0 = off) | no | L S |
| Signed URL seconds | `OTLET_SIGNED_URL_SECONDS` | `[blob_store] signed_url_seconds` | – | env only | 900 | no | L S |
| Signed media URL seconds | `OTLET_SIGNED_URL_MEDIA_SECONDS` | `[blob_store] signed_url_media_seconds` | – | env only | 21600 | no | L S |
| Blob redirect | `OTLET_BLOB_REDIRECT` | `[blob_store] redirect` | – | env only | on | no | L S |
| Port | `PORT` | – | – | env only | 3000 | no | L S |
| Bind | `HOST` | – | – | env only | `127.0.0.1` (image: `0.0.0.0`) | no | L S |
| MCP transport | `MCP_TRANSPORT` | – | – | env only | `stdio` (image: `streamable-http`) | no | L S |
| MCP shared token | `MCP_HTTP_TOKEN` | – | – | env only | none (refused with auth on) | yes | L |
| MCP allowed hosts | `MCP_ALLOWED_HOSTS` | – | – | env only | none | no | L |
| Log level | `LOG_LEVEL` | – | – | env only | `info` (`debug` in development) | no | L S |
| SPA root / disabled / required | `STATIC_SPA_ROOT` / `_DISABLED` / `_REQUIRED` | – | – | env only | `packages/web/dist` | no | L S |
| Write lock timeout | `OTLET_WRITE_LOCK_TIMEOUT_MS` | – | – | env only | see `repo-write-lock.ts` | no | L S |
| Tx write concurrency | `OTLET_TX_WRITE_CONCURRENCY` | – | – | env only | 16 | no | L S |
| Batch chunk size | `OTLET_BATCH_CHUNK_SIZE` | – | – | env only | see `context.ts` | no | L S |
| git fsmonitor | `OTLET_GIT_FSMONITOR` | – | – | env only | off (except macOS defaults in `index.ts`) | no | L |
| Perf mode | `OTLET_PERF`, `OTLET_PERF_*` | – | – | env only | off | no | L |
| Time zone | `TZ` | – | – | env only | container default (Unraid passes it) | no | S |

**Blob store as a unit (28.2 review).** The app-written blob store (`server-settings.json` `blob_store` + `secrets.json`) is used as a whole or not at all: once the environment or the toml sets **any** blob-store connection setting (driver, dir, endpoint, bucket, region, keys), the app's values are ignored and every blob field shows as locked. Saved credentials are never sent to an endpoint configured elsewhere.

**Relative paths.** Paths in the app-written files must be absolute. A relative `data_repo_root` in the toml resolves against `OTLET_CONFIG_DIR` when that is set, otherwise against the start folder (as before).

**New env vars** in this epic: `OTLET_SERVER_MODE`, `OTLET_CONFIG_DIR`, `OTLET_STATE_DIR`, `OTLET_GIT_NAME`, `OTLET_GIT_EMAIL`, `OTLET_PUSH_INTERVAL_MINUTES`. **New file keys:** `push_interval_minutes`.

**Locked fields.** `GET /api/server/setup` reports each wizard field as `{ source: 'env' | 'toml' | 'app' | 'default', locked: boolean, value? , set? }`:
- `locked` is true when the source is `env` or `toml`;
- secrets carry `set: boolean`, never `value`;
- a `PUT` that touches a locked field answers 409 `field-locked`, naming the field and its source.

## 4. App-written settings files (28.2, 28.6)

- **`server-settings.json`:** `{ "version": 1, "data_repo_root"?: string, "git_identity_name"?: string, "git_identity_email"?: string, "push_interval_minutes"?: number, "blob_store"?: { "driver": "s3" | "local", "dir"?: string, "s3_endpoint"?: string, "s3_bucket"?: string, "s3_region"?: string }, "setup_completed_at"?: ISO string }`
- **`secrets.json`:** `{ "version": 1, "s3_access_key_id"?: string, "s3_secret_access_key"?: string }`
- **Reading:**
  - a missing file means `{}`;
  - an unknown `version` or invalid JSON stops the start with the file name (never its content);
  - unknown keys are ignored with a warning naming the key.
- **Writing:**
  - only through `writeAppSettings()` / `writeSecrets()`;
  - write a temp file in the same folder at mode 0600, `fsync`, `rename`, then `fsync` the folder;
  - the merge is shallow per top-level key, with `blob_store` replaced as a whole;
  - setting a key to `null` removes it.
- **Secrets are never:**
  - logged (the logger redacts `s3_access_key_id`, `s3_secret_access_key`, `secret*`, `password*` and `token*`);
  - returned by an API;
  - included in an error message;
  - written to the data repo.
- **A read-only `/config`:** the write fails with `config-read-only`, and the UI shows the fields as read-only.

## 5. Folder resolution (28.2)

- **`configDir()`** = `OTLET_CONFIG_DIR` (must be absolute) or `process.cwd()`. The three files are looked up in it. All reads of `.otlet.toml` go through `readConfigToml()` / `loadSettingsSnapshot()` (core `config/settings.ts`). A missing toml is fine; an unreadable one (e.g. EACCES on a mounted `/config`) stops the start.
- **`stateDir(repoRoot)`** = `OTLET_STATE_DIR` or `<repoRoot>/.otlet-state`. When the variable is set:
  - it must be absolute;
  - it must not equal the repo root or contain it;
  - if inside the repo, only under `<repo>/.otlet-state` (so it stays ignored);
  - it is created with `mkdir -p`, and the `.gitignore` is written as today.
- **The state folder records its owner** (`state-owner.json`) on first use, and refuses another data repo. Symlinks are resolved before the rules are checked.
- **Backup import** verifies a restore with a scratch index in the restored repo's **own** state folder, never in `OTLET_STATE_DIR` (which may be a live server's).
- **`pnpm state:move --to <abs dir> [--repo <path>]`** (holds the repo's server lock for the whole move; refuses a target inside the current folder or containing it; on failure removes what it created):
  1. Refuse if `server.lock` is held, or if the target exists and isn't empty.
  2. Copy every file. For SQLite files use `VACUUM INTO`, or the backup API, so the WAL is folded in.
  3. Verify byte counts for plain files and `PRAGMA integrity_check` for databases.
  4. Rename the old folder to `.otlet-state.moved-<timestamp>`; it is not deleted, and the owner deletes it.
  5. Print `export OTLET_STATE_DIR=<dir>`.

## 6. Git on the server (28.5)

- **Deploy key:**
  - `ssh-keygen -t ed25519 -N '' -C 'otlet@<hostname>' -f /config/ssh/id_ed25519`, writing the private key at 0600 and the public key at 0644;
  - never overwritten without `rotate: true`;
  - the API returns the public key and its SHA256 fingerprint only.
- **known_hosts:**
  - written at key creation from the pinned GitHub keys in `server/git-sync/github-host-keys.ts`, with the source URL and the date checked in a comment;
  - kept if the owner already supplied the file.
- **`GIT_SSH_COMMAND`:** `ssh -i <key> -o IdentitiesOnly=yes -o UserKnownHostsFile=<kh> -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=15`. Set only for git network commands that the server runs.
- **Repo modes (finish step):**
  - `clone`: `/data` must be empty or missing. Run `git clone --branch main <remote> /data`; for an empty remote, clone then create `main`.
  - `existing`: `/data` must be a data repo (§1) with an `origin` remote. Its URL is shown for confirmation.
  - `empty`: `git init -b main`, an initial commit made with the server identity, and `origin` set if a remote URL was given.
- **Connection test (`POST /api/server/test/git`):**
  - **read:** `git ls-remote <remote>`;
  - **write:** in a temp repo with one empty commit, push to `refs/ancestry-setup/probe-<random>`, then delete that ref;
  - the result reports `read`, `write`, `empty` (no refs) and `has_main`;
  - errors are mapped to plain messages (`permission denied (key not added or read-only)`, `host key mismatch`, `network unreachable`), and the raw stderr is not shown.
- **Scheduler state machine** (server mode, configured):

  ```
  idle → fetching → (up to date | fast-forward | merging) → pushing → ok → idle
                                   ↘ conflict (stopped)         ↘ offline (backoff) → idle
  ```

  - **Triggers:** every `push_interval_minutes`; 60 s after the last commit made by the app (debounced, `onCommitted`); 5 s after start (catch-up); `POST /api/server/sync` (now). A run never overlaps another.
  - **Index catch-up at start** (`catchUpIndex`): the HEAD the index last matched is kept in `<state>/index-head`; a fresh clone (no record, empty index) is indexed in full, a different HEAD refreshes the changed paths.
  - **Everything runs under the per-repo write lock** (ADR-P3) with a 120 s budget. A lock wait over 30 s skips the run and counts as `busy`.
  - **fetch:** `git fetch origin main`.
  - **Classify `HEAD` vs `origin/main`:**
    - equal → done;
    - `origin/main` is an ancestor → push;
    - `HEAD` is an ancestor and the tree is clean → `git merge --ff-only origin/main`, then refresh the index for the changed paths (`git diff --name-only old..new`), then done;
    - both moved → `git merge --no-edit origin/main`, committed with the server identity and the trailer `Ancestry-Sync: merge`, then refresh the index and push.
  - **Conflict:** `git merge --abort` → state `conflict`, pushing stopped, audit event `git.sync.conflict`, owner banner. Committing continues locally. `POST /api/server/sync/resume` clears the state after the owner has resolved it.
  - **Errors:**
    - network or auth errors go to `offline`, with backoff 1, 2, 4, 8, 16, 32, 60 minutes (capped);
    - auth errors also get the audit event `git.sync.auth-failed`, once per error streak.
  - **A dirty work tree** with no app write in progress (a crash leftover) → state `blocked`; the app's recovery runs first.
- **Status** is kept in `/state/git-sync.json` and in memory: `{ state, last_success_at, last_attempt_at, ahead, behind, last_error?, conflict_since?, next_run_at }`.
- **Final push:** at shutdown, one bounded push attempt (10 s), skipped when the state is `offline` or `conflict`.

## 7. Server setup API (28.6)

All routes require an owner session (capability `settings`) and are listed in the 27.3 permission table.

**In not-configured mode**, the gate (`NOT_CONFIGURED_ALLOWED`, next to `SETUP_PHASE`) lets through:
- `GET/HEAD /api/health`;
- the auth setup, session, login and logout routes (`/api/auth/*` as in `SETUP_PHASE`, plus login and logout);
- `/api/server/*`;
- the SPA shell `GET /*`.

Every other route answers 503 `setup-required`, with the ProblemDetails `type` `.../setup-required` and `detail` "Finish setting up the server first."

| Method + path | Body | Answer |
|---|---|---|
| `GET /api/server/setup` | – | `{ server_mode: true, configured, phase: 'needs-config' \| 'finishing' \| 'ready' \| 'failed', fields: {…§3 shape}, deploy_key: { public_key, fingerprint } \| null, repo: { remote_url?, mode? }, progress?: { step, message, done?, total? }, error?: string, lan_urls: string[] }` |
| `POST /api/server/deploy-key` | `{ rotate?: boolean }` | `{ public_key, fingerprint }` (409 `key-exists` without `rotate`) |
| `POST /api/server/test/git` | `{ remote_url }` (`git@host:owner/repo.git` or `ssh://…`; https refused with a hint) | `{ read, write, empty, has_main, error? }` |
| `POST /api/server/test/blobs` | `{ driver, dir?, s3_endpoint?, s3_bucket?, s3_region?, s3_access_key_id?, s3_secret_access_key? }` (omitted secrets → the stored ones) | `{ ok, steps: [{ name: 'put' \| 'get' \| 'delete', ok }], error? }`. Test object: `ancestry-setup/probe-<random>`, deleted afterwards |
| `PUT /api/server/settings` | `{ repo?: { mode, remote_url? }, blob_store?: {…}, basics?: { git_identity_name, git_identity_email, push_interval_minutes } }` | `{ ok: true }`; 409 `field-locked`; 409 `config-read-only`; 422 validation. After setup, `repo` can't change (409 `repo-configured`) |
| `POST /api/server/finish` | – | 202 `{ phase: 'finishing' }`; 409 if a required step is missing (names it) |
| `GET /api/server/sync` | – | §6 status (configured server mode only; 404 in local mode) |
| `POST /api/server/sync` | – | 202, runs now (409 when a run is in progress) |
| `POST /api/server/sync/resume` | – | clears `conflict` and runs now |

Rules:
- **Local mode:** every `/api/server/*` route answers 404 (`not-server-mode`). The routes are registered in both modes so the permission table stays one table.
- **Required for finish:** repo (all modes), basics (name and email). Binaries are optional ("none" is allowed).
- **Progress during finish:** `clone` (git's progress parsed into done/total objects), then `context`, `index` (entities done/total), `schedulers`, `done`.
- **Audit events:** `server.settings.changed` (field names only), `server.deploy-key.created`, `server.setup.finished`, `server.setup.failed`.

## 8. Health, logs, shutdown (28.3)

- **`GET /api/health`** gains `status: 'starting' | 'setup-required' | 'ready'`, plus `server_mode: boolean`. The rest is unchanged.
  - Docker `HEALTHCHECK`: `node /app/docker/healthcheck.mjs` (no curl in the image), which asks `GET /api/health` and passes on a 200 (`setup-required` or `ready`). In `starting`, health answers 503 until ready, with the 180 s `start_period` covering the index rebuild.
  - Push status is **not** in the public health body.
- **Logs:**
  - server mode logs JSON lines (pino) to **stderr**, as in local mode; Docker captures it. *(Changed in 28.3 from "stdout": stdout stays reserved for MCP stdio frames, even with `MCP_TRANSPORT=both`.)*
  - a startup summary logs each setting's **source** (`env`, `toml`, `app`, `default`), never a secret value;
  - secrets are redacted by path (§4).
- **Shutdown:** the existing ordered sequence in `server/index.ts`. Server mode adds the final push (§6) after the write queue drains and before the index closes. Compose `stop_grace_period: 120s`: the bounded steps add up to about 87 s (HTTP 30 s, MCP 5 s, write queue 30 s, uploads 12 s, all shutdown hooks together 10 s). Hooks get `{ signal, queueIdle }`; the final push is skipped when the queue did not drain (28.3 review).
- **Warnings at start (server mode):**
  - plain http on a non-loopback bind (existing);
  - `/state` or `/data` on an Unraid user share: `/proc/self/mountinfo` shows the mount's filesystem type as `fuse.shfs` (28.7).

## 9. Dockerfile and compose reference (28.4)

`docker/Dockerfile`:
- **Base:** `ARG NODE_IMAGE=node:24-trixie-slim` (a floating tag on purpose, see `docs/operating/ci-cd.md`).
- **Stage `build`:** corepack pnpm (the version from `package.json`), `pnpm install --frozen-lockfile`, `pnpm -r build` (with `APP_VERSION`, `APP_REVISION`, `APP_BUILD_TIME` build arguments for the build info), then `pnpm install --frozen-lockfile --prod` in place to drop dev dependencies (`tsx` stays, for the CLIs). *(The plan had a separate `prod-deps` stage; as built it is this step.)*
- **Final stage:** the same base plus `git`, `openssh-client`, `tini`, `ca-certificates`, `libnss-wrapper` and `ffmpeg` (Debian has no ffprobe-only package; ffprobe gives audio/video uploads their duration, codec and dimensions, and `docker/smoke.sh` checks it). The health check is a Node script (`docker/healthcheck.mjs`, no curl). The entrypoint gives the compose uid a user entry through nss_wrapper when it has none, because OpenSSH refuses to run without one (found in 28.4).
  - Copy the whole `/app` tree from the build stage (`COPY --from=build /app /app`), after the in-place production install; only `packages/web/src` and the web `node_modules` are removed there. *(The plan copied `dist/` folders and production `node_modules` selectively.)*
  - `ENV NODE_ENV=production IMAGE_APP_VERSION=${APP_VERSION} HOST=0.0.0.0 PORT=3000 MCP_TRANSPORT=streamable-http HOME=/state/home TMPDIR=/state/tmp GIT_CONFIG_GLOBAL=/state/home/.gitconfig STATIC_SPA_REQUIRED=1`. The entrypoint then sets `OTLET_SERVER_MODE=on OTLET_CONFIG_DIR=/config OTLET_STATE_DIR=/state OTLET_DATA_REPO_ROOT=/data` and `OTLET_APP_VERSION` (from `IMAGE_APP_VERSION`) where they are unset or empty, after reading the pre-rename `ANCESTRY_*` names, so an old name still overrides them.
  - `ENTRYPOINT ["tini","--","node","/app/docker/entrypoint.mjs"]`. The entrypoint creates `HOME` and `TMPDIR`, checks the volumes are writable (with a clear message naming the uid), then starts the server.
  - `HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 CMD ["node", "/app/docker/healthcheck.mjs"]`.
  - No `USER` line (compose sets it); world-readable app files; no writable path outside the volumes.
- **Build arguments:** `APP_VERSION` (from `git describe`), recorded as an OCI label and reported by `appVersion()`.

`docker/docker-compose.yml`:

```yaml
services:
  otlet:
    build: { context: .., dockerfile: docker/Dockerfile, args: { APP_VERSION: "${APP_VERSION:-local}" } }
    image: otlet:${APP_VERSION:-local}
    user: "${PUID:-99}:${PGID:-100}"
    init: false            # tini is the entrypoint
    restart: unless-stopped
    stop_grace_period: 120s
    ports: ["${OTLET_PORT:-3000}:3000"]
    environment:           # every app setting passed through from the env file; empty = unset
      TZ: "${TZ:-UTC}"
      OTLET_S3_BUCKET: "${OTLET_S3_BUCKET:-}"   # … one line per setting in docker/stack.env.example
    volumes:
      - "${OTLET_APPDATA:?set OTLET_APPDATA}/config:/config"
      - "${OTLET_APPDATA}/state:/state"
      - "${OTLET_APPDATA}/data:/data"
    mem_limit: 2g
```

- `docker/stack.env.example` lists every setting (compose and app) with comments; it is the template for `docker/.env` or the Unraid stack's ENV file. (Until 2026-12-28 app settings lived in a separate `docker/otlet.env`.)
- `docker/smoke.sh` (the 28.4 test):
  1. build;
  2. run against temp volumes;
  3. wait for healthy (`setup-required`);
  4. confirm the image holds no `.otlet*`, `*.db` or key files outside the mounts;
  5. confirm the process uid is the one requested;
  6. down, up, health again;
  7. clean up.

## 10. Unraid layout and operations outline (28.7)

- **Paths:**
  - `OTLET_APPDATA=/mnt/cache/appdata/otlet` (or the pool's name), with the appdata share on the pool, Exclusive Access on and the mover off;
  - folders `config`, `state`, `data`, owned by `99:100`.
- **Install (Story 28.8):** the Unraid Docker template `docker/unraid/otlet.xml`: repository `ghcr.io/joezilla/otlet:latest`, port 3000, the three paths, `TZ`, extra parameters `--user 99:100 --stop-timeout 120 --memory 2g`, and every optional setting as a blank advanced variable (blank = unset; secrets masked).
- **Update:** CI publishes `:latest` on every passing push to `main` (`docs/operating/ci-cd.md`). Unraid shows *update ready*; back up `state/`, then click **Update**.
- **Rollback:** stop, restore the `state/` backup, set the tag to the previous `sha-<commit>`, apply.
- *(Until 2026-12-28 this section described Compose Manager Plus with an image built on the box from a checkout; that path still works, see `running-with-docker.md`.)*

## 11. Test plan per story

| Story | Tests |
|---|---|
| 28.2 | Resolver unit tests (defaults unchanged; absolute and overlap rules); every state user follows `OTLET_STATE_DIR` (index, auth, blob cache and outbox, ledger, MCP settings, lock); settings precedence (env > toml > app > default) and locked-field reporting; atomic 0600 writes; the grep guard; `state:move` (refuses when locked, verifies, keeps the old copy); the full suite unchanged with no new variables |
| 28.3 | Server mode implies auth and refuses an explicit off; health `status` values; settings-source summary contains no secrets (log capture); final push skipped offline; JSON logs |
| 28.4 | `docker/smoke.sh` (build, health, no state in the image, uid, recreate); compose config validation (`docker compose config`) |
| 28.5 | Against a temp bare remote: push when ahead; fast-forward with index refresh; merge when both moved; conflict stops pushing and resumes; offline backoff; scheduler debounce; deploy-key generation and `known_hosts`; `GIT_SSH_COMMAND` built correctly; under the write lock (no overlap with a write) |
| 28.6 | Not-configured gate (503 elsewhere, allowed list works); API validation and locked fields; repo modes (clone from a temp bare remote over `file://` in tests, existing, empty); blob test with the local driver (MinIO when `OTLET_TEST_MINIO=1`); finish switches to ready in place; failure stays in setup; secrets never in responses; web component tests per step; one end-to-end test from empty volumes to a working app |
| 28.7 | The `/mnt/user` detection unit test (mountinfo fixture); docs present; owner's acceptance run on the box |
