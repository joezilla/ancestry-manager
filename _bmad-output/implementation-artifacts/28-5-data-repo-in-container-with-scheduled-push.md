# Story 28.5: Data repo in the container, with scheduled push

Status: done

<!-- Created 2026-12-26 by bmad-create-story (overnight run). Epic 28. Contract: server-deployment-spec §6, §7 (sync routes); ADR-P5 decision 7. -->

## Story

As the owner,
I want the server to keep its checkout in sync with GitHub on its own,
so that GitHub always has a recent copy, the Mac can follow it, and a conflict never loses work.

## Acceptance Criteria

1. **Deploy key** (`server/src/git-sync/deploy-key.ts`):
   - `ensureDeployKey(configDir, { rotate })` runs `ssh-keygen -t ed25519 -N ''` into `<config>/ssh/id_ed25519{,.pub}` (0600 / 0644);
   - it is never overwritten without `rotate`;
   - it returns the public key and its SHA256 fingerprint only.
   - `known_hosts` is written from GitHub's published host keys (pinned in `github-host-keys.ts` with their source URL and check date), unless the owner already supplied one.
   - `sshCommandFor(configDir)` returns the `core.sshCommand` value, or null when there is no key. Git network commands use `-c core.sshCommand=…`; the environment is untouched.
2. **Core sync** (`core/src/git/sync.ts`), `syncWithRemote({ dataRepoRoot, index, identity, sshCommand, remote: 'origin', branch: 'main' })`, run under the per-repo write lock:
   - `git fetch`;
   - classify: up to date / ahead (push) / behind (fast-forward if the tree is clean, otherwise `blocked`) / both moved (a `--no-ff` merge commit with the server identity and the trailer `Ancestry-Sync: merge`, then push);
   - a merge conflict runs `git merge --abort` and returns `conflict`;
   - a push rejected as non-fast-forward is retried once from fetch;
   - an empty remote is pushed with `HEAD:main`;
   - no `origin` remote returns `no-remote`;
   - network or auth failures return `offline` / `auth-failed` with a plain message (raw stderr is never shown).
   - It returns `{ outcome, ahead, behind, pulled, pushed, error? }`.
3. **The index follows pulled changes.** `refreshIndexForPaths(index, repo, relPaths)`:
   - upserts or deletes entity files by the counting rule (`isEntityRelPath`);
   - runs the staging rebuild when `staging/` changed;
   - does a full rebuild when more than 2,000 paths changed.
   - It is called after every fast-forward or merge, with `git diff --name-only old..new`.
4. **Index catch-up at start (server mode).** The HEAD the index last matched is kept in `<state>/index-head`. At start:
   - no record and an empty index → full rebuild (a fresh clone);
   - no record and a non-empty index → record HEAD;
   - a different HEAD → refresh the changed paths.
5. **Scheduler** (`server/src/git-sync/scheduler.ts`), server mode only, when an `origin` remote exists:
   - runs every `push_interval_minutes` (28.2 resolver), and 60 s after the last committed write (debounced, `onCommitted`);
   - never overlaps itself;
   - on `offline` / `auth-failed` it backs off 1, 2, 4, 8, 16, 32, 60 min;
   - on `conflict` or `blocked` it stops until resumed;
   - status `{ state, last_success_at, last_attempt_at, ahead, behind, last_error, conflict_since, next_run_at }` lives in memory and in `<state>/git-sync.json`;
   - audit events `git.sync.conflict` and `git.sync.auth-failed` (once per streak) go to `auth.db`;
   - registers the final push as a shutdown hook (28.3): skipped when `queueIdle` is false, when offline or in conflict, and honours the abort signal.
6. **Routes** (permission `settings`; listed in `HTTP_PERMISSIONS`):
   - `GET /api/server/sync` → status;
   - `POST /api/server/sync` → 202, runs now (409 when a run is in progress);
   - `POST /api/server/sync/resume` → clears conflict or blocked and runs.
   - All of them answer 404 `not-server-mode` in local mode.
   - Push status never appears in `/api/health`.
