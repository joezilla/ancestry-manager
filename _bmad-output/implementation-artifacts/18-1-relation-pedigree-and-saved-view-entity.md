# Story 18.1: Relation Pedigree and the `saved_view` Entity

Status: review

## Story

**As** the user, **I want** to mark a parent/child link as birth, adoptive or a candidate hypothesis, and to store tree views in my archive, **so that** the explorer shows parent sets the way my research stands and my views live with the rest of my data.

## Context

Implemented directly from `docs/design/rootline-app/TREE_VIEW_V4_SPEC.md` at the user's request (2026-12-18), without the create-story pipeline; this file records what was built. Acceptance criteria: see `_bmad-output/planning-artifacts/epics.md` → Epic 18.

## Tasks / Subtasks

- [x] Add optional `pedigree: birth|adoptive|candidate` to Person `relations[]` (person.schema.json)
- [x] Add `saved_view` entity: `saved-view.schema.json`, `TV` prefix, `saved-views/` directory, EntityType/EntityId, validator map, countByType, display-name pick (`name`)
- [x] `update_person_relations`: accept `pedigree` on add (parent/child only) and in update patches; copy it on auto-mirror (add + kind-change re-mirror; in-place mirror patch already copies)
- [x] Tests: schema (validator.tree-v4.test.ts), parse-level (update-person-relations.test.ts), end-to-end mirror (18-1-pedigree.integration.test.ts); ENTITY_DIRECTORIES test updated to 8 types

## Dev Notes

- No `schema_version` bump and no migration: additive optional field + new entity type, following the precedent of Story 12.6 (relation fields) and Story 8.2 (`smart_group`). SPEC §12 reserves bumps for data-rewriting migrations.
- Notes live in the markdown body so they are full-text indexed and `[[person:P-…]]` references become backlinks; the view's saved-at instant is frontmatter `updated`.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Verification at completion (Node 24.24.0): full suite 2482 passed / 3 skipped, typecheck and build clean, lint at the pre-existing 98-problem baseline (no new problems), `pnpm audit` clean.

### File List

- packages/schema/spec/json-schema/person.schema.json
- packages/schema/spec/json-schema/saved-view.schema.json (new)
- packages/schema/spec/json-schema/frontmatter-base.schema.json
- packages/core/src/types/id.ts
- packages/core/src/ids/index.ts
- packages/core/src/index.ts
- packages/core/src/canonical-store/paths.ts
- packages/core/src/schema-validation/validator.ts
- packages/core/src/index-db/query.ts
- packages/core/src/index-db/upsert.ts
- packages/core/src/canonical-store/index.test.ts
- packages/core/src/schema-validation/validator.tree-v4.test.ts (new)
- packages/server/src/operations/update-person-relations.ts
- packages/server/src/operations/update-person-relations.test.ts
- packages/server/src/operations/18-1-pedigree.integration.test.ts (new)
