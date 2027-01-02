---
stepsCompleted: ['step-01-document-discovery', 'step-02-prd-analysis', 'step-03-epic-coverage-validation', 'step-04-ux-alignment', 'step-05-epic-quality-review', 'step-06-final-assessment']
status: complete
completedAt: '2026-05-12'
verdict: 'READY TO IMPLEMENT'
project_name: 'ancestry-manager'
user_name: 'Mreppot'
date: '2026-05-12'
workflowType: 'implementation-readiness'
inputDocuments:
  - _bmad-output/planning-artifacts/prd.md
  - _bmad-output/planning-artifacts/architecture.md
  - _bmad-output/planning-artifacts/epics.md
  - _bmad-output/planning-artifacts/ux-design-specification.md
  - _bmad-output/planning-artifacts/product-brief-ancestry_manager.md
  - _bmad-output/planning-artifacts/product-brief-ancestry_manager-distillate.md
  - _bmad-output/project-context.md
priorReport: _bmad-output/planning-artifacts/implementation-readiness-report-2026-05-10.md
---

# Implementation Readiness Assessment Report

**Date:** 2026-05-12
**Project:** ancestry-manager

## Document Inventory

### Required Documents

| Type | Format | File | Size | Modified |
|---|---|---|---|---|
| PRD | whole | `prd.md` | 81 KB | 2026-05-11 |
| Architecture | whole | `architecture.md` | 99 KB | 2026-05-11 |
| Epics & Stories | whole | `epics.md` | 81 KB | 2026-05-11 |
| UX Design | whole | `ux-design-specification.md` | 90 KB | 2026-05-12 (just authored) |

### Supporting Documents

| Type | File | Notes |
|---|---|---|
| Product Brief | `product-brief-ancestry_manager.md` | Full brief, source of vision/principles |
| Product Brief Distillate | `product-brief-ancestry_manager-distillate.md` | Token-efficient detail pack |
| Project Context | `project-context.md` | AI-agent rules digest (auto-loaded as persistent fact) |

### Duplicates

None. Every required document exists as a single whole-document file; no sharded folders are present. No conflict resolution required.

### Missing Documents

None. All four required document types (PRD, Architecture, Epics, UX) are present.

### Prior Readiness Report

`implementation-readiness-report-2026-05-10.md` exists from 2026-05-10 — generated *before* the UX design specification was authored. This new report supersedes it for the post-UX state of planning.

---

## PRD Analysis

The PRD is well-structured: 70 numbered Functional Requirements across 8 capability areas, 29 numbered Non-Functional Requirements across 4 areas, plus a coherent map of phased scope (v0.1 / v0.5 / v1.0) and detailed user journeys for two MVP personas (Mark, AI peer) and one post-MVP persona sketch (family member).

### Functional Requirements (70 total)

**Canonical Storage & Identity (FR1–FR7, 7 FRs):**
FR1 plain-text markdown · FR2 stable opaque IDs · FR3 IDs survive renames/merges · FR4 git commits per change · FR5 derived index rebuildable · FR6 rebuild on demand · FR7 schema spec ships before UI.

**Evidence & Provenance Model (FR8–FR14, 7 FRs):**
FR8 three-layer record · FR9 surety levels · FR10 conflict preservation · FR11 statement-level provenance · FR12 multi-statement-with-rank · FR13 reasoning notes · FR14 smart default (Conclusion with Source).

**Sources & Artifacts (FR15–FR24, 10 FRs):**
FR15 Source first-class · FR16 photo attachment · FR17 region annotation · FR18 tag-only Source valid · FR19 Artifact first-class with accession ID · FR20 custody chain · FR21 acquisition records · FR22 Places with temporal validity · FR23 date precision + ranges · FR24 disambiguation pages.

**Capture & Ingest (FR25–FR32, 8 FRs):**
FR25 universal inbox drag-drop · FR26 EXIF capture · FR27 bulk tagging · FR28 email + iOS Shortcut capture · FR29 Ancestry GEDCOM import · FR30 structured fidelity report · FR31 Ancestry record IDs preserved · FR32 GEDCOM 7 export.

**Search & Discovery (FR33–FR38, 6 FRs):**
FR33 full-text search · FR34 Smart Groups · FR35 cross-cutting Categories · FR36 backlinks · FR37 tag-match backlinks · FR38 embedded queries.

**MCP / AI-Peer Integration (FR39–FR53, 15 FRs):**
FR39 co-resident MCP server · FR40 read/query/search tools · FR41 create + link tools · FR42 update tools (staged) · FR43 AI provenance required · FR44 conservative surety + no AI-promotion · FR45 review queue surface · FR46 approve/edit/reject · FR47 reasoning notes on decisions · FR48 batched writes · FR49 queue filters · FR50 bulk operations + spot-check · FR51 chunked logical-op commits · FR52 auto-refresh on stage · FR53 idempotency on retry.

**Audit, Backup & Durability (FR54–FR63, 10 FRs):**
FR54 git audit trail · FR55 git revert · FR56 push to private remote · FR57 encrypted backup · FR58 restore + verify · FR59 audit-protected merges · FR60 no silent autocorrect · FR61 public OSS repo · FR62 license selected · FR63 data repo separate.

**Web App Surface & System Behavior (FR64–FR70, 7 FRs):**
FR64 React+MUI SPA · FR65 localhost-only · FR66 fully offline · FR67 light dashboard · FR68 visibility classifications in data model · FR69 no premium gating on integrity · FR70 no AI hint stream.

