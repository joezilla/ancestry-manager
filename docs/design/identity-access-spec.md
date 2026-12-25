# Identity and access: implementation spec

*Story 27.1, 2026-12-25. Implements ADR-P4 (identity and access) in `_bmad-output/planning-artifacts/architecture.md`. Stories 27.2–27.8 build against this document. If a story needs to deviate, it changes this spec in the same commit and says why. Values marked **(D n)** follow the owner's answer to that ADR-P4 decision; all eight recommendations were accepted on 2026-12-25.*

Examples use synthetic IDs, names and tokens. No value here is real.

## 1. Modes and configuration (27.2)

| Setting | Env | `.ancestry-manager.toml` | Default | Notes |
|---|---|---|---|---|
| Auth mode | `ANCESTRY_AUTH=on\|off` | `[auth] enabled = true` | off | env wins |
| Trusted proxy hops | `ANCESTRY_TRUST_PROXY=<cidr>[,<cidr>…]` | `[auth] trust_proxy = [...]` | none | refused when auth is off |
| Session idle / absolute | `ANCESTRY_SESSION_IDLE_DAYS`, `ANCESTRY_SESSION_MAX_DAYS` | `[auth] session_idle_days`, `session_max_days` | 7 / 30 **(D8)** | |
| Public origin | `ANCESTRY_PUBLIC_ORIGIN=https://…` | `[auth] public_origin` | derived from `Host` on loopback | required when `trust_proxy` is set; used for Origin checks and share-link URLs |

**Startup rules** (`server/src/auth/mode.ts`, pure and unit-tested like `transport/http-exposure.ts`):

| auth | HOST | Result |
|---|---|---|
| off | loopback | today's behaviour, unchanged |
| off | non-loopback | 11.4's rule: only `/mcp` with a token; REST and SPA answer 403 to non-loopback clients |
| off | any, with `ANCESTRY_TRUST_PROXY` | **refuse to start**: "a proxy needs auth: set ANCESTRY_AUTH=on" |
| on | any | every route goes through the permission table (§4); `MCP_HTTP_TOKEN` set → **refuse to start** with a message saying how to create a personal token (§6.5) |

## 2. `auth.db` (27.2)

Path: `<data repo>/.ancestry-manager-state/auth.db`, created with mode 0600, WAL mode, `foreign_keys = ON`. It is opened by `server/src/auth/store.ts` with its own `better-sqlite3` connection, never through `IndexDatabase`. Migrations are numbered SQL files in `server/src/auth/migrations/`, applied at startup inside a transaction, and the version is kept in `schema_meta`.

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

**Invariant:** at least one `users` row with `role = 'owner' AND status = 'active'`. It is enforced in `store.ts` inside the same transaction as any update, disable or delete; violating it raises `LastOwnerError` → 409.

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

