---
stepsCompleted: ['step-01-document-discovery', 'step-02-prd-analysis', 'step-03-epic-coverage-validation', 'step-04-ux-alignment', 'step-05-epic-quality-review', 'step-06-final-assessment']
status: complete
overallReadiness: 'READY FOR IMPLEMENTATION'
completedAt: '2026-05-10'
inputDocuments:
  - _bmad-output/planning-artifacts/prd.md
  - _bmad-output/planning-artifacts/architecture.md
  - _bmad-output/planning-artifacts/epics.md
  - _bmad-output/project-context.md
workflowType: 'implementation-readiness'
project_name: 'ancestry_manager'
user_name: 'Mreppot'
date: '2026-05-10'
---

# Implementation Readiness Assessment Report

**Date:** 2026-05-10
**Project:** ancestry_manager

## Document Inventory

### PRD
- `_bmad-output/planning-artifacts/prd.md` — 815 lines, frontmatter `status: complete` (2026-05-10)

### Architecture
- `_bmad-output/planning-artifacts/architecture.md` — 1,789 lines, frontmatter `status: complete` (2026-05-10), Readiness: READY FOR IMPLEMENTATION

### Epics & Stories
- `_bmad-output/planning-artifacts/epics.md` — 1,346 lines, frontmatter `status: complete` (2026-05-10), 11 epics + 55 stories

### Project Context (auto-loaded persistent fact)
- `_bmad-output/project-context.md` — 296 lines, frontmatter `status: complete` (2026-05-10), `optimized_for_llm: true`

### UX Design
- *None found.* The user explicitly accepted this gap during readiness review (single-user MVP; user is both designer and dev; MUI v9 provides design baseline). Dev agent will make on-the-fly UX decisions during implementation; user will correct visually as needed. Known gaps the dev agent will resolve per-story:
  - Surety badge color mapping (negligible → certain)
  - Empty / error / loading state visual treatments
  - Layout / grid system beyond MUI defaults
  - Color palette beyond MUI theme defaults
  - Animation / transition specs
  - Click-level interaction flows for review queue (Story 7.3–7.6), inbox (Story 6.1), dashboard (Story 9.1), region annotation (Story 3.2)

### Supplementary Inputs (not assessment-required)
- `_bmad-output/planning-artifacts/product-brief-ancestry_manager.md` — full brief
- `_bmad-output/planning-artifacts/product-brief-ancestry_manager-distillate.md` — distillate
- `_bmad-output/brainstorming/brainstorming-session-2026-05-10-1013.md` — origin brainstorm

## Discovery Issues

- **Duplicates:** None.
- **Missing required documents:** None.
- **Missing optional documents:** UX Design (intentionally skipped).

## Status

All required documents present. No duplicates to resolve. UX gap explicitly accepted by user. Ready to proceed to detailed validation.

## PRD Analysis

### Functional Requirements

**Verbatim extraction:** present in `epics.md` (lines covering "Functional Requirements" section). The PRD's 70 FRs are organized into 8 capability clusters:

| Cluster | Count | Range |
|---|---|---|
| Canonical Storage & Identity | 7 | FR1–FR7 |
| Evidence & Provenance Model | 7 | FR8–FR14 |
| Sources & Artifacts | 10 | FR15–FR24 |
| Capture & Ingest | 8 | FR25–FR32 |
| Search & Discovery | 6 | FR33–FR38 |
| MCP / AI-Peer Integration | 15 | FR39–FR53 |
| Audit, Backup & Durability | 10 | FR54–FR63 |
| Web App Surface & System Behavior | 7 | FR64–FR70 |
| **Total** | **70** | FR1–FR70 |

### Non-Functional Requirements

**Verbatim extraction:** present in `epics.md`. The PRD's 29 NFRs are organized into 4 quality-attribute clusters:

| Cluster | Count | Range |
|---|---|---|
| Performance | 7 | NFR1–NFR7 |
| Reliability & Long-term Durability | 8 | NFR8–NFR15 |
| Security & Privacy | 7 | NFR16–NFR22 |
| Integration & Interchange | 7 | NFR23–NFR29 |
| **Total** | **29** | NFR1–NFR29 |

### Additional Requirements (Constraints, Assumptions, Technical)

The PRD also locks down:

