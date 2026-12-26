# Story 28.1: Deployment ADR (ADR-P5): Unraid, home network, three volumes

Status: done

<!-- Created 2026-12-25 by bmad-create-story. Epic 28 (v1.5 Platform, phase C), as re-scoped by SCP 2026-12-25. Gate: no Epic 28 implementation story (28.2–28.7) starts before ADR-P5 is Accepted by the owner. Design story: Markdown only, no runtime code, no data changes. Can run during the 26.7 trial week. -->

## Story

As the owner of the archive,
I want the self-hosted deployment written down (one container on my Unraid server, on the home network, with settings, state and the GitHub checkout on mounted volumes, a first-run wizard, and a clear rule for which copy writes), with alternatives and consequences, plus a spec precise enough to build 28.2–28.7 from,
so that the server is set up once, keeps nothing inside the container, never fights my Mac over git, and every later story builds the same design.

## Context

### Approved direction (SCP 2026-12-25, owner decisions D1–D6)

| # | Decision |
|---|---|
| D1 | **Home network only** at first. Auth mode is on. Plain `http://<unraid-ip>:<port>` is accepted, with the existing startup warning. Remote access is Epic 30. |
| D2 | **Nothing inside the container.** Three mounted volumes: `/config` (settings, secrets at mode 0600, deploy key), `/state` (`auth.db`, index, blob cache, outbox), `/data` (the GitHub checkout). The image holds only app code. |
| D3 | **First-run setup wizard**, extending the existing `/setup`, in a new "not configured" start-up mode. Environment variables override and lock wizard fields. Afterwards the same screens live under Settings → Server (owner only). |
| D4 | **The Unraid copy is the primary writer.** The Mac uses it over the LAN through the browser and MCP over HTTP. Local mode stays for offline work. |
| D5 | **The image is built on Unraid** from a git checkout of the app. Publishing to GHCR is deferred to Epic 30. |
| D6 | **A Compose file** run through Unraid's compose plugin. |

Also from the SCP:
- **Terminology:** server mode (the always-on instance: auth on, scheduled push, settings from `/config`) vs local mode (the Mac, unchanged).
- **Risks:** two writers; SQLite on `/mnt/user`; secrets over plain http on the LAN; a stranger claiming a new install; the 26.7 re-clone; shutdown with queued writes.

### What exists today (surveyed 2026-12-25 on `dev` at 934340e)

