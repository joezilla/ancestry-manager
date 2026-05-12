# Story 3.5.6: Author Component Naming Reconciliation Doc

Status: done

## Story

**As** an AI coding agent or human contributor,
**I want** a single doc cross-referencing the shipped component names to the UX-spec aspirational names,
**So that** I read the UX spec and find the actual file paths without second-guessing the casing or decomposition.

## Acceptance Criteria

**AC1 — `docs/ui/component-naming.md` exists.** A new file under `docs/ui/` is created with the two-column reconciliation table.

**AC2 — Table covers every shipped custom component.** The table maps at minimum every component listed below (left column = shipped name + file path; right column = UX-spec equivalent name from §10.2 of `ux-design-specification.md`).

| Shipped (file path) | UX spec equivalent |
|---|---|
| `<EvidenceClaim>` (`packages/web/src/features/person/EvidenceClaim.tsx`) | `<EvidenceCard>` |
| `<FactsPanel>` (`packages/web/src/features/person/FactsPanel.tsx`) | (no direct equivalent; composition of `<EvidenceCard>` + `<ConflictPair>`) |
| `<PersonView>` (`packages/web/src/features/person/PersonView.tsx`) | (route-form of `<PersonDrawer>`; `<PersonNode>` is the tree-canvas form, not yet built) |
| `<PeopleListView>` (`packages/web/src/features/person/PeopleListView.tsx`) | (no direct equivalent; list-view of Person entities) |
| `<BacklinksPanel>` (`packages/web/src/features/person/BacklinksPanel.tsx`) | `<BacklinksPanel>` |
| `<ReasoningEditor>` (`packages/web/src/features/person/ReasoningEditor.tsx`) | (sub-component used by `<ConflictPair>` for reasoning-note edits) |
| `<PendingReviewChip>` (`packages/web/src/features/person/PendingReviewChip.tsx`) | (transitional surface; full Review Queue is Epic 7) |
| `<ConflictPair>` (`packages/web/src/features/person/ConflictPair.tsx`, Story 3.5.4) | `<ConflictPair>` |
| `<SourceView>` (`packages/web/src/features/source/SourceView.tsx`) | (route-form of Source detail; composes `<SourceImageViewer>`, `<RegionList>`, etc.) |
| `<SourcesListView>` (`packages/web/src/features/source/SourcesListView.tsx`) | (no direct equivalent) |
| `<SourceMetadata>` (`packages/web/src/features/source/SourceMetadata.tsx`) | (sub-component of `<SourceView>`) |
| `<RegionAnnotator>` (`packages/web/src/features/source/RegionAnnotator.tsx`) | `<SourceImageViewer>` |
| `<RecentEdits>` (`packages/web/src/features/dashboard/RecentEdits.tsx`) | `<RecentEditsCard>` |
| `<SuretyBadge>` (`packages/web/src/ui/SuretyBadge.tsx`) | `<SuretyBadge>` |
| `<ProvenanceBadge>` (`packages/web/src/ui/ProvenanceBadge.tsx`) | `<ProvenanceBadge>` |
| `<EntityLink>` (`packages/web/src/ui/EntityLink.tsx`) | `<EntityLink>` |
| `<ProblemDetailsDisplay>` (`packages/web/src/ui/ProblemDetailsDisplay.tsx`) | `<ProblemDetailsDisplay>` |
| `<ErrorBoundary>` (`packages/web/src/ui/ErrorBoundary.tsx`) | `<ErrorBoundary>` |
| `<Icon>` (`packages/web/src/ui/Icon.tsx`, Story 3.5.3) | (utility; UX spec inlines `<span class="material-symbols-rounded">`) |
| `<AppShell>` (`packages/web/src/AppShell.tsx`) | (composition: TopBar + LeftRail + MainContent + RightDrawer per UX §7.3) |

**AC3 — Doc states the reconciliation convention.** A short paragraph at the top says: "**Shipped names win.** Where the UX spec proposes a name that differs from the shipped name, the spec is updated to alias to the shipped name. New components (Epic 4+) follow the UX spec naming directly."

**AC4 — UX spec gets a cross-reference.** The UX spec at §10.2 gets a one-line addendum (likely at the top of the section, before the foundational-primitives subsection): "**Component naming.** Names in this section are aspirational. For the canonical mapping to shipped file paths, see `docs/ui/component-naming.md`."

**AC5 — Doc is < 200 lines.** Table + convention paragraph + brief "How to add new components" note explaining what to do when a new component lands (add a row to the table). No further prose.

**AC6 — Doc is committed to `docs/ui/` not `_bmad-output/`.** `docs/` is for project-facing documentation; `_bmad-output/` is for BMad-managed artifacts. This doc lives in `docs/ui/component-naming.md` per project convention (see existing `docs/operating/` for the pattern).

## Tasks/Subtasks

- [ ] **Task 1 — Verify the inventory** (AC2)
  - [ ] Run `find packages/web/src -name '*.tsx' -not -name '*.test.tsx' | xargs grep -l "^export"` to confirm the list of shipped components.
  - [ ] Add any component the inventory finds that the AC table missed.

- [ ] **Task 2 — Author `docs/ui/component-naming.md`** (AC1, AC2, AC3, AC5)
  - [ ] Create the file with the table + convention paragraph + add-a-component note.
  - [ ] Verify line count < 200.

- [ ] **Task 3 — Update UX spec with cross-reference** (AC4)
  - [ ] Locate `_bmad-output/planning-artifacts/ux-design-specification.md` §10.2.
  - [ ] Add the one-line addendum near the top of the section.

- [ ] **Task 4 — No test gates** (this is a docs-only story)
  - [ ] No automated test needed.
  - [ ] Manual: open the doc, scan for obvious errors, verify cross-reference works in both directions.

## Dev Notes

### What this story is, exactly

A doc-only story. Output is a single markdown file plus a one-line addendum to the UX spec. Removes the friction of "the UX spec mentions `<EvidenceCard>` but I can only find `<EvidenceClaim>` — same thing or different?".

### Critical patterns to follow

1. **Shipped names are canonical.** Renaming `EvidenceClaim.tsx` → `EvidenceCard.tsx` is *not* the goal of this story (or any story). Existing test files, query keys, comment references all reference the shipped names; rename churns the codebase for no semantic gain.
2. **UX spec is the lens, not the source.** The spec proposes aspirational names; this doc translates them to reality.

### Files to UPDATE

- `_bmad-output/planning-artifacts/ux-design-specification.md` — add one-line addendum at §10.2

### Files to CREATE

- `docs/ui/component-naming.md`

### What this story does NOT touch

- **Does NOT rename any component file.**
- **Does NOT change any import path in `packages/web/`.**
- **Does NOT change the UX spec beyond the addendum.**

### Library / framework requirements

- None.

### Previous-story intelligence

- **The decision to keep shipped names** was made in the Epic 3.5 epics.md preamble: "This epic does **not** rename shipped components (to avoid churn); a `docs/ui/component-naming.md` cross-reference table maps shipped names to the UX-spec aspirational names." This story implements that decision.

### Open questions for the dev agent

1. **Should the doc include "post-MVP component names" (e.g., `<TreeCanvas>`, `<PersonNode>` from the UX spec) as a Section 2?** Recommendation: yes, brief — "Components from UX §10.2 that don't yet exist in shipped code. Add to Section 1 when they ship." Helps future readers triangulate.
2. **Where exactly in `ux-design-specification.md` §10.2** to add the addendum? The first paragraph after the `### 10.2 Custom Components` heading.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 3.5 sprint creation. Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
