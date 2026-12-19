# Story 18.6: Saved-Views Panel and "New Since Saved"

Status: review

## Story

**As** the user, **I want** my saved views listed with what changed since I saved them, **so that** I notice new relatives when I return to a thread.

## Context

Implemented directly from `docs/design/rootline-app/TREE_VIEW_V4_SPEC.md` at the user's request (2026-12-18), without the create-story pipeline; this file records what was built. Acceptance criteria: see `_bmad-output/planning-artifacts/epics.md` → Epic 18.

## Tasks / Subtasks

- [x] Panel wired to `useSavedViews()` (list/create/update/delete mutations, error toasts instead of the prototype's localStorage notice)
- [x] "N new relatives since saved" + amber handle dot from `newSince()` over server `added` timestamps; every saved view's people are included in the neighborhood request
- [x] "Edited" tag via structural `sameView()` (key-order independent); opening order: `?person=` → `?view=` → the tree's central person ("you" lineage anchor, else the archive's first person = GEDCOM home person) → start prompt

## Dev Notes

- Covered by TreeExplorer.test.tsx (open most recent view, new-since-saved count + dot, save as new payload, edit → Update view PATCH).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Verification at completion (Node 24.24.0): full suite 2482 passed / 3 skipped, typecheck and build clean, lint at the pre-existing 98-problem baseline (no new problems), `pnpm audit` clean.

### File List

- packages/web/src/features/tree/TreeExplorer.tsx
- packages/web/src/features/tree/use-tree-data.ts
