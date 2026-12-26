# Story 28.6: First-run setup wizard (and Settings → Server)

Status: review

<!-- Created 2026-12-26 by bmad-create-story (overnight run). Epic 28. Contract: server-deployment-spec §1, §3, §7; UX "v1.5 server setup"; ADR-P5 decision 6. -->

## Story

As the owner installing a new server,
I want the app to walk me through the basics in the browser,
so that a fresh container becomes a working, configured archive without editing files, and I can change the same settings later.

## Acceptance Criteria

1. **Setup-required start (server mode).** The server needs setup when `setup_completed_at` is not set and the data folder isn't a checkout with commits. An operator who mounts an existing checkout skips the wizard and uses Settings → Server.
   - In that state the full app starts, with `lifecycle` `setup-required` and `/api/health` reporting `status: setup-required`.
   - An `onRequest` gate answers 503 `server-setup-required` to everything except:
     - `GET/HEAD /api/health`;
     - `/api/auth/*`;
     - `/api/server/*`;
     - the web app (non-API GETs).
2. **Setup API** (spec §7; capability `settings`; 404 `not-server-mode` in local mode):
   - `GET /api/server/setup` → fields (source, lock, `set` for secrets), deploy key, repo, phase, progress, error, `lan_urls`, sync status;
   - `POST /api/server/deploy-key` (409 `key-exists` without `rotate`);
   - `POST /api/server/test/git` (read and write probe);
   - `POST /api/server/test/blobs` (put, get, delete of a random content blob; plain errors, never a key);
   - `PUT /api/server/settings` with `repo` (setup only), `blob_store` (or `none`), `basics`:
     - locked fields → 409 `field-locked`;
     - a read-only config folder → 409 `config-read-only`;
     - after setup, binaries and basics apply in place: blob store reopened, identity, push interval;
   - `POST /api/server/finish` → 202. In the background it prepares the repo (with clone progress), applies the blob store, catches up the index and starts sync, then flips to ready **without a restart**. On failure it stays in setup with the error; a retry adopts an already finished clone.
3. **Web: the wizard** (`/setup/server`, owner, server mode, setup-required):
   - after the owner signs in (the existing `/setup` creates the owner), the app routes to the wizard;
   - steps 3–6 as the UX spec says:
     - data repo: clone with deploy key, copy and test, or empty;
     - binaries: R2/S3 with test, local folder, or none;
     - basics;
     - finish with progress, then "Your archive is ready".
   - Locked fields show the lock and their source. Secrets show "Saved" with Replace. Errors are plain sentences.
   - Non-owners see "The server is being set up by its owner".
4. **Web: Settings → Server** (`/settings/server`, owner, server mode):
   - repo (read-only: folder and remote);
   - deploy key (show, copy, rotate);
   - binaries and basics (editable unless locked);
   - a sync panel: state, ahead/behind, last success, next run, Sync now, Resume.
   - The Settings page shows a "Server" card for the owner in server mode.
   - A conflict or blocked banner appears in the shell for the owner.
5. **The MCP panel** shows the server's LAN URL in server mode instead of `127.0.0.1` (the 27.7 deferred item).
6. **Tests:**
   - server: gate allow/deny; setup API (local-mode 404, owner-only through the permission table, locked fields, secrets never in responses, blob test with the local driver, finish from an empty folder through `empty` mode and through `clone` from a temp bare repo, a failure stays in setup, a retry adopts);
   - web: component tests for the wizard steps and Settings → Server;
   - container: smoke test path `setup-required` → API finish → ready.

## Tasks / Subtasks

- [x] T1. Server: `server-setup/runtime.ts` (setupNeeded, applyBlobStore, applyIdentity, prepareServerSync); `index.ts` wiring; the `app.ts` gate; problem type `server_setup_required`.
- [x] T2. Server: `routes/server-setup.ts`; permission table; route fixture; tests.
- [x] T3. Web: API client (`api/server-setup.ts`), hooks; `ServerSetupPage` (`/setup/server`); routing from `AuthGate` when health says setup-required.
- [x] T4. Web: `ServerSettingsPage` (`/settings/server`), the Settings card, the shell sync banner, the MCP panel LAN URL.
- [x] T5. Web tests; container smoke through setup; docs (`running-with-docker.md` first-run section); full suite, typecheck, lint, web build.

## Dev Notes

