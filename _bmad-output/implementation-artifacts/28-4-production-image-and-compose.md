# Story 28.4: Production image and compose file (supersedes 11.3)

Status: done

<!-- Created 2026-12-25 by bmad-create-story (overnight run). Epic 28, after 28.2/28.3. Contract: server-deployment-spec §9; ADR-P5 decisions 3, 8, 9, 10. Supersedes Story 11.3. -->

## Story

As the owner,
I want a Docker image and compose file I can build and run on Unraid,
so that the app runs without a Node setup and keeps nothing inside the container.

## Acceptance Criteria

1. **`docker/Dockerfile`:**
   - multi-stage on `node:24-trixie-slim` (better-sqlite3 has glibc prebuilds);
   - the build stage runs pnpm from `packageManager` via corepack: `pnpm install --frozen-lockfile`, `pnpm -r build`, then a production prune (dev dependencies removed; `tsx` stays, since it's a dependency of `scripts` so CLIs run in the container);
   - the final stage installs `git`, `openssh-client`, `tini`, `ca-certificates`;
   - no `USER` line (compose sets the uid); app files world-readable; no writable path outside the volumes;
   - `ENV` as spec §9: server mode, `/config`, `/state`, `/data`, `HOST=0.0.0.0`, `PORT=3000`, `MCP_TRANSPORT=streamable-http`, `HOME` / `TMPDIR` / `GIT_CONFIG_GLOBAL` under `/state`, `STATIC_SPA_REQUIRED=1`, `NODE_ENV=production`;
   - `ENTRYPOINT ["tini","--","node","/app/docker/entrypoint.mjs"]`;
   - `HEALTHCHECK` on `/api/health` (`--start-period` long enough for the first index build);
   - build argument `APP_VERSION`, used for the OCI label and as `ANCESTRY_APP_VERSION`, which `appVersion()` prefers.
2. **`docker/entrypoint.mjs`:**
   - creates `HOME` and `TMPDIR`;
   - checks that `/config`, `/state` and `/data` exist and are writable by the current uid; otherwise it exits with a clear message naming the uid, the folder and the fix (`chown 99:100 …`);
   - then imports the server.
   - No secrets printed.
3. **`docker/docker-compose.yml`:** one service, as spec §9:
   - `user: "${PUID:-99}:${PGID:-100}"`;
   - `restart: unless-stopped`, `stop_grace_period: 60s`;
   - the port from `ANCESTRY_PORT`;
   - an `env_file`, which is **optional** (`required: false`);
   - `TZ`;
   - the three volumes from `ANCESTRY_APPDATA` (required);
   - `mem_limit: 1g`.
   - `docker/ancestry-manager.env.example` lists the optional variables, with secrets commented out.
4. **`.dockerignore`:** excludes `node_modules`, `dist`, `.git`, `_bmad*`, coverage, local state and config files (`.ancestry-manager.toml`, `.env*`, `.ancestry-manager-state`), so no secret or data can enter the build context.
5. **`docker/smoke.sh`:**
   - builds the image;
   - runs it against three temp folders as a non-root uid;
   - waits for healthy, with `/api/health` showing `server_mode: true`;
   - checks that the image has no config, state, database or key files outside the mounts, and that the process uid is the requested one;
   - recreates the container (down, then up) and checks health again;
   - cleans up.
   - It passes on the owner's Mac (Docker Desktop, arm64). The image builds natively for amd64 on Unraid.
6. **Compose validation:** `docker compose -f docker/docker-compose.yml config` succeeds with `ANCESTRY_APPDATA` set and fails clearly without it.
7. **Not-configured start:** until 28.6 lands, the container needs a configured data repo (`/data` holding a git repo). With an empty `/data`, 28.4 exits with the existing "not configured" error. The smoke test uses an initialised empty repo, and 28.6 then switches the smoke test to the setup-required path.
8. Story 11.3 is marked superseded in sprint-status (done by 28.4).

## Tasks / Subtasks

- [x] T1. Move `tsx` to `scripts` dependencies (lockfile updated); `appVersion()` prefers `ANCESTRY_APP_VERSION` (+ test).
- [x] T2. `.dockerignore`, `docker/Dockerfile`, `docker/entrypoint.mjs`.
- [x] T3. `docker/docker-compose.yml`, `docker/ancestry-manager.env.example`.
- [x] T4. `docker/smoke.sh`; run it; record the image size and time to healthy.
- [x] T5. Docs: `docs/operating/running-with-docker.md` (build, run, volumes, user, env file, smoke test); spec §9 sync.

## Dev Notes

- **Native modules:**
  - better-sqlite3 ships `prebuilds/linux-{x64,arm64}.node` (and musl);
  - `@napi-rs/canvas` and `@node-rs/argon2` install their `linux-*-gnu` optional packages, which are already in the lockfile.
  - `pnpm.neverBuiltDependencies` includes better-sqlite3, so no compiler is needed.
- **ffprobe is not installed:** the app reports it as unavailable and keeps working (existing behaviour).
- **The SPA** is found at `packages/web/dist` relative to the server package (`static-spa.ts` `resolveDistRoot`). `STATIC_SPA_REQUIRED=1` fails the start if it's missing.
- **The server lock** lives in `/data/.ancestry-manager-state/server.lock` (28.2 review), so `/data` must be writable.
- **Don't run the smoke test against the owner's data:** temp folders only.

### Review Findings

Code review 2026-12-26: one combined pass (blind, edge cases, acceptance). No blockers. Recommendations were accepted on the owner's standing instruction.

- [x] [Review][Patch] The docs ran `chown 99:100` on all of `ANCESTRY_APPDATA`, which would include the app checkout (git "dubious ownership"). Now only `config`, `state` and `data` [running-with-docker.md]
- [x] [Review][Patch] The smoke test ran as the caller's uid. As root (Unraid) it now tests 99:100 and owns the temp folders accordingly; the ssh check works with or without nss_wrapper; `docker logs | grep` no longer risks a pipefail [smoke.sh]
- [x] [Review][Patch] The entrypoint now checks `HOME` and `TMPDIR` too, with a chown hint (an old PUID's folders) instead of a stack trace [entrypoint.mjs]
- [x] [Review][Patch] CLIs run through `docker compose exec` bypassed the entrypoint, so they had no user entry and git over ssh failed. New `entrypoint.mjs cli <script.ts>` mode with the same setup; docs updated [entrypoint.mjs, running-with-docker.md]
- [x] [Review][Patch] `.dockerignore` also excludes `*.db*`, `id_*`, `*.pem`, `*.key`, `ssh/` [.dockerignore]
- [x] [Review][Patch] Docs now state:
  - Compose 2.24 or newer (optional env file);
  - one stack per host (`container_name`);
  - don't set `PORT` or `HOST` in the env file;
  - exit 78 retries under `unless-stopped`.
  - The unused corepack env was dropped from the final stage.
- [x] [Review][Patch] When the uid already has a user entry (e.g. 1000 = node), OpenSSH would use that entry's home for `known_hosts`. 28.5 passes `UserKnownHostsFile` and the key explicitly, so nothing lands outside the volumes.
- [x] [Review][Decision] AC 7 as written ("empty `/data` exits not-configured") doesn't match the code: the image sets `ANCESTRY_DATA_REPO_ROOT=/data`, and an empty `/data` is initialised as a repo and boots healthy. Chosen: keep the boot (harmless) and let 28.6 introduce `setup-required` for a `/data` that is not a data repo yet; the smoke test switches with 28.6.
- [x] [Review][Defer] An amd64 build and a real `chown 99:100` host folder are covered by the 28.7 acceptance run on the Unraid box.
- [x] [Review][Dismiss] start-period 180 s vs the spec's 120 s, and one `--prod` reinstall instead of a separate prod-deps stage: both fine; spec §9 synced.

Re-run after the fixes: `docker/smoke.sh` OK (build, no state in the image, healthy, uid, ssh, recreate, graceful stop).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- `docker/smoke.sh` on the owner's Mac (Docker Desktop 28.1, arm64): build 66 s; image 289 MB; healthy 2–3 s after start (empty repo); recreate OK; graceful stop exits 0.
- `docker compose config`: OK with `ANCESTRY_APPDATA`; without it, a clear error naming the variable.
- Entrypoint with root-owned volumes as uid 99: "/config is not writable by uid 99 (gid 100). On the host: chown -R 99:100 …".
- Full suite after the 28.3 review fixes: 404 files passed, 2 skipped; 3603 tests passed.

### Completion Notes List

- **`docker/Dockerfile`:**
  - multi-stage on `node:24-trixie-slim`;
  - pnpm 9.15.9 through corepack, a frozen install, `pnpm -r build`, then a production prune (web sources and `node_modules` removed);
  - final stage packages: git, openssh-client, tini, ca-certificates, libnss-wrapper;
  - ENV as spec §9; tini entrypoint; a Node health check; the `APP_VERSION` build argument goes to the OCI label and `ANCESTRY_APP_VERSION`.
- **`docker/entrypoint.mjs`:**
  - checks the three volumes, with a clear uid/chown message (exit 78);
  - creates `HOME` and `TMPDIR`;
  - **gives an unknown uid a user entry with nss_wrapper**: without one OpenSSH refuses to run ("No user exists for uid 99"), which would break git over ssh in 28.5;
  - then starts the server in-process.
- **`docker/healthcheck.mjs`**: 200 from `/api/health` means healthy.
- **`docker/docker-compose.yml`:**
  - `user` 99:100 (overridable);
  - `stop_grace_period` 120 s (28.3 review);
  - an optional env file, `TZ`, the three volumes under the required `ANCESTRY_APPDATA`, `mem_limit` 1 GB.
  - Also `docker/ancestry-manager.env.example`.
- **`.dockerignore`** keeps out `node_modules`, `dist`, `.git`, `_bmad*`, toml, env files, the state folder and settings or secrets files. `.gitignore` adds `docker/ancestry-manager.env`.
- **`docker/smoke.sh`:**
  - builds the image;
  - confirms it holds no state, settings, databases or keys;
  - runs it as your uid, waits for health with `server_mode` true, and checks the process uid;
  - checks ssh can run as that uid, that the auth setup code is in the log, that state is in `/state` and the lock in `/data`;
  - recreates the container and checks state survives;
  - checks a graceful stop exits 0.
- **Found by the smoke test and fixed:** after a killed container, the lock file held pid 7, and the new container's server is pid 7 again, so it refused to start. A lock holding our own pid that this process doesn't hold is now treated as a leftover (committed with the 28.3 review, `context.ts` plus a test).
- `tsx` moved to the `scripts` dependencies, so CLIs run in the container (lockfile updated). `appVersion()` prefers `ANCESTRY_APP_VERSION` (+ test).
- Docs: `docs/operating/running-with-docker.md` (new); spec §9 synced.
- **Not tested here:** an amd64 build on Unraid itself (Docker Desktop builds natively for arm64), and a real `chown 99:100` host folder (Docker Desktop maps bind-mount ownership). The 28.7 acceptance run on the box covers both.

### File List

- docker/Dockerfile, docker/entrypoint.mjs, docker/healthcheck.mjs, docker/docker-compose.yml, docker/ancestry-manager.env.example, docker/smoke.sh (new)
- .dockerignore (new), .gitignore
- scripts/package.json, pnpm-lock.yaml (tsx → dependencies)
- packages/core/src/backup/export.ts, packages/core/src/backup/app-version.test.ts (in the 28.3 review commit)
- packages/server/src/context.ts, packages/server/src/context.lockfile.test.ts (own-pid stale lock; in the 28.3 review commit)
- docs/operating/running-with-docker.md (new), docs/design/server-deployment-spec.md

## Change Log

- 2026-12-25: Story created (ready-for-dev).
- 2026-12-26: Implemented; smoke test passes; status review.
- 2026-12-26: Code review: 7 patches, 1 decision, 1 deferred, 1 dismissed; status done.
