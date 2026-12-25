# Story 27.7: Auth and admin UI

Status: ready-for-dev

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

- [ ] T1. Take the local-mode header fixture first (AC 1), before any shell change.
- [ ] T2. `src/auth/session-store.ts`, mode detection, `useCan`; client CSRF and error hooks; SSE pause (AC 1, 8).
- [ ] T3. Routes and `<AuthGate>`; `/login`, `/setup`, `/account/password` (AC 2–4).
- [ ] T4. Account menu in the shell; role-filtered menu items (AC 5).
- [ ] T5. `/settings/users` with Users and Activity tabs (AC 6).
- [ ] T6. `/settings/tokens` (AC 7).
- [ ] T7. Role-aware controls across the app; list them (AC 9). MCP panel in auth mode (AC 10).
- [ ] T8. Accessibility pass (AC 11); tests (AC 12).
- [ ] T9. Gates, web build, manual browser check (AC 13); docs (`docs/operating/auth-mode.md`: remove "web screens arrive with 27.7", add the screens; README note); story record; commit on `dev`. After review: fast-forward `main`, then in `~/src/ancestry_manager` run `pnpm install --frozen-lockfile` and `cd packages/core && npx tsc -b --force` and check `curl localhost:3000/api/health`. The owner's `pnpm dev` rebuilds the web bundle itself (vite build --watch).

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

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed: comprehensive developer guide created (2026-12-25).

### File List

## Change Log

- 2026-12-25: Story created (bmad-create-story). Status ready-for-dev.
