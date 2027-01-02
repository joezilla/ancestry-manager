---
project_name: 'otlet'
user_name: 'Mreppot'
date: '2026-05-10'
sections_completed:
  ['technology_stack', 'language_rules', 'framework_rules', 'testing_rules', 'quality_rules', 'workflow_rules', 'anti_patterns']
status: 'complete'
optimized_for_llm: true
existing_patterns_found: 0
---

# Project Context for AI Agents — Otlet (formerly ancestry_manager / Rootline)

This file is the LLM-optimized rules digest. It is auto-loaded as a persistent fact in every BMad skill run. **Read it before generating any code.** It captures the unobvious, project-specific rules an AI dev agent will most likely violate without explicit reminders. For full design rationale, read `architecture.md`. For requirements, read `prd.md`. Do not duplicate either here.

---

## Project Identity (do not drift)

- **What this is:** a personal-first, AI-peer-augmented, MCP-server-exposed ancestry & artifact archive. Plain-text + git canonical store with stable ULIDs and a GEDCOM-7-superset schema. **Personal-first.** Single-user through v1.0; multi-user from v1.5 per ADR-P4 (auth mode is opt-in; local no-auth mode stays the default and looks exactly as before).
- **Who is the user:** the developer themselves (Mark Reppot). The user *is* the operator. There is no separate "ops team."
- **Magic moment (the success criterion):** all of the user's scattered ancestry research is centralized in one local, owned, plain-text archive — and an AI peer (via Claude Desktop / MCP) can answer questions about it and manipulate the tree and data on the user's behalf.
- **AI-as-peer framing (non-negotiable):** AI is a peer collaborator with the same epistemic discipline as a human researcher. *Not* a "fallible attributed contributor." All claims (human or AI) are sourced; the discipline is universal, not AI-specific. Apply this framing in code comments, error messages, README copy, and prompt templates.

---

## Phase Gates (do not skip)

- **v0.1 = foundation + two-path acceptance gate.** Schema spec → bootstrap → `core/*` modules → `server/` minimum surface → Path A (GEDCOM round-trip) + Path B (AI-peer browser-mediated extraction). **Both paths must clear before any v0.5 work begins.** No web UI in v0.1.
- **v0.5 = consolidation MVP.** Web app, three-layer evidence operational, sources/artifacts/places, capture/inbox, MCP write-quality production-grade with bulk operations + bulk review queue. The user can stop using Ancestry as primary.
- **v1.0 = full MVP.** Smart Groups, full-text search, backlinks, dashboard, encrypted backup with restore-test, OSS release artifacts, **Docker deployment as v1.0 secondary mode** *(moved to v1.5 as server mode, Epic 28 / ADR-P5)*.
- **First implementation story is Story 1.1: Author and Publish GEDCOM-7-Superset Schema Specification.** No code ships before the schema spec.

---

## Technology Stack & Pinned Versions (as built, checked against the manifests 2027-01-01)

Don't upgrade a major without an ADR; Dependabot proposes minor and patch updates (grouped) against `dev`. Versions (the `package.json` files are the source of truth):

| Component | Version |
|---|---|
| Node.js | 24 (`engines: >=24`, `.nvmrc`; the Docker image is `node:24-trixie-slim`) |
| TypeScript | `^5.9` (strict mode across all packages) |
| pnpm | `9.15.9` (`packageManager`; no Turborepo) |
| `@modelcontextprotocol/sdk` | `^1.32` (v1 line) |
| Fastify | `^5.12` (`@fastify/multipart`, `@fastify/static`, `@fastify/cookie`) |
| `better-sqlite3` | `^13` (FTS5 enabled; N-API) |
| `ulid` | `^2.4` |
| `@node-rs/argon2` | `^2.2` (account passwords, argon2id; ADR-P4 D7 replaced `argon2`). Tokens and session ids are stored as SHA-256 hashes (`core/src/auth/store.ts`), not argon2 |
| `gray-matter` | `^4` |
| `pino` | `^9.14` |
| Ajv | `^8.20` (JSON Schema 2020-12, `ajv-formats`) |
| `zod` | `^4.6` (server manifest only: a peer dependency of the MCP SDK; no source file imports it) |
| AWS SDK v3 (`@aws-sdk/client-s3`, `lib-storage`, `s3-request-presigner`) | `~3.1197` (blob store, ADR-P1) |
| React | `^19.3` |
| `@mui/material` | `^9.6` |
| Vite | `^8.4` |
| Vitest | `^5.1` |
| `@tanstack/react-query` | `^5` |
| `zustand` | `^5` |
| `react-router` | `^7` |
| `@annotorious/react` | `^3` |
| `react-pdf` / `pdfjs-dist` | `^9.2` / `4.8.69` (lazy-loaded PDF viewer) |
| ffprobe | external binary, optional natively; in the Docker image (Debian `ffmpeg`) for audio/video metadata |

