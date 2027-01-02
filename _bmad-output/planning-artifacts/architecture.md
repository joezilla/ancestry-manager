---
stepsCompleted: ['step-01-init', 'step-02-context', 'step-03-starter', 'step-04-decisions', 'step-05-patterns', 'step-06-structure', 'step-07-validation', 'step-08-complete', 'step-01b-continue-extend-attachments']
status: complete
completedAt: '2026-05-10'
lastEdited: '2026-05-18'
editHistory:
  - date: '2026-05-18'
    mode: 'targeted-extend'
    changes: 'Folded findings from technical-non-image-attachments-research-2026-05-18.md and PRD edits (FR16a-e, FR32a, FR54a, NFR15a-c, NFR29a-b) into the architecture. (1) Added "Attachment entity & multi-format file storage" decision section under Data Architecture: AT-<ULID> prefix, attachments[] reference array shape, on-disk per-format subdirs, validation pipeline, library selections (react-pdf, unpdf, fluent-ffmpeg, file-type), three-phase rollout, migration story. (2) Renamed Artifact ID prefix from A- to AR- to free A- prefix space; documented as a bundled migration step. (3) Added new AT- row to stable ID table with collision-rename note. (4) Updated canonical-store + private-data-repo directory trees with attachment-records/ entity dir + per-format attachments/<kind>/ subdirs. (5) Refined attach_to_entity MCP tool signature (now references attachment_id by stable ID, not inline binary); added create_attachment, download_to_attachment, find_unreferenced_attachments tools. (6) Added Cross-Cutting Strategies subsections: upload validation pipeline (4 layers) and orphan-attachment cleanup discipline. (7) Updated Decision-by-Requirement Matrix FR15-24 row.'
    inputResearch: '_bmad-output/planning-artifacts/research/technical-non-image-attachments-research-2026-05-18.md'
    inputPRD: '_bmad-output/planning-artifacts/prd.md (edited same day with FR/NFR additions for attachments)'
    inputValidationReport: '_bmad-output/planning-artifacts/validation-report-prd-2026-05-18.md'
inputDocuments:
  - _bmad-output/planning-artifacts/prd.md
  - _bmad-output/planning-artifacts/product-brief-ancestry_manager.md
  - _bmad-output/planning-artifacts/product-brief-ancestry_manager-distillate.md
  - _bmad-output/brainstorming/brainstorming-session-2026-05-10-1013.md
  - _bmad-output/planning-artifacts/research/technical-non-image-attachments-research-2026-05-18.md
documentCounts:
  prd: 1
  brief: 2
  brainstorming: 1
  ux: 0
  research: 1
  projectDocs: 0
  projectContext: 0
workflowType: 'architecture'
project_name: 'ancestry_manager'
user_name: 'Mreppot'
date: '2026-05-10'
---

# Architecture Decision Document

_This document builds collaboratively through step-by-step discovery. Sections are appended as we work through each architectural decision together._

## Project Context Analysis

### Requirements Overview

**Functional Requirements (70 FRs, 8 capability areas):**

The PRD defines an unusually broad capability surface for what is, on the surface, a single-user personal-archive web app. The architectural implications cluster into three distinct technical domains that share one process:

1. **Canonical-store-on-disk** (FR1–7, FR8–14, FR54–63): Plain-text markdown files with YAML frontmatter, one file per entity, git-versioned, with stable opaque IDs that survive renames/merges forever. Files are truth; the derived index is disposable. Git itself is the audit trail — no separate audit log layer.

2. **Web application** (FR15–38, FR64–70): React + MUI SPA reading/writing the canonical store via a JSON API. Region annotation on scans, universal inbox with bulk drag-drop, smart groups, backlinks (including tag-match), light dashboard, visibility-classifications-in-data-model. Single-page, localhost-only, offline-functional.

3. **MCP server for AI peers** (FR39–53): Co-resident in the same Node process as the web app, sharing the same data-access library. Exposes read/query/search and a meaningful CRUD surface for staged writes — every write surfaces in the web UI's review queue with full AI provenance (model + version + date + prompt template) before commit. Bulk operations + bulk review queue UX are *production-grade by v0.5*, not v1.0.

**Non-Functional Requirements (29 NFRs, 4 areas):**

- **Performance** (NFR1–7): Specific p95 targets at 5,000-entity corpus. Page open ≤200ms, full-text search ≤500ms, GEDCOM import ≤5min, bulk review queue load 500 items ≤2s. Targets are scoped to the user's actual archive size, not arbitrary benchmarks.
- **Reliability & Long-term Durability** (NFR8–15): The signature NFR cluster. Files readable by any text editor without ancestry_manager installed. Schema spec sufficient for an independent re-implementation. Atomic git commits. Restore-tested encrypted backup. Stable IDs unique forever. Fully offline-functional.
- **Security & Privacy** (NFR16–22): Minimal-but-real. Localhost-only, AES-256-GCM backup, TLS for git push, zero telemetry, data sovereignty, per-entity visibility classifications representable in data model.
- **Integration & Interchange** (NFR23–29): MCP protocol pinning, machine-readable tool definitions, no Anthropic-specific capability assumptions, GEDCOM 5.5.1 import + GEDCOM 7 export conformance, standard git only, widely-adopted formats only.

### Scale & Complexity

- **Project complexity:** Medium-high.
  - The PRD-rated medium complexity reflects scope and timeline. Architecturally, three of the eight capability areas (canonical storage + evidence model, MCP/AI-peer, audit/durability) have deep modeling work that compounds across the rest.
  - Three co-resident technical domains in one Node process.
  - Plain-text-canonical + derived-index-disposable hybrid is non-trivial to keep coherent.
  - Bulk review queue UX is non-standard.
  - Staging + atomic commits + idempotency + provenance is real distributed-systems discipline applied at single-process scale.
