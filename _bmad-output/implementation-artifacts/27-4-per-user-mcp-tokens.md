# Story 27.4: Per-user MCP and API tokens

Status: done

<!-- Created 2026-12-25 by bmad-create-story. Epic 27 (v1.5 Platform, phase B). Contract: ADR-P4 (decision 6, owner's answers and correction, 27.2/27.3 review decisions) and docs/design/identity-access-spec.md §6 (+ §3 as built, §4, §12). Follows 27.3 (done, 726ed96). -->

## Story

As a user,
I want my own revocable tokens with chosen scopes,
so that my AI agents act as me, within my role, and I can cut one off without affecting anyone else.

## Context

- **Rules that stand:**
  - everyone with an account reads everything; roles limit changes;
  - local mode (auth off, the default) behaves exactly as today, including Story 11.4's `/mcp` token from `MCP_HTTP_TOKEN` or the Settings screen;
  - the permission table (`server/src/auth/permissions.ts`) is the only authority;
  - `allowed()` already handles `token` principals: scopes, capped by the user's current role; never `export`, `self`, `users`, `shares`, `settings` or `maintenance`.
- **Closes two 27.3 deferrals:**
  - (a) the shared `/mcp` token acting as `local` in auth mode;
  - (b) `tools/list` not filtered by permission.
- **What exists today** (read on `dev` at 726ed96):

  | Area | Today | This story |
  |---|---|---|
  | `auth.db` `tokens` table (migration 1) | `id TK-…`, `user_id` (cascade), `name`, `token_sha256 UNIQUE`, `hint`, `scopes` (JSON), `created_at`, `last_used_at`, `expires_at`, `revoked_at`, `source` (`user` \| `imported_11_4` \| `oauth`). No store methods yet. | `AuthStore` token methods (AC 2). No migration needed. |
  | `Principal` (core) | `token` variant: `tokenId`, `tokenName`, `scopes` (effective), plus user fields. | The hook and `/mcp` build it. |
  | Auth hook (`auth/plugin.ts`) | Resolves only the session cookie → `request.principal = user`. Same-origin check on every write; CSRF token on cookie writes. | Resolve `Authorization: Bearer amt_…` **first**. With a valid token: `request.principal = token` (cookie ignored); **no CSRF and no same-origin check** (a browser can't attach it by itself). A bearer header that is present but invalid gives **401**, never a fallback to the cookie. The permission table then decides. |
  | `/mcp` (`transport/streamable-http.ts`) | `onRequest`: switched off → 404; `settings.authorize(authorization, host)` (11.4 token, or the loopback Host check without one); POST only. The handler builds a fresh MCP server per request and calls `transport.handleRequest(request.raw, reply.raw, body)`. `mcp-tools/register.ts` reads `extra.authInfo.extra.principal` (`local` when absent, refused when malformed). | **Auth mode:** a personal token is **required** (401 otherwise, same JSON-RPC error shape). Attach `request.raw.auth = { token: '<hint>', clientId: tokenId, scopes, extra: { principal } }` (the SDK passes `req.auth` as `extra.authInfo`) before `handleRequest`. The 11.4 `authorize` and the loopback-only rule (`mcpLoopbackOnly`) don't apply in auth mode. **Local mode:** unchanged. |
  | `tools/list` | Lists all 52 tools to everyone. | Filter by `allowed(principal, MCP_PERMISSIONS[name])` (a read-only token sees only read and review tools). `local` sees all 52, so local mode is unchanged. |
  | 11.4 Settings token | `settings/mcp-http-settings.ts`: `mcp-http.json` (0600) keeps `token_sha256`, `token_hint`, `token_created_at`, `enabled`. `routes/settings-mcp.ts`: `GET/PUT /api/settings/mcp`, `POST/DELETE /api/settings/mcp/token`. | **Import (spec §6.5):** when auth mode starts with an active owner, or right after setup creates the first owner, a stored `token_sha256` becomes an owner token named "Imported shared token" (all three scopes, `source = 'imported_11_4'`, hint and created_at kept). The hash is then cleared from `mcp-http.json` (`enabled` kept), audit `token.imported`. The owner's MCP clients keep working unchanged. In auth mode, `POST/DELETE /api/settings/mcp/token` answer 409 "use personal tokens (/api/tokens)". `GET` reports `token: { configured: false, source: null }` plus `auth_mode: true`. |
  | `MCP_HTTP_TOKEN` | Env token for `/mcp`. | With auth on → **refuse to start**: "MCP_HTTP_TOKEN can't be used with ANCESTRY_AUTH=on: create a personal token (POST /api/tokens, or pnpm auth:create-token) and use it instead". This completes spec §1, which 27.2 deferred. |
  | Commit author | `auth/acting.ts`: `actingIdentity` gives `display name <commit email>` for `user` and `token` principals. Commits are built in core `git/commit.ts` (`gitCommit`, used by `withTransaction`), `staging/{decide-helpers,flush-batch-commits,bulk-approve,bulk-reject}.ts`, and server `operations/execute.ts` (post-close) and `recovery.ts`. | **`Via-Token` trailer (spec §6.6):** `GitIdentity` gains an optional `viaToken?: string` (the token's name). Every place that applies an identity's `-c user.name/-c user.email` also adds `--trailer "Via-Token: <name>"` (git ≥ 2.32; this machine has 2.98). The name is cleaned like a display name (no newlines or control characters; at most 64 characters). `actingIdentity` sets it for token principals only. Batch entries keep it (identity grouping key includes it). |
- **CLI:** add `pnpm auth:create-token --repo <data repo> --username <u> --name <n> [--scopes read,write,approve] [--expires-days 30|90|365|none]`. It prints the token once to stdout (and nothing else on stdout) and audits with actor `cli`. This is the headless way to make the first token before the 27.7 screens exist. Add `auth:list-tokens` (no secrets) and `auth:revoke-token --id TK-…`.

## Acceptance Criteria

1. **Format and storage** (spec §6.1–6.4):
   - the token is `amt_` + 43 base64url characters (32 random bytes), stored only as `sha256`, with `hint` = the last 4 characters;
   - `scopes` is a non-empty subset of `read`/`write`/`approve`, stored sorted;
   - `name` is 1–64 characters (trimmed, no control characters);
   - expiry is `none` | 30 | 90 | 365 days (API default 90);
   - at most **20 active** (not revoked, not expired) per user, enforced in one transaction;
   - the plain token is returned **once**, on creation, and appears in no log, audit row or later response.
2. **`AuthStore` methods** (core):
   - `createToken({ userId, name, scopes, expiresAt, source?, sha256, hint })`;
   - `listTokens(userId)` / `listAllTokens()` (no hashes);
   - `getActiveTokenByHash(sha256)` (joins the user; `revoked_at IS NULL`, expiry in the future or NULL, user `active`);
   - `revokeToken(id)`;
   - `touchTokenLastUsed(id)` (at most once a minute);
   - `countActiveTokens(userId)`.
   Unit tests cover each, the limit, expiry and cascade on user delete.
3. **Effective scopes** = granted ∩ cap(role) (owner/editor → all three, viewer → read), **computed per request** from the user's current role. Demoting a user narrows their tokens on the next request (test). A disabled or deleted user's tokens stop working (test).
4. **Bearer on `/api/*`** (auth mode):
   - `Authorization: Bearer amt_…` → `request.principal` = token, cookie ignored, no CSRF or same-origin check;
   - invalid, revoked or expired → 401 `unauthenticated` (audit rate-limited `token.rejected` with the hint only);
   - `Authorization` with another scheme or a malformed value → 401;
   - writes made with a token are authored by the token's user, with the `Via-Token` trailer;
   - proposals record `proposed_by.user`; decisions `decided_by`.
   Tests:
   - a read token can GET and use read-only POSTs but not write;
   - a write token can stage but not approve;
   - an approve token can approve;
   - no token reaches `self` (`/api/auth/password`, `/api/tokens`), `users`, `settings`, `maintenance` or `export` (403).
5. **`/mcp` in auth mode:** a personal token is required (401 JSON-RPC error otherwise, including for the old 11.4 token if it wasn't imported). The principal is attached as auth info. Tool calls are checked by the existing gate and authored by the token's user with `Via-Token`. `tools/list` is filtered (AC 6). Tests go through the real `/mcp` route with `app.inject`:
   - initialize + `tools/list` + `tools/call` with a viewer token (list shows only read/review tools; `create_person` refused with "not allowed: write");
   - an editor token's `create_person` → staged, `proposed_by.user`, and the commit author is the editor with the trailer;
   - after revocation → 401.
6. **`tools/list` filtering:** only tools the principal may call; `local` sees all 52 (local regression test: stdio and 11.4 `/mcp` list all tools).
7. **11.4 migration:**
   - import as described in Context, at startup with an active owner and right after first setup (tests for both);
   - idempotent: a second start doesn't duplicate (the hash is gone; a UNIQUE hash conflict is treated as already imported);
   - the old Bearer value works unchanged against `/mcp` afterwards (test);
   - `MCP_HTTP_TOKEN` with auth on refuses to start with the guidance message (unit test on the startup rule);
   - `POST/DELETE /api/settings/mcp/token` answer 409 in auth mode.
   **Local mode:** no change at all (existing 11.4 tests pass unchanged).
8. **Routes** (spec §12; add each to `HTTP_PERMISSIONS`, and update the completeness inventory):
   - `GET /api/tokens` (`self`): the caller's tokens; with `?all=1` and owner role, all users' tokens with username;
   - `POST /api/tokens` (`self`): `{ name, scopes, expires_days? }` → 201 `{ token: <plain>, record }`;
   - `DELETE /api/tokens/:id` (`self`): own token; an owner may revoke anyone's (checked in the route), otherwise 404.
   - Records: `{ id, name, hint, scopes, effective_scopes, created_at, last_used_at, expires_at, revoked_at, source }`.
   - Strict validation; audit `token.created` and `token.revoked`.
9. **`Via-Token` trailer** at every commit site that applies an identity (Context). Tests:
   - a token-authored direct write and a token-authored approval each carry `Via-Token: <name>`;
   - session-authored commits don't;
   - local mode doesn't;
   - a token name with a newline can't inject a second trailer.
10. **CLI** `auth:create-token`, `auth:list-tokens`, `auth:revoke-token`, in the style of `scripts/auth/*` (usage errors exit 1; no secret but the one printed token).
11. **Docs:**
    - README settings and auth commands;
    - `docs/operating/auth-mode.md` (personal tokens: create, scopes, expiry, revoke; how the old shared token moves over; configuring Claude Desktop or another MCP client with `Authorization: Bearer amt_…`);
    - spec §6 "as built" notes.
12. **Quality gates:**
    - typecheck **by exit code** (`pnpm typecheck > log 2>&1; echo exit=$?`);
    - lint shows no new errors (compare touched files with HEAD);
    - full suite passes;
    - at least 6 mutation spot-checks: revoked token still accepted; scopes not capped by role; CSRF required for bearer (or not skipped for cookies); `tools/list` not filtered; import duplicates; `Via-Token` trailer dropped. Each must fail a test. Back up each file to `.mutbak` and restore from it, never `git checkout`; pass test paths as an array (zsh doesn't word-split); rebuild core with `--force` after restoring.

## Tasks / Subtasks

- [x] T1. Core `AuthStore` token methods + tests (AC 1–3).
- [x] T2. Token issue/verify helpers (format, hash, effective scopes, principal building) in `server/src/auth/tokens.ts` + tests.
- [x] T3. Hook: bearer resolution, CSRF and origin bypass for bearer, 401 for bad bearer (AC 4).
- [x] T4. `/mcp` auth-mode token requirement and `raw.auth` principal; `tools/list` filter (AC 5, 6).
- [x] T5. 11.4 import at startup and after setup; `MCP_HTTP_TOKEN` refusal; settings token routes 409 in auth mode (AC 7).
- [x] T6. `/api/tokens` routes + permission table entries (AC 8).
- [x] T7. `Via-Token` trailer through `GitIdentity.viaToken` at every commit site (AC 9).
- [x] T8. CLI (AC 10).
- [x] T9. Tests, docs, gates, mutations (AC 11, 12); story record; commit on `dev`. After review: fast-forward `main`, then in `~/src/ancestry_manager` run `pnpm install --frozen-lockfile` and `cd packages/core && npx tsc -b --force`, and check `curl localhost:3000/api/health`.

### Review Findings

*Code review 2026-12-25 (Blind Hunter, Edge Case Hunter, Acceptance Auditor) of commit 26440cd.*

- [x] [Review][Decision] **Owner chose (2026-12-25): a password reset revokes all the user's tokens, and tokens are refused while a temporary password is pending** (becomes a patch). Original: Tokens survive a password reset and "log out everywhere", and skip the must-change-password gate — an owner resetting a compromised account (or `auth:set-password`) ends sessions only; the user's tokens keep working, even while a temporary password is pending.
- [x] [Review][Decision] **Owner chose: only Bearer headers count as token credentials; other schemes are ignored and the session cookie applies** (becomes a patch). Original: Any non-Bearer `Authorization` header (e.g. a reverse proxy's HTTP Basic login) makes every logged-in API call 401 — by design in AC 4, but it breaks a common self-hosting setup.
- [x] [Review][Decision] **Owner chose: creating a token requires the current password; only owners may choose "no expiry"** (becomes a patch). Original: Creating a token needs only a session (no password re-check), and any role may choose "no expiry" — one hijacked session becomes permanent access.
- [x] [Review][Patch] Password reset (owner reset, `auth:set-password`) revokes all the user's tokens (audit `token.revoked`, reason reset); tokens of a user with `must_change_password` are refused (401) [auth/routes.ts; auth/tokens.ts; scripts/auth/set-password.ts]
- [x] [Review][Patch] Only `Bearer` Authorization counts: another scheme is ignored (cookie applies); a malformed Bearer value is still 401 [auth/tokens.ts parseBearer; auth/plugin.ts]
- [x] [Review][Patch] `POST /api/tokens` requires `current_password` (verified like the password change: per-address limit, failures counted); "no expiry" only for owners; CLI unchanged (shell access already trusted) [auth/routes.ts]
- [x] [Review][Patch] Viewers can create write/approve tokens (ADR-P4: viewer "read scope only"); scopes above the current role must be refused at creation (API and CLI) [auth/routes.ts POST /api/tokens; scripts/auth/create-token.ts]
- [x] [Review][Patch] Rejected-bearer bookkeeping is keyed on the caller-chosen hint: unbounded map growth and one audit row per guess — key by client address, cap the map, audit at most once a minute per address; same for `/mcp` rejections (not audited today) [auth/plugin.ts; transport/streamable-http.ts]
- [x] [Review][Patch] 11.4 import: clearing the stored hash can crash startup forever (unwritable file) and loses the token if auth is switched off again — keep the hash in `mcp-http.json` (ignored in auth mode), make startup import failures a warning, report the token as not configured in auth mode, and exercise the "already imported" path [auth/tokens.ts; index.ts; settings-mcp.ts; settings/mcp-http-settings.ts]
- [x] [Review][Patch] Import only runs at startup or after setup — also run it when an owner becomes active again (PATCH user) [auth/routes.ts]
- [x] [Review][Patch] Loud warning when the import happens (the shared token now has owner power, no expiry); docs recommend replacing it with a personal token [index.ts; docs/operating/auth-mode.md]
- [x] [Review][Patch] `createToken` uses a deferred transaction (CLI + server racing at the limit → SQLITE_BUSY 500) — immediate [core/auth/store.ts]
- [x] [Review][Patch] A bad bearer on a public route still falls back to the cookie — treat the request as anonymous [auth/plugin.ts]
- [x] [Review][Patch] `/mcp` handler fails open to `local` if no token principal is attached in auth mode — refuse [transport/streamable-http.ts]
- [x] [Review][Patch] `tools/list` with an invalid principal returns an empty list — refuse with an error [mcp-tools/register.ts]
- [x] [Review][Patch] `?all=1` checks the role in the route — use the table's `users` capability [auth/routes.ts]
- [x] [Review][Patch] Pre-decision commits of unrecorded proposals carry the decider's Via-Token — no token trailer on those commits [core/staging/decide-helpers.ts]
- [x] [Review][Patch] `Via-Token` names aren't unique and allow bidi/C1 characters — trailer `Via-Token: <name> (<token id>)`; token names refuse bidi controls and C1 characters [core/git/identity.ts; core/auth/tokens.ts]
- [x] [Review][Patch] CLI: `list-tokens --username <unknown>` exits 0 with "no tokens"; `create-token` mints for a disabled user; tokens of disabled users show as active [scripts/auth/*]
- [x] [Review][Patch] `recovery.ts` builds its git identity by hand — use `identityConfigArgs` [server/src/recovery.ts]
- [x] [Review][Patch] Git ≥ 2.32 is needed for `--trailer` — check at startup (warn) and document [index.ts; README]
- [x] [Review][Patch] Missing tests: MCP write staged with `proposed_by.user`; 401 status after revoke and for a not-imported old token on `/mcp`; the real import wiring; a token-authored direct write's Via-Token; local mode has no Via-Token [auth/tokens.test.ts]
- [x] [Review][Patch] Test hard-codes 49 tools — compute from the table; orphaned doc comment in principal.ts; `authInfo.token` comment says "hint" but holds the name [tokens.test.ts; core/access/principal.ts; streamable-http.ts]
- [x] [Review][Patch] Record gaps: the two 27.3 deferrals closed are not marked in deferred-work.md; "import duplicates" mutation (now meaningful); story Context said `token: '<hint>'` [deferred-work.md; story record]
- [x] [Review][Defer] A long-running request (bulk approve, big MCP call) keeps the scopes it started with if the token is revoked or the user demoted meanwhile [plugin.ts; register.ts] — deferred: per-request snapshot is the documented model; re-checking between chunks is a later hardening

## Dev Notes

### Guardrails

- **Local mode is sacred:** no auth code per request; the 11.4 `/mcp` token and `MCP_HTTP_TOKEN` behave exactly as before; `tools/list` lists everything.
- **Secrets:** a plain token appears only in the creation response and the CLI's stdout. Logs, audit rows and errors carry only the hint. The token is compared via its SHA-256 (high entropy: no slow hash, as 11.4).
- **Bearer wins over cookie.** A bad bearer is a 401, never "try the cookie".
- **The permission table is the authority.** Don't add role checks in routes, except the owner-may-revoke-anyone rule in `DELETE /api/tokens/:id`.
- **Keep 27.3's guarantees:** the gate refuses by default; work a request only queues runs outside it; flush fallback is the configured identity; `actingHumanProvenance` for human changes.
- **Branch rules:** `dev` in `~/src/ancestry_manager-dev`; never push; temp repos only; never touch the owner's data repo; never stop the owner's server.

### Build and test commands

```bash
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use
cd packages/core && npx tsc -b --force
pnpm exec vitest run <paths>
pnpm exec vitest run --maxWorkers=4
pnpm typecheck > /tmp/tc.log 2>&1; echo exit=$?     # -s hides failures
```

### Edge cases

- A token whose user was demoted to viewer: only read and review, starting with the next request.
- A token used from a browser page on another site: it can't be attached by the page itself, so skipping CSRF is safe. Never accept a token from a cookie or query string.
- The same token value imported twice (a restart before the file was rewritten): the UNIQUE hash means "already imported"; clear the file anyway.
- The 11.4 token imported but `mcp-http.json` unwritable: log a warning, keep the imported row; `authorize` isn't used in auth mode anyway.
- `tools/list` for an invalid principal: refuse (the 27.3 gate already refuses calls).
- Expiry exactly now: expired.

### References

- `docs/design/identity-access-spec.md` §1, §3 (as built), §4, §6, §12
- `_bmad-output/planning-artifacts/architecture.md` ADR-P4 decision 6 and the review decisions
- `_bmad-output/planning-artifacts/epics.md` Story 27.4
- `_bmad-output/implementation-artifacts/deferred-work.md` (27.3 deferrals closed here)
- Code: `packages/core/src/auth/store.ts`, `packages/server/src/auth/{plugin,permissions,acting,routes,startup}.ts`, `transport/streamable-http.ts`, `settings/mcp-http-settings.ts`, `routes/settings-mcp.ts`, `mcp-tools/register.ts`, `index.ts`, `packages/core/src/git/commit.ts`, `staging/{decide-helpers,flush-batch-commits,bulk-approve,bulk-reject}.ts`, `scripts/auth/*`
- Previous stories: `27-2-users-and-login.md`, `27-3-role-enforcement.md` (review findings)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- `Scope` was defined in both `core/access/principal.ts` and `core/auth/store.ts`, which collide under `export *`: principal now imports it from the store.
- The `auth:*` CLI depends only on core, so the pure token helpers (format, scopes, expiry, `issueToken`, `tokenRecord`) moved to `core/src/auth/tokens.ts`; the server keeps `parseBearer`, `tokenPrincipal` and the 11.4 import.
- Test fixes (no code change): a `Host: localhost` header without the port failed the same-origin check (correctly); a DELETE with a JSON content type and no body is a Fastify 400.
- **Mutations:**
  - Removing the role cap in `effectiveScopes` first survived, because `allowed()` still capped by role (27.3 review defence). A unit test of the reported effective scopes now catches it.
  - An "accept any error as already imported" mutation survived, because no test makes the store throw something else. It was replaced by a meaningful one: forgetting to clear the old hash after import, which is caught.

### Completion Notes List

- Ultimate context engine analysis completed: comprehensive developer guide created (2026-12-25).
- **Built:**
  - core `AuthStore` token methods: create (limit in the same transaction), get, active lookup by hash (not revoked, not expired, user active), list or list all, count active, revoke, touch last used at most once a minute, parse scopes;
  - core `auth/tokens.ts` (format, `effectiveScopes`, name/scope/expiry parsing, `issueToken`, `tokenRecord`) and `git/identity.ts` (`CommitIdentity` with `viaToken`, `identityConfigArgs`, `viaTokenTrailerArgs`);
  - server `auth/tokens.ts` (`parseBearer`, `tokenPrincipal`, `importLegacySettingsToken`).
- **Request handling:**
  - The hook resolves bearer before the cookie: a bad or other-scheme Authorization is 401 (rate-limited `token.rejected`, hint only), and token requests skip the same-origin and CSRF checks.
  - `/mcp` in auth mode requires a personal token (JSON-RPC 401) and passes `req.auth` with the principal (token name, never the value).
  - `tools/list` is filtered.
  - The 27.2 loopback-only rule (`mcpLoopbackOnly`) is removed (a token is always required in auth mode).
- **Commits:** `Via-Token` trailer at every identity commit site (`git/commit.ts`, decide-helpers, flush, bulk approve and reject, `execute.ts` post-close). Batch grouping includes the token name. Core option types use `CommitIdentity`.
- **11.4 move-over:** `McpHttpSettings.storedTokenForImport()` and `forgetStoredToken()`. The import runs at startup with an active owner and through `rt.afterOwnerCreated` after setup. `assertNoSharedMcpTokenInAuthMode` stops startup when `MCP_HTTP_TOKEN` is set in auth mode. In auth mode the settings token routes answer 409 and GET reports `auth_mode`.
- **Routes and CLI:** `GET/POST /api/tokens`, `DELETE /api/tokens/:id` (`self`; owner `?all=1` and revoke anyone's). CLI `auth:create-token`, `auth:list-tokens`, `auth:revoke-token`.
- **Docs:** README, `docs/operating/auth-mode.md` (personal tokens; moving from the shared token), spec §6 as built.
- **Tests:** core token store, `tokens.test.ts` (11: API, bearer scopes and admin denials, cookie vs bearer, no CSRF, Via-Token, demotion/disable/expiry/revoke, `/mcp` with token required, filtered list, refused call, authored commit, 11.4 import and its idempotence, import after setup, settings 409, startup refusal, `parseBearer`, trailer injection, effective scopes), CLI tokens. Full suite 3,491 passed / 33 skipped (394 files). Typecheck exit 0. Lint: 0 errors in changed files (0 at HEAD).
- **Mutations 8/8 caught:** revoked token accepted, role cap removed, CSRF required for bearer, origin required for bearer, `tools/list` unfiltered, old hash not cleared after import, Via-Token dropped, `/mcp` without a token accepted.
- **Closes 27.3 deferrals:** the shared `/mcp` token acting as `local` in auth mode; `tools/list` unfiltered.

### File List

- *(review fixes)* `packages/core/src/{auth/store,auth/tokens,git/identity,staging/decide-helpers,access/principal}.ts`; `packages/server/src/auth/{tokens,plugin,routes,acting,tokens.test,attribution.test}.ts`, `transport/streamable-http.ts`, `mcp-tools/register.ts`, `settings/mcp-http-settings.ts`, `routes/settings-mcp.ts`, `recovery.ts`, `app.ts`, `index.ts`; `scripts/auth/{set-password,create-token,list-tokens,auth-cli.test}.ts`; `README.md`, `docs/operating/auth-mode.md`, `docs/design/identity-access-spec.md`, `_bmad-output/implementation-artifacts/deferred-work.md` (27.3 items marked resolved; one 27.4 deferral)

- `packages/core/src/auth/{store,tokens,index}.ts`, `access/principal.ts`, `git/{identity,commit,index}.ts`, `transaction/with-transaction.ts`, `staging/{approve,reject,archive,stage,bulk-approve,bulk-reject,decide-helpers,flush-batch-commits,batch-commit-buffer}.ts`, `auth/auth.test.ts`
- `packages/server/src/auth/{tokens,plugin,routes,permissions,acting,mode,startup}.ts`, `auth/{tokens.test,auth.integration.test}.ts`, `transport/streamable-http.ts`, `mcp-tools/register.ts`, `settings/mcp-http-settings.ts`, `routes/settings-mcp.ts`, `operations/execute.ts`, `app.ts`, `index.ts`
- `scripts/auth/{create-token,list-tokens,revoke-token}.ts`, `scripts/auth/auth-cli.test.ts`, `scripts/package.json`, `package.json`
- `README.md`, `docs/operating/auth-mode.md`, `docs/design/identity-access-spec.md`
- `_bmad-output/implementation-artifacts/27-4-per-user-mcp-tokens.md` (this file)

## Change Log

- 2026-12-25: Story created (bmad-create-story). Status ready-for-dev.
- 2026-12-25: Implemented (dev-story). Status review.
- 2026-12-25: Code review (3 layers): 3 decisions and 21 patches applied, 1 deferred, 5 dismissed.
  - **Owner's decisions:**
    - a password reset revokes all the user's tokens, and tokens pause while a temporary password is pending;
    - only `Bearer` counts as a token credential (a proxy's Basic login is ignored, the cookie applies);
    - creating a token needs the current password, and only owners may choose no expiry.
  - **Other fixes:**
    - scopes above the role are refused at creation (ADR-P4);
    - rejected tokens are audited at most once a minute per address, on `/api` and `/mcp` (no unbounded map);
    - the 11.4 import keeps the hash (local mode survives auth off), is idempotent, never stops startup, runs on owner re-enable, and warns loudly;
    - immediate transaction for `createToken`;
    - a bad bearer on a public route stays anonymous;
    - `/mcp` refuses rather than fall back to `local`;
    - `tools/list` refuses an invalid principal;
    - `?all=1` uses the `users` capability;
    - no Via-Token on pre-decision commits;
    - `Via-Token: <name> (<id>)`, and names refuse direction/C1 characters;
    - CLI checks (disabled users, role caps, no-expiry, unknown user);
    - `recovery.ts` uses the shared identity helper;
    - git 2.32 startup warning.
  - **Tests:** real import wiring, owner re-enable, "already imported", reset revokes, temporary-password pause, token-authored direct write, local mode without Via-Token, `/mcp` 401 after revoke and for a not-imported token, MCP `proposed_by.user`, the tool count derived from the table.
  - **Gates:** full suite 3,496 passed / 33 skipped. Typecheck exit 0. Lint 0 errors in changed files. Review mutations 10/10 caught, including the story's "import duplicates". Status done.