7. **Prepare the data repo** (for 28.6): `prepareDataRepo({ mode: 'clone' | 'existing' | 'empty', dir, remoteUrl?, sshCommand?, identity, onProgress? })` in `core/src/git/prepare.ts`:
   - `clone` needs an empty or missing folder; a clone of an empty remote creates `main`;
   - `existing` needs a work tree with an `origin` remote, and refuses a shallow clone;
   - `empty` runs `git init -b main`, makes an initial commit, and sets `origin` if a URL was given.
   - `testRemoteAccess(remoteUrl, sshCommand)` reports read (ls-remote), write (push a probe ref, then delete it), empty and has-main.
8. **Local mode unchanged:** no scheduler and no automatic push; manual push behaviour as before (FR56).
9. **Tests**, against temp bare remotes over `file://`:
   - push when ahead; fast-forward with index refresh; merge when both moved; conflict aborts and resumes; a dirty tree is blocked; no remote; an empty remote; a retried rejected push;
   - scheduler debounce, backoff and no overlap;
   - deploy-key generation and `known_hosts` (when `ssh-keygen` exists);
   - routes: permission, local-mode 404, 409 on overlap;
   - `prepareDataRepo`: three modes plus refusals; `testRemoteAccess` read and write.

## Tasks / Subtasks

- [x] T1. `core/src/git/sync.ts` (`syncWithRemote`, `refreshIndexForPaths`, index-head helpers) + tests.
- [x] T2. `core/src/git/prepare.ts` (`prepareDataRepo`, `testRemoteAccess`) + tests.
- [x] T3. `server/src/git-sync/{deploy-key,github-host-keys,scheduler,routes}.ts` + tests; wiring in `index.ts` (server mode); permissions.
- [x] T4. Full suite, typecheck, lint; docs (`running-with-docker.md` sync section; spec §6 sync).

## Dev Notes

- **Merge, never rebase** (ADR-P5 decision 7): the index and the staging decision history reference commit SHAs.
- **Write lock:** `withRepoWriteLock(repo, 'git-sync', fn, { timeoutMs: 30_000 })`. A `RepoBusyError` counts as `busy` (retry next tick).
- **git calls** go through core `git()` (literal pathspecs, redirecting env removed). Network commands pass `timeoutMs` (60 s).
- **Server identity** for merge commits: `ctx.identity` (resolved by 28.2); without one, `Ancestry Server <server@localhost>`.
- **GitHub host keys:** from https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints (ed25519, ecdsa, rsa). Pin the full public key lines from `api.github.com/meta` `ssh_keys`, and check them against the published fingerprints.

### Review Findings

Code review 2026-12-26 (Blind Hunter; a combined Edge Case and Acceptance pass). Recommendations were accepted on the owner's standing instruction.

