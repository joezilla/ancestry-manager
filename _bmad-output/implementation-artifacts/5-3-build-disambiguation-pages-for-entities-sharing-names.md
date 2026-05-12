# Story 5.3: Build Disambiguation Pages for Entities Sharing Names

Status: done

## Story

**As** the user,
**I want** a disambiguation page that lists all entities sharing a common display name,
**So that** three "John Smith"s in the tree don't get accidentally conflated.

## Acceptance Criteria

**AC1 — Route `/disambiguation/:slug` renders a real `<DisambiguationView>`.** Story 3.5.5's placeholder at `packages/web/src/routes/disambiguation.tsx` (which renders `Disambiguation — {slug}`) is replaced. The `slug` URL param is a normalized version of the display name (e.g., `john-smith`).

**AC2 — Slug normalization is deterministic.** A `slugifyDisplayName(name: string): string` helper (pure, exported from `packages/web/src/features/disambiguation/`) lowercases, removes diacritics via `String.prototype.normalize('NFD')` + strip combining marks, replaces spaces with `-`, and strips non-alphanumeric-or-`-` characters. Test cases: `"John Smith"` → `john-smith`; `"Reppot, Otto"` → `reppot-otto`; `"Königsberg"` → `konigsberg`; `"O'Brien"` → `obrien`.

**AC3 — Auto-generated entity list from the index.** The page queries `/api/query?slug=<slug>&type=person` (or extends `/api/query` to accept a `slug` filter) and renders all Person entities whose slugified `display_name` matches. No manual maintenance — the page derives entirely from current index state.

**AC4 — Each row shows distinguishing attributes.** Per entity: `<EntityLink id="P-..." />`, lifespan via `formatLifespan` (already exists from Story 2.3), birthplace via `<EntityLink id="PL-..." />` (when present), and parent names (when known — fetched via the same backlinks-like helper or computed server-side).