| Area | Today | Where |
|---|---|---|
| Config file | `.ancestry-manager.toml` is always read from `process.cwd()`. It is never written by the app. A hand-rolled parser reads flat `key = "value"` lines (`data_repo_root`, `git_identity_name`, `git_identity_email`) plus the `[blob_store]` and `[auth]` tables. | `server/src/context.ts:444–480`, `server/src/index.ts:110`, `scripts/shared.ts:33`, `core/src/config/toml-table.ts` |
| Data repo root | `ANCESTRY_DATA_REPO_ROOT`, otherwise `data_repo_root` in the toml. **The server throws at start if neither is set.** | `context.ts:138–149` |
| State folder | Hard-coded `<data repo>/.ancestry-manager-state/`, with its own `.gitignore` (`*`). | Listed in the table below |
| Env vars (app, non-test) | `ANCESTRY_DATA_REPO_ROOT`, `PORT`, `HOST`, `LOG_LEVEL`, `NODE_ENV`, `MCP_TRANSPORT`, `MCP_HTTP_TOKEN`, `MCP_ALLOWED_HOSTS`, `STATIC_SPA_ROOT/DISABLED/REQUIRED`, `ANCESTRY_AUTH`, `ANCESTRY_TRUST_PROXY`, `ANCESTRY_PUBLIC_ORIGIN`, `ANCESTRY_SESSION_IDLE_DAYS/MAX_DAYS`, `ANCESTRY_BLOB_DRIVER`, `ANCESTRY_BLOB_DIR`, `ANCESTRY_S3_ENDPOINT/BUCKET/REGION/ACCESS_KEY_ID/SECRET_ACCESS_KEY`, `ANCESTRY_SIGNED_URL_SECONDS`, `ANCESTRY_SIGNED_URL_MEDIA_SECONDS`, `ANCESTRY_BLOB_REDIRECT`, `ANCESTRY_BLOB_CACHE_DIR`, `ANCESTRY_BLOB_CACHE_MAX_BYTES`, `ANCESTRY_WRITE_LOCK_TIMEOUT_MS`, `ANCESTRY_TX_WRITE_CONCURRENCY`, `ANCESTRY_BATCH_CHUNK_SIZE`, `ANCESTRY_GIT_FSMONITOR`, `ANCESTRY_PERF*`, `ANCESTRY_MIGRATION_REPORTS` | grep of `packages/server/src`, `packages/core/src`, `scripts` (T2 re-derives this from the code) |
| Precedence | Env wins over the toml, and an empty env var counts as unset. This holds for blob store and auth. | `core/src/blobs/config.ts` `loadBlobStoreConfig`, `server/src/auth/mode.ts` |
| Secrets in the file | R2 keys may already sit in `[blob_store]`. Parse errors name the line number and key, never the content. | `core/src/blobs/config.ts` |
| Network bind | `HOST` defaults to `127.0.0.1`. A non-loopback bind serves the web app and REST API only with auth on (FR65/NFR16, ADR-P4). With auth off, only token-protected `/mcp` is served. | `server/src/transport/http-exposure.ts` |
| Cookie / origin | The cookie is `Secure` only for an https request or an https public origin, so plain http works on the LAN. `ANCESTRY_PUBLIC_ORIGIN` must be https (plain http only for localhost), so it stays unset on the LAN. | `auth/plugin.ts:185`, `auth/mode.ts:107` |
| First owner | One-time setup code printed at startup. `/setup` and `POST /api/auth/setup`. Everything else answers 503 `setup-required` until an owner exists. `pnpm auth:add-user` works headless. | Story 27.2, `auth/plugin.ts:105` (`SETUP_PHASE`) |
| Health | `GET /api/health` is public and works during setup. It returns `{ok, version, blob_store{configured, driver, outbox}}`. There is no `/healthz` and no readiness state (e.g. "rebuilding index"). | `routes/health.ts`, `auth/permissions.ts:41` |
| Shutdown | SIGINT/SIGTERM handled in order: close SSE, `app.close()` (up to 30 s), MCP close, stop the blob drainer, flush batch buffers, wait for the write queue, close the index, release the lock. | `server/src/index.ts:189–…` |
| SPA | Served by the API server from `packages/web/dist` or `STATIC_SPA_ROOT`. No separate web server is needed. | `server/src/plugins/static-spa.ts` |
| Native module | better-sqlite3 13 (N-API). glibc prebuilds exist, which favours a Debian base image. | `core/package.json` |
| Git identity | `git_identity_name/email` in the toml (flat keys). In auth mode 27.3 makes the acting user the author. | `context.ts:448–458`, Story 27.3 |
| Run model in the architecture | Docker as "v1.0 secondary mode", `node:lts-alpine`, port bound to `127.0.0.1`, mounts "data repo + config file". **Out of date** (SCP 2026-12-25 §4.5). | `architecture.md` ~l.770–835 |
| UX | The journey table says "Open app for the first time … no setup wizard" (local-mode intent). The route list has `/login` and `/setup`. There is no first-run flow and no Settings → Server. | `ux-design-specification.md` l.138, l.559–560 |
| project-context | "No CORS, ever. Single origin: localhost, or a same-origin proxy (Vercel rewrite) when hosted"; "Docker deployment as v1.0 secondary mode"; "streamable-http (Docker)". | `project-context.md` l.31, l.113, l.127, l.257 |

**Every user of the state folder** (each must follow `ANCESTRY_STATE_DIR` in 28.2; T2 confirms the list):

| File or folder in `.ancestry-manager-state/` | Owner (code) |
|---|---|
| `index.db` (+ WAL) | `core/src/index-db/database.ts:88` (`indexDatabasePath`) |
| `auth.db` | `core/src/auth/store.ts:107` |
| `.gitignore` (`*`) | `STATE_DIR_GITIGNORE`, written by `database.ts`, `auth/store.ts`, `backup/import.ts:308` |
| `server.lock` | `server/src/context.ts:55` |
| `mcp-http.json` | `server/src/settings/mcp-http-settings.ts:23` |
| `blob-cache/`, `blob-outbox/` | `core/src/blobs/config.ts:199–201` |
| `blob-uploads.log` (GC grace ledger) | `core/src/attachments/upload-ledger.ts:16` |
| `thumbs/` (legacy), `thumbs-retired` marker | `server/src/attachments/thumbnails.ts`, `context.ts:265` |
| Others found by T2 | `core/src/attachments/{content,audit}.ts`, `core/src/migrations/blob-migration.ts`, `scripts/{staging/archive,blobs/store-cli,migrate/blobs,perf/*}.ts` |

Not state (stays in `/data`, tracked): `.ancestry-layout.json` (26.6 layout marker).

### Facts about the owner's setup (counts only; gathered 2026-12-25)

- Working tree about 200 MB (14,151 tracked files). `.git` 2.8 GB until 26.7 T11, then about 46 MB.
- State folder about 84 MB (index 47 MB). Index rebuild about 8 s.
- Dev server RSS about 260 MB. R2 holds about 3.0–3.6 GB of binaries.

