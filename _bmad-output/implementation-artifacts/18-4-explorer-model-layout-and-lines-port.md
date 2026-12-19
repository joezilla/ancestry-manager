# Story 18.4: Explorer Model, Layout and Lines (port)

Status: review

## Story

**As** a developer, **I want** the reference implementation's model, layout and line functions ported to typed, pure modules, **so that** the explorer behaves exactly as designed and is testable without a DOM.

## Context

Implemented directly from `docs/design/rootline-app/TREE_VIEW_V4_SPEC.md` at the user's request (2026-12-18), without the create-story pipeline; this file records what was built. Acceptance criteria: see `_bmad-output/planning-artifacts/epics.md` → Epic 18.

## Tasks / Subtasks

- [x] `features/tree/model.ts`: index, chosen link, relatives, BFS graph, prune, neighborhood, start view, new-since, presentation helpers
- [x] `features/tree/layout.ts`: resolve, two-pass layout, edges, sides — one-for-one with `v4Resolve`/`v4Layout`/`v4Edges`/`v4Sides` (constants unchanged)
- [x] Fixture `__fixtures__/sample-data.ts` copied verbatim from the reference's sample data
- [x] Tests: layout.test.ts (28) asserting the spec's rules on the sample families

## Dev Notes

- Port, not re-derivation (the lesson recorded in sprint-status from the Epic 17 rejections). Only deviation: a per-call relatives() cache inside layout() (pure optimisation, same results).
- `EPOCH` for records without a creation date is 1970 (treated as pre-existing), matching the reference's intent.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Verification at completion (Node 24.24.0): full suite 2482 passed / 3 skipped, typecheck and build clean, lint at the pre-existing 98-problem baseline (no new problems), `pnpm audit` clean.

### File List

- packages/web/src/features/tree/model.ts (new)
- packages/web/src/features/tree/layout.ts (new)
- packages/web/src/features/tree/layout.test.ts (new)
- packages/web/src/features/tree/__fixtures__/sample-data.ts (new)
