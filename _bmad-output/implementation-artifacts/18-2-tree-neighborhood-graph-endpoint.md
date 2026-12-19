# Story 18.2: Tree Neighborhood Graph Endpoint

Status: review

## Story

**As** the explorer, **I want** one query returning the spec's {people, unions, links} for the people on screen plus one step out, **so that** layout and reveal-handle counts work without loading the whole tree.

## Context

Implemented directly from `docs/design/rootline-app/TREE_VIEW_V4_SPEC.md` at the user's request (2026-12-18), without the create-story pipeline; this file records what was built. Acceptance criteria: see `_bmad-output/planning-artifacts/epics.md` → Epic 18.

## Tasks / Subtasks

- [x] Pure derivation module `packages/server/src/tree/derive.ts`: both-direction parent edges, parent-set grouping, partner unions, weakest-pedigree link kind, reasoning as note, deterministic ids (`U:<a>|<b>`, `U:<p>|_`, `<child>><union>`)
- [x] Person fields: given/surname split from display_name, compact dates from DateValue / GEDCOM-import `{date, place_text, place_ref}` / strings, places (place_text or Place display name), surety (preferred birth, else name), distinct source count, hints, `added`
- [x] Route `POST /api/tree_neighborhood` with S → N1 → N2 loading (requested; direct neighbours; siblings + co-parents) and an mtime-keyed parsed-frontmatter cache
- [x] Tests: derive.test.ts (30), tree-neighborhood.test.ts (9) against a real temp data repo

## Dev Notes

- Frontmatter-based, like the person page's Family tab: the derived index has no relationship table (SPEC §11 says it should materialise reverse edges; it does not yet) and the server never rebuilds the index on startup, so adding one needs a backfill story. Limitation: an edge recorded only on the far person's file is found only when that file is loaded through another path.
- `hints` = staged writes with status `proposed` targeting the person (the archive's nearest analogue to record hints).
- `death: null` renders as "living": only when the record says living, or the person was born within the last 100 years; otherwise `?`.
- Demo-repo timing (28 people): 1–9 ms per call.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Verification at completion (Node 24.24.0): full suite 2482 passed / 3 skipped, typecheck and build clean, lint at the pre-existing 98-problem baseline (no new problems), `pnpm audit` clean.

### File List

- packages/server/src/tree/derive.ts (new)
- packages/server/src/tree/derive.test.ts (new)
- packages/server/src/routes/tree-neighborhood.ts (new)
- packages/server/src/routes/tree-neighborhood.test.ts (new)
- packages/server/src/routes/register.ts
