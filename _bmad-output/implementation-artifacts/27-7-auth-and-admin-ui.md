# Story 27.7: Auth and admin UI

Status: done

<!-- Created 2026-12-25 by bmad-create-story. Epic 27 (v1.5 Platform, phase B). Contract: ADR-P4 (with the owner's correction and the 27.2–27.4 review decisions), docs/design/identity-access-spec.md §5, §6, §10, §12, UX spec principle 5 and the v1.5 identity routes and components. Follows 27.4 (done, 9032d23). Share links (/shares, /s/:token, <ShareLinkDialog>, <LivingPlaceholder>) are NOT in this story: they come with 27.5/27.6 in phase C. -->

## Story

As the owner, and as a user,
I want login and first-owner setup screens, an account menu, and screens for users and personal tokens,
so that people can use auth mode in the browser and I can manage access without the command line, while local mode looks and behaves exactly as before.

## Context

- **Rules that stand:**
  - **Local mode** (auth off, the default) looks and behaves exactly as before: no login, no user menu, no extra clicks, no extra requests beyond one cheap mode probe (UX principle 5; v1.5 gate).
  - **Everyone with an account sees everything.** Roles only remove edit controls: a viewer sees no edit, approve or upload actions (UX spec).
  - **The server enforces every rule** (permission table). The UI hides what a role can't do, for clarity, and handles 401/403 gracefully.
- **Server endpoints this story uses** (all exist; spec §12):

  | Endpoint | Use |
  |---|---|
  | `GET /api/auth/session` | **404 in local mode** (no auth routes). In auth mode: `{ mode: 'auth', setup_required, user?: { id, username, display_name, role, must_change_password }, csrf_token? }`. |
  | `POST /api/auth/login {username, password}` | Sets the `amt_session` cookie and returns `{ user, csrf_token, must_change_password }`. Throttled; one generic error message. |
  | `POST /api/auth/logout`, `/api/auth/logout_all` | End this session, or all of the user's sessions. |
  | `POST /api/auth/password {current_password, new_password}` | Change password (also required when `must_change_password`). Returns a new `csrf_token` (the session is re-issued). |
  | `GET /api/auth/setup`, `POST /api/auth/setup {code, username, display_name, password}` | First owner. While no active owner exists, every other API call answers **503 `setup-required`**. |
  | `GET/POST /api/users`, `PATCH/DELETE /api/users/:id`, `POST /api/users/:id/reset_password`, `/unlock` | Owner only. Create and reset return a `temporary_password`, shown once. `409 last-owner` when a change would leave no active owner. |
  | `GET /api/audit?before&limit` | Owner only: the activity log. |
  | `GET/POST /api/tokens`, `DELETE /api/tokens/:id` | Personal tokens: `POST {name, scopes, expires_days, current_password}` → `201 { token, record }`, the token shown once. Scopes can't exceed the role (viewer: read). `expires_days`: 30, 90, 365, or `'none'` (owners only). Owner: `GET ?all=1` lists everyone's, and may revoke anyone's. |
  | `GET /api/settings/mcp` | In auth mode includes `auth_mode: true` and `token.configured: false`. `POST/DELETE /api/settings/mcp/token` answer 409 in auth mode. |

- **CSRF and errors (spec §5, §10):**
  - every cookie-authenticated non-GET request must send `X-CSRF-Token: <csrf_token>` (and comes from the same origin, which the browser does);
  - **401 `unauthenticated`** means logged out or expired;
  - **403 `forbidden`** means the role can't do this;
  - **403 `password-change-required`** means the user must change their password first;
  - **403 `csrf`** means the token is missing or stale: re-fetch the session and retry once;
  - **503 `setup-required`** means no owner exists yet;
  - **429 `rate-limited`** comes with `Retry-After`.
- **What exists in the web app** (read on `dev` at 9032d23):

  | Area | Today | This story |
  |---|---|---|
  | `src/api/client.ts` | The only module allowed to call `fetch` (`no-direct-fetch.test.ts` enforces it; `api/sse.ts` may use `EventSource`). `apiGet/apiPost/apiPatch/apiPut/apiDelete`, `x-request-id`, ProblemDetails → `ApiError`. Write calls pass AI-provenance headers (`x-ai-model: human-ui` …, `api/entities.ts`). | Add: (a) a CSRF hook: every non-GET request adds `X-CSRF-Token` when the auth store holds one; (b) on `403 csrf`, refresh the session once and retry; (c) a global auth-error hook: 401 → session store "logged out" (the login screen shows, then returns to the page); 503 `setup-required` → setup screen; 403 `password-change-required` → password screen. Cookies are same-origin (`credentials` default is fine; set `'same-origin'` explicitly). No new network APIs. |
  | `src/api/sse.ts` | `EventSource` for live events. | On error while logged out, stop reconnecting until login (avoid a reconnect storm of 401s). |
  | `src/router.tsx` | One route tree under `<RootlineShell>` (`createBrowserRouter`); `routes/settings.tsx`, `routes/maintenance.tsx` and so on; a `*` NotFound route. | Add `/login`, `/setup` and `/account/password` as **full-page routes outside the shell**; `/settings/users` and `/settings/tokens` inside it. An auth gate (`<AuthGate>`) wraps the shell. |
  | `src/shell/RootlineShell.tsx` | 60 px header. Its right side has `UploadQueueChip`, Share, Inbox, the review bell, and a person-icon button "Account and more pages" that opens a menu grouped Browse / Work / Data (`Export GEDCOM`, `Storage maintenance`) / App (`Settings`). | **Local mode:** unchanged, byte for byte (test). **Auth mode:** the person icon shows the user's initials. The menu starts with an **Account** group (display name and role, "Personal tokens", "Change password", "Log out", "Log out everywhere"). It adds "Users and activity" for owners, and hides the items the role can't use (viewer: no Inbox, no Export; non-owner: no Storage maintenance; Settings stays for everyone but its MCP panel is owner-only). Header buttons the role can't use (upload chip for viewers) are hidden. |
  | `src/features/settings/McpSettingsPanel.tsx` | Shared-token generate/remove and on/off switch. | In auth mode: show "MCP uses personal tokens in auth mode" with a link to `/settings/tokens`; hide generate/remove; keep the on/off switch for owners. |
  | State and data | `@tanstack/react-query` (`api/query-client.ts`), `zustand`, MUI 9 + `ui-kit/primitives.tsx` (`Button`, `IconButton`) + `ui-kit/kit.css`, Material Symbols icons. | Auth state in a small zustand store, `src/auth/session-store.ts` (`mode: 'unknown' \| 'local' \| 'auth'`, `user`, `csrfToken`, `setupRequired`), loaded once at start from `GET /api/auth/session`. Screens use react-query for lists. |

- **Role-aware controls.** A hook `useCan(capability)` (`src/auth/use-can.ts`) mirrors spec §4 for session users:
  - every role: `read`, `review`, `self`;
  - owner and editor: `write`, `approve`, `export`;
  - owner only: `maintenance`, `settings`, `users`, `shares`;
  - local mode: everything.

  Hide (don't disable) the primary write controls for roles without them. The dev surveys and lists the controls changed. At least:
  - review-queue approve, reject, bulk and edit-payload;
  - person, source, place and artifact edit entry points, and attach/upload actions;
  - inbox capture and the upload chip;
  - create and edit on to-dos, saved views/searches, smart groups, albums and photos;
  - the Export page action;
  - the Storage maintenance page;
  - the Settings MCP panel.

  A viewer who opens a write URL directly sees the page read-only, or a plain "You don't have access to this" when the page is write-only.

## Acceptance Criteria

1. **Mode detection.**
   - At start the app calls `GET /api/auth/session` once: 404 → `local`; 200 → `auth` with the user, CSRF token and `setup_required`; a network error → retry with backoff, without blocking local rendering for more than the existing app-load path.
   - **Local mode renders exactly as today** (header, menu, routes). One extra request (the probe) is the only difference.
   - A test renders the shell in local mode and compares the header DOM with a fixture taken from today's shell (written before any shell change).
2. **Login screen** (`/login`, `<LoginForm>`):
   - username and password fields, visible labels, autocomplete attributes (`username`, `current-password`), submit with Enter, a busy state;
   - the server's generic message on failure ("Username or password is wrong.");
   - a "try again in N s" message on 429 (from `Retry-After`);
   - on success: if `must_change_password` → `/account/password`; else back to the page that needed login (a `?next=` path, same-origin paths only; never an absolute URL);
   - follows the app's typography and theme (kit.css) and works in light and dark.
3. **Setup screen** (`/setup`):
   - shown whenever the session says `setup_required`, or any call answers 503 `setup-required`;
   - explains where the one-time code is: "printed in the server's terminal when it started";
   - fields: code, username, display name, password and repeat (must match), with policy hints (12+ characters, not the username, not a common password);
   - on success the owner is logged in and lands on the tree;
   - a 409 ("setup is already done") sends the person to `/login`.
4. **Password change** (`/account/password`):
   - current, new and repeat fields, with the policy hints;
   - required when `must_change_password` (no other navigation offered; logout still possible);
   - on success the new CSRF token is stored;
   - the error messages are the server's (wrong current password, policy, same as current, 429 lock).
5. **Account menu** (auth mode; `<UserMenu>` inside the existing menu, not a second button):
   - the Account group as in Context;
   - "Log out" → `POST /api/auth/logout`, clears the session store and react-query cache → `/login`;
   - "Log out everywhere" asks for confirmation (MUI dialog, not `window.confirm`);
   - the person button shows the user's initials and an accessible name ("Account: <display name>, <role>").
6. **Users and activity** (`/settings/users`, owner; `<UsersTable>`):
   - **Users:** username, display name, role, status, locked, last login.
   - **Actions:** add user (dialog: username, display name, role, optional email and commit email) → shows the temporary password once with a copy button and "share it privately; they must change it at first login"; change role; disable or enable; reset password (shows the temporary password once, and says their tokens were revoked); unlock; delete (confirm).
   - `409 last-owner` → "There must always be at least one active owner."
   - **Activity tab:** paginated `GET /api/audit` (newest first, "Load more"), showing when, who (username), action (plain words: "logged in", "token created", …), and the target.
   - A non-owner opening the URL gets "You don't have access to this".
7. **Personal tokens** (`/settings/tokens`, every role; `<TokenManager>`):
   - **List:** name, `…hint`, scopes (granted and effective, when they differ), created, last used, expires, state (active, expired, revoked).
   - **Create dialog:**
     - name;
     - scope checkboxes limited to the role (a viewer sees read only);
     - expiry select: 30, 90 (default) or 365 days, plus "never" for owners;
     - **current password** (required).
   - On create: shows the token **once** in a read-only field with Copy, a warning that it won't be shown again, and a short "Use it in Claude Desktop" hint (`/mcp` URL plus `Authorization: Bearer …`).
   - Revoke with confirmation.
   - Owners get an "All users" toggle (`?all=1`) and can revoke anyone's.
   - The plain token is never written to the react-query cache, logs or localStorage; it leaves memory when the dialog closes.
8. **Global error handling:**
   - 401 anywhere → the session store goes to logged-out and the router shows `/login?next=<current path>`, keeping the page to return to;
   - 403 `forbidden` → the calling screen shows "You don't have access to this" (a shared component), never a raw error;
   - `403 csrf` → one silent session refresh and retry, then an error;
   - SSE stops reconnecting while logged out and resumes after login.
9. **Role-aware controls** via `useCan()` as in Context. For each hidden control the dev lists the file and the capability in the Dev Agent Record. A test renders the review queue and a person page as a viewer (no approve/reject/edit controls) and as an editor (present).
10. **Settings MCP panel in auth mode** as in Context (test).
11. **Accessibility:**
    - every new screen has a page `<h1>`, labelled fields, visible focus, errors announced (`role="alert"`), and keyboard-only operation (dialogs trap focus and return it);
    - the color contrast of the new text meets WCAG AA in both themes.
12. **Tests** (vitest + Testing Library, as the web package does):
    - the session store and mode detection (404 → local);
    - the client CSRF header and the 401/503/403 hooks;
    - login (success, failure, 429, `next=` sanitising), setup, password change;
    - the account menu (auth vs local, roles);
    - the users table actions (temporary password shown once, `last-owner` message);
    - tokens (scopes limited by role, "never" only for owners, the token shown once and cleared on close);
    - role-aware controls;
    - the local-mode header fixture;
    - `no-direct-fetch` still passes.
13. **Quality gates:**
    - typecheck **by exit code** (`pnpm typecheck > log 2>&1; echo exit=$?`);
    - lint shows no new errors (compare touched files with HEAD);
    - full suite passes;
    - the web build passes (`pnpm --filter @ancestry-manager/web build`);
    - a manual check in a browser against a throwaway auth-mode server on another port: setup → login → create a user → log in as them → change password → create a token → log out. Report what was checked. Never use the owner's real data repo or stop their server.

## Tasks / Subtasks

- [x] T1. Take the local-mode header fixture first (AC 1), before any shell change.
- [x] T2. `src/auth/session-store.ts`, mode detection, `useCan`; client CSRF and error hooks; SSE pause (AC 1, 8).
- [x] T3. Routes and `<AuthGate>`; `/login`, `/setup`, `/account/password` (AC 2–4).
- [x] T4. Account menu in the shell; role-filtered menu items (AC 5).
- [x] T5. `/settings/users` with Users and Activity tabs (AC 6).
- [x] T6. `/settings/tokens` (AC 7).
- [x] T7. Role-aware controls across the app; list them (AC 9). MCP panel in auth mode (AC 10).
- [x] T8. Accessibility pass (AC 11); tests (AC 12).
- [x] T9. Gates, web build, manual browser check (AC 13); docs (`docs/operating/auth-mode.md`: remove "web screens arrive with 27.7", add the screens; README note); story record; commit on `dev`. After review: fast-forward `main`, then in `~/src/ancestry_manager` run `pnpm install --frozen-lockfile` and `cd packages/core && npx tsc -b --force` and check `curl localhost:3000/api/health`. The owner's `pnpm dev` rebuilds the web bundle itself (vite build --watch).

### Review Findings

Code review 2026-12-25 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). Owner chose all recommendations: 1-1, 2-1, 3-1, 4-1, apply every patch.

- [x] [Review][Decision→Patch] Role-aware sweep (1-1): hide every write control the AC 9 minimum names (place, artifact, person tabs, tree saved views, transcription, photo fields and suggestions, to-do actions, album drag/drop/reorder/cover, smart groups, saved searches); list file + capability; viewer/editor tests for review queue and person page
- [x] [Review][Decision→Patch] Settings for everyone (2-1): "Your account" section for all; MCP panel owner-only
- [x] [Review][Decision→Patch] Own row in Users (3-1): only a "Change password" link on your own row
- [x] [Review][Decision→Patch] Session probe (4-1): neutral loading until the probe answers; local only on 404/non-auth body; 3 retries with backoff, then "Can't reach the server" + Retry
- [x] [Review][Patch] Failed logout / logout-all reported as success [shell/RootlineShell.tsx, auth/AuthScreens.tsx]
- [x] [Review][Patch] One-time secret dialogs close on Esc/backdrop [features/account/TokensPage.tsx, UsersPage.tsx]
- [x] [Review][Patch] Copy says "Copied" when it failed [features/account/OneTimeSecret.tsx]
- [x] [Review][Patch] Temporary password kept in the react-query mutation cache [features/account/UsersPage.tsx]
- [x] [Review][Patch] safeNext lets control characters through; check the resolved origin [auth/safe-next.ts]
- [x] [Review][Patch] Stale canApprove in review-queue shortcuts; unguarded A/R/E in the detail view [features/review-queue/*]
- [x] [Review][Patch] Per-user stores survive logout / user switch [auth/session-store.ts]
- [x] [Review][Patch] SSE keeps reconnecting while a password change is required [live/LiveUpdatesProvider.tsx]
- [x] [Review][Patch] 403 forbidden not mapped to the shared no-access component (AC 8) [api, ui]
- [x] [Review][Patch] Auth-route 401/503 never update auth state [api/client.ts]
- [x] [Review][Patch] Setup treats every 409 as "already set up" [auth/AuthScreens.tsx]
- [x] [Review][Patch] Login with must-change user; password Cancel leaves app; next drops hash [auth/*]
- [x] [Review][Patch] /settings/users and /settings/tokens not guarded in local mode [router.tsx]
- [x] [Review][Patch] BulkActionBar hidden entirely for viewers (Spot-check, Clear) [features/review-queue/ReviewQueueView.tsx]
- [x] [Review][Patch] Token list lacks Created (AC 7) [features/account/TokensPage.tsx]
- [x] [Review][Patch] Add user lacks email / commit email (AC 6) [features/account/UsersPage.tsx]
- [x] [Review][Patch] Activity: target column, loading names, refresh after actions (AC 6) [features/account/UsersPage.tsx]
- [x] [Review][Patch] UX: Add user keeps state after Cancel; "undefined" in closing dialogs; token shown after Cancel mid-request [features/account/*]
- [x] [Review][Patch] Error text: empty detail; Retry-After; dead branch [auth/AuthScreens.tsx]
- [x] [Review][Patch] Missing tests: MCP panel auth mode (AC 10), password change success, reset password, SSE pause (AC 8, 12)
- [x] [Review][Patch] Local-mode fixture test: run the probe in local mode; fail when a fixture is missing [shell/local-mode-header.test.tsx]
- [x] [Review][Patch] Story record AC 9 / AC 13 accuracy
- [x] [Review][Defer] MCP panel snippet shows 127.0.0.1 in auth mode [features/settings/McpSettingsPanel.tsx] — deferred, pre-existing; public origin arrives with Epic 28 deploy
- [x] [Review][Defer] Concurrent 403 csrf each reload the session [api/client.ts] — deferred, harmless
- [x] [Review][Defer] withAuthHeaders drops a Headers-object init [api/client.ts] — deferred, latent (no caller passes one)

## Dev Notes

### Guardrails

- **Local mode is sacred:** the shell and menu must render identically (fixture test). The only addition is the session probe. Don't add spinners or delays in local mode.
- **Only `api/client.ts` calls `fetch`.** Add auth calls in `src/api/auth.ts` on top of `apiGet/apiPost`.
- **Secrets in the browser:**
  - never store passwords, temporary passwords or tokens in localStorage, sessionStorage, react-query caches or logs;
  - the CSRF token lives in memory only (it is fetched again with the session);
  - clear password fields after submit.
- **`next=` redirects** accept only same-origin relative paths starting with `/` (and not `//`).
- **The server is the authority:** UI hiding is convenience; a 403 must still be handled everywhere.
- **No new dependencies.** MUI 9, react-query, zustand and react-router 7 are already there.
- **Style:** follow `ui-kit/primitives.tsx`, `ui-kit/kit.css` and the existing settings/maintenance screens; Material Symbols icons; British/plain English in labels, as elsewhere in the app.
- **Branch rules:** work in `~/src/ancestry_manager-dev` on `dev`; never push; never touch the owner's data repo; never stop the owner's server (use another port for the manual check, with a throwaway repo, and stop only your own process).

### Build and test commands

```bash
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use
pnpm exec vitest run packages/web/src/<paths>
pnpm exec vitest run --maxWorkers=4
pnpm typecheck > /tmp/tc.log 2>&1; echo exit=$?
pnpm --filter @ancestry-manager/web build
```

### Edge cases

- A session that expires while a form is open: a 401 on submit keeps the page in `next=`; after login the form's values are gone (acceptable, and never store passwords to restore them).
- The setup screen while another browser just finished setup: 409 → login.
- An owner demoting themselves: their own session ends (27.2), so the next request is 401 → login.
- Logging out in one tab: other tabs get 401 on their next request → login.
- Local mode where `/api/auth/session` answers 404 slowly, or not at all (server down): don't block rendering; local mode is assumed after an error, without retrying forever.
- A viewer deep-linking to `/review-queue/:id`: shows the proposal read-only, with no approve/reject.

### References

- `docs/design/identity-access-spec.md` §4 (capabilities), §5, §6, §10, §12
- `_bmad-output/planning-artifacts/ux-design-specification.md` principle 5, v1.5 identity routes and components
- `_bmad-output/planning-artifacts/epics.md` Story 27.7
- `docs/operating/auth-mode.md`
- Code: `packages/web/src/{router.tsx,App.tsx}`, `api/{client,sse,settings,entities,query-client}.ts`, `api/no-direct-fetch.test.ts`, `shell/RootlineShell.tsx` (+ test), `features/settings/McpSettingsPanel.tsx`, `routes/{settings,maintenance}.tsx`, `ui-kit/{primitives.tsx,kit.css}`, `docs/design/rootline-app/APP_SHELL.md`
- Server: `packages/server/src/auth/{routes,plugin,permissions}.ts`
- Previous stories: `27-2-users-and-login.md`, `27-4-per-user-mcp-tokens.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- MUI 9 `Stack`/`Typography` refuse system props (`alignItems`, `fontWeight`, …): moved into `sx` (typecheck exit 1 → 0).
- Two test queries failed because an open MUI menu/dialog hides the rest of the page from accessibility queries; fixed with `hidden: true` and waiting for the close transition.
- Manual browser check found: Log out landed on `/login?next=<page>` (the gate redirected before the shell's navigate). Fixed with `signedOut(true)` / `loggedOutByUser`; test added and mutation-checked (fails without the fix).

### Completion Notes List

- Ultimate context engine analysis completed: comprehensive developer guide created (2026-12-25).
- **AC 1 local mode unchanged:** the header and menu fixtures (T1, commit 8527612) still match. The session probe treats a 404, a non-auth body or an unreachable server as local mode. Every role check returns true outside auth mode.
- **AC 2–4 screens:** `/login` (server messages, 429 wait, password cleared on failure, `next=` sanitised by `safeNext`), `/setup` (repeat must match; 409 → login), `/account/password` (forced and normal; the forced form offers Log out). `<AuthGate>` wraps the shell.
- **AC 5 account menu:** initials and `aria-label="Account: <name>, <role>"`; an Account group (Personal tokens, Change password, Log out, Log out everywhere with a confirmation dialog). Owners get Users and activity. Role filtering: viewers lose Inbox, Export, Storage maintenance, Settings, the inbox button and the upload chip; editors lose Storage maintenance and Settings. **Deviation (reverted in review 2-1 — Settings is now for everyone with a "Your account" section; the MCP panel is owner-only):** the story says "Settings stays for everyone but its MCP panel is owner-only". Today the Settings page holds only the MCP panel (`GET /api/settings/mcp` needs the owner-only `settings` capability), so for non-owners it would be an empty page with a load error. Settings is therefore listed and routed for owners only; non-owners reach their own things (tokens, password) from the Account group. When a panel for everyone is added, switch the menu item back to `read`.
- **AC 6 users:** add (temporary password shown once), role, disable/enable, reset password, unlock, delete; last-owner message; the Activity tab is the audit log with Load more.
- **AC 7 tokens:** scopes limited by role, "never" only for owners, password asked again, the token shown once then cleared, MCP hint, revoke, and an owners' "All users" view.
- **AC 8 client:** `X-CSRF-Token` on writes; a stale CSRF token refreshes the session and retries once; 401, 503 setup-required and 403 password-change-required route to the right screen. The live-update stream pauses while logged out.
- **AC 9 role-aware controls (after review 1-1).** Hidden with `<Can cap>` / `useCan`, not disabled; the server still enforces. Write-only routes show "no access" through `<RequireCap>`: maintenance, person edit and edit-relationships, inbox, export. Controls by file (capability):
  - review-queue/ReviewQueueView: bulk Approve/Reject (approve; Spot-check and Clear stay) and the A/R shortcuts; review-queue/StagedWriteDetailView: Approve, Edit then approve, Reject and the A/R/E shortcuts (approve)
  - person/ReviewQueueTab Accept/Reject, person/PendingReviewChip Approve/Reject (shared by place, artifact, source and tags), person/StagedWritesBanner Accept/Reject, GalleryTab "Approve" alert, photos/PhotoDetailsPanel suggestion Accept/Reject (approve)
  - person/EnrichedIdentityHeader: Edit profile, portrait upload; FactsTab Add fact; FactsPanel reasoning edit; EvidenceTab Add source, Extract facts, promote, delete backlink, delete evidence; NotesTab Add note; HeirloomsTab Add artifact, delete custody; FamilyTab Edit relationships, Add relative; PersonTagsEditor (static pill); GalleryTab Upload, caption editing, Link to a fact, Use as profile photo, Remove from person (write)
  - place/PlaceView Edit (and the name-history editor behind it); artifact/ArtifactsListView New artifact; ArtifactView Edit metadata; AcquisitionRecordsList and CustodyChainTimeline Add, edit, delete (write)
  - tree/TreeExplorer Update view, Save as new, remove view, notes read-only; attachments/TranscriptionPane Edit, Remove translation, + Translation; MediaViewerDialog Add transcription (write)
  - photos/PhotoDetailsPanel Title, Date, Place (read-only text), Tag person, remove face, event link and remove, Add back, back text/translation and Save, Edit notes, Also add to album; PhotoViewerPage Tag people (T) and the T shortcut (write)
  - todos/TodoList Add, status checkbox, resolution Save, Mark done / Won't fix / Reopen; quality/IssueTable Create to-dos, Make to-do; quality/PersonQualityCard Make to-do (write)
  - albums/AlbumsPage New album, Edit, New sub-album, Upload, Remove from album, Make cover, drag-and-drop upload, drag-to-reorder, tile selection (write)
  - smart-groups/SmartGroupView Edit, Delete; SaveSmartGroupButton "Save as Smart Group" (saved searches) (write)
  - source/SourceView Annotate; backlinks/BacklinksPanel promote; disambiguation/DisambiguationView Mark as different / candidate same (write)
  - shell: Inbox button, upload chip, menu items by role
  - Left visible on purpose: read-only actions (open, filter, Open in tree, Spot-check, pager, Full size); editors reachable only through hidden entry points or `RequireCap` routes (PlaceNameHistoryEditor, inbox internals); unrendered editors (SourceMetadataEditor, AttachmentEditor, RegionList); the tree's local drag-to-arrange (not saved).
- **AC 10 MCP panel:** in auth mode it explains personal tokens and links to `/settings/tokens`; generate/rotate/remove are hidden; snippets show `<your token>`.
- **AC 11:** each new screen has an `<h1>`, labelled fields and `role="alert"` errors; dialogs are MUI (focus trap and return).
- **AC 12 tests:** `src/auth/auth-ui.test.tsx` (23 tests: mode detection, client hooks, screens and gate, menus by role, logout redirect, users, tokens, role-aware approve controls), plus the local-mode fixture test and `no-direct-fetch`.
- **AC 13 gates:** typecheck exit 0; no new lint errors (30 touched files compared with HEAD); full suite 3520 passed / 33 skipped; web build OK. Manual check on a throwaway auth-mode server (port 3998, scratch repo): setup (through the API, so the setup code stays out of the transcript) → gate to `/login?next=` → login → owner menu → add viewer (temporary password shown once) → log out → viewer login (Enter submits) → forced password change → viewer menu filtered → token created with read only, accepted by `/mcp` → Log out everywhere. Two checks fell back to unit tests because the browser script tool lost page access at the end: the inbox "no access" message and the token being cleared after Done.
- **Review fixes (2026-12-25):** all 4 decisions and 22 patches applied (see Review Findings). Tests: `src/auth/auth-ui.test.tsx` (25), `src/auth/auth-ui-review.test.tsx` (19), `features/person/person-roles.test.tsx` (4), BulkActionBar viewer case; the local-mode fixture test now runs the real probe and fails on a missing fixture. Mutation-checked: logout failure, gate loading, secret dialog guard, detail shortcuts, probe retries, auth-route 401, safeNext (both guards), sweep (FactsTab). Gates: typecheck exit 0; no new lint errors (59 files); full suite 3544 passed / 33 skipped; web build OK. The role sweep was done by a sub-agent and checked here (typecheck, suite, lint, mutation).
- Removed the server startup warning "web app login screens arrive with Story 27.7"; updated `docs/operating/auth-mode.md` and README.

### File List

- packages/web/src/shell/local-mode-header.test.tsx, shell/__fixtures__/local-mode-header.html, shell/__fixtures__/local-mode-menu.json (T1, commit 8527612)
- packages/web/src/api/auth-hooks.ts (new)
- packages/web/src/api/auth.ts (new)
- packages/web/src/api/client.ts
- packages/web/src/api/settings.ts
- packages/web/src/auth/session-store.ts (new)
- packages/web/src/auth/use-can.ts (new)
- packages/web/src/auth/Can.tsx (new)
- packages/web/src/auth/RequireCap.tsx (new)
- packages/web/src/auth/NoAccess.tsx (new)
- packages/web/src/auth/safe-next.ts (new)
- packages/web/src/auth/AuthScreens.tsx (new)
- packages/web/src/auth/AuthGate.tsx (new)
- packages/web/src/auth/auth-ui.test.tsx (new)
- packages/web/src/features/account/OneTimeSecret.tsx (new)
- packages/web/src/features/account/UsersPage.tsx (new)
- packages/web/src/features/account/TokensPage.tsx (new)
- packages/web/src/router.tsx
- packages/web/src/main.tsx
- packages/web/src/live/LiveUpdatesProvider.tsx
- packages/web/src/shell/RootlineShell.tsx
- packages/web/src/features/settings/McpSettingsPanel.tsx
- packages/web/src/features/review-queue/ReviewQueueView.tsx
- packages/web/src/features/review-queue/StagedWriteDetailView.tsx
- packages/web/src/features/person/ReviewQueueTab.tsx
- packages/web/src/features/person/EnrichedIdentityHeader.tsx
- packages/web/src/features/person/GalleryTab.tsx
- packages/web/src/features/todos/TodoList.tsx
- packages/web/src/features/albums/AlbumsPage.tsx
- packages/web/src/features/photos/PhotoDetailsPanel.tsx
- packages/server/src/auth/startup.ts
- docs/operating/auth-mode.md
- README.md

## Change Log

- 2026-12-25: Story created (bmad-create-story). Status ready-for-dev.
- 2026-12-25: Code review (3 layers): 4 decisions (owner: all recommendations), 22 patches applied, 3 deferred, 4 dismissed. Status done.
- 2026-12-25: Implemented (bmad-dev-story): auth screens, gate, account menu, users and tokens pages, client CSRF/auth hooks, role-aware controls, MCP panel in auth mode, docs. Status review.