- **Phase delivery (v0.1 / v0.5 / v1.0)** with explicit acceptance criteria at each phase.
- **Six MVP design principles:** no hint farming; data freedom day 1; records always offline-accessible; audit-trail-protected merges; no silent autocorrect; no premium gating on data integrity.
- **Cadence:** solo developer, ~8–12 hrs/week; realistic full-MVP timeline 12–18 months.
- **Resource constraints:** $0 marginal cost, FOSS-only dependencies, no telemetry, single-user MVP.
- **v0.1 two-path acceptance gate** (Path A: GEDCOM round-trip; Path B: AI-peer browser-mediated extraction) — both must clear before v0.5.
- **MCP write-quality production-grade by v0.5** (pulled forward from v1.0).
- **AI-as-peer framing** (not "fallible attributed contributor") as a positioning point.

### PRD Completeness Assessment

- ✅ **Numbering consistent.** FR1–FR70 contiguous, no gaps; NFR1–NFR29 contiguous, no gaps.
- ✅ **All FRs are testable.** Each states a specific user/system capability that can be verified.
- ✅ **All NFRs are measurable.** Performance NFRs have specific p95 thresholds at 5,000-entity corpus; durability NFRs have concrete acceptance criteria.
- ✅ **Cross-cutting design principles named explicitly** (the six MVP principles).
- ✅ **Phase placement explicit per scope item.** No "to be decided" on which phase a capability lands in.
- ⚪ **Living-relative privacy** intentionally deferred to year-1 post-MVP; architecture must not preclude. Documented constraint, not a gap.
- ⚪ **Visibility classifications (private / family-only / public)** are representable in data model in MVP but not enforced — documented intentional UI deferral.

**Verdict:** PRD is complete, internally consistent, and ready for traceability validation against epics & stories.

## Epic Coverage Validation

The FR Coverage Map in `epics.md` provides authoritative FR-to-epic-and-story mapping. Spot-checked here for completeness.

### Coverage Matrix (Summary by Cluster)

| Cluster | FR Range | Epic(s) | Coverage |
|---|---|---|---|
| Canonical Storage & Identity | FR1–FR7 | Epic 1 | ✅ 7/7 |
| Evidence & Provenance Model | FR8–FR14 | Epic 1 (schema) + Epic 2 (UI display) | ✅ 7/7 — FR14 implicit (see Partial Coverage) |
| Sources & Artifacts | FR15–FR24 | Epic 3 (Sources), Epic 4 (Artifacts), Epic 5 (Places/Dates/Disambiguation) | ✅ 10/10 |
| Capture & Ingest | FR25–FR32 | Epic 6 (inbox), Epic 9 (email/iOS), Epic 1 (GEDCOM import), Epic 7 (GEDCOM 7 export) | ✅ 8/8 |
| Search & Discovery | FR33–FR38 | Epic 6 (tag-match), Epic 8 (search/Smart Groups/categories/backlinks/embeds) | ✅ 6/6 |
| MCP / AI-Peer Integration | FR39–FR53 | Epic 1 (minimum surface), Epic 7 (production), Epic 11 (Streamable HTTP) | ✅ 15/15 — FR42 partial (see Partial Coverage) |
| Audit, Backup & Durability | FR54–FR63 | Epic 1 (audit + repo split), Epic 10 (backup/restore/merge), Epic 11 (OSS repo + license) | ✅ 10/10 |
| Web App Surface & System Behavior | FR64–FR70 | Epic 1 (binding/offline/visibility), Epic 2 (SPA), Epic 9 (dashboard), Epic 11 (no premium gating), Epic 6 (no hint farming) | ✅ 7/7 |
| **Total** | **FR1–FR70** | 11 epics | **✅ 70/70** |

### Partial-Coverage Items (already flagged in epics workflow Step 4)

- **FR14 (smart defaults — typed input → "Conclusion with attached Source")** — implicitly covered by Story 1.4 (JSON Schema validator with `useDefaults: true` populates schema-level defaults declaratively). No story has an explicit AC for FR14, but the schema spec authored in Story 1.1 will encode the defaults; Story 1.4's validator will apply them. Adequate.
- **FR42 (generic `update_entity` MCP tool)** — partially covered by Story 1.9 (type-specific create tools) + Epic 7's overall scope ("MCP write-quality production-grade by v0.5"). No dedicated story AC for the generic `update_entity` MCP tool extension. Sprint planning should pick this up as either: (a) a scope expansion of Story 7.1, or (b) a new Story 7.8. Per prior user decision, leaving as covered by Epic 7's overall scope.

### Missing Coverage

**None at the FR level.** Every FR1–FR70 is mapped to at least one story.

### Coverage Statistics

