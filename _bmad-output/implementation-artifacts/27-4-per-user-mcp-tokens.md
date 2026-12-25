# Story 27.4: Per-user MCP and API tokens

Status: ready-for-dev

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

- [ ] T1. Core `AuthStore` token methods + tests (AC 1–3).
- [ ] T2. Token issue/verify helpers (format, hash, effective scopes, principal building) in `server/src/auth/tokens.ts` + tests.
- [ ] T3. Hook: bearer resolution, CSRF and origin bypass for bearer, 401 for bad bearer (AC 4).
- [ ] T4. `/mcp` auth-mode token requirement and `raw.auth` principal; `tools/list` filter (AC 5, 6).
- [ ] T5. 11.4 import at startup and after setup; `MCP_HTTP_TOKEN` refusal; settings token routes 409 in auth mode (AC 7).
- [ ] T6. `/api/tokens` routes + permission table entries (AC 8).
- [ ] T7. `Via-Token` trailer through `GitIdentity.viaToken` at every commit site (AC 9).
- [ ] T8. CLI (AC 10).
- [ ] T9. Tests, docs, gates, mutations (AC 11, 12); story record; commit on `dev`. After review: fast-forward `main`, then in `~/src/ancestry_manager` run `pnpm install --frozen-lockfile` and `cd packages/core && npx tsc -b --force`, and check `curl localhost:3000/api/health`.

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

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed: comprehensive developer guide created (2026-12-25).

### File List

## Change Log

- 2026-12-25: Story created (bmad-create-story). Status ready-for-dev.