**Patches applied:**
- [x] [Review][Patch] Sync pushed whatever HEAD was to `main`, even from another branch or a detached HEAD. Now `blocked` unless HEAD is `refs/heads/main`; `existing` mode refuses a checkout not on main, or with an origin that isn't SSH [sync.ts, prepare.ts]
- [x] [Review][Patch] A conflict or blocked stop wasn't enforced: pending interval and debounce timers still fired. Timers are now cleared, and the callbacks skip while stopped for the owner [scheduler.ts]
- [x] [Review][Patch] A moved entity file (delete plus add in path order, e.g. a flat → bucketed move) could drop its entity from the index. Deletions now run first, and only when the index points at that path [sync.ts]
- [x] [Review][Patch] A rewritten remote history (e.g. 26.7 T11) would have been merged back and re-pushed. Detected (the previous tracking commit isn't an ancestor of the new one); returns `blocked` with "re-clone" guidance [sync.ts]
- [x] [Review][Patch] A failed index refresh after a pull was hidden for good. Each run first catches up if `index-head` ≠ HEAD; a broken pulled file is skipped (listed) instead of failing the refresh; `index-head` is written on every success path, including push-only [sync.ts]
- [x] [Review][Patch] `catchUpIndex` with no record, or with a recorded commit that no longer exists, now does a full rebuild instead of trusting the index [sync.ts]
- [x] [Review][Patch] The write lock was held across network I/O. Fetch and push now run outside the lock; only classify, merge and index refresh are under it [sync.ts]
- [x] [Review][Patch] A failed fast-forward, and non-conflict merge failures (untracked files in the way), are now `blocked` with a plain message instead of `offline` or "conflict". The scheduler no longer logs git's raw stderr [sync.ts, scheduler.ts]
- [x] [Review][Patch] A pull now notifies committed-write listeners (live events to the UI, quality caches) with the changed entities. The scheduler ignores its own `git-sync` notification [sync.ts, scheduler.ts]
- [x] [Review][Patch] Final push is now push-only (no fetch or merge), raced against the shutdown signal, tracked as the running run, and no new run starts afterwards [scheduler.ts]
- [x] [Review][Patch] Host-key pinning: `-F /dev/null` and `GlobalKnownHostsFile=/dev/null`, so no user or system ssh config or host keys apply [deploy-key.ts]
- [x] [Review][Patch] Keygen writes to a temp name and renames, so a failed rotate never leaves the server keyless and ssh-keygen never stops at "Overwrite (y/n)?" [deploy-key.ts]
- [x] [Review][Patch] Clone uses `--branch main` and refuses a remote without `main`. A failed move into `/data` is cleaned up, and stale `.clone-*` folders are ignored and removed [prepare.ts]
- [x] [Review][Patch] Scheduler:
  - a commit during a run triggers another run afterwards;
  - `busy` doesn't inflate the backoff;
  - `no-remote` checks again at the next interval instead of stopping [scheduler.ts]
- [x] [Review][Patch] Push rejected because the remote moved: the local-remote rejection text ("incorrect old value", "cannot lock ref") is recognised too [sync.ts]
- [x] [Review][Patch] Tests that didn't test their claim now do:
  - the retry runs through a real rejected push (a `pre-push` hook makes the Mac push first);
  - debounce fires `notifyCommitted`, and a `git-sync` notification is ignored;
  - final push skips on an aborted signal and in an error state, then refuses new runs;
  - a conflict clears timers.
  - New tests: moved file, rewritten remote, wrong branch, pull notification [tests]

**Deferred:**
- [x] [Review][Defer] `-c core.sshCommand` loses to `GIT_SSH_COMMAND` / `GIT_SSH` if set in the server's environment (not set in the image). Strip them for sync commands if that ever matters.
- [x] [Review][Defer] The owner can probe or clone any local path (`file://`, absolute paths) through the setup API. Owner-only and useful for tests; revisit with remote access (Epic 30).

**Dismissed:**
- [x] [Review][Dismiss] `blocked` persisting across restarts: intended. The owner resolves it, then resumes; the message now says what to do.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Full suite: 407 files passed, 2 skipped; 3626 tests passed, 33 skipped. Typecheck exit 0. No new lint errors; 2 pre-existing in `context.ts`.
- GitHub host keys: fetched from `api.github.com/meta` on 2026-12-26. A test checks their SHA256 fingerprints against GitHub's published ones.

### Completion Notes List

- **`core/src/git/sync.ts`:**
  - `syncWithRemote` runs under the write lock (`git-sync`, 30 s lock budget, 60 s network bound): fetch, then up to date / push / fast-forward / `--no-ff` merge with the trailer `Ancestry-Sync: merge` and the server identity / conflict (merge aborted) / blocked (dirty tree) / no-remote / offline / auth-failed / busy.
  - A push rejected as non-fast-forward is retried once. An empty remote is pushed.
  - Errors are plain messages (`classifyGitNetworkError`); raw stderr is never returned.
  - `refreshIndexForPaths`: upsert or delete by the counting rule, a staging rebuild when `staging/` changed, a full rebuild above 2,000 paths.
  - `catchUpIndex` plus `index-head` in the state folder; the folder gets its `.gitignore` before the file is written (a test caught that it could otherwise be committed).
- **`core/src/git/prepare.ts`:**
  - `prepareDataRepo` in three modes: `clone` with git progress parsed into done/total, cloned into a temp folder inside the target because `/data` may be a mount point, and an empty remote starts `main`; `existing` needs `origin` and refuses a shallow clone; `empty` makes an initial commit and an optional `origin`.
  - `core.sshCommand` is written into the repo's config.
  - `testRemoteAccess`: read via ls-remote; write by pushing a probe ref and deleting it.
  - `validateRemoteUrl`: ssh or a local path only; https is refused with a hint.
- **`server/src/git-sync/`:**
  - `github-host-keys.ts`: pinned keys, with source and fingerprints.
  - `deploy-key.ts`: `ssh-keygen` ed25519, 0600/0644, never overwritten without `rotate`, `known_hosts` from the pinned keys unless the owner's own file exists, `sshCommandFor` with IdentitiesOnly, UserKnownHostsFile, StrictHostKeyChecking, BatchMode and ConnectTimeout.
  - `scheduler.ts`:
    - interval, a 60 s debounce after commits (`onCommitted`) and a catch-up 5 s after start; no overlap;
    - backoff 1, 2, 4 … 60 minutes; conflict and blocked stop until `resume()`;
    - status in `<state>/git-sync.json` (a conflict survives a restart);
    - audit `git.sync.conflict` / `git.sync.blocked` / `git.sync.auth-failed`, once per streak;
    - `finalPush`, a shutdown hook: skipped when the queue didn't drain or in an error state; 8 s network / 1 s lock bound.
- **Routes** `GET/POST /api/server/sync` and `POST /api/server/sync/resume`: capability `settings`, 404 `not-server-mode` in local mode, 409 when a run is in progress. The local-mode route list fixture was updated on purpose (+2 lines).
- **Server mode wiring** (`index.ts`): `catchUpIndex` before listen, the scheduler created with the deploy key's ssh command and the resolved interval, started after listen, final push registered as a shutdown hook.
- **Local mode:** no scheduler and no automatic push.
- **Tests:**
  - `core/git/sync.test.ts` (12): push, ff with index follow (incl. delete), merge (no rebase, identity, trailer), conflict, blocked, retried push, no-remote, offline without paths in the message, catch-up rebuild and refresh, three prepare modes plus refusals (incl. shallow), access probe leaving no ref, URL validation, error classification;
  - `server/git-sync/scheduler.test.ts` (8): ok and persist, no overlap, conflict, audit once, resume, backoff and auth audit once, conflict survives a restart, final push skips, deploy key, pinned fingerprints;
  - `server/routes/server-sync.test.ts` (3).
- **Docs:** `running-with-docker.md` ("Keeping GitHub in sync"); spec §6 triggers and index catch-up.

### File List

- packages/core/src/git/sync.ts, packages/core/src/git/prepare.ts, packages/core/src/git/sync.test.ts (new); packages/core/src/git/index.ts
- packages/server/src/git-sync/github-host-keys.ts, deploy-key.ts, scheduler.ts, scheduler.test.ts (new)
- packages/server/src/routes/server-sync.ts, server-sync.test.ts (new)
- packages/server/src/app.ts, packages/server/src/context.ts, packages/server/src/index.ts, packages/server/src/auth/permissions.ts, packages/server/src/auth/local-mode-routes.txt
- docs/operating/running-with-docker.md, docs/design/server-deployment-spec.md

## Change Log

- 2026-12-26: Story created (ready-for-dev).
- 2026-12-26: Implemented; status review.
- 2026-12-26: Code review: 16 patches, 2 deferred, 1 dismissed; status done.
