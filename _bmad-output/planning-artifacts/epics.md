---
stepsCompleted: ['step-01-validate-prerequisites', 'step-02-design-epics', 'step-03-create-stories', 'step-04-final-validation', 'step-extend-attachments-2026-05-18']
status: complete
completedAt: '2026-05-10'
lastEdited: '2026-12-19'
editHistory:
  - date: '2026-12-19'
    mode: 'targeted-extend'
    changes: 'Added Epic 19 Rootline App — Shell, Tree in the Shell, Source Library (v1.0) from docs/design/rootline-app/ (APP_SHELL.md, TREE_VIEW_V4_SPEC.md, SOURCES_SPEC.md) and its PLAN.md, approved by the user. Story 19.1 (app shell: header, tabs, routes, global search) implemented; the remaining stories follow the plan''s build order and were deferred by the user ("just the header and nav" for now).'
    inputDesign: 'docs/design/rootline-app/PLAN.md'
  - date: '2026-12-18'
    mode: 'targeted-extend'
    changes: 'Added Epic 18 Tree Explorer v4 — Research Views (v1.0), implemented directly from the design spec (docs/design/rootline-app/TREE_VIEW_V4_SPEC.md + TreeExplorer-v4.jsx + tree-v4.css) at the user''s request, without the create-story pipeline. 7 stories (18.1 schema: relation pedigree + saved_view entity; 18.2 tree_neighborhood graph endpoint; 18.3 saved views CRUD; 18.4 model/layout/lines port; 18.5 explorer UI + /tree route; 18.6 saved-views panel + new-since-saved; 18.7 pedigree setter in the relationship editor). The tree-v2 work of Epics 16/17 was retired by the user the same day (never merged; preserved in git stash) and is superseded by Epic 18.'
    inputDesign: 'docs/design/rootline-app/TREE_VIEW_V4_SPEC.md'
  - date: '2026-05-18'
    mode: 'targeted-extend'
    changes: 'Added three new epics for the non-image-attachments three-phase rollout, fully detailed with stories and acceptance criteria following the existing Epic 1-11 conventions. (1) Epic 13 Attachments Foundation (v0.5) with 7 stories (13.1 schema + KIND_RULES, 13.2 directory + Artifact AR- migration, 13.3 magic-byte validation, 13.4 create_attachment op, 13.5 attach_to_entity refinement, 13.6 _batch_id chaining, 13.7 SourceUploadModal accepts PDF). (2) Epic 14 Attachments Preview + non-image kinds (v0.5) with 6 stories (14.1 react-pdf, 14.2 audio/video/transcript renderers, 14.3 unpdf text extraction to FTS, 14.4 fluent-ffmpeg gated on ffprobe, 14.5 ArtifactUploadModal accepts all kinds, 14.6 search hits PDF/transcript content). (3) Epic 15 Attachments GEDCOM + maintenance (v1.0) with 5 stories (15.1 GEDCOM 7 OBJE export, 15.2 OBJE import, 15.3 GEDZip bundles, 15.4 find_unreferenced_attachments, 15.5 dedup-detection audit-only). Updated Epic 3 cross-reference (FR16/FR16a-e now handled by Epic 13; Epic 3 retains image-region annotation work). Added Epic 13/14 to v0.5 phase list and Epic 15 to v1.0 phase list in Epic List section. Total: 18 new stories across 3 new epics.'
    inputResearch: '_bmad-output/planning-artifacts/research/technical-non-image-attachments-research-2026-05-18.md'
    inputPRD: '_bmad-output/planning-artifacts/prd.md (edited same day with FR/NFR additions)'
    inputArchitecture: '_bmad-output/planning-artifacts/architecture.md (extended same day with Attachment-entity design)'
inputDocuments:
  - _bmad-output/planning-artifacts/prd.md
  - _bmad-output/planning-artifacts/architecture.md
  - _bmad-output/planning-artifacts/research/technical-non-image-attachments-research-2026-05-18.md
workflowType: 'epics-and-stories'
project_name: 'ancestry_manager'
user_name: 'Mreppot'
date: '2026-05-10'
---

# ancestry_manager - Epic Breakdown

## Overview

This document provides the complete epic and story breakdown for ancestry_manager, decomposing the requirements from the PRD and Architecture decisions into implementable stories.

## Requirements Inventory

### Functional Requirements

**Canonical Storage & Identity**

- **FR1:** User can store all archive data as plain-text markdown files on local disk, with one file per entity.
- **FR2:** System assigns a stable opaque ID to every entity (Person, Place, Source, Artifact, Event) on creation.
- **FR3:** System guarantees stable IDs survive renames, merges, and refactors — IDs are never re-used, never mutated.
- **FR4:** System commits every change to canonical storage to git with a structured, meaningful commit message.
- **FR5:** System maintains a derived index that is fully rebuildable from the canonical markdown files.
- **FR6:** User can rebuild the derived index from the canonical files at any time.
- **FR7:** System publishes a GEDCOM-7-superset native schema as a written specification before any UI code ships.

**Evidence & Provenance Model**

- **FR8:** User can record a fact at one of three layers — Source, Evidence, or Conclusion — without collapsing them.
- **FR9:** User can attach a surety level (negligible / low / medium / high / certain) to every Conclusion and Evidence claim.
- **FR10:** User can preserve conflicting Evidence on the same fact rather than choosing one — both retained with reasoning notes.
- **FR11:** User can attach statement-level provenance (start time, end time, source attribution, certainty, recorder, recording date) to every fact.
- **FR12:** User can rank multiple statements on the same fact (preferred / normal) without deleting non-preferred statements.
- **FR13:** User can write reasoning notes explaining why a Conclusion was inferred from underlying Evidence.
- **FR14:** System defaults typed user input to "Conclusion with attached Source"; promotion to Evidence requires no more than one explicit action.

**Sources & Artifacts**

- **FR15:** User can create a Source as a first-class entity with its own page, distinct from any Person it references.
- **FR16:** User can attach a photo or scan as the primary content of a Source.
- **FR17:** User can draw a region on a Source image and attach a transcription, claim, or note to that specific region.
- **FR18:** User can retain a Source with no transcription, no Person assignment, and only a tag — fully valid state.
- **FR19:** User can create an Artifact as a first-class entity with a permanent accession ID.
- **FR20:** User can record an Artifact's provenance chain (made-by → owned-by → inherited-by → currently-held-by) with dates, evidence, and photos at each link.
- **FR21:** User can record acquisition records on an Artifact (when, how, from whom, with backstory note).
- **FR22:** User can model Places as first-class entities with temporal validity (e.g., Königsberg / Kaliningrad).
- **FR23:** User can record dates with precision and ranges (exact, circa, before, after, between) and surety levels.
- **FR24:** User can create Disambiguation pages for entities sharing common names.

**Capture & Ingest**

- **FR25:** User can drop a folder of files into a universal inbox via the web UI and receive Source stubs with auto-generated stable IDs.
- **FR26:** System captures EXIF metadata (date taken, GPS coordinates, etc.) on inbox ingest where present.
- **FR27:** User can apply tags in bulk to multiple inbox items in a single operation.
- **FR28:** User can capture material to the inbox via email or via iOS Shortcut writing to a synced folder.
- **FR29:** User can import an Ancestry.com GEDCOM 5.5.1 file into the archive.
- **FR30:** System produces a structured GEDCOM 5.5.1 import fidelity report listing every field and record landed, dropped, or transformed.
- **FR31:** System preserves original Ancestry record IDs on imported entities so they can be re-reconciled.
- **FR32:** User can export the canonical archive as GEDCOM 7 with documented lossiness.

**Search & Discovery**

- **FR33:** User can perform full-text search across the entire canonical store.
- **FR34:** User can save a search as a Smart Group whose results auto-update as the corpus changes.
- **FR35:** User can browse cross-cutting Categories (hierarchical and overlapping) without forcing entities into a single category.
- **FR36:** User can navigate Backlinks from any entity to every other entity that references it.
- **FR37:** System surfaces tag-match-driven Backlinks without requiring explicit links.
- **FR38:** User can embed a Smart Group or query result inline on an entity page.

**MCP / AI-Peer Integration**

- **FR39:** System exposes a local MCP server co-resident with the web app, sharing the same data-access library and canonical store.
- **FR40:** AI peer can call MCP tools to read entities, query the corpus by structured criteria, and search content.
- **FR41:** AI peer can call MCP tools to create new entities and link them to existing entities by stable ID.
- **FR42:** AI peer can call MCP tools to update existing entities — all writes are staged, never auto-committed.
- **FR43:** System requires AI provenance fields (model + version + UTC date + prompt template) on every AI-originated write.
- **FR44:** System defaults AI-originated Evidence surety to a conservative level; promotion to Conclusion is always explicit human action.
- **FR45:** User can review every staged AI write in a dedicated review queue surface in the web UI.
- **FR46:** User can approve, edit, or reject any staged AI write before it commits to canonical storage.
- **FR47:** User can attach a reasoning note to any approval, edit, or rejection decision.
- **FR48:** AI peer can submit writes in batches with a shared batch ID.
- **FR49:** User can filter the review queue by batch ID, surety, AI peer identity, or entity type.
- **FR50:** User can accept, reject-with-reason, or spot-check sample any subset of a staged batch.
- **FR51:** System commits approved AI writes to git in chunked logical-operation commits preserving batch ID and AI provenance.
- **FR52:** System auto-refreshes the review queue when new staged writes arrive.
- **FR53:** System enforces idempotency on retry for MCP write operations.

**Audit, Backup & Durability**

- **FR54:** System produces a complete audit trail in git for every change, including human and AI provenance and reasoning notes.
- **FR55:** User can revert any merge, change, or commit using standard git operations.
- **FR56:** User can push the canonical store to a private remote git repository for off-machine backup.
- **FR57:** System produces an encrypted local backup snapshot suitable for off-machine storage.
- **FR58:** User can perform a full restore from an encrypted backup snapshot and verify content integrity.
- **FR59:** System enforces audit-trail-protected merges: every merge of two entities is reversible and requires explicit reasoning.
- **FR60:** System surfaces every change to user-entered data before commit — no silent autocorrect.
- **FR61:** System publishes a public open-source repository containing application code, schema specification, and MCP tool definitions.
- **FR62:** System carries a clearly stated open-source license (MIT or Apache 2.0).
- **FR63:** System keeps the user's private genealogical data in a repository separate from the application code repository.

**Web App Surface & System Behavior**

- **FR64:** User can interact with the canonical store through a single-page React + Material UI web application.
- **FR65:** System binds the web application to localhost-only in MVP — no remote network exposure.
- **FR66:** System runs fully offline in MVP — no MVP feature requires outbound network call other than user-initiated git push.
- **FR67:** User can view a light dashboard surfacing the inbox triage queue and recent edits.
- **FR68:** System represents per-entity visibility classifications (private / family-only / public) in the data model, even though the web UI does not surface them in MVP.
- **FR69:** System never charges for, paywalls, or otherwise gates core data integrity features regardless of any future monetization.
- **FR70:** System never surfaces AI suggestions or hints as an interruption stream — AI-originated proposals appear only in the explicit review queue surface.

### Non-Functional Requirements

**Performance**

- **NFR1:** Cold-start application launch produces a first interactive page within ≤ 5 seconds at 5,000-entity corpus.
- **NFR2:** Person page open completes within ≤ 200ms p95 at 5,000-entity corpus.
- **NFR3:** Full-text search across the corpus returns first results within ≤ 500ms p95 at 5,000-entity corpus.
- **NFR4:** Smart Group evaluation returns within ≤ 1 second p95 at 5,000-entity corpus.
- **NFR5:** GEDCOM 5.5.1 import of a full ~5,000-entity Ancestry tree completes within ≤ 5 minutes including fidelity report.
- **NFR6:** MCP query operation completes within ≤ 500ms p95 for typical reads.
- **NFR7:** Bulk review queue loads its first 500 staged items within ≤ 2 seconds.

**Reliability & Long-term Durability**

- **NFR8:** Canonical data files are readable by any standard text editor without ancestry_manager being installed or running.
- **NFR9:** Schema specification is published as a public open-source document, sufficient for an independent re-implementation, before any UI code ships.
- **NFR10:** The full canonical archive can be restored to a working state from a fresh clone of the user's data git repository alone.
- **NFR11:** Git commits to the canonical store are atomic — partial or interrupted operations never leave the store in a corrupt state.
- **NFR12:** Encrypted local backup snapshots are restore-tested at least once before v1.0 ships.
- **NFR13:** Stable opaque IDs are guaranteed unique across the full archive lifetime; no ID is ever re-used or re-assigned.
- **NFR14:** Application uptime is best-effort, single-user, no SLA. Crash recovery is bounded by git's transactional semantics.
- **NFR15:** No MVP feature requires an outbound network call other than user-initiated `git push`.

**Security & Privacy**

- **NFR16:** The web application binds to `localhost` only in MVP; no remote network port is exposed.
- **NFR17:** Encrypted local backup snapshots use AES-256-GCM (or equivalent) with passphrase-derived key via Argon2id KDF.
- **NFR18:** Outbound network calls (only: user-initiated `git push`) use TLS for transport.
- **NFR19:** The application performs no telemetry, analytics, error reporting, or usage tracking.
- **NFR20:** The user's private genealogical data is stored in a separate repository from the application code.
- **NFR21:** Data sovereignty: the user owns the canonical files outright. Removing ancestry_manager does not remove or encrypt the user's data.
- **NFR22:** Per-entity visibility classifications are representable in the data model in MVP, even if the web UI does not enforce them.

**Integration & Interchange**

- **NFR23:** The MCP server adheres to the Anthropic MCP specification at the pinned version; protocol changes are version-bumped.
- **NFR24:** MCP tool definitions are published in the open-source repository as machine-readable schemas alongside human-readable documentation.
- **NFR25:** The MCP server implementation does not assume a specific AI client. Any MCP-capable AI client conforming to the pinned protocol version is valid.
- **NFR26:** GEDCOM 5.5.1 import accepts files conforming to the spec and produces a structured fidelity report.
- **NFR27:** GEDCOM 7 export produces files conforming to the latest published GEDCOM 7.x specification; lossiness is documented.
- **NFR28:** The application uses standard `git` operations only — no custom extensions, transports, or non-standard ref structures.
- **NFR29:** Configuration and the canonical store use widely-adopted formats (markdown, YAML or TOML) — no proprietary or application-specific binary formats for user-meaningful data.

### Additional Requirements

Sourced from the Architecture document. These technical and structural requirements shape epic/story design and sequencing.

**Starter / Bootstrap**

- pnpm-workspaces monorepo. No off-the-shelf fullstack starter (Next.js, T3, RedwoodJS, etc.) fits the topology.
- Vite-scaffolded React + TypeScript SPA for the `packages/web` package: `npm create vite@latest packages/web -- --template react-ts`.
- Four packages: `schema`, `core`, `server`, `web`. Package dependency graph is acyclic: `schema ← core ← server`; `web` depends on the HTTP API only.
- Project bootstrap is the first story of v0.1, executed *after* the schema spec is authored.

**v0.1 Implementation Sequence (architecture-mandated)**

1. Schema spec authored and published (`packages/schema/spec/SPEC.md` + JSON Schema files). **Blocks all subsequent code.**
2. Project bootstrap (pnpm workspaces + Vite SPA scaffold + server + core packages).
3. `core/canonical-store/` — file I/O, frontmatter parsing, write paths.
4. `core/schema-validation/` — Ajv-based JSON Schema validation.
5. `core/index-db/` — SQLite + FTS5 derived index.
6. `core/transaction/` — `withTransaction()` atomic-commit wrapper with idempotency.
7. `core/gedcom/` — GEDCOM 5.5.1 parser + emitter + fidelity report.
8. `core/staging/` — staging-directory + idempotency + review-queue table.
9. `server` — Fastify + Anthropic MCP server (minimum tools for v0.1 Path B extraction proof).
10. **v0.1 acceptance gate**: Path A (GEDCOM round-trip) + Path B (AI-peer extraction proof). Both must clear before v0.5 work begins.

**Cross-Cutting AI-Agent Rules (architecture-mandated)**

- Never write to the canonical store outside `core/withTransaction()`.
- Every MCP write tool validates AI provenance (model + version + prompt_template_id); fail closed.
- Every entity reference uses ULID, never display labels.
- Schema changes require a migration script; `schema_version` advances together.
- Atomic commits at logical-operation boundary; never commit per-file.
- Idempotent on retry via ULID `request_id` + `processed_requests` SQLite table.
- Visibility classification is data-model-only in MVP.
- No silent autocorrect — normalization that changes data produces a staged write.
- Standard git only — no custom extensions, no LFS, no submodules.
- No telemetry, ever — no outbound HTTP calls except user-initiated `git push`.

**Technology Stack (pinned versions, verified May 2026)**

- `@modelcontextprotocol/sdk@^1.29.0` (v1.x line)
- React 19.x, `@mui/material@^9.0.0`, Vite latest, Vitest latest
- TypeScript ^5.x, pnpm ^9.x, Node.js LTS
- `fastify@^5.x`, `better-sqlite3@^11.x`, `ulid@^2.x`, `argon2@^0.40.x`
- `gray-matter@^4.x`, `@annotorious/react@^3.x`, `pino@^9.x`
- `zustand@^5.x`, `@tanstack/react-query@^5.x`, `react-router@^7.x`
- `react-hook-form@^7.x`, `zod@^3.x`

**Phase placement (architecture-mandated)**

- v0.1 = foundation + two-path acceptance gate (~2 weekends).
- v0.5 = consolidation MVP. Web app, GEDCOM import + display, three-layer evidence operational, sources/artifacts/places, capture/inbox, MCP write-quality production-grade with bulk operations + bulk review queue (~4–6 months).
- v1.0 = full MVP. Smart Groups, full-text search, backlinks, dashboard, encrypted backup with restore-test, OSS release artifacts, **Docker deployment as secondary mode** (~12–18 months total).

**Open Architectural Decisions Resolved During Architecture Phase**