Not used (older plans named them): `react-hook-form`, `json-schema-to-zod`, `argon2`, `fluent-ffmpeg`.

---

## Repository & Package Topology

**Two repositories (not one):**

- **`otlet/`** (was `ancestry-manager/`) — public GitHub. Application code, schema spec, MCP tool definitions. pnpm-workspaces monorepo with 4 packages.
- **`<data repo>/`** — private GitHub. The user's actual genealogical canonical store. Configured at runtime via `.otlet.toml` (old name `.ancestry-manager.toml`, still read for one release) or `OTLET_DATA_REPO_ROOT`.

**Package dependency graph (acyclic; do not violate):**

```
schema  ← core  ← server
                    │
                  (web depends on the HTTP API only — no direct package dep)
```

- `schema` depends on nothing internal.
- `core` depends only on `schema`.
- `server` depends on `core` + `schema`.
- `web` runtime depends on nothing internal; build-time pulls TypeScript types from `schema` only.

---

## Critical Implementation Rules

### Language-Specific Rules (TypeScript)

- **Strict mode everywhere.** No `any`. No `// @ts-ignore`. If a type is genuinely unknown, use `unknown` and narrow it.
- **Branded ID types are mandatory.** `PersonId`, `SourceId`, `ArtifactId`, `PlaceId`, `EventId`, `RequestId` are tagged types — passing one where another is expected must fail at compile time:
  ```ts
  type PersonId = string & { readonly __brand: 'PersonId' };
  type SourceId = string & { readonly __brand: 'SourceId' };
  ```
- **ULIDs are opaque strings.** Never parse a ULID for sorting, equality, or display logic. Use the `ulid` library's exported helpers if you need monotonic ordering.
- **Dates: `Date` internally, ISO 8601 strings at boundaries.** Convert at the parser/serializer layer in `core`, not in route handlers.
- **`snake_case` at every data boundary.** YAML frontmatter, JSON API request/response fields, MCP tool argument names — all `snake_case`. *Even though* JS/TS convention is `camelCase`. Examples: `request_id`, `created_by`, `target_entity`, `prompt_template_id`. Never `requestId` in JSON.
- **`async`/`await` throughout.** No `.then()` chains except at top-level event handlers where the framework requires it.
- **No nullable+undefined ambiguity.** `null` means "explicitly known to be absent." Missing field means "not set." Document in JSON Schema explicitly.
- **No `console.log` in committed code.** Use Pino with structured fields.

### Framework-Specific Rules

#### Fastify (server)

