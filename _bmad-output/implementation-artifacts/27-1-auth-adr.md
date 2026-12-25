# Story 27.1: Identity and access ADR and spec (users, roles, sessions, tokens, living-person filter)

Status: done

<!-- Created 2026-12-25 by bmad-create-story. Epic 27 (v1.5 Platform, phase B). Gate: no Epic 27 implementation story (27.2–27.8) starts before this ADR is approved by the owner. Written during the 26.7 trial week; touches no data and no runtime code. -->

## Story

As the owner of the archive,
I want the identity and access decisions written down (who can sign in, what each role may see and do, how sessions, AI tokens and share links work, and how living relatives stay hidden), with alternatives and consequences, plus an implementation spec precise enough to build 27.2–27.8 from,
so that the app can be opened to family and co-researchers without leaking living people, my local single-user workflow stays exactly as it is, and every later story builds the same design.

## Context

- **Approved direction** (SCP 2026-12-22 §3, §4.3, §4.7, §4.8, §4.9):
  - **Users:** family viewers, co-researchers, a personal AI token for each user, public share links.
  - **Role matrix** (to be confirmed or refined by the ADR):

    | | read | living people | write | approve | manage users | share links |
    |---|---|---|---|---|---|---|
    | owner | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
    | editor | ✓ | ✓ | ✓ | ✓ | – | – |
    | viewer | ✓ | – | – | – | – | – |
    | share link | scoped | – | – | – | – | – |

  - **27.1 scope from the SCP:** identity model, role matrix, session model, same-origin proxy through a Vercel rewrite, and a local no-auth mode. Users live in an auth SQLite file in the state dir, never committed.
  - **Living cut-off (locked):** a person is presumed living when they have no death fact and were born within 100 years, or are explicitly marked living.
  - **Risk mitigation (locked):** the living filter is enforced in **core's query layer**. The NFR32 test runs every read operation as a viewer and as a share link.
  - **v1.5 gate:** the owner's local-mode workflow is no slower and needs no extra clicks.
  - **Sequencing:** auth comes before any network exposure (phase B). 27.6 share links and 27.8 OAuth come in phase C, alongside Epic 28 hosting.