### Non-Functional Requirements (29 total)

**Performance (NFR1–NFR7, 7 NFRs):** Cold start ≤5s · person page ≤200ms p95 · FTS ≤500ms · Smart Group eval ≤1s · GEDCOM import ≤5min · MCP query ≤500ms · review queue first 500 ≤2s.

**Reliability & Long-term Durability (NFR8–NFR15, 8 NFRs):** Text-editor-readable · public schema spec sufficient for re-implementation · restorable from fresh git clone · atomic git commits · backup restore-tested · IDs unique forever · best-effort uptime · fully offline.

**Security & Privacy (NFR16–NFR22, 7 NFRs):** localhost-only · AES-256-GCM + Argon2id KDF · TLS on outbound · zero telemetry · separate private data repo · data sovereignty · visibility classifications in data model.

**Integration & Interchange (NFR23–NFR29, 7 NFRs):** MCP spec pinning · machine-readable tool defs · no Anthropic-specific assumptions · GEDCOM 5.5.1 import + fidelity report · GEDCOM 7 export conformance · standard git only · widely-adopted formats only.

### Additional Requirements (from architecture + project-context.md)

- **v0.1 two-path acceptance gate** — Path A (GEDCOM round-trip) + Path B (AI-peer extraction proof) both required before any v0.5 work.
- **Schema spec ships before any UI code** (NFR9, FR7) — first implementation deliverable.
- **MCP write-quality production-grade by v0.5** (pulled forward from v1.0 per Journey 1D).
- **Six MVP design principles** — no hint farming, data freedom from day 1, records always offline-accessible, audit-trail-protected merges, no silent autocorrect, no premium gating on integrity.
- **Branded TypeScript ID types** mandatory (PersonId, SourceId, ArtifactId, PlaceId, EventId, RequestId).
- **snake_case at every data boundary** (YAML frontmatter, JSON API, MCP tool args).
- **Atomic commits at logical-operation boundary** with `request_id`, `batch_id`, `provenance`, `reasoning` in commit message.
- **Standard git only** — no LFS, no submodules.
- **Docker deployment as v1.0 secondary mode** (FR65, NFR16 compatible via localhost bind).

### PRD Completeness Assessment