- Endpoints are mostly `POST /api/<operation_name>` with a JSON body; reads also use `GET` (e.g. `GET /api/albums/:id`) and a few resource routes use `PATCH` (e.g. `PATCH /api/todos/:id`) or `DELETE` (e.g. `DELETE /api/snapshots/:slug`). Every method + path is listed in `server/src/auth/permissions.ts`; follow the neighbours of the route you add.
- Operation names are `snake_case`, identical between HTTP routes and MCP tools (`create_source`, `approve_staged_write`, `start_batch`).
- **Never throw past a handler.** All errors return Problem Details (RFC 9457) with structured `type / title / status / detail / instance`. The Fastify error handler converts unhandled exceptions to Problem-Details + `level: error` log.
- Every request carries an `x-request-id` header (ULID). Generate server-side if absent. Echo in response.
- **No CORS, ever.** Single origin: localhost natively, or the server container itself on the home network (ADR-P5: it serves the SPA, API and `/mcp`; `/s/*` share links are planned, not built). No Vercel rewrite in v1.5; any later remote or cloud setup (Epic 30) must keep one origin. Don't add CORS middleware "just in case."
- **A network bind of the web app or REST API only with auth on** (ADR-P4). With auth off, only the token-protected `/mcp` may be exposed (Story 11.4).
- **Every route and MCP tool has an entry in the permission table** (`server/src/auth/permissions.ts`, from 27.3). Unlisted means denied; the server refuses to start with a route missing (`assertRouteListed`), and tests pin the MCP tool list and the local-mode route list.
- **One branch-write policy** (`server/src/auth/branch-write-policy.ts`, `decideBranchWrite`, Story 35.3) decides who may change what on which ref — read-only refs, main, `work/<user>/…`, `ai/…` (by `opened_by_id`), `hypo/…` and plain branches. The app.ts route wrapper, the MCP dispatcher and the branch routes all call it; every non-read route declares its write kind in the policy's table (startup stops otherwise). Don't add an ownership check in a handler.
- **Direct writes by tokens** (`server/src/auth/direct-write-policy.ts`, Story 35.2): a session (and local mode) may write main directly with `direct_execute: true`; a personal token only when it also holds `approve` — a write-only token's `direct_execute` is staged for review, like its MCP writes. Every token write is recorded as the token (agent provenance + `user`, `Via-Token` trailer), never as a person.
- **Everyone with an account sees everything; roles limit changes, not reads** (ADR-P4). Don't add per-role read filtering.
- **Share links (planned, Stories 27.5/27.6 — not built yet):** they will be the only redacted surface. A share principal may call only the share endpoints, whose output goes through a `redactForShare()` in core (no such module exists today; `core/src/access/` holds only `principal.ts`). The `share_read` capability is wired but has no routes. Never let a share token reach any other route or MCP tool (FR73, NFR32).
- **Never log** passwords, tokens, session ids, CSRF tokens, share tokens or signed URLs.

#### MCP Server

- Tool names match HTTP operation names exactly.
- Tool argument schemas live with each operation: `argsSchema`, a plain JSON Schema fragment (no zod), in `server/src/operations/*.ts`, published as JSON Schema by `tools/list`. The MCP surface is one table (`server/src/mcp-tools/tool-table.ts`, `buildToolTable`) with a shared problem mapper (`server/src/problem-mapper.ts`); add a tool there, not as a hand-written handler. (There is no `json-schema/mcp-tools/` folder.)
- **Writes over MCP:** on main a record write is staged for review; on a branch it applies at once with full provenance (ADR-P6). To-dos, uploads (`upload_attachment` stores bytes at once), batches and the GEDCOM export have no staged form and are never staged. Over HTTP saved views and smart groups are direct too; the branch-write policy (`auth/branch-write-policy.ts`) decides which of these a workspace-only user may do on main. There are no record deletes over MCP; `delete_conclusion` (staged) removes a fact, not a record file.
- **Required AI-provenance fields on every write tool:** `model`, `version`, `prompt_template_id`. Server validates; **fail closed** with Problem-Details if any are absent. *Do not* invent permissive defaults.
- **AI-originated Evidence defaults to `surety: medium`** unless the AI explicitly specifies higher. *Never* auto-promote AI Evidence to a Conclusion — Conclusion promotion is an explicit human action through the UI or a user-driven `approve_staged_write` call.
- Tool results: structured JSON for success; Problem-Details for errors. *No plain-text "say to user" content* — the AI client formats output, not the tool.
- Two transports supported: `stdio` (native) + `streamable-http` (Docker server mode, and native when enabled). Behavior is identical across transports.
- **Server mode (ADR-P5)** is `OTLET_SERVER_MODE=on` (the Docker image): auth required, settings from `/config`, state in `/state`, checkout in `/data`, scheduled push. **Local mode must not change**: every new setting defaults to today's behaviour. State-folder paths come only from the `stateDir()` resolver, never a hard-coded `.otlet-state`.

#### React + MUI (web)