- **What exists today** (surveyed 2026-12-25 on `dev` at ac6452b):

  | Item | Today |
  |---|---|
  | Auth | **None.** Architecture §"Authentication & Security" says "None in MVP" and that auth is meant to be additive: middleware in the Fastify pipeline plus a role check per endpoint. |
  | Network exposure (Story 11.4) | `server/src/transport/http-exposure.ts`. Default bind `127.0.0.1`; `HOST` sets the bind. With a non-loopback bind, **only `/mcp` answers non-loopback clients, and only with the bearer token**; REST and the SPA answer 403. Without a token, `/mcp` checks the Host header against loopback names (DNS-rebinding guard). |
  | MCP token (Story 11.4) | One shared token. It comes from `MCP_HTTP_TOKEN` (≥ 32 chars) or from the Settings screen (`settings/mcp-http-settings.ts`), stored in `<data repo>/.ancestry-manager-state/mcp-http.json` (mode 0600) as **SHA-256 + 4-char hint + created_at**, compared with `timingSafeEqual`. The plain token is shown once. 27.4 replaces this with per-user tokens. |
  | State dir | `<data repo>/.ancestry-manager-state/` has its own `.gitignore` (`*`, `STATE_DIR_GITIGNORE` in core). It holds `index.db`, `server.lock`, `thumbs/`, `mcp-http.json`, and now the blob cache. This is where `auth.db` goes. |
  | Operations | `server/src/operations/` holds about 37 operations (`OperationDefinition`: name, argsSchema, parseArgs, validateAsync, buildPayload, apply). The same name is used on HTTP and MCP. HTTP routes (`server/src/routes/`, 58 files) and MCP tools (`mcp-tools/register.ts`: 11 hand-registered read/staging tools plus the operation registry) are the two entry points. **The permission table belongs here**: one row per operation plus one per read route or tool. |
  | Provenance | `OperationExecutionCtx.provenance: AgentProvenance` and staged-write `created_by` / `by: {kind: 'human' \| 'agent' …}`. The git author/committer comes from `ctx.identity` (`readIdentityFromConfig()` in `context.ts`) and is passed as `-c user.name/-c user.email` in `operations/execute.ts`, `recovery.ts`, and core `staging/{flush-batch-commits,decide-helpers,bulk-reject}.ts`. 27.3 makes the acting user the author. |
  | Visibility (FR68, NFR22) | `frontmatter-base.schema.json`: `visibility` enum `private \| family_only \| public`, **default `private`, required**. Indexed in `index-db/schema.sql` (`entities.visibility`) and returned by `index-db/query.ts`. **Not enforced anywhere.** Nearly every record is therefore `private` today. The ADR must decide what `private` means for a viewer, or a viewer sees nothing (see AC 1f). |
  | Living | Person frontmatter has an optional `living: boolean` (`operations/create-person.ts`, `update-person-metadata`). `server/src/tree/derive.ts:349–356` already has a "plausibly alive" heuristic: no death date, `living !== false`, and birth year > currentYear − 100. `quality/engine.ts` reads `living` too. **No birth date** currently means "not plausibly alive". The ADR must decide whether that stays (see AC 1f). |
  | Raw index queries | 43 server files under routes, tree, quality, photos and operations call `.prepare(`/`.all(`/`.get(` on the index; 12 core files do. "Enforced in core's query layer" therefore means **moving these reads behind a filtered core API**. The ADR sizes and orders this for 27.5. |
  | Live events | `server/src/live-events.ts` streams SSE commit notifications. Event payloads may name entities, so they need the same read rule. |
  | Blob serving (ADR-P1) | `architecture.md` already says: "Read permission, including Epic 27's living-person filter, is checked **before** a URL is signed. A signed URL is a bearer link for its lifetime." Thumbnails and `serve-attachment` follow the same rule. |
  | Dependencies | No auth libraries yet. `argon2@^0.40.x` is pinned in the architecture for backup encryption (Epic 10) but **not installed**. Fastify 5.12, `@fastify/static`, `@fastify/multipart`. No `@fastify/cookie`, `@fastify/rate-limit` or CSRF plugin. |
  | UX | Principle 5 still reads "Single-user, localhost … No login chrome in MVP". The SCP §4.9 rewording and new routes (`/login`, `/settings/users`, `/settings/tokens`, `/shares`, `/s/:token`) and components (`<LoginForm>`, `<UserMenu>`, `<UsersTable>`, `<TokenManager>`, `<ShareLinkDialog>`, `<LivingPlaceholder>`) are **not applied yet**. |
  | PRD | FR65, FR66, NFR16 and NFR19 still read as MVP-only. FR71–FR74, NFR32 and NFR33 are **not yet in the PRD** (the frontmatter changelog says they wait for `bmad-edit-prd`). |
  | project-context.md | It still says "No CORS in MVP. localhost-only, single-origin" and "Single-user MVP". SCP §4.8 lists the edits that follow the ADRs. |
  | epics.md | Epic 27 is **one summary line** (l.2364). There are no story entries 27.1–27.8. |

## Acceptance Criteria