**AC5 — Mark-as-different / mark-as-candidate UI.** Each pair of rows offers two actions: "Mark as explicitly different people" (records a `dnd_pair_ids: [P-…, P-…]` entry on each Person's frontmatter so the merge-suggester later skips them) and "Mark as candidate same person" (records a `candidate_merge_with: P-…` entry + reasoning note). Both flow through staged writes (single new server op `mark_disambiguation_relation` OR reuse `update_conclusion`-style per-Person edits — pick during implementation, lean toward a single dedicated op for clarity).

**AC6 — Manual link from a Person page.** Person detail page (Story 2.3) gains a "View people with this name" link/button when `slugifyDisplayName(person.display_name)` matches another Person in the index. Link goes to `/disambiguation/<slug>`.

**AC7 — Server: extend `/api/query` (or add `/api/query_by_slug`).** The existing query route accepts `type`, `order_by`, etc. Add a `slug` filter that computes `slugifyDisplayName` server-side (port the same algorithm — keep them BIT-IDENTICAL in a `packages/core/src/slug.ts` shared module, or duplicate with cross-package tests asserting equivalence). Server returns the entity list with the AC4 attribute fields denormalized.

**AC8 — Empty state.** When the slug resolves to zero or one entity, the page renders "No conflicts for {display_name}" (one entity) or "No people with this name found" (zero). Story 3.4 review P7 lesson: don't render an empty list with no explanation.

**AC9 — Test coverage:** `slugifyDisplayName` boundary cases (5+); query route `slug` filter (3 fixtures); `DisambiguationView` render + empty-state; mark-as-different / mark-as-candidate write + invalidation; the Person-detail "View people with this name" link visibility logic.

**AC10 — Route registration sanity.** `/disambiguation/:slug` matches `slug` patterns containing dashes, dots, and alphanumerics (regex: `[a-z0-9.-]+`). Unicode slugs (after normalization) are ASCII-only, so a default param matcher suffices.

## Tasks/Subtasks

- [ ] **Task 1 — `slugifyDisplayName` shared helper** (AC2)
  - [ ] New file `packages/core/src/slug.ts` exporting `slugifyDisplayName(name: string): string`.
  - [ ] Why core (not web): the server query route uses the same algorithm; sharing prevents drift.
  - [ ] Algorithm: `.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')`.
  - [ ] Co-located test in `core` covering the AC2 fixtures.

- [ ] **Task 2 — Server: extend `/api/query` with `slug` filter** (AC7)
  - [ ] Read `packages/server/src/routes/query.ts`. Add `slug` as an accepted query param.
  - [ ] Query the index: load all entities of type `person` (or all types if Stories 5.3 needs cross-type disambiguation — leave as `person`-only for v0.5 per the PRD wording about "John Smith"s) and filter where `slugifyDisplayName(row.display_name) === slug`.
  - [ ] Denormalize the AC4 attributes — birthplace via the person's existing `birth_place_id` frontmatter field (or skip if not present); parents via `parents` relation field.
  - [ ] Co-located route test in `packages/server/src/routes/query.test.ts`.

- [ ] **Task 3 — Server: `mark_disambiguation_relation` op + route** (AC5)
  - [ ] New op at `packages/server/src/operations/mark-disambiguation-relation.ts`.
  - [ ] Args: `entity_id_a: P-…`, `entity_id_b: P-…`, `relation: 'different' | 'candidate_same'`, `reasoning?: string`.
  - [ ] Stages a write that updates **both** Persons' frontmatter (atomic via `withTransaction`): adds the other id to `dnd_pair_ids[]` OR `candidate_merge_with[]`.
  - [ ] Validate `entity_id_a !== entity_id_b`; both must exist; idempotency: if the relation is already recorded, return the existing request_id rather than restaging.
  - [ ] Register in `routes/register.ts` and `operations/index.ts`.
  - [ ] Update `server.integration.test.ts` tool-count assertion (will become 14 after Story 5.1's `update_place_metadata` + 15 with this op; coordinate with 5.1 implementation order).
  - [ ] Co-located test.

- [ ] **Task 4 — Schema: extend `person.schema.json`** (AC5)
  - [ ] Add optional fields `dnd_pair_ids: string[]` and `candidate_merge_with: string[]` to the Person schema.
  - [ ] Mirror in the web `PersonFrontmatter` type.
  - [ ] `pnpm --filter @ancestry-manager/schema build`.

- [ ] **Task 5 — Web: API client + hook** (AC3, AC5)
  - [ ] Add `queryBySlug(slug: string, type: 'person')` to `packages/web/src/api/entities.ts`.
  - [ ] Add `markDisambiguationRelation(args, requestId?)` to `packages/web/src/api/entities.ts`.
  - [ ] Add `useMarkDisambiguationRelation()` mutation hook at `packages/web/src/features/disambiguation/use-mark-disambiguation-relation.ts`.
  - [ ] Co-located tests.

- [ ] **Task 6 — Web: `<DisambiguationView>` component** (AC1, AC3, AC4, AC8)
  - [ ] New file `packages/web/src/features/disambiguation/DisambiguationView.tsx`.
  - [ ] Reads `slug` param via `useParams()`. Calls `useQuery(['disambiguation', slug], () => queryBySlug(slug, 'person'))`.
  - [ ] Renders a table-like layout: one row per Person with EntityLink + lifespan + birthplace + parents.
  - [ ] Empty state per AC8.

- [ ] **Task 7 — Web: mark-as-different / mark-as-candidate UI** (AC5)
  - [ ] Sub-component `<DisambiguationActions>` rendered between adjacent rows or in a per-row overflow menu.
  - [ ] Modal/dialog flow for "Mark as candidate same" requires a reasoning-note text field (mirrors `<ReasoningEditor>` from Story 2.6).
  - [ ] PendingReviewChip after save (same pattern as Story 3.4 SourceMetadata).

- [ ] **Task 8 — Web: Person detail "View people with this name" link** (AC6)
  - [ ] In `PersonView` (or `FactsPanel` header), check `useQuery(['disambiguation', slug])` for `count > 1`.
  - [ ] When count > 1, render a small chip-style link below the display_name: "2 others share this name →".

- [ ] **Task 9 — Replace placeholder route** (AC1, AC10)
  - [ ] `packages/web/src/routes/disambiguation.tsx`: drop the Story 3.5.5 placeholder; render `<DisambiguationView />`.

- [ ] **Task 10 — Tests** (AC9)
  - [ ] `slugifyDisplayName.test.ts` (core): 5+ fixtures
  - [ ] `query.test.ts` (server): slug filter happy path + zero matches
  - [ ] `mark-disambiguation-relation.test.ts` (server): different + candidate happy paths; atomic two-Person update; idempotency on duplicate relation
  - [ ] `DisambiguationView.test.tsx`: render + empty-state + zero matches
  - [ ] `use-mark-disambiguation-relation.test.tsx`: mutation + invalidation keys
  - [ ] `router.test.tsx`: update the placeholder assertion (it currently asserts "Disambiguation — john-smith" — will need to change to whatever DisambiguationView renders)

- [ ] **Task 11 — Run all gates**
  - [ ] `pnpm -r typecheck`, `pnpm -r test`, `pnpm --filter @ancestry-manager/server build`.

## Dev Notes

### What this story is, exactly

Disambiguation surfaces accidental name collisions before they become accidental merges. The PRD's FR24 ("create Disambiguation pages for entities sharing common names") is satisfied by an auto-generated read view + lightweight curation actions (mark different / mark candidate). It's deliberately *NOT* a merge tool — Epic 10's audit-trail-protected merge owns that.

### Critical patterns to follow

1. **Top-10 Rule 1 — single-write-path.** Both relation-marking actions go through staged writes.
2. **Top-10 Rule 4 — snake_case at data boundaries.** `entity_id_a`, `entity_id_b`, `dnd_pair_ids`, `candidate_merge_with`.
3. **`slugifyDisplayName` lives in `core`** so server and web stay bit-identical. If they drift, the disambiguation page renders empty when the user navigates from a Person link.
4. **Idempotency.** Marking the same pair twice is a no-op (return original request_id). Top-10 Rule 8.

### Files to UPDATE

- `packages/schema/spec/json-schema/person.schema.json` — add `dnd_pair_ids[]`, `candidate_merge_with[]`
- `packages/web/src/routes/disambiguation.tsx` — replace placeholder
- `packages/web/src/router.test.tsx` — update placeholder assertion
- `packages/web/src/api/entities.ts` — add `queryBySlug`, `markDisambiguationRelation`
- `packages/web/src/features/person/types.ts` — extend PersonFrontmatter
- `packages/web/src/features/person/PersonView.tsx` — add "View people with this name" link (Task 8)
- `packages/server/src/routes/query.ts` — accept `slug` filter
- `packages/server/src/operations/index.ts` — register `markDisambiguationRelationOperation`
- `packages/server/src/routes/register.ts` — register route
- `packages/server/src/server.integration.test.ts` — bump tool count

### Files to CREATE

- `packages/core/src/slug.ts` (+ test)
- `packages/server/src/operations/mark-disambiguation-relation.ts`
- `packages/server/src/routes/mark-disambiguation-relation.ts`
- `packages/server/src/routes/mark-disambiguation-relation.test.ts`
- `packages/web/src/features/disambiguation/DisambiguationView.tsx` (+ test)
- `packages/web/src/features/disambiguation/DisambiguationActions.tsx` (+ test)
- `packages/web/src/features/disambiguation/use-mark-disambiguation-relation.ts` (+ test)

### What this story does NOT touch

- **No merge.** Marking two Persons as "candidate same" only records the relation. Actual merging is Epic 10 (`merge_entities` op).
- **No cross-type disambiguation.** Only Persons disambiguate (Sources don't share display names in any meaningful way; Places have their own temporal-validity name model via Story 5.1).
- **No fuzzy matching.** Two Persons named "John Smith" and "John Smyth" don't appear on the same disambiguation page — only exact-slug matches. Fuzzy is a post-MVP polish.
- **No batch disambiguation.** One pair at a time.

### Library / framework requirements

- `String.prototype.normalize` (modern browsers + Node — already available).
- No new dependencies.

### Previous-story intelligence

- **Story 5.1 ships an `update_place_metadata` op** with the same architecture (whitelist + apply merge). The pattern transfers; this story's `mark_disambiguation_relation` is a different shape (touches TWO entities atomically) so it's slightly more complex than 5.1's metadata edits.
- **Story 3.5.5** scaffolded the `/disambiguation/:slug` route as a placeholder. This story replaces it.
- **Story 2.3's `formatLifespan`** (`packages/web/src/features/person/format-lifespan.ts`) is reused for the lifespan column.
- **Code-review patches from the prior sprint** apply by analogy: validate at the boundary (P6), reject whitespace (P7), guard double-clicks in any save flow (P5), atomic two-entity writes need a single `withTransaction` like Story 1.6 prescribes.

### Open questions for the dev agent

1. **`mark_disambiguation_relation` shape.** Single op touching two entities, or two ops chained (like the two-step claim flow)? Recommendation: single op + single transaction. Atomic two-entity writes are a well-understood pattern in `core/withTransaction()`; two staged writes would require a batch-id like Epic 7's MCP batch ops, which is more machinery than this needs.
2. **Disambiguation across visibility classifications.** When a private Person and a family-only Person share a name, does the page render both? V0.5 has no visibility enforcement (FR68 is data-model-only); v0.5 page shows both. Document this clearly so the post-MVP visibility rollout doesn't surprise anyone.
3. **`dnd_pair_ids` vs `candidate_merge_with` semantics on re-add.** If a pair was marked `different` and a user later marks them `candidate_same`, does the new relation replace the old? Recommendation: replace, with the new relation's reasoning_note recording the change. Document the merge-semantics in the op's doc-comment.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 5 + Epic 4 sprint creation. Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