- **File naming:** `PascalCase.tsx` for React components, `kebab-case.ts` for everything else, `<source>.test.ts` for co-located tests.
- **Server state: TanStack Query only.** Never duplicate server data into Zustand.
- **Client state: Zustand stores, one per cross-cutting concern.** No global mega-store.
- **Mutations only via TanStack Query.** Never call `fetch()` directly from a component. Wrap operations in the `api/` layer.
- **Optimistic updates: only for surety changes and approve/reject decisions.** *Don't* optimistic-update for entity creation/update — server may return edits, validation errors, or staging behavior the optimistic update can't anticipate.
- **Pages render MUI Skeleton during initial load.** No blank pages. No full-page spinners.
- **Use semantic HTML and MUI components for accessibility-not-precluded.** `<button>` not `<div onclick>`. `<nav>` for navigation. Headings in order. Even though WCAG is not an MVP target, don't bake in mouse-only interactions or non-keyboardable controls — share-link recipients (post-MVP) will need accessibility.
- **Forms: plain controlled MUI inputs with hand validation** (no form library in the web app; `react-hook-form` and `json-schema-to-zod` were never adopted). Send only changed fields; the server is the authoritative validator and re-validates against the JSON Schema.
- **Shared building blocks live in `web/src/ui/`** (Story 35.13): reason/confirm/merge dialogs (`AppDialog`, `ConfirmDialog`, `MergeConflictField`), `format-relative-time.ts`, the side-panel toggle, `IdCopy`, `EntityLink`, `useUrlState`. Reuse them; a component used by two features moves to `ui/`.
- **Routes are code-split** (Story 35.14): screens load through `lazyScreen()` (`web/src/lazy-screen.ts`, `router.tsx`) and the PDF viewer is lazy (`LazyPDFViewer`). Production builds ship no source maps (`ROOTLINE_SOURCEMAP=1` turns them on for a local build).
- **Region annotation: Annotorious only.** No custom Canvas. Use `@annotorious/react@^3.x`.
- **UI rules (the 2.0 UI): `docs/ui/ui-rules.md` is binding for every screen.** In short: one menu per destination and no dead controls; everything worth coming back to lives in the URL, read and written only through `useUrlState` (push for a different thing, replace for refinements); a record's name is its label and the ID sits behind `IdCopy` (never a bare ID, `EntityLink` always gets `displayName`); every page works from 360 px with no sideways scroll, 40 px touch targets, MUI breakpoints only. Lint enforces the checkable parts.

### Testing Rules

- **Vitest across all packages.** No Jest, no Mocha. The root `vitest.config.ts` lists the packages as `test.projects` (there is no `vitest.workspace.ts`). Web end-to-end checks are Playwright (`packages/web/e2e/`, `playwright.config.ts`: phone, small-tablet, tablet, desktop and a tagged `phone-360` subset).
- **Tests co-located with source.** `canonical-store.test.ts` next to `canonical-store.ts`. **No `__tests__/` directory. No top-level `tests/` directory at the package level.**
- **`core` package tests use real ephemeral git repos.** Each test creates a tmpdir, `git init`s, runs the operation, asserts. **Never mock git operations.** The whole point of `withTransaction()` is git's transactional semantics — mocking it defeats the test.
- **Server tests use Fastify's `inject()` method** to exercise routes without a real network port.
- **MCP tests use the MCP SDK's in-process testing helpers** to simulate tool calls.
- **Web component tests use Vitest + React Testing Library.** No Storybook in MVP.
- **No fixtures with real ancestor data.** All test fixtures use synthetic ancestors or public-domain examples. Real family data goes in the private data repo, never in tests.

### Code Quality & Style Rules

- **ESLint + Prettier from root config** (`eslint.config.js` flat config, `.prettierrc.json`). Single source of truth across all 4 packages; lint also enforces the checkable UI rules.
- **Comments say why, not which story asked for it.** No `Story N.N`, `Review N.N`, `AC n` markers in source comments (guards: `packages/core/src/comment-markers.test.ts`, `scripts/repo/comment-markers.test.ts`); spec sections, ADRs, FR/NFR and finding ids are fine.
- **`typescript-eslint` for type-aware linting.** All projects on strict.
- **No `any` types.** Already noted; reinforced.
- **Public API only via `<package>/src/index.ts`.** Consumers import from the package root, not deep paths. Each package's `index.ts` is the documented API.
- **Organize source by feature, not by file type.** Within a feature directory, files include logic + types + helpers + tests. Do *not* create top-level `components/`, `hooks/`, `utils/` directories.
- **Schema changes require a migration.** Bumping `schema_version` in frontmatter requires a corresponding migration script in `packages/core/src/migrations/`. Migrations are idempotent and forward-only.
- **Logging fields are standardized:** `time`, `level`, `msg`, `request_id`, `operation`, `entity_id` (hashed by the logger), `provenance`, `batch_id`. **Never log canonical-store content** — privacy floor (NFR21). Log shape, not raw bodies. The server's loggers redact every line — `entity_id` and any other record id print as `P-#<hash>` (the logger hashes them; pass the id, never strip it yourself), data-repo paths as `<data-repo>/…`, no URLs/query strings, no git argv. Never put names or record content into a log line or a 5xx detail (5xx `internal` bodies leave as a generic text; 4xx details may echo the caller's own input). The redactor is `server/src/log-redaction.ts` (request logs go through it too); git errors pass core's redactor (`core/src/redact/`) before they reach a log or a body.

