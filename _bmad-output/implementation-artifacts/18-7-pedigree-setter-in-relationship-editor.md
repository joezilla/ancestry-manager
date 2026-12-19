# Story 18.7: Pedigree Setter in the Relationship Editor

Status: review

## Story

**As** the user, **I want** to set a parent/child link's type where I edit relationships, **so that** candidate and adoptive parent sets can be recorded without editing files.

## Context

Implemented directly from `docs/design/rootline-app/TREE_VIEW_V4_SPEC.md` at the user's request (2026-12-18), without the create-story pipeline; this file records what was built. Acceptance criteria: see `_bmad-output/planning-artifacts/epics.md` → Epic 18.

## Tasks / Subtasks

- [x] `RelationEditValues.pedigree` (default birth; read from stored relation)
- [x] "Link type" toggle (Birth / Adoptive / Candidate) on parent/child cards, with candidate guidance to put evidence in Reasoning
- [x] Send `pedigree` on add (non-birth, parent/child) and in update patches (`diffRelationValues`, now exported for tests)
- [x] Web types: `RelationPedigree`, relation shape, add/patch args
- [x] Tests: RelationEditCard (3) and diffRelationValues (3)

## Dev Notes

- Pedigree is only sent for parent/child kinds; the server rejects it on other kinds at add time.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Verification at completion (Node 24.24.0): full suite 2482 passed / 3 skipped, typecheck and build clean, lint at the pre-existing 98-problem baseline (no new problems), `pnpm audit` clean.

### File List

- packages/web/src/features/person/edit/RelationEditCard.tsx
- packages/web/src/features/person/edit/RelationEditCard.test.tsx
- packages/web/src/features/person/edit/use-edit-relations-state.ts
- packages/web/src/features/person/edit/use-edit-relations-state.test.ts
- packages/web/src/features/person/types.ts
- packages/web/src/api/entities.ts
