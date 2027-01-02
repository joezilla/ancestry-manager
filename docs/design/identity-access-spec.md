# Identity and access: implementation spec

*Story 27.1, 2026-12-25. Implements ADR-P4 (identity and access) in `_bmad-output/planning-artifacts/architecture.md`. Stories 27.2–27.8 build against this document. If a story needs to deviate, it changes this spec in the same commit and says why. Values marked **(D n)** follow the owner's answer to that ADR-P4 decision; all eight recommendations were accepted on 2026-12-25. **Revised the same day by the owner's correction:** everyone with an account sees everything; living people are hidden only from share links (ADR-P4 section 7).*

Examples use synthetic IDs, names and tokens. No value here is real.

## 1. Modes and configuration (27.2)

| Setting | Env | `.ancestry-manager.toml` | Default | Notes |
|---|---|---|---|---|
| Auth mode | `ANCESTRY_AUTH=on\|off` | `[auth] enabled = true` | off | env wins |
| Trusted proxy hops | `ANCESTRY_TRUST_PROXY=<cidr>[,<cidr>…]` | `[auth] trust_proxy = "<cidr>,…"` (a comma-separated string: the app's TOML reader has no arrays) | none | refused when auth is off |
| Session idle / absolute | `ANCESTRY_SESSION_IDLE_DAYS`, `ANCESTRY_SESSION_MAX_DAYS` | `[auth] session_idle_days`, `session_max_days` | 7 / 30 **(D8)** | |
| Public origin | `ANCESTRY_PUBLIC_ORIGIN=https://…` | `[auth] public_origin` | derived from `Host` on loopback | required when `trust_proxy` is set; used for Origin checks and share-link URLs |

**Startup rules** (`server/src/auth/mode.ts`, pure and unit-tested like `transport/http-exposure.ts`):

| auth | HOST | Result |
|---|---|---|
| off | loopback | today's behaviour, unchanged. *Story 35.1:* every request must be addressed to this machine's names (`localhost`, `127.0.0.1`, `[::1]`, any loopback literal, `MCP_ALLOWED_HOSTS`), not come from another site or port (`Sec-Fetch-Site` other than `same-origin`/`none`, or an `Origin` that isn't the request's own name and port; `null` refused), and not come through a proxy (forwarding headers); responses carry `frame-ancestors 'self'`; `/mcp` keeps its own Host rule (`server/src/transport/local-origin-guard.ts`) |
| off | non-loopback | 11.4's rule: only `/mcp` with a token; REST and SPA answer 403 to non-loopback clients |
| off | any, with `ANCESTRY_TRUST_PROXY` | **refuse to start**: "a proxy needs auth: set ANCESTRY_AUTH=on" |
| on | any | every route goes through the permission table (§4); `MCP_HTTP_TOKEN` set → **refuse to start** with a message saying how to create a personal token (§6.5). *As built in 27.2: until 27.4, `/mcp` keeps its 11.4 token check in both modes and this refusal is not active; a network bind in auth mode no longer needs an MCP token, and Story 11.4's "only /mcp from other machines" hook is replaced by the login gate.* |

## 2. `auth.db` (27.2)

Path: `<data repo>/.ancestry-manager-state/auth.db`, created with mode 0600, WAL mode, `foreign_keys = ON`. It is opened by `core/src/auth/store.ts` (`AuthStore`, in core so the `auth:*` CLI can use it; as built in 27.2) with its own `better-sqlite3` connection, never through `IndexDatabase`. Migrations are numbered SQL strings (`MIGRATIONS` in `core/src/auth/store.ts`, as built in 27.2), each applied in an IMMEDIATE transaction that re-reads the version (so two processes can open a new file at once); the version is kept in `schema_meta`, and a version newer than the code knows is refused. Migration 2 (27.2 review) adds `login_failures (user_id, addr, failures, last_failed_at, locked_until)`: failed logins are counted per user **and client address** (owner's decision, 2026-12-25). The `-wal`/`-shm` files are chmod 0600 on open too.

```sql
CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE users (
  id            TEXT PRIMARY KEY,            -- U-<ULID>
  username      TEXT NOT NULL UNIQUE,        -- ^[a-z0-9][a-z0-9._-]{1,31}$, stored lowercase
  display_name  TEXT NOT NULL,
  email         TEXT,                        -- optional, unverified, never used for delivery in v1.5
  commit_email  TEXT NOT NULL,               -- git author email
  role          TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
  status        TEXT NOT NULL CHECK (status IN ('active','disabled')) DEFAULT 'active',
  password_hash TEXT NOT NULL,               -- argon2id PHC string
  must_change_password INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,                        -- ISO time or NULL
  last_login_at TEXT,                        -- added in 27.2 (auth:list-users)
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE sessions (
  id_sha256     TEXT PRIMARY KEY,            -- SHA-256 hex of the cookie value
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token    TEXT NOT NULL,               -- 32 random bytes, base64url
  created_at    TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  expires_at    TEXT NOT NULL,               -- min(created + max, last_seen + idle)
  ip            TEXT,
  user_agent    TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE tokens (
  id            TEXT PRIMARY KEY,            -- TK-<ULID>
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  token_sha256  TEXT NOT NULL UNIQUE,
  hint          TEXT NOT NULL,               -- last 4 characters
  scopes        TEXT NOT NULL,               -- JSON array, subset of ["read","write","approve"]
  created_at    TEXT NOT NULL,
  last_used_at  TEXT,
  expires_at    TEXT,                        -- NULL = no expiry
  revoked_at    TEXT,
  source        TEXT NOT NULL DEFAULT 'user' -- 'user' | 'imported_11_4' | 'oauth' (27.8)
);

CREATE TABLE share_links (
  id            TEXT PRIMARY KEY,            -- SL-<ULID>
  token_sha256  TEXT NOT NULL UNIQUE,
  created_by    TEXT NOT NULL REFERENCES users(id),
  label         TEXT NOT NULL,
  scope_kind    TEXT NOT NULL CHECK (scope_kind IN ('person','branch','saved_view')),
  scope_target  TEXT NOT NULL,               -- P-… or TV-…
  ancestors     INTEGER NOT NULL DEFAULT 0,  -- branch only, 0–10
  descendants   INTEGER NOT NULL DEFAULT 0,  -- branch only, 0–10
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  revoked_at    TEXT,
  last_used_at  TEXT,
  use_count     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE audit_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        TEXT NOT NULL,
  actor     TEXT,                            -- user id, 'token:TK-…', 'share:SL-…', 'local', or NULL (anonymous)
  action    TEXT NOT NULL,                   -- see §11
  target    TEXT,                            -- user id, token id, share id, route…
  ip        TEXT,
  user_agent TEXT,
  detail    TEXT                             -- small JSON, never secrets
);
CREATE INDEX audit_at ON audit_log(at);
```

**Invariant:** at least one `users` row with `role = 'owner' AND status = 'active'`. It is enforced in `store.ts` inside the same transaction as any update, disable or delete: a change that would take the active-owner count from one or more to zero raises `AuthStoreError` with code `last_owner` → 409.

## 3. The principal (27.3)

```ts
// packages/core/src/access/principal.ts (core, so the read layer can take it)
export type Role = 'owner' | 'editor' | 'viewer';
export type Scope = 'read' | 'write' | 'approve';

export type Principal =
  | { kind: 'local' }                                                    // auth off, or stdio MCP (D4)
  | { kind: 'user'; userId: string; username: string; role: Role; commitEmail: string; displayName: string }
  | { kind: 'token'; tokenId: string; userId: string; username: string; role: Role; scopes: Scope[]; commitEmail: string; displayName: string }
  | { kind: 'share'; shareId: string; scope: ShareScope };

```

*Only share links are redacted: every account holder and token sees everything (ADR-P4 section 7). The `readLevel(p)` helper sketched here was never called and was removed in Story 35.10.*

- A Fastify `onRequest` hook (in `server/src/auth/plugin.ts`) resolves the principal once and sets `request.principal`: a bearer token first (an invalid one is a 401, never a fall back to the cookie); only a request without a bearer header is resolved from its session cookie. The share-token step (only on `/s/*` and share-scoped API calls with `X-Share-Token`) arrives with share links (27.5/27.6, not built yet).
- With auth off, every request is `{ kind: 'local' }`, with no lookup.
- The principal is passed to operations through `OperationExecutionCtx.principal` and to every core read function as the first argument.
- For a token, `scopes` holds the **effective** scopes: granted ∩ the role cap (§6.3), computed by the hook on every request.
- *As built in 27.3:* the token variant also carries `tokenName` (for the `Via-Token` trailer, 27.4). `request.principal` is a decorator: always `local` with auth off; in auth mode the session user, or null. Operations receive it as `OperationExecutionCtx.principal`. Writes find their author through `auth/acting.ts` (AsyncLocalStorage set by wrapping each route handler at registration in auth mode, and around each MCP call); work a request only queues (the extraction queue) runs outside it and is authored by the configured identity. `allowed()` caps a token's scopes by the user's current role as well. An MCP auth info with a malformed principal is refused, never treated as `local`; an unknown tool name gets the dispatcher's "unknown MCP tool" error.

## 4. Permission table (27.3)

**Capabilities and who holds them:**

| Capability | local | owner | editor | viewer | token | share |
|---|---|---|---|---|---|---|
| `public` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `read` (everything, unfiltered) | ✓ | ✓ | ✓ | ✓ | `read` | – |
| `review` (staging lists, batches, review stream, quality, todos; read-only) | ✓ | ✓ | ✓ | ✓ | `read` | – |
| `share_read` (the share endpoints, scoped and redacted, §7) | – | – | – | – | – | ✓ |
| `write` (propose; direct todo, saved-view and smart-group edits; uploads; batches) | ✓ | ✓ | ✓ | – | `write` | – |
| `approve` (approve, reject, bulk, edit a staged payload) | ✓ | ✓ | ✓ | – | `approve` | – |
| `export` (GEDCOM) | ✓ | ✓ | ✓ | – | – | – |
| `maintenance` (blob audit and GC, perf stats) | ✓ | ✓ | – | – | – | – |
| `settings` (MCP settings, auth settings) | ✓ | ✓ | – | – | – | – |
| `users` (manage users) | ✓ | ✓ | – | – | – | – |
| `self` (own session, own password, own tokens) | – | ✓ | ✓ | ✓ | – | – |
| `shares` (create, list, revoke share links) | ✓ | ✓ | – | – | – | – |
| `token` (`/mcp`: the bearer token is required; then each tool is checked) | ✓ | – | – | – | ✓ | – |

**Format** (`server/src/auth/permissions.ts`):

```ts
export const HTTP_PERMISSIONS: Record<string, Capability> = {
  'GET /api/get_entity': 'read',
  'POST /api/approve_staged_write': 'approve',
  // … one entry per method + Fastify URL pattern; HEAD follows GET
};
export const MCP_PERMISSIONS: Record<string, Capability> = { get_entity: 'read', approve_staged_write: 'approve', /* … */ };
```

**Rules:**
1. **An `onRoute` hook throws at startup for any route without an entry** (HEAD follows GET; the SPA fallback `*` is `public`).
2. **The MCP `CallTool` handler** looks up `MCP_PERMISSIONS[name]` before dispatch. A missing entry is denied with an MCP error and logged.
3. **`permissions.test.ts`** builds the app and the MCP server, reads `app.printRoutes({ commonPrefix: false })` and `tools/list` (the same method used to produce the table below), and asserts that the key sets are **equal** to the code's. Any addition or removal must touch this file.
4. **A denial answers 403** with the ProblemDetails shape (§10). A missing or expired principal on a non-public route answers 401.

**Initial table.** Generated on 2026-12-25 from `app.printRoutes()` and MCP `tools/list` on `dev` at ac6452b, then classified, so this list is complete for the code as it stands. 27.3 regenerates it the same way and adds the new auth routes (§12).

### 4.1 HTTP routes

*As built in 27.3: regenerated from `server/src/auth/permissions.ts` (113 method + pattern pairs, auth mode with MCP settings; HEAD follows GET). That file is the source of truth; `permissions.test.ts` fails if it and the code disagree. Changes from the first table: the 27.2 auth routes; `GET /api/blob_queue` is `read` (upload status, which every account may see); the SPA wildcard is `/*`.*

| Method | Path | Capability |
|---|---|---|
| GET | `/*` | public |
| GET | `/api/albums` | read |
| GET | `/api/albums/:id` | read |
| POST | `/api/approve_staged_write` | approve |
| POST | `/api/attach_portrait_to_person` | write |
| POST | `/api/attach_to_entity` | write |
| GET | `/api/attachment` | read |
| GET | `/api/attachment_thumbnail/:id` | read |
| GET | `/api/attachments/:id/translations/:language` | read |
| GET | `/api/audit` | users |
| POST | `/api/auth/login` | public |
| POST | `/api/auth/logout` | self |
| POST | `/api/auth/logout_all` | self |
| POST | `/api/auth/password` | self |
| GET | `/api/auth/session` | public |
| GET | `/api/auth/setup` | public |
| POST | `/api/auth/setup` | public |
| GET | `/api/blob_queue` | read |
| GET | `/api/blobs/audit` | maintenance |
| POST | `/api/blobs/delete_unreferenced` | maintenance |
| GET | `/api/blobs/unreferenced` | maintenance |
| POST | `/api/bulk_approve_staged_writes` | approve |
| POST | `/api/bulk_reject_staged_writes` | approve |
| GET | `/api/categories` | read |
| POST | `/api/create_album` | write |
| POST | `/api/create_artifact` | write |
| POST | `/api/create_attachment` | write |
| POST | `/api/create_conclusion` | write |
| POST | `/api/create_evidence` | write |
| POST | `/api/create_note` | write |
| POST | `/api/create_person` | write |
| POST | `/api/create_photo` | write |
| POST | `/api/create_source` | write |
| POST | `/api/delete_conclusion` | write |
| POST | `/api/end_batch` | write |
| GET | `/api/events` | read |
| POST | `/api/export_gedcom_7` | export |
| GET | `/api/get_backlinks` | read |
| POST | `/api/get_backlinks` | read |
| GET | `/api/get_entity` | read |
| POST | `/api/get_entity` | read |
| GET | `/api/get_staged_write` | review |
| POST | `/api/get_staged_write` | review |
| GET | `/api/health` | public |
| GET | `/api/list_batches` | review |
| POST | `/api/list_batches` | review |
| GET | `/api/list_staged_writes` | review |
| POST | `/api/list_staged_writes` | review |
| POST | `/api/mark_disambiguation_relation` | write |
| POST | `/api/perf_reset` | maintenance |
| GET | `/api/perf_stats` | maintenance |
| GET | `/api/person_gallery` | read |
| GET | `/api/photos` | read |
| GET | `/api/photos/:id` | read |
| GET | `/api/quality` | review |
| GET | `/api/quality/issues` | review |
| GET | `/api/quality/people` | review |
| GET | `/api/quality/person/:id` | review |
| POST | `/api/quality/scores` | review |
| POST | `/api/quality/todos` | write |
| GET | `/api/query` | read |
| POST | `/api/query` | read |
| POST | `/api/reject_staged_write` | approve |
| GET | `/api/saved_views` | read |
| POST | `/api/saved_views` | write |
| DELETE | `/api/saved_views/:id` | write |
| PATCH | `/api/saved_views/:id` | write |
| GET | `/api/search` | read |
| POST | `/api/search` | read |
| GET | `/api/serve_attachment/:id` | read |
| GET | `/api/settings/mcp` | settings |
| PUT | `/api/settings/mcp` | settings |
| DELETE | `/api/settings/mcp/token` | settings |
| POST | `/api/settings/mcp/token` | settings |
| GET | `/api/smart_groups` | read |
| POST | `/api/smart_groups` | write |
| DELETE | `/api/smart_groups/:id` | write |
| GET | `/api/smart_groups/:id` | read |
| PATCH | `/api/smart_groups/:id` | write |
| GET | `/api/staged-writes/stream` | review |
| POST | `/api/start_batch` | write |
| GET | `/api/stats` | read |
| GET | `/api/todos` | review |
| POST | `/api/todos` | write |
| GET | `/api/todos/:id` | review |
| PATCH | `/api/todos/:id` | write |
| POST | `/api/tree_neighborhood` | read |
| POST | `/api/update_album` | write |
| POST | `/api/update_album_items` | write |
| POST | `/api/update_artifact_metadata` | write |
| POST | `/api/update_attachment_transcription` | write |
| POST | `/api/update_attachment_translation` | write |
| POST | `/api/update_conclusion` | write |
| POST | `/api/update_evidence_attachments` | write |
| POST | `/api/update_person_attachments` | write |
| POST | `/api/update_person_metadata` | write |
| POST | `/api/update_person_relations` | write |
| POST | `/api/update_photo` | write |
| POST | `/api/update_place_metadata` | write |
| POST | `/api/update_source_attachments` | write |
| POST | `/api/update_source_metadata` | write |
| POST | `/api/update_source_regions` | write |
| POST | `/api/update_staged_payload` | approve |
| POST | `/api/upload_attachment` | write |
| GET | `/api/users` | users |
| POST | `/api/users` | users |
| DELETE | `/api/users/:id` | users |
| PATCH | `/api/users/:id` | users |
| POST | `/api/users/:id/reset_password` | users |
| POST | `/api/users/:id/unlock` | users |
| DELETE | `/mcp` | token |
| GET | `/mcp` | token |
| POST | `/mcp` | token |

### 4.2 MCP tools

*52 tools. Until 27.4 every MCP caller is `local` (stdio, or `/mcp` with the Story 11.4 shared token), so the table refuses nothing yet; personal tokens are checked against it from 27.4.*

| MCP tool | Capability |
|---|---|
| `add_todo` | write |
| `approve_staged_write` | approve |
| `attach_portrait_to_person` | write |
| `attach_to_entity` | write |
| `audit_blobs` | maintenance |
| `bulk_approve_staged_writes` | approve |
| `bulk_reject_staged_writes` | approve |
| `create_album` | write |
| `create_artifact` | write |
| `create_attachment` | write |
| `create_conclusion` | write |
| `create_evidence` | write |
| `create_note` | write |
| `create_person` | write |
| `create_photo` | write |
| `create_source` | write |
| `delete_conclusion` | write |
| `end_batch` | write |
| `export_gedcom_7` | export |
| `find_photos` | read |
| `find_unreferenced_attachments` | maintenance |
| `get_album` | read |
| `get_attachment_translation` | read |
| `get_entity` | read |
| `get_photo` | read |
| `get_tree_quality` | review |
| `list_albums` | read |
| `list_batches` | review |
| `list_staged_writes` | review |
| `list_todos` | review |
| `mark_disambiguation_relation` | write |
| `query` | read |
| `reject_staged_write` | approve |
| `search` | read |
| `start_batch` | write |
| `update_album` | write |
| `update_album_items` | write |
| `update_artifact_metadata` | write |
| `update_attachment_transcription` | write |
| `update_attachment_translation` | write |
| `update_conclusion` | write |
| `update_evidence_attachments` | write |
| `update_person_attachments` | write |
| `update_person_metadata` | write |
| `update_person_relations` | write |
| `update_photo` | write |
| `update_place_metadata` | write |
| `update_source_attachments` | write |
| `update_source_metadata` | write |
| `update_source_regions` | write |
| `update_todo` | write |
| `upload_attachment` | write |

## 5. Sessions, CSRF and login throttling (27.2)

**Cookie** `amt_session=<43 base64url chars>` (32 random bytes):

| Attribute | Value |
|---|---|
| `HttpOnly` | always |
| `Secure` | when the effective protocol is https (via trusted proxy) or the public origin is https. *As built in 27.2:* not on plain http, because browsers drop Secure cookies there; a non-loopback bind without https gets a startup warning instead |
| `SameSite` | `Lax` |
| `Path` | `/` |
| `Domain` | not set (host-only) |
| `Max-Age` | until `expires_at` |

**Lifecycle:**
- **Login** (`POST /api/auth/login {username, password}`): verify, delete any session id presented, create a new row, set the cookie, and return `{ user, csrf_token, must_change_password }`.
- **Each request:** look up `sha256(cookie)`; reject if missing or `expires_at < now`. If `now − last_seen_at > 1 h`, update `last_seen_at` and `expires_at = min(created_at + max, now + idle)` and re-send the cookie.
- **Role change, password change or reset, disable:** delete every session of that user. A password change keeps the current session (it is reissued with a new id).
- **Logout:** `POST /api/auth/logout` deletes the row and clears the cookie. `POST /api/auth/logout_all` deletes all of the user's rows.
- **`must_change_password`:** every route except `GET /api/auth/session`, `POST /api/auth/password` and `POST /api/auth/logout` answers 403 `password-change-required`.

**CSRF.** It applies to cookie-authenticated non-GET/HEAD requests (bearer and share requests are exempt, since a browser can't attach those by itself). Both checks must pass:
1. The `X-CSRF-Token` header equals `sessions.csrf_token` (constant-time compare).
2. `Origin` equals the public origin. If `Origin` is absent, `Sec-Fetch-Site` must be `same-origin`. If both are absent, reject.

Multipart uploads send the header like any other request. The SPA reads the token from `GET /api/auth/session` and keeps it in memory.

**Password hashing:**
- `@node-rs/argon2` `hash(pw, { algorithm: Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 })`.
- `verify()` is used for checks. When a stored hash has weaker parameters than the current ones, it is re-hashed on successful login.
- Policy: 12–256 characters after NFC normalisation, not equal to the username, and not a common password. *As built in 27.2:* `core/src/auth/common-passwords.ts` holds the 10,000 most common passwords of 12+ characters from SecLists' 1M list (the top-10k list has only 10 entries that long).

**Throttling** (in-memory counters plus `users.failed_logins` and `locked_until`):

| Limit | Value | On exceed |
|---|---|---|
| failures per username | 5 per 15 min | lock 15 min (`locked_until`), audit `login.locked` |
| attempts per IP | 20 per 15 min | 429 with `Retry-After` |
| setup code attempts | 10 per hour per IP | 429 |

- A locked user gets the same "username or password is wrong" message (no account enumeration). Unknown usernames still run one argon2 verify against a dummy hash, so timing doesn't reveal which names exist.
- An owner unlocks a user via `POST /api/users/:id/unlock`.

*As built in 27.2 (after review):* failures and locks are per **user + client address** (IPv6 counted per /64), in `login_failures`; failures older than 15 minutes don't count; a stranger can therefore only lock that account for their own address. Login checks for one username run one at a time, so parallel guesses can't get past the lock. Wrong `current_password` guesses on `POST /api/auth/password` count the same way (per-address limit, lock after 5, then 429). The setup phase lasts while there is **no active owner** (not "no users"), and `auth:add-user` refuses a non-owner while no owner exists.

## 6. Personal tokens (27.4)

**6.1 Format:** `amt_` + 43 base64url characters (32 random bytes). Shown once on creation. The hint is the last 4 characters. Example: `amt_EXAMPLEexampleEXAMPLEexampleEXAMPLEexa`.

**6.2 Lookup:** `Authorization: Bearer amt_…` → `sha256` → a `tokens` row with `revoked_at IS NULL`, `expires_at` NULL or in the future, and the user `active`. `last_used_at` is updated at most once a minute.

**6.3 Role cap:**

```text
cap(role) = owner|editor → {read, write, approve};  viewer → {read}
effective = granted ∩ cap(user.role)          -- computed per request
```

Any token with `read` can call `read` and `review` capabilities, whatever its user's role (§4).

**6.4 Limits:** 20 active tokens per user. A name is 1–64 characters. Expiry can be none, 30, 90 or 365 days (the UI default is 90). Tokens never hold `users`, `self`, `shares`, `settings` or `maintenance` capabilities.

**6.5 Migration from 11.4:**
- **Auth off:** `MCP_HTTP_TOKEN` and `mcp-http.json` behave exactly as today (no code path change).
- **Auth turned on, first start with users:** if `mcp-http.json` has a `token_sha256`, insert it into `tokens` as an owner token named "Imported shared token", with all three scopes and `source = 'imported_11_4'`, then clear the hash in `mcp-http.json` (the file keeps `enabled`). The owner's existing MCP clients keep working.
- **Auth on with `MCP_HTTP_TOKEN` set:** refuse to start (§1).

**6.5a As built in 27.4:**
- **Store and helpers:** `AuthStore` token methods (core); the format, scope and expiry parsing and `issueToken` live in `core/src/auth/tokens.ts`, shared with the `auth:create-token` / `auth:list-tokens` / `auth:revoke-token` CLI.
- **`/api`:** the hook resolves `Authorization: Bearer …` before the cookie (a bearer that doesn't resolve is 401). Token requests skip the same-origin and CSRF checks.
- **`/mcp`:** checks the token itself in auth mode (JSON-RPC 401 otherwise) and passes the principal as `req.auth` (`authInfo.extra.principal`, with the token NAME, never its value, in `authInfo.token`). `tools/list` shows only the tools the principal may call.
- **The old shared token:** the 11.4 value (43 characters, no `amt_` prefix) is imported by hash and still works, so any well-formed bearer value is looked up by hash. In auth mode `POST/DELETE /api/settings/mcp/token` answer 409, and `MCP_HTTP_TOKEN` stops startup.
- **Loopback rule removed:** the 27.2 "loopback-only `/mcp` without a token" rule is gone, because a token is always required in auth mode.
- **After the 27.4 review (owner's decisions of 2026-12-25):**
  - only the `Bearer` scheme is a token credential (other `Authorization` schemes are ignored; the cookie applies);
  - creating a token requires `current_password` (checked like a password change), and only owners may choose no expiry;
  - scopes above the creator's role are refused at creation (ADR-P4: viewer `read` only);
  - a password reset revokes all the user's tokens, and tokens are refused while `must_change_password` is set;
  - the 11.4 import keeps the hash in `mcp-http.json` (auth mode ignores it; local mode keeps working if auth is turned off), is idempotent ("already"), never stops startup, also runs when an owner becomes active, and logs a warning;
  - a request that sent a bearer is never upgraded by a cookie, even on public routes;
  - rejected tokens are audited at most once a minute per client address, on `/api` and `/mcp`;
  - `Via-Token` is `<name> (<token id>)`, and names refuse control and text-direction characters;
  - pre-decision commits of unrecorded proposals carry no `Via-Token`.

**6.6 Provenance and git author:**
- Staged writes gain an optional `created_by.user` (username), and decision records gain `decided_by.user`.
- The AI fields (`kind: 'agent'`, model, version, prompt template) are unchanged.
- **The git author** is `display_name <commit_email>` of the acting user. A token write adds a `Via-Token: <token name>` trailer, and AI writes keep their existing trailers.
- In local mode, the author is the configured identity, as today.
- *As built in 27.3 (with the review and the owner's decision of 2026-12-25):*
  - **Proposals** record `proposed_by.user`.
  - **Approvals, rejections and bulk decisions** add a `decided_by: <username>` commit trailer, which a rebuild from history turns into `updated_by.user` (there is no `decided_by.user` field; the decided file is deleted by the decision commit).
  - **Direct human changes** (entities, todos, saved views, smart groups, payload edits) carry `{ kind: 'human', user }` in their provenance in auth mode, and approved changes record the approver the same way. Since Story 35.2 this holds for a person's session only: the same changes made with a personal token are recorded as the token (§6.7).
  - **Batched commits:** each staged entry remembers who staged it; a flush makes one commit per author (first-seen order) and falls back to the configured identity, never to whoever triggered the flush. A decision first flushes the decided proposals' waiting batches, so each proposal is committed by its proposer.
  - **Git idents:** display names and emails are cleaned the way git requires, with the username and `<username>@users.noreply.invalid` as fallbacks.
  - **`Via-Token` (27.4):** commits made with a personal token add `--trailer "Via-Token: <token name>"` (control characters removed, at most 64 characters), at every commit site that applies an identity (`core/src/git/identity.ts`). Batch entries keep the token name, so a flush groups by author *and* token.

**6.7 Direct writes by tokens (Story 35.2, owner's decision 2027-01-01):**
- **The switch is `approve`.** No new setting. `mayWriteMainDirectly(principal)` (`server/src/auth/direct-write-policy.ts`) answers yes for a session and for local mode, and for a token only when it holds `approve` (granted scope ∩ the user's current role, §6.3).
- **Token with `write` + `approve`:** `direct_execute: true` applies at once on main, as before.
- **Token with `write` only:** `direct_execute: true` is ignored and the call is **staged**, exactly as the same call without it and as the token's MCP write: `{ request_id, status: 'staged', detail: "staged for review: this token can't approve, so it can't change main directly" }` (or `unchanged` / `exists` / `already_proposed`). Scripts that expected `applied` / `created` / `attached` now get `staged` until a reviewer approves.
- **Attribution:** every token write records `{ kind: 'agent', model, version, prompt_template_id, user }` from the call's AI envelope (`x-ai-*` headers, required fail-closed on write routes; MCP `_provenance`), with the token's user as git author and `Via-Token: <name> (<id>)`. It is never `{ kind: 'human' }`: every HTTP request and MCP tool call a token makes runs inside `runAsTokenWrite` (`auth/direct-write-policy.ts`, wired once in `app.ts` and `mcp-tools/register.ts`), so the `updated_by` an operation stamps during `apply`, a token's approvals and payload edits, to-dos, saved views, smart groups and deletes, and writes applied on a branch are all the token's. A call with no envelope (to-dos, deletes, approvals) or with the web app's `human-ui` shim records the token's own provenance: `{ kind: 'agent', model: 'personal-token', version: '1', prompt_template_id: 'personal-token-v1', user }`.
- **Routes:** every `allowDirect` route follows the switch above. Since Story 35.10 there is one direct-write path, `registerWriteRoute` (`server/src/routes/write-route-helper.ts`); `POST /api/create_person` and `POST /api/attach_portrait_to_person` use it too, with a per-route `direct` shape (answer `{ person_id, status: 'created' }` / `{ status: 'attached' }`, create_person's provenance on `created_by`).
- **Routes with no staged form (code review 35.2, the owner's rule applied as MCP already does):**
  - **Record deletes** (`DELETE /api/{albums,collections,photos}/:id`, and any later `DELETE` route with the `write` capability): deleting is web-only by design (no delete tools over MCP), so a token needs `approve`; a write-only token gets `403` "This token can't approve, so it can't delete records. Delete in the app, or use a token that can approve." (since Story 35.3 the branch-write policy, `server/src/auth/branch-write-policy.ts`: a `DELETE` route is listed there with action `delete`, or as a list delete like saved views and smart groups).
  - **To-dos, saved views, smart groups (including their deletes) and `upload_attachment`:** agents write these directly over MCP, so tokens keep doing so over HTTP, recorded as the token.
- **Workspace users' tokens (Story 35.3):** a token of a person with a workspace (29.9) never changes main directly, whatever its scopes: its `direct_execute` calls are staged (`detail` says the changes to main are reviewed), its calls with a staged form are staged as over MCP, and approvals, deletes, to-dos, saved views and smart groups on main (and, over HTTP, uploads and batches, as 29.9 had them; code review 35.3) answer `403 workspace_only`.
- **Ref metadata (Story 35.3):** a snapshot, an opened branch and a merge, update or undo made with a token without AI headers (or with the `human-ui` shim, HTTP or MCP) record the token's `personal-token` agent provenance, never `kind: human`; a token's staged proposals and branch writes with the shim do too.
- **UI:** `/settings/tokens` says "Tokens that can approve may also change main directly." and marks each active token whose effective scopes include `write` but not `approve` with one "Writes go to review" chip.

## 7. Living rule and share-link redaction (27.5)

**Who is redacted:** only the `share` principal. Every account holder (owner, editor, viewer), every token and the `local` principal sees everything, unfiltered: living people, every visibility class, the review queue and todos. Visibility classes (FR68) stay unenforced, and there is no visibility migration (ADR-P4 correction, 2026-12-25).

### 7.1 The living rule

```text
latestYear(date) = the largest 4-digit year in the preferred birth conclusion's value
                   ('c. 1930' → 1930, '1925–1932' → 1932, 'bef. 1930' → 1930, 'aft. 1920' → 1920,
                    '1930s' → 1930, structured {precision, value|from|to} → the latest year)
presumedLiving(p, thisYear):
  if p has a conclusion with fact ∈ {died, death}         → false
  if p.living === true                                     → true
  if p.living === false                                    → false
  y = latestYear(preferred birth conclusion of p)
  if y is null                                             → true          (D1; false if D1 = "tree rule")
  return y > thisYear − 100
```

**Worked examples** (with `thisYear` = 2026, so the cut-off is born after 1926):

| # | Person | Living? | Why |
|---|---|---|---|
| 1 | born 1950, no death | yes | after cut-off |
| 2 | born 1950, died 2001 | no | death fact |
| 3 | born 1900, no death | no | before cut-off |
| 4 | born 1926, no death | no | 1926 is not after 1926 |
| 5 | born 1927, no death | yes | after cut-off |
| 6 | no birth, no death | yes **(D1)** | presumed living; release with `living: false` |
| 7 | no birth, no death, `living: false` | no | explicit mark |
| 8 | born 1990, no death, `living: false` | no | explicit mark wins over the year |
| 9 | born 1880, no death, `living: true` | yes | explicit mark wins over the year |
| 10 | `living: true`, with a death fact | no | a death fact always wins (the quality screen flags the contradiction) |
| 11 | born "c. 1925", no death | no | latest year 1925 |
| 12 | born "BET 1920 AND 1930", no death | yes | latest year 1930 |
| 13 | born "1930s", no death | yes | 1930 |
| 14 | death fact with no date ("died, date unknown") | no | any death fact counts |
| 15 | born 1950, no death, with a burial fact | yes | burial isn't in the death set; the quality screen lists burial without death so the owner can add the death fact |
| 16 | no birth, parent of a person born 1960 | yes (via D1) | relatives never change status; same answer as #6 |

### 7.2 Storage and refresh

- The index gets a table `people_living (id TEXT PRIMARY KEY, living INTEGER NOT NULL, computed_year INTEGER NOT NULL)`.
- It is written by `upsertEntity` for persons and by `rebuildIndex`.
- At startup, and daily at 03:00 local time, rows with `computed_year < thisYear` are recomputed. This is cheap: a single pass over the person files' parsed birth years held in the index.

### 7.3 Visibility classes

Not enforced in v1.5, for anyone. The share surface ignores them too; only the living rule applies there.

### 7.4 What a share link hides

Let **L** be the set of persons presumed living (§7.1).

| Entity | Rule (share principal only) |
|---|---|
| person ∈ L | placeholder (§7.5) |
| person ∉ L, in scope | full, except relations to people in L show the placeholder name; conclusions citing hidden sources drop those citations |
| attachment, photo | hidden (404) if linked from any person in L (person `attachments[]`, portrait, photo-people links, evidence) |
| source | hidden if every person citing it is in L; otherwise shown, with **its citations of people in L and its extracted, transcribed and translated text removed** |
| note, artifact | hidden if it links any person in L |
| anything outside the scope (§8) | 404 |
| signed URL, thumbnail | issued only after the attachment passes this table |

### 7.5 Placeholder shapes

```jsonc
// GET /api/share/:token/entity/P-…  (person in L)  → 200
{ "id": "P-01J0000000000000000000000A", "type": "person", "living_redacted": true,
  "frontmatter": { "id": "P-01J0000000000000000000000A", "type": "person", "display_name": "Living",
                   "relations": [ { "kind": "parent", "other_id": "P-01J0000000000000000000000B" } ] },
  "body": "" }

// tree node (GET /api/share/:token/tree)
{ "id": "P-…A", "given": "Living", "surname": "", "birth": null, "death": null, "living_redacted": true,
  "sources": 0, "hints": 0, "portrait": null }

// The share surface has no search, MCP or GEDCOM export.
```

Relations in a placeholder carry only `kind`, `other_id` and `pedigree`; `reasoning` and `evidence_refs` are dropped.

### 7.6 Enforcement

- `packages/core/src/access/share.ts` exports `redactForShare(principal, kind, payload, living)`. It is the only redaction code, and only the share endpoints (§8, §12) call it.
- The permission table gives the share principal only `public` and `share_read`. Every other route and MCP tool refuses it (403).
- The existing reads in routes and MCP tools are **not** changed: they serve account holders, who see everything.

## 8. Share links (27.6)

- **URL:** `<public origin>/s/<token>`, where the token is 22 base64url characters (16 random bytes), stored as SHA-256.
- **Resolution:**
  - `GET /s/:token` serves the SPA shell, which calls `GET /api/share/:token` → `{ scope, label, expires_at }` or 410 (expired or revoked) / 404 (unknown).
  - Data calls go to the share endpoints only (§12): `/api/share/:token/tree`, `/api/share/:token/entity/:id`, `/api/share/:token/attachment/:id` (bytes or a signed URL) and `/api/share/:token/thumbnail/:id`. They run as the `share` principal, and every response passes through `redactForShare()` (§7). Every other route and MCP tool refuses a share principal.
- **Scope check (per request):**
  - `person`: the target person plus their direct relations as placeholders or full (by §7.4).
  - `branch`: the target plus `ancestors` generations up and `descendants` generations down, through birth and adoptive pedigree edges.
  - `saved_view`: the saved view's members.
  - Entities outside the scope answer 404. Sources and attachments are reachable only through a person in scope.
- **Limits:**
  - Expiry is required: 1–365 days, default 30.
  - 60 requests per minute per link.
  - `use_count` and `last_used_at` are tracked.
  - Owners only (§4). The scope can't be changed: revoke and create a new link.
- **Headers** on `/s/*` and on share-token API responses: `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`.
- **Expired page text:** "This link has expired. Ask the person who shared it for a new one."

## 9. Proxy (27.2, with 28.2/28.3)

- `trustProxy` is set to the `ANCESTRY_TRUST_PROXY` list (Fastify accepts an array of CIDRs). It is never `true`.
- With it set, `request.ip` and `request.protocol` come from `X-Forwarded-For` / `X-Forwarded-Proto` through the trusted hops only.
- Vercel rewrites `/api/*`, `/mcp` and `/s/*` to the API origin (ADR-P5), and the browser sees one origin. **No CORS headers are ever sent.**

## 10. Errors

All errors use the existing ProblemDetails shape (`server/src/problem-details.ts`):

| Status | `type` suffix | When |
|---|---|---|
| 401 | `unauthenticated` | non-public route, no valid session, token or share token. Body: `{ login: "/login" }` |
| 403 | `forbidden` | principal lacks the capability; also a CSRF failure (`csrf`) and `password-change-required` |
| 404 | `not-found` | entity doesn't exist **or is hidden** from this principal (same body for both) |
| 409 | `last-owner` | the change would leave no active owner |
| 410 | `share-expired` | share link expired or revoked |
| 429 | `rate-limited` | throttling; `Retry-After` set |
| 503 | `setup-required` | auth on and no users yet |

A living person answers 200 with the placeholder (§7.5); this is not an error.

## 11. Audit events

`login.ok`, `login.failed`, `login.locked`, `logout`, `logout.all`, `setup.done`, `user.created`, `user.updated`, `user.role_changed`, `user.disabled`, `user.enabled`, `user.deleted`, `user.unlocked`, `password.changed`, `password.reset`, `token.created`, `token.revoked`, `token.imported`, `share.created`, `share.revoked`, `access.denied` (at most 1 per principal + route per minute), `auth.mode_changed`.

- Each is written to `audit_log` and to Pino `info` as `{ audit: action, actor, target }`.
- **Never** logged: passwords, tokens, session ids, CSRF tokens, share tokens or signed URLs.
- Rows older than 365 days are deleted at startup.

## 12. New HTTP routes (27.2, 27.4, 27.6, 27.7)

| Method | Path | Capability |
|---|---|---|
| GET | `/api/auth/session` | public (returns `{ mode, user?, csrf_token? }`) |
| POST | `/api/auth/login` | public |
| POST | `/api/auth/logout`, `/api/auth/logout_all` | self |
| POST | `/api/auth/password` | self |
| GET, POST | `/api/auth/setup` | public (`POST` answers 409 once an active owner exists; as built in 27.2) |
| GET, POST | `/api/users` | users |
| PATCH, DELETE | `/api/users/:id` | users |
| POST | `/api/users/:id/reset_password`, `/api/users/:id/unlock` | users |
| GET, POST | `/api/tokens` | self (own tokens; owner sees all with `?all=1` under `users`) |
| DELETE | `/api/tokens/:id` | self (own) / users (any) |
| GET, POST | `/api/shares` | shares |
| DELETE | `/api/shares/:id` | shares |
| GET | `/api/share/:token` | public |
| GET | `/api/share/:token/tree`, `/api/share/:token/entity/:id`, `/api/share/:token/attachment/:id`, `/api/share/:token/thumbnail/:id` | share_read |
| GET | `/s/:token` | public (SPA shell) |
| GET | `/api/audit` | users |
| GET | `/healthz` | public (28.3) |

The SPA routes (27.7, UX spec): `/login`, `/setup`, `/settings/users`, `/settings/tokens`, `/shares`, `/s/:token`.

## 13. NFR32 test: share links leak no living person (27.5)

- **Fixture** (`packages/server/src/auth/nfr32.fixture.ts`): a synthetic repo with people covering every row of §7.1's examples, plus:
  - sources cited by (a) only living, (b) living and dead, (c) only dead people, with extracted text containing a canary string;
  - attachments, photos and notes linked both ways;
  - a share link of each scope kind.
  - Each living person's name, dates and places contain a unique canary (`CANARY-<n>`).
- **Harness** (`nfr32.test.ts`):
  1. For every `share_read` entry in the permission table it looks up a **call recipe** in `nfr32.recipes.ts`. **A `share_read` entry without a recipe fails the test.**
  2. It runs each recipe with each share link and asserts that **no canary appears** in any byte of any response, signed URL or redirect, and that no id of a hidden non-person entity appears.
  3. It asserts that **every other HTTP route and every MCP tool answers 401 or 403 to a share token** (generated from the permission table, so new routes are covered automatically).
  4. A control run as a **viewer** asserts that every canary **does** appear: account holders see everything, and the fixture reaches the data.
- It runs in the normal suite (target under 30 s).

## 14. Story map

| Story | Builds | Spec sections |
|---|---|---|
| 27.2 Users and login | `auth.db`, modes, setup, login, sessions, CSRF, throttling, owner password reset, `auth:add-user` CLI | 1, 2, 5, 9, 10, 11, 12 (auth/users routes) |
| 27.3 Role enforcement | principal, permission table and its completeness test, MCP check, git author, provenance `user` | 3, 4, 6.6 |
| 27.4 Personal tokens | tokens, role cap, 11.4 import, bearer on `/api` and `/mcp` | 6, 12 (tokens) |
| 27.5 Living rule for share links (phase C) | living rule and column, `redactForShare()`, NFR32 harness for the share surface | 7, 13 |
| 27.6 Share links (phase C) | share links, scope resolution, the share endpoints | 8, 12 (shares) |
| 27.7 UI | login, setup, user menu (auth mode only), users, tokens, share manager, the `<LivingPlaceholder>` rendering | 12 (SPA routes), UX spec |
| 27.8 MCP OAuth (optional) | authorization endpoint issuing into `tokens` (`source = 'oauth'`) | 6, ADR-P4 §13 |
