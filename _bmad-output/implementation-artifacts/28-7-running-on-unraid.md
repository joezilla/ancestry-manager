# Story 28.7: Running it on Unraid: install, backup, update, runbook

Status: done

<!-- Created 2026-12-26 by bmad-create-story (overnight run). Epic 28, last story. Contract: server-deployment-spec §10; ADR-P5 decisions 10–11. The acceptance run on the owner's Unraid box needs the owner; everything else is done. -->

## Story

As the owner,
I want a tested way to install, back up, update and roll back the app on Unraid,
so that the server is dependable and I know what to do when something goes wrong.

## Acceptance Criteria

1. `docs/operating/running-with-docker.md` (28.4–28.6) and `docs/operating/unraid.md` cover:
   - Compose Manager **Plus** setup (the original plugin is deprecated), appdata on the cache pool (not `/mnt/user`), user 99:100, ports, the first-run wizard;
   - Mac and family use; troubleshooting.
2. At start in server mode, the app warns when `/state` or `/data` resolves to a FUSE user share (`fuse.shfs`), read from `/proc/self/mountinfo`.
3. **Backup** of `/config` and `/state`:
   - `docker/backup-appdata.sh`: stop, tar without the index and cache, mode 0600, rotation, start again;
   - or the Appdata Backup plugin.
   - A restore procedure; GitHub holds the data and R2 the binaries.
4. **Update and rollback:** build with a git tag, images tagged by version, back up `state/` first (migrations only go forward), roll back to the previous tag plus that backup.
5. **Switching the Mac to "use the server":** browser, and MCP over HTTP with a personal token (`mcp-over-http.md` "Using the home server"). Offline local mode: pull before, push after.
6. **The 26.7 re-clone step** for the server copy (`unraid.md` §8, `migration-26-7.md`).
7. **Acceptance run on the real Unraid box, with the owner:**
   - install from scratch (an amd64 build), the wizard with the real GitHub repo and R2;
   - the first family viewer signed in on the LAN;
   - a push to GitHub; a container recreate; a rollback;
   - `docker/smoke.sh` run on the box (as root → tests uid 99:100);
   - `perf:baseline` run against the box, which closes the deferred Epic 25 item.

## Tasks / Subtasks

- [x] T1. FUSE warning: `server/src/server-setup/mount-check.ts` + test; wired into server-mode start (AC 2).
- [x] T2. `docker/backup-appdata.sh` (tried on a temp folder: index skipped, upload queue and secrets kept, 0600, rotation) (AC 3).
- [x] T3. `docs/operating/unraid.md` (folders, Compose Manager Plus, first run, Mac and family, backups, update/rollback, troubleshooting, the 26.7 checklist); `mcp-over-http.md` "Using the home server"; `migration-26-7.md` server note (AC 1, 3–6).
- [x] T4. Acceptance run on the Unraid box with the owner (AC 7): closed by the owner 2026-12-31 (the box runs the GHCR image).

## Dev Notes

- Docker Desktop on the Mac builds natively for arm64. On Unraid, `docker compose build` builds amd64 natively, and every native module has linux-x64-gnu builds in the lockfile (the 28.4 review checked this).
- On a root shell, `docker/smoke.sh` runs the container as 99:100 and gives the temp folders to that user (28.4 review).
- The FUSE warning only reads mountinfo (no write); off Linux it does nothing.

### Review Findings

Code review 2026-12-26 (one combined pass). Recommendations were accepted on the owner's standing instruction.

- [x] [Review][Patch] A restore left the index empty: the backup kept `state/index-head` while dropping `index.db`, so `catchUpIndex` believed the index was current. `index-head` is now left out too (a missing record plus an empty index means a full rebuild) [backup-appdata.sh]
- [x] [Review][Patch] Moving to the new repository after 26.7: GitHub refuses a deploy key already used on another repo. The runbook now says to delete it from the old repo first, or rotate it [unraid.md §8, migration-26-7.md]
- [x] [Review][Patch] The docs claimed the sync "stops on its own" after the rewrite. It doesn't: the rewrite goes to a **new** repo and the old one is unchanged. Moving the server by hand before anyone edits again is now explicit [migration-26-7.md, unraid.md §8]
- [x] [Review][Patch] The troubleshooting row for "history was rewritten" lacked removing `setup_completed_at`; it now points to §8 [unraid.md]
- [x] [Review][Patch] Restore and maintenance commands used `docker compose` without the compose folder or `ANCESTRY_APPDATA`. They now use `docker stop` / `start` / `exec` on the container name [unraid.md]
- [x] [Review][Patch] Backup script:
  - `umask 077` (the archive is never readable by others, not even briefly);
  - a pipefail-safe running check;
  - `keep` at least 1;
  - a partial archive is removed on failure;
  - INT/TERM handled (the container is restarted either way) [backup-appdata.sh]
- [x] [Review][Patch] Cloning by hand: use the SSH address, since the server pushes with its deploy key [unraid.md §8]
- [x] [Review][Patch] Mount check: a later mount over the same point wins (`>=`) [mount-check.ts]
- [x] [Review][Patch] Docs say "In sync with GitHub", matching the UI.
- [x] [Review][Defer] `path.resolve` in the mount check doesn't follow a symlinked `ANCESTRY_STATE_DIR`; the image uses plain paths.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- `mount-check.test.ts`: 2 tests (parsing incl. escaped spaces, longest-prefix match, flags only `fuse*`).
- `backup-appdata.sh` dry run on a temp appdata: archive holds `config/secrets.json` and `state/blob-outbox/…`, no `index.db`; mode `-rw-------`.

### Completion Notes List

- FUSE warning: one log line per affected folder, naming the pool-path fix.
- Backup script: stops (120 s for the drain), archives `config/` and `state/` except the index, cache and temp folders, chmod 600, keeps N archives (default 14), restarts the container if it was running (also on error, via a trap).
- `unraid.md`: the full runbook. The install path uses Compose Manager Plus with an external compose path. Troubleshooting covers the start-up messages and the sync states from 28.5.
- What remains is the owner's acceptance run (AC 7). The story stays **review** until then.

### File List

- packages/server/src/server-setup/mount-check.ts, mount-check.test.ts (new); packages/server/src/index.ts
- docker/backup-appdata.sh (new)
- docs/operating/unraid.md (new), docs/operating/mcp-over-http.md, docs/operating/migration-26-7.md

## Change Log

- 2026-12-26: Story created and implemented (overnight run); the acceptance run (AC 7) waits for the owner; status review.
- 2026-12-26: Code review: 9 patches, 1 deferred. The story stays review until the owner's acceptance run on the Unraid box.