- **Primary technical domain:** Full-stack TypeScript — Node backend (HTTP API + MCP server, co-resident), React + MUI SPA frontend, plain-text + git canonical store with derived index.
- **Estimated architectural components:**
  - Data-access library (the single point of read/write to canonical store + index — most-shared component)
  - Canonical-store layer (file I/O + YAML frontmatter parser + atomic git operations)
  - Schema validation layer (GEDCOM-7-superset native schema)
  - Derived index (SQLite or DuckDB — choice deferred to step 4+)
  - HTTP API surface (web UI's JSON API)
  - MCP server (tool definitions + handlers)
  - Staging area (where AI-peer writes live before commit)
  - Review queue logic (single + bulk)
  - GEDCOM 5.5.1 parser/emitter + fidelity report generator
  - GEDCOM 7 emitter
  - Encrypted backup engine
  - React + MUI SPA (multiple feature areas)

### Technical Constraints & Dependencies

**Hard constraints from PRD:**

- Node + TypeScript backend (FR-implied; brief explicit)
- React + Material UI frontend, single-page application (FR64; brief explicit)
- Plain-text markdown as canonical store (FR1)
- YAML frontmatter for structured metadata (NFR29)
- Git for versioning + audit trail (FR4, FR54, NFR11, NFR28 — *standard git only*, no custom extensions or transports; only `refs/heads/*` and `refs/tags/*` persist, ADR-P6)
- MCP server co-resident with web app, sharing data-access library (FR39)
- localhost-only network binding in MVP (FR65, NFR16)
- Offline-functional in MVP — only outbound call is user-initiated git push (FR66, NFR15, NFR18)
- FOSS-only dependencies (brief; carried into PRD by absence of commercial-SaaS-allowed clauses)
- No telemetry / analytics / tracking (NFR19)
- AES-256-GCM (or equivalent) for encrypted backup with passphrase-derived key via current-best-practice KDF (NFR17)

**Open architectural decisions deferred to this workflow (PRD names them):**

- Derived index choice: SQLite vs DuckDB vs in-memory
- Ancestry-hosted source-image strategy: full local duplicate (A) / hybrid link (B) / live federation (C) / selective-local-pull via AI peer (A')
- MCP tool surface design: which CRUD ops, query verbs, search ops, batch operations, staging UX
- Schema spec format: JSON Schema, ADR-style, or other
- License selection: MIT vs Apache 2.0
- Build tooling specifics (Vite or alternative)
- Directory layout for canonical store (per-entity-type folders, ID sharding, etc.)
- Inline citation syntax and YAML frontmatter schema details
- Where staged AI-peer writes live (separate directory, separate database, in-memory + persisted snapshots, etc.) — this is load-bearing for crash-safety and idempotency

### Cross-Cutting Concerns

These will affect multiple components and need consistent handling:

- **Atomicity.** Every logical operation that touches multiple files must commit as one git commit. The git index is the transaction boundary.
- **Validation.** Every write — web UI or MCP — flows through the same schema-validation layer in the data-access library. Surety enums, provenance field presence, stable-ID cross-reference resolution.
- **Audit trail.** Every commit message is structured to encode origin (human / AI peer + which model + version + date + prompt template + batch ID where applicable) and reasoning note where applicable. Git log itself is the audit query interface.
- **Idempotency on retry.** AI-peer writes carry a request ID or content-hash. Re-applying an already-applied staged write is a no-op.
- **Smart defaults.** Typed user input defaults to "Conclusion with attached Source." AI-originated Evidence defaults to conservative surety. Promotion to Conclusion is always explicit.
- **No silent autocorrect.** Every change to user-entered data surfaces before commit, including any system-driven normalization (date parsing, place reconciliation, etc.).
- **Visibility classifications.** Per-entity visibility (private / family-only / public) is representable in the data model from MVP day one, even though the web UI does not surface it.
- **Schema-first.** The GEDCOM-7-superset schema is published as a written spec to the open-source repo *before* any UI code ships. This means the schema-validation layer ships in v0.1, and the canonical-store layer + schema are both validated in v0.1's two-path acceptance gate.
- **No-Anthropic-specific-assumptions.** The MCP server targets "any MCP-capable AI client" — no hard-coded references to Claude Desktop, Computer Use, or specific model identifiers.

### Architectural Decisions Already Locked by the PRD

For traceability, these are decisions the PRD has already made — we will not re-open them in architecture, only translate them into specific implementation patterns:

- Plain-text + git canonical store (vs database-of-record)
- One Node + TypeScript process for both web app + MCP server (vs separate services)
- React + Material UI single-page application (vs MPA, vs other UI framework)
- Local MCP only in MVP, remote MCP post-MVP
- No authentication in MVP (localhost trust); per-entity visibility classifications in data model nonetheless
- v0.1 acceptance is two-path (GEDCOM round-trip + AI-peer browser extraction proof) — both must clear before v0.5 work begins
- MCP write-quality is production-grade by v0.5 (not v1.0)
- Open-source from day 1; private data in a separate repository

## Starter Template Evaluation

### Primary Technology Domain

Full-stack TypeScript with three co-resident sub-domains:

1. Node + TypeScript backend (HTTP API + MCP server in one process)
2. React + Material UI single-page application
3. Plain-text + git canonical store with derived index

No off-the-shelf fullstack starter (Next.js, T3, RedwoodJS, Blitz, Remix) matches this topology. Standard fullstack starters assume frontend and backend share a request lifecycle (server-rendered or API-routes-driven); ancestry_manager's backend hosts both an HTTP/JSON API for the SPA *and* a co-resident MCP server speaking stdio or local-socket transport, which has no fullstack-framework analogue.

### Starter Options Considered

**Fullstack frameworks (Next.js, T3, RedwoodJS, Blitz, Remix)** — rejected. None accommodate a co-resident MCP server in the same process. Adopting one would either force the MCP server into a separate process (violating the PRD's process-topology decision) or require fighting framework conventions to embed it.

**Vite + React + TypeScript template** (`npm create vite@latest -- --template react-ts`) — accepted for the SPA package only. Canonical scaffold for React + TS SPAs in 2026, with Vitest test runner natively integrated, fast HMR, and zero opinion about the backend. Pairs cleanly with Material UI.

**MCP server quickstarts (e.g., `@modelcontextprotocol/sdk` examples)** — accepted as reference only, not as a project bootstrap. The Anthropic SDK quickstarts assume an MCP-server-only project; ancestry_manager is an MCP-server-plus-much-more.

**pnpm workspaces monorepo** — accepted as the orchestration pattern. Low ceremony, content-addressable dependency store (saves disk space at scale), and the consensus 2026 starting point for small TypeScript monorepos before adding Turborepo's caching layer.

**Turborepo on top of pnpm workspaces** — *deliberately deferred*, not rejected. Add when build times start hurting (typical inflection point around 5+ packages). The MVP-horizon package count is exactly 4 — well inside the "pnpm workspaces alone is sufficient" zone.

### Selected Approach: pnpm-Workspaces Monorepo + Vite-Scaffolded SPA

**Rationale.** The product's co-resident-MCP-plus-web-app topology has no fullstack-framework analogue, so we bootstrap each component individually and bind them with pnpm workspaces. This:

- Preserves the PRD's single-process topology decision (FR39, NFR15)
- Keeps the schema package self-contained and publishable as a standalone artifact (NFR9 — schema spec must be sufficient for an independent re-implementation)
- Avoids fighting framework conventions
- Stays low-ceremony for a solo-developer cadence (8–12 hrs/week)
- Adds only one composition layer (pnpm workspaces) — no Turborepo, no Nx, no Lerna in MVP

**Initialization Commands (executed as the first implementation story):**

```bash
# Initialize monorepo
mkdir ancestry_manager && cd ancestry_manager
git init
pnpm init

# Configure pnpm workspaces (pnpm-workspace.yaml lists ./packages/*)
echo "packages:\n  - 'packages/*'" > pnpm-workspace.yaml

# Scaffold the React + MUI SPA package
pnpm create vite@latest packages/web -- --template react-ts
cd packages/web
pnpm add @mui/material @emotion/react @emotion/styled
cd ../..

# Bootstrap the schema package (hand-rolled, no scaffold)
mkdir -p packages/schema/src
# (initial GEDCOM-7-superset schema spec authored as a v0.1 deliverable here)

# Bootstrap the data-access core package (hand-rolled, no scaffold)
mkdir -p packages/core/src

# Bootstrap the server package (hand-rolled, no scaffold)
mkdir -p packages/server/src
cd packages/server
pnpm add @modelcontextprotocol/sdk
# (Add HTTP framework choice — Express/Fastify/Hono — as a step-04 decision)
```

### Architectural Decisions Provided by the Selected Approach

**Language & Runtime**

- TypeScript across all packages (strict mode)
- Node.js for backend; latest LTS at v0.1 ship
- Single root `tsconfig.base.json` with per-package `tsconfig.json` extending it

**Package Structure (4 workspaces)**

- `packages/schema` — GEDCOM-7-superset native schema specification + machine-readable JSON Schema files. Published to public repo as v0.1 deliverable before any UI code (NFR9, FR7).
- `packages/core` — data-access library: canonical-store I/O (markdown + YAML frontmatter), schema validation, atomic git operations, derived-index read/write, staging-area management. Single point of read/write for the canonical store. Used by both server and tests.
- `packages/server` — Node + TypeScript. Hosts both the HTTP/JSON API for the web UI and the co-resident MCP server (`@modelcontextprotocol/sdk`). Depends on `core`.
- `packages/web` — React 19 + Material UI v9 single-page application, built with Vite. Calls the server's HTTP/JSON API. Built artifacts served as static assets by the server package in production.

**Package Manager**

- pnpm (chosen over npm/yarn for content-addressable dependency store and monorepo ergonomics)
- pnpm workspaces only — no Turborepo, no Nx, no Lerna in MVP

**Build Tooling**

- Vite for the SPA package (default from create-vite scaffold)
- `tsc` in build mode for the server, core, and schema packages
- TypeScript project references between packages for fast incremental builds
- Node natively executes the server package (no separate transpiler); tsconfig outputs to `dist/` per package

**Testing Framework**

- Vitest across all packages (native to Vite; works fine for non-Vite packages too via `vitest.config.ts`)
- Decision deferred to step 4+: integration test approach for git-touching code (real git repo in tmp dir vs. mocked git operations)

**Linting & Formatting**

- ESLint + Prettier with shared root config; single source of truth for rules across all four packages
- `typescript-eslint` for type-aware linting

**Code Organization (within each package)**

- `packages/<name>/src/` — source
- `packages/<name>/dist/` — TypeScript build output (gitignored)
- `packages/<name>/package.json` — own dependencies + scripts
- `packages/<name>/tsconfig.json` — extends root `tsconfig.base.json`

**Repository Topology (per PRD FR63, NFR20)**

- Public GitHub repository: this monorepo (application code, schema spec, MCP tool definitions)
- Separate **private** GitHub repository: the user's actual genealogical data (the canonical store). Configured at runtime via a config file in the user's data repo.

### Pinned Versions (verified May 2026)

*As built (2027-01-01): Node 24 (`.nvmrc`, `engines >=24`), pnpm 9.15.9, TypeScript ^5.9, `@modelcontextprotocol/sdk` ^1.32, React ^19.3, `@mui/material` ^9.6, Vite ^8.4, Vitest ^5.1, Fastify ^5.12, pino ^9.14. The package.json files are the source of truth; `_bmad-output/project-context.md` keeps the full list. The table below is the May 2026 plan.*

| Component | Version | Notes |
|---|---|---|
| `@modelcontextprotocol/sdk` | `^1.29.0` | v1.x line; v2 anticipated Q1 2026 but not yet stable |
| React | `19.x` | Latest stable; required by current MUI |
| `@mui/material` | `^9.0.0` | Latest stable, React 19 compatible |
| `@emotion/react`, `@emotion/styled` | latest | MUI styling peer dependencies |
| Vite | latest | Pulled by `npm create vite@latest` |
| Vitest | latest | Pulled by Vite scaffold |
| TypeScript | `^5.x` | Latest stable |
| pnpm | `^9.x` | Latest stable |
| Node.js | LTS | Pinned at v0.1 ship |

Deferred to step 4+:

- HTTP framework for the server package (Express vs Fastify vs Hono — to be chosen with the data-access library design)
- Derived index choice (SQLite vs DuckDB vs in-memory)
- Encryption library for backup snapshots (NFR17 — AES-256-GCM with passphrase-derived key)

**Note:** Project bootstrap using these initialization commands should be the first v0.1 implementation story, executed *after* the GEDCOM-7-superset schema spec is authored as a v0.1 deliverable in `packages/schema`.

## Core Architectural Decisions

### Decision Priority Analysis

**Critical Decisions (block v0.1 implementation):**

- Canonical-store directory layout
- YAML frontmatter shape (high-level; detail in schema spec)
- Stable ID generation strategy
- Inline citation syntax
- Schema spec format
- HTTP framework for the server package
- MCP transport choice
- Where staged AI-peer writes live
- Idempotency strategy for MCP writes
- Atomic commit strategy

**Important Decisions (shape architecture significantly):**

- Derived index choice (PRD-named open question)
- Ancestry-hosted source-image strategy (PRD-named open question)
- Frontend state-management + routing + forms libraries
- Region-annotation library
- Encryption library + KDF for backup snapshots
- GEDCOM 5.5.1 parser approach
- Markdown frontmatter parser library

**Deferred / Post-MVP:**

- Remote MCP transport (true remote, reachable from other devices)
- Authentication/authorization (introduced with year-1 share links)
- CI/CD pipeline (no CI in MVP)
- Observability stack (no telemetry per NFR19; debugging is local logs)

---

### Data Architecture

#### Canonical-store directory layout

**Decision:** Flat directories per entity type, no ID-prefix sharding in MVP.

```
<data-repo>/
├── people/         (P-<ULID>.md)
├── sources/        (S-<ULID>.md)
├── places/         (PL-<ULID>.md)
├── artifacts/      (AR-<ULID>.md)        (custody-chained heirlooms)
├── attachment-records/  (AT-<ULID>.md)   (first-class Attachment entity files)
├── events/         (E-<ULID>.md)
├── inbox/          (untriaged Source files + attached scans)
├── staging/        (AI-peer staged writes, git-tracked — see below)
├── attachments/    (binary files, per-format subdirs — see Attachment-entity decision)
├── .ancestry-manager.toml   (runtime config)
└── .git/
```

**Rationale.** At MVP-horizon corpus (≤5,000 entities), flat directories are simpler. ID-prefix sharding can be added later without breaking stable IDs (NFR13) — IDs are opaque and don't encode location. Premature sharding adds complexity for no benefit at MVP scale.

**Trade-off.** Git's own object store handles file-count efficiency (it hashes-and-shards internally). The user-visible directories stay human-browsable.

**Affects:** FR1, FR2, NFR8, NFR10.

#### YAML frontmatter shape (universal across entity types)

**Decision:** Every entity file begins with this minimum frontmatter; per-type extensions are defined in the schema spec.

```yaml
---
id: P-01HX5K3J9P0E2VKQ8M2NWNZA0X
type: person
schema_version: 1
created: 2026-05-10T14:30:00Z
created_by: human                         # or "agent:claude-sonnet-4-7@2026-04-30/research-v1"
updated: 2026-05-10T14:30:00Z
updated_by: human
visibility: private                       # private | family-only | public (FR68)
# (per-type fields — names, dates, custody chain, etc. — defined in schema spec)
---
```

**Rationale.** Minimum shape captures the universal cross-cutting concerns (stable ID, type, schema version for migrations, atomic-commit-safe timestamps, visibility classification per FR68, audit-trail provenance). The GEDCOM-7-superset native schema specification (v0.1 deliverable per FR7, NFR9) defines per-type extensions.

**Affects:** FR2, FR3, FR4, FR54, FR68, NFR9, NFR13, NFR29.

#### Stable ID generation

**Decision:** Type-prefixed ULID. Format: `<TYPE>-<ULID>`.

| Type | Prefix | Example |
|---|---|---|
| Person | `P-` | `P-01HX5K3J9P0E2VKQ8M2NWNZA0X` |
| Source | `S-` | `S-01HX5K3J9P0E2VKQ8M2NWNZA1Y` |
| Artifact | `AR-` | `AR-01HX5K3J9P0E2VKQ8M2NWNZA2Z` (custody-chained heirloom) |
| Attachment | `AT-` | `AT-01HX5K3J9P0E2VKQ8M2NWNZA5U` (first-class file-attachment entity) |
| Place | `PL-` | `PL-01HX5K3J9P0E2VKQ8M2NWNZA3W` |
| Event | `E-` | `E-01HX5K3J9P0E2VKQ8M2NWNZA4V` |

**Note on prefix collision.** The 2026-05-18 attachment-architecture edit pass introduced the `Attachment` entity and renamed the `Artifact` prefix from `A-` to `AR-` to avoid collision. Pre-2026-05-18 Artifact IDs (`A-<ULID>`) must migrate to `AR-<ULID>` *(superseded by Story 35.5, see the as-built note below: `A-` ids stay valid and are never renamed)* as part of the schema migration that introduces Attachments — bundled into a single forward-only migration in `packages/core/src/migrations/`. The original brainstorming-session-2026-05-10 used `A-` for Artifact; this rename is the only break-glass move in the attachment work and is contained inside the migration boundary.

**As built (Story 35.5, 2027-01-01).** The id generators kept minting `A-` after the 13.2 migration (`create_artifact` and the web's create dialog), so real archives hold artifacts with both prefixes. New artifacts now get `AR-`; `A-` stays a valid artifact prefix permanently (NFR13: ids never change) and no file is renamed. Code maps artifact ids through `ARTIFACT_ID_PREFIXES` / `isArtifactId` / `entityTypeFromPrefix` in `packages/core/src/ids/`, never `ID_PREFIXES.artifact` alone. `pnpm artifacts:prefix-check --repo <data repo>` counts both (read-only).

**Rationale.**

- **Collision-safe across writers.** Multi-user collaborative editing is post-MVP year 1–2 per the PRD; ULIDs ensure no migration is needed when that ships. Writers in different replicas never collide.
- **Time-ordered.** ULIDs are lexically sortable by creation time (Crockford-base32 encoding of timestamp in the high bits). A backlink list, a person directory, a query result is naturally chronological without an extra `created_at` sort.
- **Crockford-base32.** Case-insensitive, avoids ambiguous characters (`I`/`1`, `O`/`0`), URL-safe.
- **No counter-in-state-file.** Removes a single-writer-shaped artifact from the architecture; the data repo no longer needs a writable counter to coordinate ID assignment.
- **No information leakage.** A ULID does not reveal entity count or insertion order across the archive boundary the way a sequential ID would.

**Trade-off accepted:** less human-friendly than `P-0241`. Mitigation: the web UI surfaces a *display label* (e.g., "Otto Reppot (1857–1908)") on every entity reference, so the raw ULID is rarely seen by the user. Inline citation syntax stays the same: `[[person:P-01HX5K3J9P0...]]`.

**ULID library.** `ulid@^2.x` (npm). Lightweight, no native dependencies. Generation is deterministic given the timestamp + random bits; collision-resistance per the ULID spec is `2^80` per millisecond per machine, more than sufficient.

**Migration note.** ULIDs are opaque from day 1 — if we ever swap to UUIDv7 or another time-sortable identifier, the migration is a mechanical rewrite of every ID in the canonical store and a git commit. Stable-ID-survives-forever (NFR13) is satisfied either way.

**Affects:** FR2, FR3, NFR13.

#### Inline citation syntax

**Decision:** Wiki-style double-bracket links with type-qualified prefix: `[[source:S-<ULID>]]`, `[[person:P-<ULID>]]`, `[[artifact:AR-<ULID>]]`, `[[place:PL-<ULID>]]`. Optional display alias: `[[source:S-<ULID>|the 1900 census]]`.

**Rationale.** Matches the brainstorm's named convention; parseable with a simple regex; resolves stable-ID-stable across renames; supports backlink indexing via simple grep/index pass.

**Affects:** FR36, FR37 (backlinks).

#### Schema spec format

**Decision:** **JSON Schema 2020-12 + a written narrative spec in markdown.** Both ship in `packages/schema/` and are part of the v0.1 published artifacts.

- `packages/schema/spec/SPEC.md` — narrative specification (the *why*, invariants, edge cases, reasoning model)
- `packages/schema/spec/json-schema/<entity>.schema.json` — machine-readable validation schemas, one per entity type
- TypeScript types generated from JSON Schema via `json-schema-to-typescript` and committed to `packages/core/src/types/` for IDE/build-time use

**Rationale.** JSON Schema is the most-adopted schema format in 2026, has mature TS-type generation, and is directly machine-validatable in the data-access library. The narrative spec satisfies NFR9's "sufficient for an independent re-implementation" clause — JSON Schema alone does not explain the *why*.

**Affects:** FR7, FR8, FR9, FR10, FR11, FR12, FR14, NFR9.

#### Derived index choice

**Decision:** **SQLite via `better-sqlite3` with FTS5 extension.**

**Rationale.**

- SQLite is the obvious 2026 default for local single-user durable apps — zero-config, file-based, embedded, ACID.
- FTS5 covers FR33 (full-text search) natively with a battle-tested indexer.
- `better-sqlite3` is faster than the Node 22+ built-in `node:sqlite` module (still flagged experimental in Node 22 LTS), more mature, and synchronous — which matches our atomic-commit pattern (we want index updates to happen *with* the file write, not after an async promise).
- DuckDB is excellent for analytical/columnar workloads but overkill for our transactional + FTS needs and adds a heavier native dependency.
- In-memory is fine for sub-1k entities but would fail NFR1 (cold-start ≤5s) at MVP-horizon corpus due to rebuild-from-files time.

**Trade-off.** Native module compilation (`better-sqlite3` builds a C++ binding). Adds an install-time complication on uncommon platforms but is trivial on macOS/Linux/Windows.

**Pinned version (May 2026):** `better-sqlite3@^11.x` (latest stable). *(As built 2027-01-01: `^13.2`, see project-context.md.)*

**Affects:** FR5, FR6, FR33, FR34, FR36, NFR1, NFR2, NFR3, NFR4.

#### Where staged AI-peer writes live

**Decision:** **Hybrid — staging dir git-tracked + SQLite index for review-queue UX.**

Each staged AI-peer write is a file in `staging/<batch-id>/<request-id>.md` with proposed-change content + AI provenance + status frontmatter:

```yaml
---
request_id: 01HXFK...
batch_id: batch-2026-09-15-reppots-source-recovery
status: proposed                          # proposed | approved | rejected
proposed_by: agent:claude-sonnet-4-7@2026-04-30/research-v1
proposed_at: 2026-09-15T14:30:00Z
target_entity: P-01HX5K3J9P0E2VKQ8M2NWNZA0X
operation: create_evidence                # MCP tool name
human_decision: null                      # filled on approve/reject
human_reasoning: null
---
```

On approval: the proposed change is applied to the canonical store in a git commit; the staging file is marked `status: approved` and committed in the same operation. On rejection: the staging file is marked `status: rejected` with a reasoning note in a separate commit.

The SQLite index has a `staged_writes` table mirroring metadata for fast review-queue queries (filter by batch ID, surety, status, target entity).

**Rationale.** Hybrid satisfies four properties at once:

1. **Audit trail of rejected writes** — git log shows what was proposed and rejected, with reasoning. Critical for AI-peer accountability.
2. **Restart-safe** — staged writes survive crashes; on restart, the index rebuilds from `staging/`.
3. **Idempotency** — duplicate request IDs are a no-op (the file already exists).
4. **Fast review queue** — SQLite handles the list/filter UX at performance targets (NFR7: 500 items in ≤2s).

**Trade-off.** Git history grows with rejected writes. Acceptable: review-queue churn is bounded by user-driven approve/reject decisions, not automated.

**Affects:** FR42, FR45, FR46, FR47, FR48, FR49, FR50, FR51, FR53.

#### Ancestry-hosted source-image strategy

**Decision:** **(B) hybrid link as default + (A') selective-local-pull on demand via AI-peer MCP tool.**

GEDCOM 5.5.1 import: hosted images stay as URL references in Source frontmatter (`external_image_url:`). AI-peer can later pull-local for any Source via an MCP tool `download_source_image`, copying the binary into `attachments/` and updating the Source's frontmatter to point local.

**Rationale.** Bulk-rehost-on-import (option A) is wasteful — many Ancestry hosted images are low-priority. Pure-link-only (option B) leaves the archive non-self-contained when Ancestry goes down or the user's subscription lapses. Live federation (option C) builds a hard runtime dependency on Ancestry's web UI, which the PRD explicitly rejects. Hybrid gives the user control: pull-local what matters, link-only the rest, with the option to bulk-pull-all-local as a single AI-peer batch later.

**Affects:** FR16, FR29, FR41, FR56, NFR15, NFR21.

#### GEDCOM 5.5.1 parser approach

**Decision:** **Build a minimal custom parser in `packages/core/src/gedcom/`.**

**Rationale.** Available npm libraries (`parse-gedcom`, `gedcom-js`, etc.) have inconsistent maintenance status and inconsistent fidelity-reporting discipline. The PRD's FR30 (structured field-by-field fidelity report listing every record landed/dropped/transformed) requires fine-grained parser instrumentation that off-the-shelf libraries do not provide. The GEDCOM 5.5.1 grammar is small (~1,500 lines of spec for the fields we care about); a custom parser is achievable and produces exactly the fidelity report we need.

**Affects:** FR29, FR30, FR31.

#### Markdown frontmatter parser

**Decision:** **`gray-matter`** for parsing/serializing YAML frontmatter + markdown body.

**Rationale.** Battle-tested, simple, single-purpose, broad compatibility. Body content stays as raw markdown strings (no AST parsing in MVP — region annotations are handled at the image layer, not via markdown AST).

**Pinned version:** `gray-matter@^4.x`.

#### Attachment entity & multi-format file storage

**Added:** 2026-05-18 edit pass, folding research findings from `research/technical-non-image-attachments-research-2026-05-18.md` and committed in PRD FR16-FR16e, FR32a, FR54a, NFR15a-c, NFR29a-b.

**Decision:** **First-class `Attachment` entity (`AT-<ULID>`)** referenced by Source/Artifact/Person/Event via an `attachments[]` array of `{attachment_id, role?, caption?}`. Files live under `attachments/<kind>/` (per-format subdirectories). Schema-modeling alternatives — per-format scalar fields per entity, or generic `attachments[]` embedded in each parent's frontmatter — were rejected for the reasons documented in the research doc's Architectural Patterns section.

**`Attachment` entity frontmatter shape:**

```yaml
---
id: AT-01HX5K3J9P0E2VKQ8M2NWNZA5U
type: attachment
schema_version: 1
kind: doc                                 # img | doc | audio | video | text | gedcom | bin
mime: application/pdf
local_path: attachments/doc/01HX...-parish-001.pdf
sha256: 7e2a...d6f4                        # 64-char hex; integrity audit
size_bytes: 4823100
original_filename: parish-001.pdf
page_count: 12                             # doc-only
duration_seconds: null                     # audio/video-only
width_px: null                             # img-only
height_px: null
extracted_text_sha256: a1b2...c3d4         # joins to attachment_text FTS5 table
ingest_provenance:
  source: upload                           # upload | gedcom-import | path-b-extraction
  uploaded_at: 2026-05-18T14:30:00Z
  uploaded_by: human
created: 2026-05-18T14:30:00Z
created_by: human
updated: 2026-05-18T14:30:00Z
updated_by: human
visibility: private
---

# parish-001.pdf

(optional body: human-or-AI-authored notes about this attachment)
```

**Parent-entity reference shape (added to Source/Artifact/Person/Event):**

```yaml
attachments:
  - attachment_id: AT-01HX5K3J9P0E2VKQ8M2NWNZA5U
    role: primary_scan                     # primary_scan | supporting_scan | transcript |
                                            #   audio_clip | video_clip | gedcom_export |
                                            #   portrait | other
    caption: "Baptism register, page 1"
```

**Rationale (compressed; full case in research doc):**

- **Many-to-many naturally.** One parish-register scan referenced by 14 baptism Sources lives on disk once. Reference-count is queryable via the SQLite index.
- **Independent staging history per attachment.** AI-suggested transcript revisions, AI-extracted PDF text, human verification — all flow through the same review-queue + bulk-approve discipline that governs entity edits. Embedded-in-parent would force AI workflows to either bypass the queue (breaks AI-as-peer mechanism) or churn every parent on each attachment revision (breaks audit-trail clarity).
- **Clean GEDCOM-7 OBJE round-trip.** 1 Attachment ↔ 1 OBJE record. Grouping flows through cross-entity references, not invented at export time. Preserves the GEDCOM-7-superset commitment (NFR9, NFR27).
- **Aligns with existing first-class-entity pattern.** Mirrors the choice already made for Artifact (FR19), Place (FR22), Event.

**On-disk layout — per-format subdirectories (not content-addressable):**

```
attachments/
├── img/      jpg, png, heic, heif, tiff, webp
├── doc/      pdf
├── audio/    mp3, wav, m4a, ogg
├── video/    mp4, webm, mov
├── text/     txt, md, srt
├── gedcom/   ged, gedcom, gdz (GEDZip)
└── bin/      generic binary fallback
```

Files use `<ULID-prefix>-<sanitized-filename>.<ext>` naming (consistent with existing `attachments/img/` convention). Content-addressable layout (CAS) was evaluated and rejected — its hash-named files break NFR8 (canonical store readable in a text editor without `ancestry_manager` installed). SHA-256 is recorded in the Attachment frontmatter for integrity audit + future opportunistic dedup detection, not for naming.

**Per-kind size caps and validation** (cross-referenced from PRD NFR15a + NFR29a-b):

| Kind | Practical | Hard cap | MIME allowlist |
|---|---|---|---|
| `img` | 25 MB | 50 MB | image/jpeg, image/png, image/heic, image/heif, image/tiff, image/webp |
| `doc` | 25 MB | 100 MB | application/pdf |
| `audio` | 50 MB | 200 MB | audio/mpeg, audio/wav, audio/x-wav, audio/mp4, audio/ogg |
| `video` | 200 MB | 500 MB | video/mp4, video/webm, video/quicktime |
| `text` | 5 MB | 25 MB | text/plain, text/markdown, application/x-subrip |
| `gedcom` | 25 MB | 100 MB | text/vnd.familysearch.gedcom, application/gedcom+zip, application/zip |
| `bin` | 25 MB | 100 MB | application/octet-stream |

Validation layers (executed at the upload route in order):
1. Magic-byte content sniffing via `file-type` library — hard-reject on declared-vs-detected MIME mismatch.
2. Per-kind MIME allowlist lookup against the table above.
3. Per-kind size cap enforcement.
4. JSON Schema validation of the resulting Attachment entity on write.

`KIND_RULES` is exported from `packages/core/src/attachments/rules.ts` so both server (upload route + MCP tools) and web (modals) import the same authoritative table — no allowlist drift.

**Library selections** (deliberately excluded from PRD per its WHAT-not-HOW principle; specified here):

| Concern | Library | Pinned at v0.5 ship |
|---|---|---|
| PDF preview (web) | `react-pdf` (wraps `pdfjs-dist`) | `react-pdf@^9.x` + matching `pdfjs-dist` |
| PDF text extraction (server) | `unpdf` (modern; supersedes `pdf-parse`) | `unpdf@^2.x` |
| Audio/video metadata (optional) | system `ffprobe`, run with `execFile` (JSON output) | no npm package (Story 35.19 dropped the deprecated `fluent-ffmpeg`); ffprobe is a host-system dep documented in setup |
| Content-type sniffing | `file-type` | `file-type@^19.x` |
| Annotation (v2 — out of v0.5 scope) | `react-pdf-highlighter-plus` (PDF only; image annotation stays on Annotorious) | Deferred to v2 epic; not pinned at v0.5 |

Apache Tika was evaluated and rejected — its Node bridges require JDK 17 on the host, breaking the "single developer, `pnpm start`" local-first story.

**Three-phase rollout** (positioned within v0.5/v1.0 per PRD Project Scoping):

- **Phase 1 — Foundation (v0.5):** Attachment entity schema; `attachments/<kind>/` subdirs; `file-type` magic-byte sniff on upload; `create_attachment` + `attach_to_entity` ops with `_batch_id` chaining (closes orphan risk from `deferred-work.md:5-12`); migration script for legacy `image_local_path` / `attachment_id` / `portrait_attachment_id` fields.
- **Phase 2 — Preview + non-image kinds (v0.5):** `react-pdf` for PDF preview; HTML5 `<audio>`/`<video>` rendering; inline transcript text; `unpdf` server-side text extraction → `attachment_text` FTS5 virtual table; the system `ffprobe` binary run with `execFile` (optional, gated on the startup probe; Story 35.19 dropped `fluent-ffmpeg`) for audio/video metadata.
- **Phase 3 — GEDCOM + maintenance (v1.0):** OBJE round-trip; GEDZip support; `find_unreferenced_attachments` GC sweep; opportunistic dedup-detection (audit-only).

**Backwards compatibility / migration:** Existing `image_local_path`, `external_image_url`, `attachment_id`, `portrait_attachment_id` fields stay (deprecated) until the migration finishes. Forward-only migration in `packages/core/src/migrations/<date>-attachments-as-entities.ts` per the existing migration pattern. Readers prefer the new `attachments[]` reference when present, fall back to legacy fields when absent. Bundles the Artifact ID prefix rename (`A-` → `AR-`) so the cutover is a single migration step. *(Story 35.5: artifacts created after that migration may carry `A-`; those stay valid and are never renamed, and a re-run of the migration leaves them alone.)*

**Git-binary handling.** Stays inside the "no LFS, no submodules" constraint per `project-context.md`. Per-kind size caps (above) keep the data repo within git's comfortable range. Monitor total repo size; warn at 2 GB (NFR15b), stronger recommendation at 5 GB. `Attachment.local_path` indirection means a future external-store migration is a manifest update, not a redesign.

**Affects:** FR16, FR16a, FR16b, FR16c, FR16d, FR16e, FR17, FR19, FR32a, FR54a, NFR8, NFR9, NFR15a, NFR15b, NFR15c, NFR27, NFR29a, NFR29b.

---

### API & Communication Patterns

#### HTTP framework for the server package

**Decision:** **Fastify.**

**Rationale.**

- Battle-tested production framework with excellent TypeScript support.
- Built-in JSON Schema integration — pairs naturally with our schema-first approach.
- Fast (~3× Express); not as fast as Hono, but localhost-only means raw framework throughput is dominated by the SQLite + file I/O bottleneck, not the HTTP layer.
- Mature plugin ecosystem (CORS, static file serving, multipart uploads for inbox drag-drop, etc.).
- Hono's killer feature is edge-runtime support, which we don't need in MVP (NFR16: localhost-only).
- Express is the safe-but-old choice; Fastify is a strict upgrade for new projects.

**Pinned version:** `fastify@^5.x`.

**Affects:** FR64, FR65, FR67.

#### MCP transport

**Decision:** **Two supported transports:**

1. **stdio** (default for native run; matches Claude Desktop's local-server config conventions; minimum-friction for the primary user).
2. **Streamable HTTP** (required for Docker deployment; localhost-only port binding by default per NFR16 in native runs, the LAN in server mode with auth on per ADR-P5, with a network bind protected by a bearer token: 11.4's shared token in local mode, personal tokens in auth mode per ADR-P4; configured via `MCP_TRANSPORT=streamable-http` env var).

The MCP server's tool catalog and behavior are identical across both transports — only the byte-level transport differs. The Anthropic MCP TypeScript SDK supports both natively.

**Pinned version:** `@modelcontextprotocol/sdk@^1.29.0`.

**Affects:** FR39, NFR16, NFR23, NFR25.

#### MCP tool surface (high-level)

**Decision:** RPC-style tool catalog. Detailed signatures defined in the schema package's `mcp-tools/*.schema.json` and published as part of the v0.1 deliverables (NFR24).

**Read tools (v0.1):**

- `get_entity(id)` — fetch any entity by stable ID
- `query(filter)` — structured search over entities (by type, attribute, date range, surety)
- `search(text)` — full-text search via FTS5
- `list_staged_writes(filter)` — review queue inspection

**Write tools (v0.1, minimum surface for Path B extraction proof):**

- `create_source(...)` — propose a new Source entity
- `create_evidence(...)` — propose new Evidence on an existing entity
- `create_note(...)` — propose a Note attached to an entity
- `attach_to_entity(target_id, attachment_id, role?, caption?)` — propose attaching an existing Attachment to a target entity. *Updated 2026-05-18: now references an Attachment entity by stable ID instead of taking inline binary data; binary upload goes through the HTTP `upload_attachment` route (not MCP), which returns an `attachment_id` for use here.*

**Write tools (v0.5, scaled migration):**

- `start_batch(batch_id, description)` / `end_batch(batch_id)`
- `create_entity(type, ...)` — generic entity creation
- `update_entity(id, patch)` — propose updates
- `create_attachment(kind, mime, local_path, sha256, size_bytes, original_filename, ...)` — *Added 2026-05-18.* Stage a new Attachment entity referencing a file the HTTP upload route has already written to `attachments/<kind>/`. AI peer does NOT pass binary bytes through this tool; bytes travel through the HTTP side channel per MCP-side-channel pattern (cf. SEP-1306).
- `download_source_image(source_id, url)` — selective-local-pull (option A'). *Note 2026-05-18: superseded by the more general `download_to_attachment(url, kind?)` for non-image kinds; the original tool is preserved for backwards compatibility with v0.1 Path B paths.*
- `download_to_attachment(url, kind?)` — *Added 2026-05-18.* Generalized form of `download_source_image` for any attachment kind. AI peer fetches a URL, server detects kind via `file-type`, writes to `attachments/<kind>/`, returns `attachment_id`.
- `find_unreferenced_attachments(filter?)` — *Added 2026-05-18.* Read-only maintenance tool listing Attachment files on disk not referenced by any entity. Output drives the human-gated `delete_unreferenced_attachments(attachment_ids[])` deletion command (separate explicit operation).
- `approve_staged_write(request_id, edit?, reasoning)` — programmatically approve a staged write (rare; usually human-driven via UI)
- `reject_staged_write(request_id, reasoning)`

**Conventions:**

- All write tools return `{request_id, status: "staged"}` immediately.
- All write tools require AI-provenance fields in headers/metadata (FR43): `model`, `version`, `prompt_template_id`. Server-validated; the call fails if absent.
- AI-originated Evidence defaults to `surety: medium` unless the AI explicitly specifies a different level (FR44). Conclusions cannot be promoted by AI — a separate `propose_conclusion_promotion(evidence_id)` exists but the actual promotion requires human approval through the UI.

**Affects:** FR40, FR41, FR42, FR43, FR44, FR48, FR53, NFR23, NFR24, NFR25.

#### JSON API design (web UI)

**Decision:** RPC-style POST endpoints under `/api/`, mirroring MCP tool names where possible. JSON request/response. Same authoritative operations across MCP and HTTP — both surfaces call into the data-access library's same function set.

**Rationale.** Operations on the canonical store are inherently RPC-shaped (`create_source`, `approve_staged_write`, `commit_batch`). Forcing them into REST verbs creates impedance mismatch. Sharing operation names across HTTP and MCP keeps the two surfaces consistent.

**Affects:** FR39, FR45, FR46, FR47.

#### Error handling

**Decision:** **Problem Details for HTTP APIs (RFC 9457)** for both HTTP and MCP errors.

```json
{
  "type": "https://ancestry-manager.dev/errors/schema-validation",
  "title": "Schema validation failed",
  "status": 400,
  "detail": "Field 'surety' must be one of [negligible, low, medium, high, certain]; got 'maybe'",
  "instance": "request:01HX..."
}
```

**Affects:** Cross-cutting; touches FR42 (write validation), FR54 (audit trail of failed operations).

---

### Frontend Architecture

#### State management

**Decision:** **Zustand** for global client state + **TanStack Query** for server state.

**Rationale.** TanStack Query is non-negotiable for server-state caching, revalidation, and the auto-refresh-on-stage-arrival behavior (FR52). Zustand handles transient UI state (modal open/closed, selection in inbox, review-queue filters) with minimal ceremony. Redux Toolkit is more ceremony than this needs; useState/useContext doesn't scale to the review-queue + inbox + entity-editing surfaces.

**Pinned versions:** `zustand@^5.x`, `@tanstack/react-query@^5.x`.

#### Routing

**Decision:** **React Router v7** (file-based or data-API, application's choice in MVP).

**Rationale.** Mature, well-documented, broadest community support. TanStack Router has better type-safety but bumpier migration story; React Router is the boring-correct choice for solo-developer cadence.

**Pinned version:** `react-router@^7.x`.

#### Forms

**Decision:** **React Hook Form + Zod**. *(Superseded as built: forms are plain controlled MUI components with hand-written validation; neither library is a dependency. `zod` appears only in the server manifest, as a peer dependency of the MCP SDK; MCP tool argument schemas are plain JSON Schema fragments.)*

**Rationale.** Standard 2026 stack. Zod schemas can be derived from JSON Schema (the canonical schema source) using `json-schema-to-zod`, keeping form validation aligned with server validation.

**Pinned versions:** `react-hook-form@^7.x`, `zod@^3.x`.

#### Region annotation on scans

**Decision:** **Annotorious** (open-source BSD-3, native React support).

**Rationale.** Active maintenance, TypeScript + React-native support, BSD-3 license compatible with our OSS posture, covers the rectangle/polygon drawing primitives FR17 needs. The closest credible competitor (`react-image-annotate`) has slower update cadence.

**Pinned version:** `@annotorious/react@^3.x`.

**Affects:** FR17.

#### Bundle optimization

**Decision:** Vite defaults (Rollup-based production build, code splitting per route, dynamic imports for the MCP review queue and other medium-traffic pages). No additional bundler config in MVP.

*As built (Story 35.14):* every screen is loaded lazily through `packages/web/src/lazy-screen.ts` from `router.tsx` (the PDF viewer too); production builds ship no source maps unless `ROOTLINE_SOURCEMAP=1` (`vite.config.ts`); a Playwright check (`e2e/code-split.spec.ts`) guards the split.

---

### Authentication & Security

#### Authentication

**Decision:** **See ADR-P4 (v1.5).** Local mode (the default) still has no authentication: loopback bind and a single-user trust model, exactly as through v1.0. Auth mode (users, roles, sessions, personal tokens, share links, and the living-person filter enforced in core's read layer) is required for any network exposure of the REST API or the web app.

**History.** Through v1.0 there was no auth at all. FR65/NFR16 kept the app on localhost, and FR68 visibility classes were stored but not enforced. The design kept auth additive (Fastify hooks plus a permission check per operation), which is how ADR-P4 adds it.

#### Backup encryption

**Decision:** **AES-256-GCM via Node's built-in `node:crypto` module + Argon2id KDF via `argon2`.** *(Status 2027-01-01: **planned, not built** — Epic 10. Backup export/import (`core/src/backup/`) writes unencrypted bundles; there is no cipher code. Argon2id is in use for account passwords, through `@node-rs/argon2`, not the `argon2` package.)*

- Encryption: AES-256-GCM (authenticated encryption; 32-byte key, 12-byte IV, 16-byte authentication tag) — standard library, no third-party dependency.
- Key derivation: Argon2id with current-best-practice parameters (memory ≥ 64 MiB, iterations ≥ 3, parallelism ≥ 1 — RFC 9106 recommendations) via the `argon2` Node binding.
- Salt: 16 random bytes per backup, stored in the encrypted-file header.

**Rationale.** Built-in `crypto` is sufficient for AES-GCM; no node-forge or external library needed. Argon2id is the modern KDF gold standard (OWASP, RFC 9106, NIST SP 800-63B). The `argon2` package is the canonical Node binding.

**Pinned version:** `argon2@^0.40.x`.

**Affects:** NFR17.

---

### Infrastructure & Deployment

#### Run model

**Decision:** **Self-hosted, two supported deployment modes:**

1. **Native run (primary).** `pnpm dev` for development; `pnpm build && pnpm start` for production. The Fastify server runs as a user process; the MCP server uses **stdio transport** (Claude Desktop spawns it as a subprocess per its standard local-server config).

2. **Docker container: server mode (v1.5, ADR-P5).** One container on the owner's always-on server (Unraid first), reachable on the home network with **auth on**. Settings, state and the git checkout are three mounted volumes (`/config`, `/state`, `/data`), and the image holds only code. A first-run wizard configures a fresh install. The MCP server uses **Streamable HTTP** at `/mcp` with personal tokens. *(Until 2026-12-25 this read: "Docker, v1.0, port bound to `127.0.0.1`, `node:lts-alpine`". ADR-P5 replaces that: Debian-slim, the LAN with auth, three volumes.)*

**Rationale for two modes.**

Native run is the lowest-friction path for the primary user (solo developer on macOS) and matches the PRD's stdio-transport default. Docker is added because:

- It enables running on a home NAS / always-on small server without Node.js setup.
- It lets family members and the owner's own devices use one shared copy on the home network (v1.5).
- It survives machine migration cleanly: the volumes plus a rebuilt image.

**Trade-off:** Docker requires the MCP server to use HTTP transport because stdio doesn't cross the container boundary cleanly. The MCP TypeScript SDK supports Streamable HTTP natively, so this is configuration-only on both sides.

NFR16 holds: a network bind serves the web app and REST API only with auth on (ADR-P4), and server mode requires auth (ADR-P5 decision 2).

**Dockerfile and compose.** The reference is `docs/design/server-deployment-spec.md` §9; the files are `docker/Dockerfile` and `docker/docker-compose.yml` (Story 28.4). Base `node:24-trixie-slim` with git, openssh-client and tini; runs as `user: "99:100"`; volumes `/config`, `/state`, `/data` (and optionally `/blobs`); `stop_grace_period: 120s` in compose and `--stop-timeout 120` in the Unraid template (the bounded shutdown steps add up to about 87 s, server-deployment-spec §8); the image also installs `ffmpeg` for ffprobe (audio/video metadata); `HEALTHCHECK` runs `docker/healthcheck.mjs` against `/api/health` (start period 180 s).

**Phase placement.** Docker server mode is a **v1.5 deliverable** (Epic 28). It was originally planned for v1.0 (Story 11.3, now superseded by 28.4).

**Image registry.** *(Amended 2026-12-28, Story 28.8.)* GitHub Actions builds and smoke-tests the image and publishes it to GHCR (`ghcr.io/joezilla/ancestry-manager`; `:latest` from `main`, `:dev` from `dev`, `:sha-<commit>`), public along with the repository. Unraid installs it from a Docker template and updates with its own Update button. *(Until 2026-12-28: built on the owner's server from a git checkout; GHCR was deferred to Epic 30.)*

**Affects:** FR65, FR66, NFR15, NFR16, NFR23.

#### CI/CD

**Decision:** **None in MVP.** Local `pnpm test` + `pnpm build` is the gate. GitHub Actions for the public repo (lint + test on PR) is a nice-to-have to add when there's a second contributor — not MVP-blocking.

*Superseded (Story 28.8, 2026-12-28):* GitHub Actions (`.github/workflows/ci.yml`) runs install, `pnpm audit --prod`, build, typecheck, lint, Vitest and Playwright on every push and pull request; pushes to `dev`, `main` and `v*` tags also build, smoke-test and publish the image to GHCR. `main` changes only through a pull request with the `Test` check green. See `docs/operating/ci-cd.md`.

#### Observability

**Decision:** **Console logs only.** No telemetry (NFR19), no Sentry, no external monitoring. The user *is* the operator; he reads logs in the terminal where he ran `pnpm start`.

**Pinned version:** `pino@^9.x` for structured server logs (low-overhead, JSON-output, the de-facto Node logging library).

---

### Cross-Cutting Implementation Strategies

#### Atomic commit strategy

**Decision:** Every logical operation is wrapped in a `withTransaction()` helper in `packages/core` that:

1. Computes the set of files to write/modify
2. Writes them to disk (canonical store + staging dir if applicable)
3. Validates the result against schema
4. Updates the SQLite derived index in a transaction
5. Stages the files with `git add`
6. Commits with a structured commit message:

   ```
   <op>(<scope>): <summary>

   request_id: 01HX...
   batch_id: batch-2026-09-15-...   (when applicable)
   provenance: agent:claude-sonnet-4-7@2026-04-30/research-v1
   reasoning: <human or AI reasoning note>
   ```

7. On any failure: `git reset --hard HEAD` (rolls back staged files), roll back SQLite transaction, surface a Problem-Details error.

The Fastify request handler and the MCP tool handler both call into `withTransaction()` — one code path, identical guarantees on both surfaces.

**Affects:** FR4, FR54, FR55, FR59, NFR11.

#### Idempotency on retry

**Decision:** Every write carries a `request_id` (ULID, generated client-side or by the MCP tool). Server stores recent (last N) request_ids in a SQLite `processed_requests` table; a duplicate request_id is a no-op that returns the original response.

**Rationale.** ULIDs are sortable-by-time, collision-safe, and 26 characters — short enough for log readability. Storing the last N (default N=10,000) is bounded — older request_ids age out without hurting correctness because no AI client will retry from days ago.

**Affects:** FR53.

#### Smart defaults

**Decision:** Encoded as data-access library invariants:

- Typed user input → `type: conclusion`, with a `source_attached: true` default if a Source is referenced (FR14).
- AI-originated Evidence → `surety: medium` unless explicitly higher (FR44).
- AI-originated writes → never reach `type: conclusion` without an explicit human-driven `propose_conclusion_promotion` + approval (FR44).
- Capture-without-classification: every Source entity is valid with only `id`, `type: source`, and `created_at` populated (FR18).

#### No silent autocorrect

**Decision:** All system-driven normalization (date parsing, place reconciliation, name normalization) produces a *staged write* if it changes user-entered data. The user reviews the change before commit. Pure-display normalization (showing `1850-01-15` as `15 January 1850`) does not need staging.

**Affects:** FR60.

#### Visibility classification representation

**Decision:** Every entity's frontmatter has `visibility: private | family-only | public` (default `private`). Web UI does not surface in MVP but data model and JSON Schema enforce.

**Affects:** FR68, NFR22.

#### Attachment upload validation pipeline

*Added 2026-05-18. Cross-references the Attachment entity & multi-format file storage decision under Data Architecture.*

**Decision:** Every uploaded file passes through four validation layers, in order, at the HTTP `upload_attachment` route:

1. **Content sniffing** via `file-type` library (magic-byte detection). Hard-reject if declared `Content-Type` and detected MIME disagree. Closes the spoofing gap where a `.pdf` file could be relabeled as `.jpg` and bypass extension checks.
2. **Per-kind MIME allowlist lookup** against `KIND_RULES` (single authoritative table in `packages/core/src/attachments/rules.ts`, imported by both server and web).
3. **Per-kind size cap enforcement** (practical + hard caps per the Attachment-entity decision table). Practical caps surface warnings; hard caps reject.
4. **JSON Schema validation** of the resulting Attachment entity on write (existing Ajv path via `core/withTransaction`).

Files failing any layer are rejected at upload time — no partial write to `attachments/<kind>/`, no orphan binary. The route returns Problem Details (RFC 9457) per the existing error-handling pattern.

The Fastify `@fastify/multipart` plugin (which uses `@fastify/busboy` under the hood) streams uploads rather than buffering — essential for the 500MB video case. Default `fileSize=1MB` plugin limit is raised explicitly per the route's per-kind cap.

**Affects:** FR16e, NFR29a, NFR29b.

#### Orphan-attachment cleanup discipline

*Added 2026-05-18.*

**Decision:** Two layers of orphan defense for the attachment pipeline:

1. **`_batch_id` chaining at staging time.** Upload returns `{attachment_id, batch_id}`; the chained `attach_to_entity` staged write claims the same `batch_id`. Bulk-approve groups them; bulk-reject of any item in the batch triggers deletion of the orphaned binary file. This closes the orphan risk flagged in `_bmad-output/implementation-artifacts/deferred-work.md:5-12`.
2. **`find_unreferenced_attachments` maintenance command.** Periodic (manual) sweep walks `attachments/`, checks each file's `sha256` against the Attachment entity index, lists orphans. Deletion is human-gated via `delete_unreferenced_attachments(attachment_ids[])` — never automatic. Same discipline as bulk-reject (no silent autocorrect — FR60).

**Affects:** FR54a, FR60.

---

### v1.5 Platform decisions (ADR-P1…)

*Added 2026-12-23 (Story 26.1) from the approved Sprint Change Proposal 2026-12-22 (§2, §4.2, §4.7) and the owner's storage decisions of 2026-12-23. The implementation contract is `docs/design/blob-storage-spec.md`. ADR-P3 (write serialization) is implemented as Epic 25's per-repo write lock. ADR-P4 (identity and access) was added with Story 27.1 (contract: `docs/design/identity-access-spec.md`); ADR-P5 (self-hosted deployment, Unraid first) was added with Story 28.1 (contract: `docs/design/server-deployment-spec.md`, SCP 2026-12-25). ADR-P6 (git refs, branches and merge) was added with Story 29.1 (contract: `docs/design/git-refs-spec.md`).*

#### ADR-P1: Blob storage

**Status:** Accepted (2026-12-23, approved by the owner with Story 26.1; the answers to "Decisions for the owner" are recorded at the end).

**Context.**
- Binaries are committed to the data repo: 2,218 images (3.0 GB), 221 documents (565 MB) and 5 text files (2.1 MB). `.git` is about 2.9 GB.
- That makes the repo slow to clone, back up and browse, and it rules out a small hosted instance (NFR31: under $10/month).
- Attachment records (`attachment-records/AT-<ULID>.md`) already carry `sha256` and `size_bytes` (Story 13.1). Binaries live at `local_path` (`attachments/<kind>/<basename>`), which 18 places in core and server read.
- Photos and albums (Epic 24) reference Attachments, so **Attachment is the only binary type**.
- **Read-only check of the real archive (2026-12-23):**
  - all 2,443 records point at an existing file whose SHA-256 matches the record;
  - 1 file under `attachments/` has no record (an orphan);
  - 285 files are each used by more than one record (748 records), so dedupe by hash stores them once.
- Thumbnails are derived and cached in `.ancestry-manager-state/thumbs/`.
- 26.8's export defines `BlobSource` / `BlobSink` with the key layout `blobs/<aa>/<bb>/<sha256>` and a sink contract: writes are atomic, `has()` means "complete and verified", and streams are verified as they go.

**Decision.**

*(a) Master copy.*
- **Hosted:** binaries live in an S3-compatible bucket the owner controls, **Cloudflare R2 by default**. The bucket holds the master copy.
- **Local mode:** the same remote store, with a **local read-through cache** and an **offline outbox** (see g). This is the owner's choice of 2026-12-22 ("R2 canonical + export").
- **Local-driver-only mode** is a supported configuration: blobs in a folder outside git, no cloud account. It is meant for self-hosters and fully offline users.
- **Switching** between modes or providers is a config change plus a copy (`blobs:copy`, built on 26.8's `BlobSource`).

*(b) Keys.*
- The key is `blobs/<aa>/<bb>/<sha256>`, with `aa` and `bb` the first two byte pairs of the lowercase hex SHA-256 of the full content.
- Blobs are **immutable**: a key is written once, never changed, and removed only by GC (h).
- Identical files are stored once (dedupe by hash). Two uploads of the same file racing for one key write the same bytes, so that race is harmless. The conditional put (`If-None-Match: *`, which R2 supports on `PutObject`) only saves bandwidth; correctness doesn't depend on it.

*(c) Record shape (Attachment `schema_version` 2).*
- The record keeps `sha256`, `size_bytes`, `kind`, `mime`, `original_filename` and the kind-specific fields.
- It gains **`storage: 'blob' | 'git'`**.
  - `blob`: the binary is at the key derived from `sha256`. **No stored key**, because a derived key cannot drift from the hash. `local_path` is removed.
  - `git`: the binary stays in the repo at `local_path`. This is for kind `text`, which the owner decided keeps its 5 files in git, and for any future text-like kind.
- This refines SCP §4.2, which listed `blob_sha256` / `size` / `storage_key` before it was noticed that `sha256` and `size_bytes` already exist.
- All readers go through one core accessor (`attachmentContent`), never `local_path`.
- 26.7 stage B migrates existing records (schema_version 1 → 2).

*(d) Write order.*
1. Validate while streaming: magic bytes, the `KIND_RULES` allowlist and size caps (the existing 4-layer pipeline), and the SHA-256.
2. **Store the blob atomically** (local driver: temp file then rename; S3: a single put, or a multipart upload that becomes visible only when complete).
3. Commit the record through `withTransaction`. For an AI upload, the record stays a staged proposal until it is approved.
- A crash between steps 2 and 3 leaves **only an orphan blob**, never a record without a blob.
- **Rejecting a staged upload no longer deletes the binary.** Dedupe means another record may use the same blob; GC removes unreferenced blobs instead (h). This replaces Story 13.6's unlink on reject.

*(e) Reads.*
- **Browser:** `GET /api/serve_attachment?id=…` stays the URL.
  - S3 driver: the API answers **302 to a presigned GET** that is valid for **15 minutes**, with `response-content-type` from the record's `mime` and `response-content-disposition: inline; filename=…` from `original_filename`. R2 serves byte ranges natively, so audio and video can seek. Presigned URLs can last at most 7 days on R2; 15 minutes keeps a leaked link short-lived.
  - Local driver: streams with ETag and **HTTP Range** support (today's route does not support Range; 26.5 adds it).
  - Read permission, including Epic 27's living-person filter, is checked **before** a URL is signed. A signed URL is a bearer link for its lifetime.
- **Server-side readers** (text extraction, thumbnails, ffprobe, GEDCOM OBJE export) read through the store's `get()` and the cache. They never build file paths.

*(f) Derived files (thumbnails, PDF page renders).*
- They are stored as **derived blobs** under `derived/<sha256>/<variant>` (for example `thumb-256.png`, `pdf-p1-256.png`) in the same store, and they pass through the same cache.
- A hosted container keeps no state between restarts, so it would otherwise re-render on every start.
- Derived blobs are **not** in exports; they can always be recomputed. GC removes them together with their source blob.

*(g) Cache and offline.*
- **Read-through LRU** at `.ancestry-manager-state/blob-cache/`.
  - The default cap is **10 GiB**, which holds today's whole archive (about 3.6 GB); it is configurable.
  - Every fill is verified against the SHA-256 before it is used.
  - Eviction is by last access. Outbox entries are never evicted.
- **Offline reads** come from the cache. A blob that isn't cached gives Problem Details `blob_unavailable` (503), and the UI shows "available when online".
- **Offline uploads:**
  - The blob is written (verified) to `.ancestry-manager-state/blob-outbox/`, and the record is committed as usual.
  - A background uploader drains the outbox when the store is reachable, with a conditional put and verification.
  - The UI shows pending uploads, with a count and a per-attachment badge.
  - While a blob waits in the outbox, the only copy is on this machine. Exports include outbox blobs (the export source is store ∪ outbox), and the status line says "N files not yet uploaded".
- In local-driver-only mode there is no cache or outbox: the local folder **is** the store.

*(h) Integrity, garbage collection and audit.*
- SHA-256 is verified on upload, on cache fill, on outbox drain and during export and import.
- S3 objects carry `x-amz-meta-sha256`, because an S3 ETag is not a SHA-256 for multipart uploads.
- `blobs:audit` reports, without changing anything:
  - records whose blob is missing;
  - blobs no record or open proposal references;
  - size mismatches;
  - records that share one blob (absorbs 15-5).
- **GC** (absorbs 15-4) proposes unreferenced blobs older than a **7-day grace period**.
  - References come from records at HEAD, open staged proposals and the outbox.
  - Deletion stays human-gated (`delete_unreferenced_attachments`, FR60: no silent autocorrect).

*(i) Credentials and config.*
- Environment variables, or `[blob_store]` in `.ancestry-manager.toml`. **Never in the data repo, never in exports.**
  - `ANCESTRY_BLOB_DRIVER` (`local` | `s3`).
  - Local driver: `ANCESTRY_BLOB_DIR`.
  - S3 driver: `ANCESTRY_S3_ENDPOINT`, `ANCESTRY_S3_BUCKET`, `ANCESTRY_S3_REGION` (`auto` for R2), `ANCESTRY_S3_ACCESS_KEY_ID`, `ANCESTRY_S3_SECRET_ACCESS_KEY`.
  - Cache: `ANCESTRY_BLOB_CACHE_DIR`, `ANCESTRY_BLOB_CACHE_MAX_BYTES`.
- R2 tokens get **Object Read & Write on that one bucket only**; the bucket stays private, with no public access.
- A second, read-only token is recommended for off-site backup jobs (28.5).

*(j) Data sovereignty (NFR21, reworded).*
- Binaries may live in an S3-compatible store **whose account the user owns**.
- A complete export (26.8: git bundle + every blob + manifest) is always available, at no cost.
- Switching provider needs only a config change and a copy.
- Removing ancestry_manager removes or encrypts nothing.

*(k) Cost.*
- **Today** (about 3.6 GB including thumbnails): inside R2's free tier (10 GB-month storage, 1M Class A and 10M Class B operations a month, no egress fees), so **$0/month**.
- **At the NFR31 reference size** (about 20 GB): (20 − 10) GB × $0.015 = **about $0.15/month**. Operations stay far below the free allowance: uploads number in the thousands per year, and presigned reads go straight to R2.
- Prices are from Cloudflare's R2 pricing page, checked 2026-12-23.

**Alternatives considered.**
- **Git LFS:** rejected. It still needs a server (and paid storage on GitHub above its quota), it is a non-standard git extension (NFR28), and it is awkward for AI agents and history rewrites.
- **AWS S3:** works through the same driver, but costs egress. R2's zero egress fits browser downloads under a $10 budget.
- **Keep binaries in git and shallow-clone:** doesn't shrink backups or the hosted footprint, and history stays 2.9 GB.
- **A stored `storage_key` per record:** redundant with `sha256`, and can drift.
- **Thumbnails in the cache only:** hosted restarts would re-render everything.
- **Long-lived or public URLs:** leak data past the permission check.

**Consequences.**
- Every `local_path` reader moves to `attachmentContent` / the store (26.4, 26.5).
- *As built in 26.4 (2026-12-24):* blob GC treats a blob as used while a record referenced it or it was uploaded within the grace period (git history + a per-machine upload ledger), and refuses to delete unless the clone is level with its upstream, because a shared bucket's other clones are invisible to it. Deletion and full re-hash (`--verify`) are CLI-only, never MCP. `create_attachment` re-sniffs a stored blob's type, so dedupe can't relabel a stored file.
- Uploads need the store, or the outbox when offline.
- Local mode keeps working offline for cached files and for new uploads. Uncached files need the network, unless the cache holds everything: the default cap does today.
- Exports and restores (26.8) gain a real blob section.
- The history rewrite (26.7) can drop `attachments/img|doc` from all history.
- One new runtime dependency family: AWS SDK v3 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/lib-storage`), added in 26.2.

**Affects:** FR16a–e, FR54a, FR56–58, FR75 (new), FR76 (new); NFR10, NFR15a–c, NFR21 (reworded), NFR28 (amended), NFR31; Stories 26.2–26.5, 26.7, 26.8; 13.6 (reject no longer unlinks); 15-4 and 15-5 (absorbed into 26.4); 21-8 thumbnails (moved into 26.5).

#### ADR-P2: Data-repo layout

**Status:** Accepted (2026-12-23, together with ADR-P1).

**Context.**
- Entity folders are flat: `todos/` 5,014 files, `sources/` 3,223, `attachment-records/` 2,443, `people/` 2,295, `places/` 1,159 and `staging/` 36,493. GitHub's web view and many tools stop listing large folders.
- `staging/` grows with every AI proposal, decided or not.
- `rebuildIndex` and 26.8's counts read only the top level of each entity folder.
- Entity files are found by `entityFilePath(root, type, id)` in core.

**Decision.**
- **Hash buckets, one level, for every entity folder:** `<type-dir>/<c>/<ID>.md`, with `<c>` the **last character of the ULID**.
  - That character is random, so files spread evenly over Crockford base32's 32 values (uppercase; no two values differ only in case, so it is safe on case-insensitive disks).
  - At the reference size (about 5k people, 20k to-dos) a folder holds about 160–625 files. One level stays well under 1,000 per folder up to about 30k entities per type; a deeper level can be added later by the same resolver.
- **One path resolver in core** maps (type, id) → path and is the only way to get one. Writers, `rebuildIndex`, staging, 26.8's `countAtRev`, migrations and lookups all use it. They **change together in 26.6**, so the counting rule (bucket files only) stays identical to the index's.
- **`staging/` is not bucketed;** after 26.9 it holds only open proposals.
- **Decided proposals leave `staging/`** in the same commit as the decision (26.9). An index rebuild recovers decided proposals (the review history) from git history; the review UI keeps showing them from the index.
  - 26.9 measures how long that recovery takes. If it exceeds the index-rebuild budget (≤ 2 minutes at 5k entities, PRD), the fallback is a compact per-batch archive file (`staging-archive/<YYYY-MM>/<batch_id>.jsonl`). The fallback would be a refinement, needing the owner's approval.
- **The resharding is a normal commit** (26.7 stage C), made before the history rewrite. The rewrite removes binaries only; it does not re-layout old commits.

**Alternatives considered.**
- **Two-level buckets:** not needed below about 30k entities per type.
- **Buckets by date or by name:** uneven and unstable when a record is renamed.
- **Keeping `staging/` flat and growing:** it is already 36k files, and slow to walk.
- **Rewriting old commits into the new layout:** much riskier than removing blobs, and it breaks every existing SHA reference for no gain.

**Consequences.**
- History has two layouts (flat before stage C, bucketed after).
  - Readers of old commits must find either path: `gitLog` / `gitRevert` (`gitRevert` removed in Story 35.11, unused), Epic 29's diffs and snapshots (ADR-P6 decision 8 maps paths to ids by file name, so both layouts compare).
  - **Reverting a commit from before the reshard is refused** unless its paths are mapped (26.6 decides which).
- External scripts that open `people/P-….md` directly must use the new paths. The SPEC documents the rule.
- The index rebuild walks one more level.

**Affects:** NFR3 (unchanged), the index-rebuild budget (PRD performance table), SPEC.md (layout), Stories 26.6, 26.7, 26.9, 26.8 (`countAtRev`), Epic 29.
- *As built in 26.6 (2026-12-24):*
  - **Marker:** the layout is recorded in a tracked `.ancestry-layout.json` (absent = flat). 26.7's stage C writes it with the move; new repos start flat.
  - **Resolver:** one resolver in `canonical-store/paths.ts`. Reads find both layouts, the current one first; writes use the current layout and remove any other-layout copy in the same commit.
  - **Counting:** one counting rule (`isEntityRelPath` / `countEntityRelPaths`) for `rebuildIndex` and `countAtRev`. Each id counts once; misplaced files are reported, not counted.
  - **Reverts:** reverting a pre-reshard commit that touches flat entity paths is **refused** (no path mapping); merge commits too. ADR-P6 keeps main free of merge commits (a branch merge is one single-parent commit), so branch merges stay revertible.
- *As built in 26.9 (2026-12-24):*
  - **Decisions delete the staged file** in the decision commit, which carries machine-readable decision lines (`staged_decision`, `staged_request_id(s)`, `decided_at`, `edited_payload`). An unrecorded proposal is committed just before its decision.
  - **Rebuild** reads open proposals from `staging/` and decided ones from history (one `git log` + one `git cat-file --batch`).
  - **Measured on the real archive:** 36,492 decided rows recovered, identical rows; full index rebuild 13.5 s against the 2-minute budget. **The per-batch archive fallback is not needed.**
  - **One-time archive** (`pnpm staging:archive`) is 26.7's stage D.
- *As built in 26.7 (2026-12-24):* stage C uses `canonical-store/reshard.ts` (the production move; the test helper delegates to it): one rename-only commit with the marker. Rehearsed on the real archive: 14,139 moves, counts identical. The history rewrite (rehearsed: 2.8 GB → 46 MB) goes into a new repo; the old one stays as the fallback (Decision 5).

#### Decisions for the owner (Story 26.1)

Each has a recommendation; the owner's answer is recorded here before the status becomes Accepted.

1. **Master copy in local mode:** R2 + cache + outbox (recommended; matches 2026-12-22), or local driver only.
2. **Thumbnails and page renders:** derived blobs in the store (recommended), or local cache only.
3. **Signed-URL lifetime:** 15 minutes (recommended), 1 hour, or 24 hours.
4. **Cache cap default:** 10 GiB, enough for the whole archive today (recommended), or smaller.
5. **Other clones of the data repo** that will need re-cloning after the rewrite: names and locations (needed before 26.7, not before 26.2).

**Owner's answers (2026-12-23):**
1. R2 + cache + outbox.
2. Derived blobs in the store.
3. 15 minutes.
4. 10 GiB.
5. (2026-12-24) No other clones: the only working copy is the owner's Mac, plus local zip backups. The rewrite goes to an entirely new repo; the old repo is left as it is (archived), as the fallback.

All four answers are the recommendations, so the ADR text above stands unchanged.

#### ADR-P3: Write serialization

*Written down 2027-01-01 (Story 35.18) from what Story 25.2 built; earlier documents cite "ADR-P3" without a section. Status: as built. This records the shipped design; there is no separate owner decision for it.*

**Context.** Two writers (two agents, an agent and the web app, a batch flush and an approval) used to run git at the same time. The 25.1 baseline measured the result: `index.lock` conflicts, failed commits, and rollbacks that reset another writer's files. The event loop was not the bottleneck, so the fix is ordering, not threads.

**Decision.** One in-process write lock per data repo checkout: `withRepoWriteLock(root, label, fn)` in `core/src/transaction/repo-write-lock.ts`.
1. **Scope:** every path that touches git or the canonical store takes it: `withTransaction`, chunk flushes (`flushBatchCommits`), bulk approve and reject, `end_batch`, startup recovery, merges, branch updates, reshard, and any direct `git` writer in core.
2. **Keyed by the resolved repo root:** FIFO per root; different roots (main and each branch worktree) don't block each other.
3. **Re-entrant** within one async context (AsyncLocalStorage), so `bulkApprove` → `withTransaction` doesn't deadlock; work that must not inherit the lock starts through `runOutsideWriteLock`.
4. **Bounded wait:** `DEFAULT_WRITE_LOCK_TIMEOUT_MS` is 30 s. A waiter that times out leaves the queue and gets `RepoBusyError`, which `problem-mapper.ts` answers as `503` *Write queue busy* with `retry_after_seconds`, on HTTP and MCP alike; nothing was written.
5. **Lock order** when two are needed: main's lock, then the branch's (a merge). `update_branch_from_main` takes only the branch's lock and reads main through git objects (git-refs-spec §3).
6. **Each commit carries only its own paths** (no `git commit` of whatever happens to be staged).
7. **Helpers:** `holdsRepoWriteLock`, `isRepoWriteLocked`, `whenRepoIdle` (shutdown drains the queue before the final push and index close).

**Consequences.**
- The 25.1 two-agent scenario, re-run after 25.2, showed 0 lock conflicts, 0 rollback restores and 0 lock timeouts (`_bmad-output/implementation-artifacts/perf/25-2-after-2026-12-23T23-00-44-326Z.md`).
- A very long write (a large batch approval) makes others wait up to 30 s and then answer `503` busy instead of hanging; clients retry.
- A second process on the same checkout is not covered by this lock. The server lock file (`server.lock` in the state folder, `core/src/config/server-lock.ts`) covers that instead: a second server refuses to start, and the CLIs that write the repo or its index (`index:rebuild`, `migrate:blobs`, `blobs:gc`, `state:move`) take the same file, so they refuse to run while the server runs. `backup:import` writes only into a new folder, and `backup:export` only reads.
- The index stays in step with git through `index-head` (`core/src/git/index-head.ts`, `advanceIndexHead`, Story 35.17), advanced inside the same transaction.

**Affects:** NFR8–15 (durability), FR39–53 (concurrent agents), ADR-P6 (branch worktrees have their own lock).

#### ADR-P4: Identity and access

**Status:** Accepted (2026-12-25, approved by the owner with Story 27.1; the answers to "Decisions for the owner (Story 27.1)" are recorded at the end). The implementation contract is `docs/design/identity-access-spec.md`.

**Context.**
- Through v1.0 the app has **no authentication**. Safety comes from the bind address: loopback by default (FR65, NFR16). Story 11.4 lets `/mcp` be reached from the network with **one shared bearer token** (`MCP_HTTP_TOKEN`, or a Settings-screen token stored as SHA-256 in `.ancestry-manager-state/mcp-http.json`). On a non-loopback bind, the REST API and the SPA answer 403 to non-loopback clients.
- v1.5 opens the archive to **family viewers, co-researchers, a personal AI token per user, and share links** (SCP 2026-12-22 §3, §4.3), first on the home network (ADR-P5: one container on the owner's server) and later from outside (Epic 30).
- **Entry points today** (generated from the code on 2026-12-25 with `app.printRoutes()` and MCP `tools/list`):
  - 77 HTTP paths under `/api/` (including `/api/settings/mcp*`), 99 method + path pairs in all;
  - `/mcp` (mounted with the MCP settings);
  - the SPA fallback `*`;
  - 52 MCP tools, of which 28 are write operations from the operation registry (`server/src/operations/`), shared by HTTP and MCP under the same name.
- **Visibility (FR68)** is a required field (`private | family_only | public`, schema default `private`), indexed but never enforced. **All 14,139 records in the real archive are `private`** (read-only count, 2026-12-25). Under this ADR it stays unenforced (see 7).
- **Living people.** Person records have an optional `living: boolean`. The tree already guesses "plausibly alive": no death fact, `living !== false`, born within 100 years. A read-only count of the real archive on 2026-12-25, with cut-off year 1926:

  | People (2,295 in total) | Count |
  |---|---|
  | Have a death fact | 1,373 |
  | No death fact, explicitly `living: false` | 140 |
  | No death fact, born 1926 or earlier | 449 |
  | **No death fact, born after 1926** (3 with an estimated date) | **86** |
  | **No death fact, no birth year** (18 of them have a child born after 1926, or a spouse who is living under the rule) | **247** |
  | Explicitly `living: true` | 0 |

  Sources and attachments linked from a living person's record:
  - under the 86-person rule: 86 sources (59 linked only to living people) and 74 attachments (60 only);
  - under the 333-person rule: 264 sources (121 only) and 141 attachments (85 only).
- **Reads bypass a common layer.** 43 server files and 12 core files query the index or read records directly. There is no single place to filter today.
- **The git author** is the configured identity (`ctx.identity`) for every commit. AI provenance lives in the staged write's `created_by` / `by`.

**Decision.**

1. **Two modes; local stays as it is.**
   - **Local mode (`auth = off`, the default)** behaves exactly as today: no login screen, no user menu, loopback bind, stdio MCP, and 11.4's `/mcp` shared token unchanged. It meets the v1.5 gate by construction, since no auth code runs on a request.
   - **Auth mode (`auth = on`)** is set with `ANCESTRY_AUTH=on`, or `auth.enabled = true` in `.ancestry-manager.toml`; the environment wins.
     - It is required for any non-loopback bind that serves the REST API or the SPA, and for hosted mode.
     - At startup a non-loopback `HOST` with `auth = off` keeps 11.4's rule (only `/mcp`, with a token).
     - `ANCESTRY_TRUST_PROXY` with `auth = off` is refused.
   - **In auth mode, everyone logs in, including from loopback.** Behind a reverse proxy, every request arrives from loopback, so "loopback is the owner" would hand the archive to the internet.
2. **Identity store.** `.ancestry-manager-state/auth.db` (SQLite, WAL, mode 0600).
   - Tables: `users`, `sessions`, `tokens`, `share_links`, `audit_log`, `schema_meta`.
   - It is separate from `index.db`: index delete or rebuild, 26.9 recovery and `backup:import` never touch it. It has its own connection, outside the git write lock.
   - It is never committed (the state dir's `.gitignore` is `*`), and it is **not in `backup:export`** by default. An `--with-auth` export option is a decision for the owner (D6).
   - **Login name:** a username (`^[a-z0-9][a-z0-9._-]{1,31}$`). Email is optional; there's no email delivery in v1.5.
   - Each user has a display name and a **commit email** (default `<username>@users.noreply.invalid`; the owner's defaults to today's git identity).
   - Users have a status (`active` / `disabled`).
   - **There is always at least one active owner**: disabling, demoting or deleting the last owner is refused.
3. **Roles and principals.** A request runs as one **principal**:

   | Kind | Who |
   |---|---|
   | `owner`, `editor`, `viewer` | a logged-in user |
   | `token` | a user's personal token, with scopes; its role is its user's |
   | `share` | an anonymous share-link holder, scoped |
   | `local` | local mode, and stdio MCP in either mode: everything an owner can do |

   **Permission matrix** (✓ allowed, – denied; "scope" means up to the token's scopes):

   | Capability | owner | editor | viewer | token | share link |
   |---|---|---|---|---|---|
   | read everything (all people incl. living, every visibility class) | ✓ | ✓ | ✓ | ✓ (read) | – |
   | read within a share scope, living people redacted | ✓ | ✓ | ✓ | – | ✓ |
   | propose a write (staging) | ✓ | ✓ | – | write scope | – |
   | approve / reject (incl. bulk) | ✓ | ✓ | – | approve scope | – |
   | see the review queue, staged writes, batches, quality, todos (read-only) | ✓ | ✓ | ✓ | ✓ (read) | – |
   | export GEDCOM | ✓ | ✓ | – | – | – |
   | maintenance (blob audit and GC, perf stats) | ✓ | – | – | – | – |
   | settings (MCP, auth) | ✓ | – | – | – | – |
   | manage users | ✓ | – | – | – | – |
   | own tokens (create or revoke) | ✓ | ✓ | ✓ (read scope only) | – | – |
   | share links (create or revoke) | ✓ | – | – | – | – |

   - "Agents may approve" (2026-12-19) holds: a token with the `approve` scope belonging to an owner or editor can approve, including whole batches.
   - Tokens can never manage users, tokens, share links or settings, even an owner's.
4. **One permission table, denied by default.**
   - `server/src/auth/permissions.ts` maps every operation name, HTTP route (method + URL pattern) and MCP tool to a capability from the matrix.
   - A Fastify `onRoute` hook refuses to start the server if a route has no entry. The MCP `CallTool` handler checks the same table.
   - A test compares the table with `app.printRoutes()` and `tools/list`, so a new route or tool without an entry fails the build.
   - `public` entries are `/api/health`, `/healthz`, the login and setup endpoints, share-link resolution (`/s/:token`) and the SPA's static files.
5. **Sessions.**
   - The session id is an opaque 256-bit random value in the cookie `amt_session`: `HttpOnly`, `Secure` (except on plain-http loopback), `SameSite=Lax`, `Path=/`, host-only (no `Domain`). The server stores only its SHA-256.
   - **Lifetimes:** idle 7 days and absolute 30 days, renewed on use at most once an hour. A new id is issued on login and on a role change.
   - Logout deletes the row. "Log out everywhere" deletes all of a user's rows. Disabling a user or resetting their password deletes their sessions.
   - **CSRF** uses a synchronizer token: a random value stored with the session, returned by `GET /api/auth/session` and required as `X-CSRF-Token` on every non-GET/HEAD request, compared in constant time. On top of that, `Origin` (or `Sec-Fetch-Site`) must be same-origin. `SameSite=Lax` alone does not cover same-site subdomains or top-level POSTs from old browsers.
   - **Passwords:**
     - argon2id with memory 19 MiB, iterations 2, parallelism 1 (the OWASP Password Storage minimum, sized for a small host; the parameters are stored in each hash, so they can be raised later and old hashes are upgraded at the next login);
     - 12 to 256 characters, no composition rules, checked against a bundled list of common passwords (NIST SP 800-63B);
     - **reset by the owner**, who sets a one-time temporary password; the user must change it at next login.
   - **Login throttling:** 5 failures per username per 15 minutes, then a 15-minute lock; 20 attempts per IP per 15 minutes. Lockouts are written to `audit_log`. An owner can unlock a user.
   - **Stateless JWTs are rejected:** they can't be revoked or ended when a user is disabled without a server-side list, which brings back the session table anyway.
6. **Personal tokens** (27.4).
   - **Format:** `amt_` + 43 base64url characters (256 bits). Stored as SHA-256, the same as 11.4; high entropy needs no slow hash.
   - Each token stores a 4-character hint, a name, its scopes, created, last used (updated at most once a minute), and an optional expiry.
   - **Scopes** are `read`, `write` and `approve`, and **are capped by the user's role at request time**: a viewer's token is `read` whatever was granted, and demoting a user narrows their tokens at once.
   - Limit: 20 active tokens per user. Revocation takes effect immediately.
   - **Sent as** `Authorization: Bearer amt_…` on `/mcp` and `/api/*`. A bearer request does not use cookies and needs no CSRF token.
   - **Provenance:** a token write records `kind: 'agent'` (the AI headers, or the token's own `personal-token` provenance when there are none) **plus `user: <username>`**; since Story 35.2 never `kind: 'human'`. The git author is the token's user; the agent stays visible in the commit trailer and provenance (SCP 27.3).
   - **Direct writes by tokens (Story 35.2, owner's decision 2027-01-01).** No new setting: a token's `approve` capability (scope ∩ the user's current role) is the switch for `direct_execute`.
     - A token with `write` + `approve` may write straight to main with `direct_execute: true`, as before.
     - A token with `write` but no `approve` has its direct writes **staged for review**, exactly like its MCP writes; the call answers `{ request_id, status: 'staged', detail }` instead of applying. One rule for HTTP and MCP (MCP has no `direct_execute` and stages on main).
     - **Every token write is attributed to the token, never recorded as a person:** `kind: 'agent'` with the request's AI envelope plus `user`, the token's user as git author, and the `Via-Token:` trailer. This also holds for the `updated_by` an operation stamps while applying, for a token's approvals and payload edits (HTTP and MCP), and for writes applied on a branch (Epic 29 routing is otherwise unchanged). A call with no AI envelope, or with the web app's `human-ui` shim, records `{ kind: 'agent', model: 'personal-token', version: '1', prompt_template_id: 'personal-token-v1', user }`. Before 35.2 a token's direct write was recorded as `kind: 'human'` (review finding I-2).
     - **Routes with no staged form (code review 35.2):** deleting records (`DELETE /api/{albums,collections,photos}/:id` and any later record delete) is web-only by design, so a token needs `approve` to delete; a write-only token gets 403 with a plain reason. To-dos, saved views, smart groups and `upload_attachment` stay direct for tokens, as for agents over MCP, but are recorded as the token. The attribution and the switch live in `server/src/auth/direct-write-policy.ts` (`mayWriteMainDirectly`, `runAsTokenWrite`); since Story 35.3 the refusal of record deletes is part of the branch-write policy (`server/src/auth/branch-write-policy.ts`, route entries with action `delete`).
     - A person's session keeps applying the web app's edits at once as `{ kind: 'human', user }`; local mode is unchanged.
     - The tokens screen says "Tokens that can approve may also change main directly" and marks each active write-only token ("Writes go to review"). Contract: IA spec §6.7.
   - **Migration from 11.4:**
     - In local mode, `MCP_HTTP_TOKEN` and the Settings-screen token keep working unchanged.
     - When auth mode is first turned on, a Settings-screen token is imported as an owner token named "imported shared token" with all scopes.
     - `MCP_HTTP_TOKEN` is refused in auth mode, with a startup message that says how to create a personal token.
7. **Living people: hidden from share links only** (27.5). *Revised 2026-12-25 by the owner: this is a friends-and-family app, so everyone with an account sees everything; roles limit what they can change, not what they can see.*
   - **Logged-in users and their tokens see everything,** every role, including living people and records of every visibility class. Visibility classes (FR68) stay stored and are still **not enforced**; there is no visibility migration.
   - **Share links are the one place living people are hidden,** because a link works without an account and can be forwarded to anyone.
   - **Living rule.** A person is **presumed living** unless shown otherwise:

     | Person | Presumed living? |
     |---|---|
     | Has a death fact (`died`/`death`, any precision) | No |
     | `living: true` | Yes |
     | `living: false` (an explicit deceased mark) | No |
     | Preferred birth year after (today's year − 100) | Yes |
     | No birth year | **Yes** (D1) |
     | Otherwise | No |

     - Estimated, ranged or partial dates use their **latest** year (`c. 1930` → 1930; `1925–1932` → 1932; `bef. 1930` → 1930; `aft. 1920` → 1920).
     - Relatives do **not** change anyone's status, so the rule stays explainable. People with no birth year are listed on the quality screen, where the owner can mark them `living: false` in bulk.
     - Today the rule covers 333 of 2,295 people (86 under the tree's current rule).
   - **Redaction, not removal** (share principal only):
     - **A living person** keeps their id and relations, so the tree keeps its shape. Everything else is replaced by the placeholder `{ id, type: 'person', living_redacted: true, display_name: 'Living' }`, with no facts, dates, places, notes, sources, attachments, portrait, tags or hints (D5).
     - **Content linked to a living person:** attachments, photos and notes linked to any living person are hidden. A source linked to a living person is shown without its citations of that person and without its extracted, transcribed or translated text; if every person it is linked to is living, it is hidden.
     - **A hidden non-person entity answers 404**, so its existence isn't confirmed. A living person answers 200 with the placeholder.
   - **Where it is enforced: a small, separate share surface.**
     - A share principal may call **only** the share endpoints (`/api/share/:token/*`: scope summary, tree for the scope, entity detail, attachment serving, thumbnails and signed URLs). Every other route and MCP tool refuses it through the permission table (capability `share_read`).
     - Each share endpoint resolves the scope and passes its output through one core function, `redactForShare()` in `core/src/access/share.ts`.
     - Living status is a column computed at index time (`people_living`), recomputed on index rebuild, on every person write, and when the calendar year changes. The UI may also use it to show a "living" badge to logged-in users.
     - The existing reads in routes and MCP tools are **not** refactored: logged-in users see everything, so they need no filter.
8. **Share links** (27.6; design only).
   - **Format:** `/s/<token>` with a 128-bit base64url token, stored as SHA-256.
   - **Scope** is one of: a person; a person plus N generations of ancestors and/or descendants (N ≤ 10); or a saved view. It is resolved **at request time**, so later edits show up.
   - **Expiry** is required (default 30 days, at most 1 year). Links can be revoked, and are read-only and anonymous.
   - The living rule always applies (section 7). A share principal can call only the share endpoints, limited to its scope.
   - `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, 60 requests per minute per link.
   - An expired or revoked link gets a plain page: "This link has expired. Ask the person who shared it for a new one." The scope cannot be changed after creation (revoke and create a new link).
9. **Same origin and proxy.**
   - The server itself serves the SPA, the API, `/mcp` and `/s/*` from one origin (ADR-P5). A later remote or cloud setup (Epic 30) must keep one origin. **Still no CORS.** *(Changed 2026-12-25: this read "Vercel serves the SPA and rewrites …"; see ADR-P5.)*
   - Fastify's `trustProxy` is an explicit list of hops (`ANCESTRY_TRUST_PROXY`, comma-separated CIDRs), never `true`.
   - `request.ip` (for throttling) and `request.protocol` (for `Secure`) come from `X-Forwarded-For` / `X-Forwarded-Proto` only through those hops.
   - Cookies are host-only, on the public origin.
10. **Every entry point:**
    - **REST:** the permission table.
    - **SPA files:** public. The shell holds no data, and on 401 it shows the login screen.
    - **SSE** `/api/events` and `/api/staged-writes/stream`: any logged-in user (or a token with `read`); share links can't open them.
    - **`/mcp`:** a bearer token in auth mode; 11.4's rules in local mode.
    - **stdio MCP:** the `local` principal. It is a child process of the machine user, who can read the repo anyway. Hosted mode doesn't start stdio.
    - **`/api/serve_attachment`, thumbnails, signed URLs:** read permission before signing. The share endpoints also apply the living check (section 7).
    - **`/api/health`, `/healthz`:** public, with no data.
    - **CLI scripts** (`backup:*`, `blobs:*`, `index:*`, `staging:*`, `auth:*`) run as the machine user directly on the repo and state dir: outside auth, by design.
11. **Audit.**
    - **What is recorded:** login success and failure, logout, lockouts, setup, user created, changed, disabled or deleted, role changes, password resets, token created or revoked, share link created or revoked, permission denials (rate-limited) and mode changes.
    - **Where:** each event goes to `audit_log` (when, actor, action, target, IP, user agent) and to Pino at `info`.
    - **Never logged:** passwords, tokens, session ids, CSRF tokens, share-link tokens or signed URLs. Only token hints appear.
    - Retention: 1 year, pruned at startup.
12. **First owner.**
    - In auth mode with no users, the server prints a **one-time setup code** (8 base32 characters, valid until an owner exists) to stdout at startup.
    - `/setup` asks for it, then for the owner's username and password. Until then, every other route answers 503 "setup required".
    - On a headless host, `pnpm auth:add-user --role owner` does the same from the shell.
13. **Room for MCP OAuth 2.1** (27.8, optional).
    - The MCP authorization spec makes `/mcp` an OAuth 2.1 resource server: protected resource metadata (RFC 9728), resource indicators (RFC 8707), and bearer access tokens.
    - A later authorization endpoint (login plus consent, PKCE) would issue tokens into the **same `tokens` table** with the same scopes and role cap, so the permission layer doesn't change.
14. **New runtime dependencies** (D7):
    - `@node-rs/argon2` `^2.2` (prebuilt N-API binaries, no install-time build);
    - `@fastify/cookie` `^11.1`.

    Throttling and CSRF are about 150 lines of our own code on `auth.db` and an in-memory map: one process, and lockout state survives restarts. `@fastify/rate-limit` and `@fastify/csrf-protection` are not needed. `argon2` (node-argon2, 0.45) would also work, and Epic 10 will need argon2id for backup keys; `@node-rs/argon2` serves both.

**Alternatives considered.**
- **An external identity provider in front** (Auth0, Clerk, Cloudflare Access). Rejected:
  - it breaks local and self-hosted use without network access (FR66);
  - it adds an outside dependency and cost (NFR19, NFR31);
  - it still needs roles, the living filter and per-user tokens inside the app.
  - Cloudflare Access stays possible as an **extra** outer gate for a hosted instance.
- **HTTP Basic auth at the proxy.** Rejected: no roles, no logout, no per-user tokens, and a password sent with every request.
- **Stateless JWT sessions.** Rejected: they can't be revoked (see 5).
- **Passkeys / WebAuthn only.** Deferred: family viewers on shared or older devices need a password path. Passkeys can be added as a second login method on the same `users` table later.
- **An auth library** (better-auth 1.7, or Lucia-style patterns). Rejected:
  - better-auth brings its own schema, routes and plugin model, built for email-based SaaS sign-up;
  - what we need is small (username + password, owner-managed users, opaque sessions), and the hard parts (the permission table, living redaction) are ours anyway.
  - Lucia's guidance itself recommends a few hundred lines of your own code.
- **Users stored in the data repo.** Rejected (SCP): password hashes and session state would enter git history, where they can't be deleted, and the data repo is meant to be shareable.
- **Hiding living people from logged-in viewers too** (this ADR's first draft, with a core read layer, a lint rule and a visibility migration). Rejected by the owner on 2026-12-25: this is a friends-and-family app, and everyone with an account may see everything.
- **The living filter applied to share links through the normal routes.** Rejected: one forgotten route would leak living relatives to anyone holding a forwarded link. Share links get their own small set of endpoints instead, every other route refuses them, and the NFR32 test checks both.
- **Presumed living only with a birth year** (the tree's current rule). Offered as D1's alternative: it hides 86 people instead of 333. The 247 without a birth year include people who may well be living, and privacy errors can't be undone once a link is shared.
- **Enforcing the visibility classes (FR68).** Not done in v1.5: every record is `private` (the unchosen default), and the owner wants all account holders to see everything. The field stays in the data model for later use.

**Consequences.**
- **Local mode is unchanged.** No auth code runs, there's no extra click or latency, and 11.4 setups keep working.
- **27.5 is small and moves to phase C with 27.6:** the living column, `redactForShare()`, and the NFR32 harness for the share endpoints. No existing read is refactored and there is no data migration. 27.3 and 27.4 are moderate; 27.2 and 27.7 are standard.
- **Performance budget (NFR30).**
  - The permission check is one map lookup.
  - Logged-in reads are not filtered, so they cost what they cost today. Living status is precomputed, so share redaction is a set lookup per person.
  - The person page must stay under 300 ms p95, and tree and search under 1 s p95, measured with 25.1's load script in auth mode.
- **Commit authorship changes in auth mode.** Commits are authored by the acting user, so `git log` shows who did what. In local mode the author is the configured identity, as today.
- **The schema changes:** `living` is documented as an override (27.5), and staged-write provenance gains an optional `user` (27.3). `visibility` is unchanged.
- **Owner workload:** before sharing links widely, work through the "no birth year" list to release people known to be deceased; otherwise they show as "Living" in shared views.

**Affects:** FR65 (amended), FR68 (unchanged, still not enforced), FR71–FR74 (new); NFR16 (amended), NFR32, NFR33 (new); Stories 27.2–27.8; 11.4 (shared token in local mode only); 26.5 (permission before signing); 28.2–28.4 (proxy, `trustProxy`, setup on a headless host); 29.4–29.9 (branch permissions build on the principal).

#### Decisions for the owner (Story 27.1)

Each has a recommendation. The owner's answers are recorded here before the status becomes Accepted.

1. **D1: People with no birth year and no death fact** (247 today): presumed living, hidden from share links until marked `living: false` (recommended; 333 hidden in total). Or not living (today's tree rule; 86 hidden).
2. **D2: The meaning of `private`.** A one-off migration sets every record to `family_only`, the schema default becomes `family_only`, and `private` then means owner and editors only (recommended). Or keep `private` and add a setting "viewers may read private records".
3. **D3: Logging in from your own machine when auth is on:** everyone logs in, including from loopback (recommended, because of reverse proxies). Or loopback skips login (only safe with no proxy, ever).
4. **D4: MCP over stdio** runs with full owner rights in both modes (recommended), or is turned off in auth mode.
5. **D5: Hidden people:** keep their real id in the placeholder and answer 200; other hidden entities answer 404 (recommended). Or replace ids with opaque per-response tokens (stronger, but breaks links and tree caching).
6. **D6: `auth.db` in backups:** left out of `backup:export` (recommended; you recreate users after a restore), or included with `--with-auth`.
7. **D7: New dependencies:** `@node-rs/argon2` ^2.2 and `@fastify/cookie` ^11.1 (recommended), with throttling and CSRF written in-house.
8. **D8: Session lifetimes:** idle 7 days and absolute 30 days (recommended), or shorter (for example idle 1 day and absolute 7 days).

**Owner's answers (2026-12-25):** all eight recommendations.
1. D1: no birth year and no death fact → presumed living (333 people hidden from share links today).
2. D2: ~~one-off migration `private` → `family_only`~~ **superseded** (see the correction below).
3. D3: in auth mode everyone logs in, including from loopback.
4. D4: stdio MCP has full owner rights in both modes.
5. D5: placeholders keep the real id (200); other hidden entities answer 404.
6. D6: `auth.db` is not in `backup:export`.
7. D7: `@node-rs/argon2` ^2.2 and `@fastify/cookie` ^11.1 approved; throttling and CSRF written in-house.
8. D8: sessions idle 7 days, absolute 30 days.

**Correction by the owner (2026-12-25, after acceptance):** "Viewers can see everyone… everyone can see everything; but not everyone can modify everything." Living people stay hidden **only from share links** (owner's choice, since links can be forwarded).
- Every role and every token sees everything, including living people, `private` records, the review queue, staged writes, quality findings and todos (read-only for viewers).
- Visibility classes are not enforced, and there is no visibility migration (D2 superseded).
- D1 and D5 now apply only to share links.
- 27.5 shrinks to the share surface and moves to phase C with 27.6.
- The ADR text and the spec were revised to match.

**Owner's decisions in the Story 27.2 code review (2026-12-25):**
- The session cookie is `Secure` only on https (the request's protocol or an https public origin). Browsers drop Secure cookies on plain http, so the "or the bind isn't loopback" rule would break logins on a home network; the server warns at startup instead when auth mode runs on a non-https network bind. Accepted as built.
- Failed-login locks apply per user **and client address**, so a stranger can only lock themselves out (decision 5's per-account lock is narrowed accordingly).

---

#### ADR-P5: Self-hosted deployment (Unraid first)

**Status:** Accepted (2026-12-25). The owner asked for all recommendations to be accepted during an unattended run, to be reviewed the next morning. The answers to "Decisions for the owner (Story 28.1)" are recorded at the end. The implementation contract is `docs/design/server-deployment-spec.md`. This ADR replaces the 2026-12-22 plan for ADR-P5 (a Vercel front end plus an API container), per SCP 2026-12-25.

**Context.**
- **Owner decisions of 2026-12-25 (SCP 2026-12-25, D1–D6):**
  - run the app in Docker on the owner's Unraid server, **home network only** at first;
  - keep **nothing inside the container**: settings, state and the GitHub checkout each sit on a mounted volume;
  - set up a fresh install with a **first-run wizard** in the browser;
  - the **Unraid copy is the primary writer**;
  - build the image on Unraid;
  - run it through a Compose file.
- **The deep dive that led here** (SCP 2026-12-25 §1):
  - Vercel's 120 s limit on rewrites to an outside origin would cut SSE and MCP streams.
  - Vercel has no fixed egress IPs, so the CIDR-based `ANCESTRY_TRUST_PROXY` can't recognise it.
  - A 2.8 GB `.git` (until 26.7 T11) is too big for a small cloud disk.
  - The server already serves the SPA (`plugins/static-spa.ts`), so one container on one port is enough.
- **What the code assumed until now** (surveyed on `dev` at `ec5f90d`):
  - `.ancestry-manager.toml` is read from `process.cwd()` and is never written by the app (a hand-rolled parser in `context.ts`, `scripts/shared.ts`, `config/toml-table.ts`).
  - The state folder is hard-coded to `<data repo>/.ancestry-manager-state/`. It holds `index.db`, `auth.db`, `server.lock`, `mcp-http.json`, `blob-cache/`, `blob-outbox/`, `blob-uploads.log`, `thumbs/` and `thumbs-retired`.
  - The server throws at start when no data repo is configured.
  - `/api/health` is public and works during auth setup.
  - Shutdown already drains in order (SSE → HTTP → MCP → batch buffers → write queue → index → lock).
- **Owner's box:** Unraid with Docker. The appdata convention is user and group 99:100. Forum reports tie SQLite corruption to databases reached through the FUSE user share (`/mnt/user`); the advice is a direct pool path ([forum 55028](https://forums.unraid.net/topic/55028-mntuserappdata-vs-mntcacheappdata/), [forum 192903](https://forums.unraid.net/topic/192903-sqlite-database-corruption-again/)). The original Docker Compose Manager plugin is deprecated in favour of Compose Manager Plus ([forum](https://forums.unraid.net/topic/197334-plugin-compose-manager-plus)).
- **Footprint on the owner's archive:**
  - working tree about 200 MB; `.git` 2.8 GB (about 46 MB after 26.7 T11);
  - state folder about 84 MB;
  - index rebuild about 8 s;
  - about 260 MB RSS in dev mode;
  - binaries about 3 GB in R2.

**Decision.**

1. **Topology: one container, one port, one origin.**

   ```mermaid
   flowchart LR
     subgraph LAN[Home network]
       B[Browser: owner, family] -->|http://unraid:PORT| C
       M[Mac: browser + MCP client, personal token] -->|http://unraid:PORT /mcp| C
       subgraph U[Unraid]
         C[ancestry-manager container<br/>SPA · REST · SSE · /mcp]
         C --- V1[(/config)]
         C --- V2[(/state)]
         C --- V3[(/data)]
       end
     end
     C -->|git fetch/push, ssh deploy key| G[GitHub data repo]
     C -->|S3 API| R[R2 bucket]
     B -.->|signed URLs| R
   ```

   - The server serves the SPA, REST, SSE, `/mcp` (Streamable HTTP, personal tokens per ADR-P4) and later `/s/*`, all from one origin. Still **no CORS**.
   - **One replica only:**
     - the per-repo write lock and SQLite are per process;
     - `server.lock` in `/state` refuses a second process;
     - the compose file has no `replicas` and `restart: unless-stopped`.
   - MCP over stdio is not used in the container.
   - Signed R2 URLs (ADR-P1) go straight from the browser to R2, so the container doesn't carry the bytes.
2. **Server mode.** It is a new, explicit mode, turned on by `ANCESTRY_SERVER_MODE=on`, which the image sets.
   - **It requires auth.** If `ANCESTRY_AUTH` is unset, server mode turns it on. An explicit `off` stops the start with guidance.
   - **What changes in server mode:**
     - JSON logs to stdout;
     - the push scheduler (decision 7);
     - a not-configured start is allowed (decision 6);
     - Settings → Server is shown;
     - the `/mnt/user` warning (decision 11).
   - **Local mode (`ANCESTRY_SERVER_MODE` unset) is unchanged:** same files, same defaults, no wizard, manual push. The UX line "no setup wizard" stays true for it.
3. **Three volumes; the image holds only code.**

   | Mount | Holds | Mode |
   |---|---|---|
   | `/config` | `.ancestry-manager.toml` (optional, hand-edited, read-only to the app) · `server-settings.json` (app-written) · `secrets.json` (app-written) · `ssh/id_ed25519{,.pub}` · `ssh/known_hosts` | files 0600 (the toml may be 0644), folder 0700 |
   | `/state` | `index.db` (+WAL) · `auth.db` · `server.lock` · `mcp-http.json` · `blob-cache/` · `blob-outbox/` · `blob-uploads.log` · `thumbs/` · `thumbs-retired` · `.gitignore` | as today (0600 for databases and settings) |
   | `/data` | The data repo's git checkout only, including the tracked `.ancestry-layout.json` | git defaults |
   | `/blobs` (optional) | The local blob driver's folder, if R2 isn't used | as today |

   - Both `/state` and `/data` sit on an Unraid **pool path**: SQLite in `/state`, and git's many small writes in `/data`.
   - `/config` may be mounted read-only after setup. The app then reports wizard fields as read-only.
4. **Settings: four sources, one order.** From highest to lowest:
   1. environment variables;
   2. the hand-edited `.ancestry-manager.toml`;
   3. the app-written `server-settings.json` and `secrets.json`;
   4. defaults.
   - The app **never rewrites the toml**. Its comments and the owner's hand edits stay intact, and the existing parser stays.
   - The wizard and Settings → Server write only the two JSON files:
     - always atomically (temp file in the same folder, `fsync`, `rename`), at mode 0600;
     - **secrets** (S3 keys) only in `secrets.json`;
     - **never sent back to the browser** (the API answers `"set": true`).
   - A field whose value comes from a higher source is **locked** in the UI, with its source named: "set by the environment" or "set in the config file".
   - `ANCESTRY_CONFIG_DIR` names the folder holding all three files. The file name stays `.ancestry-manager.toml`; the default folder is `process.cwd()`, as today.
   - `scripts/` resolve settings through the same function as the server, so a CLI run inside the container (`docker compose exec … pnpm blobs:audit`) sees the same settings.
   - The time zone comes from the container's `TZ` variable (Unraid passes it). It isn't a wizard field, since changing a process's time zone needs a restart.
5. **`ANCESTRY_STATE_DIR`.** It names the state folder. The default is `<data repo>/.ancestry-manager-state` (today).
   - When set, it must be an absolute path. It must not be inside the data repo's tracked tree (under `.ancestry-manager-state` is allowed), and must not be the data repo or contain it.
   - The blob cache and outbox overlap checks (`blobs/config.ts`) apply to the new location.
   - The `.gitignore` (`*`) is still written into the folder.
   - `pnpm state:move --to <dir>` moves an existing folder. It refuses while the server runs (`server.lock`), copies, verifies by size and SQLite `integrity_check`, then removes the old copy only on success and prints the variable to set.
   - Local mode needs nothing new.
6. **Not-configured start (server mode only).**
   - **"Configured"** means a data repo root is resolved from one of the sources in decision 4 and is a valid data repo: a git work tree with the expected layout or an empty initialised repo.
   - **If it isn't configured**, the server:
     - opens `auth.db` in `/state` (which is why decision 5 comes first);
     - serves `/api/health`, the auth setup routes, the session, login and logout routes, the server-setup API, and the SPA shell;
     - answers 503 `setup-required` everywhere else.
   - **Wizard steps:**
     1. the setup code from the log (existing);
     2. the owner account (existing);
     3. the data repo: clone from GitHub with a generated deploy key, use an existing checkout in `/data`, or start an empty repo;
     4. binaries: R2/S3 tested with a put, get and delete of a test object, a local folder, or none;
     5. basics: the server's commit name and email, and the push interval;
     6. finish.
   - **No step after 2 is reachable without an owner session**, so no secret is accepted from an anonymous client.
   - **Finish:**
     - the clone runs, the full server context is built (index rebuild with progress) and the schedulers start, all **in place, without a restart**;
     - routes registered at start answer 503 until the context is ready;
     - if any step fails, the server stays in setup and shows the error, so it never runs half-configured.
7. **Git on the server, and the writer rule.**
   - **Credentials: a deploy key, generated in the wizard.**
     - `ssh-keygen -t ed25519 -N ''` writes `/config/ssh/id_ed25519{,.pub}` (0600/0644). The owner pastes the public key into the GitHub repo with **write** access.
     - Git uses it through `GIT_SSH_COMMAND="ssh -i /config/ssh/id_ed25519 -o IdentitiesOnly=yes -o UserKnownHostsFile=/config/ssh/known_hosts -o StrictHostKeyChecking=yes"`.
     - `known_hosts` is written from GitHub's **published** host keys, shipped in the code with their source ([GitHub's SSH key fingerprints](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints)). For another host, the owner supplies `/config/ssh/known_hosts`.
     - An HTTPS remote with a token is rejected: a personal access token reaches every repo the account can, while a deploy key reaches one repo.
   - **Writer rule:** the Unraid copy is primary, on branch `main`. The push scheduler, in server mode only:
     - **Timing:** it runs every `push_interval_minutes` (default 15). It also runs 60 s after the last approval or commit, debounced.
     - **Fetch first.** If `origin/main` is an ancestor of `HEAD`, it pushes. If `HEAD` is an ancestor of `origin/main` and the work tree is clean, it fast-forwards, and the index refreshes the changed entities. If both moved, it makes **a merge commit, never a rebase**, because the index, staging archive trailers and decision history reference commit SHAs that a rebase would rewrite.
     - **On a merge conflict** it aborts the merge and **stops pushing**. Committing locally continues. The owner sees a banner and an audit event (`git.sync.conflict`). Recovery means resolving on the Mac or by hand, then "Resume" in Settings → Server.
     - **Network or auth errors** back off (1, 2, 4 … up to 60 min). Status (last success, ahead/behind counts, last error) is shown to the owner only.
     - All of this runs under the per-repo write lock (ADR-P3).
   - **The Mac:**
     - **Normally** it uses the server (browser and MCP over the LAN with a personal token).
     - **For offline work in local mode:** pull before, push after; the server merges on its next run.
     - **Unsafe:** editing the same entity on both sides offline. That produces a conflict, which stops the server's push but loses nothing.
   - **Commit identity:** the acting user in auth mode (27.3). The server's own commits (scheduler merges, recovery) use the wizard's basics (`git_identity_name` / `git_identity_email`).
   - **Blob GC:** `blobs:gc --delete` runs on the server only, since it holds the upload ledger and is the primary copy. On the Mac it stays a read-only audit.
   - **26.7 T11** (now Story 26.10): the Unraid clone is re-pointed at the new repo and re-cloned (runbook step).
   - **Branches and tags (ADR-P6 decision 10):** from Story 29.10 the scheduler also pushes every persistent branch (force-with-lease, never main) and the `snap/`, `discarded/` and `merged/` tags. Main's rules above are unchanged.
8. **Image and runtime.**
   - **Base image:** `node:24-trixie-slim` (Debian 13; better-sqlite3 has glibc prebuilds). Multi-stage: build with pnpm, then a production install.
   - **Packages:** `git`, `openssh-client` and `tini` (as the entrypoint, for signals). ffprobe is optional and not included by default.
   - **Non-root:**
     - It runs with compose **`user: "99:100"`**, with no root at start and no privilege drop.
     - The image needs no writable path outside the volumes: `HOME=/state/home`, `TMPDIR=/state/tmp` and `GIT_CONFIG_GLOBAL=/state/home/.gitconfig` are created at start if missing.
     - The image contains no config, secrets or data. A test checks this.
   - **Building:** *(amended 2026-12-28, Story 28.8)* by GitHub Actions on every passing push to `dev` or `main`, smoke-tested, then published to GHCR as `:latest` / `:dev` / `:sha-<commit>` (version from `git describe`). Building locally with `docker compose build` still works for the Mac and development. *(Was: built on Unraid from a git checkout; GHCR later.)*
   - **Memory:** 512 MB minimum, 1 GB recommended (index rebuild, thumbnails, git).
9. **Network on the LAN.**
   - `HOST=0.0.0.0` inside the container, with the published port set from a compose variable (default 3000) and `MCP_TRANSPORT=streamable-http`.
   - Auth is on, so the existing network-bind rule is met. The existing plain-http warning stays.
   - `ANCESTRY_PUBLIC_ORIGIN` and `ANCESTRY_TRUST_PROXY` stay unset until Epic 30. `MCP_HTTP_TOKEN` is refused with auth on (27.4).
   - The Mac's MCP client uses `http://<unraid>:<port>/mcp` with a personal token. The MCP panel shows the LAN address (28.6).
10. **Health, shutdown, backup, upgrade.**
    - **Health:** `/api/health` stays the single public health route and gains `status: starting | setup-required | ready`. The Docker `HEALTHCHECK` passes for `setup-required` and `ready`. There is no separate `/healthz`.
    - **Push status** is never in the public health body.
    - **Shutdown:** the existing ordered shutdown is the contract. Compose sets `stop_grace_period: 120s` (the bounded steps add up to about 87 s; 28.3 review). Server mode adds a final push attempt bounded at 10 s, skipped when offline.
    - **Backup:**
      - GitHub holds the data and R2 holds the binaries.
      - `/config` and `/state` must be backed up: `auth.db`, plus **`blob-outbox/`, which holds uploads not yet in R2**. The index can be rebuilt.
      - Use the Appdata Backup plugin (it stops containers, so SQLite and the outbox are quiet), or the documented script (`docker compose stop`, copy, `start`).
    - **Upgrade and rollback:**
      - **migrations in `auth.db` and `index.db` are forward-only**, so back up `/state` before every upgrade;
      - roll back by redeploying the previous image tag with that backup (or a fresh index rebuild; `auth.db` needs the backup).
11. **Unraid specifics.**
    - **Paths:** appdata on a pool path (`/mnt/cache/appdata/ancestry-manager/{config,state,data}` or the pool's name), with the share's Exclusive Access on and the mover off.
    - **Never switch an existing `/state` between `/mnt/user` and a pool path.**
    - **Warning:** in server mode the app warns at start when `/state` or `/data` resolves under `/mnt/user` (it reads `/proc/self/mountinfo` for a `shfs`/FUSE mount).
    - **Install:** *(amended 2026-12-28, Story 28.8)* an Unraid Docker template (`docker/unraid/ancestry-manager.xml`) pulling the GHCR image, so Unraid's update badge and Update button work; settings left blank go through the first-run setup. Compose stays supported for other hosts, with all settings in one env file. *(Was: Compose Manager Plus with an env file next to the compose file.)*
12. **Later (Epic 30), not blocked by this design.**
    - Remote access, by Tailscale Serve or a reverse proxy with TLS, setting `ANCESTRY_PUBLIC_ORIGIN` and `ANCESTRY_TRUST_PROXY` (CIDR).
    - Cloud hosting and NFR31 (GHCR images were brought forward into Story 28.8).
    - Share links (27.5, 27.6) and MCP OAuth (27.8) follow.
    - The 2026-12-22 Vercel analysis is kept as Epic 30 background. Any cloud setup must keep one origin.

**Alternatives considered.**
- **Vercel front end + rewrite to a cloud API container (the 2026-12-22 plan).** Rejected for v1.5:
  - the 120 s limit on external rewrites cuts SSE and MCP streams;
  - Vercel has no fixed egress IPs to trust;
  - it needs two deploys;
  - the repo size made it wait for 26.7.
  - Kept as background for Epic 30.
- **Unraid XML template instead of Compose.** First rejected (it ties the setup to Unraid); **adopted 2026-12-28 (Story 28.8)** together with CI-published images, because only a template gets Unraid's native update flow. The Compose file stays for other hosts.
- **linuxserver-style image (s6, PUID/PGID, starts as root).** Rejected: compose `user:` gives a non-root process with no root phase and less code. PUID/PGID can be added later if a host needs it.
- **Docker named volumes instead of bind mounts.** Rejected: the owner wants the files visible in appdata for backups and inspection.
- **State folder kept inside the checkout.** Rejected: it mixes app state with the GitHub working tree, and the wizard needs `auth.db` before any repo exists.
- **The app rewrites `.ancestry-manager.toml`.** Rejected: it needs a TOML writer, loses comments and hand edits, and mixes secrets into a hand-edited file.
- **Two containers (app + Caddy) on the LAN.** Rejected: there's nothing for Caddy to do without TLS or a domain. It returns with Epic 30's reverse proxy.
- **Build on the Mac and push to a registry.** Rejected: the Mac is arm64 and the box amd64. **Superseded 2026-12-28 (Story 28.8):** GitHub Actions builds amd64 images and publishes them to GHCR with the workflow's own token.
- **Mac primary, server as a pull-only mirror.** Rejected: family edits on the server would have nowhere to go, and the Mac would have to be always on.
- **Rebase on sync.** Rejected: it rewrites SHAs that the index and the staging decision history reference. Merge commits keep them.
- **HTTPS + personal access token.** Rejected: too broad (every repo of the account). A deploy key is scoped to one repo.
- **A separate `/healthz`.** Rejected: `/api/health` is already public and in the setup phase. Adding `status` avoids a second route in the permission table.

**Consequences.**
- **28.2** touches every module that builds a state path (`index-db/database.ts`, `auth/store.ts`, `blobs/config.ts`, `attachments/{upload-ledger,content,audit}.ts`, `backup/import.ts`, `migrations/blob-migration.ts`, `server/context.ts`, `settings/mcp-http-settings.ts`, `attachments/thumbnails.ts`, and the scripts), behind one resolver. It also adds the config-folder resolver and the JSON settings files.
- **28.3** is smaller than first planned: shutdown already drains in order. It adds the server-mode switch, JSON logs, the health status and the final push.
- **28.5** is new code: the git sync service and scheduler. **28.6** is the largest story: the not-configured start, the setup API, the wizard UI and Settings → Server.
- **Local mode is unchanged:** every new setting defaults to today's behaviour, and the full test suite must pass unchanged.
- **The owner's MCP clients** move to a personal token on the LAN URL. The Mac's own `:3000` server keeps running for offline work.
- **Disk:** about 3.1 GB on the pool until 26.7 T11 (`.git` 2.8 GB, state 84 MB, working tree 200 MB), then about 350 MB. Memory: 0.5–1 GB.
- **26.7 T11** gains a step: re-clone the Unraid copy.

**Affects:** FR56, FR65, FR66, FR80, FR81, NFR16, NFR31; Stories 28.2–28.7, 10-1, 11-3 (superseded), 11-5 (split), 26.7 (T11), 27.7 (deferred MCP-panel item).

#### Decisions for the owner (Story 28.1)

Each was answered "accept the recommendation" (owner, 2026-12-25, standing instruction for the unattended run).

| # | Decision | Recommendation (accepted) |
|---|---|---|
| 1 | How server mode is turned on | Explicit `ANCESTRY_SERVER_MODE=on`, set in the image; it implies auth on |
| 2 | Settings the app writes | Separate `server-settings.json` + `secrets.json` in `/config` (0600, atomic); the toml stays hand-edited and read-only to the app |
| 3 | Config file name in `/config` | Keep `.ancestry-manager.toml`; `ANCESTRY_CONFIG_DIR` changes only the folder |
| 4 | Non-root | Compose `user: "99:100"`; no root phase; `HOME`/`TMPDIR` under `/state` |
| 5 | Base image | `node:24-trixie-slim` + git, openssh-client, tini |
| 6 | Push timing | Every 15 min, plus 60 s after the last approval or commit (debounced) |
| 7 | When both sides moved | Merge commit (never rebase); a conflict stops pushing, keeps committing, shows a banner and records an audit event |
| 8 | Credentials | ed25519 deploy key generated in the wizard; pinned GitHub host keys |
| 9 | Health | Extend `/api/health` with `status`; no `/healthz` |
| 10 | Stop time | `stop_grace_period: 120s` (raised from 60 s in the 28.3 review: the bounded shutdown steps add up to about 87 s); a final push bounded at 10 s |
| 11 | Backup | Appdata Backup plugin (stops containers) or the documented stop-copy-start script; back up `/state` before every upgrade |
| 12 | Where `/data` lives | On the pool next to `/state` (not the array) |
| 13 | Time zone | From the container's `TZ` (not a wizard field) |
| 14 | Blob GC | `blobs:gc --delete` on the server only |


---

#### ADR-P6: Git refs, branches and merge

**Status:** Accepted (2026-12-31, approved by the owner with Story 29.1: all thirteen recommendations accepted; see the answers at the end). The implementation contract is `docs/design/git-refs-spec.md`. This ADR replaces the Epic 29 plan in SCP 2026-12-22 §4.5 where they differ. The differences are listed under Consequences.

**Context.**
- *Surveyed on dev at cf99d42, and the data repo by counts only, on 2026-12-31.*
- **The plan predates what is now built.** SCP 2026-12-22 asked for ref names `snap/`, `ai/`, `hypo/` and `work/<user>/`, one worktree plus one index per branch, staging on main only, and per-entity merge with recorded reasoning. Since then:
  - **31.2 shipped a working branch with a single checkout.** `core/src/git/branches.ts` switches the one working tree with `git checkout`, refreshes the one index from the changed paths (`realign`), and keeps a discarded tip as `refs/discarded/<name>/<time>`. It is local mode only: the routes answer 409 in server mode.
  - **Staging works on whatever branch is checked out.** The switch is refused while an AI batch is open.
  - **Server mode is multi-user** (ADR-P4) and is the primary writer (ADR-P5). A HEAD switch there would change the branch under every user and agent at once.
  - **GitHub sync is main only:** it fetches `refs/heads/main --no-tags`, refuses off main and pushes main (`core/src/git/sync.ts`).
- **One repo root, one index.** `ServerContext` holds one `dataRepoRoot` and one `IndexDatabase` (`server/src/context.ts:103–104`). `withTransaction` takes both. Every route and tool reaches them through `ctx`, in about 600 places. The write lock (ADR-P3) is keyed by the resolved repo path (`transaction/repo-write-lock.ts:138`).
- **Measured (data repo, counts only):**
  - 2 local branches, 1 tag, no `refs/discarded/*` yet;
  - tracked files: 14,214, 28.6 MB;
  - `index.db` 52 MB;
  - `.git` 2.8 GB, since the history rewrite is still Story 26.10.
- **Spike on a scratch clone:**
  - `git worktree add` of a new branch took 1.1 s and 72 MB on disk; removing it took 0.7 s. Worktrees share the object store, so the 2.8 GB `.git` is not copied, and Epic 29 does not wait for 26.10.
  - Two worktrees committed at the same moment without trouble.
  - A branch already checked out in one worktree is refused in a second.
  - `git merge-tree --write-tree` (git 2.98 on the Mac, 2.47 in the `node:24-trixie-slim` image) reports a **content conflict when two branches change neighbouring frontmatter fields** of one entity: `birth_date` on one side, `birth_place` on the other. A field-level merge has no conflict there.
- **Refs outside heads and tags already exist:**
  - `refs/discarded/*` (31.2);
  - the 28.5 setup probe `refs/ancestry-setup/probe-*`, deleted at once.

  NFR28 forbids "non-standard ref structures". The export bundle (26.8) carries only branches and tags, so a discarded tip is silently lost on restore.
- **Merge commits:** ADR-P2's revert refuses merge commits. FR55 promises that any merge can be reverted with standard git.
- **Diffs:** the only field-level diff is the web `ProposedDiff` (Story 7.4: current entity vs proposed payload). Git diffs in core are path lists.

**Decision.**

1. **Branch model: main stays the checkout; every other open branch is a worktree.**
   - **main:** the data repo checkout (`dataRepoRoot`) stays on `main` permanently. Its index, write lock, staging and sync are as today.
   - **Other branches, opened on demand:**
     - Opening a branch, or a snapshot, adds a git worktree at `stateDir/worktrees/<key>/tree`, where `<key>` is a short hash of the ref name.
     - Each worktree has its own `index.db` and `index-head` in `stateDir/worktrees/<key>/`.
     - A new branch's index is seeded by copying main's `index.db` (SQLite `VACUUM INTO`, as 28.2 does) and catching up by path diff (`refreshIndexForPaths`). There is no full rebuild.
   - **A pool keeps open worktrees in check:**
     - at most `max_open_branches` (default 8);
     - closed after 30 minutes without a request;
     - when the pool is full, the least recently used idle one is closed;
     - a worktree with an open batch or a running merge is never closed.

     Closing removes the checkout (`git worktree remove`) but keeps the branch, its `index.db` and `index-head`, so reopening is a catch-up, not a rebuild.
   - **Request context:** every request resolves a *branch context* `{ ref, root, index, readOnly }`. Code that today takes `ctx.dataRepoRoot` and `ctx.index` takes the branch context instead. For main it is exactly today's pair. This is the one big refactor; 29.4 does it.
   - **The write lock stays keyed by the resolved root,** so it is per worktree: two agents on two branches write in parallel, and git's per-worktree `index.lock` and per-ref locks keep them apart. A merge into main takes main's lock, then the branch's lock, always in that order.
   - **The 31.2 switcher is rebuilt on this model.** It no longer moves HEAD. It chooses which branch this browser views and writes to. Server mode gets branches too, within permissions (decision 6); the 409 goes.
   - **Upgrade from 31.2:** at start, if the checkout's HEAD is not `main`:
     - with a clean tree, the start checks out `main` and logs that the old branch can now be opened from the switcher;
     - with uncommitted changes, it refuses to start, with the same message as 31.2's guard.
2. **Ref namespaces: only `refs/heads/*` and `refs/tags/*` persist.**

   | Ref | Purpose | Created by | Pushed | In export |
   |---|---|---|---|---|
   | `refs/heads/main` | the research | — | yes (as today) | yes |
   | `refs/heads/ai/<principal>/<slug>` | an agent's working branch | an agent or a user (`write`) | yes (decision 9) | yes |
   | `refs/heads/hypo/<slug>` | a hypothesis | a user (`write`) | yes | yes |
   | `refs/heads/work/<user>/<slug>` | a user's own workspace (29.9) | that user | yes | yes |
   | `refs/heads/<name>` (no prefix) | user-named branches, as in 31.2 | a user (`write`) | yes | yes |
   | `refs/tags/snap/<slug>` | a snapshot: an annotated tag, never moved | `write`; deleted by the owner only | yes | yes |
   | `refs/tags/discarded/<branch>/<time>` | a discarded branch tip (replaces `refs/discarded/*`) | the app, on discard | yes | yes |
   | `refs/tags/merged/<branch>/<time>` | a merged branch tip, which keeps its commits reachable | the app, on merge | yes | yes |
   | `refs/ancestry-setup/probe-*` | 28.5 write test | the setup check | pushed and deleted in one step | no |
   | `refs/remotes/origin/*` | git's remote-tracking refs | git | — | no |

   - Names pass `git check-ref-format --branch` and 31.2's `validBranchName` (at most 100 characters in total).
   - `<principal>` is the token's name for agents (lower-cased, slugged) and the username for users.
   - Ref names are not private data, but they are free text. Logs record ref keys, not names (NFR21).
   - **One-time migration:** existing `refs/discarded/<b>/<t>` refs move to `refs/tags/discarded/<b>/<t>` at start. There are none in the data repo today.
3. **NFR28 reading.** "Standard ref structures" means that everything the app keeps lives under `refs/heads/*` or `refs/tags/*`, so any git client, `git clone --mirror` or a bundle carries it. Prefixes inside those namespaces (`ai/`, `snap/` …) are ordinary names. A ref elsewhere is allowed only when it is created and deleted within one operation (the setup probe). No git notes, no `refs/replace`, no custom namespaces. The PRD's NFR28 gains that sentence.
4. **Routing rule: staging is main's inbox; a branch is reviewed as a whole.**

   | Caller | Target | Write |
   |---|---|---|
   | web user (`direct_execute`) | any branch they may write | applies at once (as today) |
   | personal token (`direct_execute`, Story 35.2) | `main` | applies at once only with `approve`; with `write` alone it is **staged** like an MCP write; recorded as the token (agent + user, `Via-Token`) |
   | MCP agent | `main` (the default) | **staged**, as today; agents may approve (decision 12) |
   | MCP agent | a branch it may write | **applies at once**, with full provenance; nothing is staged |
   | anyone | a snapshot | refused, `read_only_ref` |

   - **No new staging off main.** A proposal on a branch would be reviewed twice, once as a proposal and again in the branch review. Existing pending proposals on 31.2 branches stay readable and decidable on that branch. A branch with pending proposals cannot be merged until they are decided.
   - **The default stays as it is:** an agent that names no branch works on main and stages. For bulk or coherent work (an import, a family line, a GEDCOM batch, more than about 20 writes), the MCP instructions tell the agent to open an `ai/` branch first (`open_branch`) and to ask for review when done (`request_branch_review`). This is guidance, not a gate: the review queue shows both kinds.
   - `start_batch` takes an optional `branch`, so a batch's writes land there.
   - `processed_requests` stays global, in main's index, with a `branch` column. A retry of a `request_id` on another branch is refused with 409, the same rule as different arguments.
5. **Index, events and caches per branch.**
   - Each worktree's `index.db` holds everything the main index holds for that branch, including its own `batches` rows.
   - **Live events** (SSE) carry `branch`. The web refetches only for the branch it shows. A branch switch in the browser no longer drops every query; it changes the query keys.
   - **Blob cache and thumbnails are shared.** They are content-addressed (ADR-P1).
   - Settings, users, tokens and share links are app state, not branch state.
6. **API and MCP surface.**
   - **Naming the branch:** every MCP tool takes an optional `branch`. Every HTTP route takes the header `X-Rootline-Branch`; routes and bodies do not change. Omitted means `main`.
   - **Reads** (`get_entity`, `query`, `search`, the tree, `get_tree_quality` …) run against the branch context; on a snapshot they are read-only.
   - **The web** keeps the viewed branch in URL state (`branch`, omitted for main, via `useUrlState`). Internal links carry it, and the header and banner show it.
   - **New operations,** each with its capability, listed in `permissions.ts`:
     - `list_branches` (`read`)
     - `open_branch` (`write`; an agent may only create `ai/<its principal>/…`)
     - `discard_branch` (`write` on your own branch; `approve` for anyone else's; `main` never)
     - `request_branch_review` (`write`)
     - `get_branch_changes` (`read`)
     - `diff_entity` (`read`)
     - `merge_branch` (`approve`)
     - `update_branch_from_main` (`write`)
     - `create_snapshot` (`write`)
     - `list_snapshots` (`read`)
     - `delete_snapshot` (owner only: `settings`)
   - **Writing to someone else's `work/<user>/…` branch** is refused unless the caller is the owner.
   - **One branch-write policy (Story 35.3, review 2027-01-01 C-1).** Every rule about who may write, approve, delete, merge, discard, update or ask for review on which ref (read-only refs, main for workspace users and tokens, `work/` by username, `ai/` by the open commit's `opened_by_id`, plain and `hypo/` branches) is decided by one function, `decideBranchWrite` in `server/src/auth/branch-write-policy.ts`. The HTTP route wrapper (app.ts) and the MCP dispatcher call it once per call for everything that acts on the call's ref; the branch routes and tools that name a branch call it through `branchActionRefusal`. Its table lists every route and tool that isn't a read (deny by default: the server refuses to start with one missing), and `mcpToolGate` refuses a tool name that isn't in the permission table. A workspace user's approve does not override someone else's ownership.
   - Branch routes no longer answer 409 in server mode. The pinned MCP tool list and `local-mode-routes.txt` gain the new entries.
7. **Snapshots (29.2).**
   - **What a snapshot is:** an annotated tag `refs/tags/snap/<slug>` on a commit of main or of a branch. The tagger is the acting user. The message holds a title, a `reasoning:` block and `provenance:`, in the commit-message format.
   - **Immutable:** a move is refused, and only the owner may delete one.
   - **"The tree as of a snapshot"** opens the snapshot as a read-only branch context: a detached worktree from the same pool, with every read available.
   - **Comparing an entity with a snapshot** is decision 8's diff.
8. **Diff per entity (29.3).**
   - **Function:** core `diffRefs(repo, from, to, { types?, ids?, cursor, limit })`.
   - **Step 1, cheap:**
     - `git diff --name-status -z --no-renames <from> <to>` gives the changed paths;
     - paths map to ids by file name, which works for both ADR-P2 layouts, so a layout move is the same id on both sides;
     - the result is a summary: counts per type and change, plus a page of ids.
   - **Step 2, only for the requested page:**
     - read both versions with one `git cat-file --batch`;
     - parse them (`gray-matter`, the same parser as the store);
     - diff the fields as JSON pointers. Arrays of objects with `id` are matched by id, other arrays as sets or by position, as the schema says. The body is diffed line by line.
   - **Attachment records** compare `sha256`, never bytes.
   - **Output shape,** shared by the server and the web: `EntityChange { id, type, name, change: added|deleted|modified, fields: [{ path, before, after }], body? }`. `ProposedDiff` is generalised into one `EntityDiff` component.
   - **Scale:** a 2,000-entity branch costs one `git diff` for the summary. Pages are parsed on demand.
9. **Merge per entity, applied on main (29.6). Never a git merge commit on main.**
   - **Base:** `git merge-base main <branch>`.
   - **For each entity the branch changed:**
     - a three-way merge on parsed fields (base, main, branch);
     - a field changed on one side only is taken;
     - a field changed on both sides differently is a **conflict**, resolved by the reviewer per field. A body changed on both sides is a conflict as a whole.
   - **The reviewer** approves or rejects per entity, or the whole branch, with reasoning. Agents may too (decision 12).
   - **Graph validation runs before the commit.** It checks that:
     - every referenced id exists;
     - relations hold both ways;
     - nobody has more than two parents;
     - there are no ancestry cycles.

     A failure refuses the merge and lists the entities.
   - **The approved entities are written in one `withTransaction` commit on main** (atomic, NFR11). Its message is `merge(<branch>): <title>`, followed by lines in the 26.9 style:
     - `merged_from: <ref>@<sha>`
     - `merge_base: <sha>`
     - `merge_decisions_json:` with each entity's id, `decision`, `reasoning` and the resolved fields
     - `decided_by`

     `git log` stays the audit trail. No SQLite table holds decisions.
   - **Afterwards:** the branch tip is kept as `refs/tags/merged/<branch>/<time>`, which keeps every agent commit and its provenance reachable, and the branch is deleted. A hypothesis may be kept open instead (decision 13).
   - **Revert:** the merge commit has one parent, so `git revert` works (FR55). ADR-P2's refusal of merge commits is untouched. Undoing a single entity's merge is a new direct write that restores its pre-merge version from `merge_base`.
   - **Updating a branch from main** (`update_branch_from_main`) is the one place where a two-parent commit is made, on the branch and never on main:
     - the content comes from the same field-level engine;
     - the parents are the branch tip and main;
     - so the next merge base is correct. No rebase anywhere (ADR-P5 decision 7).
10. **Sync, push, export.**
    - **What sync pushes:** main as today, plus every persistent branch and tag in the table:
      - `refs/heads/*` other than main, pushed with `--force-with-lease`, because discard and delete move them backwards;
      - `refs/tags/{snap,discarded,merged}/*`;
      - a deleted branch is deleted on the remote too.
    - **Main** is never force-pushed. Fetch stays main only, plus tags. The Unraid server is the primary writer, and a branch is written by the copy that holds it.
    - **Server mode's scheduler** does the same. A push failure for a non-main ref is reported, but it does not stop main's push.
    - **Export bundles** already carry heads and tags, so after decision 2 they carry everything. The backup guide is corrected.
    - *As built (29.10):* the lease is what this copy last pushed, kept in `<state>/pushed-refs.json` rather than `refs/remotes/*` (a hand-run fetch fills those with refs the app never owned); a branch never pushed from this copy is pushed without force; a remote branch is deleted only when this copy pushed it and its tip is on the remote in a `discarded/`/`merged/` tag or main; snapshot tags are fetched by name, never one deleted here. Details: `git-refs-spec.md` §10 "As built (29.10)".
11. **Blob GC keeps blobs reachable from any persistent ref.**
    - A blob is kept while any attachment record at the tip of any branch or tag refers to it. The upload ledger rules (ADR-P1) still apply.
    - GC still runs on main's copy only.
    - Cost: one `git ls-tree` plus `cat-file` of the attachment records per ref, about 2,400 records per ref.
12. **One review surface (29.7).**
    - **Listing:** the review queue lists open proposals (main) and **branches waiting for review**: a branch is listed once its author calls `request_branch_review`.
    - **A branch item** opens its changes (decision 8), with approve or reject per entity or for the whole branch. It uses the same keys (j/k, a/r) and the same reasoning dialog.
    - **Agents may approve:** `merge_branch` with the `approve` capability (owner decision of 2026-12-19, unchanged).
13. **Hypotheses and workspaces (29.8, 29.9), as far as the ref model goes.**
    - **Branch metadata:** every branch starts with an empty "open" commit carrying `branch_title:`, `branch_purpose:` and `opened_by:` lines. The purpose travels with the branch when it is pushed and exported. There are no metadata files and no git config.
    - **A hypothesis** is a `hypo/` branch:
      - *promote* = merge (decision 9) with reasoning;
      - *abandon* = discard, keeping the tip as a `discarded/` tag, with reasoning in the tag message.
    - **Workspaces:** in server mode, the owner can set a user to work in `work/<user>/main` by default; the default is off. The owner reviews the workspace like any branch.
14. **Words.**
    - **Git branches:**
      - "branch" in the UI, as 31.2 already says;
      - "main" for the research;
      - "snapshot";
      - "Merge into main";
      - "Discard branch";
      - "Update from main".
    - **A family branch** (FR74, share links) becomes "family line" in the UI and the PRD, so the two never collide.
    - **An agent's branch** is labelled by its principal ("Claude's branch: Smith import").

**Alternatives considered.**
- **Keep the single checkout and switch HEAD (31.2) for Epic 29.** Rejected: one branch at a time for everyone, branches unusable in server mode (the primary writer), and every switch drops every cached query.
- **No checkouts: read and write branches straight from git objects** (`git show`, `hash-object`, `commit-tree`, `update-ref`). Rejected: every read and write path in core works on files. Rewriting the canonical store, index rebuild and transaction on objects is a larger change than a branch context, for 72 MB per open branch saved.
- **One index for all branches, with a `branch` column.** Rejected: every table and query gains the column, FTS indexes duplicate per branch anyway, and a broken branch could corrupt main's index. Separate files are simple to drop and rebuild.
- **Real `git merge` commits into main.** Rejected:
  - line-based merges conflict on neighbouring fields (spike);
  - a two-parent commit on main cannot be reverted under ADR-P2;
  - per-entity decisions and reasoning would have nowhere to live except a free-text message.
- **Rebasing branches onto main.** Rejected: rebases rewrite SHAs that the index, `processed_requests` and the decision lines reference (ADR-P5 decision 7).
- **Staging on every branch (today's 31.2 behaviour, kept).** Rejected (owner decision 4): a branch would be reviewed twice.
- **Git notes or custom ref namespaces for metadata or discarded tips.** Rejected: NFR28, and bundles and clones drop them.
- **A merge-audit table in SQLite.** Rejected: git is the audit trail (project-context §10); SQLite may only index what git holds.
- **Pushing nothing but main (as today).** Rejected (owner decision 9): an unpushed agent branch or snapshot dies with the disk.

**Consequences.**
- **Core and server gain a branch context.**
  - The roughly 600 uses of `ctx.dataRepoRoot` and `ctx.index` go through one resolver (29.4).
  - Every core read path already takes a root, so the change is mostly in the server.
  - Background jobs (sync, GC, backfills, catch-up) keep using main's context explicitly.
  - *As built (29.4, noted 2027-01-01):* the "one resolver" is an accessor model, not a function handlers call. `BranchPool` (`core/src/git/branch-context.ts`; by default 8 open and 30 min idle, set by `max_open_branches` / `branch_idle_minutes`) opens worktrees; the app.ts route wrapper and the MCP dispatcher acquire the request's branch and run the handler inside it with AsyncLocalStorage (`server/src/branch/acting-branch.ts`: `runInBranch`, `actingBranch`, `runInMain`); `installBranchAccessors` turns `ctx.dataRepoRoot` and `ctx.index` into getters for the acting branch, and `ctx.main` holds main's root, index and state folder for background work. Who may write on which ref is one function, `decideBranchWrite` (`server/src/auth/branch-write-policy.ts`).
- **What 31.2 users notice:**
  - the switcher looks the same but no longer moves HEAD;
  - switching is instant and refuses nothing (no "uncommitted changes" or "open batch" guard), because each branch has its own checkout;
  - "Discard" keeps the tip as a tag.
- **Server mode gains branches.** The Docker server's switcher appears, within permissions. Story 31.2's "local only" line is retired.
- **Cost per open branch:**
  - about 72 MB of checkout and about 52 MB of index, measured;
  - a first open is about 1 s plus a catch-up;
  - with 8 open branches, about 1 GB on the Mac or the Unraid pool. Closed branches keep only their index.
- **Pushes:** GitHub holds every branch and snapshot, which is a backup. Force-with-lease pushes on non-main branches mean the remote may lose an old branch tip, but its `discarded/` tag is pushed too.
- **Merges:** a merge on main is always one commit with one parent, and a branch's individual commits stay reachable through `merged/` tags. The PRD's FR59 (merging two entities, Story 10.4) reuses decision 9's graph validation and decision lines.
- **Words:** FR74's "branch of up to 10 generations" becomes "family line" (27.6 not yet built). Epic 30 and share links are otherwise unaffected: share links read main.
- **Harder:**
  - every new route has to say which branch context it uses;
  - tests need a worktree fixture, still on real ephemeral repos, never mocked;
  - GC and sync must enumerate refs.
- **Differs from SCP 2026-12-22:**
  - no worktree for main;
  - user-named branches (no prefix) kept;
  - discarded and merged tips are tags;
  - branches are pushed;
  - staging main-only, but existing branch proposals honoured;
  - a branch is selected by a header, not a body argument, on HTTP;
  - 29.4 builds the branch model before 29.2 and 29.3 (order below).

**Affects:**
- FR4, FR54, FR55, FR59 (shares the merge validation), FR74 (wording), FR76; FR77, FR78, FR79 (new); NFR11, NFR21, NFR28 (reading).
- ADR-P2 (reverts: unchanged; diffs read both layouts by id), ADR-P3 (lock per worktree root), ADR-P4 (capabilities above), ADR-P5 decision 7 (sync pushes branches and tags; main unchanged).
- Stories:
  - 31.2 (rebuilt by 29.4), 32.8 (sync), 10.4;
  - Epic 29 order: 29.4 → 29.3 → 29.2 → 29.5 → 29.6 → 29.7 → 29.10 → 29.8 → 29.9.

#### Decisions for the owner (Story 29.1)

| # | Decision | Recommendation |
|---|---|---|
| 1 | Branch model (1a) | main stays the checkout; other branches open as worktrees under `stateDir`, pooled (8 open, 30 min idle close), with their own index seeded from main's |
| 2 | The 31.2 switcher (1a) | Rebuilt: chooses the branch this browser views; no HEAD move; available in server mode too |
| 3 | Ref names (1b) | `ai/<principal>/…`, `hypo/…`, `work/<user>/…`, unprefixed user branches, `snap/` tags; discarded and merged tips as tags `discarded/…` and `merged/…` |
| 4 | Routing (1d) | Staging on main only (an agent's default, unchanged); on a branch, writes apply at once and the branch is reviewed as a whole; existing branch proposals stay decidable |
| 5 | NFR28 (1c) | Only `refs/heads/*` and `refs/tags/*` persist; anything else is created and deleted in one operation |
| 6 | How a request names its branch (1f) | MCP: an optional `branch` argument on every tool. HTTP: an `X-Rootline-Branch` header. Web: `branch` in the URL. Omitted means main |
| 7 | Who may do what (1f) | Create or write your own branch: `write`. Merge into main: `approve` (agents included). Discard someone else's branch: `approve`. Delete a snapshot: owner |
| 8 | Merge mechanism (1i) | Field-level three-way merge, applied on main as one single-parent commit with `merged_from`, `merge_base` and per-entity decisions; branch tip kept as a `merged/` tag; never a git merge commit on main |
| 9 | Push (1j) | Sync pushes every branch (force-with-lease, not main) and the `snap/`, `discarded/` and `merged/` tags; fetch stays main plus tags |
| 10 | Blob GC (1k) | Keep any blob referenced at the tip of any branch or tag |
| 11 | Hypotheses and workspaces (1m) | A hypothesis is a `hypo/` branch; promote = merge, abandon = discard. Workspaces off by default; the owner turns them on per user |
| 12 | Words (1n) | "branch", "snapshot", "Merge into main"; a family branch becomes "family line" |
| 13 | Story order | 29.4 (branch model) → 29.3 → 29.2 → 29.5 → 29.6 → 29.7 → 29.10 (push and GC) → 29.8 → 29.9 |

**Owner's answers (2026-12-31):** all thirteen recommendations accepted as written.

### Write pipeline (as built)

*Added 2027-01-01 (Story 35.18). How one write travels through the code today; the principles above (§API & Communication Patterns, ADR-P3, ADR-P4 §6.7, ADR-P6 §4) say why.*

1. **Entry.** HTTP: a route registered with `registerWriteRoute` (`server/src/routes/write-route-helper.ts`), `POST /api/<operation>` with the operation's arguments as the body; the web app adds `direct_execute: true` on routes registered with `allowDirect`. MCP: a tool in the tool table (`server/src/mcp-tools/tool-table.ts`, one entry per tool, built by `buildToolTable`), dispatched by `mcp-tools/register.ts`.
2. **Who and where.** The auth plugin (`auth/plugin.ts`) resolves the principal; `auth/permissions.ts` names the capability of every route and tool; the request's branch (`X-Rootline-Branch`, `?branch=`, or the MCP `branch` argument; default main) is acquired from the `BranchPool` and the handler runs inside it (`branch/acting-branch.ts`), so `ctx.dataRepoRoot` and `ctx.index` are the acting branch's.
3. **Policy.** `decideBranchWrite` (`auth/branch-write-policy.ts`) decides once, for both transports: refuse (read-only ref, someone else's branch, workspace-only user), stage, or apply. On main, whether a `direct_execute` call may apply at once is `mayWriteMainDirectly` (`auth/direct-write-policy.ts`): a person's session yes; a personal token only with `approve` (else staged); every token write is recorded as the token.
4. **The operation.** `stageOperation` (`operations/execute.ts`) runs the registry entry (`operations/registry.ts`): `parseArgs` → `validateAsync` → optional `existing` (answers `unchanged`, `exists` or `already_proposed` instead of a duplicate) → `buildPayload`. The provenance envelope is validated fail-closed (`provenance/validate.ts`).
5. **Routing rule (ADR-P6 §4).** On **main**: MCP writes and non-direct calls are **staged** (core `stage`, a proposal for the Review queue); a permitted `direct_execute` call is applied at once and recorded in the request ledger (`operations/direct-ledger.ts`). On a **branch**: the write is **applied at once** (`operations/apply-on-branch.ts`); the branch is reviewed as a whole when merged. Writes with no staged form (to-dos, uploads, batch start/end and the GEDCOM export; over HTTP also saved views and smart groups) are never staged; the branch-write policy decides which of them a workspace-only user may do on main. A person's session and local mode may apply a `direct_execute` call on main; a token only with `approve`.
6. **Apply.** `withTransaction` (core) takes the repo write lock (ADR-P3), validates the records and paths, writes the files, upserts the index (one SQLite transaction), commits with the provenance trailers, advances `index-head`, then notifies commit listeners (live `changed` events). Any failure rolls the files back.
7. **Retries.** `_request_id`: the same id with the same arguments answers the first result; other arguments are `409 request_id_reused`; a retry whose write mode changed (staged then direct, or the reverse) is `409 request_mode_changed`.
8. **Errors.** Expected thrown errors map to one Problem for both transports (`problem-mapper.ts`, `thrownProblem`): `503` busy, `503 blob_unavailable`, missing blobs, content problems. Logs and error bodies pass through the redaction module (`core/src/redact/`, `server/src/log-redaction.ts`): record ids are hashed and data-repo paths replaced.

Deleting records is web-only (no delete tools over MCP); `delete_conclusion` removes one fact from a person and is staged like any write on main.

### Decision Impact Analysis

#### Implementation Sequence (v0.1 work order)

1. Schema spec authored and published (`packages/schema`) — *blocks* all subsequent code.
2. Project bootstrap: pnpm workspaces + Vite SPA + server + core packages.
3. `core/canonical-store` — file I/O, frontmatter parsing, atomic git ops.
4. `core/schema-validation` — JSON Schema validation against frontmatter.
5. `core/index` — SQLite + FTS5 derived index, rebuild from files.
6. `core/withTransaction` — atomic-commit wrapper.
7. `core/gedcom` — minimal GEDCOM 5.5.1 parser + emitter + fidelity report.
8. `core/staging` — staging-directory + idempotency + review-queue table.
9. `server` — Fastify HTTP API + Anthropic MCP server (minimum tools for v0.1 Path B).
10. v0.1 acceptance: Path A (GEDCOM round-trip) + Path B (AI-peer extraction proof).

The web UI (`packages/web`) is *not* in v0.1 scope per the PRD's "schema spec before any UI code" commitment. v0.5 begins web UI work. Docker support is in v1.5 (Epic 28, ADR-P5).

#### Cross-component dependencies

- `core` depends on `schema` (for JSON Schema files).
- `server` depends on `core` and `schema` (for MCP tool definitions).
- `web` depends on the server's HTTP API (no direct dependency on `core` or `schema` — the SPA only knows JSON, not the canonical store).
- All packages share a root `tsconfig.base.json` and project references for fast incremental builds.

#### Decision-by-Requirement Matrix

| Requirement cluster | Architectural decisions satisfying it |
|---|---|
| FR1–7 (Canonical Storage & Identity) | Flat dir layout, YAML frontmatter shape, ULID stable IDs, JSON Schema spec, `core` data-access library, SQLite index |
| FR8–14 (Evidence & Provenance) | Schema spec defines three-layer model + surety enum + multi-statement-with-rank; `core` validates |
| FR15–24 (Sources & Artifacts) | Schema spec defines per-type fields; Annotorious for image-region annotation; place hierarchy in schema; **first-class `Attachment` entity (`AT-<ULID>`) with `attachments[]` reference array on Source/Artifact/Person/Event for multi-format files; per-kind `attachments/<kind>/` storage; `react-pdf` viewer; `unpdf` text extraction; `file-type` magic-byte sniff** (2026-05-18 edit) |
| FR25–32 (Capture & Ingest) | Universal inbox dir, EXIF capture in core, custom GEDCOM parser, `gray-matter` frontmatter |
| FR33–38 (Search & Discovery) | SQLite FTS5, smart-groups in derived index, backlinks via tag-match query |
| FR39–53 (MCP / AI-Peer) | `@modelcontextprotocol/sdk@^1.29` over stdio (native) or Streamable HTTP (Docker), RPC tool surface, hybrid staging dir + SQLite, ULID request_id idempotency |
| FR54–63 (Audit, Backup, Durability) | Git-as-audit-trail, AES-256-GCM + Argon2id encrypted backup (planned, Epic 10; not built), public+private repo split, one write lock per repo (ADR-P3) |
| FR64–70 (Web App Surface) | Vite + React 19 + MUI v9 + React Router v7 + Zustand + TanStack Query SPA, Fastify localhost-only |
| NFR1–7 (Performance) | SQLite + FTS5, derived index, atomic-commit-with-rollback, Vite build defaults |
| NFR8–15 (Reliability/Durability) | Plain-text canonical, `core/withTransaction`, restore-test docs, Node + standard git only |
| NFR16–22 (Security) | localhost-only Fastify natively; the LAN with auth on in Docker server mode (ADR-P4, ADR-P5), `node:crypto` AES-256-GCM and an Argon2id KDF for backups (planned, Epic 10; not built), no telemetry, separate data repo, visibility in data model |
| NFR23–29 (Integration) | MCP SDK pinned with stdio + Streamable HTTP transports, JSON Schema MCP tools published, custom GEDCOM parser with fidelity report, standard git only, gray-matter |

## Implementation Patterns & Consistency Rules

### Pattern Categories Defined

This section codifies conventions that any contributor — human or AI agent — must follow. Many derive from Step 4 decisions; a few are introduced here to close conflict surfaces those decisions opened up. Total: 6 categories, ~35 enforceable rules.

---

### Naming Patterns

#### TypeScript code

| What | Convention | Examples |
|---|---|---|
| Variables, functions, parameters | `camelCase` | `personId`, `getEntityById`, `surety` |
| Types, interfaces, classes, components | `PascalCase` | `PersonId`, `EntityFrontmatter`, `PersonCard` |
| Compile-time constants | `SCREAMING_SNAKE_CASE` | `DEFAULT_SURETY`, `MAX_BATCH_SIZE` |
| Type-aliased branded IDs | `PascalCase` with `Id` suffix | `PersonId`, `SourceId`, `RequestId` |
| Enum values (string unions) | `snake_case` (matches data) | `'private' \| 'family_only' \| 'public'` |
| Generic type parameters | Single capital letter | `T`, `E`, `R` |

#### Files & directories

| What | Convention | Examples |
|---|---|---|
| React component files | `PascalCase.tsx` | `PersonCard.tsx`, `ReviewQueue.tsx` |
| All other TypeScript files | `kebab-case.ts` | `canonical-store.ts`, `gedcom-parser.ts` |
| Test files (co-located) | `<source>.test.ts` | `canonical-store.test.ts` |
| Type-only files | `<name>.types.ts` | `entity.types.ts` |
| JSON Schema files | `<entity>.schema.json` | `person.schema.json` |
| Directories | `kebab-case` | `packages/server`, `core/canonical-store` |

#### Operation names (MCP tools, HTTP endpoints, internal APIs)

- **All operation names are `snake_case`.** Reason: MCP tool names use `snake_case` by convention, and we share operation names across MCP and HTTP surfaces. Examples: `create_source`, `get_entity`, `attach_to_entity`, `propose_evidence`, `approve_staged_write`, `start_batch`.
- **Verb-first ordering.** `create_source`, not `source_create`. Matches imperative-mood operation semantics.

#### Stable ID surface

- **Type prefix is part of the ID.** Always reference an entity as `P-01HX5K3...`, never as `01HX5K3...`. Even within type-known contexts (e.g., the `people/` directory), file names include the prefix.
- **IDs are opaque strings.** Never parse a ULID for sorting, equality, or display logic. Use the ULID library's exported helpers if you need monotonic ordering.

---

### Structure Patterns

#### Project organization (within each package)

```
packages/<name>/
├── src/
│   ├── index.ts                 (public API; exports for consumers)
│   ├── <feature>/               (organized by feature, not by file type)
│   │   ├── <name>.ts
│   │   ├── <name>.test.ts       (co-located tests)
│   │   └── <name>.types.ts      (where the type surface is large enough to split)
│   └── types/                   (cross-cutting types only)
├── dist/                        (gitignored build output)
├── package.json
├── tsconfig.json                (extends root tsconfig.base.json)
└── vitest.config.ts             (per-package, where needed)
```

**Rules:**

- **Tests co-located with source.** No `__tests__/` directory; no `tests/` directory at the package level. Reason: Vitest convention (2026 standard); easier to find tests for a given file.
- **Organize source by feature, not by file type.** A feature is a cohesive capability area (e.g., `gedcom/`, `staging/`, `canonical-store/`). Within a feature, files can include logic, types, helpers, and tests. *Do not* create top-level `components/`, `hooks/`, `utils/` directories.
- **Public API only via `index.ts`.** Consumers import from the package root, not deep paths. Each package's `index.ts` is the documented API.
- **`types/` is cross-cutting only.** Feature-local types live with the feature.

#### Web SPA (`packages/web`) layout

```
packages/web/src/
├── App.tsx
├── main.tsx
├── routes/                      (React Router v7 route config + components)
├── features/                    (one folder per feature area)
│   ├── inbox/
│   ├── review-queue/
│   ├── person/
│   ├── source/
│   └── artifact/
├── ui/                          (cross-feature MUI-derived design primitives)
├── api/                         (HTTP client; one file per operation group)
├── stores/                      (Zustand stores; one per cross-cutting state slice)
└── types/                       (shared TS types; usually re-exports from packages/schema)
```

---

### Format Patterns

#### API response and JSON formats

- **No response envelope on success.** A successful operation returns the resource or operation result directly. *Not* wrapped in `{data: ..., error: null}`.
- **Errors use Problem Details (RFC 9457).** Every error response — HTTP or MCP — uses the same shape:

  ```json
  {
    "type": "https://ancestry-manager.dev/errors/<slug>",
    "title": "<short>",
    "status": <http-status>,
    "detail": "<message>",
    "instance": "request:01HX..."
  }
  ```

- **JSON field naming: `snake_case`.** Matches the canonical store's YAML frontmatter and the MCP tool argument convention. Examples: `request_id`, `created_by`, `target_entity`, `prompt_template_id`. *Not* `requestId`.
- **Dates in JSON: ISO 8601 strings, UTC.** Format `YYYY-MM-DDTHH:mm:ss.sssZ`. Never Unix timestamps. Internally, `Date` objects.
- **Booleans as `true` / `false`.** Never `0` / `1`, never strings.
- **Null vs missing.** `null` means "explicitly known to be absent." Missing field means "not set." Use the YAML/JSON Schema's nullable flag explicitly where both are valid.
- **Arrays for cardinality > 1, scalar for singleton.** Never wrap a single scalar in an array unless the schema explicitly says it's a list.

#### Internal type representations

- **Branded ID types in TypeScript.** All entity IDs are tagged types to prevent passing a `SourceId` where a `PersonId` is expected:

  ```ts
  type PersonId = string & { readonly __brand: 'PersonId' };
  type SourceId = string & { readonly __brand: 'SourceId' };
  ```

- **Date types: `Date` internally, ISO strings at boundaries.** Convert at the parser/serializer layer in `core`. UI components receive `Date` from `api/` after deserialization.
- **Decimal/numeric types.** None in MVP — no monetary or precise-decimal data.

---

### Communication Patterns

#### HTTP API conventions

- All operation endpoints are `POST /api/<operation_name>` with JSON body.
- Idempotent reads (`get_entity`, `query`, `search`, `list_staged_writes`) may use `GET /api/<operation_name>?...` as a convenience for the SPA; Fastify routes them to the same handlers as POST.
- Every request carries a `request_id` header (ULID, generated client-side or server-side if absent). Echoed in responses for traceability.
- CORS is *off* in MVP (localhost-only, no cross-origin). Don't add CORS middleware "just in case" — when share links ship, the auth middleware introduction will revisit.

#### MCP tool conventions

- Tool names match HTTP operation names exactly (`create_source` is the same operation on both surfaces).
- Tool argument schemas are JSON Schema 2020-12, lifted directly from `packages/schema/spec/json-schema/` where applicable.
- Tool results: structured JSON for success; Problem-Details for errors; no plain-text "say to user" content (the AI client formats output for the user, not the tool).
- Required AI-provenance fields: `model`, `version`, `prompt_template_id`. Fail with Problem-Details `validation` error if absent on any write tool.

#### State management (web SPA)

- **Server state: TanStack Query only.** Never duplicate server data into Zustand. Use TanStack Query's cache invalidation (e.g., on a mutation, invalidate related queries — `["entity", id]`, `["staged-writes"]`, etc.).
- **Client state: Zustand stores, one per cross-cutting concern.** Examples: `useReviewQueueFilterStore`, `useInboxSelectionStore`. Don't create a single mega-store.
- **Mutation pattern.** All writes go through TanStack Query mutations. Never call `fetch` directly from a component. The `api/` layer wraps every operation in a typed function; mutations call that function and invalidate caches on success.
- **Optimistic updates: only for surety changes and approve/reject decisions.** For entity creation/update, *don't* optimistic-update — the server may return an edit, validation error, or staging behavior that the optimistic update can't anticipate.

#### Logging (Pino, server-side)

Standard log fields on every record:

| Field | Type | When |
|---|---|---|
| `time` | ISO 8601 string | Always (Pino default) |
| `level` | `'trace' \| 'debug' \| 'info' \| 'warn' \| 'error' \| 'fatal'` | Always |
| `msg` | string | Always |
| `request_id` | string (ULID) | On any request-scoped log |
| `operation` | string | For operation-scoped logs |
| `entity_id` | string | When the log refers to a specific entity |
| `provenance` | `'human' \| 'agent:<id>'` | For audit-trail-relevant logs |
| `batch_id` | string | When inside a batch |

- **Never log canonical-store content.** Never log raw entity bodies, Source images, or Note text. Privacy floor (NFR21). Logging IDs and shape (e.g., "created Source S-01H... with 3 attachments") is fine.
- **As built (Story 35.6): every log line passes one redactor.** The server's pino loggers (ctx.logger and Fastify's) use `serverLoggerOptions()` (`server/src/log-redaction.ts`): key-based `redact` for secrets, plus a `logMethod` hook that runs every string and every value through core's `redactText` / `redactError` (`core/src/redact/`). In the output, record ids appear as the type prefix plus a stable hash (`entity_id: "S-#3f9a1c2b"`, the first 8 hex of sha256 of the id: lines still correlate, and someone with the repo can find the record); paths under the data repo as `<data-repo>/<folder>/…`; URL credentials, tokens and query strings are dropped. Request logs carry the route template, never the URL. Git errors (`GitError`) never carry argv (commit messages, identities, paths, URLs): subcommand, exit code, stderr (redacted in logs). 5xx bodies of type `internal` say only "Something went wrong on the server … request <id>" (other 5xx details are redacted); the original detail is logged under the request id. Names cannot be recognised in free text, so the sources that carried them (query strings, git argv, raw 500 details, YAML and JSON error snippets, repo-relative paths in git stderr) are removed where they start. Review 35.6: object keys are redacted like values and secret-named keys censored at any depth; child-logger bindings go through the redactor (`createServerLogger`, Fastify's `childLoggerFactory`); text over 64 KiB is cut before redaction; the state folder prints as `<state>/…`. Known limit: a name inside arbitrary exception text can still reach a log line.
- **Default log level: `info` in production, `debug` in dev.**

---

### Process Patterns

#### Error handling (across server, MCP, and SPA)

- **Server-side: every endpoint catches.** A Fastify error handler converts every unhandled exception to a Problem-Details response and logs it at `level: error` with the request_id. No raw stack traces or internal type names leak to the client.
- **Client-side: TanStack Query error boundaries.** Each route has an error boundary that catches mutation/query failures and renders a Problem-Details-aware error component. Hard crashes (uncaught throws) surface a top-level error fallback.
- **MCP: tool handlers always return success or Problem-Details.** Never throw past the tool boundary — the MCP SDK's behavior on uncaught throws is to surface them as protocol errors, which is less informative for the AI client than a structured error.
- **User-facing messages.** Problem-Details `title` is short and user-readable; `detail` is operator-readable. The web UI surfaces `title` to the user and `detail` only behind a "show details" expander.

#### Loading states

- **TanStack Query's `isPending` / `isFetching` are authoritative for server state.** Don't duplicate.
- **Pages render skeletons during initial load,** never blank or full-page spinners. MUI's `<Skeleton>` is the default.
- **Mutation in flight: disable the trigger control + show inline spinner on the control.** Never blanket-block the page.

#### Validation timing

- **Client-side validation: React Hook Form + Zod, derived from JSON Schema** (`json-schema-to-zod`). Catches obvious errors before submit. *(Superseded as built: hand-written checks in plain controlled MUI inputs; see § Forms.)*
- **Server-side validation: authoritative.** Even if the client validates, the server validates again against the same JSON Schema and returns Problem-Details on failure. The client never relies solely on its own validation.

#### Tests

- **`core` package tests use real ephemeral git repos.** Each test creates a tmpdir, `git init`s, runs the operation, asserts. *Do not* mock git operations — the brief about backup-restore-tested (NFR12) and atomic commits (NFR11) means git's actual transactional behavior is part of what we're testing.
- **`server` integration tests use Fastify's `inject()` method** to exercise routes without a real network port.
- **MCP server tests use the MCP SDK's in-process testing helpers** to simulate tool calls without a real client.
- **`web` component tests use Vitest + React Testing Library.** No Storybook in MVP.
- **No fixtures with real ancestor data.** All test data uses synthetic ancestors or public-domain examples.

---

### Cross-Cutting AI-Agent Rules (specific to this product)

These are rules every AI agent contributing code MUST follow:

1. **Never write to the canonical store outside `core`.** All file I/O, git operations, and SQLite access go through the `core` package's `withTransaction()` helper. *No exceptions.* If a feature needs a capability the data-access library doesn't expose, add it to `core`, write tests, then call it.
2. **Every MCP write tool validates AI provenance.** Headers/metadata must include `model`, `version`, `prompt_template_id`. Fail closed — reject with Problem-Details `validation` error if absent.
3. **Every entity reference uses ULID, never display labels.** A `[[person:Otto Reppot]]` link is invalid. Always `[[person:P-01HX...]]`.
4. **Schema changes require a migration.** Bumping `schema_version` in frontmatter requires a corresponding migration script in `packages/core/src/migrations/`. Migration is idempotent and forward-only.
5. **Atomic commits at the logical-operation boundary.** A user action or AI write that touches three files commits as ONE git commit, with a structured commit message including request_id and provenance. Never commit per-file.
6. **Idempotent on retry.** Every MCP/HTTP write checks the request_id against the recent-processed table; duplicates return the original response without re-applying.
7. **Visibility classification is data-model-only in MVP.** Don't add server-side enforcement of visibility (FR68 — UI-deferred to post-MVP). But the field must be present on every entity, default `private`.
8. **No silent autocorrect.** Any system-driven normalization that *changes* user-entered data must produce a staged write the user reviews. Pure-display formatting (date format, name capitalization on render) is fine without staging.
9. **Standard git only.** No custom git extensions, no LFS, no submodules, no signed commits as a hard requirement. Solo developer may opt in to commit signing locally; the repo never *requires* it.
10. **No telemetry, ever.** No outbound HTTP calls except user-initiated `git push`. This includes "anonymous error reporting" — even Sentry is forbidden.

---

### Pattern Examples

**Good — operation handler:**

```ts
// packages/server/src/routes/create-source.ts
import { withTransaction } from '@ancestry-manager/core';
import { createSourceSchema } from '@ancestry-manager/schema';

export const createSourceRoute = async (req, reply) => {
  const args = createSourceSchema.parse(req.body);
  const result = await withTransaction(async (tx) => {
    const id = newSourceId();
    await tx.writeEntity('source', id, args);
    return { id, status: 'staged' as const };
  }, {
    requestId: req.headers['x-request-id'] ?? newRequestId(),
    provenance: { kind: 'human' },
    operation: 'create_source',
  });
  return reply.send(result);
};
```

**Anti-pattern — direct file write:**

```ts
// ❌ NEVER DO THIS
import { writeFileSync } from 'node:fs';
writeFileSync(`./people/${id}.md`, content);
```

**Anti-pattern — wrapped success response:**

```ts
// ❌ NEVER DO THIS
return reply.send({ data: { id }, error: null });
```

**Good — TanStack Query mutation in SPA:**

```ts
// packages/web/src/features/source/use-create-source.ts
export const useCreateSource = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.createSource,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['staged-writes'] });
      queryClient.invalidateQueries({ queryKey: ['inbox'] });
    },
  });
};
```

---

### Enforcement Guidelines

- **Pre-commit hook (optional, recommended):** runs ESLint + Prettier on staged files. Solo dev may opt-in.
- **CI (post-MVP):** runs `pnpm -r build`, `pnpm -r test`, `pnpm -r lint` on every push to the public repo. Not blocking in MVP since there's no CI yet.
- **Schema-validation as a forcing function:** every write through `core` is validated against JSON Schema. Code that bypasses `core` (anti-pattern #1) will produce schema-invalid markdown that fails the next index rebuild — this is the canary.
- **AI agent prompt hygiene:** the public README + project-context.md (when authored, post-MVP) explicitly cites these rules so any AI agent contributor is briefed up front.

## Project Structure & Boundaries

### Repository Topology

Two repositories, per PRD FR63 / NFR20:

1. **`ancestry-manager/`** — public open-source GitHub repo containing the application code, schema spec, and MCP tool definitions. Structured as a pnpm-workspaces monorepo.
2. **`ancestry-manager-data/`** — private GitHub repo containing the user's canonical genealogical store. *Never* in the application repo.

---

### Complete Project Directory Structure — Application Repo

*As built (regenerated 2027-01-01, Story 35.18). The v0.1 plan's tree (one route file per operation, one file per MCP tool, `backup/encrypt.ts`, `vitest.workspace.ts`, `.eslintrc.cjs`, `docs/adrs/`, …) is in git history; it no longer matched the code. Only folders and the files worth knowing are listed; tests sit next to their source (`*.test.ts(x)`).*

```
ancestry-manager/
├── .github/
│   ├── workflows/ci.yml                    (install, audit, build, typecheck, lint, Vitest, Playwright;
│   │                                        image build + smoke test + GHCR publish on dev/main/v* — docs/operating/ci-cd.md)
│   └── dependabot.yml                      (npm, docker, github-actions → dev; minor/patch grouped)
├── .nvmrc                                  (24)
├── package.json                            (engines node >=24, packageManager pnpm@9.15.9, overrides)
├── pnpm-workspace.yaml, pnpm-lock.yaml
├── tsconfig.base.json, tsconfig.json       (project references)
├── eslint.config.js                        (flat config; also the checkable UI rules)
├── .prettierrc.json
├── vitest.config.ts                        (test.projects: schema, core, server, web, scripts)
├── run.sh                                  (owner's native dev loop: build, server watch, web watch)
├── README.md, CHANGELOG.md, LICENSE, CLAUDE.md
├── tools/build-info.mjs                    (version/revision/build time into the web bundle and dist/build-info.json)
├── test-support/clean-env.ts               (test environment hygiene)
├── design/                                 (design system handoff: colours, type, UI kits, screenshots)
├── docker/
│   ├── Dockerfile                          (node:24-trixie-slim; final stage adds git, openssh-client, tini,
│   │                                        libnss-wrapper, ffmpeg (ffprobe); HEALTHCHECK healthcheck.mjs, 180 s start)
│   ├── docker-compose.yml, stack.env.example
│   ├── entrypoint.mjs, healthcheck.mjs, smoke.sh, backup-appdata.sh
│   └── unraid/                             (Unraid template)
├── docs/
│   ├── how-it-works.md
│   ├── operating/                          (running natively / with Docker, Unraid, auth mode, MCP over HTTP,
│   │                                        blob store, backup and restore, CLI, CI/CD)
│   ├── design/                             (implementation contracts: blob-storage-spec, identity-access-spec,
│   │                                        server-deployment-spec, git-refs-spec; rootline-app/PLAN.md is historical)
│   └── ui/                                 (ui-rules.md — binding for every screen; patterns, keyboard, voice, naming)
├── scripts/                                (CLIs run with tsx: index rebuild, backup export/import, blob audit/gc/
│   │                                        migration, auth users and tokens, artifact prefix check, perf, state move)
│   └── repo/                               (repo-wide guard tests: dependency hygiene, UI rules, comment markers)
└── packages/
    ├── schema/
    │   └── spec/
    │       ├── SPEC.md                     (the data spec: record types, ID prefixes, folders, citations)
    │       └── json-schema/                (one JSON Schema 2020-12 per record type + shared fragments)
    ├── core/src/                           (data access; no HTTP)
    │   ├── index.ts                        (the package's public API)
    │   ├── ids/                            (ULID ids with type prefixes: P-, S-, EV-, AR-, PL-, AT-, AL-, PH-, CL-, TD-, …)
    │   ├── canonical-store/                (paths.ts: folder + bucket per record; read, write, parse-frontmatter, layout, reshard)
    │   ├── schema-validation/              (Ajv validator over packages/schema)
    │   ├── transaction/                    (with-transaction.ts: the one write path; repo-write-lock.ts (ADR-P3);
    │   │                                    idempotency.ts: processed_requests; commit-listeners.ts)
    │   ├── staging/                        (stage, approve, reject, bulk, update-payload, archive, batch commit buffer)
    │   ├── index-db/                       (derived SQLite: schema.sql, upsert.ts, rebuild.ts, search (FTS5), query,
    │   │                                    attachment-text.ts (PDF text, rebuilt from the state-folder cache), todos, photos, collections)
    │   ├── git/                            (exec.ts (git + gitEnv), commit, log, diff, index-head.ts, branch-context.ts (BranchPool),
    │   │                                    branches, branch-open, snapshots, ref-names, refs-util, merge-* (plan, engine, ledger,
    │   │                                    message, graph), sync, sync-refs, upstream)
    │   ├── blobs/                          (BlobStore: local.ts, s3.ts, cached.ts (read-through cache + outbox), keys, config)
    │   ├── attachments/                    (kind rules, content, blob audit, upload ledger, blob history, remote tips)
    │   ├── auth/                           (auth.db store: users, sessions, tokens; passwords via @node-rs/argon2)
    │   ├── access/                         (principal.ts; share-link redaction is planned, 27.5/27.6)
    │   ├── config/                         (paths.ts: stateDir(), the only state-folder resolver; settings, app settings,
    │   │                                    branch roots, server lock, state move)
    │   ├── backup/                         (unencrypted export/import bundles + blob I/O; encryption is Epic 10, not built)
    │   ├── redact/                         (log and error redaction: record ids hashed, data-repo paths, git stderr, secrets)
    │   ├── gedcom/                         (custom 5.5.1 parser, GEDCOM 7 emitter, fidelity reports)
    │   ├── migrations/                     (forward-only data migrations, e.g. 2026-05-18-attachments-as-entities.ts)
    │   ├── events/, dates/, relations/, slug/, perf/, types/, util/
    │   └── comment-markers.test.ts         (no story/review markers in core comments)
    ├── server/src/                         (Fastify 5 HTTP API + MCP server)
    │   ├── index.ts                        (start-up and the ordered shutdown)
    │   ├── app.ts                          (buildApp: plugins, permission + branch-write checks on every route, routes)
    │   ├── context.ts                      (ServerContext: ctx.dataRepoRoot/ctx.index = the acting branch, ctx.main, ctx.branches)
    │   ├── operations/                     (the write registry: one file per operation with parseArgs, validateAsync,
    │   │                                    existing, buildPayload, apply; registry.ts, execute.ts (stageOperation),
    │   │                                    apply-on-branch.ts, direct-ledger.ts)
    │   ├── routes/                         (HTTP routes; write-route-helper.ts: registerWriteRoute({ allowDirect }))
    │   ├── mcp.ts, mcp-tools/              (tool-table.ts: every MCP tool as a table entry; tool-entry.ts; branch-tools.ts;
    │   │                                    upload-attachment-tool.ts; limits.ts)
    │   ├── mcp-text-format.ts              (the MCP server instructions text)
    │   ├── problem-details.ts, problem-mapper.ts (RFC 9457 bodies; one mapper for thrown errors, HTTP and MCP)
    │   ├── auth/                           (permissions.ts: every route and tool; plugin.ts: sessions, tokens, CSRF;
    │   │                                    acting.ts; direct-write-policy.ts; branch-write-policy.ts; local-mode-routes.txt)
    │   ├── branch/                         (acting-branch.ts: AsyncLocalStorage branch per request; workspace.ts; per-branch-state.ts)
    │   ├── transport/                      (stdio.ts, streamable-http.ts (/mcp), http-exposure.ts, local-origin-guard.ts)
    │   ├── provenance/validate.ts          (the AI provenance envelope; fails closed)
    │   ├── log-redaction.ts                (pino options and the redacting child logger factory)
    │   ├── plugins/                        (error handler, request id, request logging, static SPA)
    │   ├── attachments/                    (PDF text extraction queue and resume, ffprobe metadata, thumbnails, blob GC gate)
    │   ├── git-sync/                       (push scheduler (server mode), deploy key, GitHub host keys)
    │   ├── server-setup/, server-mode.ts   (first-run setup, mount checks, server mode)
    │   ├── quality/, tree/, photos/, collections/, settings/, perf/
    │   ├── live-events.ts                  (the `changed` event stream)
    │   └── names.ts                        (record names for the web app)
    └── web/
        ├── playwright.config.ts, e2e/      (Playwright: phone, small-tablet, tablet, desktop, phone-360 (@narrow))
        ├── vite.config.ts                  (no production source maps unless ROOTLINE_SOURCEMAP=1)
        └── src/
            ├── main.tsx, App.tsx, router.tsx (routes; screens load through lazy-screen.ts)
            ├── shell/                      (RootlineShell, BranchSwitcher, NavDrawer, ShellSearch, sections)
            ├── api/                        (the only place that calls fetch: client.ts + one module per area)
            ├── auth/, branch/, live/, theme/, ui-kit/
            ├── routes/                     (thin route modules, lazy-loaded)
            ├── features/                   (one folder per area: person, source, artifact, place, tree, albums, photos,
            │                                collections, review-queue, history, inbox, search, quality, todos, settings, …)
            └── ui/                         (shared building blocks: AppDialog, ConfirmDialog, CompareDialog, MergeConflictField,
                                             side-panel, format-relative-time, IdCopy, EntityLink, useUrlState, …)
```

---

### Complete Project Directory Structure — Private Data Repo

```
ancestry-manager-data/                      (user's private GitHub repo)
├── .gitignore                              (excludes index.db, OS junk)
├── .ancestry-manager.toml                  (runtime config: encryption salt
│                                            rotation, Ancestry-image strategy,
│                                            etc.)
├── README.md                               (user's notes; not published)
├── people/
│   ├── P-01HX5K3J9P0E2VKQ8M2NWNZA0X.md
│   └── ...
├── sources/
│   └── S-01HX....md
├── places/
│   └── PL-01HX....md
├── artifacts/
│   └── AR-01HX....md                        (older artifacts may be A-01HX....md, still valid)
├── events/
│   └── E-01HX....md
├── inbox/                                  (untriaged Sources)
│   ├── S-01HXabc.md
│   └── ...
├── staging/                                (AI-peer staged writes, batch-organized)
│   ├── batch-2026-09-15-reppots/
│   │   ├── 01HXFK....md                    (one file per staged write)
│   │   └── ...
│   └── batch-.../
├── attachment-records/                     (AT-<ULID>.md — first-class Attachment entities)
│   ├── AT-01HX....md                       (frontmatter: kind, mime, local_path, sha256, …)
│   └── ...
├── attachments/                            (binary files referenced by Attachment entities)
│   ├── img/                                (scan images, photos: jpg, png, heic, tiff, webp)
│   ├── doc/                                (PDFs)
│   ├── audio/                              (mp3, wav, m4a, ogg)
│   ├── video/                              (mp4, webm, mov)
│   ├── text/                               (transcripts: txt, md, srt)
│   ├── gedcom/                             (ged, gedcom, gdz)
│   └── bin/                                (generic binary fallback)
├── reports/                                (generated artifacts)
│   ├── gedcom-roundtrip-2026-05-15.md      (Path A fidelity report)
│   ├── backup-restore-test-2026-09-01.md
│   └── ...
└── .ancestry-manager-state/                (NOT git-tracked — gitignored)
    └── index.db                            (SQLite derived index)
```

---

### Architectural Boundaries

#### Package dependency graph

```
   schema  (leaf — no internal deps)
     ▲
     │
    core  ───────────────┐
     ▲                   │
     │                   │
   server              [tests]
     ▲
     │
   web (only via HTTP/JSON API; no source-level dep on server)
```

**Strict rules:**

- `schema` depends on nothing internal.
- `core` depends only on `schema`.
- `server` depends on `core` + `schema`.
- `web` depends on nothing internal at runtime; type re-exports from `schema` are pulled in at build time only.
- *No circular dependencies.*

#### API boundaries

| Boundary | Mechanism | Direction |
|---|---|---|
| **External (AI client) → server** | MCP stdio (native) or Streamable HTTP (Docker) | inbound |
| **External (web UI) → server** | HTTP/JSON over `localhost:<port>/api/<op>` | inbound |
| **server → core** | TypeScript imports of `@ancestry-manager/core` | in-process |
| **core → canonical store** | Node `fs` + git CLI + better-sqlite3 | in-process to disk |
| **server → web (assets)** | Fastify static-file serving of `packages/web/dist` | one-way |
| **server → external (`git push`)** | `git push` shelling out to git CLI | outbound (only user-initiated) |
| **server → external (any other)** | NONE in MVP. AI peers do their own outbound. | (forbidden) |

#### Component boundaries (within `web`)

- **`features/*` own their own UI + hooks + types.** A feature must not reach into another feature's internals.
- **`api/` is the only allowed boundary to the server.** Features import HTTP wrappers from `api/`; they never call `fetch()` directly.
- **`stores/` are per-cross-cutting-concern, never global.** A feature-local Zustand store lives in `features/<name>/`. A cross-feature store (review-queue filter, inbox selection) lives in `stores/`.
- **`ui/` primitives never own state.** They are pure rendering helpers driven by props.

#### Data boundaries

- **Canonical store is owned exclusively by `core/canonical-store/`.** No other package — and no other file within `core` — reads or writes markdown files in the data repo directly.
- **SQLite derived index is owned exclusively by `core/index-db/`.** All reads route through `core/index-db/query.ts` or `core/index-db/search.ts`.
- **Staging area is owned exclusively by `core/staging/`.** Both the web UI (via server routes) and AI peers (via MCP tools) interact with staging through `core/staging/`'s public API.
- **External integrations** — there are none in MVP. The server *receives* inbound traffic only.

---

### Requirements to Structure Mapping

*Note 2027-01-01: this mapping is from the v0.1 plan. Most paths exist; a few were never built (`core/backup/encrypt.ts`, `packages/schema/spec/json-schema/mcp-tools/`). The source tree above is as built.*

#### Functional Requirements

| FR cluster | Primary location | Secondary locations |
|---|---|---|
| FR1–7 Canonical Storage & Identity | `core/canonical-store/`, `core/ids/`, `core/git/` | `packages/schema/spec/` |
| FR8–14 Evidence & Provenance | `packages/schema/spec/` (model), `core/schema-validation/` (enforce) | `web/features/person/FactsPanel.tsx` |
| FR15–18 Sources | `packages/schema/spec/json-schema/source.schema.json`, `web/features/source/` | `core/canonical-store/` |
| FR17 Region annotation | `web/features/source/RegionAnnotator.tsx` (Annotorious) | — |
| FR19–21 Artifacts | `packages/schema/spec/json-schema/artifact.schema.json`, `web/features/artifact/` | `core/canonical-store/` |
| FR22 Places | `packages/schema/spec/json-schema/place.schema.json`, `web/features/place/` | — |
| FR23–24 Dates / Disambiguation | `packages/schema/spec/` (shared types) | `web/features/person/`, `web/features/place/` |
| FR25–28 Capture & Inbox | `web/features/inbox/`, `server/routes/` (upload handlers) | `core/canonical-store/` |
| FR29–32 GEDCOM | `core/gedcom/`, `server/routes/import-gedcom.ts`, `server/routes/export-gedcom.ts` | `web/features/inbox/` (import trigger UI) |
| FR33–38 Search & Discovery | `core/index-db/search.ts`, `web/features/search/` | — |
| FR39–53 MCP / AI-Peer | `server/mcp.ts`, `server/mcp-tools/`, `core/staging/`, `web/features/review-queue/` | `server/provenance/` |
| FR54–63 Audit, Backup, Durability | `core/git/log.ts`, `core/backup/`, `LICENSE`, `README.md` | `docs/operating/` |
| FR64–70 Web App Surface | `packages/web/` | `server/plugins/static-spa.ts` |

#### Non-Functional Requirements

| NFR cluster | Primary location |
|---|---|
| NFR1–7 Performance | `core/index-db/` (SQLite + FTS5), `server/app.ts` (Fastify perf defaults), `web/vite.config.ts` (Vite build defaults) |
| NFR8–15 Reliability & Durability | `core/canonical-store/`, `core/git/`, `core/transaction/`, `core/backup/`, `packages/schema/spec/SPEC.md` |
| NFR16–22 Security & Privacy | `server/app.ts` (localhost bind), `core/backup/encrypt.ts`, `server/plugins/logging.ts` (no canonical-store content), `packages/schema/spec/json-schema/frontmatter-base.schema.json` (visibility field) |
| NFR23–29 Integration & Interchange | `server/mcp.ts`, `server/transport/`, `core/gedcom/`, `packages/schema/spec/json-schema/mcp-tools/`, `core/canonical-store/` (gray-matter), `core/git/` (standard git only) |

---

### Integration Points

#### Internal communication

- **`web` ↔ `server`:** HTTP/JSON over `/api/<op>`. Every request has a `request_id` header. SSE stream from `/api/staged-writes/stream` for the auto-refresh-on-arrival behavior (FR52).
- **AI client ↔ `server` MCP:** stdio in native run; Streamable HTTP at `/mcp` in Docker run. Tool surface is identical across transports.
- **`server` ↔ `core`:** Direct TypeScript function calls within the same Node process. `withTransaction()` is the *only* write entry point.
- **`core` ↔ canonical store:** Node `fs` for file operations; `child_process` shelling out to `git` for git operations (no library; standard git only per NFR28); `better-sqlite3` for SQLite I/O.

#### External integrations

- **`git push` to private GitHub repo** (user-initiated only). The application never auto-pushes.
- **GEDCOM file I/O** — read from a user-supplied path on import; write to a user-supplied path on export.
- **No other external integrations in MVP.** AI peers (via MCP) make their own external calls (web research, Ancestry browser control); those calls do not transit the server.

#### Data flow — typical write (user-initiated, e.g. "promote Evidence to Conclusion")

```
[user in web UI]
   ↓ (mutation via TanStack Query)
[POST /api/approve_staged_write]
   ↓ (Fastify route handler)
[server/routes/approve-staged-write.ts]
   ↓ (validates Problem-Details boundary)
[core/withTransaction()]
   ├── core/canonical-store/write.ts    (write changed entity files)
   ├── core/git/commit.ts               (atomic git commit with structured message)
   ├── core/index-db/upsert.ts          (update SQLite index)
   └── core/staging/approve.ts          (mark staged write approved)
   ↓ (success)
[200 response with new entity state]
   ↓ (TanStack Query cache invalidation)
[web UI re-renders]
```

#### Data flow — typical AI-peer write (e.g. "propose Evidence")

```
[Claude Desktop, browser-research-equipped]
   ↓ (MCP tool call with provenance headers)
[server/transport/stdio.ts → server/mcp.ts]
   ↓
[server/mcp-tools/create-evidence.ts]
   ↓ (validates AI provenance, request_id)
[core/withTransaction()]
   ├── core/staging/stage.ts            (write staged file to staging/)
   ├── core/git/commit.ts               (commit staging file)
   └── core/index-db/upsert.ts          (insert into staged_writes table)
   ↓ (return {request_id, status: "staged"})
[server/mcp-tools/create-evidence.ts → MCP response]
   ↓ ↑ separately: SSE event over /api/staged-writes/stream
[web UI review queue refreshes; user reviews; approves/edits/rejects]
```

---

### File Organization Patterns

| Concern | Location |
|---|---|
| Build configuration | Per-package (`tsconfig.json`, `vite.config.ts`, `vitest.config.ts`); shared in root (`tsconfig.base.json`, `tsconfig.json`, `vitest.config.ts` with `test.projects`) |
| Linting/formatting | Root `eslint.config.js` (flat config), `.prettierrc.json` (shared across all packages) |
| Environment configuration | `packages/core/src/config/` reads `.ancestry-manager.toml` from data repo (NOT from the application repo) |
| Static assets | `packages/web/public/` for SPA assets; user data binaries in `attachments/` of the data repo |
| Documentation | `README.md` (root), `docs/operating/`, `docs/design/`, `docs/ui/`, `packages/schema/spec/SPEC.md`; ADRs are in this document (§ v1.5 Platform decisions), there is no `docs/adrs/` |
| Test fixtures | Co-located with tests (`*.test.ts`) and in `__fixtures__/` / `test-utils/` folders next to them; shared test setup in `test-support/`; fixtures hold invented records only |
| Migrations | `packages/core/src/migrations/`, one file per `schema_version` bump |

---

### Development Workflow Integration

**Development:**

```bash
pnpm install                                # install all workspace deps
pnpm -r build                               # build all packages (tsc -b)
pnpm dev                                    # runs server in watch mode + Vite SPA
                                            # with proxy /api → server
```

The Vite SPA dev server runs on `localhost:5173`, proxies `/api` to the Fastify server on `localhost:3000`. MCP server runs over stdio (invoked on demand by Claude Desktop, not part of `pnpm dev`).

**Build:**

```bash
pnpm -r build                               # tsc -b for core/server/schema;
                                            # vite build for web (outputs to packages/web/dist)
```

**Production run (native):**

```bash
pnpm start                                  # node packages/server/dist/index.js
                                            # serves the SPA + HTTP API + stdio MCP
```

**Production run (Docker):**

```bash
docker compose -f docker/docker-compose.yml up
                                            # serves SPA + HTTP API + Streamable HTTP MCP
                                            # server mode (ADR-P5): mounts /config, /state, /data
```

**Test:**

```bash
pnpm -r test                                # vitest in each package
pnpm -r lint                                # ESLint across all packages
```

## Architecture Validation Results

### Coherence Validation ✅

**Decision compatibility.** All technology choices form a consistent stack: Node + TypeScript / React 19 / MUI v9 / Vite / Vitest / Fastify v5 / better-sqlite3 / Anthropic MCP SDK v1.x / Annotorious v3 / argon2 / ulid / gray-matter / Pino. No version conflicts. Single-process topology with co-resident MCP server is supported by the Anthropic SDK (both stdio and Streamable HTTP transports).

**Pattern consistency.**

- ULIDs (type-prefixed) are used uniformly: entity IDs, request IDs, batch IDs.
- `snake_case` is used uniformly: YAML frontmatter fields, JSON API fields, MCP tool names, MCP tool arguments. No case translation at any boundary.
- All writes flow through `core/withTransaction()`. Both HTTP routes and MCP tool handlers call into the same data-access function set.
- Problem Details (RFC 9457) is the single error shape across HTTP and MCP.

**Structure alignment.**

- Package dependency graph is acyclic: `schema → core → server`. `web` depends on the HTTP API only.
- Canonical store ownership is exclusive to `core/canonical-store/`; SQLite is exclusive to `core/index-db/`; staging is exclusive to `core/staging/`.
- Web SPA's feature-organized layout (`web/features/*`) aligns with the PRD's capability areas (inbox, review-queue, person, source, artifact, place, search).

### Requirements Coverage Validation ✅

**Functional Requirements (70 FRs).**

All 70 FRs are architecturally supported. Coverage was tracked in the Decision-by-Requirement Matrix (Step 4) and the FR-to-Location Mapping (Step 6). Spot-checked clusters:

- FR1–7 (Canonical Storage & Identity): plain-text + git + ULID + JSON Schema + SQLite, all in `core/`.
- FR8–14 (Evidence & Provenance): three-layer model in schema spec; `core/schema-validation/` enforces; multi-statement-with-rank is a per-entity-type schema concern (resolved in schema spec v0.1).
- FR15–24 (Sources & Artifacts): schema spec + dedicated web features; Annotorious wraps region annotation; provenance chain is an artifact schema field.
- FR25–32 (Capture & Ingest): universal inbox dir + drag-drop in `web/`; custom GEDCOM 5.5.1 parser with structured fidelity report in `core/`.
- FR33–38 (Search & Discovery): SQLite FTS5 + tag-match-driven backlinks via index joins; Smart Groups persist saved-query definitions.
- FR39–53 (MCP / AI-Peer): co-resident MCP server, RPC tool surface, hybrid staging dir + SQLite review queue, mandatory AI provenance, batch ops, idempotency-on-retry via request_id.
- FR54–63 (Audit, Backup, Durability): git-as-audit-trail, AES-256-GCM + Argon2id backup, public+private repo split, audit-trail-protected merges via reversible commits.
- FR64–70 (Web App Surface): SPA + MUI + localhost-binding + offline-functional + dashboard + visibility-classifications-in-data-model + no-paywall-on-data-integrity + no-hint-farming.

**Non-Functional Requirements (29 NFRs).**

All 29 NFRs are architecturally supported. Spot-checked clusters:

- NFR1–7 Performance: SQLite + FTS5 + atomic-commit pattern + Vite defaults. Targets are at-design-level; actual measurement is a v0.1+ validation activity.
- NFR8–15 Reliability & Long-term Durability: plain-text + git + standard-git-only + restore-tested backup + offline-functional. Schema spec published in v0.1 satisfies NFR9.
- NFR16–22 Security & Privacy: localhost binding + AES-256-GCM + zero telemetry + separate data repo + data sovereignty + visibility-in-data-model.
- NFR23–29 Integration & Interchange: MCP SDK version-pinned with two transports + JSON Schema tool defs published + GEDCOM 5.5.1 parser with fidelity report + standard git only + widely-adopted formats.

**Cross-cutting concerns (from Step 2 analysis).**

| Concern | Resolution |
|---|---|
| Atomicity | `core/withTransaction()` wraps every logical operation; git commit is the transaction boundary |
| Validation | All writes go through schema-validation in `core` (Ajv-based JSON Schema) |
| Audit trail | Git log with structured commit messages; no separate audit DB |
| Idempotency | ULID request_id + `processed_requests` table in SQLite |
| Smart defaults | Encoded as data-access library invariants |
| No silent autocorrect | Normalization that changes data produces staged writes |
| Visibility classifications | Frontmatter field on every entity, default `private` |
| Schema-first | v0.1 published before any UI code (NFR9) |
| No Anthropic-specific assumptions | MCP server targets protocol, not client |

### Implementation Readiness Validation ✅

**Decision completeness.** All critical decisions are documented with specific versions and rationale. No load-bearing technology choice is left "to be decided later." The few items explicitly deferred to implementation are noted as such (e.g., HTTP framework specifics within Fastify conventions, specific Vite plugin tuning).

**Structure completeness.** The complete project tree is enumerated to file-level granularity for both the application repo (≈120 files / directories) and the data repo (≈10 directories). Every architectural component has a named home.

**Pattern completeness.** 35 enforceable rules across 6 categories cover naming, structure, format, communication, and process. Concrete examples (good and anti-pattern) are provided for the highest-leverage rules (operation handlers, direct file writes, response envelopes, TanStack Query mutations).

**AI-agent rules.** 10 explicit cross-cutting rules name the highest-risk-for-divergence patterns. Schema validation acts as the canary — agents that bypass `core/withTransaction()` will produce schema-invalid markdown that fails the next index rebuild.

### Gap Analysis

**Critical gaps (block implementation):** None.

**Important gaps (specify further in the deliverable they belong to, not in this architecture document):**

1. **GEDCOM-7-superset schema spec internals** — Per-entity-type fields, constraints, and invariants are not enumerated in this architecture document. By design: the schema spec is a v0.1 deliverable in `packages/schema/spec/SPEC.md`, not an architecture-phase artifact. The architecture *names* it as the first v0.1 deliverable and gates subsequent code on it.
2. **MCP tool argument schemas** — Tool *names* and *purposes* are specified; *full argument signatures* live in `packages/schema/spec/json-schema/mcp-tools/`, a v0.1 deliverable.
3. **GEDCOM 5.5.1 parser field-by-field scope** — The architecture commits to "custom parser with structured fidelity report"; the specific GEDCOM tags handled and how each maps to the native schema are defined alongside the schema spec.
4. **README design rationale + backup-restore procedure** — Both are named (`README.md`, `docs/operating/backup-restore-procedure.md`) but not authored. v0.1 and v1.0 deliverables respectively.

None of these are architectural gaps. They are downstream deliverables that the architecture has correctly *located* and *sequenced* without prematurely specifying.

**Nice-to-have gaps (post-MVP refinements):**

- ADR template in `docs/adrs/000-template.md` (light DX improvement)
- Storybook for the SPA (explicitly skipped per MVP scope; revisit when multi-contributor)
- Formal load-testing rig (perf targets are stated; measurement needs no rig at MVP scale, but a rig may be useful at v1.0+)
- Pre-commit hook config (optional per Step 5; could ship a starter `.husky/` or `lefthook.yml`)

### Validation Issues Addressed

No issues encountered during validation. The architecture is internally consistent and externally aligned with the PRD.

### Architecture Completeness Checklist

**Requirements Analysis**

- [x] Project context thoroughly analyzed (Step 2)
- [x] Scale and complexity assessed (Step 2; rated medium-high)
- [x] Technical constraints identified (Step 2)
- [x] Cross-cutting concerns mapped (Step 2; 9 concerns, all resolved in Step 4)

**Architectural Decisions**

- [x] Critical decisions documented with versions (Step 4; 17 pinned versions)
- [x] Technology stack fully specified (Steps 3 + 4)
- [x] Integration patterns defined (Step 4: MCP, HTTP, git)
- [x] Performance considerations addressed (Step 4 derived-index choice + Step 6 perf targets)

**Implementation Patterns**

- [x] Naming conventions established (Step 5)
- [x] Structure patterns defined (Step 5 + Step 6)
- [x] Communication patterns specified (Step 5)
- [x] Process patterns documented (Step 5)

**Project Structure**

- [x] Complete directory structure defined (Step 6; full tree to file granularity)
- [x] Component boundaries established (Step 6; dependency graph, API/data/component boundaries)
- [x] Integration points mapped (Step 6; data-flow diagrams for read and write paths)
- [x] Requirements to structure mapping complete (Step 6 FR/NFR mapping tables)

### Architecture Readiness Assessment

**Overall Status:** **READY FOR IMPLEMENTATION**

All 16 checklist items are checked. No critical gaps. Important gaps are all downstream deliverables (schema spec, MCP tool argument schemas, GEDCOM parser field map, README, backup-restore procedure) that the architecture has correctly located and sequenced.

**Confidence Level:** High.

- All 70 FRs and 29 NFRs are traced to specific architectural components.
- All architectural decisions are version-pinned (verified May 2026) and have explicit rationale.
- All 10 AI-agent rules are testable (schema validation, ESLint, atomic commit boundary, idempotency check).
- The two-path v0.1 acceptance gate validates the foundation cheaply before nine months of features ship on top.

**Key Strengths.**

1. **Schema-first sequencing** — the GEDCOM-7-superset spec is gated to v0.1 *before* any UI code. External eyes review it; downstream code inherits a stable contract.
2. **Single-write-path discipline** — every write flows through `core/withTransaction()`. The atomic-commit boundary is the same on both surfaces (HTTP + MCP). Drift across surfaces is structurally impossible.
3. **AI-as-peer mechanism is structural, not exhortative** — required provenance headers, staged-not-committed writes, conservative-surety defaults, explicit human promotion — all enforced at the MCP tool boundary and the data-access library boundary, not by good intentions.
4. **Plain-text + git as audit trail** — no separate audit log database. The git history *is* the audit log. NFR8 (readable in a text editor without ancestry_manager installed) is structurally guaranteed.
5. **Two-path v0.1 acceptance** — the project's foundational bets are validated at the cheapest possible point (~2 weekends) before nine months of feature work compounds.

**Areas for Future Enhancement (post-MVP).**

- ADR discipline (`docs/adrs/`) once architectural decisions begin to diverge from this document.
- Storybook for the design system when a second SPA contributor joins.
- A formal load-testing harness at v1.0+ if the corpus grows past 10,000 entities.
- Plugin SDK if/when external genealogist-developers want to extend without forking (year-2–3 vision item per PRD).

### Implementation Handoff

**AI Agent Guidelines.**

- Follow all architectural decisions exactly as documented. Versions are pinned; do not "upgrade for fun" without an ADR.
- Use implementation patterns consistently across all components. The 10 Cross-Cutting AI-Agent Rules are non-negotiable.
- Respect package and component boundaries. Never write to the canonical store outside `core/withTransaction()`. Never call `fetch()` directly from a feature component.
- When in doubt about a pattern or convention, search this document for the closest precedent before inventing one.
- Refer to `packages/schema/spec/SPEC.md` for data-model questions once the v0.1 schema spec is authored.

**First Implementation Priority.**

The first v0.1 implementation story is **author the GEDCOM-7-superset native schema specification** in `packages/schema/`. This is the highest-leverage decision in the project and blocks all subsequent code.

Sequence within v0.1 (from Step 4 Implementation Sequence):

1. Schema spec authored and published (`packages/schema/`)
2. Project bootstrap: pnpm workspaces + Vite SPA scaffold + server + core packages
3. `core/canonical-store/` — file I/O, frontmatter, atomic git ops
4. `core/schema-validation/` — JSON Schema validation
5. `core/index-db/` — SQLite + FTS5
6. `core/transaction/` — `withTransaction()` wrapper
7. `core/gedcom/` — GEDCOM 5.5.1 parser + emitter + fidelity report
8. `core/staging/` — staging directory + idempotency + review queue table
9. `server` — Fastify + MCP minimum tool surface
10. v0.1 acceptance: Path A (GEDCOM round-trip) + Path B (AI-peer extraction proof)

The web UI (`packages/web/`) is *not* in v0.1 scope. v0.5 begins web UI work. Docker support is a v1.5 deliverable (Epic 28, ADR-P5).