### Development Workflow Rules

- **Solo developer cadence (~8–12 hrs/week).** CI is GitHub Actions (`.github/workflows/ci.yml`, `docs/operating/ci-cd.md`): install, a runtime-dependency audit, build, typecheck, lint, Vitest and Playwright on every push and pull request; pushes to `dev`, `main` and `v*` tags also build, smoke-test and publish the Docker image to GHCR. `main` changes only through a pull request with the check green. Run build, typecheck, lint and tests locally before pushing.
- **Standard git only.** No `git-lfs`, no submodules, no signed-commits-as-required. Solo dev may opt in to commit signing locally; the repo never requires it.
- **Two repos.** Public app code + private user data. The data repo's path is configured in `.otlet.toml`. Don't accidentally commit user data to the public repo.
- **Push:** local mode pushes when the user asks (Settings → GitHub sync, Story 32.8); server mode pushes on the scheduler (ADR-P5 decision 7). Never a rebase, never a force-push of main. From 29.10, sync also pushes the other branches (with a lease) and the `snap/`, `discarded/` and `merged/` tags (ADR-P6).
- **Refs (ADR-P6):** everything the app keeps lives under `refs/heads/*` (`main`, `ai/<principal>/…`, `hypo/…`, `work/<user>/…`, plain names) or `refs/tags/*` (`snap/…`, `discarded/…`, `merged/…`). No other persistent refs, no git notes. Main stays the checkout; other branches open as worktrees under `stateDir/worktrees/<key>/` through core's `BranchPool` (`core/src/git/branch-context.ts`: by default at most 8 open, closed after 30 min idle; `max_open_branches` / `branch_idle_minutes` in `.ancestry-manager.toml` or `OTLET_MAX_OPEN_BRANCHES` / `OTLET_BRANCH_IDLE_MINUTES`).
- **Branch context (as built, 29.4):** every request and MCP call runs inside its branch (`X-Otlet-Branch` header (old `X-Rootline-Branch` still read) or `?branch=`, MCP `branch` argument; absent = main) through AsyncLocalStorage (`server/src/branch/acting-branch.ts`: `runInBranch`, `runInMain`, `actingBranch`, `actingBranchOf`). `ctx.dataRepoRoot` and `ctx.index` are accessors that **return the acting branch's** worktree and index, so handlers simply use them. Work that must be main's (sync, GC, backfills, app state) uses `ctx.main` (`MainHandles`) or `runInMain`. There is no `openBranchContext` / `resolveBranchContext`.
- **Routing rule (ADR-P6):** staging is main's inbox: MCP writes on main are staged. On a branch, writes apply at once with full provenance and the branch is reviewed as a whole; no new staged proposals off main. Bulk or coherent agent work (an import, a family line, more than about 20 writes) goes on an `ai/` branch. A merge into main is field-level and lands as one single-parent commit with per-entity decision lines; never a git merge commit on main.
- **Pinned versions are pinned.** A major upgrade requires an ADR; ADRs live in `architecture.md` (§ "v1.5 Platform decisions", ADR-P1…P6; there is no `docs/adrs/`). Security patches and minor/patch updates (Dependabot) are fine without an ADR.
- **Pre-commit hook (optional but recommended):** runs ESLint + Prettier on staged files via `lefthook` or `husky`.

---

## Critical Don't-Miss Rules — The Top 10

These are the rules most likely to be violated. Treat them as non-negotiable.

### 1. Single-Write-Path Discipline (highest priority)

