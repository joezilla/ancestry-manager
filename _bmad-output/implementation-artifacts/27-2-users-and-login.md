# Story 27.2: Users and login

Status: done

<!-- Created 2026-12-25 by bmad-create-story. Epic 27 (v1.5 Platform, phase B). Contract: ADR-P4 (Accepted, with the owner's correction of 2026-12-25) in architecture.md and docs/design/identity-access-spec.md §1, §2, §5, §9–§12. Follows 27.1 (done). -->

## Story

As the owner,
I want to turn on auth mode, create the first owner safely and let family and co-researchers log in,
so that the app can be reached from the network without being open to everyone, while local mode stays exactly as it is today.

## Context

- **Design is settled:** ADR-P4 (Accepted) and the spec. Read spec §1 (modes), §2 (`auth.db`), §5 (sessions, CSRF, throttling), §9 (proxy), §10 (errors), §11 (audit), §12 (routes).
- **The owner's correction (2026-12-25):** everyone with an account sees everything; roles limit what they can **change**. This story therefore needs no read filtering at all.
- **Scope split with the next stories:**

  | Item | Here (27.2) | Later |
  |---|---|---|
  | `auth.db`, users, sessions, login, setup, password, CSRF, throttling, audit, proxy trust | ✓ | |
  | Gate in auth mode: non-public routes need a session (401) | ✓ | |
  | **Interim coarse role rule** (AC 6) so 27.2 is safe on its own | ✓ | replaced by the full permission table in 27.3 |
  | Full permission table, completeness test, MCP tool checks, git author = acting user, provenance `user` | | 27.3 |
  | Personal tokens, `MCP_HTTP_TOKEN` refusal in auth mode, import of the 11.4 Settings token | | 27.4 |
  | Login, setup, user menu and admin screens in the web app | | 27.7 |

  Until 27.7 ships, auth mode is exercised through the API and the CLI. The owner keeps local mode (the default) for daily use, so nothing changes for them.
- **What exists today** (read on `dev`, 2026-12-25):

  | Area | Today | This story |
  |---|---|---|
  | `server/src/index.ts` `main()` | `buildServerContext()` → git perf settings → `resolveHttpExposure(env)` + `McpHttpSettings.load` + `assertNetworkBindHasToken` (exit 1 on `HttpExposureError`, releasing the lock and closing the index) → `buildApp` → `listen({ host: exposure.host })` → stdio attach → shutdown hooks. | Add `resolveAuthMode()` next to `resolveHttpExposure` (same error-handling path). In auth mode: open `auth.db`, print the setup code when there are no users, and pass the auth context to `buildApp`. Close `auth.db` in shutdown, after the index. |
  | `server/src/app.ts` `buildApp` | Plugins: request-id → logging → error-handler → multipart. If `exposure.networkExposed`, an `onRequest` hook answers 403 to every non-loopback client except `/mcp`. Then routes, perf, blob maintenance, MCP route plus `/api/settings/mcp`, SPA (last), live events. | **Auth off:** unchanged, byte for byte, and no auth hook is registered. **Auth on:** register `@fastify/cookie` and the auth plugin (hook plus auth routes) **instead of** the 11.4 network-403 hook (auth replaces it); keep everything else. |
  | `transport/http-exposure.ts` | `HOST` / `MCP_TRANSPORT` / `MCP_HTTP_TOKEN` rules; `assertNetworkBindHasToken` refuses a network bind with no MCP token. | In auth mode a network bind no longer needs an MCP token (the app is gated by login). `/mcp` keeps its 11.4 token check until 27.4. |
  | Config `.ancestry-manager.toml` | Read from `process.cwd()`. `context.ts` has `readTomlString()` for flat scalars, and core `blobs/config.ts` has a `[blob_store]` table parser (`parseBlobStoreToml`: strings, numbers, line-numbered errors that never echo values). | Generalise the table parser in core to `parseTomlTable(text, table)` (blob config calls it with `blob_store`, behaviour and tests unchanged) and read `[auth]` with it. **Arrays aren't supported**, so `trust_proxy` is a comma-separated string. Update spec §1 in the same commit. |
  | State dir | `<data repo>/.ancestry-manager-state/` with `.gitignore` `*` (`STATE_DIR_GITIGNORE`). It holds `index.db`, `mcp-http.json` (0600, written atomically via temp + rename), `server.lock`, `thumbs/` and the blob cache. | Add `auth.db` (0600) here. |
  | Errors | `problem-details.ts` `ERROR_TYPES` (validation, not_found, conflict, forbidden, busy, …) and the `problem()` helper; routes answer `application/problem+json`. | Add `unauthenticated`, `csrf`, `password_change_required`, `last_owner`, `rate_limited` and `setup_required` (spec §10). |
  | Logging | `plugins/logging.ts` logs `request_id`, method, **url**, status and duration. It doesn't log headers or bodies. | Nothing secret goes into a URL in this story (login and passwords are JSON bodies). Don't add header or body logging. |
  | CLI | `scripts/` depends **only on core** (`backup:*`, `index:*`, `blobs:*`, …, run via root `package.json` scripts). | The auth store and password code live **in core** (`core/src/auth/`) so both the server and `auth:*` scripts use them. Spec §2 names `server/src/auth/store.ts`; move it to core and update the spec. |
  | Tests | Server tests build a context like `server.integration.test.ts` `makeCtx()` (temp repo, in-memory index) and call `buildApp(...)` with `app.inject`. | Same pattern, with a temp `auth.db`. |

## Acceptance Criteria

1. **Mode resolution** (`server/src/auth/mode.ts`, pure, unit-tested like `http-exposure.ts`).
   - Inputs: `ANCESTRY_AUTH`, `ANCESTRY_TRUST_PROXY`, `ANCESTRY_PUBLIC_ORIGIN`, `ANCESTRY_SESSION_IDLE_DAYS`, `ANCESTRY_SESSION_MAX_DAYS`, plus the same keys in `[auth]` (`enabled`, `trust_proxy`, `public_origin`, `session_idle_days`, `session_max_days`). The environment wins, and an empty env var counts as unset.
   - Defaults: auth off; idle 7 days and absolute 30 days (D8); no trusted proxy.
   - The startup table of spec §1 holds, **except** the `MCP_HTTP_TOKEN` refusal, which moves to 27.4 (until then `/mcp` keeps 11.4's token check in both modes). Update spec §1 to say so.
   - With auth off and `ANCESTRY_TRUST_PROXY` set, refuse to start with the message "a proxy needs auth: set ANCESTRY_AUTH=on".
   - With auth on and `trust_proxy` set, `public_origin` is required.
   - Invalid values (not `on`/`off`, a bad CIDR, non-integer days, idle > max, a non-https public origin that isn't loopback) fail startup with a message that names the setting.
   - Errors go through the existing startup error path (release the lock, close the index, exit 1).
2. **Local mode is unchanged.**
   - With auth off, `buildApp` registers no auth hook, cookie plugin or auth route; `/api/auth/session` answers 404.
   - The 11.4 network rules and every existing test pass unchanged.
   - A test asserts that `app.printRoutes()` with auth off equals today's route list exactly.
3. **`auth.db` store** (`core/src/auth/store.ts`, exported from core).
   - Schema exactly as spec §2. Numbered migrations; `schema_meta.version`; WAL; `foreign_keys = ON`; the file is created with mode 0600 (and chmod 0600 if it exists with looser bits).
   - Its own `better-sqlite3` connection, never `IndexDatabase`, outside the git write lock.
   - **Isolation tests:** deleting and rebuilding the index, and `importArchive` into the repo, leave `auth.db` byte-identical. `auth.db` is under the state dir's `.gitignore` (`git status` stays clean after creating it).
   - API (synchronous better-sqlite3, small transactions): users (create, get by id or username, list, update role / display name / email / commit email / status, delete, set password, record a login failure, lock, unlock); sessions (create, get by hash, touch, delete one, delete all for a user, prune expired); audit (append, list paged, prune older than 365 days).
   - The **last-owner invariant** is enforced inside the same transaction as any update, disable or delete, raising `LastOwnerError`.
   - Username rule `^[a-z0-9][a-z0-9._-]{1,31}$` (stored lowercase). Commit email defaults to `<username>@users.noreply.invalid`. IDs are `U-<ULID>`.
4. **Passwords** (`core/src/auth/passwords.ts`).
   - `@node-rs/argon2`: argon2id, memoryCost 19456, timeCost 2, parallelism 1 (spec §5). `verify` for checks. When a stored hash's parameters are weaker than the current ones, re-hash on a successful login.
   - Policy: 12–256 characters after NFC normalisation; not equal to the username (case-insensitive); not in the bundled common-password list (`core/src/auth/common-passwords.txt`, the top 10,000, one per line, loaded once).
   - Error messages say which rule failed, never echo the password.
   - **Constant-ish timing:** an unknown username runs one verify against a fixed dummy hash.
5. **Auth plugin in auth mode** (`server/src/auth/plugin.ts`, registered by `buildApp` only when auth is on).
   - `@fastify/cookie` registered. `trustProxy` is set on the Fastify instance from `ANCESTRY_TRUST_PROXY` (an array of CIDRs), never `true` (spec §9).
   - An `onRequest` hook resolves the session from the `amt_session` cookie (spec §5) and sets `request.user` (id, username, role, display name, `mustChangePassword`), or nothing.
   - **Public routes** (no session needed): `GET /api/health`, `GET /api/auth/session`, `POST /api/auth/login`, `GET|POST /api/auth/setup`, `/mcp` (keeps its own 11.4 token check), and the SPA's static files and fallback (**not** `/api/*`). Everything else without a valid session → 401 `unauthenticated` (spec §10), including SSE `/api/events` and `/api/staged-writes/stream`, and `serve_attachment` and thumbnails.
   - **No users yet:** every route except `GET /api/health`, `GET|POST /api/auth/setup`, `GET /api/auth/session` and the SPA files → 503 `setup-required`.
   - `mustChangePassword`: everything except `GET /api/auth/session`, `POST /api/auth/password` and `POST /api/auth/logout` → 403 `password-change-required`.
6. **Interim coarse role rule** (replaced by 27.3's table; one function, `server/src/auth/interim-roles.ts`, with a comment saying so).
   - Any logged-in user may use `GET`/`HEAD` on any route (everyone sees everything; this includes the review queue, todos and quality).
   - Non-GET/HEAD needs owner or editor, **except** the self routes (`/api/auth/logout*`, `/api/auth/password`).
   - **Owner only, any method:** `/api/users*`, `/api/audit`, `/api/settings/*`, `/api/blobs/*`, `/api/perf_*`. (`GET /api/blobs/*` and `/api/perf_stats` are maintenance views: owner only.)
   - Violations → 403 `forbidden`. A test drives one route per class as owner, editor and viewer.
7. **Sessions and CSRF** (spec §5).
   - The cookie value is 32 random bytes base64url. Attributes: `HttpOnly`; `SameSite=Lax`; `Path=/`; no `Domain`; `Secure` when the effective protocol is https or the bind isn't loopback; `Max-Age` = time to `expires_at`.
   - Only `sha256(cookie)` is stored.
   - Renewal: `last_seen_at`, `expires_at = min(created + max, now + idle)`, at most once an hour, re-sending the cookie.
   - Expired sessions are pruned at startup and hourly.
   - **CSRF** on cookie-authenticated non-GET/HEAD requests (the login and setup POSTs are exempt; they have no session yet but **do** get the Origin check):
     - `X-CSRF-Token` must equal the session's token (constant-time compare);
     - `Origin` must equal the public origin (or the request's own `Host` origin when no public origin is configured), else `Sec-Fetch-Site: same-origin`, else reject (403 `csrf`).
   - Tests: a missing token, a wrong token, a cross-origin `Origin`, and no `Origin` and no `Sec-Fetch-Site` each → 403. The matching request passes.
8. **Routes** (spec §12; all JSON, ProblemDetails on error, registered only in auth mode).
   - `GET /api/auth/session` → `{ mode: 'auth', setup_required, user?: { id, username, display_name, role, must_change_password }, csrf_token? }`.
   - `POST /api/auth/login {username, password}`:
     - Throttled (AC 9). One message for every failure: "Username or password is wrong." (no enumeration, including for locked and disabled users).
     - On success: a new session (any presented session deleted first), the cookie, `{ user, csrf_token, must_change_password }`, audit `login.ok`.
   - `POST /api/auth/logout` and `POST /api/auth/logout_all` (keeps nothing; clears the cookie).
   - `POST /api/auth/password {current_password, new_password}`: verifies the current password, applies the policy, deletes the user's other sessions, re-issues the current session with a new id, and clears `must_change_password`.
   - `GET /api/auth/setup` → `{ setup_required }`. `POST /api/auth/setup {code, username, display_name, password}` works only while no users exist: it checks the code (constant time, AC 10), creates the owner (commit email = today's git identity email from `ctx.identity` if set, else the default), logs them in, and audits `setup.done`.
   - Users (owner): `GET /api/users`; `POST /api/users {username, display_name, role, email?, commit_email?}` → `{ user, temporary_password }` (16 random characters, shown once, `must_change_password = 1`); `PATCH /api/users/:id {display_name?, role?, email?, commit_email?, status?}`; `DELETE /api/users/:id`; `POST /api/users/:id/reset_password` → `{ temporary_password }`; `POST /api/users/:id/unlock`.
     - Role change, disable and reset delete that user's sessions.
     - Changing or deleting yourself follows the same last-owner rule.
     - `409 last-owner` from `LastOwnerError`.
   - `GET /api/audit?before=<id>&limit=<1..200>` (owner), newest first.
   - Request validation is strict (unknown fields rejected; types and lengths checked) using the codebase's existing style (hand validation returning `validationProblem`, as the routes do today).
9. **Throttling** (spec §5; in memory, plus `users.failed_logins` and `locked_until`).
   - 5 failures per username per 15 min → `locked_until = now + 15 min`, audit `login.locked`.
   - 20 attempts per IP per 15 min → 429 `rate-limited` with `Retry-After`.
   - Setup code: 10 attempts per IP per hour → 429.
   - A successful login resets that user's failure count. A locked user gets the generic failure message until unlocked or expired.
   - The IP is `request.ip` (proxy-aware only through trusted hops).
10. **First owner.**
    - In auth mode with zero users, the server generates a setup code (8 Crockford base32 characters, crypto-random) at startup and prints it **to stderr** (stdout is reserved for MCP stdio frames) in one clear line: `Auth setup: open /setup and enter code XXXX-XXXX (valid until an owner exists)`. It is not written to the Pino log file stream as a structured field, and it is never logged anywhere else.
    - The code lives only in memory; a restart makes a new one.
    - Whether users exist is checked from `auth.db` on each request (cheap), so an owner created by the CLI while the server runs takes effect at once.
11. **CLI** (`scripts/auth/`, root scripts `auth:add-user`, `auth:set-password`, `auth:list-users`).
    - `pnpm auth:add-user --repo <data repo> --username <u> --role owner|editor|viewer [--display-name <n>]` prompts for the password twice on a TTY (no echo), or reads one line from stdin when not a TTY. It never accepts the password as an argument.
    - `pnpm auth:set-password --repo <data repo> --username <u>` resets a password (recovery when the owner is locked out), clears the lock, and deletes the user's sessions.
    - `pnpm auth:list-users --repo <data repo>` prints username, role, status and last login (no hashes).
    - All three write audit rows with actor `cli`. They work while the server runs (WAL).
    - Usage errors exit 1 with a usage line, in the style of `scripts/backup/*.ts` (`UsageError`).
12. **Audit and secrets** (spec §11).
    - Events written to `audit_log` and to Pino (`info`, `{ audit: action, actor, target }`): `login.ok`, `login.failed`, `login.locked`, `logout`, `logout.all`, `setup.done`, `user.created`, `user.updated`, `user.role_changed`, `user.disabled`, `user.enabled`, `user.deleted`, `user.unlocked`, `password.changed`, `password.reset`, `access.denied` (at most 1 per user + route per minute).
    - Rows older than 365 days are pruned at startup.
    - **Secrets test:** a full flow (setup, login, CSRF write, password change, reset) runs with known secrets, then captures every Pino line (a test logger stream) and dumps `audit_log`. It asserts that no password, temporary password, session cookie value, CSRF token or setup code appears.
13. **Auth mode plus a network bind.**
    - In auth mode the 11.4 `onRequest` 403 hook is **not** registered: the login gate replaces it. `assertNetworkBindHasToken` applies only when auth is off.
    - Startup logs `{ auth: 'on', users: n, setup_required, trust_proxy: [...] }`.
    - When auth is on, a one-line warning says the web app's login screens arrive with Story 27.7, and until then use the API and `auth:*` CLI.
14. **Dependencies (D7):** `@node-rs/argon2` (^2.2, in core) and `@fastify/cookie` (^11.1, in server), pinned as the repo pins others.
    - Check that `@node-rs/argon2` loads on Node 24 without a build step (prebuilt N-API binary). If pnpm needs a build-approval entry, add it the same way as `better-sqlite3` in the root `package.json`.
    - No other new dependency (no `@fastify/rate-limit`, no `@fastify/csrf-protection`).
15. **Quality gates.** Typecheck, lint and the full suite pass (`--maxWorkers=4`). New code is covered by unit tests (mode, passwords, store, throttle, CSRF) and `app.inject` integration tests (every route and the gates). Mutation spot-checks, at least 6, as in earlier stories: for example, flip the CSRF compare, drop the last-owner check, skip the dummy-hash verify, make `trustProxy` true, skip the setup-only-when-empty check, accept an expired session. Each must make a test fail.

## Tasks / Subtasks

- [x] T1. Config: `parseTomlTable` in core (refactor `parseBlobStoreToml` onto it, blob tests unchanged); `server/src/auth/mode.ts` + tests (AC 1). Update spec §1 (comma-separated `trust_proxy`; `MCP_HTTP_TOKEN` refusal moved to 27.4).
- [x] T2. Dependencies: add `@node-rs/argon2` to core and `@fastify/cookie` to server; verify install, build and load on Node 24 (AC 14).
- [x] T3. `core/src/auth/passwords.ts` + common-password list + tests (AC 4).
- [x] T4. `core/src/auth/store.ts` (schema, migrations, users, sessions, audit, last-owner invariant) + tests, including the isolation tests (AC 3). Update spec §2's path to core.
- [x] T5. Error types (`problem-details.ts`) per spec §10.
- [x] T6. `server/src/auth/plugin.ts`: cookie, trustProxy, session hook, public list, setup-required, must-change-password, CSRF, throttling, interim roles (AC 5–7, 9). Wire into `buildApp` (auth on only) and `index.ts` (mode, `auth.db` open and close, setup code, startup logs) (AC 2, 10, 13).
- [x] T7. Routes: session, login, logout(s), password, setup, users, audit (AC 8).
- [x] T8. Audit events and the secrets test (AC 12).
- [x] T9. CLI `scripts/auth/{add-user,set-password,list-users}.ts` + root scripts + tests (AC 11).
- [x] T10. Tests: auth-off regression (route list identical, 11.4 behaviour), the role-class matrix, the CSRF matrix, throttling (fake clock), the setup race (two concurrent setup POSTs → exactly one owner), sessions (renewal, idle and absolute expiry, logout-all, role change ends sessions). Mutation spot-checks (AC 15).
- [x] T11. Docs: README "Settings" table (`ANCESTRY_AUTH` etc. and the `auth:*` commands, marked "web login screens arrive with 27.7"); `docs/operating/` short note "Turning on auth mode" (first owner, recovery with `auth:set-password`, proxy settings).
- [x] T12. Full gates (typecheck, lint, full suite), story file updates, commit on `dev`, and fast-forward `main` after review.

### Review Findings

*Code review 2026-12-25 (Blind Hunter, Edge Case Hunter, Acceptance Auditor) of commit 41948d5.*

- [x] [Review][Decision] Account lockout can be used to lock out anyone, including the only owner — **owner chose: lock per username + client address** (a stranger only locks themselves out); becomes a patch below. Original: five wrong passwords from anyone lock an account for 15 minutes; one address can keep 4 accounts locked indefinitely; the owner then needs shell access (`auth:set-password`). Options: keep it (CLI recovery), lock per username + address, or replace the lock with a growing delay.
- [x] [Review][Decision] `Secure` cookie only on https (narrows ADR-P4/AC 7 "or the bind isn't loopback") — **owner accepted the deviation as built (startup warning on a non-https network bind), 2026-12-25**; record in ADR-P4. Original: the owner signs off on the deviation, or the server refuses (rather than warns about) auth mode on a non-https network bind.
- [x] [Review][Patch] Lockout per username + client address (from Decision 1): failures and locks keyed on (username, address /64 for IPv6); a locked pair doesn't block the same user from another address; owner unlock clears all pairs for the user [core/auth/store.ts; routes.ts login]
- [x] [Review][Patch] Percent-encoded paths skip the login gate and the owner-only rule (`GET /%61pi/users` unauthenticated; editor `POST /api/%75sers {role:owner}`) — gate on the matched route pattern [packages/server/src/auth/plugin.ts:97; interim-roles.ts:13]
- [x] [Review][Patch] `/mcp` open on a network bind in auth mode with no MCP token (Host header check only, client-controlled) — refuse non-loopback clients when no token is configured [packages/server/src/index.ts:115; plugin.ts:hook]
- [x] [Review][Patch] Viewers refused read-only POST routes (search, query, get_entity, tree_neighborhood, backlinks, staged-write lists, quality scores) [packages/server/src/auth/interim-roles.ts:18]
- [x] [Review][Patch] Setup closes without an owner when the CLI adds a non-owner first — key setup on "no active owner"; CLI refuses a non-owner first user [plugin.ts; startup.ts; core/auth/store.ts createFirstOwner; scripts/auth/add-user.ts]
- [x] [Review][Patch] Concurrent logins get past the per-user lock — serialise login attempts per username [packages/server/src/auth/routes.ts:105]
- [x] [Review][Patch] No limit on wrong `current_password` guesses in password change [routes.ts:140]
- [x] [Review][Patch] Login failures never expire (old failures count toward a lock); AC 9 / spec §5 say 5 per 15 min — add `last_failed_at` (migration 2) and a 15-minute window [core/auth/store.ts:373]
- [x] [Review][Patch] `auth.db-wal` / `auth.db-shm` not 0600 [core/auth/store.ts:open]
- [x] [Review][Patch] Temporary-password alphabet has 57 characters; rejection bound assumes 56 (biased) [core/auth/passwords.ts:generateTemporaryPassword]
- [x] [Review][Patch] Per-IP limiter keyed on the exact address (IPv6 rotation inside a /64) and its map can grow without bound [packages/server/src/auth/throttle.ts]
- [x] [Review][Patch] Two processes migrating a new auth.db at once can crash; a newer schema version is opened silently [core/auth/store.ts:migrate]
- [x] [Review][Patch] `logout_all` blocked while the user must change their password [plugin.ts MUST_CHANGE_OK]
- [x] [Review][Patch] "New password must differ" compares un-normalised strings [routes.ts:154]
- [x] [Review][Patch] Reset of a user deleted at the same moment answers 500 [routes.ts reset_password]
- [x] [Review][Patch] Audit log pruned only at startup [packages/server/src/auth/startup.ts]
- [x] [Review][Patch] CLI: Ctrl-C at the prompt leaves stdin flowing (hang); control characters become part of the password [scripts/auth/shared.ts:60]
- [x] [Review][Patch] Dummy hash made lazily on first unknown-user login (cold-start timing tell) — make it at startup [core/auth/passwords.ts:verifyDummy]
- [x] [Review][Patch] AC 2 route-list test isn't an exact comparison with today's list — compare with a committed fixture [packages/server/src/auth/auth.integration.test.ts]
- [x] [Review][Patch] AC 12 secrets test never runs setup (setup code never sent or captured) [auth.integration.test.ts]
- [x] [Review][Patch] Missing tests: owner-only routes as viewer, settings/perf in integration, GET setup, user.enabled, HEAD, setup-code limit, encoded paths, read-only POSTs as viewer [auth.integration.test.ts]
- [x] [Review][Patch] Record gaps: spec §12 still says 503 for setup-after-setup (409 as built), §2 still names `server/src/auth/migrations/`, `LastOwnerError` → `AuthStoreError('last_owner')`, `[blob_store]` now accepts booleans, `importArchive` isolation is moot (import needs an empty target), public-origin installs must be opened at the public origin [docs/design/identity-access-spec.md; story Dev Agent Record; docs/operating/auth-mode.md]
- [x] [Review][Defer] Deleting a user who created share links fails (FK without cascade) [core/auth/store.ts share_links] — deferred, share links arrive in 27.6
- [x] [Review][Defer] Expected Origin derived from Host when no public origin is set (DNS rebinding can drive login/setup attempts and lockouts on loopback) [plugin.ts expectedOrigin] — deferred, low impact; revisit with 27.3/ADR-P5 hosting
- [x] [Review][Defer] `.ancestry-manager.toml` read from the working directory; a missing or unreadable file silently means auth off [packages/server/src/index.ts] — deferred, pre-existing config-location pattern (blob store, git identity); prefer `ANCESTRY_AUTH` in the environment

## Dev Notes

### Guardrails

- **Local mode is sacred.** With auth off, not one extra hook, plugin or route runs. The v1.5 gate is "no slower, no extra clicks". AC 2's route-list test proves it.
- **Everyone sees everything** (owner's correction). Don't add any read filtering by role. Reads only need a valid session in auth mode.
- **Never log secrets:** passwords, temporary passwords, cookie values, CSRF tokens, setup codes. Pino goes to stderr; the setup code is printed once to stderr as plain text and is not a structured log field. No header or body logging.
- **stdout is reserved** for MCP stdio frames (see `app.ts` and `context.ts` comments). Never write to stdout from the server.
- **`auth.db` is not `index.db`.** Separate connection; never touched by index rebuild, recovery or import.
- **No new dependencies beyond the two approved** (`@node-rs/argon2`, `@fastify/cookie`). Throttling and CSRF are hand-written. If something else seems needed, stop and ask.
- **Match the codebase:** hand-written validation returning ProblemDetails (as the existing routes do); route files under `server/src/routes/` or `server/src/auth/routes/` with a `register…Routes(app, …)` function; core exports through `packages/core/src/index.ts`; `.js` import suffixes (ESM).
- **Time** comes from `ctx.now()` where the code already uses it, and from an injectable clock in the throttle and session code, so tests use fake time instead of sleeping.
- **Branch rules:** work in `~/src/ancestry_manager-dev` on `dev`; commit only on `dev` and never push. Fast-forward `main` in `~/src/ancestry_manager` after the story is done. Don't touch `nohup.out` or `restart.txt` there. The owner's server runs from the main checkout: never stop it. After core changes, rebuild core's dist in the main checkout only if asked.
- **No real data:** tests use temp repos only. Never touch `~/src/jto-ancestry-tree-data`.

### Build and test commands

```bash
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use
cd packages/core && npx tsc -b            # server and scripts tests use core's dist
pnpm exec vitest run <paths>              # targeted
pnpm exec vitest run --maxWorkers=4       # full suite
pnpm -s typecheck
(git diff --name-only; git ls-files --others --exclude-standard) | grep '\.ts$' | xargs pnpm exec eslint
```

### Edge cases to cover

- Two concurrent `POST /api/auth/setup` with the right code: exactly one succeeds (the store creates the first owner inside a transaction that checks `COUNT(*) = 0`).
- The cookie is present but its session was deleted (logout elsewhere) → 401, and the stale cookie is cleared.
- Clock moves past `expires_at` between requests → 401.
- A disabled user's existing session → 401 on the next request (sessions deleted on disable; also check `status` in the hook).
- A role change while logged in takes effect on the next request (sessions deleted, so re-login).
- Username case: `Alice` and `alice` are the same user.
- `X-Forwarded-For` from an untrusted peer is ignored (`request.ip` stays the socket address).
- `HEAD` follows `GET` for the interim role rule.
- SSE: a stream opened before logout keeps running until it ends (acceptable); new opens need a session.
- `/mcp` in auth mode: unchanged 11.4 token check (no session needed); the network-bind token rule doesn't apply in auth mode, but a `/mcp` with no token on a network bind still fails its Host check, as today.

### References

- `_bmad-output/planning-artifacts/architecture.md` ADR-P4 (decisions 1, 2, 5, 9, 10, 11, 12, 14; owner's answers and correction)
- `docs/design/identity-access-spec.md` §1, §2, §5, §9, §10, §11, §12, §14
- `_bmad-output/planning-artifacts/epics.md` Story 27.2
- `_bmad-output/planning-artifacts/prd.md` FR65, FR71, NFR16, NFR33
- Code: `packages/server/src/{index.ts,app.ts,context.ts,problem-details.ts}`, `transport/http-exposure.ts`, `settings/mcp-http-settings.ts` (atomic 0600 file pattern, `timingSafeEqual`), `plugins/logging.ts`, `packages/core/src/blobs/config.ts` (TOML table parser), `scripts/backup/export.ts` (CLI style), `server.integration.test.ts` (`makeCtx`, `app.inject`)
- Previous story: `_bmad-output/implementation-artifacts/27-1-auth-adr.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- `Algorithm.Argon2id` from `@node-rs/argon2` is an ambient const enum (TS2748 with isolatedModules): the params use `algorithm: 2` with a comment.
- The last-owner check first refused deleting a viewer in a store with no owner at all; it now refuses only a change that takes the active-owner count from ≥1 to 0.
- The SecLists top-10k list has only 10 entries of 12+ characters, so the bundled list is the 10,000 most common 12+ character passwords from the 1M list (`common-passwords.ts`, a TS module so it ships in core's dist).
- **Mutation run incident (fixed):** the first mutation script restored files with `git checkout`, which reverted the uncommitted `app.ts` wiring and failed silently for the untracked new files, leaving mutations in place. Every file was repaired by hand and checked (typecheck, 62 auth tests), then the mutation run was repeated with per-file backups. A stale core `dist` (the restored file had an older mtime, so `tsc -b` skipped it) was fixed with `tsc -b --force`.

### Completion Notes List

- Ultimate context engine analysis completed: comprehensive developer guide created (2026-12-25).
- **Built:**
  - core: `auth/store.ts` (`AuthStore`: schema v1 per spec §2 plus `last_login_at`, users, sessions, audit, last-owner invariant, atomic first owner), `auth/passwords.ts` (argon2id 19 MiB/t2/p1, policy, re-hash check, dummy verify, temporary passwords), `auth/common-passwords.ts`, `config/toml-table.ts` (`parseTomlTable`; `parseBlobStoreToml` now uses it, and `true`/`false` values are accepted).
  - server: `auth/mode.ts` (spec §1), `auth/plugin.ts` (cookie, session hook, setup-required, must-change-password, interim roles, same-origin + CSRF, hourly renewal, audit helper), `auth/routes.ts` (session, login, logout, logout_all, password, setup, users CRUD, reset, unlock, audit), `auth/throttle.ts`, `auth/interim-roles.ts`, `auth/startup.ts` (open auth.db, prune, setup code to stderr, warnings).
  - `app.ts` registers auth only when given, instead of 11.4's network hook, and sets `trustProxy` only from the configured list. `index.ts` resolves the mode, skips the MCP-token network rule in auth mode, warns on a non-https network bind, and closes auth.db on every exit path. New error types in `problem-details.ts`.
  - CLI: `scripts/auth/{add-user,set-password,list-users}.ts` + root and scripts `package.json` entries.
  - Docs: README settings and "Users and login"; `docs/operating/auth-mode.md`; spec §1, §2, §5 "as built" notes.
- **Deviations from the story/spec, all recorded in the spec:**
  - `Secure` cookie on https (protocol or https public origin) only, not "non-loopback bind": browsers drop Secure cookies on plain http, which would make LAN login impossible. A startup warning covers a non-https network bind instead.
  - `MCP_HTTP_TOKEN` refusal in auth mode is deferred to 27.4 (as the story said).
  - The store lives in core (CLI access).
  - `POST /api/auth/setup` after setup answers 409 (not 503).
  - Per-username failures count consecutively until success or lock (stored in auth.db) rather than in a 15-minute window.
- **Tests:** core auth 16, server mode/roles/throttle 24, integration 19, CLI 3 (62 total). Full suite 3,377 passed / 33 skipped (391 files). Typecheck clean. Lint clean apart from one warning that predates this story (`index.ts` unused eslint-disable).
- **Mutations: 9 of 9 caught:** CSRF compare, last-owner check, `trustProxy: true`, setup-only-when-empty, session expiry, interim write rule, must-change-password gate, same-origin check, account lock. Skipping the dummy verify is a timing-only change that no test catches; the code path is covered by the "same message" test.
- **Real start:** a throwaway repo on port 3999 with `ANCESTRY_AUTH=on`: setup code printed once to stderr, 503 before setup, setup + session work, nothing on stdout, no secret in the logs. Stopped afterwards; the owner's server wasn't touched.

### File List

- *(review fixes)* `packages/server/src/auth/local-mode-routes.txt` (new: the local-mode route list taken before 27.2, byte-identical to the 27.1 inventory); `docs/operating/auth-mode.md`, `_bmad-output/planning-artifacts/architecture.md` (ADR-P4 review decisions), `_bmad-output/implementation-artifacts/deferred-work.md` (modified)

- `packages/core/src/auth/{store,passwords,common-passwords,index}.ts`, `packages/core/src/auth/auth.test.ts` (new)
- `packages/core/src/config/{toml-table,index}.ts` (new)
- `packages/core/src/blobs/config.ts`, `packages/core/src/index.ts`, `packages/core/package.json` (modified)
- `packages/server/src/auth/{mode,plugin,routes,throttle,interim-roles,startup}.ts`, `packages/server/src/auth/{mode.test,auth.integration.test}.ts` (new)
- `packages/server/src/{app,index,problem-details}.ts`, `packages/server/package.json` (modified)
- `scripts/auth/{shared,add-user,set-password,list-users}.ts`, `scripts/auth/auth-cli.test.ts` (new)
- `scripts/package.json`, `package.json`, `pnpm-lock.yaml` (modified)
- `README.md`, `docs/design/identity-access-spec.md` (modified); `docs/operating/auth-mode.md` (new)
- `_bmad-output/implementation-artifacts/27-2-users-and-login.md` (this file)

## Change Log

- 2026-12-25: Story created (bmad-create-story). Status ready-for-dev.
- 2026-12-25: Implemented (dev-story). Status review.
- 2026-12-25: Code review (3 layers): 2 decisions (owner: lock per user + address; Secure-on-https accepted), 22 patches applied, 3 deferred, 6 dismissed. Main fixes: the login gate and role rule now use the matched route pattern (percent-encoded paths bypassed both); `/mcp` without a token is loopback-only on a network bind in auth mode; read-only POSTs allowed for viewers; setup open while no active owner; per-user serialised login checks; per-address lock with a 15-minute failure window (auth.db migration 2); password-change guesses limited; WAL/SHM 0600; migration race and newer-schema refusal; unbiased temporary passwords; IPv6 /64 keys and a bounded limiter; dummy hash at startup; exact local-mode route fixture; setup-inclusive secrets test; 24 new tests. Recorded deviations: `[blob_store]` accepts `true`/`false`; `AuthStoreError('last_owner')` instead of `LastOwnerError`; the `importArchive` isolation case is moot (import needs an empty target); CLI audit rows go to auth.db only (the CLI has no Pino). Full suite 3,401 passed / 33 skipped. Status done.