1. **ADR-P4 "Identity and access" in `architecture.md`**, in the existing section "v1.5 Platform decisions (ADR-P1…)", after ADR-P2.
   - It has the same parts as ADR-P1/P2: Status (Proposed → Accepted on owner approval), Context, Decision, Alternatives considered (each with its reason for rejection), Consequences, Affects (FRs/NFRs, stories).
   - It decides at least:
     - **(a) Modes and switching.**
       - **Local no-auth mode:** loopback bind, no users table needed, and the app looks and behaves exactly as today (the v1.5 gate).
       - **Auth mode:** required for any non-loopback bind and for hosted mode.
       - The ADR states:
         - how auth mode is turned on (setting or env, with precedence);
         - how the first owner is created (first-run setup and its protection against a race or a stranger reaching it first);
         - what happens to a non-loopback bind without auth (refused at startup, as 11.4 refuses a bind without a token);
         - whether loopback requests skip login when auth is on.
     - **(b) Identity model.** The `auth.db` location (`.ancestry-manager-state/auth.db`, never committed and never in an export; say whether `backup:export` should offer it) and its tables (users, sessions, tokens, share links, audit log) with columns.
       - `auth.db` is **separate from `index.db`**: an index delete or rebuild (`index:rebuild`, 26.9's recovery, `backup:import`) must never touch users, sessions or tokens. It has its own connection, outside the git write lock.
       - Username or email as the login name; user status (active or disabled).
       - At least one owner must always exist; how the last owner is protected.
       - How a user maps to a git identity (name and email for commits).
     - **(c) Role matrix and permission table.**
       - The final matrix for owner / editor / viewer / AI token / share link, covering: read, living people, write (propose to staging), approve, manage users, tokens, share links, export/backup, maintenance screens (blob GC, index rebuild), settings, and the review queue.
       - The rule that the permission table is **one declarative table keyed by operation name**, covering every HTTP route and MCP tool. An unlisted route or tool is **denied by default**, and a test fails the build when one is missing.
       - The SCP says "agents may approve" (2026-12-19). State how that fits token scopes.
     - **(d) Session model.**
       - Opaque random session id (≥ 128 bits) in an `httpOnly`, `Secure` (when not loopback) cookie, with `SameSite` stated and justified. The server stores only a hash.
       - Idle and absolute lifetimes; logout; "log out everywhere"; disabling a user ends their sessions.
       - CSRF: the method (synchronizer token, double-submit, or Origin/`Sec-Fetch-Site` check) and why it is enough with `SameSite`.
       - Login rate limiting (per account and per IP), and how locked accounts recover.
       - Password hashing: argon2id with parameters (RFC 9106 / OWASP), plus the minimum password policy (NIST SP 800-63B: length over composition).
       - Password reset by the owner (no email in v1.5).
       - Whether stateless JWTs were rejected, and why.
     - **(e) Per-user MCP and API tokens** (27.4).
       - Format: a recognisable prefix plus ≥ 256 bits of randomness. Stored as SHA-256 (high entropy, so no slow hash needed; same as 11.4 today); hint, created, last used, expiry.
       - Scopes `read` / `write` / `approve`, **capped by the user's current role at request time**, so demoting a user narrows their tokens at once.
       - Revocation, a per-user token limit, and token holders are refused the user-management and token-management endpoints.
       - **Migration from 11.4:** what happens to `MCP_HTTP_TOKEN` and to `mcp-http.json`'s token. In local no-auth mode, does the shared token keep working unchanged?
       - How a token's user appears in provenance (`by: {kind: 'agent', on_behalf_of: <user>}` or equivalent) and in the git author.
     - **(f) Living-person filter and visibility** (27.5). This is the most important decision; spell it out with examples.
       - **Living rule:** no death fact **and** (explicit `living: true` **or** born within 100 years of today). Decide:
         - **no birth fact and no death fact** (today's tree heuristic treats this as not living; for privacy, "presumed living unless shown otherwise" may be safer: state the choice and how many people it hides, counted read-only from the index on the real archive and reported as a count only);
         - estimated or partial dates ("abt. 1930", "1930s");
         - inferring from relatives (a child born within 100 years, so a parent may be living?), or no inference;
         - `living: false` overriding the rule (an explicit "deceased" mark without a death fact).
       - **Visibility classes (FR68):** how `private` / `family_only` / `public` combine with roles and the living rule. **`private` is the schema default on nearly every record**, so state the effective meaning (for example, "private = owner and editors only" would hide the whole archive from viewers). Give a recommendation that lets a family viewer see the tree without a mass edit, and say whether a one-off visibility migration is needed.
       - **What a hidden person looks like:** the `<LivingPlaceholder>` shape. "Living" in place of names, dates and places; the ID kept or replaced by an opaque per-response token (decide, since IDs leak nothing by themselves but enable cross-referencing); relations kept so the tree keeps its shape; no facts, notes, sources or attachments.
       - **What else is hidden:** entities that mention a living person (sources, notes, attachments, conclusions, todos, saved views, staged writes, quality findings, backlinks, search snippets, live-event payloads, GEDCOM export). Rules for an attachment linked to a living and a dead person.
       - **Where it is enforced:** one core read API that takes the principal (role + scope). Routes and MCP tools **may not query the index directly** (lint rule or test). List the read paths to move (from the 43 + 12 files above). A signed URL is issued only after the check (ADR-P1).
       - **Caching:** the living state depends on today's date, so define when a computed living flag is refreshed (index rebuild, a daily job, or computed per query).
     - **(g) Share links** (design only; built in 27.6). Token format; scope (one person, a branch of N generations, or a saved view); expiry and revocation; anonymous read-only principal with the living filter always on; `noindex`; rate limit; what a recipient sees when a link expires; whether a link can be re-scoped after creation.
     - **(h) Same-origin and proxy.**
       - The Vercel rewrite of `/api/*` and `/mcp` to the API origin (detailed in ADR-P5); still **no CORS**.
       - Which proxy headers are trusted, and only from which hops (Fastify `trustProxy` set to an explicit list, not `true`).
       - Cookie domain and path; how `request.ip` (rate limiting) and `Secure` work behind the proxy.
       - How this replaces 11.4's "non-loopback clients get 403 on REST" rule in auth mode.
     - **(i) Every entry point covered:** REST, SPA static files (whether the SPA shell is public with data gated, or the shell is gated too), SSE live events, `/mcp` over HTTP, MCP over **stdio** (local process trust: treated as the owner? state it), attachment serving and thumbnails, `/healthz`, and the CLI scripts (they run as the machine user against the repo, not through auth: state it).
     - **(j) Audit.** Which events are logged (login success or failure, logout, user and role changes, token create or revoke, share-link create or revoke, permission denials), where (an `auth.db` table and/or Pino), and the rule that secrets, tokens and session ids are never logged.
     - **(k) MCP OAuth 2.1 (27.8, optional).** Only enough to show the design leaves room: tokens are an abstraction a later OAuth flow can issue into, and the MCP authorization spec's resource-server role. Not designed in full.
     - **(l) Dependencies.** Each new runtime dependency named with its version and reason (for example `@node-rs/argon2` or `argon2`, `@fastify/cookie`, `@fastify/rate-limit`, or hand-rolled). Check current versions and advisories while writing; do not rely on memory. The owner approves new dependencies.
   - **Alternatives considered** include at least:
     - an external identity provider (Auth0, Clerk, Cloudflare Access) in front of the app;
     - HTTP Basic auth at the proxy;
     - stateless JWT sessions;
     - passkeys / WebAuthn only;
     - an auth library (better-auth, Lucia's successor patterns) versus hand-written Fastify hooks;
     - users stored in the data repo (rejected by the SCP: say why);
     - the living filter in route handlers instead of core.
   - **Consequences** include: the read-path refactor size for 27.5; that local no-auth mode stays the default; the effect on MCP clients configured with today's shared token; and a performance budget (the permission check and living filter must keep NFR30 targets: person page p95 < 300 ms, tree/search p95 < 1 s).
2. **Implementation spec `docs/design/identity-access-spec.md`**, the contract 27.2–27.7 are built from (like `docs/design/blob-storage-spec.md` for Epic 26). Numbered sections:
   - `auth.db` schema (DDL), migrations and file mode (0600);
   - the principal type passed from the Fastify hook to operations and core reads;
   - the permission table format and the full initial table, one row per **existing** operation, route and MCP tool name (generated from the code, not typed by hand: say how), with its permission;
   - session cookie attributes and lifetimes, CSRF mechanics, rate-limit numbers;
   - token format, scopes, the cap-by-role algorithm;
   - the living rule as pseudocode with a table of worked examples (at least 10, covering every edge case in AC 1f);
   - the placeholder JSON shape for each read surface (person, tree node, search hit, MCP `get_entity`, GEDCOM INDI);
   - the share-link format and scope resolution;
   - the error responses: 401 versus 403 versus 404 (whether a hidden person answers 404 so its existence isn't confirmed), in the app's ProblemDetails shape;
   - the audit event list;
   - **the NFR32 test design:** a harness that enumerates every read operation from the permission table and runs it as a viewer and as a share link against a fixture with living, dead and borderline people, asserting that no living person's name, date, place, or linked content appears in any response (including SSE and signed-URL issuance). Failing by default when a new read operation is added without a fixture case.
3. **Story breakdown for 27.2–27.8 in `epics.md`.** Replace the one-line Epic 27 entry with a full epic section in the same style as Epic 26 (goal, then each story with "As …, I want …, so that …" and acceptance criteria), consistent with the ADR and spec. Order and dependencies stated: 27.2 → 27.3 → 27.4 / 27.5 → 27.7; 27.6 after Epic 28's ADR; 27.8 optional. Mark any SCP item the ADR changes.
4. **Requirement and doc updates** that follow from the SCP and this ADR (identity items only; storage items were done in 26.1):
   - **PRD:** FR65 and NFR16 (localhost by default; a network bind only with auth on); FR71 users and roles; FR72 per-user MCP tokens; FR73 living-person filter on every read path; FR74 share links (v1.5, phase C); NFR32 viewer and share-link read test; NFR33 auth security baseline (the specific measurable items from AC 1d/1e). Add a frontmatter changelog entry; leave FR66, NFR19 and the other non-identity §4.7 items for `bmad-edit-prd` and say so in the changelog.
   - **UX spec:** reword principle 5 per SCP §4.9. Add the identity routes and components with a short description each, and the share-link view's WCAG AA requirement. No screen designs here (27.7 does those).
   - **Architecture "Authentication & Security" (~l.744):** replace "None in MVP" with a pointer to ADR-P4, keeping the MVP history in one sentence. Update the MCP transport paragraph's "localhost-only port binding per NFR16" wording the same way.
   - **project-context.md:** apply the SCP §4.8 identity rules **only after the owner accepts the ADR** (no CORS, same-origin proxy; network bind only with auth on; personal-first, multi-user from v1.5 per ADR-P4; every read goes through core's visibility filter, never raw index queries from routes or MCP tools).
5. **"Decisions for the owner" list** at the end of ADR-P4 (as ADR-P1 has), with a recommendation for each open choice: at least the no-birth-date rule (1f), the meaning of `private` (1f), loopback skipping login (1a), stdio MCP trust (1i), hidden-person IDs and 404 versus placeholder (1f / spec), whether `auth.db` goes in exports (1b), and each new dependency (1l). The story stays **in review** until the owner answers. The answers are recorded in the ADR, and Status moves to Accepted.
6. **No runtime code changes, no data changes.** The only commands run against the real data repo are read-only counts for AC 1f (for example, how many people the living rule hides under each option), via the index or a read-only script, reported as **counts only, never names or IDs**. Do not stop or restart the owner's server; reading `index.db` read-only while it runs is fine (WAL).

## Tasks / Subtasks

- [x] T1. Read the inputs (AC 1–4)
  - [x] SCP 2026-12-22 §3, §4.3, §4.7, §4.8, §4.9; sprint plan v1.5; architecture ADR-P1/P2, "Authentication & Security", MCP transport, Run model; PRD FR65–68 and the NFR16–19 block; UX principle 5; project-context rules on CORS, localhost and single user.
  - [x] Code: `transport/http-exposure.ts`, `transport/streamable-http.ts`, `settings/mcp-http-settings.ts`, `routes/settings-mcp.ts`, `app.ts`, `index.ts`, `context.ts`, `operations/{types,registry,execute}.ts`, `mcp-tools/register.ts`, `live-events.ts`, `tree/derive.ts` (living heuristic), `quality/engine.ts`, `core/src/index-db/{schema.sql,query.ts}`, `core/src/types/frontmatter.ts`.
- [x] T2. Inventory every entry point (AC 1c, 1i, 2)
  - [x] List every HTTP route (method + path) from Fastify's route table (e.g. `app.printRoutes()` in a throwaway script or test, not committed if it's a one-off), every MCP tool from `tools/list`, and every operation name. Classify each as read, write (propose), approve, admin, or public.
  - [x] List every place that reads the index or the canonical store directly (the 43 server + 12 core files) and group them by read surface. This sizes 27.5.
- [x] T3. Read-only measurements on the real archive (AC 1f, 6)
  - [x] With a read-only SQLite connection to `~/src/jto-ancestry-tree-data/.ancestry-manager-state/index.db` (or a read-only parse of `people/`), count the people hidden under each living-rule option: born within 100 years with no death fact; explicit `living: true`; no birth and no death fact; and what relative-inference would add. Also count the `visibility` distribution. **Counts only.**
- [x] T4. Check current libraries and standards (AC 1d, 1e, 1k, 1l)
  - [x] Current stable versions and advisories for the argon2 bindings (`argon2`, `@node-rs/argon2`), `@fastify/cookie`, `@fastify/rate-limit`, `@fastify/csrf-protection` (or the reason to hand-roll), on Node 24 with pnpm 9 (`neverBuiltDependencies` / native build rules in `package.json`: a native argon2 binding needs a build-approval entry).
  - [x] OWASP Session Management and Password Storage cheat sheets; RFC 9106; NIST SP 800-63B; the MCP authorization spec (current revision) for the 27.8 note.
- [x] T5. Write ADR-P4 in `architecture.md` (AC 1, 5): Status Proposed, with the "Decisions for the owner" list.
- [x] T6. Write `docs/design/identity-access-spec.md` (AC 2), including the generated permission table and the NFR32 test design.
- [x] T7. Write the Epic 27 section in `epics.md` (AC 3).
- [x] T8. PRD, UX and architecture text updates (AC 4, except project-context.md).
- [x] T9. Self-check
  - [x] Every AC 1 item (a–l) is answered in the ADR or the spec, with a cross-reference.
  - [x] Every existing route, tool and operation appears exactly once in the permission table.
  - [x] Every edge case from AC 1f has a worked example.
  - [x] Markdown renders (tables, anchors).
  - [x] No names or IDs from the real archive appear anywhere.
- [x] T10. Commit on `dev` (docs only). Set the story to **review** and present the "Decisions for the owner" to the owner, numbered.
- [x] T11. After the owner's answers: record them in the ADR, Status → Accepted, apply the project-context.md edits (AC 4), story → done, and fast-forward `main` to `dev` in `~/src/ancestry_manager` (`git merge --ff-only dev`).

## Dev Notes

### Guardrails

- **This is a design story.** Deliverables are Markdown: ADR-P4, the spec, the Epic 27 section, and the PRD, UX and architecture edits. **No code under `packages/` or `scripts/` changes**, and no dependency is added (a throwaway inventory script, if needed, lives in the scratchpad and isn't committed).
- **Model it on 26.1.** `_bmad-output/implementation-artifacts/26-1-storage-adr-and-spec.md` and ADR-P1/P2 set the format: Status / Context / Decision / Alternatives / Consequences / Affects, and a "Decisions for the owner" list answered and recorded on acceptance. `docs/design/blob-storage-spec.md` sets the spec's style: numbered sections with exact names and shapes.
- **Personal-first is a hard constraint.** Local no-auth mode must look and behave exactly as today: no login screen, no user menu, no extra clicks, and no slower. Any design that adds friction in local mode is wrong.
- **Deny by default.** An HTTP route or MCP tool missing from the permission table is denied, and a test fails. This is what keeps the NFR32 guarantee true as features are added.
- **The living filter lives in core.** It is never a per-route check. The ADR must make raw index access from routes or tools a test or lint failure after 27.5.
- **Privacy of the owner's data:** counts only, never names, IDs or record contents, in the ADR, the spec, the story file, commits or chat.
- **Secrets:** never log or document real tokens, session ids or passwords. Examples use obvious fakes (`amt_EXAMPLE…`).
- **Branch rules:** work in `~/src/ancestry_manager-dev` on `dev`; commit on `dev` only and never push. Fast-forward `main` only after the story is done (T11). Don't touch `nohup.out` or `restart.txt` in the main checkout.
- **Docs edits:** `architecture.md`, `prd.md`, `ux-design-specification.md`, `epics.md` and `project-context.md` are under `_bmad-output/`, not `_bmad/`, so they are safe to edit (the installer regenerates only `_bmad/`).

### Questions the ADR must not dodge (from the survey)

1. `visibility` defaults to `private` on nearly every record. Literal enforcement hides the whole archive from viewers.
2. Today's tree heuristic treats "no birth date" as not living. For privacy, that is the riskier default.
3. Today's 11.4 shared token and `MCP_HTTP_TOKEN`: the owner's own MCP clients use them now. Migration must not break the owner's setup in local mode.
4. MCP over stdio has no network identity. It runs as the local process.
5. SSE live events and signed blob URLs are read paths too.
6. Commit authorship: the acting user becomes the git author, but AI provenance (`by.kind = agent`) must stay as it is (SCP 27.3).

### References

- `_bmad-output/planning-artifacts/sprint-change-proposal-2026-12-22.md` §3 (locked decisions, sequencing, risks), §4.3 (Epic 27), §4.7 (PRD), §4.8 (architecture, project-context), §4.9 (UX)
- `_bmad-output/planning-artifacts/sprint-plan-v1.5-2026-12-23.md` (S4: 27.1–27.5, 27.7; ADR gate rule)
- `_bmad-output/planning-artifacts/architecture.md` §"Authentication & Security" (~l.744), §"MCP transport" (~l.625), §"Run model" (~l.770), §"v1.5 Platform decisions" (l.940; ADR-P1 serving note at ~l.993)
- `_bmad-output/planning-artifacts/prd.md` FR65–FR68 (l.778–781), NFR16–NFR19 (l.825–828)
- `_bmad-output/planning-artifacts/ux-design-specification.md` principle 5 (l.59)
- `_bmad-output/project-context.md` l.113, l.252 (CORS / localhost rules)
- `_bmad-output/implementation-artifacts/26-1-storage-adr-and-spec.md` (format model), `docs/design/blob-storage-spec.md` (spec model)
- Code: `packages/server/src/transport/http-exposure.ts`, `settings/mcp-http-settings.ts`, `operations/types.ts`, `mcp-tools/register.ts`, `tree/derive.ts:342–356`, `live-events.ts`; `packages/schema/spec/json-schema/frontmatter-base.schema.json` (visibility); `packages/core/src/index-db/schema.sql`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Inventory: a throwaway vitest file (deleted afterwards) built the app and MCP server on a temp repo and wrote `app.printRoutes({ commonPrefix: false })` and `tools/list` to the scratchpad: 77 `/api` paths, 99 method + path pairs (incl. settings and `/mcp`), 52 MCP tools, 28 registry operations.
- Real-archive counts: a throwaway tsx script (deleted) parsed `people/**` read-only with core's `parseFrontmatter` and the tree's `pickPreferred`/`formatDate`; a read-only sqlite3 query (`mode=ro`) gave the visibility distribution. Counts only; the server kept running.
- Library check: `npm view` on 2026-12-25: argon2 0.45.3, @node-rs/argon2 2.2.2, @fastify/cookie 11.1.6, @fastify/rate-limit 11.3.1, @fastify/csrf-protection 8.0.2, better-auth 1.7.32.

### Completion Notes List

- Ultimate context engine analysis completed: comprehensive developer guide created (2026-12-25).
- ADR-P4 written in `architecture.md` (Status: Proposed), covering AC 1a–1l, alternatives, consequences, affects, and "Decisions for the owner (Story 27.1)" D1–D8 with recommendations.
- Real-archive facts used (counts only): 2,295 people. 86 have no death fact and were born after 1926; 247 have no death fact and no birth year (18 of them with a recent child or living-rule spouse); 140 are explicitly `living: false`; 0 are `living: true`. All 14,139 records are `visibility: private`. Linked content under the 333-person rule: 264 sources (121 linked only to living people) and 141 attachments (85).
- Spec `docs/design/identity-access-spec.md`: 14 sections, including the generated permission table (99 HTTP pairs, 52 MCP tools, each listed once), 16 worked living-rule examples, the placeholder shapes, and the NFR32 harness design.
- Epic 27 section in `epics.md` (27.1–27.8 with ACs, order, and the changes from the SCP).
- PRD: FR65 and NFR16 reworded; FR71–FR74 and NFR32–NFR33 added; changelog entry. FR73 is written with D1 as recommended and is adjusted if the owner chooses otherwise.
- UX: principle 5 reworded; identity routes, components and the share-view WCAG requirement added. Architecture: "Authentication & Security" and the MCP transport line now point to ADR-P4.
- No code under `packages/` or `scripts/` changed, and no dependency was added. Tests not run: docs-only change.
- **T11 done (2026-12-25):** the owner accepted all eight recommendations. The answers are recorded in ADR-P4 (Status: Accepted), the spec header notes them, and project-context.md has the identity rules (personal-first; no CORS, ever; network bind only with auth on; permission table; reads through core's access layer; never log secrets). The push rule is left for ADR-P5.
- *(Earlier note)* T11 was open by design: the story stays in review until the owner answers D1–D8 (AC 5). Then the answers are recorded, the ADR becomes Accepted, project-context.md is edited, and main is fast-forwarded.

### File List

- `_bmad-output/planning-artifacts/architecture.md` (modified: ADR-P4, Authentication & Security, MCP transport, v1.5 section note)
- `docs/design/identity-access-spec.md` (new)
- `_bmad-output/planning-artifacts/epics.md` (modified: Epic 27 section)
- `_bmad-output/planning-artifacts/prd.md` (modified: FR65, NFR16, FR71–FR74, NFR32–NFR33, changelog)
- `_bmad-output/planning-artifacts/ux-design-specification.md` (modified: principle 5, identity routes and components)
- `_bmad-output/project-context.md` (modified: identity rules, after acceptance)
- `_bmad-output/implementation-artifacts/27-1-auth-adr.md` (this file)

## Change Log

- 2026-12-25: Story created (bmad-create-story). Status ready-for-dev.
- 2026-12-25: ADR-P4 (Proposed), identity-access spec, Epic 27 stories, PRD/UX/architecture identity updates. Status review, awaiting the owner's answers to D1–D8.
- 2026-12-25: Owner accepted all recommendations (D1–D8). ADR-P4 Accepted; project-context.md updated. Status done.
- 2026-12-25: Owner correction after acceptance: everyone with an account sees everything; only share links hide living people (owner chose this over dropping the filter or the links). ADR-P4 sections 3, 7, 10, alternatives, consequences and answers revised; spec §3, §4, §6.3, §7, §8, §12, §13, §14 revised; 27.5 rewritten (phase C, share surface only, no visibility migration); PRD FR73/NFR32, UX and project-context updated.