- Stable IDs: ULID with type prefix (e.g., `P-01HX5K3J9P0E2VKQ8M2NWNZA0X`), not sequential.
- Derived index: SQLite via `better-sqlite3` + FTS5 extension.
- HTTP framework: Fastify v5.
- MCP transports: stdio (native) + Streamable HTTP (Docker).
- Ancestry-hosted source-image strategy: (B) hybrid link as default + (A') selective-local-pull on demand via AI-peer MCP tool.
- GEDCOM 5.5.1 parser: custom-built (no npm library) for fidelity-report instrumentation.
- Where staged AI-peer writes live: hybrid — `staging/<batch-id>/<request-id>.md` files in the data repo (git-tracked) + SQLite `staged_writes` table for fast review-queue queries.

### UX Design Requirements

*N/A — no UX Design document was authored in this project. The PRD's "Web Application Specific Requirements" section + the architecture's frontend section together cover the UX concerns at the fidelity needed for story creation.*

### FR Coverage Map

**Canonical Storage & Identity**

- FR1: Epic 1 — Plain-text canonical store implementation in `core/canonical-store/`
- FR2: Epic 1 — ULID stable IDs in `core/ids/`
- FR3: Epic 1 — Schema-level guarantee enforced by `core/schema-validation/`
- FR4: Epic 1 — Git commits per logical operation in `core/git/commit.ts`
- FR5: Epic 1 — SQLite derived index in `core/index-db/`, rebuildable from files
- FR6: Epic 1 — Index rebuild operation in `core/index-db/rebuild.ts`
- FR7: Epic 1 — Schema spec authored and published (first v0.1 deliverable)

**Evidence & Provenance Model**

- FR8: Epic 1 (schema-level) → Epic 2 (UI display)
- FR9: Epic 1 (schema-level) → Epic 2 (surety badges + edit UI)
- FR10: Epic 1 (schema-level) → Epic 2 (conflict display UI)
- FR11: Epic 1 (schema-level) → Epic 2 (provenance display UI)
- FR12: Epic 1 (schema-level) → Epic 2 (multi-statement-with-rank UI)
- FR13: Epic 2 — Reasoning notes UI on entity pages
- FR14: Epic 1 — Smart-default logic in `core/canonical-store/write.ts`

**Sources & Artifacts**

- FR15: Epic 3 — Source page implementation
- FR16: Epic 3 — Photo/scan attachment
- FR17: Epic 3 — Annotorious-powered region annotation
- FR18: Epic 3 — Source-with-only-tag valid state
- FR19: Epic 4 — Artifact entity creation
- FR20: Epic 4 — Provenance chain UI
- FR21: Epic 4 — Acquisition records UI
- FR22: Epic 5 — Place entities with temporal validity
- FR23: Epic 5 — Date precision and ranges
- FR24: Epic 5 — Disambiguation pages

**Capture & Ingest**

- FR25: Epic 6 — Universal inbox drag-drop ingest
- FR26: Epic 6 — EXIF metadata capture
- FR27: Epic 6 — Bulk tagging in single operation
- FR28: Epic 9 — Email-to-inbox + iOS Shortcut capture
- FR29: Epic 1 — GEDCOM 5.5.1 import (Path A acceptance)
- FR30: Epic 1 — Structured fidelity report
- FR31: Epic 1 — Original Ancestry record IDs preserved
- FR32: Epic 7 — GEDCOM 7 export (pairs naturally with v0.5 MCP work)

**Search & Discovery**

- FR33: Epic 8 — Full-text search via SQLite FTS5
- FR34: Epic 8 — Smart Groups (saved searches)
- FR35: Epic 8 — Cross-cutting Categories
- FR36: Epic 8 — Backlinks (full corpus traversal)
- FR37: Epic 8 — Tag-match-driven Backlinks
- FR38: Epic 8 — Embedded Smart Group / query results

**MCP / AI-Peer Integration**

- FR39: Epic 1 (minimum surface) → Epic 11 (Streamable HTTP transport for Docker)
- FR40: Epic 1 — MCP read tools
- FR41: Epic 1 — MCP create tools
- FR42: Epic 1 — MCP update tools (staged)
- FR43: Epic 1 — AI provenance validation
- FR44: Epic 1 — Conservative surety defaults
- FR45: Epic 7 — Review queue UI surface
- FR46: Epic 7 — Approve/edit/reject UI
- FR47: Epic 7 — Reasoning notes on decisions
- FR48: Epic 7 — Batch operations
- FR49: Epic 7 — Review queue filters
- FR50: Epic 7 — Bulk accept/reject/spot-check
- FR51: Epic 7 — Chunked logical-operation git commits
- FR52: Epic 7 — Auto-refresh on staged writes (SSE)
- FR53: Epic 1 — Idempotency on retry

**Audit, Backup & Durability**

- FR54: Epic 1 — Git audit trail with structured commits
- FR55: Epic 1 — Standard git revert
- FR56: Epic 10 — Push to private GitHub backup
- FR57: Epic 10 — Encrypted backup snapshots
- FR58: Epic 10 — Full restore + content integrity verification
- FR59: Epic 10 — Audit-trail-protected merges
- FR60: Epic 1 — No-silent-autocorrect rule in `core` write paths (cross-cutting)
- FR61: Epic 11 — Public open-source repository finalized
- FR62: Epic 11 — License selected and applied (MIT vs Apache 2.0)
- FR63: Epic 1 — Application repo + data repo split

**Web App Surface & System Behavior**

- FR64: Epic 2 — Single-page React + MUI application
- FR65: Epic 1 (server bind config) → carried through all epics
- FR66: Epic 1 (offline-first design) → carried through all epics
- FR67: Epic 2 (partial recent-edits) → Epic 9 (full dashboard)
- FR68: Epic 1 — Visibility field in data model (data-model-only in MVP)
- FR69: Epic 11 — No premium gating asserted in README + license posture
- FR70: Epic 6 — Inbox surface conforming to no-hint-farming rule

## Epic List

### Phase v0.1 — Foundation & Acceptance Gate

#### Epic 1: Foundation, Schema & Two-Path Acceptance Gate (v0.1)

The user has a validated foundation: the GEDCOM-7-superset schema is authored and published to the public repo; foundation packages are bootstrapped; the GEDCOM 5.5.1 round-trip works at measured fidelity; an AI peer can extract one non-GEDCOM record from Ancestry via browser control and ingest it via MCP with stable-ID anchoring and full audit trail. The user can decide to proceed to v0.5 with confidence, or rescope.

**FRs covered:** FR1, FR2, FR3, FR4, FR5, FR6, FR7, FR8, FR9, FR10, FR11, FR12, FR14, FR29, FR30, FR31, FR39, FR40, FR41, FR42, FR43, FR44, FR53, FR54, FR55, FR60, FR61, FR62, FR63, FR65, FR66, FR68

**NFRs primary:** NFR8, NFR9, NFR10, NFR11, NFR13, NFR15, NFR16, NFR17, NFR18, NFR19, NFR20, NFR21, NFR23, NFR24, NFR25, NFR26, NFR28, NFR29

### Phase v0.5 — Consolidation MVP

#### Epic 2: Web App Shell, Person Browsing & Evidence Model UI (v0.5)

The user can open the web app, browse all imported people via React Router, view each person's facts displayed as Source → Evidence → Conclusion with surety badges, statement-level provenance, conflict preservation (multiple statements with reasoning notes), and ranked-statement display. This is the "I can read my archive" milestone — the prerequisite for every other v0.5 capability.

**FRs covered:** FR13, FR64, FR67 (partial — basic recent-edits surface only; full dashboard at v1.0)

**Implementation notes:** Includes Vite scaffold operation, theme, core UI primitives (`SuretyBadge`, `ProvenanceBadge`, `EntityLink`, `ProblemDetailsDisplay`, `ErrorBoundary`), HTTP API client wrapper, TanStack Query + Zustand integration.

#### Epic 3: Sources First-Class — Region Annotation & Manual Transcription (v0.5)

The user can navigate to any Source page, see the attached photo or scan, draw rectangular regions on the image, attach transcriptions or claims to each region, edit Source-level metadata (title, author, date, surety), and retain a Source with only a tag (no transcription, no person assignment) as a fully valid state.

**FRs covered:** FR15, FR17 (image-region annotation portion), FR18

**Cross-reference:** FR16 multi-format attachment broadening and FR16a-e (first-class Attachment entity + cross-entity refs + per-kind validation) are handled by **Epic 13** (Attachments Foundation). Epic 3 retains the image-region annotation work; the broader attachment model is independent. FR17's "PDF page+region annotation out of MVP scope" qualifier is enforced in Epic 13; PDF annotation is deferred to v2 per the research doc.

#### Epic 4: Artifacts First-Class — Custody Chains & Acquisition Records (v0.5)

The user can create an Artifact entity with a permanent accession ID, record its full provenance chain (made-by → owned-by → inherited-by → currently-held-by) with dates, evidence references, and photos at each link, and capture acquisition records (when, how, from whom, with backstory note) for each chain transition.

**FRs covered:** FR19, FR20, FR21

#### Epic 5: Places, Dates & Disambiguation (v0.5)

The user can create Place entities with temporal validity (a single place known by different names across history, e.g. Königsberg / Kaliningrad), record dates with precision and ranges (exact, circa, before, after, between) and surety levels, and create Disambiguation pages for entities sharing common names (e.g., three "John Smith"s).

**FRs covered:** FR22, FR23, FR24

#### Epic 6: Universal Inbox & Capture-Without-Classification (v0.5)

The user can drop a folder of files into a universal inbox via drag-and-drop, receive Source stubs with auto-generated stable IDs, see EXIF metadata captured, apply tags in bulk to multiple inbox items in one operation, and find these Sources resurface later via backlinks (including tag-match-driven backlinks) when working on related people. The "I just got back from a research trip" workflow (PRD Journey 1B).

**FRs covered:** FR25, FR26, FR27, FR70

#### Epic 7: AI-Peer Production MCP & Bulk Review Queue (v0.5)

MCP write-quality reaches production grade: batch operations with shared batch IDs, idempotency-on-retry hardening, atomic-commit guarantees. The web UI ships a full review queue surface where the user filters staged writes by batch ID / surety / AI peer / entity type, performs bulk accept-all / reject-all-with-reason / spot-check sampling, and watches the queue auto-refresh as new staged writes arrive. The "Claude moves my Ancestry tree batch-by-batch" workflow (PRD Journey 1D). Includes `download_source_image` MCP tool for selective-local-pull of Ancestry-hosted images.

**FRs covered:** FR45, FR46, FR47, FR48, FR49, FR50, FR51, FR52, FR32

#### Epic 13: Attachments Foundation — First-Class Entity, Per-Format Storage, Validation Pipeline (v0.5)

*Added 2026-05-18. Phase 1 of the three-phase attachment rollout per the technical research doc and `architecture.md` § "Attachment entity & multi-format file storage."*

The user can upload any supported file kind (image, PDF, audio, video, plain-text transcript, GEDCOM, generic binary) and attach it to any Source, Artifact, Person (as portrait), or Event without PDF orphaning. Attachments are first-class entities (`AT-<ULID>`) referenced via an `attachments[]` array on parent entities, supporting many-to-many references without on-disk duplication. The Artifact ID prefix renames `A-` → `AR-` as a bundled migration step to free the `A-` namespace ambiguity. `_batch_id` chaining groups upload + binding writes so the review queue treats them as one logical operation, closing the orphan risk in `deferred-work.md:5-12`. No user-visible preview UI changes for non-images yet — that's Epic 14.

**FRs covered:** FR16, FR16a, FR16b, FR16e, FR17 (out-of-MVP-scope qualifier)
**NFRs primary:** NFR8, NFR11, NFR13, NFR15a, NFR15c, NFR29a

#### Epic 14: Attachments Preview & Non-Image Kinds — react-pdf, Audio/Video, FTS Extraction (v0.5)

*Added 2026-05-18. Phase 2 of the attachment rollout.*

The user can open any Source detail page and see a PDF rendered inline via `react-pdf`, play audio/video attachments through HTML5 `<audio>`/`<video>`, read transcripts rendered inline as text, and find PDF body content or transcript text in full-text search results. Server-side text extraction via `unpdf` populates the `attachment_text` FTS5 virtual table at upload time. `fluent-ffmpeg` captures audio/video duration + codec metadata if `ffprobe` is in PATH (graceful degradation if absent — file remains uploadable and playable, metadata fields stay null). ArtifactUploadModal drops its image-only restriction.

**FRs covered:** FR16c, FR16d, FR33 (extended to attachment content)
**NFRs primary:** NFR3 (FTS performance preserved), NFR15a, NFR29b

### Phase v1.0 — Full MVP

#### Epic 8: Search, Smart Groups & Backlinks (v1.0)

The user can perform full-text search across the entire archive with sub-500ms p95 results at 5,000-entity corpus, save searches as Smart Groups that auto-update as the corpus changes, navigate Backlinks from any entity to every entity that references it (including tag-match-driven backlinks, addressed in Epic 6 but completed here for the full corpus), embed Smart Group or query results inline on entity pages, and browse cross-cutting Categories that allow entities in multiple categories simultaneously.

**FRs covered:** FR33, FR34, FR35, FR36, FR37, FR38

**NFRs primary:** NFR1, NFR2, NFR3, NFR4 (performance targets validated)

##### Story 8.6: Full Markdown Rendering for Notes and Entity Bodies

*Added 2026-12-19 at the user's request (implemented directly).*

As the user,
I want my notes and entity pages rendered as Markdown,
So that formatting (headings, lists, tables, task lists, links) reads as written.

**Acceptance Criteria:**

**Given** a note or an entity body
**When** it is displayed
**Then** it renders as GitHub-flavored Markdown with single line breaks kept, citation tokens as entity links (not inside code), no raw HTML and sanitized URLs
**And** the note editor has Write / Preview
**And** the Overview tab shows the body without the note sections; a leading importer `# title` isn't repeated
**And** the MCP server's instructions and the `create_note` / `create_artifact` field descriptions state the same rules

## Epic 9: Dashboard & Mobile Capture (v1.0)

The user sees a light dashboard surfacing the inbox triage queue size and recent edits as the application's home page. The user can capture material to the inbox remotely via email forwarding (to a configured address) or via an iOS Shortcut writing to a synced folder.

**FRs covered:** FR28, FR67 (full)

#### Epic 10: Backup, Restore & Audit Discipline (v1.0)

The user can push the canonical store to a private remote git repository for off-machine backup, generate AES-256-GCM encrypted local backup snapshots, perform a full restore from an encrypted backup with content-integrity verification, perform entity merges with audit-trail protection (every merge reversible, requires explicit reasoning), and trust that no silent autocorrect ever happens (every system-driven normalization that changes user-entered data surfaces as a staged write).

**FRs covered:** FR56, FR57, FR58, FR59

**NFRs primary:** NFR12 (restore-tested encrypted backup)

#### Epic 15: Attachments GEDCOM-7 OBJE Round-Trip & Maintenance Tooling (v1.0)

*Added 2026-05-18. Phase 3 (final) of the attachment rollout.*

The user can export the canonical archive to GEDCOM 7 and have every Attachment preserved as an OBJE multimedia record; import a third-party GEDCOM 7 file containing OBJE records and have them ingested as Attachment entities with proper parent-entity grouping; export/import a portable GEDZip (`.gdz`) bundle of GEDCOM + binaries; and run human-gated maintenance commands to find orphan Attachment files (`find_unreferenced_attachments`) and detect duplicate files by SHA-256 hash (audit-only, no automatic merge). Round-trip is lossless for the Attachment shape and preserves the GEDCOM-7-superset commitment.

**FRs covered:** FR32a, FR54a
**NFRs primary:** NFR9 (schema spec sufficient for independent re-implementation), NFR27 (GEDCOM 7 export compliance)

#### Epic 18: Tree Explorer v4 — Research Views (v1.0)

*Added 2026-12-18. Supersedes the tree-v2 work of Epics 16/17 (retired by the user, never merged).*

The user researches in a working set that grows from one center person: reveal parents, children, partners and siblings in any direction, follow one of several parent sets (birth, adoptive, or candidate hypotheses with their evidence), and save the view — center, who is shown, parent choices, nudged cards, zoom and research notes — to reopen next week against today's data, with relatives added since flagged as new. Built directly from the design spec `docs/design/rootline-app/TREE_VIEW_V4_SPEC.md`.

**FRs covered:** tree-canvas capability assumed by the UX spec (closes the gap Epic 16 originally targeted); saved research context (FR34-adjacent, cf. Smart Groups)
**NFRs primary:** NFR13 (stable IDs — saved views reference Person ids; derived union/link ids are stable for the same parents)

#### Epic 19: Rootline App — Shell, Tree in the Shell, Source Library (v1.0)

*Added 2026-12-19.* One header with section tabs (Tree, Sources, Timeline, Places, Collaborators) and global search replaces the MUI app frame; the tree explorer lives in it as a persistent screen; a new source library records archives, registers, scans, index readings, research questions and negative evidence, with scan images kept on the researcher's machine. Plan: `docs/design/rootline-app/PLAN.md`.

#### Epic 11: Open-Source Release & Docker Deployment (v1.0)

The user (and the OSS community) can clone the public repository, read the README articulating the AI-as-peer stance and the five irreducibles, find the GEDCOM-7-superset schema specification + JSON Schema files + MCP tool definitions all published, choose between native run (`pnpm start`) or Docker deployment (`docker compose up`) via the published image on GitHub Container Registry, and operate the system entirely offline with no telemetry and no commercial gating on data-integrity features.

**FRs covered:** FR69 (no premium gating — design-principle assertion in README + license)

**Phase-completion note:** This epic finalizes the public deliverables that formally close v1.0: README design rationale + LICENSE selection (MIT vs Apache 2.0) + Dockerfile + docker-compose + ghcr.io image + Streamable HTTP MCP transport (FR39 already counted in Epic 1; transport implementation completes here for Docker mode) + `docs/operating/` procedures + final fidelity-report polish.

---

## Epic 1: Foundation, Schema & Two-Path Acceptance Gate (v0.1)

The user has a validated foundation. The GEDCOM-7-superset schema is authored and published; foundation packages are bootstrapped; the GEDCOM 5.5.1 round-trip works at measured fidelity; an AI peer can extract one non-GEDCOM record from Ancestry via browser control and ingest it via MCP with stable-ID anchoring and full audit trail. The user can decide to proceed to v0.5 or rescope.

### Story 1.1: Author and Publish GEDCOM-7-Superset Schema Specification

As the developer-user,
I want a written GEDCOM-7-superset native schema specification with machine-readable JSON Schema files in `packages/schema/`,
So that I (and any independent re-implementer) have a stable contract for the canonical store before any UI code ships.

**Acceptance Criteria:**

**Given** an empty `packages/schema/` package
**When** I complete the schema specification work
**Then** `packages/schema/spec/SPEC.md` exists as a narrative document explaining the three-layer evidence model (Source → Evidence → Conclusion), surety enum (negligible / low / medium / high / certain), statement-level provenance fields, multi-statement-with-rank semantics, conflict-preservation invariants, and per-entity-type fields for Person, Source, Place, Artifact, Event, Evidence, Conclusion
**And** `packages/schema/spec/json-schema/` contains one `.schema.json` file per entity type plus `frontmatter-base.schema.json` defining shared frontmatter (id, type, schema_version, created, created_by, updated, updated_by, visibility)
**And** each JSON Schema conforms to JSON Schema 2020-12
**And** TypeScript types are generated via `json-schema-to-typescript` and committed to `packages/schema/src/`
**And** the package is `pnpm` linkable from `packages/core` and `packages/server`

### Story 1.2: Bootstrap Monorepo with pnpm Workspaces and Vite SPA Scaffold

As the developer-user,
I want a working monorepo with all four package skeletons in place and shared build/lint/test tooling,
So that I can implement v0.1 work inside the package boundaries the architecture prescribes.

**Acceptance Criteria:**

**Given** an empty `ancestry-manager/` directory
**When** I run the bootstrap sequence from the architecture document
**Then** `pnpm-workspace.yaml` lists `packages/*`
**And** `packages/web` is scaffolded from `npm create vite@latest -- --template react-ts` and has `@mui/material@^9.x` + `@emotion/react` + `@emotion/styled` installed
**And** `packages/core`, `packages/server`, `packages/schema` exist with their own `package.json`, `tsconfig.json` extending `tsconfig.base.json`, and `vitest.config.ts`
**And** `pnpm -r build` succeeds on all packages
**And** root `.eslintrc.cjs`, `.prettierrc.json`, `.gitignore`, and `LICENSE` placeholder exist
**And** the public GitHub repository is initialized with this layout committed

### Story 1.3: Implement Plain-Text Canonical Store with Stable ULIDs and Git Operations

As the developer-user,
I want `packages/core/canonical-store/`, `packages/core/ids/`, and `packages/core/git/` to read/write markdown files with YAML frontmatter using ULID-prefixed stable IDs and standard git operations,
So that the foundation for plain-text durability is in place.

**Acceptance Criteria:**

**Given** the bootstrapped monorepo from Story 1.2
**When** I complete this work
**Then** `core/ids/` exports `newPersonId()`, `newSourceId()`, etc., each generating a type-prefixed ULID (e.g., `P-01HX5K3J9P0E2VKQ8M2NWNZA0X`)
**And** `core/canonical-store/` exposes `readEntity(id)` and `writeEntity(type, id, frontmatter, body)` that round-trip markdown + YAML frontmatter via `gray-matter`
**And** `core/git/` exposes `gitCommit(message)`, `gitRevert(commit)`, and `gitLog(filter)` shelling out to standard git via `child_process` — no custom git extensions *(2027-01-01: `gitRevert` never got a production caller and was removed in Story 35.11; FR55 is served by standard git and, for merges, `undo_merge`; a revert by hand (`git revert` in the data repo) has none of these checks: stop the server first (the index catches up from `index-head` at the next start) and don't revert a commit from before the reshard)*
**And** integration tests use real ephemeral git repos in tmpdirs, asserting commits are atomic
**And** branded TypeScript types (`PersonId`, `SourceId`, etc.) prevent passing one ID type where another is expected at compile time

### Story 1.4: Implement JSON Schema Validation Layer

As the developer-user,
I want `packages/core/schema-validation/` to validate every entity frontmatter against the published JSON Schemas using Ajv,
So that no schema-invalid markdown can ever be written to the canonical store.

**Acceptance Criteria:**

**Given** the schema package from Story 1.1
**When** I complete this work
**Then** `core/schema-validation/validator.ts` exports `validate(entityType, frontmatter)` returning either `{ok: true}` or `{ok: false, errors: [...]}`
**And** validation uses Ajv 8 with JSON Schema 2020-12 support and the `addFormats` plugin
**And** validation errors are formatted as Problem-Details-compatible objects
**And** schema files are loaded once at process start and cached
**And** unit tests cover every entity type including surety enum boundaries, provenance field presence, and conflict-preservation invariants

### Story 1.5: Implement SQLite Derived Index with FTS5

As the developer-user,
I want `packages/core/index-db/` to maintain a SQLite-based derived index of all canonical entities with full-text search via FTS5,
So that queries and search complete within performance targets and the index can be rebuilt from canonical files at any time.

**Acceptance Criteria:**

**Given** a populated canonical store
**When** I complete this work
**Then** `core/index-db/` initializes `index.db` via `better-sqlite3@^11.x` with tables for entities, backlinks, tags, and an FTS5 virtual table over entity body text
**And** `core/index-db/rebuild.ts` walks the canonical store and reconstructs the entire index from scratch in under 2 minutes at 5,000 entities (NFR target)
**And** `core/index-db/upsert.ts` updates the index incrementally as part of a write transaction
**And** `core/index-db/query.ts` supports filters by entity type, attribute, date range, and surety
**And** `core/index-db/search.ts` returns FTS5 results with snippets
**And** the index file is in `.ancestry-manager-state/index.db` of the data repo and gitignored

### Story 1.6: Implement `withTransaction()` Atomic-Commit Wrapper with Idempotency

As the developer-user,
I want `packages/core/transaction/` to wrap every write operation in an atomic boundary that commits to git, updates the index, and rejects duplicate request IDs,
So that all writes — HTTP or MCP — share identical atomicity, audit, and idempotency guarantees.

**Acceptance Criteria:**

**Given** the canonical store, schema-validation, and index modules from Stories 1.3–1.5
**When** I complete this work
**Then** `core/transaction/index.ts` exports `withTransaction(fn, opts)` that runs `fn(tx)`, validates resulting entities, updates the SQLite index in a transaction, stages files with `git add`, commits with a structured message including request_id + provenance + reasoning, and rolls back on any failure via `git reset --hard HEAD` and SQLite rollback
**And** the commit message format encodes operation name, request_id (ULID), batch_id when applicable, provenance (`human` or `agent:<id>`), and reasoning note
**And** `core/transaction/idempotency.ts` stores recent request_ids in a `processed_requests` SQLite table (bounded at last 10,000) and returns the original response on duplicate
**And** integration tests verify rollback leaves canonical store + index in pre-operation state on any failure
**And** request_id ULIDs are validated at the boundary

### Story 1.7: Implement Custom GEDCOM 5.5.1 Parser, GEDCOM 7 Emitter, and Fidelity Report Generator

As the developer-user,
I want `packages/core/gedcom/` to parse Ancestry.com GEDCOM 5.5.1 exports into canonical entities, emit GEDCOM 7 from the canonical store, and produce structured fidelity reports,
So that v0.1 Path A (round-trip) is implementable and every import is measurably honest about what was lost.

**Acceptance Criteria:**

**Given** the canonical store and `withTransaction()` from Stories 1.3–1.6
**When** I complete this work
**Then** `core/gedcom/parser-551.ts` parses a GEDCOM 5.5.1 file line-by-line, mapping every supported tag to a canonical entity creation
**And** original Ancestry record IDs (e.g., `@I1234@`) are preserved as `ancestry_record_id` in the imported entity's frontmatter
**And** `core/gedcom/fidelity-report.ts` produces a markdown report listing every record landed, every field dropped, every photo URL-versus-embedded, every source stripped — with the original `@id@` referenced
**And** the report is written to `reports/gedcom-import-<timestamp>.md` in the data repo and git-committed alongside the import
**And** `core/gedcom/emitter-7.ts` produces a GEDCOM 7 file conforming to the GEDCOM 7.0.x spec, with lossiness documented in the same fidelity report
**And** import of a representative ~5,000-entity Ancestry export completes within 5 minutes (NFR5)

### Story 1.8: Implement Staging Area for AI-Peer Writes

As the developer-user,
I want `packages/core/staging/` to write AI-peer proposed changes to `staging/<batch-id>/<request-id>.md` files (git-tracked) and mirror them in a SQLite `staged_writes` table,
So that the review queue mechanism works and approval/rejection produces a durable audit trail.

**Acceptance Criteria:**

**Given** the canonical store, transaction wrapper, and index from previous stories
**When** I complete this work
**Then** `core/staging/stage.ts` creates a file `staging/<batch-id>/<request-id>.md` in the data repo with frontmatter containing `request_id`, `batch_id`, `status: proposed`, `proposed_by`, `proposed_at`, `target_entity`, `operation`, and body containing the proposed change content
**And** the file is committed with a structured "staged: <op>" git message
**And** the SQLite `staged_writes` table is upserted in the same transaction
**And** `core/staging/approve.ts` applies the proposed change to the canonical store via `withTransaction()`, marks the staging file `status: approved`, and commits both changes atomically
**And** `core/staging/reject.ts` marks the staging file `status: rejected` with a reasoning note in a separate commit (no change to the canonical store)
**And** `core/staging/rebuild.ts` reconstructs the `staged_writes` table from `staging/` directory contents on startup

### Story 1.9: Stand Up Fastify Server with Minimum MCP Tool Surface

As the developer-user,
I want `packages/server/` to host a Fastify HTTP server (localhost-bound) and a co-resident Anthropic MCP server (stdio transport) sharing `packages/core` via in-process imports,
So that the v0.1 acceptance gate's Path B (AI-peer extraction) is implementable.

**Acceptance Criteria:**

**Given** all `core/*` modules from Stories 1.3–1.8 and the schema from Story 1.1
**When** I complete this work
**Then** `packages/server/src/index.ts` starts a single Node process that hosts both a Fastify HTTP server bound to `127.0.0.1` and an MCP server over stdio
**And** the MCP server exposes minimum-surface tools: `get_entity`, `query`, `search`, `list_staged_writes`, `create_source`, `create_evidence`, `create_note`, `attach_to_entity`, `approve_staged_write`, `reject_staged_write`
**And** every MCP write tool validates AI provenance fields (`model`, `version`, `prompt_template_id`); the call fails with Problem-Details `validation` error if any are absent
**And** AI-originated Evidence defaults to `surety: medium` unless the caller specifies higher
**And** every MCP write tool returns `{request_id, status: "staged"}` synchronously after staging
**And** structured logging via Pino with `request_id`, `operation`, `entity_id`, and `provenance` fields on every request-scoped log; no canonical-store content is logged
**And** errors across HTTP and MCP use Problem Details (RFC 9457) shape

### Story 1.10: Clear v0.1 Two-Path Acceptance Gate

As the developer-user,
I want to demonstrate Path A (Ancestry → GEDCOM 5.5.1 → ancestry_manager → GEDCOM 7 round-trip with fidelity report) and Path B (AI peer extracts one stored note + one hint + one Ancestry-hosted source image via browser control + MCP) clear successfully,
So that v0.1 is formally accepted and v0.5 work can begin.

**Acceptance Criteria:**

**Given** the full server + core + schema stack from Stories 1.1–1.9
**When** I execute the acceptance gate
**Then** Path A: I export my Ancestry tree as GEDCOM 5.5.1, import via `core/gedcom/parser-551.ts`, export via `core/gedcom/emitter-7.ts`, and the fidelity report `reports/gedcom-roundtrip-<date>.md` is committed listing every record + field + photo accounted for
**And** Path A: the fidelity report shows < 30% material loss; if > 30%, the project is formally rescoped at v0.1
**And** Path B: with the v0.1 server running, an MCP client (Claude Desktop with browser-control capability) is instructed to extract one stored note + one hint + one Ancestry-hosted source image from my Ancestry tree, anchored to existing person IDs from Path A's import
**And** Path B: each extraction results in a staged write in `staging/<batch-id>/<request-id>.md` with full AI provenance, visible via `list_staged_writes` MCP tool
**And** Path B: I manually approve each staged write via `approve_staged_write` MCP tool; each approval commits to the canonical store with a structured commit message that preserves provenance
**And** the acceptance gate result is documented in `docs/operating/v0.1-acceptance-<date>.md` and committed

---

## Epic 2: Web App Shell, Person Browsing & Evidence Model UI (v0.5)

The user can open the web app, browse all imported people via React Router, view each person's facts displayed as Source → Evidence → Conclusion with surety badges, statement-level provenance, conflict preservation, and ranked-statement display.

### Story 2.1: Stand Up Vite + React + MUI SPA with Routing and Theme

As the user,
I want to open the web app in my browser and see the application shell with navigation,
So that I can begin browsing my imported archive.

**Acceptance Criteria:**

**Given** Epic 1 is complete and the server is running
**When** I open `http://localhost:3000` in a modern browser
**Then** the React + MUI SPA loads within 5 seconds at 5,000-entity corpus (NFR1)
**And** React Router v7 routes are configured for `/`, `/people`, `/people/:id`, `/sources`, `/sources/:id`, `/places/:id`, `/artifacts/:id`, `/review-queue`, `/inbox`
**And** an MUI theme is applied consistently
**And** the Fastify server serves the Vite-built SPA static assets in production mode
**And** development mode runs Vite dev server on `localhost:5173` proxying `/api` to the Fastify server on `localhost:3000`

### Story 2.2: Implement HTTP API Client with Request ID Propagation

As the user,
I want every web UI request to carry a propagated `request_id`,
So that errors and audit-trail entries can be traced end-to-end.

**Acceptance Criteria:**

**Given** the SPA from Story 2.1
**When** the SPA calls any backend operation
**Then** `packages/web/src/api/client.ts` wraps `fetch` and automatically attaches an `x-request-id` header (ULID, generated client-side if not provided)
**And** the response's `x-request-id` is echoed and exposed for logging
**And** all API mutation functions are wrapped in TanStack Query mutations; queries are wrapped in TanStack Query queries
**And** no component calls `fetch` directly
**And** Problem-Details error responses are surfaced via a `ProblemDetailsDisplay` component (created in Story 2.4)

### Story 2.3: Build People List Page and Person Detail Page

As the user,
I want a list of all people in my archive and the ability to drill into each person's detail page,
So that I can browse my imported tree.

**Acceptance Criteria:**

**Given** the SPA shell and HTTP client from Stories 2.1–2.2
**When** I navigate to `/people`
**Then** I see a paginated list of all Person entities sorted alphabetically by display name (e.g., "Reppot, Otto (1857–1908)")
**And** clicking a person navigates to `/people/:id` and renders a Person detail page within 200ms p95 (NFR2)
**And** the Person detail page shows the person's display name, lifespan, primary facts, and backlinks panel
**And** the page uses MUI Skeleton during initial load (never blank or full-page spinner)
**And** stable IDs are shown in a debug-only view (e.g., tooltip on the display name) but not as the primary display

### Story 2.4: Build Surety Badge, Provenance Badge, EntityLink, and ProblemDetailsDisplay UI Primitives

As the user,
I want consistent visual primitives across all entity pages,
So that surety, provenance, and entity references are immediately recognizable wherever they appear.

**Acceptance Criteria:**

**Given** the SPA from Story 2.1
**When** I render any entity page
**Then** `<SuretyBadge surety="medium" />` renders a color-coded badge for negligible / low / medium / high / certain
**And** `<ProvenanceBadge by="human" />` or `<ProvenanceBadge by="agent" model="claude-sonnet-4-7" />` clearly distinguishes human vs AI authorship
**And** `<EntityLink id="P-01HX..." />` renders an anchor with the entity's display name and navigates to the right detail page
**And** `<ProblemDetailsDisplay error={...} />` renders Problem-Details errors with `title` user-facing and `detail` behind a "show details" expander
**And** `<ErrorBoundary>` catches component errors and renders a fallback

### Story 2.5: Display Three-Layer Evidence on Entity Pages

As the user,
I want each fact on a person's page to clearly show its Source, Evidence claim, and Conclusion layer with statement-level provenance,
So that I can see why I believe each claim about each person.

**Acceptance Criteria:**

**Given** entities populated with three-layer evidence per the schema
**When** I view a Person detail page's Facts panel
**Then** each Conclusion is displayed as a fact line (e.g., "Born: 1857-04-12 in Cologne") with a surety badge
**And** clicking a fact expands to show the underlying Evidence claim(s) linked by `[[evidence:E-...]]`
**And** each Evidence claim shows the cited Source via `<EntityLink>` to a Source page
**And** each layer (Source / Evidence / Conclusion) is visually distinct
**And** statement-level provenance (start time, end time, recorder, recording date) is displayed when present
**And** AI-originated Evidence shows the `<ProvenanceBadge by="agent" model="..." />` and date

### Story 2.6: Render Conflicting Evidence and Multi-Statement Ranking with Reasoning Notes

As the user,
I want to see when multiple sources disagree on a fact, with both statements visible and a reasoning note explaining my preferred interpretation,
So that disagreement is preserved rather than collapsed.

**Acceptance Criteria:**

**Given** a Person with conflicting Evidence on a fact (e.g., birth-year disagreement between baptismal record and gravestone)
**When** I view that fact on the Person detail page
**Then** both Evidence claims are displayed side-by-side
**And** the "preferred" statement is visually emphasized (e.g., listed first, bolder typography)
**And** "normal" (non-preferred) statements are listed below, not hidden
**And** the reasoning note explaining the preference is displayed and editable in place
**And** changing the reasoning note creates a staged write (no silent autocorrect — FR60)

### Story 2.7: Provide Basic Recent-Edits Surface (Minimal Dashboard for v0.5)

As the user,
I want a minimal recent-edits view on the home page,
So that I can quickly resume the last entity I was working on.

**Acceptance Criteria:**

**Given** the SPA shell and HTTP client
**When** I navigate to `/`
**Then** I see a "Recent Edits" panel listing the most-recently-modified 20 entities
**And** clicking any entry navigates to that entity's detail page
**And** entries show entity type, display name, and last-modified time relative to now
**And** this surface is *minimal* — the full dashboard with inbox triage queue counts arrives in Epic 9

---

## Epic 3: Sources First-Class — Region Annotation & Manual Transcription (v0.5)

The user can navigate to any Source page, see the attached photo or scan, draw rectangular regions on the image, attach transcriptions or claims to each region, and edit Source-level metadata.

### Story 3.1: Build Source List Page and Source Detail Page

As the user,
I want to browse Sources independently from people,
So that I can manage scans, citations, and source-type documents as first-class records.

**Acceptance Criteria:**

**Given** Sources populated in the canonical store
**When** I navigate to `/sources`
**Then** I see a list of all Source entities sorted by created-date descending
**And** each list entry shows Source type, title (or "Untitled"), date attached, and tags
**And** clicking a Source navigates to `/sources/:id`
**And** the Source detail page displays the attached photo or scan at full quality, metadata (title, author, date_published, repository, tags, surety), and backlinks
**And** Sources with no transcription, no Person assignment, and only a tag display fully and validly

### Story 3.2: Integrate Annotorious for Image Region Annotation

As the user,
I want to draw rectangles on a Source's image to mark specific regions,
So that I can attach claims and transcriptions to specific parts of a scan, not the whole document.

**Acceptance Criteria:**

**Given** a Source with an attached image on a Source detail page
**When** I enter annotation mode and draw a rectangular region
**Then** `@annotorious/react@^3.x` renders the region overlay on the image
**And** I can resize, move, and delete the region with mouse controls
**And** I can navigate regions with keyboard (Tab to next, Shift+Tab to previous)
**And** the region's coordinates are persisted to the Source's frontmatter with a region ID (ULID)
**And** the region is rendered consistently on subsequent visits

### Story 3.3: Attach Transcription, Claim, or Note to a Source Region

As the user,
I want to attach a transcription, a structured claim, or a free-text note to each region I've drawn,
So that I can annotate specific parts of a document with specific meanings.

**Acceptance Criteria:**

**Given** a Source with at least one region annotation from Story 3.2
**When** I select a region and add content
**Then** I can choose between "transcription" (verbatim text), "claim" (structured Evidence with surety), or "note" (free-text)
**And** transcription content is plain text stored in the Source frontmatter
**And** claim content creates an Evidence entity linked to the region by region ID
**And** note content is plain text attached to the region
**And** each attachment shows its provenance (human or AI) and creation date

### Story 3.4: Edit Source Metadata and Retain Source-Without-Transcription State

As the user,
I want to edit Source-level metadata (title, author, date, repository, tags, surety) and keep a Source valid without ever adding transcriptions,
So that capture-without-classification is a fully supported workflow.

**Acceptance Criteria:**

**Given** a Source detail page
**When** I edit metadata fields
**Then** changes are saved via React Hook Form + Zod validation (derived from `source.schema.json`)
**And** server-side schema validation also runs on every save
**And** a Source with only `id`, `type: source`, `created`, `created_by`, `schema_version`, and a single tag is fully valid and renders cleanly
**And** there is no warning, nag, or "incomplete" indicator on a Source-without-transcription
**And** any field change creates a tracked write (no silent autocorrect)

---

## Epic 4: Artifacts First-Class — Custody Chains & Acquisition Records (v0.5)

The user can create Artifact entities with permanent accession IDs, record their full provenance chain (made-by → owned-by → inherited-by → currently-held-by), and capture acquisition records.

### Story 4.1: Build Artifact List Page and Artifact Detail Page

As the user,
I want to browse Artifacts as first-class entities,
So that family heirlooms and physical objects have a permanent home in the archive.

**Acceptance Criteria:**

**Given** Artifacts populated in the canonical store
**When** I navigate to `/artifacts`
**Then** I see a list of all Artifact entities with type, display name, current custodian, and accession ID
**And** clicking an Artifact navigates to `/artifacts/:id`
**And** the Artifact detail page shows description, current custodian, custody chain, acquisition records, attached photos, and condition notes
**And** I can create a new Artifact with only a description and a current custodian (other fields optional)

### Story 4.2: Edit Artifact Provenance Chain

As the user,
I want to record the full chain of custody for each Artifact (made-by → owned-by → inherited-by → currently-held-by) with dates, Evidence references, and photos at each transition,
So that family-held objects have an explicit lineage.

**Acceptance Criteria:**

**Given** an Artifact detail page
**When** I add a provenance-chain link
**Then** I select the relationship type (made-by / owned-by / inherited-by / currently-held-by) and the linked Person via `<EntityLink>` to a Person entity
**And** I can add a date or date range for the transition (using the date primitive from Epic 5)
**And** I can attach Evidence (link to a Source) supporting the link
**And** I can attach photos showing the Artifact during that custody period
**And** the chain is displayed chronologically on the Artifact detail page

### Story 4.3: Record Acquisition Records and Backstory Notes

As the user,
I want to attach acquisition records (when, how, from whom) and a backstory note to each provenance transition,
So that the story of how each Artifact arrived in current custody is captured.

**Acceptance Criteria:**

**Given** an Artifact with at least one provenance-chain link
**When** I add an acquisition record to a link
**Then** I record acquisition method (gift, inheritance, purchase, found, etc.), date or date range, prior custodian Person link, and a backstory note (markdown)
**And** the backstory note supports inline citations (e.g., `[[source:S-...]]`)
**And** acquisition records render in chronological order on the Artifact page
**And** each record has its own creation provenance (human or AI)

---

## Epic 5: Places, Dates & Disambiguation (v0.5)

The user can create Place entities with temporal validity, record dates with precision and ranges, and create Disambiguation pages.

### Story 5.1: Build Place Entity with Temporal-Validity Name History

As the user,
I want Places as first-class entities that can be known by different names across history,
So that "Königsberg in 1850" and "Kaliningrad in 1950" resolve to the same place with the correct contemporaneous name.

**Acceptance Criteria:**

**Given** a Place entity with multiple historical names
**When** I view the Place detail page at `/places/:id`
**Then** the page shows a name history (e.g., "Königsberg, Prussia 1255–1946; Kaliningrad, Russia 1946–present")
**And** each name has a date range and optional Evidence citation
**And** references to this Place from other entities (Persons with birthplace, Sources from this place) automatically resolve to the contemporaneous name based on the event date
**And** the user can edit name history by adding, editing, or removing entries
**And** the place hierarchy (e.g., Cologne → Rhine Province → German Empire) is editable with the same temporal-validity discipline

### Story 5.2: Implement Date Precision and Range Input Component

As the user,
I want a date input that supports exact dates, "circa," "before," "after," "between," and surety levels,
So that imprecise historical dates can be recorded honestly rather than forced into false precision.

**Acceptance Criteria:**

**Given** any entity page that accepts a date field
**When** I edit a date
**Then** the `<DateInput>` component offers modes: Exact, Circa, Before, After, Between
**And** "Exact" accepts ISO 8601 date (with day, month, year)
**And** "Circa" accepts a year with default ±5 year tolerance
**And** "Before" / "After" accept a year or full date
**And** "Between" accepts two dates with a range
**And** every date has an associated surety badge (negligible / low / medium / high / certain)
**And** display normalizes: "circa 1850," "before 1857," "between 1855 and 1860"

### Story 5.3: Build Disambiguation Pages for Entities Sharing Names

As the user,
I want a disambiguation page that lists all entities sharing a common display name,
So that three "John Smith"s in the tree don't get accidentally conflated.

**Acceptance Criteria:**

**Given** multiple Person entities with the same display name
**When** I navigate to a disambiguation URL (e.g., `/disambiguation/john-smith`)
**Then** I see a list of all entities sharing the name, each with distinguishing attributes (lifespan, birthplace, parents)
**And** entities can be marked as "explicitly different people" (so the system doesn't suggest merging them)
**And** entities can be marked as "candidate same person" with a reasoning note (for later merge consideration)
**And** the disambiguation page is automatically generated from the index (no manual maintenance required)

---

## Epic 6: Universal Inbox & Capture-Without-Classification (v0.5)

The user can drop a folder of files into a universal inbox, receive Source stubs with auto-generated stable IDs, capture EXIF metadata, and apply tags in bulk.

### Story 6.1: Build Inbox Drag-Drop Ingest Surface

As the user,
I want to drag-drop a folder of files into the web UI inbox and have each become a Source stub instantly,
So that capture is frictionless and I never have to fill in fields just to land my photos.

**Acceptance Criteria:**

**Given** the SPA inbox surface at `/inbox`
**When** I drag-drop a folder of 84 photos onto the drop zone
**Then** each file is uploaded to `attachments/img/` in the data repo
**And** a Source stub is created for each with auto-generated stable ID (`S-<ULID>`)
**And** each Source's frontmatter has minimum valid state (id, type, schema_version, created, created_by, visibility)
**And** ingest completes within 30 seconds for 84 photos (NFR target)
**And** no required fields prompt — no transcription, no Person assignment, no Source title required

### Story 6.2: Capture EXIF Metadata on Inbox Ingest

As the user,
I want EXIF metadata (date taken, GPS coordinates) automatically captured from image files,
So that I don't have to manually transcribe metadata that's already embedded.

**Acceptance Criteria:**

**Given** an image file being ingested via the inbox
**When** ingest completes
**Then** EXIF fields (`DateTimeOriginal`, `GPSLatitude`, `GPSLongitude`, `Make`, `Model`) where present are extracted and stored in the Source frontmatter under `exif:`
**And** EXIF parsing uses a maintained library (decision deferred to implementation)
**And** missing EXIF fields are simply omitted, never zero-padded or guessed
**And** EXIF is preserved as-recorded — no normalization or conversion in MVP

### Story 6.3: Apply Tags in Bulk to Selected Inbox Items

As the user,
I want to select multiple inbox items and apply a tag to all of them in a single operation,
So that 84 photos from a research trip become tag-classifiable in one keystroke.

**Acceptance Criteria:**

**Given** the inbox showing multiple Source stubs
**When** I select multiple items (via shift-click, ctrl-click, or "select all in view")
**Then** I can apply one or more tags to all selected items in one operation
**And** the bulk-tag operation runs as a single git commit with message reflecting the batch
**And** tags are not coupled to Person assignment (tagging-without-identification is fully valid)
**And** I can also bulk-remove a tag from multiple selected items

### Story 6.4: Surface Inbox Sources on Person Pages via Tag-Match Backlinks

As the user,
I want a Source I tagged but never explicitly linked to a Person to surface on relevant Person pages via tag-match backlinks,
So that capture-now-classify-later workflows are rewarded with later discoverability.

**Acceptance Criteria:**

**Given** Sources with tags (e.g., `place:cologne`, `event:1900-census`)
**When** I view a Person whose facts include those tags (e.g., born in Cologne, in the 1900 census)
**Then** the Backlinks panel surfaces those Sources as tag-match-driven backlinks
**And** tag-match backlinks are visually distinguished from explicit `[[source:...]]` backlinks
**And** the user can promote a tag-match backlink to an explicit Evidence claim in one action
**And** AI suggestions (post-MVP capability) never appear in this surface as an interruption (FR70)

---

## Epic 7: AI-Peer Production MCP & Bulk Review Queue (v0.5)

MCP write-quality reaches production grade with batch operations + bulk review queue UI. GEDCOM 7 export is finalized.

### Story 7.1: Extend MCP Tool Surface with Batch Operations

As an AI peer,
I want `start_batch(batch_id, description)` and `end_batch(batch_id)` MCP tools,
So that hundreds of related staged writes share a batch ID for bulk-review.

**Acceptance Criteria:**

**Given** the server from Epic 1 Story 1.9
**When** the AI peer calls `start_batch`
**Then** the server returns a `batch_id` (ULID) and records a batch start in the SQLite `batches` table
**And** subsequent write tool calls accept an optional `batch_id` argument that associates the staged write with this batch
**And** `end_batch` finalizes the batch and emits an SSE event
**And** batch metadata (description, started_at, finished_at, total_writes) is queryable via `list_batches` MCP tool
**And** a batch cannot be reopened after `end_batch`

### Story 7.2: Harden MCP Idempotency-on-Retry and Chunked Commits

As an AI peer,
I want MCP write operations to handle retries idempotently and group related writes into chunked git commits,
So that 700 staged writes don't become 700 single-file commits, and re-applying a duplicate request_id never duplicates data.

**Acceptance Criteria:**

**Given** the staging module from Epic 1 Story 1.8 and the transaction wrapper from Story 1.6
**When** an AI peer retries a write with a request_id already processed
**Then** the server returns the original response without re-applying the change
**And** when an AI peer submits 100 writes within a single batch, the staging commits are grouped into ≤ 10 logical git commits with batch metadata preserved
**And** chunked commits include `batch_id`, total count, and structured operation labels
**And** rebuild of the `staged_writes` table from `staging/` directory is correct after chunked commits

### Story 7.3: Build Review Queue Page with Filters

As the user,
I want a review queue page that lists every staged AI write with filters by batch ID / surety / AI peer / entity type,
So that I can triage hundreds of staged writes without scrolling endlessly.

**Acceptance Criteria:**

**Given** staged writes exist in the canonical store
**When** I navigate to `/review-queue`
**Then** I see a list of staged writes ordered by `proposed_at` descending
**And** filter controls include batch ID, surety, AI peer identity, entity type, status (proposed / approved / rejected)
**And** filter changes update the URL query string for shareability and persistence on refresh
**And** the first 500 items load within 2 seconds (NFR7)
**And** filter state is stored in a Zustand store (`useReviewQueueFilterStore`)

### Story 7.4: Single-Item Approve / Edit / Reject UI

As the user,
I want to open any staged AI write, review its proposed change, and approve / edit / reject with a reasoning note,
So that nothing enters the canonical record without my explicit consent.

**Acceptance Criteria:**

**Given** a staged write displayed on the review queue page
**When** I open the staged write detail view
**Then** I see the proposed change diff against the current entity state
**And** I see AI provenance: model, version, date, prompt template, batch_id
**And** I can approve (with optional reasoning note), edit-then-approve (modify proposed content first), or reject (with required reasoning note)
**And** approve / edit-approve calls `approve_staged_write`; reject calls `reject_staged_write`
**And** the canonical record is updated atomically via `withTransaction()` only on approve
**And** the review queue updates within 1 second via TanStack Query cache invalidation

### Story 7.5: Bulk Accept / Reject-with-Reason / Spot-Check UI

As the user,
I want to select a filtered subset of staged writes and bulk-accept, bulk-reject-with-reason, or sample 30 at random for spot-checking,
So that a 700-write migration batch (Journey 1D) can be triaged in 90 minutes, not 10 hours.

**Acceptance Criteria:**

**Given** the review queue from Story 7.3 with multiple staged writes selected
**When** I click "Accept all selected" or "Reject all selected with reason"
**Then** the operations are batched into chunked logical-operation git commits via `withTransaction()`
**And** rejection requires a single shared reasoning note applied to all rejected writes
**And** the bulk operation completes within 90 seconds for 500 items
**And** "Spot-check sample" randomly selects 30 items from the current filter for detail review without bulk action
**And** Optimistic UI is *off* for bulk operations — the user waits for server confirmation

### Story 7.6: Auto-Refresh Review Queue via Server-Sent Events

As the user,
I want the review queue to auto-refresh when new staged writes arrive,
So that when an AI peer is actively staging hundreds of writes, I see them as they appear.

**Acceptance Criteria:**

**Given** the review queue page is open
**When** an AI peer stages a new write
**Then** an SSE event from `/api/staged-writes/stream` notifies the SPA
**And** TanStack Query's `staged-writes` cache is invalidated, refetching the current filter view
**And** the new write appears in the queue within 1 second of being staged
**And** the SSE connection auto-reconnects on transient network failure (relevant for Docker mode)

### Story 7.7: Implement GEDCOM 7 Export

As the user,
I want to export my canonical archive as GEDCOM 7 with documented lossiness,
So that downstream tools that read GEDCOM 7 can consume my archive.

**Acceptance Criteria:**

**Given** the canonical store is populated
**When** I run the `export-gedcom-7` operation via the web UI or MCP `export_gedcom_7` tool
**Then** the server emits a GEDCOM 7.0.x conformant file to a user-supplied path
**And** lossiness (e.g., custom fields not expressible in GEDCOM 7) is documented in a structured fidelity report alongside the export
**And** ULID stable IDs are mapped to GEDCOM XREF identifiers for round-trip compatibility
**And** export of a ~5,000-entity corpus completes within 2 minutes

---

## Epic 8: Search, Smart Groups & Backlinks (v1.0)

The user can search the full archive, save searches as Smart Groups, navigate backlinks, browse categories, and embed query results inline.

### Story 8.1: Implement Full-Text Search Across the Archive

As the user,
I want to search for any text across all entities and see results within half a second,
So that I can find any name, place, claim, or note instantly.

**Acceptance Criteria:**

**Given** the SQLite FTS5 index from Epic 1 Story 1.5
**When** I type a search query in the global search bar
**Then** results appear within 500ms p95 at 5,000-entity corpus (NFR3)
**And** results show entity type, display name, and a snippet highlighting matched text
**And** clicking a result navigates to the entity detail page
**And** search supports phrase matching (`"exact phrase"`), boolean operators (AND, OR, NOT), and prefix matching (`john*`)

### Story 8.2: Build Smart Groups (Save Searches as Auto-Updating Folders)

As the user,
I want to save a search or query as a Smart Group that auto-updates as the corpus changes,
So that views like "All Reppots born in Cologne before 1850" are persistent and current.

**Acceptance Criteria:**

**Given** an active search or filter query
**When** I click "Save as Smart Group" and provide a name and description
**Then** a Smart Group entity is created in the canonical store with the query definition serialized in frontmatter
**And** the Smart Group appears in a left-sidebar list of saved groups
**And** opening the Smart Group runs the query against the current index and displays results within 1 second p95 (NFR4)
**And** I can edit the Smart Group's name, description, or query definition
**And** I can delete a Smart Group (entity deleted with audit-trail commit)

### Story 8.3: Implement Cross-Cutting Categories

As the user,
I want to assign multiple cross-cutting Categories to any entity (hierarchical and overlapping),
So that I can browse my archive by, e.g., "war veterans" intersecting "Reppot family branch."

**Acceptance Criteria:**

**Given** entities in the canonical store
**When** I add a Category to an entity
**Then** Categories are stored as tags in the entity frontmatter with a `category:` prefix (e.g., `category:war-veteran`)
**And** Categories can be nested (e.g., `category:family/reppot`)
**And** an entity can belong to many Categories simultaneously
**And** browsing `/categories/war-veteran` lists all entities tagged with that Category
**And** Categories appear in the global filter sidebar

### Story 8.4: Build Backlinks Panel for Full Corpus

As the user,
I want every entity to display backlinks from any other entity that references it (including via tag-match),
So that I can navigate the graph of my archive bidirectionally.

**Acceptance Criteria:**

**Given** entities with cross-references via `[[type:ID]]` syntax and tag-match relationships
**When** I view any entity detail page
**Then** the Backlinks panel lists all entities that reference this entity
**And** explicit `[[type:ID]]` backlinks and tag-match backlinks are visually distinguished
**And** clicking a backlink navigates to that entity
**And** backlinks are computed from the SQLite index (no full-corpus scan at view time)
**And** backlinks page-load completes within 200ms p95 even for entities with 50+ backlinks

### Story 8.5: Embed Smart Group or Query Results Inline on Entity Pages

As the user,
I want to embed a Smart Group or query result inline on any entity page (e.g., a Reppot family hub page that auto-lists all living Reppots),
So that aggregating entities don't require static manual maintenance.

**Acceptance Criteria:**

**Given** a Smart Group exists and an entity page that should embed it
**When** I add an embed directive in the entity's markdown body (e.g., `{{smart-group: living-reppots}}`)
**Then** the entity page renders the Smart Group's current results inline at that location
**And** embedded results are cached but invalidate when the underlying Smart Group or corpus changes
**And** the embed renders within the page's 200ms p95 budget (NFR2)
**And** broken embed references (deleted Smart Group) render as a clear inline error, not a silent dropout

---

## Epic 12: Person Profile Redesign & Editing (v0.5 / v1.0 interim)

Inserted 2026-05-15 as an interim epic between Story 8.3 (done) and Story 8.4 (backlog). Drives implementation of the Rootline Person Profile design package (`design/design_handoff_rootline_person_profile/`) — a pixel-perfect, high-fidelity person-centric experience with 7 tabs (Overview / Facts / Family / Evidence / Heirlooms / Notes / Review queue / Life story locked), full edit flows for core profile and relationships, and 4 modal upload/add flows. Source roadmap: `_bmad-output/planning-artifacts/epic-12-person-profile-redesign-roadmap.md`.

The user can read a fully-realized Person page, edit core profile (name forms / sex / born / died with conflict preservation), edit the relationship graph (parents / spouses / children / siblings / extended), and add new persons, photos, sources, and artifacts via dedicated modals — all wired to the existing canonical-store schema with two small additive Person fields (`portrait_attachment_id?`, `living?`).

### Story 12.1: Visual scaffold + Identity header + tab bar + Overview tab

As the user,
I want the Person page to land on a polished Overview with portrait, lifespan, lineage kicker, vitals card row, three-pillar mini-cards, archive snapshot, and a staged-writes banner,
So that opening a person gives me an immediate, legible picture of who they are and what the archive knows about them.

**Acceptance Criteria:**

**Given** the Rootline design tokens, fonts (Instrument Serif / DM Sans / JetBrains Mono), and Material Symbols Rounded
**When** I open `/people/:id`
**Then** the page renders the new `<EnrichedIdentityHeader>` (140×140 portrait placeholder, relationship kicker, serif name, vitals strip, action buttons including Edit profile)
**And** the `<TabBarV2>` shows 7 tabs (Overview · Facts · Family · Evidence · Heirlooms · Notes · Review queue) plus Life story locked, with count badges
**And** the Overview tab renders "At a glance" header with "Show as recorded" toggle, 3 vital cards (Born / Died / Surety profile), 3 mini-pillar cards (MiniTimeline / MiniSources / MiniRelations), and a 5-card archive snapshot
**And** a `<StagedWritesBanner>` filtered by `target_entity=P-<id>` is rendered (collapsed by default) when staged writes exist
**And** a `useLineagePath` helper resolves "Your great-grandmother" relationship kicker by traversing `Person.relations[]`
**And** Place pills resolve historical names via `Place.historical[]` temporal validity

### Story 12.2: Facts tab — LifeArc + Timeline + ConflictCard + Evidence Peek

As the user,
I want a Facts tab with a gradient LifeArc surety-saturation visualization, a vertical timeline of fact cards with citation pills that summon an Evidence Peek floating panel,
So that I can see at a glance which periods of a person's life are well-cited and dig into the three-layer evidence chain on demand.

**Acceptance Criteria:**

**Given** a Person with at least 12 Conclusions covering birth to death
**When** I open the Facts tab
**Then** `<LifeArcV2>` renders a gradient lifeline from earliest to latest year with 5-year bucket surety-saturation wash (opacity 0.08–0.78)
**And** decade ticks and colored event dots (birth/death green, marriage amber, emigration slate, residence/other neutral) appear on the arc
**And** `<TimelineV2>` renders each Conclusion as a `FactCard` with surety-tinted 3px left edge, citation pills, family-event dashed border, AI-staged tertiary tint, conflict split layout
**And** hovering a citation pill summons `<EvidencePeek>` (fixed top-right) with the source thumbnail, dashed Region rectangle overlay, transcribed Evidence statement, and S-…#EV-…#REG-… mono IDs
**And** ConflictCard renders side-by-side competing Conclusions with preferred-flag emphasis (per Story 2.6 precedent)
**And** "Add fact" button is present but disabled until Story 12.5 ships (tooltip explains)

### Story 12.3: Family + Evidence + Heirlooms + Notes + Review queue tabs

As the user,
I want the remaining 5 tabs (Family / Evidence / Heirlooms / Notes / Review queue) to surface every entity that touches this person — relations, sources mentioning them, artifacts in their custody, notes about them, and AI-staged proposals,
So that the Person page becomes the canonical hub of the archive for this individual.

**Acceptance Criteria:**

**Given** a Person with relations, sources, artifacts, notes, and staged writes
**When** I switch to the Family tab
**Then** sections render: Parents (3-col + Add), Spouse (1-col + Add), Children (3-col + Add), Siblings (3-col + Add), Extended (empty-state callout)
**And** each `FamilyCard` shows avatar, role kicker, lifespan, qualifier, surety meter, citation count, asymmetric flag, AI-staged badge, merge-candidate warning
**And** a Data Quality panel renders asymmetric / merge-candidate / AI-staged / DND / average-surety counters

**When** I switch to the Evidence tab
**Then** source cards group by `Source.id`, each card has delete + inline confirmation, each evidence row has delete + inline confirmation
**And** the "Sources that mention but aren't yet wired to a conclusion" callout renders with "Extract facts" CTA

**When** I switch to the Heirlooms tab
**Then** an `<ArtifactCard>` renders for each artifact where this Person appears in `custody_chain[]`, with horizontal custody ribbon (avatars + year ranges + arrows)

**When** I switch to the Notes tab
**Then** the Person body is parsed for `## Note (timestamp, provenance)` sections and renders as a feed
**And** inline citation pills (`[[type:ID]]`, `[[type:ID|alias]]`) render as entity-tinted clickable chips for all 7 citation forms

**When** I switch to the Review queue tab
**Then** person-scoped staged writes render with surety meter, before→after diff, reasoning, prompt-template metadata, and Spot-check / Reject / Accept buttons

### Story 12.4: Backend operations + schema additions (load-bearing)

As an AI-peer client (via MCP) and as the SPA's edit pages (via HTTP),
I want operations to create new persons, patch person metadata, add new conclusions, manage relations, and attach a portrait photo,
So that the edit-page UI of Stories 12.5/12.6/12.7 has a write surface and AI peers can autonomously build the tree.

**Acceptance Criteria:**

**Given** the existing op registry, schema, and MCP tool surface
**When** Story 12.4 lands
**Then** `person.schema.json` adds two additive optional fields: `portrait_attachment_id?: string` (ULID) and `living?: boolean` (default false)
**And** new operation `create_person` is registered (both MCP-staged with `_provenance` envelope AND HTTP-direct as `kind:'human'`), accepts `display_name` (required) + optional `sex`, `ancestry_record_id`, `visibility`, `tags`, `living`
**And** new operation `update_person_metadata` patches the same fields plus `living` toggle; mirrors `update_source_metadata` shape
**And** new operation `create_conclusion` appends to `target.conclusions[]` with atomic preferred-flip (sibling Conclusions with same `fact` get `preferred:false` when this one is `preferred:true`)
**And** new operation `update_person_relations` supports `action: 'add' | 'update' | 'delete'` plus optional `auto_mirror:boolean` flag (default ON per spec) that queues a paired reverse-direction write in the same transaction
**And** new operation `attach_portrait_to_person` validates an attachment exists under `attachments/img/`, is an image MIME (jpg/png/heic/tiff), and is ≤25MB; patches `Person.portrait_attachment_id`
**And** MCP tool count grows from 21 to 26 (`server.integration.test.ts` assertion updated)
**And** surety-divergence rule: `create_conclusion`/`update_conclusion` REQUIRE `reasoning` when surety differs from cited evidence by >1 step

### Story 12.5: Edit core profile page (`/people/:id/edit`)

As the user,
I want a focused full-page editor for name forms, sex, born, and died — with surety controls, citation chips, conflict preservation, and reasoning requirements,
So that I can edit the structured facts about a person without flattening their Conclusion shape.

**Acceptance Criteria:**

**Given** the operations from Story 12.4
**When** I click "Edit profile" on `/people/:id`
**Then** `/people/:id/edit` renders with sticky `<EditHeader>` (breadcrumb + dirty/saved pill) and sticky `<SaveBar>` (pending-change count, attribution, Preview / Discard / Save)
**And** four sections render as paper cards: How we say her name (NameFormCard list per name Conclusion + "Add name form") · Sex (4-tile chooser + "as recorded" preserve) · Born (VitalConclusionCard list + "Add competing interpretation") · Died (gated by LivingToggle)
**And** `<DateValueEditor>` shared primitive supports all 5 precisions (exact / circa / before / after / between) with segmented control + dynamic fields
**And** `<PlaceEditor>` shared primitive surfaces a searchable Place picker via `/api/query?type=place`
**And** `<SuretyControl>` (clickable 5-bar) writes the surety field
**And** Preferred toggle is exclusive within a `fact` (one preferred per fact)
**And** reasoning textarea becomes required when surety diverges >1 step from cited evidence
**And** Save fires `update_person_metadata` + `create_conclusion`/`update_conclusion` batched logically; Discard reverts; Preview shows the read-view diff

### Story 12.6: Edit relationships page (`/people/:id/edit-relationships`)

As the user,
I want to add, edit, or delete every relation (parent / spouse / child / sibling / extended) with its own surety, qualifiers, evidence chips, reasoning, and reverse-link auto-mirroring,
So that the relationship graph stays clean and well-cited as I build it.

**Acceptance Criteria:**

**Given** `update_person_relations` from Story 12.4
**When** I click "Edit relationships" from the Family tab
**Then** `/people/:id/edit-relationships` renders with the same `<EditHeader>` + `<SaveBar>` chrome as 12.5
**And** five sections render: Parents · Spouses & partners · Children · Siblings · Extended (guardian/ward/godparent/godchild)
**And** each `<RelationEditCard>` includes `<PersonPicker>` (searchable via `/api/search?text=&type=person`), `<RelationKindPicker>` (locked per section in primary kinds, selectable in Extended), `<QualifierEditor>` ({start_time, end_time, reason_ended}), reasoning textarea, `<SuretyControl>`, `<EvidenceChips>`, auto-mirror checkbox card (default ON, names the reverse direction explicitly), and `<ProvenanceFooter>`
**And** Save fires `update_person_relations` with the appropriate action mode; auto-mirror enqueues both directions in one transaction
**And** AI-staged relations render with tertiary-90 gradient + "AI-staged" pill
**And** asymmetric relations surface a warning chip when one direction is missing

### Story 12.7: Person-centric modals (Photo + Source v2 + Artifact v2 + Add relative)

As the user,
I want to add a portrait photo, a source with optional first evidence (2-step), an artifact with its custody chain, and a relative (existing or newly created),
So that adding a person, photo, source, or artifact happens in-context without leaving the Person page.

**Acceptance Criteria:**

**Given** the operations from Story 12.4 and existing `create_source` / `create_evidence` / `create_artifact` / `upload_attachment`
**When** I trigger any of the 4 modals
**Then** `<PhotoUploadModal>` validates image MIME + ≤25MB, uploads via existing `upload_attachment`, then fires `attach_portrait_to_person` if "Use as primary portrait" is checked
**And** `<SourceUploadModal>` (2-step) renders Step 1 (drop zone + 9-tile source-type picker + classify fields) then Step 2 (optional first evidence textarea + subject chips pre-seeded with focal person), with footer primary button morphing per step ("Continue →" → "Save source & evidence" / "Save source")
**And** `<ArtifactUploadModal>` renders 200×200 dropzone tinted by selected kind + 9-tile kind picker + description + inscription + vertical custody-chain timeline rail (3 nodes: Origin / Margaret's hold span / Destination)
**And** `<AddRelativeModal>` parameterized by `kind` (parent/child/sibling/spouse/extended), 2-tile mode toggle (From your tree vs Create new); "From your tree" → `update_person_relations(action:'add')` with auto-mirror; "Create new" → `create_person` then `update_person_relations(action:'add')`
**And** all modals use shared `.scrim` + `.pum` pattern, close on click-outside / Cancel / X, fire `onSave` then close

---

## Epic 9: Dashboard & Mobile Capture (v1.0)

The user sees a light dashboard with inbox triage queue + recent edits as the home page, and can capture material remotely via email or iOS Shortcut.

### Story 9.1: Build Full Dashboard with Triage Queue + Recent Edits

As the user,
I want the home page to surface the inbox triage queue size, recent edits, and quick-action shortcuts,
So that I always know what's pending work and what I last touched.

**Acceptance Criteria:**

**Given** the SPA shell from Epic 2
**When** I navigate to `/`
**Then** I see (a) the inbox triage queue count with link to `/inbox`; (b) the last 20 recently-modified entities (extending the v0.5 minimal version); (c) the staged-writes count with link to `/review-queue`; (d) a quick-action menu for "New Person," "New Source," "Drop files in Inbox"
**And** the dashboard renders within 500ms p95 (NFR3-aligned)
**And** counts auto-refresh via SSE when underlying data changes

### Story 9.2: Implement Email-to-Inbox Capture

As the user,
I want to forward an email (with photo attachments) to a configured address and have the attachments land in the inbox,
So that mobile capture works without a native app.

**Acceptance Criteria:**

**Given** a configured email forwarding address in `.ancestry-manager.toml`
**When** I forward an email with image attachments to that address
**Then** the server polls (or receives webhook from) the email provider and ingests attachments into the inbox
**And** each attachment becomes a Source stub identical to drag-drop ingest (Epic 6 Story 6.1)
**And** the email subject line is captured as a tag (or the Source's title if it follows a configured prefix convention)
**And** an audit-trail commit records the email-to-inbox capture event
**And** email-to-inbox is documented in `docs/operating/email-to-inbox-setup.md`

### Story 9.3: Provide iOS Shortcut Capture via Synced Folder

As the user,
I want an iOS Shortcut that uploads photos to a synced folder (iCloud Drive, Dropbox, Syncthing) that the app watches,
So that I can capture from my phone without configuring email.

**Acceptance Criteria:**

**Given** a configured watch folder path in `.ancestry-manager.toml`
**When** the iOS Shortcut writes a photo to the watch folder
**Then** the server detects the new file (via file-system watcher or periodic scan) and ingests it into the inbox
**And** ingestion follows the same Source-stub pattern as drag-drop and email
**And** the iOS Shortcut definition is provided as a downloadable `.shortcut` file in `docs/operating/`
**And** instructions for sharing the watch folder via iCloud Drive, Syncthing, etc., are documented

---

## Epic 10: Backup, Restore & Audit Discipline (v1.0)

The user can push to private GitHub backup, generate encrypted local backups, restore from backup with verification, perform audit-trail-protected merges, and trust no silent autocorrect.

### Story 10.1: Push Canonical Store to Private Remote Git Repository

As the user,
I want to configure a private remote GitHub repository for the canonical store and trigger `git push` from the web UI,
So that I have off-machine backup of every commit.

**Acceptance Criteria:**

**Given** the data repo's local git history exists
**When** I configure a remote URL in `.ancestry-manager.toml` and click "Push to Backup" in the web UI
**Then** the server runs `git push origin main` shelling out to standard git
**And** TLS is used for transport (NFR18)
**And** the push is user-initiated only — never automatic (NFR15)
**And** push status (success / auth failure / network error) is displayed via Problem-Details
**And** a "last successful push" timestamp is surfaced on the dashboard

### Story 10.2: Generate AES-256-GCM Encrypted Local Backup Snapshot

As the user,
I want to generate an encrypted backup of the canonical store + index that I can store on an external drive,
So that my data survives even if the GitHub remote is unavailable.

**Acceptance Criteria:**

**Given** a populated data repo
**When** I click "Generate Encrypted Backup" and provide a passphrase
**Then** `core/backup/encrypt.ts` creates an AES-256-GCM-encrypted archive (`.ancestry-backup`) of the data repo (excluding `.ancestry-manager-state/`)
**And** Argon2id KDF derives the encryption key with current-best-practice parameters (memory ≥ 64 MiB, iterations ≥ 3)
**And** a 16-byte random salt is stored in the encrypted-file header
**And** the backup file's size is approximately the data-repo size (no aggressive compression for MVP)
**And** the backup is written to a user-selected path; the application never auto-uploads it

### Story 10.3: Restore from Encrypted Backup with Content-Integrity Verification

As the user,
I want to restore the canonical store from an encrypted backup snapshot and verify content integrity afterward,
So that I know my backup is real (NFR12 — restore-tested) and recoverable.

**Acceptance Criteria:**

**Given** an encrypted backup file from Story 10.2 and a target directory
**When** I run "Restore from Backup," provide the passphrase, and select the target
**Then** `core/backup/decrypt.ts` decrypts the file
**And** the restored directory contains all canonical-store files
**And** `core/index-db/rebuild.ts` is invoked to reconstruct the index from canonical files
**And** content-integrity check runs: schema-validation passes for every entity, total entity counts per type match the pre-restore count documented in the backup header
**And** restore is documented as a successful procedure in `docs/operating/backup-restore-procedure.md`
**And** the restore test is logged in `reports/backup-restore-test-<date>.md` and committed (the v1.0 acceptance for NFR12)

### Story 10.4: Implement Audit-Trail-Protected Entity Merge

As the user,
I want to merge two entities (e.g., two Person records I now believe are the same person) with explicit reasoning, fully reversibility, and audit-trail commits,
So that merge is a safe, reviewable operation, not a silent data destruction.

**Acceptance Criteria:**

**Given** two entities I want to merge (e.g., two Person records)
**When** I initiate a merge via the entity detail page
**Then** I select the "winning" entity (keeps its ID) and provide a required reasoning note
**And** the merge produces a single atomic commit that: (a) consolidates frontmatter and body content per a documented merge strategy, (b) marks the losing entity as `merged_into: <winning_id>` and `status: merged`, (c) updates all backlinks pointing to the losing entity to point to the winning entity
**And** the commit message includes both entity IDs and the reasoning note
**And** the merge is fully reversible via `git revert <commit>` (FR55)
**And** no silent normalization of merged content — any conflicts surface as a staged review

---

## Epic 11: Open-Source Release & Docker Deployment (v1.0)

The user (and the OSS community) can clone the public repo, find the schema spec + MCP tool defs + README + LICENSE, choose between native run and Docker deployment.

### Story 11.1: Author Public README and Select License

As the developer-user,
I want a public README that articulates the AI-as-peer stance, the five irreducibles, the install + run procedure, and a license decision,
So that the public repo is presentable to the first external visitor.

**Acceptance Criteria:**

**Given** the v1.0 codebase is feature-complete
**When** I complete this work
**Then** `README.md` includes: (a) one-paragraph project description, (b) the five irreducibles, (c) the AI-as-peer stance, (d) install/run quickstart (native + Docker), (e) link to the schema spec, (f) link to the MCP tool documentation, (g) contributor information, (h) license badge
**And** `LICENSE` is either MIT or Apache 2.0 (decision recorded with reasoning in a separate `docs/adrs/001-license-choice.md`)
**And** `CONTRIBUTING.md` documents the development workflow, branching conventions, and code-style expectations
**And** `CHANGELOG.md` exists with v0.1, v0.5, v1.0 entries

### Story 11.2: Publish Schema Spec and MCP Tool Definitions to the Public Repo

As an external contributor or independent re-implementer,
I want to find the GEDCOM-7-superset schema specification and all MCP tool definitions in the public repo,
So that I can build a compatible client or fork without reverse-engineering.

**Acceptance Criteria:**

**Given** Epic 1 produced the schema in `packages/schema/spec/`
**When** I navigate to the public repo
**Then** `packages/schema/spec/SPEC.md` renders cleanly on GitHub with a clear table of contents
**And** `packages/schema/spec/json-schema/` contains all entity JSON Schemas with descriptive `$id`, `title`, and `description` fields
**And** `packages/schema/spec/json-schema/mcp-tools/` contains all MCP tool input/output JSON Schemas
**And** the schema package has a top-level README explaining how to use the JSON Schemas with Ajv or any other JSON-Schema-2020-12 validator
**And** the schema package version is published to npm registry as `@ancestry-manager/schema@1.0.0`

### Story 11.3: Build Multi-Stage Dockerfile and `docker-compose.yml`

As the user,
I want a Dockerfile and `docker-compose.yml` that produce a slim production container exposing the HTTP API + Streamable HTTP MCP,
So that I can run the app on a NAS or always-on server without Node setup.

**Acceptance Criteria:**

**Given** the v1.0 codebase
**When** I run `docker build -f docker/Dockerfile .`
**Then** a multi-stage build produces a final image of < 250 MB
**And** the image is based on `node:lts-alpine`
**And** `docker/docker-compose.yml` mounts `${ANCESTRY_DATA_DIR}` (canonical store) and `${ANCESTRY_CONFIG}` (config file) as volumes
**And** the HTTP port is bound to `127.0.0.1:3000` on the host (not exposed to LAN — NFR16)
**And** `MCP_TRANSPORT=streamable-http` env var is set in the compose file
**And** `docker compose up` brings up a working instance in under 30 seconds

*Superseded by Story 28.4 (SCP 2026-12-25): Debian-slim instead of Alpine; network bind with auth on instead of 127.0.0.1 only; three volumes (`/config`, `/state`, `/data`).*

### Story 11.4: Implement Streamable HTTP MCP Transport for Docker Mode

As an AI peer,
I want the MCP server to support Streamable HTTP transport in addition to stdio,
So that Claude Desktop's remote-MCP configuration can connect to a Dockerized instance.

**Acceptance Criteria:**

**Given** the Anthropic MCP SDK supports Streamable HTTP transport
**When** the server is started with `MCP_TRANSPORT=streamable-http`
**Then** the MCP server listens on `/mcp` of the same Fastify HTTP port
**And** the tool catalog and all tool behavior are identical to stdio mode
**And** AI provenance validation, idempotency, batch operations, and staged writes work identically
**And** an MCP client can connect using the documented URL (e.g., `http://localhost:3000/mcp`) and call all tools
**And** documentation explains how to configure Claude Desktop's remote-MCP config to point at the Dockerized instance

*Implemented 2026-12-19, ahead of the rest of Epic 11, for Claude Code over HTTP (not yet Docker-specific).* Delivered: `MCP_TRANSPORT=streamable-http|both`, stateless Streamable HTTP at `/mcp`; opt-in network bind (`HOST`) that requires `MCP_HTTP_TOKEN` and keeps the REST API and web app local-only; Host-header DNS-rebinding guard without a token. Docs: `docs/operating/mcp-over-http.md` (Claude Code and Claude Desktop). The Docker wiring itself stays with Stories 11.3/11.5.

### Story 11.5: Publish Docker Image to GitHub Container Registry + Write Operating Procedures

As the user (and OSS community),
I want a `ghcr.io/<org>/ancestry-manager:v1.0` image published and operating procedures documented,
So that "pull image + docker compose up" is a one-command path to a running instance.

**Acceptance Criteria:**

**Given** the Dockerfile from Story 11.3
**When** v1.0 is tagged in git
**Then** a GitHub Actions workflow builds and pushes the image to `ghcr.io/<org>/ancestry-manager:v1.0` and `ghcr.io/<org>/ancestry-manager:latest`
**And** the image is signed (or has a published SBOM) for supply-chain trust (best-effort, not blocking)
**And** `docs/operating/` contains: `running-natively.md`, `running-with-docker.md`, `backup-restore-procedure.md`, `email-to-inbox-setup.md`, `connecting-claude-desktop.md`
**And** the public README links to all operating procedures

*Split by SCP 2026-12-25: the GHCR image publishing moves to Epic 30; `running-with-docker.md` is written by Story 28.7; the remaining docs stay here.*

---

## Epic 13: Attachments Foundation — First-Class Entity, Per-Format Storage, Validation Pipeline (v0.5)

*Added 2026-05-18. Phase 1 of the three-phase attachment rollout from `research/technical-non-image-attachments-research-2026-05-18.md`. Establishes the Attachment-as-first-class-entity substrate; no user-visible preview UI changes yet (those are Epic 14).*

### Story 13.1: Author Attachment Entity JSON Schema and Shared `KIND_RULES` Table

As a developer,
I want a published Attachment entity schema and a shared `KIND_RULES` table for per-kind validation,
So that the server, web modals, and migration script all enforce the same MIME allowlist + size caps with no drift.

**Acceptance Criteria:**

**Given** the existing schema spec convention at `packages/schema/spec/json-schema/`
**When** Story 13.1 ships
**Then** `packages/schema/spec/json-schema/attachment.schema.json` defines the Attachment entity with required fields `id` (pattern `^AT-[0-9A-HJKMNP-TV-Z]{26}$`), `type: attachment`, `kind` (enum: `img|doc|audio|video|text|gedcom|bin`), `mime`, `local_path`, `sha256`, `size_bytes`, plus optional kind-specific fields (`page_count`, `duration_seconds`, `width_px`, `height_px`, `extracted_text_sha256`)
**And** `packages/core/src/attachments/rules.ts` exports a `KIND_RULES` constant mapping each kind to `{mimes[], practical_max, hard_max, exts[]}` per the architecture decision table
**And** Source/Artifact/Person/Event schemas gain an `attachments[]` array of `{attachment_id, role?, caption?}` references (role enum: `primary_scan | supporting_scan | transcript | audio_clip | video_clip | gedcom_export | portrait | other`)
**And** existing `image_local_path`, `external_image_url`, `attachment_id`, `portrait_attachment_id` fields stay (deprecated, removed in a later schema bump after migration completes)
**And** Ajv validates the new schema against fixture Attachment files including each `kind`
**And** TypeScript types are regenerated via `json-schema-to-typescript` for all four packages
**And** the published schema spec narrative in `packages/schema/spec/SPEC.md` documents the Attachment-as-first-class-entity decision with reference to `architecture.md`

### Story 13.2: Set Up Per-Format Attachment Directories and Migrate Artifact ID Prefix

As a developer,
I want the data repo to grow per-format attachment subdirectories and have all existing Artifact IDs rename from `A-<ULID>` to `AR-<ULID>` in a single migration,
So that the Attachment namespace `AT-<ULID>` is unambiguous and existing image attachments are preserved.

**Acceptance Criteria:**

**Given** an existing data repo with attachments under `attachments/img/` and Artifact files under `artifacts/A-*.md`
**When** the migration `packages/core/src/migrations/<date>-attachments-as-entities.ts` runs (forward-only, idempotent)
**Then** new subdirectories `attachments/{doc,audio,video,text,gedcom,bin}/` are created (`img/` keeps its existing files)
**And** every existing Artifact file renames `A-<ULID>.md` → `AR-<ULID>.md` and every inline citation `[[artifact:A-<ULID>]]` rewrites to `[[artifact:AR-<ULID>]]`
**And** every Person's `portrait_attachment_id`, every Source's `image_local_path`, and every Artifact's `attachment_id` produces a new `attachment-records/AT-<ULID>.md` Attachment entity file referencing the same on-disk binary (no binary moved, just indirected)
**And** the originating entity gains a corresponding `attachments[]` array entry referencing the new Attachment ID with appropriate `role` (`portrait` for Person, `primary_scan` for Source, etc.)
**And** the migration is bundled as a single git commit with structured reasoning note
**And** running `pnpm test` validates that every entity still resolves and the derived index rebuilds cleanly post-migration

### Story 13.3: Add Magic-Byte Content Sniffing and Per-Kind Validation to `upload_attachment`

As the user,
I want the upload route to detect content type from the file's actual bytes and reject mismatched declarations,
So that a `.pdf` file mislabeled as an image (browser quirk, copy-paste from chat tool, malicious spoofing) is rejected at the route rather than corrupting the canonical store.

**Acceptance Criteria:**

**Given** the existing `POST /api/upload_attachment` Fastify route accepting multipart uploads
**When** Story 13.3 ships
**Then** the route runs `file-type` magic-byte detection on the first 4KB of the upload stream before writing to disk
**And** if the declared `Content-Type` and detected MIME disagree, the request is rejected with Problem Details (RFC 9457) `status: 415`, `title: 'Content-type mismatch'`, `detail: '<declared> declared, <detected> detected'`
**And** the route looks up the detected kind in `KIND_RULES` (from Story 13.1) and rejects any MIME outside the per-kind allowlist
**And** the route enforces the per-kind hard size cap; soft warnings (at ~50% of hard cap) are surfaced as a `warnings[]` field in the success response
**And** valid uploads write the binary to `attachments/<detected-kind>/<ULID-prefix>-<sanitized-filename>.<ext>` and return `{attachment_id: 'AT-<ULID>', sha256, kind, mime, size_bytes, batch_id?}`
**And** `@fastify/multipart` streaming (busboy) is used for uploads; the route does not buffer the full upload in memory
**And** tests include: matching declared+detected (pass), spoofed PDF declared as JPEG (reject), oversized PDF (reject), unsupported MIME (reject)

### Story 13.4: Implement `create_attachment` Server Operation and MCP Tool

As an AI peer,
I want a staged-write `create_attachment` operation that registers an already-uploaded file as a first-class Attachment entity,
So that I can stage attachment metadata edits through the same review queue + bulk-approve discipline that governs entity edits.

**Acceptance Criteria:**

**Given** Story 13.3 has written a binary to `attachments/<kind>/` and returned an `attachment_id`
**When** an MCP client calls `create_attachment(attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, ...optional-kind-fields..., role?, target_entity?)`
**Then** the server validates the args against the Attachment JSON Schema (Story 13.1)
**And** validates that the binary at `local_path` exists and its actual SHA-256 matches the declared `sha256`
**And** stages a new Attachment entity file at `staging/<batch-id>/<request-id>.md` with `status: proposed`
**And** writes provenance fields (`model`, `version`, `prompt_template_id`) to the staged frontmatter; fails closed if any are missing
**And** if `target_entity` is provided, the operation chains an `attach_to_entity` staged write in the same batch (see Story 13.6)
**And** the tool returns `{request_id, status: 'staged', attachment_id}`
**And** approval (via review queue or `approve_staged_write`) writes the Attachment entity to `attachment-records/AT-<ULID>.md` in the canonical store via `withTransaction`

### Story 13.5: Refine `attach_to_entity` MCP Tool to Reference by Attachment ID

As an AI peer,
I want `attach_to_entity` to take an existing Attachment's ID (not inline binary data) and bind it to any parent entity by ID,
So that the MCP tool surface follows the side-channel-for-binary pattern and supports many-to-many attachment-to-parent relationships.

**Acceptance Criteria:**

**Given** the existing `attach_to_entity` MCP tool from v0.1 (took `target_id, attachment`)
**When** Story 13.5 ships
**Then** the tool signature changes to `attach_to_entity(target_entity, attachment_id, role?, caption?)`
**And** the tool validates that `target_entity` is a valid Person / Source / Artifact / Event ID
**And** validates that `attachment_id` exists in the canonical store (or is staged in the same batch — see Story 13.6)
**And** validates that `role` is one of the allowed values for the target entity type (`portrait` only on Person, `transcript` on Source, etc.)
**And** the operation stages an update to the target entity adding `{attachment_id, role?, caption?}` to its `attachments[]` array
**And** the v0.1 inline-binary signature is removed; any v0.1 callers that passed `attachment` inline see a Problem Details `status: 400` error directing them to the two-step pattern (upload + attach)
**And** documentation in `packages/schema/spec/mcp-tools/` is updated

### Story 13.6: Implement `_batch_id` Chaining Between Upload, `create_attachment`, and `attach_to_entity`

As the user,
I want the review queue to group an upload, its Attachment creation, and the entity-binding write as one logical operation,
So that rejecting any item in the chain deletes the orphaned binary file rather than leaving a zombie in `attachments/<kind>/`.

**Acceptance Criteria:**

**Given** the existing `_batch_id` MCP semantics from Epic 7
**When** Story 13.6 ships
**Then** `POST /api/upload_attachment` accepts an optional `_batch_id` form field; if absent, the server mints one and returns it in the response
**And** `create_attachment` and `attach_to_entity` MCP calls referencing the upload claim the same `_batch_id`
**And** the review queue surface (Epic 7 / Story 7.3) groups all three staged writes as one row with three sub-entries
**And** bulk-approve of the batch applies all three operations atomically via `withTransaction`
**And** bulk-reject of the batch deletes the orphaned binary at `attachments/<kind>/<filename>` after marking the staged writes rejected (best-effort filesystem cleanup; failure logs but does not block the rejection)
**And** approve-partial / reject-partial within a batch is supported but surfaces a confirmation prompt warning of orphan risk
**And** tests cover: full-batch approve, full-batch reject (verifies binary deleted), partial reject with confirmation

### Story 13.7: Update `SourceUploadModal` to Accept PDFs with Non-Image Filename Preview

As the user,
I want to upload a PDF as a Source's primary content without it silently orphaning,
So that the multi-format model is usable from the web UI immediately (PDF rendering inline lands in Epic 14).

**Acceptance Criteria:**

**Given** the existing `SourceUploadModal.tsx` in `packages/web/src/features/person/modals/`
**When** Story 13.7 ships
**Then** the `<input accept="...">` attribute broadens to `image/*, application/pdf, audio/*, video/*, text/plain, text/markdown` per the `KIND_RULES` shared module (no hardcoded MIME list in the component)
**And** the modal shows a "file icon + filename + size + detected kind" preview for non-image uploads (no PDF render yet — that's Epic 14 Story 14.1)
**And** image uploads continue to render the inline preview via `FileReader.readAsDataURL` (existing behavior preserved)
**And** the modal sends the upload to the `_batch_id`-chained upload + `create_attachment` + `attach_to_entity` pipeline from Story 13.6
**And** validation errors from Story 13.3 surface as inline error messages on the modal with the Problem Details `detail` text
**And** modal close mid-upload triggers AbortController on the in-flight upload (closes the deferred-work item from `deferred-work.md`)
**And** the modal's submit button is disabled while any upload is in flight

---

## Epic 14: Attachments Preview & Non-Image Kinds — react-pdf, Audio/Video, FTS Extraction (v0.5)

*Added 2026-05-18. Phase 2 of the three-phase attachment rollout. Builds on Epic 13's foundation.*

### Story 14.1: Integrate `react-pdf` for In-App PDF Preview

As the user,
I want PDF attachments to render inline in the SourceUploadModal preview and on entity detail pages,
So that I can read a scanned record without leaving the app or downloading the file.

**Acceptance Criteria:**

**Given** Epic 13 has shipped the Attachment entity and PDF upload pipeline
**When** Story 14.1 ships
**Then** `react-pdf@^9.x` is installed in `packages/web` with its worker script version matched exactly to the bundled `pdfjs-dist`
**And** a `<PDFViewer attachment_id="AT-..." />` React component renders any PDF attachment with page navigation (next/prev/jump-to-page), zoom (50% / 100% / fit-width), and a text-layer overlay for selectable text
**And** the SourceUploadModal preview (currently file-icon for PDF per Story 13.7) replaces the icon with the rendered first page when the upload completes
**And** every Source detail page with a PDF attachment renders the PDF inline below the Source metadata
**And** the PDF worker is configured per `react-pdf` documentation (worker path served from `packages/web/public/`)
**And** keyboard navigation works (Tab to controls, arrow keys for page nav within the viewer)
**And** large PDFs (>50 pages) load lazily per `react-pdf`'s built-in lazy-page-load mode

### Story 14.2: Render Audio, Video, and Plain-Text Transcripts Inline

As the user,
I want audio attachments to play with HTML5 `<audio>`, video attachments with `<video>`, and transcripts as inline text,
So that every supported attachment kind has a native rendering on its parent entity's detail page.

**Acceptance Criteria:**

**Given** Epic 13's Attachment entity supports audio/video/text kinds with proper MIME and `local_path`
**When** Story 14.2 ships
**Then** a `<AttachmentViewer attachment_id="..." />` component dispatches by kind to the right inline renderer
**And** for `audio/*` kinds: HTML5 `<audio controls src="/api/serve_attachment/AT-...">` plays the file with native browser controls
**And** for `video/*` kinds: HTML5 `<video controls>` with appropriate preload + poster (if available)
**And** for `text/*` kinds: the file body is fetched as text and rendered in a `<pre>` block with `text-wrap` styling; long transcripts are paginated by line count (~500 lines per page)
**And** the parent entity detail page (Source / Artifact / Person) renders one `<AttachmentViewer>` per `attachments[]` entry, ordered by `role` priority (`primary_scan` first, `transcript` next, etc.)
**And** the `GET /api/serve_attachment/:id` route returns the binary with correct `Content-Type` from the Attachment entity's `mime` field

### Story 14.3: Server-Side PDF Text Extraction via `unpdf` Into `attachment_text` FTS5 Table

As the user,
I want full-text search to hit content inside PDF attachments, not just markdown narrative,
So that searching for "Königsberg parish baptism 1857" finds the relevant PDF even if the parent Source's frontmatter doesn't mention those words.

**Acceptance Criteria:**

**Given** Epic 13 has shipped the upload pipeline and `attachment-records/` entity store
**When** Story 14.3 ships
**Then** `unpdf@^2.x` is added to `packages/server` dependencies
**And** the `create_attachment` operation (Story 13.4), when `kind === 'doc'`, extracts text via `unpdf` and writes it to the SQLite index's `attachment_text` FTS5 virtual table (schema: `attachment_id, content, language, sha256_of_content`)
**And** for PDFs larger than 10MB or with >50 pages, extraction runs in a background queue (in-process worker; no external job system); the Attachment entity is created immediately with `extracted_text_sha256: null`; the field is filled when extraction completes
**And** the full-text search endpoint joins `entity_fts` and `attachment_text` so a query like `q=Königsberg` returns both Source entities AND Attachment entities matching the term
**And** search result rendering shows attachment matches as "PDF (page N): …matching snippet…" with a deep link to the PDF preview at that page
**And** extraction failures (corrupt PDF, image-only PDF with no text layer) are logged structurally and the Attachment entity carries an `extraction_status: 'failed'` field — search still works on remaining attachments

### Story 14.4: Optional Audio/Video Metadata Extraction via `fluent-ffmpeg` (Gated on `ffprobe`)

As the user,
I want audio/video attachments to capture duration, codec, and dimensions if my system has `ffprobe` installed,
So that the entity detail page can show "12:34, mp3, 192kbps" without requiring me to install ffmpeg if I don't want to.

**Acceptance Criteria:**

**Given** Epic 13 has shipped audio/video upload support
**When** Story 14.4 ships
**Then** `fluent-ffmpeg@^2.x` is added to `packages/server` dependencies
**And** server startup probes for `ffprobe` in `PATH` (using `which ffprobe` or `where ffprobe` on Windows); records the result in process state
**And** `create_attachment` for `audio/*` or `video/*` kinds invokes `fluent-ffmpeg.ffprobe()` IF the probe succeeded; populates `duration_seconds`, `codec`, `bitrate`, `width_px`, `height_px` (for video) on the Attachment entity
**And** IF `ffprobe` is absent: `create_attachment` proceeds without metadata extraction; logs a single-line warning ("`ffprobe` not found; audio/video metadata fields will remain unset"); file remains uploadable and playable
**And** the `ffprobe` invocation is wrapped with a 30-second timeout to prevent CPU spikes on multi-GB videos; on timeout, the field stays unset
**And** documentation in `docs/operating/running-natively.md` mentions `ffmpeg` as a recommended optional dependency with platform-specific install instructions (Mac: `brew install ffmpeg`, Linux: `apt install ffmpeg`, Windows: `scoop install ffmpeg`)

### Story 14.5: Drop `ArtifactUploadModal` Image-Only Restriction

As the user,
I want to attach a PDF, audio, video, or transcript to an Artifact (e.g., a recording of grandfather describing the family bible),
So that Artifacts can carry multi-format provenance content, not just photographs.

**Acceptance Criteria:**

**Given** the existing `ArtifactUploadModal.tsx` rejecting non-image files in `handleFile`
**When** Story 14.5 ships
**Then** the modal's MIME allowlist references the shared `KIND_RULES` module rather than hardcoding image-only
**And** the modal accepts and previews each supported kind via the `<AttachmentViewer>` component from Story 14.2
**And** the upload flow uses the same `_batch_id` chained pipeline (Story 13.6)
**And** the artifact's detail page renders attached non-image content correctly (PDF inline, audio/video playable, transcript text inline)
**And** existing image attachment behavior on artifacts is unchanged

### Story 14.6: Surface PDF / Transcript Matches in Full-Text Search Results

As the user,
I want search results to show matches from inside PDF and transcript attachments with the matching snippet and a link to the PDF page or transcript position,
So that I can find a specific phrase across the entire archive's binary content, not just markdown frontmatter.

**Acceptance Criteria:**

**Given** Stories 14.1 and 14.3 have shipped
**When** Story 14.6 ships
**Then** the search results page (existing Epic 8 work) gains a new result category "Attachment content" alongside entity results
**And** each attachment match shows: parent entity (e.g., "in Source S-XXXX"), attachment kind icon + filename, page number (for PDFs) or line offset (for transcripts), and a ≤200-character snippet with the matched terms highlighted
**And** clicking an attachment match deep-links to the parent entity's detail page with the PDF viewer scrolled to the matching page (URL param `?attachment_id=AT-...&page=N`) or transcript scrolled to the matching line
**And** search ranking gives entity-frontmatter matches priority over attachment-content matches by default; an opt-in filter "Search inside attachments" toggles inclusion
**And** the FTS5 BM25 ranking respects per-attachment matches without flooding results from a single large PDF

---

## Epic 15: Attachments GEDCOM-7 OBJE Round-Trip & Maintenance Tooling (v1.0)

*Added 2026-05-18. Phase 3 (final) of the attachment rollout. Closes the GEDCOM-7-superset commitment for the multi-format world; ships the maintenance tooling that lets the user keep the data repo healthy long-term.*

### Story 15.1: Extend GEDCOM 7 Export to Emit Attachments as OBJE Multimedia Records

As the user,
I want my GEDCOM 7 exports to preserve every Attachment in the archive as a proper OBJE multimedia record,
So that another GEDCOM 7-aware genealogy tool reading my exported tree receives the full multi-format archive, not just the markdown narrative.

**Acceptance Criteria:**

**Given** the existing GEDCOM 7 export from Epic 7 Story 7.7 and the Attachment entity model from Epic 13
**When** Story 15.1 ships
**Then** the GEDCOM 7 exporter emits one OBJE record per Attachment entity in the canonical store
**And** each OBJE record carries the file reference (`FILE <local_path>`), MIME type (`FORM <mime>`), original filename (`TITL <original_filename>`), and any kind-specific metadata supported by GEDCOM 7 (page count for docs, duration for audio/video)
**And** parent entities (Source / Artifact / Person / Event) reference their attachments via OBJE record IDs in their GEDCOM 7 output, preserving the many-to-many relationship
**And** the fidelity report (FR30 + FR32a) lists every Attachment exported, with per-attachment status (`exported_ok` / `exported_with_warnings: <details>` / `skipped: <reason>`)
**And** the exported GEDCOM 7 file passes validation against the FamilySearch GEDCOM 7.0.x specification
**And** round-trip test: export → import → diff against canonical confirms zero attachment loss

### Story 15.2: Extend GEDCOM 7 Import to Ingest OBJE Records as Attachment Entities

As the user,
I want a GEDCOM 7 import to land OBJE multimedia records as first-class Attachment entities with proper parent-entity references,
So that a tree imported from another GEDCOM 7-aware tool slots into my multi-format archive cleanly.

**Acceptance Criteria:**

**Given** the GEDCOM 7 export from Story 15.1 and the Attachment entity model from Epic 13
**When** Story 15.2 ships
**Then** the GEDCOM 7 importer recognizes OBJE records and creates one Attachment entity per OBJE
**And** each Attachment's `kind` is detected from the OBJE's `FORM` (MIME) field using the shared `KIND_RULES` lookup; the binary file referenced by `FILE` is copied into `attachments/<kind>/`
**And** parent entities' OBJE references in the GEDCOM source become `attachments[]` array entries on the corresponding entity in the canonical store
**And** if the GEDCOM source references a file that's not present (broken OBJE), the import logs a fidelity-report entry and creates the Attachment entity with `ingest_provenance.source: 'gedcom-import-broken-ref'` and `local_path: null`
**And** the fidelity report lists every OBJE record imported with status (`imported_ok` / `imported_with_warnings` / `failed: <reason>`)
**And** round-trip test from Story 15.1's exported file recreates the original archive byte-equivalent (modulo expected GEDCOM-superset lossiness)

### Story 15.3: GEDZip (`.gdz`) Bundle Import and Export

As the user,
I want a single-file `.gdz` archive that bundles my GEDCOM 7 + all referenced binaries,
So that I can hand my entire archive to a family member or another tool in one portable artifact.

**Acceptance Criteria:**

**Given** GEDCOM 7 export from Story 15.1 supports OBJE records pointing at `attachments/<kind>/` files
**When** Story 15.3 ships
**Then** `export_gedcom_zip(output_path)` writes a `.gdz` file containing the GEDCOM 7 document + every referenced binary, with paths normalized so the OBJE `FILE` references resolve within the bundle
**And** `import_gedcom_zip(input_path)` extracts the bundle to a temporary location, validates the manifest, and runs the Story 15.2 import on the contained GEDCOM document
**And** GEDZip files are valid per the FamilySearch GEDCOM 7 GEDZip specification
**And** the operations expose MCP tools `export_gedcom_zip(output_path)` and `import_gedcom_zip(input_path, _batch_id?)`
**And** the web UI exposes "Export as GEDZip" and "Import from GEDZip" controls in the dashboard's backup/migration section

### Story 15.4: Implement `find_unreferenced_attachments` Maintenance MCP Tool and UI Surface

> **Absorbed into Story 26.4** (SCP 2026-12-22; ADR-P1 h): blob-aware audit and GC replace this story.

As the user,
I want a maintenance command that finds Attachment files on disk that no entity references,
So that I can clean up orphans from interrupted uploads, failed migrations, or stale data without manually `find`-ing the filesystem.

**Acceptance Criteria:**

**Given** Epic 13's Attachment entity model and the canonical-store directory layout
**When** Story 15.4 ships
**Then** an MCP tool `find_unreferenced_attachments(filter?)` walks `attachments/<kind>/` and the `attachment-records/AT-*.md` entity index
**And** returns a list of orphans, each with `local_path`, `size_bytes`, `last_modified`, and `reason` (`'no-attachment-entity'` / `'attachment-entity-missing-parent-ref'`)
**And** the tool is READ-ONLY — never deletes files
**And** a sibling tool `delete_unreferenced_attachments(attachment_ids[] | local_paths[])` performs the actual deletion, requires explicit user confirmation (in the web UI: a modal listing files + total size + checkbox confirmation; via MCP: requires an explicit `confirmed: true` arg, fails closed otherwise)
**And** the web UI exposes a "Find orphan attachments" surface under the dashboard's maintenance section showing the orphan list, total reclaimable space, and the deletion-confirmation modal
**And** the deletion operation commits to git with structured reasoning (`maintenance: deleted N orphan attachments, reclaimed M MB`)

### Story 15.5: Opportunistic Dedup-Detection by SHA-256 (Audit-Only)

> **Absorbed into Story 26.4** (SCP 2026-12-22; ADR-P1 h): blob-aware audit and GC replace this story.

As the user,
I want a maintenance command that finds Attachment files with identical SHA-256 hashes,
So that I can collapse duplicate references (e.g., the same parish-register scan accidentally uploaded twice) without the system silently rewriting my archive.

**Acceptance Criteria:**

**Given** Epic 13's Attachment entity records SHA-256 of every file at upload (NFR15c)
**When** Story 15.5 ships
**Then** an MCP tool `find_duplicate_attachments()` queries the Attachment entity index grouping by `sha256` where the group has > 1 entry
**And** returns groups of duplicates with all `attachment_id`s, parent-entity references, upload dates, and total reclaimable space if all-but-one were dropped
**And** the tool is READ-ONLY — never merges, never deletes
**And** the web UI surfaces duplicate groups under the dashboard's maintenance section; the user reviews each group and chooses which Attachment ID to keep + which to redirect (`redirect_attachment(from_id, to_id)` updates every parent's `attachments[]` reference + queues the originating file for deletion via Story 15.4's confirmed-deletion flow)
**And** redirection commits to git as a structured operation referencing all affected parents
**And** the dedup detection is OPPORTUNISTIC — never automatic. The user runs it when they want to. No background scan, no on-upload dedup-rewrite (consistent with `project-context.md` Critical Rule 7 — no silent autocorrect).

---

## Epic 18: Tree Explorer v4 — Research Views (v1.0)

*Added 2026-12-18.* Implemented directly from the design spec at the user's request (no create-story pipeline); the stories below record what was built. Reference implementation and spec live in `design/ui_kits/web/` (`TREE_VIEW_V4_SPEC.md`, `TreeExplorer-v4.jsx`, `tree-v4.css`). The tree-v2 work of Epics 16/17 is retired and superseded by this epic.

**Data-model decision (user, 2026-12-18):** the canonical store keeps person-to-person relations; the spec's Union/Link model is *derived* on the server. Parent sets come from a child's parents (paired by spouse/partner edges when there are more than two); a new optional `pedigree: birth | adoptive | candidate` on parent/child relations supplies the link kind, and the relation's `reasoning` is the evidence note. **Storage decision (user):** saved views are a git-committed `saved_view` entity in the data repo.

### Story 18.1: Relation Pedigree and the `saved_view` Entity

As the user,
I want to mark a parent/child link as birth, adoptive or a candidate hypothesis, and to store tree views in my archive,
So that the explorer can show parent sets the way my research actually stands, and my views live with the rest of my data.

**Acceptance Criteria:**

**Given** the Person schema
**When** a parent or child relation carries `pedigree: birth | adoptive | candidate`
**Then** it validates; absent means birth; any other value is rejected
**And** no data migration is needed (additive optional field, same precedent as Story 12.6's relation fields)
**And** `update_person_relations` accepts `pedigree` on add (parent/child kinds only) and in update patches, and auto-mirror copies it to the reciprocal relation
**And** a new `saved_view` entity type exists: `TV-<ULID>` ids, `saved-views/` directory, schema with `name` and `view { center, visible, parent_choice, pinned, zoom }` (no coordinates), notes in the markdown body

### Story 18.2: Tree Neighborhood Graph Endpoint

As the explorer,
I want one query that returns the spec's {people, unions, links} for the people on screen plus one step out,
So that layout and reveal-handle counts work without loading the whole tree.

**Acceptance Criteria:**

**Given** `POST /api/tree_neighborhood { ids }`
**When** the ids name Person files
**Then** the response describes those people, their parents/children/partners, and the siblings and co-parents that decide parent-set membership
**And** parent edges are merged from both directions; two or fewer parents form one union; more are paired by partnership; leftovers get single-parent unions (unknown side)
**And** a link's kind is the weakest pedigree among its parents (candidate > adoptive > birth) and its note is the relation's reasoning
**And** union and link ids are deterministic so saved parent choices survive reloads
**And** each person carries given/surname, compact birth/death text and places, a derived surety, source count, hints (proposed AI writes awaiting review) and `added` (record creation)
**And** ids without a Person file are reported as `missing`; invalid input is a 400 Problem Details

### Story 18.3: Saved Views CRUD

As the user,
I want to save, update, list and delete tree views,
So that a research thread can be stopped and resumed.

**Acceptance Criteria:**

**Given** `GET/POST /api/saved_views` and `PATCH/DELETE /api/saved_views/:id`
**When** I save or change a view
**Then** each write is one git commit attributed to the human, the view state is validated (Person ids, zoom 0.4–1.4, no stored coordinates) and notes round-trip exactly
**And** notes are full-text searchable
**And** unknown ids return 404 Problem Details

### Story 18.4: Explorer Model, Layout and Lines (port)

As a developer,
I want the reference implementation's model, layout and line functions ported to typed, pure modules,
So that the explorer behaves exactly as designed and can be tested without a DOM.

**Acceptance Criteria:**

**Given** `features/tree/model.ts` and `features/tree/layout.ts`
**When** run on the reference sample data
**Then** they follow spec §3–§6: relatives, BFS generations, parent-set defaults, two-pass layout with couples as units, least-movement overlap removal, stability (on-screen and pinned cards keep x), partner "=" lines with a ring, per-family lanes, typed/faint descent lines, sibling brackets, new-since-saved

### Story 18.5: Explorer UI and `/tree` Route

As the user,
I want the explorer page itself,
So that I can work in the view the design describes.

**Acceptance Criteria:**

**Given** `/tree` (full-window, outside the app shell; `?person=` starts from a person, `?view=` opens a saved view; with neither it opens on the tree's central person — the "you" lineage anchor, else the archive's first person, i.e. the GEDCOM home person)
**When** I use it
**Then** cards, reveal handles (with counts, "N sets", candidate/adoptive styling), click/double-click/Enter, quick view (Right-click/Space/Shift+F10), the arrow-key compass, card drag-to-pin, canvas pan, Ctrl/⌘-scroll zoom (40–140%), search (name/place/year plus server full-text search), tidy layout and reduced-motion behave as spec §7 describes
**And** markup and styles come from the design kit (`tree-v4.css` aliased from `design/`, never copied)
**And** the person page's Family tab offers "Open in tree"

### Story 18.6: Saved-Views Panel and "New Since Saved"

As the user,
I want my saved views listed with what changed since I saved them,
So that I notice new relatives when I return to a thread.

**Acceptance Criteria:**

**Given** the saved-views panel
**When** views exist
**Then** each shows name, center, people count, saved date and "N new relatives since saved" (relatives one step out created after the save); their handles carry the amber dot
**And** "Save as new", "Update view" (with the "Edited" tag when the open view differs) and research notes work against the server

### Story 18.7: Pedigree Setter in the Relationship Editor

As the user,
I want to set a parent/child link's type where I edit relationships,
So that candidate and adoptive parent sets can be recorded without editing files.

**Acceptance Criteria:**

**Given** the Edit relationships page
**When** a relation is parent or child
**Then** a "Link type" control offers Birth / Adoptive / Candidate (default Birth), candidate explains that its evidence goes in Reasoning, and saving sends `pedigree` on add or in the update patch

---

## Epic 19: Rootline App — Shell, Tree in the Shell, Source Library (v1.0)

*Added 2026-12-19.* Specs and reference prototypes: `docs/design/rootline-app/` (`APP_SHELL.md`, `TREE_VIEW_V4_SPEC.md`, `SOURCES_SPEC.md`); implementation plan approved by the user: `docs/design/rootline-app/PLAN.md`. Implemented directly from the specs (no create-story pipeline); stories record what is built. Routing uses real routes (the user's brief), not the spec's hash routes.

### Story 19.1: App Shell — Header, Section Tabs, Routes, Global Search

As the user,
I want one header with section tabs and a global search on every page,
So that I move between Tree, Sources and the other sections without losing my place.

**Acceptance Criteria:**

**Given** any page
**When** it renders
**Then** the 60 px header shows the logo, the tree switcher (display-only), the tabs Tree / Sources / Timeline / Places / Collaborators, global search, Share (stub), the notifications bell (review queue) and the user menu (People, Artifacts, Inbox, Review queue, Smart groups, Categories, Search, Export)
**And** there is no app-wide sidebar; `/` redirects to `/tree`; the Dashboard is retired
**And** `/tree`, `/tree/:personId`, `/tree/views/:viewId` open the tree explorer embedded (no logo/search of its own); it stays mounted across tabs and keeps its state; each tab returns to where it was left
**And** existing pages render inside the shell with their tab highlighted (People → Tree, Artifacts and Sources → Sources, Places → Places)
**And** Timeline, Places and Collaborators are placeholder pages
**And** ← → move between tabs; ⌘K / Ctrl+K focuses search; search lists up to five people (pick → `/tree/:personId`) and a last option that searches everything (becomes "Search source readings" in Story 19.6)

### Story 19.2: Global Search with Spelling-Variant Normalization

As the user, I want people found in any spelling, so that Rosenmeyer finds Rosenmeier.
**Acceptance Criteria:** `normalizeSpelling()` in core implements SOURCES_SPEC §5; `GET /api/global_search` returns up to five people (name, birth year, place) over a derived `person_names_idx`; tests for variant spellings.

### Story 19.3: Tree Explorer Completion in the Shell

As the user, I want the remaining TREE_VIEW_V4_SPEC layout cases covered, so that expanding never breaks couples or overlaps.
**Acceptance Criteria:** tests for third partner, cousin marriage (one card, extra line), expand-without-moving per direction, one rail per family; readings linked as evidence against a candidate parent set show in the quick view (after 19.5).

### Story 19.4: Source Library Data Model and API

As the user, I want archives, registers, scans, index blocks, readings, research questions, coverage and ruled-out near-misses stored in my archive, so that negative evidence is kept.
**Acceptance Criteria:** `archive` (AV-), `collection` (CL-), `research_question` (RQ-) entities per PLAN §2.2; derived reading/variant tables with backfill; endpoints per PLAN §3 with tests (including variant-spelling reading search).

### Story 19.5: Source Library Screens

As the user, I want the library, coverage grid, scan viewer with readings, edits and person links, so that I can work through registers.
**Acceptance Criteria:** per SOURCES_SPEC §3–§4; scan images read from a local folder (File System Access API, webkitdirectory fallback), never uploaded; edits keep the original; links match / mention / against (with the parent set).

### Story 19.6: Research Question Page and Reading Search Results

As the user, I want a question's coverage and ruled-out list, and search results that show a documented negative.
**Acceptance Criteria:** per SOURCES_SPEC §4 "Research question page" and "Search results"; the shell's last search option becomes "Search source readings for …".

### Story 19.7: Register Importer

As the user, I want to import my register folders (README, read logs, index files, image names), so that St Marien and the Bürgerbuch load without retyping.
**Acceptance Criteria:** per SOURCES_SPEC §7; parsers tested on fixtures; preview with unparsed lines before saving.


## Epic 20: MCP Connector Feedback — Bulk Import Ergonomics (v1.0)

Added 2026-12-19 from feedback an AI peer gave after a large import over MCP (about 230 single approvals). The user decided that agents may approve staged writes, including whole batches, with no extra gate ("especially when drafting together entire parts of the sub tree"). Build order follows the payoff/effort ranking agreed in chat.

### Story 20.1: Safe Retries for MCP Writes

As an AI peer, I want a retried write to be recognised as a retry, so that a dropped connection never stages a duplicate.
**Acceptance Criteria:** `_request_id` is published on every write tool's inputSchema with a description of retry semantics; the same id with the same arguments (key order irrelevant) returns the original result; the same id with different arguments or a different operation returns 409; a malformed `_request_id` returns 400 instead of being ignored; the server instructions describe retries.

### Story 20.2: DateValue Validation at the Boundary

As an AI peer, I want impossible dates refused when I stage them, so that errors don't surface at approval.
**Acceptance Criteria:** one `validateDateValue()` in core replaces the four copies in create_conclusion / update_source_metadata / update_place_metadata / update_artifact_metadata; real months and days (leap years); `exact` needs YYYY-MM-DD; `between` compares earliest(from) ≤ latest(to); unknown fields and bad surety rejected; messages name the field path.

### Story 20.3: Bulk Approve and Reject over MCP

As an AI peer drafting a sub-tree with the user, I want to approve a whole batch in one call.
**Acceptance Criteria:** `bulk_approve_staged_writes` and `bulk_reject_staged_writes` MCP tools wrap the existing bulk core (≤500 per call); select by `batch_id` (all `proposed` writes in it) or by explicit `staged_request_ids`; per-item results; `bulk_request_id` makes retries safe; no extra gate (user decision).

### Story 20.4: Upload Attachments over MCP

As an AI peer on a remote MCP connection, I want to upload a file through MCP, so that I don't need the HTTP side channel.
**Acceptance Criteria:** `upload_attachment` tool takes base64 content + filename (+ optional mime), reuses the HTTP route's sniffing, per-kind size caps and storage; returns the fields `create_attachment` needs; capped below the HTTP limit with a clear error pointing at the HTTP route for larger files.

### Story 20.5: Evidence Attachments and Region Targets

As a researcher, I want evidence to cite the scans it was read from, and regions to say which scan and page they mark.
**Acceptance Criteria:** optional `attachment_ids` on Evidence (`create_evidence` accepts them; each must be an AT- id attached to the Source or staged in the same batch); optional `attachment_id` + `page` on regions (`update_source_regions` validates them); the image annotator shows only the regions of the scan on screen; tool descriptions explain that a region's `attachment` field is its annotation payload, not a file.

## Epic 21: Live Updates — the UI follows MCP and API writes (v1.0)

Added 2026-12-20. The user asked for the UI to show changes automatically as MCP tools or APIs change the data. Decisions: cover app writes only (no file watcher for hand edits or git pulls); refresh in place plus a subtle notice when someone else changes what's on screen. One server process serves the web API, MCP over HTTP and stdio MCP, so one publish point covers every app write.

### Story 21.1: Commit Signal in Core

As the server, I want one signal after every successful canonical write.
**Acceptance Criteria:** `onCommitted(dataRepoRoot, listener)`; `withTransaction` notifies after files, index and git succeed with entities written/deleted, staged-write changes, operation, request id and provenance; not on failure or idempotent replay; a throwing listener never fails the write; `TransactionResult.changes`.

### Story 21.2: `changed` Server Event

As the UI, I want a `changed` event on the existing stream for every write.
**Acceptance Criteria:** hub `ChangedEvent` (ids, operation, actor, staged changes; no content); published for MCP proposals, approvals, bulk approvals, direct HTTP writes, saved views, smart groups, extraction; `update_staged_payload` notifies explicitly; `/api/events` alias.

### Story 21.3: Web Live Stream and Central Invalidation

As the user, I want open pages to refresh when the data behind them changes.
**Acceptance Criteria:** one app-wide stream (`LiveUpdatesProvider`); `invalidateForChange` maps entity types to query keys reusing feature helpers; bursts coalesced; refetch on reconnect; Review queue shares the stream; the shell's review-count poll becomes a 5-minute fallback.

### Story 21.4: Change Notices

As the user, I want to know when Claude changes what I'm looking at.
**Acceptance Criteria:** auto-dismissing notice for changes to the record on screen (or new proposals on the Review queue) by another actor; none for this tab's own writes (request id, or a "you" change within seconds of this tab's write) or unrelated records.

### Story 21.5: Full Fact Detail and Media on Facts

As the user, I want the Facts tab to show as much as ancestry.com does — the fact's text and whether media is attached — and Claude to be able to fill it in.
**Acceptance Criteria:** FactCard renders a structured value's `title` (as the label), `value`, `place_text`, `spouse`/`spouse_ref` (link) and `description` (clamped, "Show more"); conclusions gain optional `attachment_ids` (schema + SPEC), shown as a media badge with thumbnails opening a viewer; `update_conclusion` gains `value_patch` (shallow merge, null removes), `attachment_ids` (replace, [] clears) and `evidence_refs` (replace); `create_conclusion` gains `attachment_ids`; attachments must exist or be created in the same batch; staged-write and provenance rules unchanged.

### Story 21.6: Person Gallery

As the user, I want an Ancestry-style Gallery per person: every picture and document on the person or their facts, plus the scans of the sources that back them, and to manage them there.
**Acceptance Criteria:** `GET /api/person_gallery` (own + fact media merged, facts per item, source scans grouped by source, legacy portrait); `update_person_attachments` staged op/MCP tool (caption set/clear, role within the person allowlist, remove — record kept); Gallery tab (`?tab=gallery`, badge) with filters, grid, "From sources", shared `MediaViewerDialog` with details and actions (caption, profile photo, link to fact, remove), upload (upload → create_attachment → attach_to_entity in one batch, optional profile photo / fact link); pending changes approved from the tab; live updates refresh it.

### Story 21.7: Delete a Fact

Added 2026-12-21. As the user, I want Claude (and me, from the edit page) to be able to delete a wrong or duplicate fact.
**Acceptance Criteria:** staged op / MCP tool / `POST /api/delete_conclusion` (`entity_id`, `conclusion_id`, optional `reason`) removes the Person Conclusion outright on approval, in one git commit (history keeps it); refused if the person or fact is missing, at stage and at approval; no sibling is promoted when the preferred fact goes; media records the fact linked are kept; the edit page's delete button now sends it on save; the review queue shows the fact being removed and the reason.

### Story 21.8: PDF Thumbnails in the Gallery

Added 2026-12-21. As the user, I want a PDF in a person's Gallery to show a picture of its first page instead of a generic icon.
**Acceptance Criteria:** `GET /api/attachment_thumbnail/:id` returns a PNG of page 1 (320 px wide) for a `kind: doc` Attachment, drawn on the server with unpdf + `@napi-rs/canvas`; the file is resolved through the same traversal-checked path as the serve routes; the PNG is saved once under `.ancestry-manager-state/thumbs/` keyed by the PDF's mtime and size (a replaced PDF gets a new picture) and served with an ETag (304 on If-None-Match); 400 malformed id, 404 unknown, 415 not a PDF, 422 the PDF cannot be drawn (remembered, not retried on every request; timeouts are retried); Gallery PDF tiles (own items and "From sources") show the picture with a "PDF · N p." badge, and fall back to the icon if it fails to load; clicking still opens the full viewer.

## Epic 22: Research To-dos (v1.0)

Added 2026-12-21. The user asked for a per-person list of things still missing or inconsistent, which agents can flag and maintain. Decisions: to-dos are their own record type (one list across the archive, room for to-dos on sources), and they are written directly — not staged — since they are notes about the research, not claims about the family.

### Story 22.1: Research To-dos

As the user, I want agents (and me) to flag what's missing or inconsistent about a person and keep that list current.
**Acceptance Criteria:** entity type `todo` (`TD-`, `todos/`) with title, subject, kind (missing, inconsistent, duplicate, unsourced, question, other), priority, status (open/done/wontfix), refs, resolution, details as body; derived `todos` index table (not in full-text search); MCP `add_todo`, `update_todo`, `list_todos` (direct writes with provenance and `_request_id`); `get_entity` reads TD- ids; HTTP `/api/todos`; person To-dos tab with open-count badge; archive-wide `/todos` page in the menu; live updates refresh lists.

## Epic 23: Tree Quality & Repository Statistics (v1.0)

Added 2026-12-21. A top-level Quality page that scores how solid the tree is and drills into what's wrong, plus repository statistics. Decisions: the score weights the home person's own line (ancestors 1.0, their partners and children 0.5, everyone else 0.15); all four areas; drill-down navigates and turns issues into to-dos; current score only, no history; each person gets a red/amber/green record light (green ≥85, amber 60–84, red <60).

### Story 23.1: Checks and scoring engine
18 checks in four areas: missing data (no birth/death/parents/sex, vague dates, unlinked places), inconsistencies (died before born, lifespan, parent ages, born after a parent died, conflicting facts, one-sided relations, same-sex parents), evidence gaps (unsourced vitals, low confidence, supporting scans not on a fact, evidence nobody cites) and duplicates (normalised name + given-name prefix + birth within 2 years, minus pairs marked different). A record starts at 100 and loses each check's weight per issue (capped per check).

### Story 23.2: API and MCP tool
`GET /api/quality`, `/api/quality/issues`, `/api/quality/people`, `/api/quality/person/:id`, `POST /api/quality/scores`; MCP `get_tree_quality` (summary, one check, one person, stats). Cached in memory, recomputed after any commit (mtime-cached file reads).

### Story 23.3: Quality page and drill-down
Shell section "Quality": tree score ring, red/amber/green split, four area cards (points lost), checks ranked by impact, drill-down table with lineage filter and deep links to the right person tab.

### Story 23.4: To-dos from issues
To-dos gain an optional `check`; `POST /api/quality/todos` creates one per person (skipping those with one open for the check); `add_todo` accepts `check`.

### Story 23.5: Repository statistics
Archive contents and coverage, tree shape (pedigree completeness per generation, earliest ancestor, surnames, birthplaces, people by century), git activity (weekly you vs agents, authors, operations, latest changes) and storage.

### Story 23.6: Per-person record score
Header "Record" light on the person page, "Record quality" card on Overview with Show / Make to-do per problem, People view weakest-first with filters.

## Epic 24: Photo Albums (v1.0)

Added 2026-12-21. Upload the user's own photos and the family's old albums: nested albums; people tagged in each picture (face boxes or a plain list) with the right person; place, date, notes; the events a picture shows (a person's fact, e.g. a marriage); the front and back of each print, with the handwriting on the back transcribed. Decisions: Photo (PH-) and Album (AL-) are their own record types; the user's own edits apply at once while an agent's are staged for review; face boxes plus "also in this photo"; back: transcription field with translation, agent transcription as a proposal, flip view (no automatic pairing on upload).

### Story 24.1: Album and photo records, schema, index
`album.schema.json` (title, parent_id, kind, ordered items, cover, date range, original artifact) and `photo.schema.json` (front/back attachment, date as written, place, people with FACE ids and optional normalised region, events, back_text, original artifact, tags; notes in the body). Derived tables album_tree, album_items, photos, photo_people, photo_events; back text searchable; a photo backlinks its people, place and events.

### Story 24.2: Operations and MCP tools
create_album, update_album (no cycles), update_album_items, create_photo, update_photo (people add/update/remove). Staged over MCP; `registerWriteRoute` gains an opt-in `direct_execute` path for the web app (also enabled for create_attachment). Read: /api/albums, /api/albums/:id, /api/photos/:id, /api/photos?…; MCP list_albums, get_album, get_photo, find_photos (back_untranscribed).

### Story 24.3: Albums section, tree, grid, upload
Shell tab Albums: nested tree with drag to re-parent, album cards (covers and counts include sub-albums), album page with sub-albums and a photo grid (drag to reorder, select → remove / cover), drop or pick files, uploaded 3 at a time with progress.

### Story 24.4: Photo viewer
/albums/:id/photos/:id and /photos/:id: dark stage, flip front/back (button or F), side by side, ←/→ through the album, details panel (title, date, place, events from the tagged people's facts, notes, albums).

### Story 24.5: People in photos
"Tag people" (T): drag a box around a face, pick the person or describe someone unknown; click a box to change or remove; hover shows names; "also in this photo" list. Person Gallery tab gains a Photos section.

### Story 24.6: Back transcription
Transcription, language and translation on the photo; agent proposals (e.g. from find_photos back_untranscribed) shown on the photo with Accept / Reject.

## Epic 25: Performance & Concurrency Under MCP Load (v1.5 Platform — fast-tracked)

Added 2026-12-22 by the Sprint Change Proposal (`sprint-change-proposal-2026-12-22.md`, §4.1), approved and fast-tracked ahead of the rest of v1.5. Problem: while an AI peer writes in bulk over MCP, pages hang for seconds, MCP calls time out, and tree and search are the worst affected. Suspected causes: synchronous better-sqlite3 blocking the single event loop; a full-tree `git status` (about 40k files, `core.fsmonitor` and `core.untrackedCache` off) on the commit path; one live-event refetch per commit. **Measure first.**

**Targets (NFR30):** during a 200-write MCP batch, person page p95 < 300 ms; tree and search p95 < 1 s; zero MCP client timeouts; event-loop delay p99 < 50 ms.

### Story 25.1: Measure first — instrumentation and load baseline
Per-request timing; event-loop delay monitor (`perf_hooks.monitorEventLoopDelay`); per-step timing for git (add, status, commit) and SQLite (query and upsert), logged through Pino. A repeatable load script runs a 200-write MCP batch while issuing concurrent UI reads (person page, tree, search, stats) and writes a baseline report: p50/p95/p99 per endpoint, event-loop delay, the slowest git and SQL steps. **Done 2026-12-23.** Its report rescoped the rest of the epic (below).

### Rescope 2026-12-23 (from the 25.1 baseline)

The baseline (`implementation-artifacts/perf/25-1-baseline-2026-12-23T20-45-11-263Z.md`) changed the plan:
- **Two concurrent writers collide on the git lock** (40 conflicts, rollbacks, a bulk approval that never returns). This is the real cause of the MCP timeouts.
- **The event loop is not blocked:** net p99 17–47 ms, and reads meet NFR30.
- **There is no full-tree `git status` on the write path:** the old 25.2 premise was wrong.

Stories after 25.1 were renumbered; none had been started.

| Story | Change |
|---|---|
| 25.2 | **New, first.** Serialize git-touching writes. Absorbs the old 25.4. |
| 25.3 | The old 25.2, rescoped to stats, git settings and bulk-approval speed. |
| 25.4 | The old 25.5, coalescing live events, moved up. |
| 25.5 | The old 25.3, reads off the main thread. Deferred. |

**Added target:** bulk approval of 200 staged writes in under 3 s.

### Story 25.2: Serialize git-touching writes and fix the hung approval
**Goal:** two writers never run git at the same time.

**Scope:**
- One in-process async write queue (a mutex, no worker thread: the 25.1 data shows the event loop isn't the bottleneck). It covers every path that touches git or the canonical store: `withTransaction`, chunk flushes (`flushBatchCommits`), bulk approve/reject, `end_batch`, startup recovery, and any direct `git` writer in core.
- Each commit includes only its own paths. Today `git commit -m` commits whatever is staged, including another writer's files.
- Find and fix the `bulk_approve_staged_writes` call that never returns after a failed rollback (`git reset --hard` failing on the lock).
- MCP and HTTP callers wait in the queue with a bounded timeout and get clear Problem Details if it expires.
- Graceful shutdown drains the queue.

**Acceptance:**
- The 25.1 S2 scenario (two agents at once) runs with **0 lock conflicts, 0 rollback resets, 0 timeouts**, and every batch is committed and approved.
- S1 and the reads stay within NFR30.
- Verified with `perf:baseline`; the new report is kept next to the 25.1 one.

### Story 25.3: Write-path speed: stats, git settings, bulk approval
- **(a) `/api/stats`:** stop running `git log` over the full history after every commit. Cache by HEAD and update incrementally, or count from the index. Target: stats p95 during writes back near idle (~20 ms).
- **(b) git settings:** enable `core.fsmonitor` and `core.untrackedCache` on the data repo at startup (detect support, log when unavailable), and measure `staging.flush` before and after.
- **(c) bulk approval:** instrument its phases and bring it to ≤ 10 ms per item (200 items < 3 s).
- Verified with `perf:baseline`.

### Story 25.4: Coalesce live events (moved up)
- Batch commit notifications to the web app in a window of about 250 ms, deduplicated per entity, so a 200-write batch causes a handful of UI refetches, not 200.
- Add a browser-side measurement (refetches per `changed` event with a person page open) so the "pages hang" symptom is verified.
- Amends Epic 21 (follow-up; Epic 21 is not reopened).

### Story 25.6: Bulk approval ≤ 3 s: prefetch target entities (added 2026-12-23 from the 25.3 review; deferred 2026-12-23)
- **Context:** 25.3 brought a 200-item bulk approval from 11.0 s to 4.1 s, narrowly missing its ≤ 4 s target. The remaining dominant phase is the sequential `apply` loop: each item awaits its target entity's read.
- **Scope:** inside the chunk's lock, prefetch every item's target entity concurrently (read-only, `mapLimit`). `apply` reads it from a per-transaction read cache that defers to the pending overlay (Story 20.3), so later items still see earlier items' writes.
- **Target:** S1 bulk approval of 200 ≤ 3 s; chunk lock hold p50 ≤ 0.75 s; all 25.2 guarantees unchanged.

### Story 25.5: Reads off the main thread (deferred)

> **Epic 25 closed 2026-12-23** by the owner. 25.1–25.4 done; 25.5 and 25.6 deferred (see `implementation-artifacts/deferred-work.md`). Outcome: two concurrent agents went from MCP timeouts (64 s with a hung call) to 8.8 s with 0 conflicts; a 200-item bulk approval went from 11.0 s to ~3.5 s.

- A worker-thread pool with its own better-sqlite3 read connections (WAL) for tree, search and stats.
- **Deferred:** the 25.1 data doesn't justify it on the owner's machine. Decide after re-running `perf:baseline` on the Unraid server (Story 28.7).

## v1.5 Platform — Epics 26–29

Approved 2026-12-22 in `sprint-change-proposal-2026-12-22.md` (§4.2–4.6). Epic 26's stories are written below, from ADR-P1/P2 and `docs/design/blob-storage-spec.md` (Story 26.1), and Epic 27's from ADR-P4 and `docs/design/identity-access-spec.md` (Story 27.1). Epics 28–29 are still pending their ADRs; until then the proposal holds the authoritative story list.

## Epic 26: Blob Storage & Data-Repo Layout (v1.5 phase A; 26.8 in v1.0)

Binaries live in a content-hash blob store (R2 holds the master copy; a local driver and a verified cache keep local mode offline-capable). The data repo holds only text, in even hash-bucket folders. Decided proposals leave `staging/`, and history is rewritten without binaries. Contract: ADR-P1/P2 in `architecture.md` and `docs/design/blob-storage-spec.md` (§ numbers below). **Gate:** no story here starts before ADR-P1/P2 are Accepted (Story 26.1).

### Story 26.1: Storage ADR and spec *(done 2026-12-23; ADR-P1/P2 Accepted)*
ADR-P1 (blob storage) and ADR-P2 (data-repo layout) in `architecture.md`; the implementation spec; the PRD storage items (NFR21, NFR28, FR75, FR76). Story file: `implementation-artifacts/26-1-storage-adr-and-spec.md`.

### Story 26.2: BlobStore core — local and S3 drivers (spec §1–2)
As the owner, I want one blob-store interface with a local-folder driver and an S3-compatible (R2) driver, so that binaries can be stored outside git with verified, atomic writes.

**Acceptance Criteria:**
- `BlobStore` exactly as spec §1 (it implements 26.8's `BlobSource` / `BlobSink`); errors as spec §1.
- Local driver: atomic temp+rename with fsync; Range reads. The store folder must be outside the data repo (checked at startup).
- S3 driver: single put with `If-None-Match: *` and `x-amz-meta-sha256`; multipart above 64 MiB, visible only on completion. Bytes verified before send or completion; Range reads; presigned GET with content type and disposition.
- Config from env or `[blob_store]` (spec §2); secrets never logged; `BlobConfigError` at startup.
- **One conformance suite (spec §2, tests 1–11) passes against both drivers.** S3 runs against a real local MinIO (no mocks), in CI and with `ANCESTRY_TEST_MINIO=1`.
- New dependencies `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` and `@aws-sdk/lib-storage`, pinned.

### Story 26.3: Local read-through cache and offline outbox (spec §3)
As the owner working offline, I want cached files to keep opening and new uploads to queue, so that local mode stays usable without a network connection.

**Acceptance Criteria:**
- `CachedBlobStore` wraps the remote driver.
  - Every fill is verified (a mismatch is never cached).
  - LRU eviction down to 90 % of the cap (default 10 GiB, configurable); outbox entries are never evicted.
- **Offline:**
  - a cache hit is served; a miss gives `BlobUnavailableError` → Problem `blob_unavailable` (503, `Retry-After`);
  - uploads go to the outbox (verified) and the record is committed as usual;
  - the drainer uploads with backoff when the store is reachable.
- `outboxStatus()` appears in `/api/health` and in a UI indicator (pending count, per-attachment badge).
- The export source covers remote ∪ outbox; a 26.8 export taken while offline includes queued blobs.

### Story 26.4: Write path, record v2, audit and GC (spec §4; absorbs 15-4, 15-5)
As the owner, I want uploads to go to the blob store, and every reader to find binaries through one accessor, so that no record ever points at a missing file and duplicates are stored once.

**Acceptance Criteria:**
- `attachment.schema.json` v2 (`storage: blob | git`, conditional `local_path`) as spec §4; v1 records still read.
- **`attachmentContent` / `openAttachment` are the only way to read binary content.** All 18 readers listed in spec §4 are moved, with no remaining `local_path` file access outside the accessor (a test enforces this).
- Upload: validate while streaming (the existing four layers), then `store.put`, then the record (or staged proposal) with `sha256` and `storage`. Text attachments stay `storage: git`. Reject no longer unlinks.
- **`blobs:audit`** (CLI and read-only MCP tool `audit_blobs`) reports missing blobs, unreferenced blobs, size mismatches and shared blobs (absorbs 15-5).
- GC: blob-aware `find_unreferenced_attachments` with a 7-day grace period; references = HEAD ∪ open proposals ∪ outbox. `delete_unreferenced_attachments` stays human-gated (absorbs 15-4).
- Crash test: a failure between the blob put and the record commit leaves only an orphan blob, which audit reports.
- *As built (2026-12-24, after review):* references are read from the working tree (records and staging files on disk); the 7-day grace also protects **recent use** (records changed in the window, via git history, and uploads in it, via a local upload ledger); deletion is CLI-only (`blobs:gc --delete --yes`), holds the server lock, refuses unless the clone is level with its upstream, and commits `maintenance: deleted N unreferenced blobs, reclaimed M MB`; `blobs:audit --verify` is CLI-only. `create_attachment` checks the stored bytes' type against the declared kind and MIME, and approve re-checks the blob exists. Details: story file and spec §4.

### Story 26.4b: Web side of the blob store — id-based attachment URLs, inbox flow, upload badge, maintenance screen
*Split from 26.4 by the owner on 2026-12-24: 26.4 is core and server only.*

As the owner using the web app, I want every screen to open attachments by id and to see which files are still waiting to upload, so that files kept in the blob store show everywhere and I can review and clean up unused files.

**Acceptance Criteria:**
- Every web place that builds `/api/attachment?path=<local_path>` for an Attachment record uses `/api/serve_attachment/:id` instead (≈15 call sites: gallery, fact media, source scans, evidence images, custody timeline, media viewer, attachment slot, PDF viewer, albums, person photos, photo stage, tree portraits). Legacy path-based files (`portrait_attachment_id`, artifact `attachment_id`, Source `image_local_path`) keep `?path=` until 26.7.
- The inbox upload creates an Attachment record and links it, instead of `create_source({ image_local_path })`, so it works when uploads go to the blob store.
- A per-attachment "waiting to upload" badge (deferred from 26.3) on attachments still in the outbox.
- A maintenance screen: `blobs:audit` results, unreferenced blobs past the grace period, and a confirm-and-delete modal (files, total size, checkbox) backed by a human-only HTTP route; deletion stays off MCP (absorbs the 15-4/15-5 UI).
- No store configured: every screen behaves as today.

### Story 26.5: Serving — signed URLs, Range and derived thumbnails (spec §5; picks up 21-8)
As a reader in the browser, I want attachments to open fast and media to seek, without the API carrying the bytes, so that hosted serving is cheap and local serving is correct.

**Acceptance Criteria:**
- S3: `serve_attachment` checks read permission, then answers 302 to a presigned GET (`ANCESTRY_SIGNED_URL_SECONDS`, default 900), with the record's content type and an inline disposition with the filename.
- Local driver or `storage: git`: stream with ETag/304 and **Range → 206** (416 for an unsatisfiable range).
- Thumbnails and PDF page renders are derived blobs (`derived/<sha256>/<variant>`), rendered once and then served from the store and cache. `.ancestry-manager-state/thumbs/` is retired.
- Problem types `blob_unavailable`, `blob_missing` and `blob_integrity` (spec §5).
- A video seek test (Range) runs on both drivers.

### Story 26.6: Hash-bucket entity folders and path resolver (spec §6)
As the owner, I want entity folders split into 32 even buckets, so that the repo stays browsable and fast as it grows.

**Acceptance Criteria:**
- `entityFilePath` / `entityRelPath` / `bucketOf` / `listEntityFiles` are the only path logic (spec §6).
  - Every reader and writer uses them: `withTransaction`, `rebuildIndex`, staging, migrations, quality, export/import, and 26.8's `countAtRev`.
  - **The counting rule stays identical to `listEntityFiles`.**
- Reads find files in both layouts (flat and bucketed) until the reshard; writes are bucketed after it.
- `gitRevert` of a commit from before the reshard that touches flat entity paths is refused with a clear message. *(Built; `gitRevert` was removed in Story 35.11 as unused.)*
- The SPEC.md layout section is updated.
- No data moves in this story; the move is 26.7 stage C.

### Story 26.7: One-time migration and history rewrite (spec §8–9)
As the owner, I want the existing archive moved to the blob store and the new layout in verified stages, then its history rewritten without binaries, so that `.git` shrinks from about 2.9 GB to under 150 MB without losing anything.

**Acceptance Criteria:**
- `pnpm migrate:blobs A|B|C|D [--dry-run]` with the entry and exit checks of spec §8.
  - Each stage is its own commit or commits.
  - A fresh 26.8 export and rehearsal is required before B and D.
- A: every non-text binary in the store, its hash verified against the record (baseline: 2,443 of 2,443 match; about 1,975 distinct blobs).
- B: records v1 → v2; binaries `git rm`'d; index and audit clean.
- C: rename-only reshard; counts unchanged.
- D: decided proposals archived (needs 26.9).
- **One-week trial** on the new layout, then the history-rewrite runbook (spec §9):
  - filter-repo on a fresh mirror;
  - verification, with `.git` under 150 MB;
  - **a fresh GitHub repo**, with the old one archived;
  - switch-over, and re-clone of the owner's other copies;
  - rollback via the archived repo and the export.
- The runbook is written to `docs/operating/` and followed step by step, with a report in `implementation-artifacts/`.

### Story 26.8: Full export and import [v1.0] *(done 2026-12-23)*
`pnpm backup:export` / `pnpm backup:import`: a git bundle, blobs and a checksummed manifest; the restore is verified before use. Rehearsed on the real archive. Story file: `implementation-artifacts/26-8-full-export-and-import.md`.

### Story 26.9: Archive decided proposals (spec §7)
As the owner, I want `staging/` to hold only open proposals, so that it stays small, while the review history remains available.

**Acceptance Criteria:**
- The commit that records a decision (approve, reject or bulk) removes the staged file.
- The index keeps decided rows; a full rebuild recovers them from git history.
- **Test:** delete the index, rebuild, and get identical staged-writes rows (open and decided).
- Rebuild time on the real archive is measured. If it exceeds the PRD's index-rebuild budget, stop and take ADR-P2's fallback (per-batch archive files) to the owner.

### Story 26.10: Data-repo history rewrite (split from 26.7 T11, 2026-12-31)
Rewrite the data repo's history without the binaries into a new GitHub repo, following
`docs/operating/migration-26-7.md` (spec §9): a `--with-blobs` export first, `git filter-repo` on a fresh
mirror, `migrate:verify-rewrite` (all checks), then push to a new repo, and only then switch every clone:
the Mac checkout, the Unraid box's `/data`, and the remote for GitHub sync (32.8). The old repo stays
untouched as the fallback. Expected: `.git` about 2.8 GB → about 50 MB. A session with the owner at the keyboard.

## Epic 27: Identity & Access (v1.5 phase B; 27.6 and 27.8 in phase C)

A friends-and-family app: everyone with an account sees everything, and roles decide who can change what (owner, editor, viewer). AI agents act through personal tokens within their user's role. Anonymous share links are the one place living people are hidden, because links can be forwarded. Local mode (the default) stays exactly as it is: no login, no extra clicks. Contract: ADR-P4 in `architecture.md` and `docs/design/identity-access-spec.md` (§ numbers below). **Gate:** no story here starts before ADR-P4 is Accepted (Story 27.1). **Order:** 27.2 → 27.3 → 27.4 → 27.7; 27.5 and 27.6 together after remote access (Epic 30; SCP 2026-12-25); 27.8 optional, last. *Changed from the SCP by ADR-P4 (with the owner's correction of 2026-12-25):* viewers see everything, living people included; the living filter applies only to share links; visibility classes stay unenforced and there is no visibility migration; tokens can never manage users, tokens or share links. 27.5 moves to phase C with 27.6.

### Story 27.1: Identity and access ADR and spec
ADR-P4 in `architecture.md`; the implementation spec; this story breakdown; the identity items in the PRD (FR65, NFR16, FR71–FR74, NFR32, NFR33) and the UX spec. Story file: `implementation-artifacts/27-1-auth-adr.md`.

### Story 27.2: Users and login (spec §1, §2, §5, §9–§12)
As the owner, I want to turn on auth mode, create the first owner safely and let family and co-researchers log in, so that the app can be reached from the network without being open to everyone.

**Acceptance Criteria:**
- Mode rules exactly as spec §1. With auth off, no auth code runs on a request, and every existing test passes unchanged.
- `auth.db` as spec §2 (mode 0600, own connection, migrations). An index delete or rebuild and `backup:import` leave it untouched (test).
- First owner: one-time setup code printed at startup, `/api/auth/setup`, 503 `setup-required` elsewhere until done; `pnpm auth:add-user --role owner` for headless hosts.
- Login, logout, logout everywhere, password change, owner password reset (temporary password plus forced change), owner unlock: all as spec §5.
- argon2id parameters, password policy and common-password list as spec §5. Unknown usernames take the same time as known ones (test with a timing tolerance).
- Cookie attributes, lifetimes and renewal as spec §5. CSRF token plus Origin / `Sec-Fetch-Site` on cookie-authenticated non-GET requests (tests for missing, wrong and cross-origin).
- Throttling as spec §5 (5 per user per 15 min, then a lock; 20 per IP per 15 min → 429).
- The last active owner can't be disabled, demoted or deleted (409 `last-owner`).
- `trustProxy` only from `ANCESTRY_TRUST_PROXY`, never `true`.
- Audit events as spec §11. A test greps the logs and `audit_log` for the test's password, session id and CSRF token and finds none.
- New dependencies `@node-rs/argon2` and `@fastify/cookie`, pinned (D7).

### Story 27.3: Role enforcement (spec §3, §4, §6.6)
As the owner, I want every HTTP route and MCP tool checked against one permission table, so that no screen or tool can do more than the caller's role allows, today or after new features land.

**Acceptance Criteria:**
- `Principal` in core as spec §3; resolved once per request; `{ kind: 'local' }` with auth off.
- `HTTP_PERMISSIONS` and `MCP_PERMISSIONS` as spec §4, regenerated from the code. The server refuses to start with an unlisted route; an unlisted MCP tool is denied.
- **Completeness test:** the table's keys equal `app.printRoutes()` and `tools/list` (fails on any addition or removal).
- A matrix test runs one representative route per capability as each role and checks 200/401/403 against spec §4.
- Git author is the acting user (`display_name <commit_email>`); token writes add a `Via-Token` trailer; staged writes and decisions record `user` (spec §6.6). AI provenance fields are unchanged.
- Local mode: author, provenance and behaviour identical to today (regression test).

### Story 27.4: Per-user MCP and API tokens (spec §6)
As a user, I want my own revocable tokens with chosen scopes, so that my AI agents act as me, within my role, and I can cut one off without affecting anyone else.

**Acceptance Criteria:**
- Token format, storage, hint, expiry and the 20-per-user limit as spec §6.1–6.4. The plain token is shown once.
- Effective scopes = granted ∩ role cap, computed per request; demoting a user narrows their tokens immediately (test).
- Bearer works on `/mcp` and `/api/*` and skips CSRF. Tokens can never reach `users`, `self`, `shares`, `settings` or `maintenance`.
- 11.4 migration as spec §6.5: local mode unchanged; the Settings-screen token is imported as an owner token when auth is first turned on; `MCP_HTTP_TOKEN` with auth on refuses to start, with guidance.
- Revocation takes effect on the next request (test).

### Story 27.5: Living rule for share links (spec §7, §13) *(phase C, with 27.6)*
As the owner, I want living people hidden from anyone opening a share link, so that a forwarded link never exposes someone who is alive, while everyone with an account still sees everything.

**Acceptance Criteria:**
- The living rule exactly as spec §7.1 (D1 applied), with all 16 worked examples as unit tests.
- `people_living` column, written on upsert and rebuild, recomputed at startup and daily when the year changes (spec §7.2).
- `redactForShare()` in `core/src/access/share.ts` implements spec §7.4 and the placeholder shapes of §7.5. A hidden non-person entity answers 404, identical to a missing one.
- The share principal holds only `public` and `share_read`; every other route and MCP tool refuses it.
- **NFR32 harness as spec §13:** every `share_read` entry needs a recipe; no canary leaks through any share link; every other route and tool refuses a share token; the viewer control run sees every canary.
- Logged-in reads are unchanged (regression: a viewer sees living people in full).
- The quality screen lists "no birth year, no death fact" people (presumed living under D1) and "burial without death", with a bulk "mark deceased" (`living: false`) action that goes through staging.

### Story 27.6: Share links (spec §8) *(after remote access, Epic 30)*
As the owner, I want to send a relative a link to one person, a branch or a saved view, so that they can browse it without an account, and I can revoke it at any time.

**Acceptance Criteria:**
- Link format, storage, scope kinds, required expiry, rate limit, `noindex` and the no-referrer and no-store headers as spec §8.
- The scope is resolved per request; entities outside it answer 404.
- The share endpoints (spec §12) are the only routes a share principal can call; their output goes through `redactForShare()` (27.5).
- An expired or revoked link shows the plain "This link has expired" page (410 from the API).
- Share-link cases are part of the NFR32 harness.
- The share view passes a WCAG AA check (UX spec).

### Story 27.7: Auth and admin UI (spec §12; UX spec)
As the owner and as a user, I want login, setup, a user menu and screens for users, tokens and share links, so that I manage access without the command line.

**Acceptance Criteria:**
- Screens and routes: `/login`, `/setup`, `/settings/users`, `/settings/tokens`, `/shares`, with the components named in the UX spec (`<LoginForm>`, `<UserMenu>`, `<UsersTable>`, `<TokenManager>`, `<ShareLinkDialog>`).
- **Local mode shows none of it:** no user menu and no login (UX principle 5). A screenshot comparison of the main screens with auth off matches today's.
- `<LivingPlaceholder>` renders redacted people in the share view (tree, person page, relation lists).
- A 401 from any call shows the login screen and returns to the same page afterwards; 403 shows a plain "you don't have access" message.
- Keyboard and screen-reader pass on the new screens.

### Story 27.8 (optional): MCP OAuth 2.1 (ADR-P4 §13)
As a user of a remote MCP client, I want to sign in through the browser instead of pasting a token, so that connecting an agent is simpler and safer.

**Acceptance Criteria:**
- `/mcp` publishes protected resource metadata (RFC 9728) and accepts tokens issued by the app's own authorization endpoint (login plus consent, PKCE, resource indicator per RFC 8707).
- Issued tokens are rows in `tokens` with `source = 'oauth'`, the same scopes and role cap, and are revocable on the tokens screen.

## Epic 28: Self-hosted Docker Deployment — Unraid first (v1.5 phase C)

Run the app as one Docker container on the owner's Unraid server, on the home network, with the data repo on GitHub and binaries in R2. Nothing lives inside the container: settings and secrets, state, and the git checkout are three mounted volumes. A first-run wizard takes a fresh install to a working instance from the browser. The Unraid copy becomes the primary writer; the Mac uses it over the LAN, and local mode stays available offline. Contract: ADR-P5 (Story 28.1). Replaces SCP 2026-12-22 §4.4 (SCP 2026-12-25). Supersedes Story 11.3. **Order:** 28.1 → 28.2 → 28.3 → 28.4 → 28.5 → 28.6 → 28.7. Remote access and cloud hosting are Epic 30 (deferred).

### Story 28.1: Deployment ADR (ADR-P5) — Unraid, home network, three volumes
ADR-P5 in `architecture.md`: topology (one container, one port, LAN only, auth on); the three volumes and what lives in each; precedence (environment > `/config` file > defaults); server mode vs local mode; the writer rule (Unraid primary, fetch-before-push, stop on conflict); how the image is built (on Unraid from a git checkout; GHCR deferred); what Epic 30 adds later. Updates the deployment section and the Vercel lines of ADR-P4, and the PRD items in SCP 2026-12-25 §4.4. Story file: `implementation-artifacts/28-1-deployment-adr.md`.

### Story 28.2: Config and state outside the checkout
As the owner, I want settings and app state kept apart from the git checkout, so that a container can mount each one separately and the checkout holds only the archive.

**Acceptance Criteria:**
- `ANCESTRY_CONFIG_DIR` sets where `.ancestry-manager.toml` (and the other settings files) are read and written; default: today's start folder.
- `ANCESTRY_STATE_DIR` sets where `auth.db`, the index, `mcp-http.json`, `server.lock`, the blob cache and the outbox live; default: `<data repo>/.ancestry-manager-state` (today).
- With neither variable set, behaviour, paths and every existing test are unchanged (regression).
- A one-shot `pnpm state:move --to <dir>` moves an existing state folder safely. It refuses while the server runs (lock), copies, verifies and only then removes the old folder.
- Index rebuild, `backup:export`/`import` and blob GC honour the new location (tests).
- No secret is ever written to the data repo. A test checks the repo tree after setup.

### Story 28.3: API in server mode
As the owner, I want the server to behave well as a long-running container, so that it starts cleanly, reports its health, logs usefully and never loses a queued write on shutdown.

**Acceptance Criteria:**
- Every setting can come from environment variables; a startup summary logs where each setting came from (env, file, default) and never logs a secret value.
- JSON logs to stdout in server mode; the current pretty logs stay in local dev.
- `GET /api/health` (already public) gains `status: starting | setup-required | ready` and `server_mode`: 503 while starting, 200 in setup-required and ready; no data in the body (ADR-P5 decision 10: no separate `/healthz`).
- `ANCESTRY_SERVER_MODE=on` turns server mode on; it implies auth on and refuses an explicit `ANCESTRY_AUTH=off`.
- SIGTERM: the existing ordered shutdown stays the contract (stop new work, flush batch buffers, drain the write queue, close the index); server mode adds a final push bounded at 10 s (skipped when offline or in conflict). Tested with a queued write in flight.
- `ANCESTRY_TRUST_PROXY` unchanged (CIDR list, never `true`); documented for a reverse proxy later (Epic 30).
- With a network bind and no https: the existing warning stays; startup refuses a network bind with auth off (unchanged rule, regression test).

### Story 28.4: Production image and compose file (supersedes 11.3)
As the owner, I want a Docker image and compose file I can build and run on Unraid, so that the app runs without a Node setup and keeps nothing inside the container.

**Acceptance Criteria:**
- `docker/Dockerfile`: multi-stage; final stage Node 24 on Debian-slim (better-sqlite3 is native); includes git and openssh-client; no dev dependencies; non-root user, UID and GID configurable (default 99:100 for Unraid's `nobody:users`); `HEALTHCHECK` on `/healthz`.
- `docker/docker-compose.yml`: one service; volumes `/config`, `/state`, `/data` (plus an optional `/blobs` for the local blob driver); an `env_file` for secrets; `stop_grace_period: 60s`; `restart: unless-stopped`; port mapping from a variable.
- The image contains no config, no secrets and no data: `docker run --rm <image> find / -name '.ancestry-manager*'` finds nothing outside the mounts (test script).
- Recreating the container (down, then up) keeps users, sessions, settings and the index (test script).
- `docker compose up` on an already configured volume set reaches healthy within 60 s on the owner's archive (index rebuild included).
- Build instructions for building on Unraid from a git checkout of the app (D5).

### Story 28.5: Data repo in the container, with scheduled push
As the owner, I want the server to keep its checkout in sync with GitHub on its own, so that GitHub always has a recent copy and the Mac can follow it.

**Acceptance Criteria:**
- The deploy key lives in `/config` (mode 0600); git uses it through `GIT_SSH_COMMAND`, with `known_hosts` pinned for github.com.
- First start: clone into `/data` if it is empty; reuse an existing checkout if it is a valid data repo (same remote); refuse anything else with a clear message.
- Scheduled push in server mode (interval set in config; default 15 min; also 60 s after the last commit, debounced). Before each push: fetch; fast-forward if only GitHub moved; **a merge commit (never a rebase)** if both moved; on a conflict, abort the merge, stop pushing, keep committing locally, raise an owner banner and an audit event (ADR-P5 decision 7).
- Push status (last push, ahead/behind, last error) is visible to the owner only, in Settings → Server (`GET /api/server/sync`); never in the public health body.
- Local mode: push stays manual (FR56 unchanged); no scheduler runs.
- Tested against a temp bare repo for: empty start, reuse, conflict, and network down (retries with backoff).

### Story 28.6: First-run setup wizard
As the owner installing a new instance, I want the app to walk me through the basics in the browser, so that a fresh container becomes a working, configured app without editing files.

**Acceptance Criteria:**
- **Not-configured mode:** with no data repo configured, the server starts and serves only the setup screens and `/healthz` (503 `setup-required` elsewhere). Once setup finishes it switches to full mode in place, without a restart.
- Steps:
  1. setup code from the log (existing);
  2. owner account (existing);
  3. data repo: clone from GitHub (the app generates an ed25519 deploy key, shows the public key to paste into GitHub, then tests read and write access), use an existing checkout in `/data`, or start an empty repo;
  4. binaries: R2/S3 (endpoint, bucket, keys; tested by writing, reading and deleting a test object), a local folder, or none;
  5. basics: commit name and email, push interval (the time zone comes from the container's `TZ`);
  6. finish: clone and index build with visible progress, then the normal app.
- Secrets are written only to `/config` (mode 0600) and are never sent back to the browser; the page shows "set" with a Replace action.
- A field set by an environment variable shows as locked ("set by the environment") and can't be changed in the wizard.
- No step accepts a secret before the owner has signed in.
- After setup, steps 3–5 are available under Settings → Server (owner only) for rotating keys and changing the schedule.
- Keyboard and screen-reader pass; component tests for each step; an end-to-end test from an empty volume set to a working app (temp repo, MinIO or the local driver).

### Story 28.7: Running it on Unraid — install, backup, update, runbook
As the owner, I want a tested way to install, back up, update and roll back the app on Unraid, so that the server is dependable and I know what to do when something goes wrong.

**Acceptance Criteria:**
- `docs/operating/running-with-docker.md` and `docs/operating/unraid.md`: Compose Manager setup, appdata on the cache pool (not `/mnt/user`), user 99:100, ports, first-run wizard.
- The app warns at start if `/state` resolves to an Unraid `/mnt/user` path.
- Backup: `/config` and `/state` (`auth.db`) through the Appdata Backup plugin or a documented script; GitHub holds the data, R2 the binaries; restore tested from scratch.
- Update and rollback: rebuild with a git tag; images tagged by version; rollback = previous tag; index rebuilds on schema change.
- Switching the Mac to "use the server" (browser and MCP over HTTP with a personal token); taking a local-mode copy offline and back (pull first, push through the server).
- The 26.7 re-clone step for the Unraid copy.
- Acceptance run on the real Unraid box with the owner: install from scratch, the wizard, the first family viewer signed in on the LAN, a push to GitHub, a container recreate, a rollback. `perf:baseline` is run on the box (closes the deferred item from Epic 25). *(From 2026-12-28 the install uses Story 28.8's template and GHCR image instead of a compose build on the box.)*

### Story 28.8: Public repository, CI/CD image pipeline, Unraid template
*Added 2026-12-28 at the owner's request: updates on Unraid should come through its own Docker update button, not a manual pull and build. Brings forward the GHCR part of Epic 30 (and of 11.5).*

As the owner, I want every passing change published as an image that Unraid can update to with one click, so that running the server doesn't need manual builds.

**Acceptance Criteria:**
- The repository is public, with a history free of family data: the early `data/` folder, screenshots of the real tree, real names and record ids in fixtures and notes, personal emails (authors mapped to the GitHub noreply address). The cleaned history goes to a fresh repository; the old one is kept private as `ancestry-manager-archive`.
- GitHub Actions: tests (build, typecheck, lint, vitest) on every push and pull request; on `dev`/`main`, an amd64 image is built, smoke-tested with `docker/smoke.sh`, then pushed to `ghcr.io/joezilla/ancestry-manager` as `:dev` / `:latest` plus `:sha-<commit>` (and `:x.y.z` for `v*` tags), with build provenance.
- An Unraid Docker template (`docker/unraid/ancestry-manager.xml`) with the three paths, port, user 99:100, the 120 s stop timeout, and every optional setting as a blank advanced variable (blank = unset).
- One env file holds every setting for compose users (`docker/stack.env.example`).
- Docs: `ci-cd.md` (pipeline, tags, red builds); `unraid.md` (template install, update badge, `:dev` builds, rollback to a `sha-` tag); ADR-P5 and the deployment spec amended.
- Acceptance with the owner: install from the template, a merged change shows as *update ready* on Unraid and updates without data loss, a rollback to a `sha-` tag.

- **Epic 29: Git Snapshots, Branches & Merge** — see the full section below (ADR-P6, Story 29.1).
- **Epic 30: Remote access and cloud hosting** *(deferred; SCP 2026-12-25)* — reach the server from outside the home: remote access (Tailscale Serve, or a reverse proxy with TLS and `ANCESTRY_TRUST_PROXY`/`ANCESTRY_PUBLIC_ORIGIN`), optional cloud hosting (the 2026-12-22 Vercel/Hetzner/Fly/Railway comparison, with the 120 s rewrite limit and egress-IP findings of 2026-12-25), NFR31 monthly cost check, nightly export to a second provider. Share links (27.5, 27.6) and MCP OAuth (27.8) follow it. *(GHCR image builds moved to Story 28.8 on 2026-12-28.)*

## Epic 29: Git Snapshots, Branches & Merge (v1.5 phases C–D)

Snapshots of the research, branches that open beside main (for an agent's import, a hypothesis, a family member's workspace), a per-entity diff, and a merge into main that records each entity's decision and reasoning, reviewed in the same queue as proposals. Contract: ADR-P6 in `architecture.md` and `docs/design/git-refs-spec.md` (§ numbers below). **Gate:** no story here starts before ADR-P6 is Accepted (Story 29.1). **Order:** 29.1 → 29.4 → 29.3 → 29.2 → 29.5 → 29.6 → 29.7 → 29.10 → 29.8 → 29.9 (the branch model comes first, because snapshots and diffs read through it). *Changed from SCP 2026-12-22 by ADR-P6:* main stays the checkout and other branches open as worktrees; the 31.2 switcher is rebuilt on that model and works in server mode; staging stays main's inbox while a branch is reviewed as a whole; discarded and merged tips are tags; branches and snapshots are pushed; a merge is one single-parent commit on main. Overlaps Story 10.4 (merging two entities): both use §9.4's graph validation and the decision lines.

### Story 29.1: Git refs ADR and routing rule
ADR-P6, `docs/design/git-refs-spec.md`, this section, FR77–FR79 and NFR28's reading in the PRD, the UX and operating-doc notes. Owner decisions recorded in the ADR. Story file: `implementation-artifacts/29-1-git-refs-adr-and-routing-rule.md`.

### Story 29.4: Branch model — worktrees, branch context, the switcher rebuilt (spec §3, §5, §12)
As the owner, I want to open any branch beside main, so that people and agents can work on different branches at the same time, on the Mac and on the server.
- Core: `openBranchContext` (worktree under `stateDir/worktrees/<key>`, index seeded from main's and caught up), the pool (8 open, 30 min idle, LRU, never closes a dirty worktree, an open batch or a merge), lock per worktree root.
- Server: `resolveBranchContext` from `X-Rootline-Branch` / the MCP `branch` argument (default main); every route and tool uses the context; errors `branch_not_found`, `invalid_branch`, `branch_pool_full`, `read_only_ref`.
- Start-up: HEAD off main → main if clean, else refuse; `refs/discarded/*` → `refs/tags/discarded/*`.
- Live events carry `branch`; the web keys queries by branch; `branch` URL state through `useUrlState`, carried by internal links.
- The 31.2 switcher sets the viewed branch (no HEAD move), in server mode too within permissions; `switch` route removed; `reset` becomes `discard` (tag the tip, delete the branch). `running-natively.md` "Working on a branch" rewritten; `docs/ui/ui-rules.md` §1.6 (switcher "local mode only") updated.

### Story 29.3: Diff per entity (spec §8)
As a reviewer, I want to see what changed in each person, source or record between any two points, so that I can judge a branch or a snapshot field by field.
- Core `diffRefs` (summary from one `git diff --name-status`, pages parsed on demand; both layouts by id; arrays by id or as sets; body hunks; attachments by sha256; names).
- `GET /api/diff`, `diff_entity`; `get_branch_changes` summary and pages.
- Web `EntityDiff`, generalised from `ProposedDiff` and used by the staged-write detail too.

### Story 29.2: Snapshots (spec §7)
As the owner, I want to name the state of my research ("before the DNA results") and look at the tree as it was then, so that I can always see what I knew and when.
- `create_snapshot`, `list_snapshots` (annotated `snap/` tags with reasoning and provenance; never moved; deleted by the owner only, web only).
- Viewing a snapshot opens a read-only context; every write answers `read_only_ref`.
- Compare an entity with a snapshot (29.3). A snapshots list screen (mockup first).

### Story 29.5: AI works on a branch (spec §4, §6)
As an agent working with the owner, I want to do a bulk import on my own branch and ask for review when done, so that the owner reviews one coherent piece of work instead of hundreds of proposals.
- `open_branch` (agents only under `ai/<principal>/…`; the open commit with title and purpose), `request_branch_review`, `discard_branch`, `list_branches`.
- Writes on a branch apply at once with full provenance; staging stays on main; existing branch proposals stay decidable and block a merge until decided.
- `start_batch { branch }`; `processed_requests` gains `branch` (a reuse across branches is refused).
- MCP instructions: when to open a branch.
- *Built 2027-01-01 (review):* as-built notes in spec §4 "As built (29.5)". Batched writes on a branch commit per write (not on flush); review and discard routes take the name in the body; discard needs `write` on your own branch or `approve`; History shows title, purpose, whose branch, review request and waiting proposals.

### Story 29.6: Merge per entity with recorded reasoning (spec §9)
As the owner, I want to merge a branch into main entity by entity, with conflicts shown per field and my reasoning kept, so that nothing reaches main unreviewed and every decision stays in the history.
- Three-way field merge (base, main, branch); conflicts need a resolution; approve or reject per entity or all.
- Graph validation before the commit (ids exist, symmetric relations, at most two parents, no cycles, schema).
- One single-parent commit on main with `merged_from`, `merge_base`, `merge_decisions_json`, `decided_by`; the tip kept as `merged/…`; the branch deleted unless kept.
- Revert of the merge commit; "Undo this entity's merge"; `update_branch_from_main` (a two-parent commit on the branch only).
- *Built 2027-01-01 (review):* as-built notes in spec §9 "As built (29.6)". Routes take the name in the body (`POST /api/branches/merge|update|undo-merge`, `GET /api/branches/merges`); MCP `merge_branch`, `update_branch_from_main`, `undo_merge`, `list_merges` (71 tools); a dry run answers the plan and `tip` refuses a moved branch; translation files travel with their attachment; an all-rejected merge still commits its decisions; the web merges only branches without conflicts (per-field decisions come with 29.7) and lists merges on main's page with undo and revert.

### Story 29.7: One review surface (spec §11)
As a reviewer, I want branches waiting for review in the same queue as proposals, so that I review everything in one place with the same keys and reasoning dialog.
- Branch items after `request_branch_review`; summary by type; per-entity approve or reject with conflicts inline; approve-all with reasoning; j/k, a/r; agents may merge (`approve`).
- *Built 2027-01-01 (review):* as-built notes in spec §11 "As built (29.7)". A *Branches waiting for review* section on `/review-queue` and a review item at `/review-queue/branch?name=` (summary by type, records with their diff, `MergeConflictField` main / branch / edit for text, a/r with the queue's reasoning dialog, `Shift+A` approve all, the merge through `merge_branch` with `decisions`, `all`, `tip`, `main`); the bell counts waiting branches; `list_branches { review_requested }` for agents; History's merge dialog links conflicts to the queue.

### Story 29.10: Push branches and snapshots; GC keeps their blobs (spec §10)
As the owner, I want every branch and snapshot backed up to GitHub and their files kept in the blob store, so that losing a disk never loses an agent's work or a snapshot.
- `syncWithRemote` pushes non-main branches with a lease, the `snap/`, `discarded/` and `merged/` tags, and deletes remote branches deleted here; a non-main failure never blocks main; server scheduler unchanged otherwise.
- Blob GC keeps blobs referenced at the tip of any persistent ref.
- Backup guide corrected (refs in an export).
- *Built 2027-01-01 (review):* as-built notes in spec §10 "As built (29.10)". `core/src/git/sync-refs.ts` after main's successful sync; what this copy pushed is kept in `<state>/pushed-refs.json` (the lease and the only refs it ever forces or deletes); a branch it never pushed goes without force; a remote branch is deleted only when its tip is kept there by a pushed `discarded/`/`merged/` tag or main; snapshots fetched from the remote unless deleted here; tags never deleted remotely; `refs_failed` with its own back-off; blob GC reads every branch and kept tip plus open worktrees, and branches no longer block a delete.

### Story 29.8: Hypothesis trees (spec §11)
As a researcher, I want to try a hypothesis ("Johann's father is the Bremen Johann") on its own branch, compare a person side by side and then promote or abandon it with my reasoning, so that alternatives never pollute main.
- `hypo/` branches; side-by-side compare of a person (29.3); promote = merge, abandon = discard with reasoning in the tag.
- *Built 2027-01-01 (review):* as-built notes in spec §11 "As built (29.8)". People open `kind: hypo` (`hypo/<slug>`; `hypo/` names are for hypotheses; agents still open only `ai/`); History has a *Hypotheses* group (open and abandoned), *New hypothesis*, a hypothesis page with *Compare a person* (main beside the hypothesis), *Promote into main…* (the 29.6 merge, branch closed) and *Abandon hypothesis…* (discard with the reason; the tag also records title and kind); `GET /api/branches/discarded` lists discarded tips with their reasoning (HTTP only, `read`); the banner names a branch by title and offers *Compare with main* on every branch's record pages; 29.10 pushes and GC cover `hypo/` (tests).

### Story 29.9: Per-person workspaces (spec §11)
As the owner, I want a family member's edits to go to their own branch by default, so that I review their work before it reaches main.
- Per-user `default_branch` (off by default, owner-managed); `work/<user>/…` writable by that user and the owner only (`not_your_branch`); reviewed like any branch.
- *Built 2027-01-01 (review, unattended):* as-built notes in spec §11 "As built (29.9)". `users.default_branch` (auth.db migration 3; editors only; a *Workspace* switch on Users and activity, audited); the web opens `work/<username>/main` after sign-in (`POST /api/branches/workspace`) and views it by default (main is `?branch=main`); main is closed to a workspace user's direct changes (`403 workspace_only`: writes, approvals, to-dos, merges, undos; MCP writes on main still stage); `work/<user>/…` belongs to that user and the owner (`not_your_branch`), merged by the owner (never by its own user); `kind: work` for people in server mode; History has a *Workspaces* group; 71 MCP tools (instructions updated); 29.10 push and GC cover `work/` (tests).

## Epic 31: Collections & People on Documents (owner request 2026-12-29)

First use: about 430 family letters (1898–1982), each its own source with a PDF, the full German text (the attachment's transcription) and a letter date. Decisions (owner, 2026-12-29): a new `document_date` field on Source (not `date_published`); a Documents tab on the person page; collection titles unique among siblings (re-runs never duplicate). Visibility is stored, not enforced: new collections are private, no source's visibility changes.

### Story 31.1: Collections and person roles on sources
- **Collection** (`CL-`, `collections/`): title, description (body), `parent_id`, `sources[]` (a set). Membership lives only in the collection; a source is never changed by being added or removed.
- **Source:** optional `document_date` (DateValue) and `people[] {person_id, role}` with roles writer, recipient, mentioned (several per role; one person may hold several). Separate from evidence; no backlinks.
- **Index:** `collection_tree`, `collection_sources`, `source_people`, `source_dates` (sort key from `document_date`, else `date_published`); filled once on first start (index backed up first), and by every rebuild.
- **Screens:** Sources → Collections (nested tree; collection page with sources by document date, undated last; filters by person, role, year; include sub-collections; add/remove sources); source page "People and collections" panel (document date, people by role, collections); person page Documents tab (role filter).
- **MCP:** `list_collections`, `get_collection`, `get_source_people` (read); `create_collection`, `update_collection`, `update_collection_items`, `update_source_people` (write, staged, provenance, `_batch_id`); `update_source_metadata` gains `document_date`. Re-runs answer `unchanged`, `exists` or `already_proposed` instead of staging duplicates.

### Story 31.2: Working branch (owner request 2026-12-30)
Choose in Settings which branch of the data repo the app works on, so testing and experiments stay apart from the research on main. Decisions: discarding resets the branch to main (the branch stays; the old tip kept as `refs/discarded/<branch>/<time>`); branches stay local (pushing a branch is a later feature); no merge back (Epic 29). Local mode only (the Docker server stays on main). Switching refreshes the index for the files that differ and announces the change to open pages; refused with uncommitted changes or an open batch. A branch badge and banner show a non-main branch; `/api/health` and About report it. Blob clean-up deletes only on main. Local start catches the index up after a checkout by hand.

---

## Rootline 2.0

## Epic 32: UI consistency: navigation, deep links, IDs, phones (owner request 2026-12-30)

Rules: docs/ui/ui-rules.md. Proposal: sprint-change-proposal-2026-12-30.md. Mockups approved before 32.2–32.5.

### Story 32.1: UI rules and guard rails
ui-rules.md; BMAD persistent_facts overrides (ux-designer, create-story, dev-story, code-review)
plus a code-review checklist line; project-context.md UI section; CLAUDE.md link; ESLint rules
(EntityLink needs displayName; URL state only through useUrlState; no @mui/icons-material).
They start as warnings.

### Story 32.2: Shell and navigation
"Family research" becomes BranchSwitcher (local mode; hidden or read-only `main` in server mode);
BranchBadge removed. One menu per destination: avatar menu = account, data, app, dark mode,
About. Below md: menu drawer with sections, sub-nav and actions; search becomes an icon that
opens ⌘K. The header never overflows. Dead Share button removed. Places tab removed
until its overview page exists (D7); /places/:id detail pages stay.

### Story 32.3: Deep links and Back
ui/useUrlState (typed param, default, push|replace). Push when moving to a different thing
(tree focus, person tab, Quality view, collection); replace for refinements (filters as you
type, page fix-up, zoom). Documents-tab and to-do filters in the URL. Photo prev/next replaces.
Review dialogs keep the detail entry. Back tests for each case.

### Story 32.4: IDs behind a copy control, names first
Server: target_name on list/get_staged_write, a names map for IDs inside the payload,
POST /api/resolve_names (at most 200 IDs, read permission). Web: IdCopy (tag icon, tooltip, copies with
copyText); EntityLink shows a type label instead of a bare ID; useEntityNames batches lookups;
the ~34 components found by the audit fixed; plain labels for operation names.

### Story 32.5: Phones, page by page
Tree (side column becomes a bottom sheet; touch pan/zoom; quick view full width), review queue
(single pane below lg; bulk bar full width with safe area), person page (TabBarV2 sticky fix;
tabs scroll), source/artifact/place, list tables become row lists below sm, albums,
collections, photo viewer (100dvh), settings, inbox, search, Quality.

### Story 32.6: Phone checks, close-out, release 2.0.0
Playwright in packages/web/e2e against a scratch data repo (invented names) at 390/768/1280:
no sideways overflow, every menu destination reachable, Back cases. CI job. Lint warnings become
errors. web-design-guidelines audit. component-naming.md updated. Version 2.0.0,
CHANGELOG, merge, tag v2.0.0 after the owner has tested.

### Story 32.7: Storage maintenance, overview first (2.0.1)
Prototype approved 2026-12-30 (mockup canvas, page "Storage maintenance"). Attachments are named
by their file name in the index (one-time re-index of older indexes). The page leads with a status
card (all good, or how many files need attention), then one card per problem (file and records by
name; fixes: upload the file again, check the stored copy, open the record), then unused files, each
viewable and reattachable to a person, source or artifact before anything is deleted (only ticked
files are deleted; off main nothing can be), then files uploaded more than once. Unused files get
their last file name, last use and last record from the data repo's history. No "keep one" for
duplicates yet.

### Story 32.8: Sync with GitHub from the app (local mode)
Owner decision 2026-12-30: full sync (as the server does: fetch, fast-forward or merge commit,
push; never a rebase; a conflict is aborted, nothing lost), reusing core `syncWithRemote` under the
write lock with the index caught up. `GET /api/sync/status[?check=true]` and `POST /api/sync`
(capability settings; server mode hands both to the scheduler). Settings → GitHub sync panel; a
dot on the avatar and "Get latest from GitHub · N new" in its menu when GitHub is ahead (checked
every five minutes while the app is open). Storage maintenance: "sync before deleting" notice with
the button, and Delete stays off until this copy is level with GitHub.

### Story 32.9: Albums redesign: side panel, filter, phones (2.1.0)
From the mockup canvas (pages "Side panel" and "Phone"). `GET /api/photos/library` sends every photo
with year, people and place plus each album's photo ids, so the page filters and counts without a
request per filter. Hideable side panel (library, your albums, drill-in, drag to move); gallery of
three-photo covers; justified photo wall; filter (period, people, place, needs work) in the URL;
phones get the title sheet, chip strip and one floating add button. No sort (nothing to sort by yet).

### Story 32.10: Sources redesign: collections boxes, reader, phones (2.1.0)
From the mockup canvas (pages "Sources", "Phone" and the collections revision). The Sources tab opens
Collections; sub-menu Collections, Artifacts, All Sources. `GET /api/collections/library` sends every
collected source (date, people, scan, transcribed, excerpt) and each collection's own sources. Side
panel as in Albums; one bordered box per top-level collection with sub-collections as tiles (by start
year, range taken from the title; five and "Show N more" past six, three on phones); generated
descriptions with short names (`ui/short-name.ts`); a collection lists its sources (and those inside
it) by year; reader in place with Earlier / Later; filter (period, people, kind, files, needs work).
The old role filter and "include sub-collections" switch are gone (sub-collections always count).

### Story 32.11: Source page editing (gap found 2026-12-31)
Stories 3.3 and 3.4 built `SourceMetadataEditor`, `AttachmentEditor`, `RegionList`, `use-create-evidence`
and the `update_source_metadata` operation (4fba9f6), all tested, but the source page never renders
them: in the web app a source's title, author, repository, tags, surety and "retained without
transcription" can't be edited (only document date and people, in the People and collections panel),
and a drawn region can't get a transcription, claim or note. Put an edit control on the source page's
metadata card that opens the editor (inline on wide screens, full-screen on phones; direct writes), a
region list beside the scan whose rows open the attachment editor, and attachment-kind indicators on
the region overlays (Material Symbols, not emoji). Retire the "Retained" filter chip from 3.4 AC9 if
the All Sources filter covers it. Follows docs/ui/ui-rules.md.

## Epic 33: Otlet Claude plugin: MCP wiring and research skills (owner request 2026-12-31)

One install gives Claude a connection to the user's Otlet server and the know-how to research in it
correctly. That know-how is currently spread across the MCP server's instructions
(`packages/server/src/mcp-text-format.ts`), `docs/operating/mcp-over-http.md`, the Path B prompts and a
personal person-review skill. The plugin lives in this repo (`plugins/otlet/`, with a marketplace file at
`.claude-plugin/marketplace.json`) and is versioned with the app. It targets any Otlet user, through Claude
Code first and then Claude Desktop and claude.ai.

Decisions (owner, 2026-12-31): MCP over HTTP with a URL and bearer token the user supplies at install (the
token stored as sensitive). Writes stay staged, and the agent approves or rejects only when the user asks it to
in the session. A CI test keeps the skills in step with the server's tool list.

Cross-cutting ACs, every story:
- The root `README.md` section "Agentic research with Claude" stays current.
- No real family data in skills, examples or fixtures (invented names only), and no personal paths or ids.
- Skills treat the AI as a research peer (project-context). Each SKILL.md stays short, with details in
  `references/`.
- Every tool a skill names exists on the server (drift-guard test, 33.1).

### Story 33.0: Rename the app to Otlet: surface, repo and tools (before 33.1; owner 2026-12-31)
The product is called **Otlet** (owner, 2026-12-31; replaces the earlier plan to rename to Rootline, see
`research/reports/Product name options round 2.md`). Rename everything a user, operator or agent sees, before the
plugin (33) and the docs site (34) build the name into install commands and links:
- **App:** brand in the header, drawer, tree, About and upload dialog; browser tab title; logo wordmark; README, banner and screenshots.
- **Repo and image:** GitHub repo `ancestry-manager` to `otlet`. GitHub redirects git and web URLs; **GHCR does not**, so CI
  publishes `ghcr.io/joezilla/otlet` and the old image name for at least two releases. Unraid template becomes
  `docker/unraid/otlet.xml`; the old XML stays as a pointer.
- **Tools:** MCP server name and instructions, the client snippets in Settings, GEDCOM source name, export file names, CLI and log messages.
- **Design system and docs:** theme, shell and CSS alias names, `docs/operating/*`, `docs/ui/*`, CLAUDE.md, BMAD overrides.
Kept on purpose: `ANCESTRY_*` env vars, `.ancestry-manager-state/`, `.ancestry-manager.toml`, the backup format id, `amt_`
tokens and cookie, the `@ancestry-manager/*` package scope, the `https://ancestry-manager.dev/` schema and error ids, the
`-archive` repo, the data repos. Never create a new repo under the old name (that breaks the redirect).
Domain: getotlet.com (owner registers it at Namecheap; used by 34.1). Full inventory and tasks:
`implementation-artifacts/33-0-rename-to-otlet.md`.

### Story 33.1: Plugin skeleton, MCP wiring, core research skill
`plugins/otlet/.claude-plugin/plugin.json`, a root `.claude-plugin/marketplace.json`, and
`plugins/otlet/.mcp.json` for HTTP `${url}/mcp` with `Authorization: Bearer ${token}` from plugin user
config (check the userConfig syntax against the current Claude Code plugin docs). Skill
`otlet-research` covers the method: evidence vs conclusion, conservative surety, no silent
autocorrect, provenance, `_request_id` per logical write, batches, people approved before their
relations, the idempotent answers `unchanged`/`exists`/`already_proposed`, a to-do instead of a guess,
and approving only when asked. A drift-guard vitest pulls the tool names out of every skill and checks them
against the server's tool list (the one `server.integration.test.ts` pins), and runs in CI. The plugin
README covers install (`/plugin marketplace add joezilla/otlet`) and token setup (Settings → MCP over
HTTP). The **root README** gets a setup item, "Agentic research with Claude": turn on MCP and generate a
token, add the marketplace, install the plugin, enter the URL and token, try a first prompt ("what should
I fix first?"). It links to `docs/operating/claude-plugin.md`.

### Story 33.2: Records skills: documents, photos, collections
`document-to-evidence`: upload → attachment → transcription and translation on the attachment → source →
evidence → citation on the fact. `photos-and-collections`: photo backs (back_untranscribed, back_text,
people_add, events), albums, collections, document_date, and the writer/recipient/mentioned roles. Draws on the Path B
prompts and the server instructions.

### Story 33.3: Tree-health skills: person review, maintenance, branches and review
`person-review`, generalized from the owner's personal skill: no direct data-repo reads and no audit
script; it uses `get_tree_quality` (person_id), `get_entity` and `list_todos`, with the same audit codes and
core-record to-dos. `tree-maintenance` covers the quality worklist, duplicates and placeholders, delete
only with the user's OK, and the route to a clean tree. `branches-and-review` covers knowing the branch
(health), staged writes, batches and the review queue, approving or rejecting only on request, and keeping
experiments on a branch.

### Story 33.4: Claude Desktop and claude.ai packaging
A script under `scripts/` zips each skill for upload. A new doc, `docs/operating/claude-plugin.md`, covers
Claude Code install, the Claude Desktop config (local) and the claude.ai custom connector. The connector needs a
reachable HTTPS URL, so it depends on Epic 30 remote access or a tunnel the user runs; the doc says so. The
root README section gains the Desktop and claude.ai steps.

### Story 33.5: Wrap-up: every doc and getotlet.com say the same (owner request 2027-01-02)
As someone setting up Otlet with Claude, I want the repo docs, the README, the app's Settings and getotlet.com to
describe the plugin the same way, so that whichever I read first, the steps work.
- Repo: README setup section, `docs/operating/claude-plugin.md`, `mcp-over-http.md`, CHANGELOG, the plugin README,
  all matching what 33.1–33.4 shipped (Claude Code, Claude Desktop, claude.ai).
- App: the Settings MCP panel offers the plugin install lines next to the `claude mcp add` snippet (deferred from
  33.1).
- getotlet.com (repo `joezilla/getotlet.com`): the *Working with AI* pages (connect an agent, Claude plugin, what
  agents can do, review and approval) and the reference page of MCP tools and skills updated; the landing page
  mentions the plugin; deployed and checked live.
- CLAUDE.md: the plugin rules proposed in 33.1 applied, with the owner's OK.
- The owner's own `person-review` project skill retired in favour of the plugin's (after 33.3), with the owner's OK.

## Epic 34: Documentation website (planned 2026-12-31; 34.1–34.4 now, 34.5–34.6 after Epic 33)

A public docs site on its own domain (getotlet.com) is the main home for Otlet's documentation, for search,
credibility and a stable place for the app, the plugin (Epic 33) and agents to link to. The source is Markdown in
this repo, built as a static site and deployed by CI. The app doesn't hold a copy; it links into the site by
context. There are four entry points: **Use** (family historians), **Self-host** (operators), **AI & MCP**
(integrators) and **Contribute**.

Cross-cutting ACs, every story:
- No real family data anywhere. Screenshots and examples come only from the demo archive (34.2).
- Docs voice follows `docs/ui/voice-and-iconography.md`.
- From 34.1 on, every epic's stories add or update their docs pages (add this rule to `_bmad-output/project-context.md`).

### Story 34.1: Site skeleton and deploy
Astro Starlight (static, built-in search, good for SEO) in its own package. Information architecture with the
four sections, a landing page, a CI build on every PR and a deploy on release tags (GitHub Pages or Vercel),
the custom domain getotlet.com (owner, 2026-12-31; registered at Namecheap), sitemap, OpenGraph,
`llms.txt`, and the raw Markdown served so agents can read it. Move `docs/operating/*` and
`docs/how-it-works.md` in, leaving redirect stubs. Internal specs and ADRs stay out, or go under Contribute.

### Story 34.2: Demo archive
A public demo data repo (or a fixture folder in this repo) with invented families covering every record
type, photos and backs, collections, a branch and staged writes. A script seeds a local instance with it,
and Playwright captures docs screenshots from it at desktop and phone widths. It also serves the e2e tests and
a later hosted demo (Epic 30).

### Story 34.3: Generated reference
Scripts build the MCP tool pages from the operations registry (`packages/server/src/operations/`), the record-type
pages from `packages/schema/spec/json-schema` and `SPEC.md`, and the HTTP API reference from an OpenAPI
document (add `@fastify/swagger` and fill in the missing route schemas). CI fails when the generated pages are stale.

### Story 34.4: In-app help links
A map from route to docs URL, a "?" icon button in each page header (Material Symbols, `docs/ui/ui-rules.md`),
Help in the user menu, and a docs base URL that can be configured.

### Story 34.5: Write the guides (after Epic 33)
Use: first steps, people, sources and evidence, photos, collections, tree, review queue, branches and merge
(Epic 29). Self-host: Docker, Unraid, blob store/R2, backup and restore, auth and tokens, upgrades. AI &
MCP: the Claude plugin (Epic 33), tokens, the research method. Contribute: architecture, how changes are
made. Screenshots from 34.2 only.
Epic 29 must-cover list (owner, 2027-01-01): the kinds of branch and how they differ — plain branch,
AI branch (`ai/…`), hypothesis (`hypo/…`: promote vs merge, abandon with a required reason, the abandoned
page and why ruled-out lines stay visible, compare a person), workspace (`work/<user>/main`: owner-only
merge, main read-only for its user), snapshot (`snap/…`, read-only); Update from main (and how to settle
conflicts); merge per record and undo; the review queue for branches; what sync pushes to GitHub
(branches and tags, when, conflicts) and the sync schedule (server vs local mode); storage clean-up and
branches.

### Story 34.6: Launch
Domain live, README trimmed to a pitch plus links, repo homepage and topics on GitHub, sitemap submitted
to search consoles, CHANGELOG linked, announcement post.

## Epic 35: Harden and simplify (planned 2027-01-01, from the architecture review)

Source: `_bmad-output/implementation-artifacts/architecture-review-2027-01-01.md` (Winston, dev @ c9c3327).
The foundations stay; this epic closes the security and race findings, removes drift between copies of the
same rule, and pays down the complexity Epic 29 added. Each story cites the review's finding ids (I-n, C-n,
Top 10 #n); the review's evidence and file:line references are the starting point. Stories 35.1–35.7 are the
must set. No new features; behaviour changes only where a finding says the current behaviour is wrong.

### Story 35.1: Local-mode Host/Origin guard
One global check in local mode refuses requests whose Host or Origin is not the app's own (DNS rebinding,
cross-site multipart uploads), with tests for both attacks and for the normal browser and MCP clients.
(Top 10 #1, I-1)

### Story 35.2: Token direct-write policy
Owner decision (2027-01-01): no new setting. A token's existing `approve` capability is the switch: a token
with `write` + `approve` may write straight to main (`direct_execute`), as today; a token with `write` but no
`approve` has its direct writes staged for review, exactly like its MCP writes. One rule for HTTP and MCP.
Every token write is attributed to the token, never recorded as a person. The token screen says "Tokens that
can approve may also change main directly"; tokens affected by the change (write without approve) are marked
once in the tokens list. Document in ADR-P4, IA §6 and CLAUDE.md. (#2, I-2)

### Story 35.3: One branch-write policy
A single policy function (ai/ ownership by `opened_by_id`, workspace users, read-only refs) used by the HTTP
write wrapper, the direct routes and the MCP dispatcher; `mcpToolGate` deny-by-default. (#3, I-3, I-17, C-1)

### Story 35.4: Git ref and ledger races
Sync records the pushed sha, `update_branch_from_main` records its ledger row after the commit, discard blocks
writes before reading the tip; each with a regression test. (#4, I-4, I-5, I-6)

### Story 35.5: Artifact `AR-` prefix
New artifacts get `AR-` ids; a check finds and reports (or migrates) `A-` files created since 13.2. (#5, I-10)

### Story 35.6: Log and error redaction
No query strings in request logs, generic 500 bodies, a git error redactor, validated branch names in bodies.
(#6, I-7, I-16)

### Story 35.7: `update_staged_payload` through `withTransaction`
The staging file edit is committed like every other write, so main is never left dirty. (#7, I-8)

### Story 35.8: PDF text index rebuild
`attachment_text` is rebuilt and backfilled from attachments by the index rebuild. (I-9)

### Story 35.9: Web fixes on the Epic 29 screens
History cache drop after Update from main, review-queue shortcuts while a dialog is open, focus ring token,
`apiGetText` auth handling. (#8, I-19, I-20)

### Story 35.10: One direct-write path, dead code out
create-person and attach-portrait move onto `registerWriteRoute({ allowDirect })`; dead code in core, server and
web is deleted. (#10)

### Story 35.11: Core git utilities
One module for the git helpers repeated across `packages/core/src/git/`; `merge.ts` split; "Review 29.x" comment
archaeology removed repo-wide. (C-3, C-4)

### Story 35.12: MCP tool table
`mcp-tools/register.ts` becomes a tool table plus a shared problem mapper. (C-2)

### Story 35.13: Shared web building blocks
Shared reason/confirm/merge dialogs, `relativeTime`, panel toggle; cross-feature components move to `ui/`;
review-queue URL state through `useUrlState`. (C-5)

### Story 35.14: Smaller web bundle
Code-split routes, lazy PDF viewer, no source maps in the production image. (C-6)

### Story 35.15: Test reliability
`vi.waitFor` for the blob-maintenance flake and similar races, fake timers for debounces, unique e2e names per
retry, an isolated `serve.mjs` environment, a 360 px Playwright project, the unvisited routes, no fixed waits.
(#9, Tests 1 and 5)

### Story 35.16: Test speed and shape
Template-repo fixtures, plumbing commits, injectable bulk chunk size; a shared web render helper, typed fetch
handlers and a few client/server contract tests; tests for `upstream.ts`, `remote-tips.ts`, `gitEnv`.
(Tests 2–4)

### Story 35.17: Sync and index performance
`index-head` advances on the app's own commits; branch-list git calls are batched; the blob audit is bounded.
(I-13, I-14)

### Story 35.18: Documentation refresh
CLAUDE.md MCP staging wording, the branch-context "as built", architecture.md source tree + write pipeline +
ADR-P3, project-context stack and paths, spec path fixes, PLAN.md marked historical. (Architecture drift)

### Story 35.19: Dependency hygiene
Drop `fluent-ffmpeg`, glob/minimatch overrides, Dependabot (npm, Docker, Actions), SHA-pinned third-party actions,
optional base-image digest pin. (CVEs and dependencies)

### Story 35.20: Fixture surname (owner) — closed 2027-01-01
The fixture surname "Reppot" is an invented stand-in the owner approved for fixtures; not a real family name.
Nothing to change. (I-21)

## Epic 36: Branch change markers (planned 2027-01-01, owner request; build after Epic 35)

While you view a branch, a hypothesis or a workspace, every screen shows what that branch did: which records are
new, which it changed and which it deleted, in place and in one "Changed on this branch" view per library. One status
map per branch drives all of it. Source: Sally's proposal `_bmad-output/planning-artifacts/ux-branch-record-markers.md`
(recommendation, `ChangeMark`, per-surface table, words, data, branch kinds) with its "Owner decisions (2027-01-01)";
mockups: the "Branch change markers" canvas. Extends FR78 (work on a branch) and FR79 (review before merge): the
reviewer sees a branch's work where they are looking, not only in History.

**Dependencies:** Epic 29 built (branches, `diffBranch` / `diffDiscarded`, `GET /api/branches/changes`, CompareDialog,
BranchBanner, hypotheses, workspaces). **Build after Epic 35**, and reuse Story 35.13's shared web building blocks
where they apply (shared confirm dialog, side-panel toggle, cross-feature components moved to `ui/`, including the
Main / Branch compare dialog, and URL state only through `useUrlState`).

**Owner decisions (2027-01-01):** no markers on snapshots in v1; no chip on tree person cards, the tree shows
outlines only (dashed for new, solid accent for changed); a "Show branch markers" preference, on by default, that
hides chips, outlines and badges but keeps the banner count line and the Changed views; build after Epic 35.

Cross-cutting ACs, every story:
- `docs/ui/ui-rules.md`: works from 360 px; URL state only through `useUrlState` (push when moving to a different
  thing, replace for refinements), with Back cases tested; tokens and Material Symbols only; names first, IDs behind
  `IdCopy`. Lint clean.
- Sally's sizes stand: the chip is 20 px tall, fully rounded, 11 px / 600 text, a 14 px filled icon, 4 / 7 px padding;
  links and touch targets at least 40 px; the photo-wall badge keeps the existing 24 px `Badge`.
- Colour is never alone: icon shape (`add_circle`, `edit`, `remove_circle`) plus the word, or the word in
  `aria-label` and tooltip where space is short. Amber stays reserved for "off main".
- Words follow the branch kind: "on this branch" (`ai/…` and plain), "on this hypothesis" (`hypo/…`), "in your
  workspace" / "in this workspace" (`work/<user>/main`). "Moved" is never shown.
- On main and on a snapshot nothing changes and no status request is made.
- Playwright at 390, 768 and 1280 px on a scratch data repo with invented names and a branch holding each kind
  (new, changed, deleted): no sideways overflow, markers where the story says, Back cases.
- No real family data in fixtures, screenshots or logs.
- The docs site page on branches (Story 34.5) gains the markers, the Changed view and the preference once they ship.

### Story 36.1: Branch status map, banner count, `ChangeMark` and the preference

As the owner viewing a branch,
I want the banner to tell me how many records this branch added, changed and deleted, and a marker component and
preference the other screens can use,
So that I know at once what the branch did, and can turn the markers off when nearly everything is new.

**Before building:** Sally updates the "Branch change markers" mockups to the owner's decisions (no tree chips, the
outline treatment, the "Show branch markers" preference) and the owner approves them. This gates 36.1–36.3.

**Acceptance Criteria:**

**Given** a branch with added, modified, deleted and moved records
**When** the first page of `GET /api/branches/changes?name=` or MCP `get_branch_changes` is requested
**Then** `summary` gains `status: Record<id, 'added' | 'modified' | 'deleted'>`, built in core `diffCommits` from the
same raw entries as `counts` (so `diffBranch` and `diffDiscarded` both carry it), with `moved` entries left out
**And** `total`, `counts` and `ids` are unchanged, no route or tool is added (the 71-tool pin and
`local-mode-routes.txt` stay), and later pages (with `cursor`) still carry no summary
**And** core and route tests cover each kind, a moved-only file, a change to `updated` only (counted as modified),
a `types=` filter (the summary covers the filtered types only) and a `discarded/…` name over HTTP.

**Given** the page and tool take `name`, `types`, `cursor` and `limit`
**When** an optional `kinds` argument (`added`, `modified`, `deleted`, comma list) is given
**Then** the changes are filtered by kind like `types` (core `DiffRefsOptions.kinds`), a bad value is a 400 naming
the allowed values, and the MCP tool's description says so (for 36.3's deleted group).

**Given** the web is viewing a non-main branch, hypothesis or workspace
**When** any screen renders
**Then** `useBranchStatus()` fetches the first page once with `limit=1` and no filter, keyed by the viewed branch,
and passes the map down by context
**And** it refetches on the live `changed` event whose `branch` is the viewed branch (and after Update from main)
**And** on main or a snapshot it makes no request and the map is empty.

**Given** the status map
**When** the `BranchBanner` renders off main
**Then** it shows a second line "12 records changed here: **3 new**, **8 changed**, **1 deleted**." counted from the
map (moved left out), or "No records changed yet." when the map is empty
**And** each count is a text link at least 40 px tall to History's branch item filtered to that kind (History gains
`?kind=` through `useUrlState`: push from the banner, replace when changed on History itself)
**And** at 390 px the line wraps under the banner text without overflow, and Back from History returns to the page.

**Given** a record id and the map
**When** `ChangeMark` renders (in `ui/`, per Story 35.13)
**Then** it shows the kind's Material Symbol and word (New / Changed / Deleted) in the token pairs `--success-container`
/ `--accent`, `--info-container` / `--info`, `--error-container` / `--error` at Sally's sizes, passing 4.5:1 in light
and dark (unit test over the token values)
**And** an icon-only variant keeps `role="img"` with the full phrase for the branch kind ("New on this hypothesis")
as `aria-label` and tooltip
**And** it renders nothing for an id not in the map, on main, or while the preference is off.

**Given** the avatar menu
**When** the person opens it
**Then** a "Show branch markers" switch sits under Dark mode, **on by default**
**And** it is saved on the server, per person, so it follows them across devices (owner decision 2027-01-01): a new
`user_preferences` table in `auth.db` (additive migration, one row per user, a JSON object of known keys validated on
write), `GET /api/me/preferences` and `PATCH /api/me/preferences` (session and the person's own tokens; listed in
`permissions.ts` and `local-mode-routes.txt`; no MCP tool); in local mode (no users) the same routes keep one shared
record in the app's local state, so the switch behaves the same; not URL state
**And** Dark mode moves to the same store (`color_mode`), so both preferences follow the person; the browser's
`localStorage` value is kept only as a first-paint cache and is migrated to the server once on first load when the
server has no value yet
**And** the web reads preferences once after sign-in (a small store, refreshed on change) and saves with an optimistic
update that rolls back with a message on failure
**And** when it is off, chips, tree outlines and photo-wall badges are hidden everywhere, while the banner count line
and the "Changed on this branch" views stay
**And** the switch is reachable from the phone menu drawer at 390 px.

### Story 36.2: Markers in place

As the owner reviewing a branch,
I want new and changed records marked where I already look (the tree, lists, the photo wall, record pages and
search),
So that I can see the branch's work without opening History.

**Acceptance Criteria:**

**Given** the tree on a branch with the preference on
**When** a person card (`x4-card`) renders
**Then** there is **no chip on the card** (the `.x4-tag` corner tag stays for candidate and adoptive only)
**And** a new person gets a dashed outline and a changed person a solid accent outline, both token colours that meet
3:1 non-text contrast against the tree canvas in light and dark
**And** the card's `aria-label` ends ", new on this branch" / ", changed on this branch" (wording by branch kind) and
its tooltip says "New on this branch" / "Changed on this branch", so the signal is never line or colour alone
**And** the outlines fit the 184 px card at 390 px and don't shift the layout
**And** deleted people do not appear; the banner's deleted count and 36.3's Changed view reach them.

**Given** source rows (`SourceRow`), artifact rows and People list rows
**When** a row's record is in the map
**Then** the ChangeMark comes first in the right-hand status area, before `attach_file`
**And** below 600 px, where the status area is hidden, the chip starts the row's second line ("New · Dear Anna, the
ship…").

**Given** the photo wall (`PhotoWall`)
**When** a tile's photo is in the map
**Then** the ChangeMark joins the top-right badge row first, in the existing 24 px `Badge` look (`--surface` ground)
with the kind's ink, icon and word, and keeps its `aria-label` when icon-only.

**Given** a record page (person, source, photo, album) on a branch
**When** the record is in the map
**Then** a ChangeMark follows the title and `IdCopy` (wrapping under the title on phones)
**And** for *Changed*, the banner's *Compare with main* becomes its main action, "See what changed"
**And** for *New*, the page says "Only on this branch. It reaches main when the branch is merged."

**Given** search results (`SearchResultItem`, ⌘K)
**When** a result's record is in the map
**Then** the ChangeMark sits at the right of the result, icon-only below 600 px
**And** deleted records are not found (they are not in the branch index), as expected.

**Given** the preference is off, or the app is on main or a snapshot
**When** any of these surfaces render
**Then** none of the chips, outlines or badges appear, and no layout space is reserved for them.

**Given** the Playwright scratch repo with a branch holding a new, a changed and a deleted record of each library type
**When** the suite runs at 390, 768 and 1280 px
**Then** each surface shows its marker, the tree shows both outlines and no chip, nothing overflows sideways, and
turning the preference off hides them all.

### Story 36.3: "Changed on this branch" views and deleted records

As the owner reviewing a branch,
I want one view per library that lists only what the branch touched, deleted records included, and a page for a
record the branch deleted,
So that a branch with hundreds of changes stays reviewable and nothing it removed is invisible.

**Acceptance Criteria:**

**Given** Sources or Albums off main
**When** the Library column renders
**Then** a "Changed on this branch" row (`difference` tile, count "12 records", words by branch kind: "Changed on this
hypothesis", "Changed in your workspace") sits under *Needs a date*, and is absent on main and snapshots
**And** selecting it opens the year list or wall limited to the branch's records, as URL state through `useUrlState`
like the other library jobs (push), with Back returning to the previous view
**And** it shows regardless of the "Show branch markers" preference
**And** an empty view says "This branch hasn't changed any sources." / "…any photos."

**Given** the Changed view
**When** the branch deleted records of that library
**Then** they are listed last under "Deleted on this branch" in `--fg-3`, as rows (or wall tiles at 45 % opacity) with
the Deleted chip, named from `GET /api/branches/changes?kinds=deleted&types=<library types>&limit=200`
**And** more than 200 shows "Showing 200 of 340 · see all in History"
**And** a click opens the Main / Branch compare dialog (the shared one from 35.13).

**Given** album and collection rows off main with the preference on
**When** the branch added records to them
**Then** their count line adds "· 2 new".

**Given** the URL of a record the status map marks `deleted`
**When** it is opened on the branch
**Then** instead of "not found" the page says "<Name> was deleted on this branch." (invented example: "Anna Keller was
deleted on this branch."), the name from `GET /api/diff?id=&from=<from_sha>&to=<branch>` where `from_sha` is the merge
base from the changes response, with *Compare with main* and *Open it on main* (push, `?branch=` dropped), as a
full-width stack at 390 px
**And** a record missing on the branch but **not** in the map (main added it after the branch left; `from=main`
alone would also answer `deleted`) says "Added on main after this branch started." with *Open it on main*
**And** a truly unknown id still shows "not found".

**Given** a branch that deleted a source, a photo and a person
**When** the owner starts from any library or from the tree
**Then** each deleted record is reachable in two taps (library: Changed view, then the row; tree: the banner's
"deleted" link, then the row), tested in Playwright at 390, 768 and 1280 px with the Back cases.

**Given** an abandoned hypothesis's page in History
**When** its changed list renders
**Then** it uses the same status (`discarded/…` over HTTP) and chips, and no markers appear elsewhere for it.

## Epic 37: Big imports stay fast (planned 2027-01-02, owner request; build after Story 33.0)

A bulk photo import over MCP (about 330 `upload_attachment` calls in 10 minutes, `:dev` image on the Unraid box,
R2 blob store) slowed `upload_attachment` from about 100 ms to 4.5 s on average (19.7 s worst) and one R2 put timed
out; web thumbnails averaged 1.8 s (worst 20 s) meanwhile. CPU and memory were idle: the home uplink to R2 was the
bottleneck, and every upload waited for its own R2 put inside the request (`CachedBlobStore.put` awaits the upload
from the outbox copy), while thumbnails of new photos waited for R2 round trips (`getDerived` / `putDerived`).

**Owner-approved direction (2027-01-02):** an upload is stored locally (outbox, verified and fsynced) and answered at
once; the existing outbox drainer sends it to the remote store in the background with bounded concurrency;
thumbnails and serving read the local copy while it is pending. Nothing may be lost.

**Why a new epic:** Epic 25 (performance under MCP load) was closed by the owner on 2026-12-23, and Epic 26 (blob
storage) is complete except the data-repo history rewrite (26.10); this is follow-up work on the 26.3 outbox that
deserves its own small scope and room for follow-ups found on the box.

**Dependencies:** Story 33.0 (rename to Otlet) lands first: package names are `@otlet/*`, the state folder is
`.otlet-state/`, and any new setting uses an `OTLET_*` name.

Cross-cutting ACs, every story:
- Nothing queued is ever deleted before the remote store has it; GC never deletes a pending or referenced blob
  (`blobGcGate`, upload ledger and outbox references, all branches).
- Local-driver mode (no R2) behaves as today.
- No real family data in fixtures, logs or test names; invented names only.

### Story 37.1: Uploads answer from the local outbox; the remote store fills in the background

As the owner running a big import with an AI peer,
I want `upload_attachment` to answer as soon as the file is safely on this machine, and browsing to keep using the
local copy while it is sent to R2 in the background,
So that imports and the web app stay fast on a slow uplink, with nothing lost.

**Acceptance Criteria (summary; full list in the story file):**
- With a remote test double whose puts stall, `upload_attachment` (HTTP and MCP) p95 stays under 300 ms over 50
  uploads, and no upload request waits on the remote store.
- The drainer sends at most `OTLET_BLOB_UPLOAD_CONCURRENCY` (default 2) blobs at once, oldest first, with
  per-blob retry and backoff; a single timeout does not stall the whole queue for minutes.
- Thumbnails and file serving of a pending blob make no remote call.
- Restart mid-backlog resumes every pending upload; sha256 is checked on queue, on send and on promote.
- GC, the upload ledger and `blobGcGate` guarantees hold; `backup:export --with-blobs` includes pending blobs.
- `/api/health`, `/api/blob_queue`, the header chip and Settings / Storage show the backlog, in-flight and stuck
  uploads; disk full answers a clear 507; permanently failing uploads are surfaced, never dropped.
- Local-driver mode is unchanged.

Story file: `_bmad-output/implementation-artifacts/37-1-uploads-answer-from-local-outbox.md`.

## Epic 38: Otlet Companion for Mac (DRAFT, brainstormed 2027-01-02 with the owner; not ready for dev)

A small Mac menu-bar app that gets photos into Otlet without prompting an agent for every file, then hands the new
batch to Claude for the metadata work. It works **alongside Lightroom**: Lightroom stays where photos are imported,
culled, starred and edited; Otlet receives the keepers.

**Why (owner, 2027-01-02):** the last photo upload went through Claude. The metadata help was the best part; the
slowness and having to prompt it for every step were the worst. The owner also wants to use Otlet for today's family
photos (the children), not only for ancestry, and uses the Lightroom Mac and iOS apps daily.

**Owner decisions (2027-01-02):**
- **Export folder, not a Lightroom plugin or API** (option 3 of three discussed): the owner saves a Lightroom export
  preset that writes to an inbox folder, e.g. `~/Pictures/Otlet Inbox/<album name>/`. Works with any tool (Photos,
  a scanner, a relative's USB stick), not only Lightroom.
- **The companion imports; Claude describes.** The app does the mechanical part fast (new files only, upload, what
  the file already knows) and then offers to pass the batch to Claude (Epic 33 plugin) for people, events and captions.
- **Stars**: a photo can carry a 1–5 rating (from the file's XMP rating, editable in Otlet) to pick out the best.
- **Servers**: the Unraid box on the local network now; a public Otlet server later. Token sign-in, HTTPS when remote.
- **Lightroom-style SD-card/USB import** (grid, culling, stars in the companion itself) is a later story, not v1.

**Open questions (to settle before stories are created):**
1. **Scale** (Winston): a family photo library adds thousands of photos a year; every photo is a Markdown record in
   git. Check git, the index, sync and the web app at 10k / 50k photos, and decide whether photos need a lighter
   record shape. Gate for the epic.
2. **Which photos go in**: everything, or only picks (e.g. 4★ and up, or an export)? Drives the scale answer.
3. **Formats**: HEIC and Live Photos, video, camera RAW? (The server already probes audio/video with ffprobe.)
4. **Re-edits**: a re-exported photo has a new sha256. Keep a stable origin id (Lightroom's photo id from XMP, or
   file name + capture time) so a re-edit becomes a new version of the same photo, not a duplicate?
5. **App technology**: native Swift/SwiftUI (menu bar, folder watching, notifications, keychain) is the natural fit;
   it would be the first non-TypeScript package. Decide where it lives (this repo under `apps/mac`, or its own repo)
   and how it is signed and distributed (unsigned for personal use first).
6. **Who else uploads**: only the owner in v1; relatives through accounts/workspaces later?

**Dependencies:** Epic 33 (Claude plugin) for the hand-off; Story 37.1 (uploads answer from the local outbox), so big
batches stay fast.

Cross-cutting ACs, every story:
- Nothing is uploaded twice: files are recognised by sha256, and the server is asked which ones it already has.
- Nothing is lost: an upload interrupted by sleep, network loss or quitting resumes; the inbox file is only marked
  done (moved to `Imported/` or left with a marker, to decide) after the server confirms the photo record.
- The token lives in the macOS keychain, never in a file.
- No real family data in fixtures, logs, screenshots or test names; invented names only.

### Story 38.1 (draft): Scale check for a family photo library
As the owner, I want to know Otlet stays fast with tens of thousands of photos, so that I can use it for today's
family photos too. Winston measures git, the index, sync, the album and photo-wall screens and backups with generated
photo records (10k, 50k), and proposes changes (record shape, pagination, index) or limits. Outcome: go / go with
changes / no-go for the epic.

### Story 38.2 (draft): Server support for the companion
As the companion app, I want to ask the server which files it already has and to create photos with what the file
knows, so that uploads are fast and never duplicated.
- A batch "which of these sha256 do you have?" call (HTTP, token with write), answering known/unknown per hash.
- Photo schema: optional `rating` (integer 1–5, no `default`), and an optional origin id for re-edits (open question 4).
- Creating a photo fills date (EXIF capture time), place (GPS, matched or suggested, never a silent new place),
  camera, and caption/keywords from XMP as suggestions; the album comes from the inbox sub-folder name.
- Ratings show and can be edited in the web app (photo wall filter "★★★★ and up").

### Story 38.3 (draft): Mac menu-bar app: watch the inbox, upload what is new
As the owner, I want photos I export from Lightroom into the inbox folder to appear in the right Otlet album on
their own, so that I never upload by hand or prompt an agent per file.
- Menu-bar app; first run asks for the server address and a token (keychain), and the inbox folder.
- Watches the inbox; each sub-folder is an album (created if missing, after a confirmation the first time).
- Fingerprints new files, asks the server which are new, uploads only those, with progress, pause and resume.
- Notification when a batch is done: "48 photos added to Summer 2027".
- Works offline: queues until the server is reachable.

### Story 38.4 (draft): Hand the batch to Claude
As the owner, I want to pass a finished batch to Claude with one click, so that it suggests people, events and
captions without me writing the prompt.
- The notification and the app offer "Ask Claude to describe these"; it opens Claude with a prepared prompt naming
  the album and the new photo ids.
- An Otlet plugin skill (Epic 33) "describe new photos": reads each photo, uses the file's date and place, proposes
  people (existing people first), events and a caption, as staged writes in one batch; approves nothing unless asked.

### Story 38.5 (later): Import from SD cards and USB sticks
A Lightroom-style import window in the companion: detects a card or stick, shows only what Otlet doesn't have, grid
with stars and reject, album picker, front/back pairing for scans, then the same upload and hand-off as 38.3/38.4.

## Epic 39: Otlet in Unraid's app store (planned 2027-01-02, owner request; after 3.0.0 and Epic 33)

List Otlet in Unraid **Community Applications (CA)** so it installs from the Apps tab. CA reads template XML from a
public, active GitHub repository submitted at https://ca.unraid.net/submit (sign-in with the owner's Unraid account);
moderators review it, and approved templates appear within a couple of hours. References:
https://ca.unraid.net/submit/help/repository-xml and https://ca.unraid.net/submit/help/xml-field-reference.

**Order (owner, 2027-01-02):** after the 3.0.0 release (template, icon and image links point at `main` and
`:latest`, which must be Otlet first) and after the Claude plugin (Epic 33) is done and published, so the listing
and its forum thread can point at both.

**Owner actions (need the owner's accounts):** post the forum support thread, sign in to ca.unraid.net and submit,
answer moderator requests.

### Story 39.1: Template ready for Community Applications
As a person browsing Unraid's Apps tab, I want a clean Otlet template, so that installing it just works.
- One Otlet template only: CA scans every XML in the repo, so retire `docker/unraid/ancestry-manager.xml` (or keep
  store templates in a separate repo such as `joezilla/unraid-templates`; decide in the story).
- Template fields checked against the CA field reference: `Support` = the forum thread, `Project` = getotlet.com,
  `Icon` = the PNG on `main`, `Category`, `Overview` (plain, short), `TemplateURL`, `Requires` if any, no secrets or
  personal defaults; variables `OTLET_*` with blank values as optional overrides.
- Passes the CA validator and scanner at /submit/new; the Unraid install guide on getotlet.com says "install from
  Apps" first, the manual template second.

### Story 39.2: Forum thread and submission
As the owner, I want the support thread text and a submission checklist, so that I can publish the listing in one
sitting.
- Draft of the "[Support] Otlet" forum post: what it is, links (getotlet.com, repo, changelog), first-run notes,
  backups, where to report problems.
- Submission checklist; after approval, the README and docs site mention the Apps tab, and the listing is tested
  with a fresh install from the Apps tab on the owner's box.