/** What the read layer needs: can this principal see private records and living people? */
export function readLevel(p: Principal): 'full' | 'redacted' {
  if (p.kind === 'local') return 'full';
  if (p.kind === 'share') return 'redacted';
  return p.role === 'viewer' ? 'redacted' : 'full';
}
```

- A Fastify `onRequest` hook (`server/src/auth/hook.ts`) resolves the principal once and sets `request.principal`: a session cookie, then a bearer token, then a share token (only on `/s/*` and share-scoped API calls with `X-Share-Token`).
- With auth off, every request is `{ kind: 'local' }`, with no lookup.
- The principal is passed to operations through `OperationExecutionCtx.principal` and to every core read function as the first argument.
- For a token, `scopes` holds the **effective** scopes: granted ∩ the role cap (§6.3), computed by the hook on every request.

## 4. Permission table (27.3)

**Capabilities and who holds them:**

| Capability | local | owner | editor | viewer | token | share |
|---|---|---|---|---|---|---|
| `public` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `read` (redacted for viewer and share, §7) | ✓ | ✓ | ✓ | ✓ | `read` | in scope only |
| `review` (staging lists, batches, review stream, quality, todos) | ✓ | ✓ | ✓ | – | `read` and role ≠ viewer | – |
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

| Method | Path | Capability |
|---|---|---|
| GET | `*` | public |
| GET | `/api/albums` | read |
| GET | `/api/albums/:id` | read |
| POST | `/api/approve_staged_write` | approve |
| POST | `/api/attach_portrait_to_person` | write |
| POST | `/api/attach_to_entity` | write |
| GET | `/api/attachment` | read |
| GET | `/api/attachment_thumbnail/:id` | read |
| GET | `/api/attachments/:id/translations/:language` | read |
| GET | `/api/blob_queue` | write |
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
| DELETE | `/mcp` | token |
| GET | `/mcp` | token |
| POST | `/mcp` | token |

### 4.2 MCP tools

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
| `Secure` | when the effective protocol is https (via trusted proxy) or the host is not loopback |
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
- Policy: 12–256 characters after NFC normalisation, not equal to the username, and not in `server/src/auth/common-passwords.txt` (the top 10,000 list, bundled).

**Throttling** (in-memory counters plus `users.failed_logins` and `locked_until`):

| Limit | Value | On exceed |
|---|---|---|
| failures per username | 5 per 15 min | lock 15 min (`locked_until`), audit `login.locked` |
| attempts per IP | 20 per 15 min | 429 with `Retry-After` |
| setup code attempts | 10 per hour per IP | 429 |

- A locked user gets the same "username or password is wrong" message (no account enumeration). Unknown usernames still run one argon2 verify against a dummy hash, so timing doesn't reveal which names exist.
- An owner unlocks a user via `POST /api/users/:id/unlock`.

## 6. Personal tokens (27.4)

**6.1 Format:** `amt_` + 43 base64url characters (32 random bytes). Shown once on creation. The hint is the last 4 characters. Example: `amt_EXAMPLEexampleEXAMPLEexampleEXAMPLEexa`.

**6.2 Lookup:** `Authorization: Bearer amt_…` → `sha256` → a `tokens` row with `revoked_at IS NULL`, `expires_at` NULL or in the future, and the user `active`. `last_used_at` is updated at most once a minute.

**6.3 Role cap:**

```text
cap(role) = owner|editor → {read, write, approve};  viewer → {read}
effective = granted ∩ cap(user.role)          -- computed per request
```

A token with `read` only that belongs to an editor can call `review` capabilities; a viewer's token cannot (§4).

**6.4 Limits:** 20 active tokens per user. A name is 1–64 characters. Expiry can be none, 30, 90 or 365 days (the UI default is 90). Tokens never hold `users`, `self`, `shares`, `settings` or `maintenance` capabilities.

**6.5 Migration from 11.4:**
- **Auth off:** `MCP_HTTP_TOKEN` and `mcp-http.json` behave exactly as today (no code path change).
- **Auth turned on, first start with users:** if `mcp-http.json` has a `token_sha256`, insert it into `tokens` as an owner token named "Imported shared token", with all three scopes and `source = 'imported_11_4'`, then clear the hash in `mcp-http.json` (the file keeps `enabled`). The owner's existing MCP clients keep working.
- **Auth on with `MCP_HTTP_TOKEN` set:** refuse to start (§1).

**6.6 Provenance and git author:**
- Staged writes gain an optional `created_by.user` (username), and decision records gain `decided_by.user`.
- The AI fields (`kind: 'agent'`, model, version, prompt template) are unchanged.
- **The git author** is `display_name <commit_email>` of the acting user. A token write adds a `Via-Token: <token name>` trailer, and AI writes keep their existing trailers.
- In local mode, the author is the configured identity, as today.

## 7. Living rule, visibility and redaction (27.5)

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

### 7.3 Visibility

| Record class | local / owner / editor | viewer | share link |
|---|---|---|---|
| `private` | ✓ | – (404) | – (404) |
| `family_only` | ✓ | ✓ | ✓ in scope |
| `public` | ✓ | ✓ | ✓ in scope |

A private **person** is treated like a living one (placeholder, with relations kept), so the tree shape holds.

**Visibility migration (D2; 27.5, on the owner's go):**
- `pnpm access:migrate-visibility --dry-run | --apply` rewrites `visibility: private` → `family_only` in every entity file, as one commit (`chore(access): visibility private → family_only (ADR-P4 D2)`).
- It follows the 26.7 migration pattern: the server is stopped, the tree is clean, a backup export runs first, and exit checks confirm the counts are equal and only that line changed.
- The schema default becomes `family_only` in the same release.

### 7.4 What is hidden from a redacted principal

Let **L** be the set of persons that are presumed living or private.

| Entity | Rule |
|---|---|
| person ∈ L | placeholder (§7.5) |
| person ∉ L | full, except relations to people in L show the placeholder name; conclusions citing sources hidden by this table drop those citations |
| attachment | hidden (404) if linked from any person in L (person `attachments[]`, portrait, photo-people links, evidence) or if `private` |
| photo / album | a photo is hidden if any tagged person is in L; an album lists only visible photos |
| source | hidden if every person citing it is in L, or if it is `private`; otherwise shown, with **its citations of people in L and its extracted, transcribed and translated text removed** |
| note, artifact | hidden if it links any person in L |
| todo | hidden from viewers entirely (review material) |
| saved view, smart group | shown; members in L appear as placeholders |
| staged writes, batches, quality | not reachable (`review` capability) |
| search | hits in L or hidden entities are dropped **before** ranking and counting, and snippets come only from visible fields |
| stats | computed over the visible set |
| backlinks | links from or to hidden entities are dropped |
| live events (SSE) | an event is sent to a redacted subscriber only if every entity id in it is visible; ids are never sent for hidden entities |
| GEDCOM export | `export` is owner and editor only (§4); a later viewer export would apply the same rules (INDI in L → `1 NAME Living //` plus FAMC/FAMS) |
| signed URL, thumbnail, `serve_attachment` | issued only after the attachment passes this table |

### 7.5 Placeholder shapes

```jsonc
// GET /api/get_entity?id=P-…  (person in L, redacted principal)  → 200
{ "id": "P-01J0000000000000000000000A", "type": "person", "living_redacted": true,
  "frontmatter": { "id": "P-01J0000000000000000000000A", "type": "person", "display_name": "Living",
                   "relations": [ { "kind": "parent", "other_id": "P-01J0000000000000000000000B" } ] },
  "body": "" }

// tree node (POST /api/tree_neighborhood)
{ "id": "P-…A", "given": "Living", "surname": "", "birth": null, "death": null, "living_redacted": true,
  "sources": 0, "hints": 0, "portrait": null }

// search: no hit is returned for a person in L.

// MCP get_entity text: "P-…A — Living (details hidden)" plus the relation lines with placeholder names.

// GEDCOM INDI (viewer export, future):  0 @I12@ INDI / 1 NAME Living // / 1 FAMC @F3@
```

Relations in a placeholder carry only `kind`, `other_id` and `pedigree`; `reasoning` and `evidence_refs` are dropped.

### 7.6 Enforcement in core

- `packages/core/src/access/` exports the read API. Every function takes `(principal, …)`, applies §7.4, and is the only way server code reads entities for display:
  - `readEntity`, `queryEntities`, `searchEntities`, `backlinks`, `treeNeighborhood`, `personGallery`, `listPhotos`, `getPhoto`, `listAlbums`, `getAlbum`, `listTodos`, `getTodo`, `listSavedViews`, `listSmartGroups`, `repositoryStats`, `attachmentForServing`, `filterEventIds`.
- An ESLint rule in `packages/server` (`no-restricted-imports` for `IndexDatabase`, `readEntityFile` and the `canonical-store` readers) applies to `routes/**`, `mcp-tools/**`, `tree/**`, `photos/**` and `quality/**`. Exceptions are listed in the config with a reason: write operations, maintenance and staging internals.
- 27.5 moves the 43 server reads behind the API. The 12 core files stay inside core, below the access layer.

## 8. Share links (27.6)

- **URL:** `<public origin>/s/<token>`, where the token is 22 base64url characters (16 random bytes), stored as SHA-256.
- **Resolution:**
  - `GET /s/:token` serves the SPA shell, which calls `GET /api/share/:token` → `{ scope, label, expires_at }` or 410 (expired or revoked) / 404 (unknown).
  - Data calls then carry `X-Share-Token: <token>` and run as the `share` principal.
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
| GET, POST | `/api/auth/setup` | public (503 once an owner exists) |
| GET, POST | `/api/users` | users |
| PATCH, DELETE | `/api/users/:id` | users |
| POST | `/api/users/:id/reset_password`, `/api/users/:id/unlock` | users |
| GET, POST | `/api/tokens` | self (own tokens; owner sees all with `?all=1` under `users`) |
| DELETE | `/api/tokens/:id` | self (own) / users (any) |
| GET, POST | `/api/shares` | shares |
| DELETE | `/api/shares/:id` | shares |
| GET | `/api/share/:token` | public |
| GET | `/s/:token` | public (SPA shell) |
| GET | `/api/audit` | users |
| GET | `/healthz` | public (28.3) |

The SPA routes (27.7, UX spec): `/login`, `/setup`, `/settings/users`, `/settings/tokens`, `/shares`, `/s/:token`.

## 13. NFR32 test: every read as a viewer and as a share link (27.5)

- **Fixture** (`packages/server/src/auth/nfr32.fixture.ts`): a synthetic repo with people covering every row of §7.1's examples, plus:
  - a private dead person and a `family_only` dead person;
  - sources cited by (a) only living, (b) living and dead, (c) only dead people, with extracted text that contains a canary string;
  - attachments, photos, an album, notes and todos linked both ways;
  - a saved view mixing living and dead people;
  - a share link of each scope kind.
  - Each living or private person's name, dates and places contain a unique canary (`CANARY-<n>`).
- **Harness** (`nfr32.test.ts`):
  1. It reads `HTTP_PERMISSIONS` and `MCP_PERMISSIONS`. For every entry with capability `read` (and `public`), it looks up a **call recipe** in `nfr32.recipes.ts` (arguments built from the fixture's ids). **A read entry without a recipe fails the test**, so a new read route can't skip it.
  2. It runs each recipe as (a) a viewer session, (b) a viewer's token, (c) each share link, (d) no credentials. It collects the full response bodies, the SSE events for 2 seconds after a write by the owner, and any signed URLs issued.
  3. It asserts that **no canary appears** in any byte of any response, and that no id of a hidden non-person entity appears.
  4. It asserts that every `review`, `write`, `approve`, `export`, `maintenance`, `settings`, `users` and `shares` entry answers 403 (or 401 without credentials) for (a)–(d).
  5. A control run as the owner asserts that every canary **does** appear, proving the fixture and recipes reach the data.
- It runs in the normal suite (target under 30 s).

## 14. Story map

| Story | Builds | Spec sections |
|---|---|---|
| 27.2 Users and login | `auth.db`, modes, setup, login, sessions, CSRF, throttling, owner password reset, `auth:add-user` CLI | 1, 2, 5, 9, 10, 11, 12 (auth/users routes) |
| 27.3 Role enforcement | principal, permission table and its completeness test, MCP check, git author, provenance `user` | 3, 4, 6.6 |
| 27.4 Personal tokens | tokens, role cap, 11.4 import, bearer on `/api` and `/mcp` | 6, 12 (tokens) |
| 27.5 Living filter | living rule and column, core access layer, lint rule, redaction, SSE and signed-URL checks, visibility migration (D2), NFR32 harness | 7, 13 |
| 27.6 Share links (phase C) | share links and their scope resolution | 8, 12 (shares) |
| 27.7 UI | login, setup, user menu (auth mode only), users, tokens, share manager, the `<LivingPlaceholder>` rendering | 12 (SPA routes), UX spec |
| 27.8 MCP OAuth (optional) | authorization endpoint issuing into `tokens` (`source = 'oauth'`) | 6, ADR-P4 §13 |