The PRD is **complete and implementation-ready**. Capability areas are exhaustive, NFRs are quantified with measurable targets, journeys cover both happy paths and edge cases (Journey 1C v0.1 acceptance, Journey 1D scaled migration), innovation bets carry fallbacks (Innovation & Novel Patterns > Risk Mitigation), and explicit out-of-MVP scope is enumerated. Open architectural decisions present in the PRD (derived index choice, image-strategy A/B/C/A', license MIT vs Apache 2.0) have all been resolved in `architecture.md`. No ambiguity that would block story execution.

---

## Epic Coverage Validation

### Epic Inventory

| Epic | Phase | Stories | Title |
|---|---|---|---|
| 1 | v0.1 | 1.1–1.10 (10) | Foundation, Schema & Two-Path Acceptance Gate |
| 2 | v0.5 | 2.1–2.7 (7) | Web App Shell, Person Browsing & Evidence Model UI |
| 3 | v0.5 | 3.1–3.4 (4) | Sources First-Class — Region Annotation & Manual Transcription |
| **3.5** | **v0.5** | **3.5.1–3.5.7 (7)** | **UI Conformance to Rootline Design System & UX Spec (retrofit; added 2026-05-12)** |
| 4 | v0.5 | 4.1–4.3 (3) | Artifacts First-Class — Custody Chains & Acquisition Records |
| 5 | v0.5 | 5.1–5.3 (3) | Places, Dates & Disambiguation |
| 6 | v0.5 | 6.1–6.4 (4) | Universal Inbox & Capture-Without-Classification |
| 7 | v0.5 | 7.1–7.7 (7) | AI-Peer Production MCP & Bulk Review Queue |
| 8 | v1.0 | 8.1–8.5 (5) | Search, Smart Groups & Backlinks |
| 9 | v1.0 | 9.1–9.3 (3) | Dashboard & Mobile Capture |
| 10 | v1.0 | 10.1–10.4 (4) | Backup, Restore & Audit Discipline |
| 11 | v1.0 | 11.1–11.5 (5) | Open-Source Release & Docker Deployment |

**Total: 12 epics, 62 stories** (was 11 epics / 55 stories pre-2026-05-12 — Epic 3.5 was inserted after the UX spec was authored to retrofit the shipped Epic 1–3 UI to Rootline + UX-spec conformance).

### Coverage Matrix (FR → Epic.Story)

The epics document already provides an authoritative FR-coverage map; I cross-checked every FR against the corresponding stories.

#### Canonical Storage & Identity

| FR | Epic.Story | Status |
|---|---|---|
| FR1 plain-text markdown | 1.3 (canonical-store) | ✅ |
| FR2 stable opaque IDs | 1.3 (ids/, ULID) | ✅ |
| FR3 IDs survive renames/merges | 1.3 + 10.4 (merge) | ✅ |
| FR4 git commits per change | 1.3, 1.6 (withTransaction) | ✅ |
| FR5 derived index rebuildable | 1.5 | ✅ |
| FR6 rebuild on demand | 1.5 (rebuild.ts) | ✅ |
| FR7 schema spec before UI | 1.1 (first story) | ✅ |

#### Evidence & Provenance Model

| FR | Epic.Story | Status |
|---|---|---|
| FR8 three-layer record | 1.1 (schema) + 2.5 (UI) | ✅ |
| FR9 surety levels | 1.1 + 2.4 (SuretyBadge) + 2.5 | ✅ |
| FR10 conflict preservation | 1.1 + 2.6 (ConflictPair) | ✅ |
| FR11 statement-level provenance | 1.1 + 2.5 | ✅ |
| FR12 multi-statement-with-rank | 1.1 + 2.6 | ✅ |
| FR13 reasoning notes | 2.6 + UX §10.2 (ReasoningNote editor) | ✅ |
| FR14 smart default (Conclusion+Source) | 1.3 (write paths) | ✅ |

#### Sources & Artifacts

| FR | Epic.Story | Status |
|---|---|---|
| FR15 Source first-class | 3.1 | ✅ |
| FR16 photo attachment | 3.1 | ✅ |
| FR17 region annotation | 3.2 (Annotorious) | ✅ |
| FR18 tag-only Source valid | 3.4 | ✅ |
| FR19 Artifact first-class | 4.1 | ✅ |
| FR20 custody chain | 4.2 | ✅ |
| FR21 acquisition records | 4.3 | ✅ |
| FR22 Places + temporal validity | 5.1 | ✅ |
| FR23 date precision/ranges | 5.2 (DateInput) | ✅ |
| FR24 disambiguation pages | 5.3 | ✅ |

#### Capture & Ingest

| FR | Epic.Story | Status |
|---|---|---|
| FR25 universal inbox drag-drop | 6.1 | ✅ |
| FR26 EXIF capture | 6.2 | ✅ |
| FR27 bulk tagging | 6.3 | ✅ |
| FR28 email + iOS Shortcut | 9.2 + 9.3 | ✅ |
| FR29 Ancestry GEDCOM import | 1.7 (parser) + UX §9.3/§10 ImportWizard | ✅ |
| FR30 fidelity report | 1.7 + UX FidelityReportView | ✅ |
| FR31 Ancestry record IDs preserved | 1.7 | ✅ |
| FR32 GEDCOM 7 export | 7.7 | ✅ |

#### Search & Discovery

| FR | Epic.Story | Status |
|---|---|---|
| FR33 full-text search | 8.1 (FTS5) | ✅ |
| FR34 Smart Groups | 8.2 | ✅ |
| FR35 cross-cutting Categories | 8.3 | ✅ |
| FR36 backlinks | 8.4 | ✅ |
| FR37 tag-match backlinks | 6.4 + 8.4 (full corpus) | ✅ |
| FR38 embedded queries | 8.5 | ✅ |

#### MCP / AI-Peer Integration

| FR | Epic.Story | Status |
|---|---|---|
| FR39 co-resident MCP server | 1.9 + 11.4 (HTTP transport) | ✅ |
| FR40 read/query/search tools | 1.9 | ✅ |
| FR41 create + link tools | 1.9 | ✅ |
| FR42 update tools (staged) | 1.9 + 1.8 (staging) | ✅ |
| FR43 AI provenance required | 1.9 (fail closed) | ✅ |
| FR44 conservative surety + no AI-promotion | 1.9 | ✅ |
| FR45 review queue surface | 7.3 | ✅ |
| FR46 approve/edit/reject | 7.4 | ✅ |
| FR47 reasoning notes on decisions | 7.4 | ✅ |
| FR48 batched writes | 7.1 | ✅ |
| FR49 queue filters | 7.3 | ✅ |
| FR50 bulk operations + spot-check | 7.5 | ✅ |
| FR51 chunked logical-op commits | 7.2 | ✅ |
| FR52 auto-refresh on stage | 7.6 (SSE) | ✅ |
| FR53 idempotency on retry | 1.6 + 7.2 | ✅ |

#### Audit, Backup & Durability

| FR | Epic.Story | Status |
|---|---|---|
| FR54 git audit trail | 1.6 (commit message format) | ✅ |
| FR55 git revert | 1.3 (gitRevert) + 10.4 (merge revert) | ✅ *(2027-01-01: `gitRevert` removed in 35.11 as unused; FR55 now rests on standard git and `undo_merge`; a revert by hand (`git revert` in the data repo) has none of these checks: stop the server first (the index catches up from `index-head` at the next start) and don't revert a commit from before the reshard)* |
| FR56 push to private remote | 10.1 | ✅ |
| FR57 encrypted backup | 10.2 | ✅ *(2027-01-01: covered by a story, not built yet: backup bundles are unencrypted until Epic 10)* |
| FR58 restore + verify | 10.3 | ✅ |
| FR59 audit-protected merges | 10.4 | ✅ |
| FR60 no silent autocorrect | 1.6 + 2.6 (staged on conflict edit) | ✅ |
| FR61 public OSS repo | 1.2 + 11.1 | ✅ |
| FR62 license selected | 11.1 (ADR) | ✅ |
| FR63 data repo separate | 1.3 + project-context.md | ✅ |

#### Web App Surface & System Behavior

| FR | Epic.Story | Status |
|---|---|---|
| FR64 React+MUI SPA | 2.1 + UX §5 design system bridge | ✅ |
| FR65 localhost-only | 1.9 (bind 127.0.0.1) | ✅ |
| FR66 fully offline | cross-cutting | ✅ |
| FR67 light dashboard | 2.7 (minimal) + 9.1 (full) | ✅ |
| FR68 visibility in data model | 1.1 (schema) | ✅ |
| FR69 no premium gating | 11.1 (README + license posture) | ✅ |
| FR70 no AI hint stream | 6.4 + UX §4.3 anti-pattern + §11.5 Review Queue empty state | ✅ |

### NFR Coverage Matrix

| NFR | Validated by | Status |
|---|---|---|
| NFR1 cold start ≤5s | 2.1 + 1.5 (index rebuild target) | ✅ |
| NFR2 person page ≤200ms p95 | 2.3 + 8.4 backlinks perf | ✅ |
| NFR3 FTS ≤500ms | 8.1 | ✅ |
| NFR4 Smart Group ≤1s | 8.2 | ✅ |
| NFR5 GEDCOM ≤5min | 1.7 | ✅ |
| NFR6 MCP query ≤500ms | 1.9 (shared data path) | ✅ |
| NFR7 queue first 500 ≤2s | 7.3 | ✅ |
| NFR8 text-editor readable | structural (FR1) | ✅ |
| NFR9 schema spec sufficient | 1.1 | ✅ |
| NFR10 restorable from git clone | structural | ✅ |
| NFR11 atomic git commits | 1.6 (withTransaction) | ✅ |
| NFR12 backup restore-tested | 10.3 (test report committed) | ✅ |
| NFR13 IDs unique forever | 1.3 (ULID) | ✅ |
| NFR14 best-effort uptime / crash recovery | 1.6 (rollback) | ✅ |
| NFR15 fully offline | cross-cutting | ✅ |
| NFR16 localhost-only | 1.9 + 11.3 (Docker 127.0.0.1 bind) | ✅ |
| NFR17 AES-256-GCM + Argon2id | 10.2 | ✅ |
| NFR18 TLS outbound | 10.1 | ✅ |
| NFR19 no telemetry | structural (project-context.md rule) | ✅ |
| NFR20 separate private data repo | 1.3 + 11.1 docs | ✅ |
| NFR21 data sovereignty | structural | ✅ |
| NFR22 visibility classifications | 1.1 (schema) | ✅ |
| NFR23 MCP spec pinning | 1.9 (@modelcontextprotocol/sdk@^1.29.0) | ✅ |
| NFR24 machine-readable tool defs | 11.2 | ✅ |
| NFR25 no Anthropic-specific assumptions | 1.9 (MCP-spec-conforming clients) | ✅ |
| NFR26 GEDCOM 5.5.1 + fidelity | 1.7 | ✅ |
| NFR27 GEDCOM 7 export | 7.7 | ✅ |
| NFR28 standard git only | 1.3 + project-context.md | ✅ |
| NFR29 widely-adopted formats | structural | ✅ |

### Coverage Statistics

| Metric | Count | % |
|---|---|---|
| FRs covered | 70 / 70 | 100 % |
| NFRs covered | 29 / 29 | 100 % |
| Stories total | 62 (was 55; +7 in Epic 3.5 retrofit) | — |
| Stories shipped to date | 19 (Epics 1, 2 + Stories 3.1, 3.2) | 31 % |
| Epics v0.1 | 1 (Foundation) | — |
| Epics v0.5 | 7 (Web shell, Sources, **UI conformance retrofit**, Artifacts, Places/Dates, Inbox, MCP+Queue) | — |
| Epics v1.0 | 4 (Search/Smart Groups, Dashboard/Mobile, Backup, OSS+Docker) | — |

### Missing Requirements

**None at the FR or NFR level.** The PRD's FR coverage map is authoritative; every FR resolves to at least one epic+story, and most resolve to one schema-level home + one UI-level home (e.g., FR8 three-layer evidence has both schema work in 1.1 and UI work in 2.5).

### Coverage observations worth flagging (not gaps — clarifications)

1. **FR4 + NFR11 (atomic commits)** — wholly enforced by `core/withTransaction()` (Story 1.6). The `epics.md` "Cross-Cutting AI-Agent Rules" + `project-context.md` rule #1 ("single-write-path discipline") *additionally* prohibit any code path that bypasses this. This is a discipline rule that requires *human attention during code review*, not story-level coverage. Recommended: when story 1.6 ships, also publish a `docs/contributing/single-write-path.md` snippet.
2. **FR70 (no hint stream)** — has no explicit *story* mapped to it; it is enforced as a design-principle rule across Epic 6 (Inbox UX), the UX spec (§4.3 anti-patterns, §11.5 Review Queue empty state), and the architecture's review-queue design. This is correct — it is a *negative* requirement (don't do X), not a buildable capability. Recommended: cross-reference FR70 in the AC of Story 6.4 ("AI suggestions never appear in this surface as interruption" is already there — good).
3. **FR67 (light dashboard)** — split between Story 2.7 (v0.5 minimal: recent edits panel only) and Story 9.1 (v1.0 full dashboard). This is deliberate phasing, well-mapped. The v0.5 minimal dashboard does not include the inbox-triage-queue count surface mentioned in the PRD — Story 9.1 adds it. Recommended: confirm that the v0.5 minimal dashboard surface is *intentionally* incomplete (it is — per PRD's phased delivery).

### PRD-Architecture Decision Resolution Trace

The PRD listed several open architectural decisions. All are resolved in `architecture.md`:

| Open decision | Resolution |
|---|---|
| Derived index choice | SQLite + FTS5 via `better-sqlite3@^11.x` |
| Ancestry-hosted image strategy (A/B/C) | (B) hybrid link + (A') selective-local-pull MCP tool |
| MCP tool surface design | Listed by phase: v0.1 minimum + v0.5 scaled (`start_batch`, `update_entity`, etc.) |
| Schema spec format | JSON Schema 2020-12 + narrative `SPEC.md` |
| License | Deferred to Story 11.1 ADR (acceptable — public commit at v1.0) |
| Stable ID strategy | Type-prefixed ULID (`P-<ULID>`, `S-<ULID>`, ...) |
| Build tooling | Vite for SPA, `tsc` for other packages |
| Where staged AI writes live | Hybrid: `staging/<batch-id>/<request-id>.md` files (git-tracked) + SQLite `staged_writes` table |

No carried-forward open decisions threaten implementation readiness.

---

## UX Alignment Assessment

### UX Document Status

**Present.** `ux-design-specification.md` is complete (14 sections, 1,288 lines, status: complete). It is the just-authored companion to PRD + Architecture + Epics and was written by reading all four in full.

### UX ↔ PRD Alignment

| PRD requirement class | UX coverage | Status |
|---|---|---|
| FR8–14 three-layer evidence + surety + conflicts + reasoning | UX §6.4 novel patterns, §10.2 `<EvidenceCard>`, `<ConflictPair>`, `<SuretyBadge>`, §11.3 form patterns | ✅ |
| FR15–24 Sources / Artifacts / Places / Dates / Disambiguation | UX §9 journeys, §10.2 `<SourceImageViewer>`, `<CustodyChainTimeline>`, `<PlaceNameHistory>`, `<DateInput>`, `<DisambiguationList>` | ✅ |
| FR25–28 capture / Inbox / EXIF / bulk tagging / mobile capture | UX §9.2 Journey 1B, §10.2 `<InboxDropZone>`, `<InboxGrid>`, `<BulkTagDialog>`, §11.5 empty states | ✅ |
| FR29–32 GEDCOM import + fidelity + export | UX §9.3 Journey 1C, §10.2 `<ImportWizard>`, `<FidelityReportView>` | ✅ |
| FR33–38 search + Smart Groups + Categories + backlinks + embeds | UX §10.2 `<CommandPalette>`, `<GlobalSearchBar>`, `<SmartGroupSidebarItem>`, `<SmartGroupResultsView>`, `<EmbeddedQuery>`, `<BacklinksPanel>` (tag-match-aware) | ✅ |
| FR39–53 MCP + Review Queue (the *defining surface*) | UX §6.1 defining experience, §9.1/§9.4/§9.5 journeys 1A/1D/2, §10.2 full Review Queue suite | ✅ |
| FR54–63 audit / backup / merges / OSS / license | UX §10.2 `<BackupStatusPanel>`, `<RestoreFromBackupDialog>`, `<MergeEntitiesDialog>`, `<LastPushBadge>` | ✅ |
| FR64–70 SPA / localhost / offline / dashboard / visibility-in-model / no-hint-stream | UX §5 design system + MUI bridge, §8 IA + routing, §11.5 empty states, §4.3 anti-patterns | ✅ |
| Six MVP design principles | UX §3.1 emotional goals + §4.3 anti-patterns explicitly enumerate each | ✅ |
| Magic moment (Ancestry centralized + AI-peer queryable) | UX §1.1 vision + §6.1 defining experience explicitly named | ✅ |
| AI-as-peer positioning | UX §3.5 emotional principles, §6.4 novel patterns, §10.2 `<ProvenanceBadge>` always-on | ✅ |

**No PRD requirement that needs a UI surface is unaddressed in the UX spec.**

### UX ↔ Architecture Alignment

| Architecture mandate | UX honoring | Status |
|---|---|---|
| React 19 + MUI v9 + Vite + React Router v7 | UX §5 explicit `rootlineTheme` bridge; §8 routing per Story 2.1 | ✅ |
| TanStack Query for server state, Zustand for client state | UX §10.3 + §12.5: "TanStack Query backed", "no global mega-store, one Zustand store per cross-cutting concern" | ✅ |
| React Hook Form + Zod (derived from JSON Schema) | UX §11.3 explicitly | ✅ |
| Annotorious for region annotation | UX §10.2 `<SourceImageViewer>` wraps `@annotorious/react@^3.x` | ✅ |
| Material Symbols Rounded via CDN | UX §5.3 + §12.5 explicitly | ✅ |
| Problem Details (RFC 9457) for errors | UX §10.2 `<ProblemDetailsDisplay>` + §11.2 feedback patterns | ✅ |
| Skeleton during initial load, never blank pages | UX §7.4 + §11.6 explicitly | ✅ |
| `request_id` on every mutation | UX §10.2 client wrapping (Story 2.2 alignment) | ✅ |
| Optimistic updates only for surety + approve/reject | UX §11.7 "Use optimistic updates only for surety changes and approve/reject decisions" | ✅ |
| Semantic HTML + keyboard navigability + focus rings (a11y not precluded) | UX §12.3 hard rules + §12.4 testing | ✅ |
| Single-page client-side rendering | UX §8.4 implementation approach | ✅ |
| Two MCP transports (stdio + Streamable HTTP) | UX §10.2 implicit — the Review Queue is transport-agnostic; no UI implication | ✅ |

**No architecture decision is contradicted by the UX spec.**

### UX-introduced design decisions (newly proposed, not yet ratified)

The UX spec introduces a small number of design decisions that are *new* (not present in PRD or architecture) and should be flagged for confirmation during implementation:

1. **`/tree`, `/import`, `/import/reports/:date`, `/backup`, `/disambiguation/:slug` routes** — added to the Story 2.1 minimum route set. Sensible additions; recommend folding into Story 2.1 AC during sprint planning.
2. **Command palette via `cmd-k`** — not in PRD or architecture; a UX-spec convenience. Suggested as part of Epic 8 (search). Low risk.
3. **Hybrid IA (dashboard home + featured tree route)** — UX §8 explicit choice over canvas-first vs workshop-only.
4. **Keyboard shortcuts in Inbox + Review Queue** (`j`/`k`/`a`/`r`/`space`) — productivity-grade; not strictly required by PRD but consistent with accessibility-not-precluded + Linear-grade keyboard inspiration.
5. **Right drawer for tree-canvas person peek** — adopted from Rootline UI Kit; the canonical view remains the route-based detail page.
6. **`<CommandPalette>`, `<TreeSnippet>`, `<LastPushBadge>`, `<BackupStatusPanel>`** — net-new components the UX spec proposes. Mapped to existing Epics 8, 9, 10.

These are all non-breaking and additive. None require PRD or architecture changes. Recommend treating them as "UX-spec amendments that ride into the matching epic's story-1 AC during the sprint."

### Alignment Issues

**None of consequence.** The UX spec was authored *after* PRD and architecture were complete, with both fully loaded; no contradictions surfaced.

### Warnings

- **`<CommandPalette>` library not yet chosen** (UX §13 open question #2/#3). Decide during Epic 8 implementation.
- **`<ProposedDiff>` library not yet chosen** (UX §13 open question #3). Decide during Epic 7.
- **Markdown editor library not yet chosen** (UX §13 open question #2). Decide during Epic 2.
- **Tree-canvas scaling at 5,000 entities** is a known risk (UX §13 open question #1); UX spec already names list-fallback as the descope path.

None of these are blockers for current-phase work (Epic 1 has no UI; Epic 2 work can begin with these open questions still being decided in their first story).

---

## Epic Quality Review

### Epic Structure Validation

#### A. User Value Focus

Every epic has a clear user-value statement and a measurable end-state. Spot check:

| Epic | User-value statement | Verdict |
|---|---|---|
| 1 | "Validated foundation: schema published, GEDCOM round-trip works, AI-peer extraction proof clears — decide to proceed to v0.5 with confidence" | ✅ Concrete |
| 2 | "Open the web app, browse imported people, view facts as Source → Evidence → Conclusion with surety + provenance + conflict preservation" | ✅ Concrete |
| 6 | "Drop a folder of files into a universal inbox, receive Source stubs with auto-generated IDs, bulk-tag, find them later via tag-match backlinks" | ✅ Concrete (Journey 1B) |
| 7 | "MCP write-quality production grade; review queue with bulk operations triages 700 writes in 90 min (Journey 1D)" | ✅ Concrete |
| 10 | "Push to GitHub backup; AES-256-GCM encrypted snapshots; restore-tested; audit-protected merges" | ✅ Concrete (NFR12 driven) |

No epic is a tech-debt or pure-refactor epic. All deliver user-visible value. ✅

#### B. Epic Independence

Epic dependencies are linear and explicit:

```
Epic 1 (v0.1 foundation)
   └→ Epic 2 (web shell, evidence display) ← blocks 3-7
        ├→ Epic 3 (Sources)
        ├→ Epic 4 (Artifacts) — depends on Epic 5 DateInput
        ├→ Epic 5 (Places, Dates, Disambiguation)
        ├→ Epic 6 (Inbox) — depends on Epic 3 (Source) + Epic 5 (DateInput)
        └→ Epic 7 (Review Queue, MCP prod) — depends on Epic 1 (MCP min) + Epic 2 (entity UI)
   └→ Epic 8 (Search, Smart Groups, Backlinks) ← v1.0
   └→ Epic 9 (Dashboard, mobile capture) ← v1.0
   └→ Epic 10 (Backup, restore, merge) ← v1.0
   └→ Epic 11 (OSS release + Docker) ← v1.0 closeout
```

Each epic has a usable end-state. Epic 2 is the "I can read my archive" milestone; Epic 7 is the magic-moment-completing milestone (Journey 1A + 1D); Epic 10 closes NFR12; Epic 11 finalizes OSS deliverables.

**Hidden dependencies surfaced:**
- **Story 4.2 (Artifact custody chain) depends on Story 5.2 (DateInput).** Epics 4 and 5 are both v0.5; ordering during sprint planning must respect this. Already noted via cross-reference in Epic 4 Story 4.2 AC ("using the date primitive from Epic 5").
- **Story 6.1 (Inbox) creates Sources** — depends on Story 3.1 (Source detail page exists to navigate to) for the round-trip to feel complete. Soft dependency: Inbox can ship before Source detail is fully done if Source detail is at least viewable.
- **Story 7.5 (bulk review UX) depends on Story 7.4 (single-item approve)** — internal to Epic 7. ✅ Sequenced correctly.

### Story Quality Assessment

#### A. Story Sizing

Spot-checked for INVEST. All 55 stories follow the format: "As X, I want Y, so that Z" + "Acceptance Criteria: Given / When / Then". Sizing varies:

- **Small (≤ 1 weekend at 8–12 hrs/week):** 1.1, 1.2, 2.1, 2.2, 2.4, 2.7, 5.3, 6.2, 6.3, 7.1, 8.3, 9.2, 9.3, 10.1, 11.1
- **Medium (1–2 weekends):** 1.3, 1.4, 1.5, 1.6, 1.8, 1.9, 2.3, 2.5, 2.6, 3.1, 3.3, 3.4, 4.1, 4.2, 4.3, 5.1, 5.2, 6.1, 6.4, 7.3, 7.4, 7.6, 7.7, 8.1, 8.2, 8.4, 8.5, 9.1, 10.2, 10.3, 10.4, 11.2, 11.3, 11.4, 11.5
- **Large (≥ 3 weekends):** 1.7 (custom GEDCOM parser + emitter + fidelity report — bounded by spec but large), 1.10 (Path A + Path B execution — by design a manual gate), 3.2 (Annotorious integration, complete with keyboard a11y), 7.2 (chunked commits + idempotency hardening), 7.5 (bulk UX with confirmation discipline)

The "Large" stories are appropriate — they correspond to architectural inflection points where decomposition into smaller stories would harm coherence. Story 1.7 in particular is one cohesive feature (parser + emitter + fidelity report co-evolve). ✅

#### B. Acceptance Criteria Review

Spot-check on three critical stories:

**Story 1.1 (Schema spec — first deliverable):** 5 Given/When/Then criteria covering `SPEC.md`, JSON Schemas per entity type, JSON Schema 2020-12 conformance, TypeScript types generated, package linkability. ✅ Testable.

**Story 1.10 (v0.1 two-path acceptance gate):** 6 Given/When/Then criteria covering Path A execution + fidelity report, ≤ 30% loss threshold for rescoping, Path B execution + staging + approval + commit, formal acceptance documentation in `docs/operating/`. ✅ Testable, with explicit rescope criterion.

**Story 7.5 (bulk accept/reject/spot-check):** 5 Given/When/Then criteria covering chunked commits, shared reasoning notes on bulk reject, 90-sec target for 500 items, spot-check sampling of 30 items, *optimistic UI is OFF for bulk*. ✅ Testable, internally consistent.

Issues found:
- **Story 6.2 (EXIF capture):** AC says "EXIF parsing uses a maintained library (decision deferred to implementation)" — *library choice is a story-level decision*. This is acceptable in a solo-dev cadence but flagged in this report (see UX §13 + Recommendation R3 below).
- **Story 9.2 (email-to-inbox):** AC says "the server polls (or receives webhook from) the email provider" — *transport mechanism is not pinned*. Polling and webhook have different failure characteristics. Recommended: resolve during Story 9.2 spike, document in an ADR.

### Dependency Analysis

#### A. Within-Epic Dependencies

- **Epic 1:** 1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 → 1.7 → 1.8 → 1.9 → 1.10. Strictly linear, correctly ordered.
- **Epic 2:** 2.1 → 2.2 → 2.3 + 2.4 (parallelizable) → 2.5 → 2.6 → 2.7. Correct.
- **Epic 7:** 7.1 + 7.2 (parallelizable foundation) → 7.3 → 7.4 → 7.5 → 7.6 → 7.7 (export — independent). Correct.

#### B. Database/Entity Creation Timing

Schema (Story 1.1) precedes any entity-creation code (Story 1.3 and beyond) — ✅ correctly sequenced. The SQLite derived index (Story 1.5) is bootstrapped before transactional writes (Story 1.6) that depend on it. ✅

### Special Implementation Checks

#### A. Starter Template Requirement

- pnpm-workspaces monorepo bootstrap is **Story 1.2**, second story of Epic 1. Vite SPA scaffold runs as part of 1.2. ✅
- No off-the-shelf fullstack starter — architecture explicitly rejected Next.js / T3 / RedwoodJS. ✅

#### B. Greenfield vs Brownfield Indicators

- **Greenfield.** Confirmed by architecture metadata (`projectContext: greenfield`) and PRD's "no existing application code; methodology scaffolding only."
- All epics begin from empty packages. No migration stories. ✅

### Best Practices Compliance Checklist

| Practice | Status |
|---|---|
| Schema-first sequencing (schema before UI) | ✅ Story 1.1 |
| Foundation epic before feature epics | ✅ Epic 1 v0.1 gate |
| Each epic delivers user value | ✅ verified |
| Acceptance criteria are Given/When/Then | ✅ all 55 |
| Stories pass INVEST roughly | ✅ verified |
| Critical NFRs have story-level validation | ✅ NFR1/2/3/4/7 → ACs in 2.1/2.3/8.1/8.2/7.3; NFR5 → 1.7; NFR12 → 10.3 |
| Architectural rules surface as cross-cutting rules in epics.md | ✅ "Cross-Cutting AI-Agent Rules" section |
| Risks have mitigations | ✅ PRD + architecture cover; UX spec adds tree-canvas scaling fallback |
| OSS release deliverables explicitly listed | ✅ Epic 11 |
| License decision has a target story | ✅ 11.1 |

### Critical Violations

🔴 **None.** No critical violations of best practices.

### Major Issues

🟠 **None.** All major risks have mitigation paths.

### Minor Concerns

🟡 **Three minor concerns worth addressing during sprint planning:**

1. **FR70 (no hint stream) has no dedicated story, only cross-cutting enforcement.** This is correct for a negative requirement, but a "code review checkpoint" in the AC of Stories 6.4, 7.3, 9.1, and *every* surface that could surface AI proposals is recommended. Currently only Story 6.4 names it.
2. **Story 6.2 EXIF library + Story 9.2 email transport mechanism + UX §13 markdown editor / diff library / pan-zoom library are all "decide-during-implementation" calls.** Recommend a one-page ADR for each, written when the story is started (per the project-context.md ADR convention).
3. **Story 2.7 (minimal dashboard) ships a deliberately incomplete dashboard surface.** The risk is that v0.5 users (the developer himself) experience a sparse home page until Epic 9 (v1.0). Mitigation: this is intentional per phased delivery, and is already named in Story 2.7 AC ("this surface is *minimal* — the full dashboard with inbox triage queue counts arrives in Epic 9"). Acceptable.

---

## Summary and Recommendations

### Overall Readiness Status

🟢 **READY TO IMPLEMENT.**

PRD, Architecture, Epics, and the just-authored UX Design Specification form a coherent, complete, traceable plan. All 70 FRs and 29 NFRs are covered by at least one story. The phased delivery (v0.1 → v0.5 → v1.0) has clean gates (v0.1 two-path acceptance, v0.5 magic-moment, v1.0 OSS release). Architecture has resolved every open decision the PRD named. The UX spec honors every architecture mandate (MUI, TanStack Query, RHF+Zod, Annotorious, Problem Details, semantic HTML) and introduces only additive, non-breaking design decisions.

The first implementation story (Story 1.1 — schema spec authoring) can begin immediately.

### Critical Issues Requiring Immediate Action

**None.** No critical issues block implementation.

### Recommended Next Steps

**Stories 1.1–3.2 have already shipped (Epics 1, 2, and 3 partial).** Updated guidance for the post-UX-spec state:

1. **Ship Epic 3.5 (UI conformance retrofit) before Story 3.3.** Seven small stories (3.5.1–3.5.7) bring the shipped Epic 1–3 UI up to Rootline + UX-spec conformance: wire Rootline tokens/fonts/Material Symbols into the SPA bootstrap (3.5.1), replace the stub MUI theme with `rootlineTheme` (3.5.2), sweep casing + voice + iconography (3.5.3), extract `<ConflictPair>` as an explicit component (3.5.4), scaffold UX-spec routes as placeholders (3.5.5), publish the component-naming reconciliation doc (3.5.6), add the `useListKeyboard()` shared hook (3.5.7). ~1 weekend at 8–12 hrs/week.
2. **Then resume Epic 3 close-out (Stories 3.3, 3.4) and the v0.5 critical path.** Recommended sequence (from the prior backlog review): 3.5.1 → 3.5.7 → 3.3 → 3.4 → 5.2 (`<DateInput>` pulled forward as it unblocks Epics 4, 6, 7) → 5.1 → 5.3 → 4.1 → 4.2 → 4.3 → 6.1 → 6.2 → 6.3 → 6.4 → 7.1 + 7.2 → 7.3 → 7.4 → 7.5 → 7.6 → 7.7 (v0.5 closes).
3. **Run `/bmad-sprint-planning`** to lay out the next sprint at the Epic 3.5 + 3.3 + 3.4 boundary, with clean per-weekend story groupings.
3. **Resolve four small open decisions while non-blocking:**
   - **R1:** License — MIT vs Apache 2.0 (target: write ADR before any public commit, latest by Story 1.2)
   - **R2:** Markdown editor library for `<TranscriptionEditor>` and reasoning-note fields (target: Epic 2, Story 2.1 spike)
   - **R3:** EXIF library (target: Story 6.2 spike — `exifr` recommended)
   - **R4:** Diff renderer for `<ProposedDiff>` (target: Epic 7, Story 7.4 spike — `react-diff-viewer-continued` recommended)
4. **Add cross-cutting FR70 AC reminder** to Stories 6.4, 7.3, 7.6, 9.1 ("AI proposals never surface as an interruption stream; only in the Review Queue surface").
5. **Author a brief `docs/contributing/single-write-path.md`** alongside Story 1.6 that codifies the rule that no code path bypasses `core/withTransaction()`. This is already in `project-context.md` rule #1, but a dev-facing snippet helps during PR review.
6. **Two architectural validations to keep on the radar (not blockers):**
   - **Tree-canvas scalability at 5,000 entities.** Validate during Epic 2; descope path is the list-fallback view (UX §13).
   - **Bulk-review UX 90-min target for 700 items.** Validate during Epic 7 (Story 7.5 AC has 90-sec-for-500 already, but Journey 1D's user-facing target is 90 min including reading).
7. **License decision (R1) is the only open decision with a fixed *timing* constraint** — must land before the public commit. Recommend MIT for "no surprises" community familiarity, but defer to user; an ADR captures the choice either way.

### Final Note

This plan is unusually well-disciplined for a solo-developer FOSS project: the phased structure with v0.1 as a cheap two-path acceptance gate is the right shape, the foundation-first sequencing protects the schema (the highest-leverage decision) from premature feature pressure, and the AI-as-peer framing has both a clear technical mechanism (staging, provenance, idempotency, review queue) and a clear UX articulation. The Review Queue is the signature surface and is well-specified across PRD, architecture, and UX. Implementation can begin.

Most likely remaining risks are *executional* (solo-dev cadence slip, tree-canvas perf at scale, GEDCOM round-trip fidelity below 70 %) rather than *planning* — all are tracked in PRD risk registers with named mitigations.

---

*End of Implementation Readiness Assessment Report — 2026-05-12.*