- Total PRD FRs: **70**
- FRs covered in epics (full): **68**
- FRs covered in epics (partial, deferred to sprint planning): **2** (FR14, FR42)
- FRs not covered: **0**
- Coverage percentage: **100%** (97% full + 3% partial)

### Reverse Check (FRs in epics not in PRD)

The Coverage Map references only FR1–FR70 (which exist in the PRD). No phantom FRs introduced.

### NFR Coverage Spot-Check

NFRs are typically cross-cutting and tied to multiple epics. Reviewed alignment:

- **NFR1–NFR7 (Performance):** Stories with explicit performance ACs at correct corpus size — Stories 2.3 (≤200ms p95), 8.1 (≤500ms FTS5), 6.1 (≤30s for 84-photo ingest), 7.3 (≤2s for 500 items). ✅
- **NFR8–NFR15 (Reliability & Durability):** Story 1.1 (schema spec published as written doc, NFR9), Stories 1.3 + 1.6 (atomic git, NFR11), Story 10.3 (restore-test, NFR12), Story 1.3 (ULID uniqueness forever, NFR13). ✅
- **NFR16–NFR22 (Security):** Story 1.9 (localhost binding, NFR16), Story 10.2 (AES-256-GCM + Argon2id, NFR17), Cross-cutting AI-agent rule (no telemetry, NFR19), Story 1.2 + Story 11.1 (repo split, NFR20), Story 1.1 (visibility field, NFR22). ✅
- **NFR23–NFR29 (Integration):** Story 1.9 + Story 11.4 (MCP protocol pinning + two transports, NFR23/25), Story 11.2 (machine-readable tool defs, NFR24), Story 1.7 (GEDCOM 5.5.1 + fidelity report, NFR26), Story 7.7 (GEDCOM 7 export, NFR27), Cross-cutting (standard git, NFR28), Cross-cutting (markdown/YAML/TOML, NFR29). ✅

**Verdict:** All 29 NFRs have at least one story-level acceptance criterion grounding them.

## UX Alignment Assessment

### UX Document Status

**Not Found.** No `*ux*.md` document exists in `planning-artifacts/`.

### Is UX Implied?

Yes — the PRD names a user-facing web application (FR64: "User can interact with the canonical store through a single-page React + Material UI web application"). The system has multiple user-facing surfaces: person/source/artifact/place detail pages, region annotation on scans, universal inbox with drag-drop, review queue with bulk operations, light dashboard, multiple form interactions.

### Why the gap is acceptable (and how it's mitigated)

Explicitly accepted by the user during Step 1 of this readiness check. Rationale captured in the user-decision record above (UX Design section). Mitigation:

- **MUI v9 provides design baseline.** Component variants, color palette, spacing, typography, accessibility primitives are all opinionated defaults.
- **PRD's "Web Application Specific Requirements" section** specifies SPA architecture, browser matrix, performance targets, accessibility posture, real-time-not-required decisions.
- **Architecture's frontend section** specifies state management (TanStack Query + Zustand), routing (React Router v7), forms (React Hook Form + Zod), region annotation (Annotorious).
- **`project-context.md` codifies UX-relevant rules:** MUI Skeleton for loading (not spinners), Problem-Details for errors, semantic HTML, keyboardable controls, no mouse-only interactions.
- **Story-level handling:** Dev agent makes on-the-fly UX decisions per story using MUI defaults; user corrects visually during implementation.

### Alignment Issues

**N/A** — no UX document exists to misalign with PRD or Architecture.

### Warnings

The following will require dev-time UX decisions without specification (each will land in the relevant story):

- Surety badge color mapping (negligible → certain) — Story 2.4
- Empty state, error state, loading state visual treatments — distributed across UI stories
- Specific layout / grid system beyond MUI defaults — Story 2.1
- Click-level interaction flows for the review queue (Stories 7.3–7.6), inbox (6.1, 6.3), dashboard (9.1), and region annotation (3.2)
- Animation / transition specs — not specified
- Color palette beyond MUI theme defaults — Story 2.1 picks defaults

These are documented as a class of expected dev-time decisions, not validation failures.

## Epic Quality Review

### Per-Epic Compliance Checklist

