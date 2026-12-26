# Story 28.7: Running it on Unraid: install, backup, update, runbook

Status: review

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
- [ ] T4. Acceptance run on the Unraid box with the owner (AC 7): **open, needs the owner**.

## Dev Notes

- Docker Desktop on the Mac builds natively for arm64. On Unraid, `docker compose build` builds amd64 natively, and every native module has linux-x64-gnu builds in the lockfile (the 28.4 review checked this).
- On a root shell, `docker/smoke.sh` runs the container as 99:100 and gives the temp folders to that user (28.4 review).
- The FUSE warning only reads mountinfo (no write); off Linux it does nothing.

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