**Every write to the canonical store goes through `core/withTransaction()`. No exceptions** — except for the one narrow case below. In the server, a record write is an operation in the registry (`server/src/operations/`: `parseArgs` → `validateAsync` → optional `existing` → `buildPayload` → `apply`), registered for HTTP with `registerWriteRoute` (`allowDirect` for the web app's direct edits) and for MCP through the tool table; don't hand-write a second direct-write path. `withTransaction` holds the per-repo write lock (ADR-P3) and advances `index-head` on the app's own commits.

Direct `fs.writeFile`, direct git CLI invocations, direct SQLite writes are all forbidden outside `core`. If a feature needs a capability the data-access library doesn't expose, *add it to `core`, write tests, then call it.*

**Documented exception — schema migrations under `core/migrations/`.** `withTransaction()` models a per-entity write boundary; a forward-only migration is a multi-entity sweep across the whole canonical store and does not fit. Migration files are allowed direct `fs`/`git` access inside `core/migrations/` provided they:
1. Capture pre-migration HEAD and `git reset --hard` on any error (atomic-on-failure).
2. End with a single `git commit` containing a structured reasoning note (atomic-on-success).
3. Emit a fidelity report at `reports/migrations/<id>.md` listing every change.
4. Are idempotent — re-running on already-migrated data is a no-op.
Story 13.2's `2026-05-18-attachments-as-entities.ts` is the canonical reference implementation.

```ts
// ✅ CORRECT
import { withTransaction } from '@otlet/core';
const result = await withTransaction(async (tx) => {
  const id = newSourceId();
  await tx.writeEntity('source', id, args);
  return { id, status: 'staged' as const };
}, { requestId, provenance: { kind: 'human' }, operation: 'create_source' });

// ❌ NEVER DO THIS
import { writeFileSync } from 'node:fs';
writeFileSync(`./people/${id}.md`, content);
```

The schema-validation layer is the canary: code that bypasses `core/withTransaction()` will produce schema-invalid markdown that fails the next index rebuild.

### 2. AI Provenance Validation — Fail Closed

Every MCP write tool requires `model`, `version`, `prompt_template_id`. **If any is absent, fail with a Problem-Details `validation` error.** Do not invent defaults. Do not "just this once" let it through.

### 3. ULIDs with Type Prefix Always; Display Labels Never

Every entity reference uses `<TYPE>-<ULID>` (e.g., `P-01HX5K3J9P0E2VKQ8M2NWNZA0X`). Never `[[person:Otto Reppot]]`. Display labels live in entity frontmatter; references use stable IDs. Even within type-known contexts (e.g., the `people/` directory), file names include the prefix.

### 4. `snake_case` at Every Data Boundary

YAML frontmatter, JSON API fields, MCP tool args — all `snake_case`. JS variables in code remain `camelCase` (per TypeScript convention). The translation happens at the parser/serializer boundary in `core`, not in route handlers or components.

### 5. Atomic Commits at the Logical-Operation Boundary

A user action or AI write that touches three files commits as **one** git commit. Never per-file. The commit message includes `request_id` (ULID), `batch_id` when applicable, `provenance`, and a reasoning note. The commit message format is structured:

```
<op>(<scope>): <summary>

request_id: 01HX...
batch_id: batch-2026-09-15-...
provenance: agent:claude-sonnet-4-7@2026-04-30/research-v1
reasoning: <human or AI reasoning note>
```

### 6. Conservative Surety Defaults for AI Evidence

AI-originated Evidence defaults to `surety: medium`. *Never higher* unless the AI explicitly specifies — in which case, the explicit value still passes through `withTransaction()` and is validated. **AI never auto-promotes Evidence to Conclusion.** Conclusion promotion requires an explicit human action through the web UI or a user-driven approval call.

### 7. No Silent Autocorrect

Any system-driven normalization that *changes* user-entered data must produce a *staged write* the user reviews — not a direct mutation. Pure-display formatting (rendering `1850-01-15` as `15 January 1850` in the UI) is fine without staging. But persisted normalization always stages.

### 8. Idempotency on Retry via ULID `request_id`

Every MCP/HTTP write checks the `request_id` against the `processed_requests` table in SQLite (bounded at last 10,000). Duplicate request_ids are a no-op that returns the original response. **Never** allow a retried write to apply twice.

### 9. No Telemetry, Ever

No outbound HTTP calls except git sync with the user's remote and the user's own blob store. **Sentry is forbidden.** "Anonymous error reporting" is forbidden. PostHog, Mixpanel, Datadog — all forbidden. The user reads logs in the terminal where they ran `pnpm start`.

### 10. Plain-Text + Git IS the Audit Trail

There is no separate audit log database. Don't be tempted to add one. Don't be tempted to write structured audit events to SQLite "for fast queries." `git log` with structured commit messages is the audit query interface. The git history is the audit log. NFR8 (readable in a text editor without ancestry_manager installed) is structurally guaranteed by this discipline.

---

## Recurring Anti-Patterns to Reject (concrete examples)

- **❌ Using `parse-gedcom` or another npm GEDCOM library.** We deliberately built a custom parser in `core/gedcom/parser-551.ts` for fidelity-report instrumentation. Don't suggest replacing it with a library.
- **❌ Wrapping success responses in `{data, error}` envelopes.** Successful operations return the resource directly. Errors use Problem Details. No envelope.
- **❌ Mocking git in tests.** Use real ephemeral git repos in tmpdirs.
- **❌ Adding CORS middleware "just in case."** Single origin (localhost, or the server container on the LAN).
- **❌ Serving share-link data through a normal route.** Share links use the share endpoints only, so the living filter can't be skipped.
- **❌ Pushing on every commit, rebasing, or force-pushing main.** Push follows the sync rules above.
- **❌ Per-file git commits during a multi-file operation.** Atomic at the logical-operation boundary.
- **❌ Storing display labels in cross-references.** `[[person:Otto Reppot]]` is invalid. Use `[[person:P-01HX...]]`.
- **❌ AI promoting its own Evidence to Conclusion.** Explicit human action required.
- **❌ Pulling AI provenance fields out of MCP tool args because "the test is annoying to write."** Fail closed; provenance is mandatory.
- **❌ Bypassing `core/withTransaction()` "just for this one read-modify-write."** The schema-validation canary will catch you next index rebuild.
- **❌ Adding Sentry, PostHog, or any analytics. Even "to help debugging."** Local Pino logs only.

---

## Cross-Cutting Concerns Already Resolved

These design problems have answers; don't reopen them:

- **Atomicity:** `core/withTransaction()` + git commit boundary.
- **Validation:** Ajv + JSON Schema 2020-12, run on every write through `core`.
- **Audit trail:** Structured git commit messages.
- **Idempotency:** ULID `request_id` + `processed_requests` SQLite table.
- **Smart defaults:** Encoded as data-access library invariants (typed input → `type: conclusion`; AI Evidence → `surety: medium`).
- **Visibility classifications:** `frontmatter-base.schema.json` `visibility` field, default `private`. Data-model-only in MVP; UI deferred to post-MVP year 1.
- **Schema-first sequencing:** Schema spec ships before any UI code (NFR9).
- **No-Anthropic-specific-assumptions:** MCP server targets the protocol, not Claude Desktop. Any MCP-capable AI client conforming to the pinned protocol version is valid.

---

## When You're Unsure

1. Check this file first.
2. Then check `architecture.md` (especially "Implementation Patterns & Consistency Rules" and "Cross-Cutting Implementation Strategies").
3. Then check `prd.md` (especially the FR catalog if scoping a capability).
4. If still unsure, ask the user. **Do not invent a pattern.** Inventing patterns that diverge from the architecture is the highest-risk drift.

If you find yourself wanting to violate a rule for "just this one case," the answer is **no**. Add the capability to `core` properly, write the test, then use it.

---

## Usage Guidelines

**For AI Agents:**

- Read this file *before* implementing any code in this project.
- Follow every rule exactly. When in doubt, prefer the more restrictive option.
- This file is auto-loaded as a persistent fact in BMad skill runs. You do not need to ask the user for it.
- If a rule conflicts with what the user is asking for, surface the conflict explicitly rather than silently picking one.

**For Humans:**

- Keep this file lean and focused on what agents will get wrong without an explicit reminder.
- Update when the technology stack changes (with an ADR), when a new architectural decision lands, or when a class of agent error recurs.
- Remove rules that become so obvious to current models they no longer add value. The goal is signal, not exhaustiveness.
- The architecture document is the source of design rationale. This file is the agent-facing distillation. Don't duplicate.

Last Updated: 2027-01-01 (Story 35.18: stack, paths, CI, branch context, write pipeline and the Epic 35 policies brought in line with the code)