| Epic | User-Value | Independence | Story Sizing | No Forward Deps | DB/Entity Timing | AC Quality |
|---|---|---|---|---|---|---|
| 1 — Foundation & Two-Path Acceptance (v0.1) | ✓ (foundation-validated outcome) | ✓ standalone | ✓ 10 bounded stories | ✓ chained correctly | ✓ incremental (1.5 + 1.8) | ✓ Given/When/Then with thresholds |
| 2 — Web App Shell + Evidence UI (v0.5) | ✓ "user can read archive" | ✓ depends only on E1 | ✓ 7 stories | ✓ | ✓ | ✓ |
| 3 — Sources First-Class (v0.5) | ✓ | ✓ depends on E2 | ✓ 4 stories | ✓ | ✓ | ✓ |
| 4 — Artifacts First-Class (v0.5) | ✓ | ✓ depends on E2 | ✓ 3 stories | ✓ | ✓ | ✓ |
| 5 — Places, Dates & Disambiguation (v0.5) | ✓ | ✓ depends on E2 | ✓ 3 stories | ✓ | ✓ | ✓ |
| 6 — Universal Inbox (v0.5) | ✓ | ✓ depends on E1 | ✓ 4 stories | ✓ | ✓ | ✓ |
| 7 — AI-Peer Production MCP + Bulk Review (v0.5) | ✓ | ✓ depends on E1 + E2 | ✓ 7 stories | ✓ | ✓ (batches table in 7.1) | ✓ |
| 8 — Search, Smart Groups & Backlinks (v1.0) | ✓ | ✓ depends on E1 + E2 | ✓ 5 stories | ✓ | ✓ | ✓ |
| 9 — Dashboard & Mobile Capture (v1.0) | ✓ | ✓ depends on E6 | ✓ 3 stories | ✓ | ✓ | ✓ |
| 10 — Backup, Restore & Audit Discipline (v1.0) | ✓ | ✓ depends on E1 | ✓ 4 stories | ✓ | ✓ | ✓ |
| 11 — OSS Release & Docker Deployment (v1.0) | ✓ | ✓ depends on all previous | ✓ 5 stories | ✓ | ✓ | ✓ |

### Special Implementation Checks

- ✅ **Starter template story present.** Story 1.2 ("Bootstrap Monorepo with pnpm Workspaces and Vite SPA Scaffold") matches the architecture's prescribed bootstrap sequence. Includes `pnpm init`, `pnpm-workspace.yaml`, `pnpm create vite@latest`, server + core + schema package scaffolding, shared tsconfig + ESLint + Prettier + git init.
- ✅ **Greenfield indicators present.** Initial project setup is the second story; schema spec is the first; no premature feature work before bootstrap.
- ✅ **No CI/CD in MVP.** Deliberate architectural omission (solo developer, no second contributor yet). Documented; not a violation.
- ✅ **Incremental DB/index table creation.** Story 1.5 creates `entities`, `backlinks`, `tags`, FTS5. Story 1.8 adds `staged_writes`. Story 7.1 adds `batches`. Story 1.6 adds `processed_requests` for idempotency. **No story bundles "create all tables upfront."**

### Findings by Severity

#### 🔴 Critical Violations

**None.**

#### 🟠 Major Issues

**None.**

#### 🟡 Minor Concerns (non-blocking)

1. **Story 1.10 (v0.1 Two-Path Acceptance Gate)** is structurally an *acceptance ceremony* story rather than a code-writing story — its ACs are about *running* the round-trip + AI-peer extraction and *producing the acceptance report*. This is unusual relative to typical Agile stories but architecturally correct: v0.1 acceptance IS the v0.1 deliverable. The dev agent (or user manually) will execute the ceremony rather than implement code. Sprint planning should be aware this story is meaningfully different in shape from Stories 1.1–1.9.

2. **Story 1.3 bundles three closely-related modules** — canonical-store, ULID ID generation, and git operations — into one story. These all live in adjacent `core/*` directories with tight coupling. Splitting into three stories would yield three tiny stories with overhead per story. Acceptable as bundled, but if dev-agent context-window pressure is a concern, can be split during sprint planning into 1.3a (canonical-store + frontmatter), 1.3b (ULID generation), 1.3c (git operations).

3. **Story 2.3 ordering** — Story 2.3 (Person Pages) is written before Story 2.4 (UI Primitives), but Story 2.5 (Evidence Display) depends on both. Story 2.3's minimal version doesn't *require* the primitives (it can render plain text initially), but a tidier ordering would be 2.1 → 2.2 → 2.4 → 2.3 → 2.5 → 2.6 → 2.7. Non-blocking; either ordering works.