- The auth `setup_required` problem (no owner yet) is a different thing: it sends the browser to `/setup`. The server-setup gate uses its own type, `server-setup-required`, so the web client never confuses the two.
- `AuthStore` lives in `/state` (`ANCESTRY_STATE_DIR`), so sign-in works before any repo exists (28.2).
- `ctx.blobStore` is read per request, so swapping it in place is safe. The old cache flushes and stops, and its outbox keeps anything unsent.
- An identity change applies to the scheduler at its next run (a getter).
- MUI 9: use `sx` instead of system props on Stack and Typography (see 27.7).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Full suite: 409 files passed, 2 skipped; 3648 tests passed, 33 skipped. Typecheck exit 0; web build exit 0; no new lint errors.
- `docker/smoke.sh`, extended: a fresh container reports `setup-required` → owner created through `/api/auth/setup` → the app answers 503 before setup → `PUT /api/server/settings` (empty repo plus basics) → `POST /api/server/finish` → `ready` **without a restart** → the repo and settings are on the volumes → after a recreate it is `ready`, not back in setup. OK.
- **Browser check** (Chrome, throwaway container on :3996 with temp folders and a throwaway test login, removed afterwards):
  - the owner is created on `/setup`, then the app goes straight to the wizard at step 3;
  - the deploy key is created in the container and shown with copy and fingerprint;
  - empty archive → the R2 form → None → basics (commit name prefilled from the owner) → summary → Finish → "Your archive is ready" → the archive opens;
  - Settings → Server shows the sync panel ("No GitHub remote configured"), the data repo, deploy key, binaries and basics.

### Completion Notes List

- **Server:**
  - `server-setup/runtime.ts`:
    - `setupNeeded`: no `setup_completed_at` and no checkout with commits;
    - `applyIdentity`;
    - `applyBlobStore`: reopens the store and swaps it in place; the old cache stops and flushes;
    - `prepareServerSync`: index catch-up plus the scheduler, whose identity is read live.
  - `index.ts`, server mode: setup-required (lifecycle, `serverSetup`) or catch-up plus scheduler; `ctx.audit` when auth is on.
  - `app.ts`: an `onRequest` gate (`setupAllowed`) → 503 `server-setup-required` (its own problem type, so the web client never confuses it with the auth "no owner yet" `setup_required`).
  - `routes/server-setup.ts`:
    - `GET` setup state (fields, deploy key, repo, phase, progress, error, LAN URLs, sync);
    - the deploy key; the git and blob tests (a random content blob put, get and deleted; plain errors, never a key);
    - `PUT` settings: repo during setup, `remote_url` after setup (connect an archive with no remote; first push right away), blob store / none, basics; 409 `field-locked` / `config-read-only`; applied in place after setup;
    - `POST` finish: background repo → blobs → index → sync → ready; failures stay in setup; a retry adopts an already finished clone.
  - Permission table (+6), local-mode route fixture, audit events `server.settings.changed`, `server.deploy-key.created`, `server.setup.finished` / `failed`.
- **Web:**
  - `api/server-setup.ts`; `HealthResponse` gains `status` and `server_mode`.
  - `features/server/ServerForms.tsx`: locked fields with their source; secrets "Saved" plus Replace (never fetched); the blob-store form with a connection test; the basics form; the deploy-key box (copy, rotate); the sync panel (Sync now, Resume); `Section`.
  - `ServerSetupPage` (`/setup/server`): Stepper, steps 3–6, progress while finishing, failure message, a waiting screen for non-owners.
  - `ServerSettingsPage` (`/settings/server`): sync panel, data repo plus "connect to GitHub", deploy key, binaries, basics, LAN addresses.
  - `AuthGate`'s `ServerSetupGuard` routes a signed-in user to the wizard while health says setup-required. The Settings page has a "Server" button for the owner in server mode. The shell shows a `SyncBanner` while pushing is paused (owner, auth mode only).
  - The MCP panel shows the browser's own origin on a network bind (27.7 deferred item closed).
- **Tests:**
  - server `routes/server-setup.test.ts` (8): gate, permissions and local 404, secrets never returned, locked fields, blob test (local driver), missing steps, finish (empty) in place plus connect-a-remote-later plus first push, finish (clone) failure then retry plus indexing;
  - web `features/server/server-setup.test.tsx` (7): routing to the wizard, the viewer waiting screen, the deploy key plus access test gating Continue, saved secret plus Replace, progress, failure, Settings → Server sync panel plus Resume plus banner.
- **Deviation:** the wizard's "use the existing checkout" option only appears when `/data` is a checkout, which already makes the server count as configured. Mounting an existing checkout therefore skips the wizard (documented); the API still supports `existing` mode.
- **Docs:** `running-with-docker.md` "First-run setup".

### File List

- packages/server/src/server-setup/runtime.ts (new)
- packages/server/src/routes/server-setup.ts, server-setup.test.ts (new)
- packages/server/src/app.ts, context.ts, index.ts, problem-details.ts, auth/permissions.ts, auth/local-mode-routes.txt, auth/attribution.test.ts, git-sync/scheduler.ts (identity getter, setIntervalMinutes)
- packages/web/src/api/server-setup.ts (new), packages/web/src/api/health.ts
- packages/web/src/features/server/ServerForms.tsx, ServerSetupPage.tsx, ServerSettingsPage.tsx, SyncBanner.tsx, server-setup.test.tsx (new)
- packages/web/src/auth/AuthGate.tsx, router.tsx, routes/settings.tsx, shell/RootlineShell.tsx, features/settings/McpSettingsPanel.tsx
- docker/smoke.sh; docs/operating/running-with-docker.md

## Change Log

- 2026-12-26: Story created (ready-for-dev).
- 2026-12-26: Implemented; smoke and browser check pass; status review.