### Platform facts (web, 2026-12-25; re-check in 28.4/28.7)

- **Unraid compose plugin:** the original Docker Compose Manager (dcflachs) is **deprecated**. Its successor in Community Applications is **Compose Manager Plus** (mstrhakr), which supports per-stack external compose and env paths and Compose v5. A separate plugin, StaXX, targets Unraid 7.2+. ([forum](https://forums.unraid.net/topic/197334-plugin-compose-manager-plus), [CA listing](https://ca.unraid.net/apps/compose-manager-plus-0wft8je0ra0zhy), [docs](https://raw.githubusercontent.com/mstrhakr/compose_plugin/HEAD/docs/configuration.md))
- **SQLite on Unraid:** forum reports tie SQLite corruption to databases reached through the FUSE user share (`/mnt/user/...`), particularly together with the mover or backups, and to switching an existing database between `/mnt/user` and `/mnt/cache` paths. The common advice is a direct pool path (`/mnt/cache/appdata/...` or the pool's name), the share kept on the pool, and Exclusive Access on. The evidence is anecdotal. ([forum 55028](https://forums.unraid.net/topic/55028-mntuserappdata-vs-mntcacheappdata/), [forum 80439](https://forums.unraid.net/topic/80439-downgraded-back-to-667-due-to-sqlite-corruption/), [forum 192903](https://forums.unraid.net/topic/192903-sqlite-database-corruption-again/))
- **Node image:** the official `node` image publishes `24-trixie-slim` (Debian 13; `krypton`/`lts` aliases). 24.x `bookworm-slim` tags may no longer be maintained. ([Docker Hub node](https://hub.docker.com/_/node), [nodejs/docker-node](https://github.com/nodejs/docker-node))
- Unraid's default container user and group are 99:100 (`nobody:users`), and appdata is owned by them.

## Acceptance Criteria

1. **ADR-P5 "Self-hosted deployment (Unraid first)" in `architecture.md`**, in the section "v1.5 Platform decisions (ADR-P1…)", after ADR-P4.
   - Same parts as ADR-P1/P2/P4: Status (Proposed → Accepted on owner approval), Context, Decision, Alternatives considered (each with its reason for rejection), Consequences, Affects (FRs/NFRs, stories).
   - It decides at least:
     - **(a) Topology.** One container, one published port, LAN only. The server serves the SPA, REST, SSE, `/mcp` (Streamable HTTP, personal tokens per ADR-P4) and later `/s/*` from one origin; still no CORS. One replica only: the per-repo write lock and SQLite are per process, so say how a second instance is prevented (`server.lock` in `/state`). MCP over stdio is not used in the container. Include a topology diagram (Mermaid or ASCII): browser, Mac (browser + MCP client), Unraid container, GitHub, R2.
     - **(b) Server mode vs local mode.**
       - How server mode is turned on (recommend an explicit `ANCESTRY_SERVER_MODE=on`, set in the image, vs inferring it).
       - What it changes: auth required (refuses to start with auth off); JSON logs; scheduled push; not-configured start allowed; Settings → Server shown.
       - What stays identical to local mode.
       - Local mode must not change at all (the v1.5 gate). The wizard never appears in local mode, consistent with the UX "no setup wizard" line.
     - **(c) The three volumes.** A table of every file the app reads or writes, mapped to `/config`, `/state` or `/data` (from the state-folder table above, confirmed by T2), with file modes. Also: the optional `/blobs` for the local blob driver; what may be read-only; and that the image contains no config, secrets or data. Say which folders must be on an Unraid pool path (`/state` certainly; `/data` recommended, since git also does many small writes).
     - **(d) Settings: sources, precedence and the file the app writes.**
       - Today the toml is hand-edited and read-only to the app. The wizard needs to write settings. Decide the format and file:
         - option A: the app rewrites `.ancestry-manager.toml` (needs a real TOML writer and loses comments);
         - option B: a separate app-owned file in `/config` (e.g. `server-settings.json`, mode 0600) for wizard-written values, with the human toml kept read-only;
         - say where secrets go (in that file, or a separate `secrets.json`).
       - The precedence chain, e.g. env > human toml > app-written file > defaults. How a locked field is reported ("set by the environment" / "set in the config file").
       - How `ANCESTRY_CONFIG_DIR` finds the files (file name kept as `.ancestry-manager.toml` or not).
       - That scripts (`scripts/shared.ts`) resolve the same way.
     - **(e) `ANCESTRY_STATE_DIR`.** Default: today's location. Rules:
       - it must not be inside the data repo's tracked tree when set;
       - it must not overlap `/data` or the blob cache rules in `blobs/config.ts`;
       - `.gitignore` handling when outside the repo.
       - How an existing Mac state folder is moved (`state:move`, 28.2), and that local mode needs nothing new.
     - **(f) Not-configured start-up mode** (contract only; built in 28.6).
       - What counts as "configured".
       - Which routes answer (`/api/health`, auth setup, the wizard API, the SPA shell).
       - That `auth.db` in `/state` exists before any repo, so sign-in comes first.
       - The switch to full mode in place (build the context, rebuild the index, start the schedulers) without a restart.
       - What happens if the switch fails (stay in setup with the error shown).
       - The wizard steps and their order: setup code → owner → data repo → binaries → basics → finish.
       - That no secret is accepted before the owner signs in.
     - **(g) Git on the server and the writer rule.**
       - **Credentials:** an ed25519 deploy key with write access, generated by the app, kept in `/config/ssh/` at mode 0600. Used through `GIT_SSH_COMMAND` with `IdentitiesOnly` and a pinned `known_hosts` for github.com. Say where the pinned keys come from (GitHub's published SSH key fingerprints, checked at setup) and how they are rotated. HTTPS with a token as an alternative is considered and rejected or kept.
       - **Writer rule (D4):** the server is primary.
         - The push schedule (interval and after-approval trigger), with fetch first, then fast-forward or rebase.
         - What "conflict" means. The proposal is to stop pushing, keep committing locally, show an owner banner and record an audit event. Recovery steps.
         - The branch (`main`).
         - How the Mac works: "use the server" (browser + MCP over the LAN); an offline local-mode session (pull before, push after, the server rebases); what is unsafe (two copies editing the same entity offline).
       - **Commit identity:** the acting user in auth mode (27.3). The server's own identity (scheduled or recovery commits) comes from the wizard's basics.
       - **26.7:** the Unraid clone joins the re-clone list for T11.
     - **(h) Image and runtime.**
       - Base `node:24-trixie-slim` (or bookworm-slim, with the reason). Multi-stage, git and openssh-client included, production dependencies only.
       - An init process for signals (`tini` or compose `init: true`).
       - Runs as non-root: compare compose `user: "99:100"` (no root at all; works with any uid if the image needs no writable path outside the volumes) against a root entrypoint that drops to PUID/PGID (linuxserver style).
       - `HOME`/temp paths for a uid with no home; `HEALTHCHECK`.
       - Target image size and memory guidance: 512 MB is the minimum, 1 GB recommended.
       - Built on Unraid from a git checkout (`docker compose build`), tagged with the app version (`git describe`).
     - **(i) Network on the LAN.**
       - `HOST=0.0.0.0` inside the container and the port mapping. `MCP_TRANSPORT=streamable-http`.
       - Auth on (required by server mode and by the existing network-bind rule). The plain-http warning stays.
       - `ANCESTRY_PUBLIC_ORIGIN` and `ANCESTRY_TRUST_PROXY` stay unset (Epic 30 sets them).
       - `MCP_HTTP_TOKEN` is refused with auth on (27.4).
       - How the Mac's MCP client is configured (personal token, LAN URL). The 27.7 deferred item: the MCP panel shows `127.0.0.1` until 28.6.
     - **(j) Health and readiness.** Decide whether the Docker `HEALTHCHECK` uses the existing public `/api/health` (extended with a readiness field: starting / setup-required / rebuilding-index / ready) or a new `/healthz`. Health never reveals data, and push status is visible to the owner only (28.5).
     - **(k) Shutdown.** The existing ordered shutdown (`index.ts`) is the contract. Set the compose `stop_grace_period` (60 s proposed) against the 30 s HTTP drain plus flush and write-queue time. Say what 28.3 still has to add (e.g. a bound on the blob-upload wait, a final push attempt or not).
     - **(l) Backup, restore, upgrade, rollback.**
       - GitHub holds the data; R2 holds the binaries (master).
       - `/config` and `/state` must be backed up: `auth.db`, and `blob-outbox/`, which holds uploads not yet in R2. The index is rebuildable.
       - How (the Appdata Backup plugin or a script, and when, given that SQLite and the outbox need a quiet moment or a stop).
       - **Rollback caveat:** `auth.db` and `index.db` migrations are forward-only. Rollback = previous image tag plus the `/state` backup taken before the upgrade (or an index rebuild). State this in the ADR.
     - **(m) Unraid specifics.**
       - Appdata paths on the pool (`/mnt/cache/appdata/ancestry-manager/{config,state,data}` or the pool name), Exclusive Access on, no mover for that share.
       - Never switch an existing `/state` between `/mnt/user` and pool paths.
       - The start-up warning when `/state` resolves under `/mnt/user` (28.7).
       - Compose Manager Plus (the original plugin is deprecated). An env file for secrets outside the compose file.
     - **(n) What Epic 30 adds later:** remote access (Tailscale Serve or a reverse proxy, then `ANCESTRY_PUBLIC_ORIGIN`/`ANCESTRY_TRUST_PROXY`), GHCR images, cloud hosting, NFR31. The design must not block it: one origin, no CORS, proxy trust by CIDR.
   - **Alternatives considered** include at least:
     - the 2026-12-22 Vercel split (the 120 s rewrite limit, no fixed egress IPs, the repo-size dependency; kept as background for Epic 30);
     - an Unraid XML template instead of Compose;
     - a linuxserver-style s6 image with PUID/PGID;
     - Docker named volumes instead of bind mounts;
     - keeping the state folder inside the checkout;
     - two containers (app + Caddy) on the LAN;
     - building on the Mac and pushing to a registry;
     - the Mac staying primary with the server as a pull-only mirror;
     - HTTPS + personal access token instead of a deploy key.
   - **Consequences** include: the work in 28.2 (every state-folder user), 28.3, 28.5 and 28.6; local mode unchanged; the effect on the owner's current MCP clients (they move to a personal token on the LAN URL); the 26.7 re-clone; memory and disk on the box.
2. **Implementation spec `docs/design/server-deployment-spec.md`**, the contract 28.2–28.7 are built from (style of `blob-storage-spec.md` and `identity-access-spec.md`). Numbered sections:
   - §1 modes (local, server, not-configured) and the start-up sequence as a state diagram;
   - §2 volume map: every file with path, mode, owner module and whether it is backed up;
   - §3 settings table, **one row per setting, generated from the code** (env var, file key, wizard step or "env only", default, secret yes/no, local/server/both), plus the precedence algorithm and the locked-field rule;
   - §4 the app-written settings file and secrets file: format, schema, mode, atomic write (temp + rename), never logged;
   - §5 `ANCESTRY_CONFIG_DIR` / `ANCESTRY_STATE_DIR` resolution rules and the `state:move` procedure;
   - §6 git on the server: key generation, `GIT_SSH_COMMAND`, `known_hosts`, clone/reuse/refuse rules, the push scheduler state machine (idle → fetching → rebasing → pushing → ok | conflict | offline), backoff numbers, the owner banner and the audit events;
   - §7 the wizard API (routes, request/response shapes in the ProblemDetails error style, permissions in the 27.3 table format, and which are in `SETUP_PHASE`), step validation, the connection tests (git read/write, R2 put/get/delete of a test object), and progress reporting for clone and index;
   - §8 health and readiness response shape;
   - §9 Dockerfile and compose reference (the sketch 28.4 finalizes): base image, user, init, volumes, env file, ports, `stop_grace_period`, healthcheck;
   - §10 Unraid layout and a backup/upgrade/rollback outline (28.7 expands it into the runbook);
   - §11 the test plan per story (temp repos, a temp bare remote, MinIO or the local driver, a container smoke test script).
3. **Architecture text updates** (SCP 2026-12-25 §4.5):
   - "Run model" (~l.770–835): rewrite the Docker mode as server mode on the LAN with auth on, three volumes and Debian-slim, pointing to ADR-P5. Keep the native run. Replace the Alpine Dockerfile and compose sketches with a pointer to spec §9, or with updated sketches.
   - The v1.5 intro (~l.942): ADR-P5 is written.
   - ADR-P4 lines ~1136 and ~1265: the "Vercel serves the SPA and rewrites…" sentence becomes "the server serves the SPA, API, `/mcp` and `/s/*` from one origin (ADR-P5); a later cloud setup (Epic 30) must keep one origin".
   - The MCP transport paragraph (~l.630) and the cross-cutting rows (~l.1397–1402) that say "Docker = localhost-only".
   - The source tree (~l.1725): `docker/` is a v1.5 deliverable (28.4).
4. **UX specification updates** (SCP §4.6):
   - Add a "First-run setup (server mode)" flow: the six steps, progress and back/next, locked fields, secrets shown as "set" with Replace, connection-test results, clone and index progress, and failure states (key not added to GitHub, wrong R2 keys, network down).
   - Add **Settings → Server** (owner only): repo, binaries and basics, plus the push status and conflict banner.
   - Reconcile l.138: the "no setup wizard" line stays true for local mode, and the wizard is only for a fresh server install.
   - Routes added to the route list (e.g. `/setup` extended, `/settings/server`).
   - No screen designs (28.6 does those).
5. **PRD updates** (SCP 2026-12-25 §4.4), with a frontmatter changelog entry:
   - FR56: server-mode scheduled push, fetching first; a conflict stops pushing and alerts the owner.
   - FR66: local mode fully offline; server mode needs network access for git and the blob store.
   - FR80: self-hosted server deployment (v1.5).
   - New FR81: the first-run wizard, with env vars locking its fields.
   - NFR31: scoped to cloud hosting (Epic 30).
   - Leave the other open SCP 2026-12-22 §4.7 items for `bmad-edit-prd`, and say so in the changelog.
6. **"Decisions for the owner" list** at the end of ADR-P5, each with a recommendation. At least:
   - how server mode is turned on (1b);
   - the settings file format and where secrets live (1d);
   - the config file name in `/config` (1d);
   - non-root by compose `user:` vs PUID/PGID entrypoint (1h);
   - the base image (1h);
   - the push interval and after-approval trigger (1g);
   - the conflict behaviour (1g);
   - deploy key vs HTTPS token (1g);
   - `/api/health` extended vs `/healthz` (1j);
   - `stop_grace_period` (1k);
   - the backup method (1l);
   - where `/data` lives (pool vs array) (1m).
   - The story stays **in review** until the owner answers. Answers are recorded in the ADR and Status moves to Accepted.
7. **After acceptance:** apply the project-context.md edits (l.31, l.113, l.127, l.257: Docker is a v1.5 server mode on the LAN with auth on; the single origin is the server itself; there is no Vercel rewrite in v1.5) and mark story 28.1 done.
8. **No runtime code changes, no data changes.** Nothing under `packages/` or `scripts/` changes and no dependency is added. A throwaway inventory script, if used, lives in the scratchpad. No command touches the owner's data repo, except read-only sizes if needed (reported as sizes and counts only). Don't stop or restart the owner's server.

## Tasks / Subtasks

- [x] T1. Read the inputs (AC 1–5)
  - [x] SCP 2026-12-25 (all), SCP 2026-12-22 §3 and §4.4 (background), sprint plan v1.5.
  - [x] Architecture: ADR-P1/P2/P4 (format and the parts that touch deployment), Run model, MCP transport, cross-cutting table, source tree.
  - [x] PRD FR56, FR65, FR66, NFR16, NFR31; UX l.138 and l.550–570; project-context l.31, 113, 127, 257.
  - [x] Specs: `docs/design/identity-access-spec.md` §1 (modes), §4 (permission table format), §9 (proxy); `docs/design/blob-storage-spec.md` (cache and outbox); `docs/operating/{auth-mode,mcp-over-http,blob-store,backup-restore-procedure,running-natively}.md`.
- [x] T2. Inventory from the code (AC 1c, 1d, 2 §2–§3)
  - [x] Every env var and toml key the server, core and scripts read, with its default and whether it is a secret. Generate the list with grep or a scratch script; don't type it from memory. Include `HOST`, `PORT`, `MCP_*`, `STATIC_SPA_*`, `ANCESTRY_*`, `LOG_LEVEL`, `NODE_ENV`.
  - [x] Every path under `.ancestry-manager-state/` and every `process.cwd()` config read (server, core, scripts), with the owning module. Confirm or correct the two tables in Context.
  - [x] The routes in `SETUP_PHASE` and the permission-table entries the wizard API will need (27.3 completeness test: new routes must be listed).
- [x] T3. Check current platform facts (AC 1h, 1m)
  - [x] Node 24 slim tags (trixie vs bookworm) and better-sqlite3 13 prebuild support for the chosen glibc and arch (amd64; say whether arm64 matters).
  - [x] GitHub's published SSH host key fingerprints (the source for pinned `known_hosts`).
  - [x] Compose Manager Plus: current Unraid support, env-file and external-path handling.
  - [x] Unraid Appdata Backup plugin behaviour (stops containers or not).
  - [x] Cite the sources in the ADR.
- [x] T4. Write ADR-P5 in `architecture.md` (AC 1, 6): Status Proposed, with a topology diagram and the "Decisions for the owner" list.
- [x] T5. Write `docs/design/server-deployment-spec.md` (AC 2), including the generated settings table and the volume map.
- [x] T6. Architecture text updates (AC 3).
- [x] T7. UX spec updates (AC 4).
- [x] T8. PRD updates with a changelog entry (AC 5).
- [x] T9. Self-check
  - [x] Every AC 1 item (a–n) is answered in the ADR or the spec, with a cross-reference.
  - [x] Every env var, toml key and state file found in T2 appears exactly once in spec §2/§3.
  - [x] No remaining text in architecture, UX or PRD plans a Vercel front end for v1.5 (grep `Vercel`; Epic 30 background mentions are fine).
  - [x] Markdown renders (tables, Mermaid).
  - [x] No names, IDs, secrets or real tokens anywhere (examples use obvious fakes such as `amt_EXAMPLE…`).
- [x] T10. Commit on `dev` (docs only). Set the story to **review** and present the "Decisions for the owner", numbered.
- [x] T11. After the owner's answers: record them in the ADR, set Status to Accepted, apply the project-context.md edits (AC 7), set the story to done, update sprint-status, and fast-forward `main` to `dev` in `~/src/ancestry_manager` (`git merge --ff-only dev`, then `pnpm install --frozen-lockfile`, `cd packages/core && npx tsc -b --force`, `curl localhost:3000/api/health`).

## Dev Notes

### Guardrails

- **Design story.** The deliverables are Markdown: ADR-P5, the spec, and the architecture, UX and PRD edits. **No code under `packages/` or `scripts/`**, no Dockerfile yet (28.4), and no dependency.
- **Model it on 26.1 and 27.1.**
  - `26-1-storage-adr-and-spec.md` and `27-1-auth-adr.md` set the story shape.
  - ADR-P1/P2/P4 set the ADR shape (Status / Context / Decision / Alternatives / Consequences / Affects, then "Decisions for the owner").
  - `blob-storage-spec.md` and `identity-access-spec.md` set the spec style: numbered sections, exact names and shapes, tables.
- **Local mode is untouchable.** No new required settings, no wizard, no behaviour change on the Mac. Every new setting defaults to today's behaviour. Treat the v1.5 gate ("local-mode owner workflow no slower, no extra clicks") as a hard constraint.
- **Deny by default stays.** Any wizard or Settings → Server route must be in the 27.3 permission table (the completeness test fails otherwise). Setup-phase routes are the only unauthenticated additions, and they must be listed in `SETUP_PHASE`.
- **Secrets:**
  - never in the data repo, never in logs, never sent back to the browser;
  - file mode 0600 and written atomically;
  - examples in docs use fakes.
  - The owner's R2 keys live in the main checkout's `.env`: never read or print them for this story.
- **Privacy:** sizes and counts only, never names, IDs or record contents.
- **Branch rules:**
  - Work in `~/src/ancestry_manager-dev` on `dev`, commit on `dev` only, never push.
  - Fast-forward `main` only after the story is done (T11).
  - Don't touch `nohup.out` or `restart.txt` in the main checkout.
- **Docs location:** `architecture.md`, `prd.md`, `ux-design-specification.md`, `epics.md` and `project-context.md` live under `_bmad-output/`, which the installer doesn't regenerate, so they're safe to edit.

### Questions the ADR must not dodge (from the survey)

1. The wizard has to **write** settings, but today the app never writes the toml and parses it with a 20-line hand-rolled reader. The file format decision (1d) drives 28.2 and 28.6.
2. `auth.db` sits in the state folder **inside the data repo**. The wizard needs sign-in before any repo exists, so `ANCESTRY_STATE_DIR` is a hard prerequisite of 28.6, not a nicety.
3. `blob-outbox/` holds uploads that are **not yet in R2**. Losing `/state` before the queue drains loses binaries, so backup and shutdown rules must cover it.
4. Forward-only migrations in `auth.db` and `index.db` make "roll back to the previous image" unsafe without a `/state` backup.
5. GC safety (26.4) uses the upload ledger in the state folder and an upstream check, both per clone. With the server primary, say whether `blobs:gc --delete` runs on the server only (recommended) and what the Mac may still do.
6. The existing graceful shutdown already drains in order. 28.3 extends it rather than rewriting it.
7. `/api/health` is already public and in `SETUP_PHASE`. Reuse it unless there's a reason not to.

### Previous story intelligence

- **27.7 (done):**
  - The web layer has `useSession` modes `local | auth | unreachable`, and `/setup` is the first-owner screen.
  - The wizard extends that screen and flow: don't build a second setup route.
  - The deferred item "MCP panel shows 127.0.0.1 in auth mode" lands in 28.6.
- **27.2 / 27.4:**
  - The setup code lives in memory and is printed at start.
  - `MCP_HTTP_TOKEN` with auth on refuses to start.
  - The Settings-screen token is imported as an owner token when auth is turned on.
  - The owner's current MCP client token was rejected (401) on :3000 earlier this session, which is unrelated to this story. Mention the move to a personal token in the ADR consequences.
- **26.x:**
  - Blob cache and outbox overlap checks in `blobs/config.ts` must keep working when the state folder moves.
  - `backup:export` defaults to data-only, and `--with-blobs` is the full export.
  - 26.7 T11 (history rewrite to a new GitHub repo) happens on the owner's go after about 2027-01-01. The Unraid clone must be re-cloned then.

### Git intelligence (recent commits on dev)

- `934340e` docs(planning): SCP 2026-12-25 (Epic 28 re-scope). This is the source of this story.
- `5817415`, `f6f2d42`, `8527612`: Story 27.7 (auth UI). They show the `/setup` and Settings patterns the wizard extends.
- `9032d23`: 27.4 review (token hygiene, the `MCP_HTTP_TOKEN` refusal with auth on).

### References

- `_bmad-output/planning-artifacts/sprint-change-proposal-2026-12-25.md` (all; §2.4 code facts, §2.5 risks, §4.1 stories 28.2–28.7, §4.4 PRD, §4.5 architecture, §4.6 UX)
- `_bmad-output/planning-artifacts/sprint-change-proposal-2026-12-22.md` §3, §4.4 (superseded background)
- `_bmad-output/planning-artifacts/epics.md` Epic 28 (~l.2452–2532)
- `_bmad-output/planning-artifacts/architecture.md` Run model (~l.770), MCP transport (~l.630), v1.5 decisions (~l.942), ADR-P4 (~l.1136, ~l.1265), cross-cutting table (~l.1397), source tree (~l.1725)
- `_bmad-output/planning-artifacts/prd.md` FR56 (l.768), FR65–66 (l.780–781), NFR16 (l.831)
- `_bmad-output/planning-artifacts/ux-design-specification.md` l.138, l.559–560
- `_bmad-output/project-context.md` l.31, l.113, l.127, l.257
- Code: `packages/server/src/context.ts`, `index.ts`, `transport/http-exposure.ts`, `auth/{mode,plugin,permissions}.ts`, `routes/health.ts`, `plugins/static-spa.ts`, `settings/mcp-http-settings.ts`; `packages/core/src/{index-db/database.ts,auth/store.ts,blobs/config.ts,attachments/upload-ledger.ts,config/toml-table.ts,backup/import.ts}`; `scripts/shared.ts`
- Docs: `docs/design/{blob-storage-spec,identity-access-spec}.md`, `docs/operating/{auth-mode,mcp-over-http,blob-store,backup-restore-procedure,running-natively}.md`
- Web: see "Platform facts" above.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Inventory of env vars, toml keys and state-folder users by grep over `packages/server/src`, `packages/core/src`, `scripts` (2026-12-25); results are in spec §2–§3.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- ADR-P5 written in `architecture.md` (after ADR-P4) with a topology diagram, 12 decisions, alternatives, consequences and 14 "Decisions for the owner".
- **Accepted on the owner's standing instruction** (2026-12-25: "go through this entire epic … accepting the recommendations"). All 14 recommendations are recorded as answers. The owner reviews in the morning.
- Decisions that differ from the SCP 2026-12-25 wording:
  - **merge commits instead of rebase** on sync (the index and the staging decision history reference SHAs);
  - **`/api/health` gains `status`** instead of a new `/healthz`;
  - **time zone from `TZ`**, not a wizard field.
  - `epics.md` 28.3, 28.5 and 28.6 were aligned.
- Spec `docs/design/server-deployment-spec.md` (§1–§11): modes and the start-up state machine; the volume map; the settings table (one row per setting); the app-written JSON files; folder resolution and `state:move`; git sync; the setup API; health, logs and shutdown; the Dockerfile and compose reference; Unraid operations; the test plan.
- Other docs updated:
  - **architecture:** Run model, MCP transport, the v1.5 intro, ADR-P4's Vercel line, the cross-cutting table, the source tree, the production-run block;
  - **UX:** first-run setup flow, Settings → Server, the conflict banner, and reconciling "no setup wizard" (local mode);
  - **PRD:** FR56, FR66, FR80, FR81 and NFR31, with a changelog entry;
  - **project-context:** v1.0 Docker line, CORS/origin, transports plus server-mode rule, anti-pattern.
- No code, no data touched.

### File List

- `_bmad-output/planning-artifacts/architecture.md` (ADR-P5 + text updates)
- `docs/design/server-deployment-spec.md` (new)
- `_bmad-output/planning-artifacts/ux-design-specification.md`
- `_bmad-output/planning-artifacts/prd.md`
- `_bmad-output/planning-artifacts/epics.md` (28.3, 28.5, 28.6 aligned with ADR-P5)
- `_bmad-output/project-context.md`
- `_bmad-output/implementation-artifacts/28-1-deployment-adr.md`

## Change Log

- 2026-12-25: Story created (bmad-create-story) from SCP 2026-12-25. Status ready-for-dev.
- 2026-12-25: ADR-P5, spec and doc updates written; recommendations accepted on the owner's standing instruction; status done.