4. **Generic `update_entity` MCP tool (FR42)** is implicit in Epic 7's scope but no story has a dedicated AC for it. Recommendation: during `/bmad-create-story` for Epic 7, the planner should either expand Story 7.1's scope explicitly or add a new Story 7.8 covering `update_entity`, generic `create_entity`, and `download_source_image` MCP tool surface extensions.

### Verdict

**Epic quality is high.** Zero critical violations, zero major issues, four minor concerns that are all manageable during sprint planning or story creation. The architecture's prescribed v0.1 sequence is faithfully reflected in Epic 1's story order. All 11 epics deliver legitimate user value (with Epic 1's user-value framing being "user has a validated foundation," which is legitimate for solo-dev personal-use). Every story has Given/When/Then ACs with measurable thresholds where NFRs apply.

## Summary and Recommendations

### Overall Readiness Status

**READY FOR IMPLEMENTATION** — with four minor concerns to resolve during sprint planning, not before.

### Aggregate Findings

| Category | Findings |
|---|---|
| Document inventory | ✅ Complete. PRD, Architecture, Epics, Project Context all present and `status: complete`. No duplicates. |
| PRD completeness | ✅ Complete. 70 FRs + 29 NFRs, contiguous numbering, testable, with phase placement. |
| Epic FR coverage | ✅ 70/70 FRs mapped (97% full + 3% partial); 29/29 NFRs grounded in story-level ACs. |
| UX Alignment | ⚪ N/A — no UX document; gap explicitly accepted by user; dev-time MUI-default decisions documented. |
| Epic quality | ✅ Zero critical/major; four minor concerns. |
| Architecture conformance | ✅ Epic 1's 10 stories map 1:1 to architecture's prescribed v0.1 sequence. |
| Starter template story | ✅ Story 1.2 covers bootstrap. |
| DB/entity creation timing | ✅ Incremental, never bulk-upfront. |
| Forward dependencies | ✅ Zero. Every story depends only on previous stories or prior epics. |

### Critical Issues Requiring Immediate Action

**None.**

### Outstanding Items (to address during sprint planning, NOT blocking)

1. **Generic `update_entity` MCP tool (FR42)** — when sprint-planning Epic 7, either expand Story 7.1's scope to cover generic CRUD tools (`update_entity`, generic `create_entity`, `download_source_image`), or add a dedicated Story 7.8 for these.
2. **Story 1.10 ceremony framing** — this story is an *acceptance ceremony*, not a code-writing story. Sprint planning should treat it differently (e.g., as a "validation milestone" rather than a normal dev story). The dev agent should know to *run* the round-trip and *produce the report*, not write product code.
3. **Story 1.3 bundling** — canonical-store + ULID + git operations are bundled. If sprint pressure warrants splitting for tighter context windows, split into 1.3a / 1.3b / 1.3c during `/bmad-create-story` for that story.
4. **UX decisions during implementation** — per accepted gap, dev agent will make MUI-default UX calls for surety color mapping, empty/error/loading states, layout details, etc. User-corrects-visually pattern accepted.

### Recommended Next Steps

1. **Proceed to `/bmad-sprint-planning`** — generates the sprint backlog from these 11 epics + 55 stories. The architecture's prescribed v0.1 sequence dictates Sprint 1 = Epic 1 (10 stories), starting with Story 1.1.
2. **Execute `/bmad-create-story 1.1`** to author the schema-spec story with full implementation context, then `/bmad-dev-story` to begin implementation. **Story 1.1 (the GEDCOM-7-superset schema specification) is the architecturally-mandated first work** — no other code ships before it.
3. **Plan to revisit `/bmad-check-implementation-readiness`** after v0.1 acceptance (Story 1.10) clears. The v0.1 → v0.5 transition is a natural checkpoint where the planning trio (PRD + Architecture + Epics) may need refinements based on what was learned during foundation work — especially if Path A or Path B revealed unexpected fidelity loss.

### Final Note

This assessment identified **0 critical issues, 0 major issues, 4 minor concerns** — all manageable during sprint planning or story creation. The planning trio (PRD + Architecture + Epics) plus the LLM-optimized project-context is **internally consistent, externally traceable, and ready for implementation**. The architecture is unusually well-disciplined for a solo-developer personal-use project; the schema-first sequencing, single-write-path discipline, and two-path v0.1 acceptance gate are structurally sound.

**Confidence level: high.** Implementation can begin immediately with Story 1.1.

---

**Assessment date:** 2026-05-10
**Assessor:** PM agent (Mreppot, via `/bmad-check-implementation-readiness`)
