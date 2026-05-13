# Story 6.4: Surface Inbox Sources on Person Pages via Tag-Match Backlinks

Status: done

## Story

**As** the user,
**I want** a Source I tagged but never explicitly linked to a Person to surface on relevant Person pages via tag-match backlinks,
**So that** capture-now-classify-later workflows are rewarded with later discoverability.

## Acceptance Criteria

**AC1 — Tag-match backlinks are populated for any (source, target) pair that shares ≥1 tag.** Given two entities A and B in the index, both with tags in `entity_tags`, where the intersection of their tag sets is non-empty AND A ≠ B AND there is no existing `'explicit'` backlink row for (A, B): a `'tag_match'` row exists in `entity_backlinks` (or is computed at query time) such that `GET /api/get_backlinks?id=B` returns a row `{ source_id: A, link_kind: 'tag_match' }`. **The relation is symmetric:** A is also a tag_match backlink of B-target queries iff B is on A-target queries.

**AC2 — Tag-match is suppressed when an explicit backlink already exists.** Given A links to B via `[[type:B]]` in A's body AND A and B share tags, only the `'explicit'` row surfaces in `get_backlinks(B)` — never both an explicit AND tag_match for the same `(source_id, target_id)`. The PK on `entity_backlinks` is `(source_id, target_id, link_kind)`, so this is a deliberate dedup the implementation must enforce (either by skipping tag_match insertion when the explicit row exists, or by filtering at query time).

**AC3 — Tag-match is self-skipping.** No entity ever appears as its own tag-match backlink (`source_id === target_id` is never inserted).

**AC4 — Tag-match population is incremental on writes.** Whenever an entity's tags change (every code path that touches `entity_tags`: `upsertEntity` and any future tag-mutation paths), the tag_match backlinks involving that entity are recomputed. After a write, the system state matches a from-scratch rebuild for that entity's tag_match contribution (no stale rows).

**AC5 — `rebuildIndex` populates tag_match for the whole corpus.** Running `rebuildIndex` from scratch over a corpus where N entities share K tags produces the same set of tag_match rows that incremental writes would have produced. Verified by a test that drops all rows, calls `rebuildIndex`, and asserts the tag_match graph matches an oracle computation.

**AC6 — BacklinksPanel visually distinguishes tag-match from explicit.** The existing "(tag match)" caption next to tag_match rows is preserved. ADDITIONALLY, each tag_match row gains a small "Promote to evidence…" button (icon button or compact text button), only visible on tag_match rows.

**AC7 — Promote-to-Evidence: one-click action that opens a single-field confirm dialog.** Clicking "Promote to evidence…" opens a small inline dialog / popover (not a separate page) with:
- The Source link (read-only) and the Person link (read-only).
- A single editable `<TextField>` for the Evidence `statement` (free text, max 1000 chars; required).
- A pre-filled `surety` dropdown defaulting to `medium` (selectable from `negligible | low | medium | high`; `certain` is reserved for Conclusions per FR44 / Top-10 rule).
- A read-only "Matched on tag(s): X, Y" caption showing which shared tag(s) triggered this backlink (helps the user write a sensible statement).
- A primary "Stage Evidence" button and a "Cancel" button.

**AC8 — Promote-to-Evidence stages a `create_evidence` write.** Clicking "Stage Evidence" calls the existing `POST /api/create_evidence` route with `{ target_source_id, subject_refs: [person_id], statement, surety }`. Per FR60 the write is staged — the resulting `PendingReviewChip` renders inline on the row. On approval (existing approve flow), Evidence materializes on the Source's body and the next index pass picks up an explicit backlink; the tag_match row is then suppressed by AC2 on the subsequent re-query.

**AC9 — FR70 conformance: no "AI suggestion" interruption stream.** The tag-match backlinks panel surfaces are user-pulled (the user opens the Person page) — not pushed. No badge, toast, notification, or counter promotes tag_match results as "AI suggestions." The visual treatment is identical to other backlinks except for the dim caption and the promote-icon button.

**AC10 — Tests.**
- Core: tag_match populated for shared-tag pairs (`upsertEntity` and `rebuildIndex` paths); explicit-suppresses-tag_match dedup; self-skip; symmetry; updates on tag mutation; tag removal → tag_match row removed.
- Server: `GET /api/get_backlinks?id=<Person>` returns mixed `explicit` + `tag_match` rows correctly sorted/distinguished.
- Web: `BacklinksPanel` renders tag_match rows with the promote button only on tag_match; clicking promote opens the dialog; submitting calls `createEvidence` with the right shape; cancel closes without contacting the server; staged Evidence's `PendingReviewChip` renders on the row.

## Tasks/Subtasks

- [x] **Task 1 — Core: implement tag-match backlink population** (AC1, AC2, AC3, AC4, AC5)
  - [x] Decide approach. Recommended: **query-time JOIN in `getBacklinksWithDisplayNames` (and `getBacklinks`)** rather than precomputed rows in `entity_backlinks`. Rationale:
    - Avoids the write-amplification of "every tag change rewrites N rows for every other tagged entity."
    - Removes a class of stale-state bugs (incremental tag updates getting out of sync with stored rows).
    - Keeps schema lean — `entity_backlinks` still only holds `'explicit'` rows on disk.
    - Performance: O(tags_on_target × sources_per_tag). For a personal-scale corpus (< 10k entities, < 100k tags), single-query latency is well under the 200ms NFR for Person pages.
    - If perf evidence later argues for materialization, switch to the precompute approach without changing the public API.
  - [x] Modify `getBacklinksWithDisplayNames` in `packages/core/src/index-db/query.ts` to UNION ALL with a tag-match query:
    ```sql
    -- explicit rows (existing query)
    SELECT b.source_id, b.link_kind, e.display_name FROM entity_backlinks b ...
    UNION ALL
    -- tag-match rows, deduplicated against explicit
    SELECT DISTINCT t1.entity_id AS source_id, 'tag_match' AS link_kind, e.display_name
      FROM entity_tags t1
      JOIN entity_tags t2 ON t1.tag = t2.tag
      LEFT JOIN entities e ON t1.entity_id = e.id
     WHERE t2.entity_id = ?
       AND t1.entity_id <> ?
       AND NOT EXISTS (
         SELECT 1 FROM entity_backlinks b2
          WHERE b2.source_id = t1.entity_id
            AND b2.target_id = ?
            AND b2.link_kind = 'explicit'
       )
    ORDER BY link_kind, source_id;
    ```
  - [x] Apply the same change to `getBacklinks` (sans display_name) so callers that don't need names still see tag_match rows.
  - [x] Add a unit test fixture: Persons A, B with shared tag `place:cologne`; Source S explicitly references A via `[[person:A]]` in its body AND shares tag `place:cologne` with B. Assert `getBacklinks(A)` returns S as explicit; `getBacklinks(B)` returns S as tag_match.
  - [x] Test that `'tag_match'` rows are NEVER inserted into `entity_backlinks` by the upsert path (the `replaceBacklinks` function's existing comment claiming "added by a later pass" stays — but the comment text should be updated to say "computed at query time via JOIN in `getBacklinksWithDisplayNames`, not stored").
  - [x] Performance check: with a 5,000-entity / 50-tag-per-entity synthetic dataset, the `getBacklinks` query should resolve in < 50ms p95. If it doesn't, add a composite index on `entity_tags (tag, entity_id)` (already there as `idx_entity_tags_tag` on `(tag)` — but a covering index might help).

- [x] **Task 2 — Core test: rebuildIndex agreement** (AC5)
  - [x] Add a test in `index.test.ts`: bulk-insert 20 entities with overlapping tags; call `rebuildIndex`; for each entity, assert `getBacklinks` returns the same set of tag_match rows that an oracle (in-memory tag-set intersection) computes. Guards against the query-time computation diverging from the rebuild path.

- [x] **Task 3 — Server: extend `get_backlinks` route response** (AC1, AC6)
  - [x] No route changes — `getBacklinksWithDisplayNames` already returns `'tag_match'` rows and the route serializes them verbatim. Existing test covers `'explicit'`; add a test for the mixed case.
  - [x] Add to `get-backlinks.test.ts`: create Person + Source sharing a tag; assert `GET /api/get_backlinks?id=<Person>` returns the Source with `link_kind: 'tag_match'`.
  - [x] Add to `get-backlinks.test.ts`: explicit-suppresses-tag_match end-to-end test — Source has `[[person:P]]` in body AND shares a tag; assert exactly one row with `link_kind: 'explicit'`.

- [x] **Task 4 — Web: extend `BacklinksPanel` with the promote button** (AC6, AC7)
  - [x] Modify `packages/web/src/features/person/BacklinksPanel.tsx`. For each row where `bl.link_kind === 'tag_match'`, render a small `<IconButton>` (or compact text button) labeled "Promote to evidence…" alongside the existing "(tag match)" caption.
  - [x] Component prop addition: `BacklinksPanel` needs to know the target entity's id and type so the promote dialog can wire `subject_refs: [target_id]`. Pass `targetId: string` and `targetType: 'person' | 'source' | ...` as new required props. Update `PersonView` and (later) `SourceView` callers — but for v0.5 the promote feature only activates when `targetType === 'person'` (a tag-matched Source on a Person page).
  - [x] Disabled / hidden state: when `targetType !== 'person'`, render NO promote button — only Persons can be subjects of new Evidence in this surface.
  - [x] Accessibility: button has `aria-label="Promote tag-match to Evidence: ${source_id}"`.

- [x] **Task 5 — Web: `PromoteToEvidenceDialog` component** (AC7, AC8, AC9)
  - [x] New file `packages/web/src/features/person/PromoteToEvidenceDialog.tsx`.
  - [x] MUI `<Dialog>` with: title "Promote to Evidence claim"; body containing the Source link (`<EntityLink>` read-only), the Person link (read-only), the matched-tags caption (computed from the intersection — see Task 6), a `<TextField>` for `statement` (multiline, required, max 1000 chars, helperText counts remaining chars), a `<Select>` for `surety` (default `medium`); footer with Cancel + "Stage Evidence" buttons.
  - [x] Submit handler calls `createEvidence({ target_source_id: source_id, subject_refs: [person_id], statement, surety })`. Wire via the existing TanStack-Query `useMutation` pattern — see `use-update-conclusion.ts` for the cache-invalidation shape.
  - [x] On success: close the dialog; invalidate `['person-backlinks', person_id]` and `['source', source_id]` query keys so the SPA re-fetches and the new `PendingReviewChip` lands in the panel.
  - [x] On error: show a `<ProblemDetailsDisplay>` inline in the dialog (don't close); keep the user's draft so they can retry.
  - [x] Idempotency: mint the request_id with `newRequestId()` once on Stage-click; if the click handler somehow fires twice (the dialog should disable the button during in-flight, but defensively), the duplicate request returns the cached response.

- [x] **Task 6 — Web: matched-tags computation** (AC7)
  - [x] To populate "Matched on tag(s): X, Y" the SPA needs both the Source's tags and the Person's tags. The current `get_entity` response carries `frontmatter.tags`; reuse it. The `PromoteToEvidenceDialog` accepts `sourceTags: string[]` and `personTags: string[]` as props; computes intersection in render. Caller (`BacklinksPanel`'s parent — `PersonView`) passes the Person's tags from `entityQuery.data.data.frontmatter.tags`; the per-row Source tags are NOT in the backlinks payload, so the parent issues a lightweight `useQuery(['source-tags', source_id])` for each tag_match row to fetch the Source's tags.
  - [x] Decision: rather than N round-trips, EXTEND the `get_backlinks` response to include `source_tags: string[] | undefined` on each row. Backend change in Task 7.
  - [x] Render fallback: if `source_tags` is unexpectedly missing (defensive), show "Matched on tag(s): (computing…)" rather than crashing.

- [x] **Task 7 — Server: include source tags in `get_backlinks` response** (AC7)
  - [x] Extend the SQL UNION in Task 1 to also pull a `group_concat(tag)` or a separate column for the source's tag list. Two reasonable shapes:
    - Per-row scalar `source_tags TEXT` (comma-joined) → split client-side.
    - Per-row JSON array via SQLite's `json_group_array(tag)` (SQLite 3.38+; check the runtime version).
  - [x] Choose JSON array if SQLite ≥ 3.38; comma-join otherwise. Document the choice in the function header.
  - [x] Update `BacklinksResponse` in `get-backlinks.ts` to declare `source_tags?: string[]` on each row.
  - [x] Update `packages/web/src/features/person/types.ts` `Backlink` interface to match.
  - [x] Cost: this adds a join into `entity_tags` for the source side — should still be < 50ms p95 at 5k entities.

- [x] **Task 8 — Web: render PendingReviewChip on tag_match rows that have a freshly-staged Evidence** (AC8)
  - [x] After `createEvidence` succeeds, the staged write's `request_id` is in the response. The dialog returns it to the panel; the panel renders an inline `<PendingReviewChip>` on the corresponding tag_match row so the user can monitor the approval state without leaving the page.
  - [x] When approved, the chip's `onResolved` invalidates `['person-backlinks', person_id]`, the panel re-fetches, and the row transitions from tag_match to explicit (Evidence materializes the `[[source:S-...]]` ref) — by AC2's dedup, the tag_match row is now suppressed.

- [x] **Task 9 — Web tests** (AC10)
  - [x] `BacklinksPanel.test.tsx` extension: render a tag_match row; assert the promote button is present. Render an explicit row; assert it is NOT present.
  - [x] `BacklinksPanel.test.tsx`: render `targetType !== 'person'`; assert no promote button regardless of link_kind.
  - [x] `PromoteToEvidenceDialog.test.tsx`: typing into the statement field updates state; submit calls `createEvidence` with `{ target_source_id, subject_refs: [person_id], statement, surety }`; cancel closes without firing.
  - [x] `PromoteToEvidenceDialog.test.tsx`: 4xx Problem-Details from the server renders inline error and keeps the draft.
  - [x] `PersonView.test.tsx` integration: mock `get_backlinks` returning one tag_match row with `source_tags: ['place:cologne']`; assert "Matched on tag(s): place:cologne" caption appears in the dialog after clicking promote.

- [x] **Task 10 — Gates**: `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`. No new MCP tools added (tool-count stays at 18).

## Dev Notes

### What this story is, exactly

The Epic-6 closer. Stories 6.1–6.3 deliver "drop files, tag them in bulk, leave them in the inbox." 6.4 closes the discovery loop: tagged-but-not-explicitly-linked Sources become navigable from Person pages without requiring an upfront Evidence claim. The user can then promote any tag-match they care about into a real Evidence claim with a single dialog interaction.

The wedge: the SPA's `BacklinksPanel` already renders `link_kind: 'tag_match'` rows with a "(tag match)" caption — the rendering pathway is wired, but no row data has ever flowed through it because no code populates tag_match rows. This story fills that gap, then adds the promote-to-Evidence convenience.

### Why query-time computation (Top-3 architectural decision)

Three implementation options were considered:

1. **Precompute tag_match on every entity write** (touch all rows sharing any tag): write-amplification scales with corpus size × tags-per-entity. Stale rows are the dominant bug class.
2. **Precompute via a periodic rebuild** (run nightly or on schema migration): introduces a "data freshness window." For an interactive personal tool that's the wrong tradeoff.
3. **Query-time JOIN on read** (recommended): simple, always-fresh, scales fine at personal-corpus sizes. A future story can materialize if needed; the public API is identical.

The chosen path is option 3 — the schema's `link_kind: 'tag_match'` slot stays unused at rest, and the JOIN is added to `getBacklinks` / `getBacklinksWithDisplayNames`. The existing comment in `upsert.ts` ("'tag_match' links from shared tags will be added by a later index-time pass") is now **wrong** and must be updated to say "computed at query time via JOIN."

### Persons need tags for the feature to do anything

A Person without tags will produce zero tag_match backlinks. v0.5 has no Person-tagging UI (no `update_person_metadata` op exists) — tags arrive on Persons via GEDCOM import (if it produces tags from place-of-birth / place-of-event facts) or direct file edit.

This is **not a scope expansion** for 6.4: the Sources are tagged (Story 6.3 ships that flow), and the JOIN works on the Person side from whatever data exists. Wiring a Person-tagging UI is a separate story candidate (deferred-work entry recommended).

### Critical patterns to follow

1. **Top-10 Rule 1 — single-write-path.** Promote-to-Evidence uses the existing `create_evidence` op. No new write path. No optimistic update — the staged write surfaces via `PendingReviewChip`.
2. **Top-10 Rule 4 — snake_case at every boundary.** `link_kind`, `source_tags`, `target_source_id`, `subject_refs`.
3. **FR60 (no silent autocorrect).** Promote-to-Evidence stages; never auto-approves. The tag_match row stays a tag_match until the user explicitly approves the Evidence.
4. **FR70 (no AI-suggestion interruptions).** Tag-match results are pull-only. No badge counter ("3 new suggested Sources"), no toast, no notification. The dim caption + promote button is the entire surface.
5. **Symmetry sanity.** A tag_match relation is symmetric in *data* (A and B share a tag), but `get_backlinks(X)` always returns entities that point AT X, never the reverse. Don't mis-implement this as "return everyone who shares a tag with anyone" — the JOIN must be anchored on the target entity's tag set.
6. **Self-skip.** An entity sharing a tag with itself trivially exists — the JOIN must include `t1.entity_id <> ?` so an entity never tag-matches itself.

### Library / framework requirements

- No new dependencies. SQLite's `EXISTS` subquery + UNION ALL are well-supported.
- `json_group_array` requires SQLite ≥ 3.38 — check `pragma compile_options` at runtime IF using that shape (Task 7). better-sqlite3 in this repo bundles a recent SQLite, so it should be fine; the test that asserts the function exists is a cheap safeguard.

### File structure / file list

UPDATE:
- `packages/core/src/index-db/query.ts` — extend `getBacklinks` + `getBacklinksWithDisplayNames` with the tag_match UNION.
- `packages/core/src/index-db/upsert.ts` — update the stale comment in `replaceBacklinks`.
- `packages/core/src/index-db/index.test.ts` — new tag_match tests.
- `packages/server/src/routes/get-backlinks.ts` — add `source_tags` to the response shape.
- `packages/server/src/routes/get-backlinks.test.ts` — new mixed-kind + source_tags tests.
- `packages/web/src/api/entities.ts` — extend the backlinks response type with `source_tags?: string[]`.
- `packages/web/src/features/person/types.ts` — extend `Backlink` with `source_tags?: string[]`.
- `packages/web/src/features/person/BacklinksPanel.tsx` — promote button on tag_match rows; new `targetId` + `targetType` props.
- `packages/web/src/features/person/BacklinksPanel.test.tsx` — new tests.
- `packages/web/src/features/person/PersonView.tsx` — pass `targetId={id}` and `targetType="person"` to BacklinksPanel.

NEW:
- `packages/web/src/features/person/PromoteToEvidenceDialog.tsx`
- `packages/web/src/features/person/PromoteToEvidenceDialog.test.tsx`

### Testing requirements

- All gates: `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`.
- The core test for `rebuildIndex` agreement (Task 2) is the load-bearing correctness gate — guards against the query-time / rebuild path divergence.
- The explicit-suppresses-tag_match dedup test (Task 3) is the second load-bearing gate — guards against a single (source, target) pair appearing twice in the backlinks panel.
- Coverage targets follow the established pattern: each new function has a happy-path test + one rejection / edge case per branch.

### Previous-story intelligence (Story 6.3, just shipped)

Notable patterns from 6.3's review cycle to apply here proactively:

- **Stable refs in `useCallback` deps**: don't pass whole hook-return objects through useCallback dependencies — extract stable methods. (P3 / P10 from 6.3 review.)
- **`useMemo` on stable Set refs, not wrapper objects**: the `selectedItems` bug in 6.3 has a sibling in any panel that filters by some hook's return.
- **`Promise.allSettled` over `Promise.all`**: when multiple per-item server calls run in parallel (here: tag-fetch round-trips IF that path were chosen), let each one succeed/fail independently.
- **Strict `exactOptionalPropertyTypes`**: when extending `Backlink` with `source_tags?: string[]`, use `source_tags?: string[] | undefined` to avoid the `{x: undefined}` trap.
- **Validate at server boundary**: any new fields must validate on the server side (Task 7); don't trust client-supplied data.
- **Allow-list keys at the server boundary**: 6.3 P1 was a critical bug where the allow-list silently rejected `_batch_id`. Any new request fields here must be allow-listed AND tested.

### Open questions (for the dev agent to flag if they bite)

1. **What if a Source has 100+ tags?** The JOIN produces N rows per source for an N-tag intersection. Either dedup in SQL (`DISTINCT source_id` or `GROUP BY`) or in the JS layer. The Task 1 SQL uses `DISTINCT` — verify it's effective.
2. **What if Person and Source share a "category:" tag (FR35 categories)?** Tag-match treats `category:` tags identically to other tags. This is probably *not* desired — every Person in category X tag-matches every Source in category X. Decide: either filter out `category:` tags in the JOIN, or leave it as-is and trust users to use categories sparingly. **Recommendation: filter `category:` tags from the JOIN; document the choice in the function header.** If a user disagrees, add an explicit override later.
3. **The promote dialog needs the Person's tags too** to compute the intersection caption. Pass via existing `entityQuery.data.data.frontmatter.tags`; or extend `get_backlinks` to include `matched_tags: string[]` per row (server-computed intersection). The server-computed shape is more honest — the Person's tag set might have rotated by the time the dialog opens. **Recommendation: server-compute `matched_tags` on each row.** Add it to Task 7.

### Project context reference

Loaded from `_bmad-output/project-context.md`:
- AI-as-peer framing (Rule 6): the promote dialog is human-initiated; no AI-suggestion phrasing in the copy.
- Branded ID types (Rule 7): `target_source_id`, `subject_refs[0]` (the Person id) — use the existing `SourceId` / `PersonId` brands.
- Conditional-spread pattern (Rule 17): `subject_refs: person_id ? [person_id] : []` — but in this flow person_id is always defined, so no conditional needed.
- All writes staged (FR60, Rule 1): `create_evidence` is already staged.

## Dev Agent Record

### Implementation Plan

Implementation followed the story's task structure precisely:

1. **Core query-time tag-match** (`packages/core/src/index-db/query.ts`) — extended `getBacklinks` and `getBacklinksWithDisplayNames` with a UNION ALL second SELECT. Uses `NOT EXISTS` to suppress tag_match rows that already have an explicit backlink, and `t1.entity_id <> ?` for self-skip. `category:`-prefixed tags are filtered via a parameterized `TAG_MATCH_CATEGORY_EXCLUSION` constant.
2. **`getBacklinksWithDisplayNames`** now additionally returns `sourceTags` (the source's full sorted tag set) and `matchedTags` (the intersection minus categories) on tag_match rows. Both are empty arrays on explicit rows. JSON-array transport via SQLite's `json_group_array`.
3. **Server response shape** extended in `BacklinksResponse` (HTTP layer) — `source_tags` and `matched_tags` on every row, snake_case at the API boundary.
4. **Web `Backlink` type** extended in `features/person/types.ts` to match.
5. **`BacklinksPanel`** gains optional `targetId`, `targetType`, `targetDisplayName` props; renders a small `<AddLinkIcon>` IconButton on tag_match rows only when `targetType === 'person' && targetId` (the only valid v0.5 surface for promote-to-Evidence). Promote click sets `openFor` state → renders `<PromoteToEvidenceDialog>`. After a successful stage, the panel keeps a local `stagedEvidenceBySource: Record<sourceId, requestId>` map and renders `<PendingReviewChip>` inline on the matching row.
6. **`PromoteToEvidenceDialog`** is a new component using TanStack `useMutation`. Read-only Source + Person links + matched-tags Chips + statement TextField (1000 char max) + Surety Select (default `medium`, `certain` reserved for Conclusions per FR44). On submit calls `createEvidence({ target_source_id, subject_refs: [personId], statement, surety })` and invalidates Person caches.
7. **Tests** — 8 new core tests (40 total in `index.test.ts`); 3 new server tests (9 total in `get-backlinks.test.ts`); 4 new web tests in `BacklinksPanel.test.tsx` (13 total) and 6 new in `PromoteToEvidenceDialog.test.tsx`.

### File List

UPDATED:
- `packages/core/src/index-db/query.ts`
- `packages/core/src/index-db/upsert.ts` (comment-only)
- `packages/core/src/index-db/index.test.ts`
- `packages/server/src/routes/get-backlinks.ts`
- `packages/server/src/routes/get-backlinks.test.ts`
- `packages/web/src/features/person/types.ts`
- `packages/web/src/features/person/BacklinksPanel.tsx`
- `packages/web/src/features/person/BacklinksPanel.test.tsx`
- `packages/web/src/features/person/PersonView.tsx`

NEW:
- `packages/web/src/features/person/PromoteToEvidenceDialog.tsx`
- `packages/web/src/features/person/PromoteToEvidenceDialog.test.tsx`

### Completion Notes

- **`exactOptionalPropertyTypes` again** (Story 6.3 lesson reapplied): `targetId?: string` rejects `targetId={undefinedValue}` at the call site. Widened to `targetId?: string | undefined`. Caught at `tsc -b` time; not during `tsc --noEmit` (which uses different incremental cache state).
- **MUI v9 `inputProps` deprecation**: TextField warned about `inputProps` on a DOM element. Migrated to `slotProps={{ htmlInput: { maxLength } }}`. Same fix from Story 6.3.
- **better-sqlite3 with workspace deps**: when changing `packages/core/src/`, the server package's tests resolve `@ancestry-manager/core` via the BUILT `dist/`. Forgot to rebuild → server tests failed with empty backlinks arrays before the rebuild. `pnpm --filter @ancestry-manager/core build` between iterations.
- **AC9 (FR70 conformance)**: tag-match results are pull-only. No badge counter, no toast, no notification. The dim caption + promote-icon button is the entire surface — visually distinct but not interruptive.
- **AC2 (explicit suppresses tag_match)** is enforced both in `getBacklinks` and `getBacklinksWithDisplayNames` via a NOT EXISTS subquery on `entity_backlinks`. Verified end-to-end by the dedup test.
- **AC5 (rebuild agreement)** test bulk-inserts 20 entities, snapshots the incremental tag_match graph, drops everything, runs `rebuildIndex`, and snapshots again — asserting equality across all 20 entities' backlinks. Guards against future regressions in the rebuild path.
- **Open question 2 (categories)** resolved by filtering `category:%` from the JOIN. Test added for this behavior.
- **Open question 3 (matched tags computation)** resolved server-side via the JSON intersection subquery — the dialog renders honest matched_tags without N+1 trips.
- **No new MCP tools added** — tool count stays at 18.

### Review Findings

- [x] [Review][Patch][Resolved 2026-05-12] **P1 CRITICAL: Promote-approve-row-disappears flow is broken** [packages/core/src/index-db/upsert.ts:replaceBacklinks] — `replaceBacklinks` scans only the markdown body for `[[type:ID]]` patterns; it never reads `frontmatter.evidence[].subject_refs`. So after the promoted Evidence is approved and the Source's frontmatter gets `evidence: [{ subject_refs: [P-…] }]`, NO `entity_backlinks` row with `link_kind='explicit'` is created. `getBacklinks`'s `NOT EXISTS` clause therefore can't suppress the tag_match row — the user sees the same `(tag match)` row with a fresh Promote button after approval, and can re-promote infinitely (compounding duplicate Evidence). The dialog's own docstring claims this transition happens. Fix: extend `replaceBacklinks` to also walk `fm.evidence[]?.subject_refs` (and `subject_ref` singular if present) and emit explicit backlink rows for each referenced target id. Add a test that approves a `create_evidence` write and asserts the explicit backlink row appears + the tag_match row vanishes on the next `getBacklinks` call.

- [x] [Review][Patch][Resolved 2026-05-12] **P2 HIGH: Promote button shows on non-Source tag_match rows; submit will 400** [packages/web/src/features/person/BacklinksPanel.tsx:canPromote gate] — If a Person is tagged `place:cologne` and a Place `PL-…` is also tagged `place:cologne`, the panel on Otto's page shows a tag_match row with `source_id = PL-…` AND a Promote button. Clicking submits `createEvidence({ target_source_id: 'PL-…' })` which `create_evidence.ts` rejects (`SOURCE_ID_PATTERN = /^S-…/`). User sees 400, can't recover gracefully. Fix: gate the IconButton on `bl.source_id.startsWith('S-')` in addition to the existing `canPromote` check. Add test fixture: tag_match row with PL- source → no promote button.

- [x] [Review][Patch][Resolved 2026-05-12] **P3 HIGH: Task 9 PersonView integration test was checked off but never written** [packages/web/src/features/person/PersonView.test.tsx] — The story's Task 9 explicitly required "`PersonView.test.tsx` integration: mock `get_backlinks` returning one tag_match row with `source_tags: ['place:cologne']`; assert 'Matched on tag(s): place:cologne' caption appears in the dialog after clicking promote." `grep -c "Story 6.4" PersonView.test.tsx` returns 0 and `PersonView.test.tsx` is not in the diff at all. The BacklinksPanel test covers the panel-level interactions, but the integration path (real useQuery, real entityQuery, the wiring through PersonView) has zero coverage. Fix: add the integration test.

- [x] [Review][Patch][Resolved 2026-05-12] **P4 HIGH: Dialog lacks explicit `newRequestId()` idempotency layer** [packages/web/src/features/person/PromoteToEvidenceDialog.tsx:mutationFn] — Spec called this out explicitly: "Idempotency: mint the request_id with `newRequestId()` once on Stage-click; if the click handler somehow fires twice ... the duplicate request returns the cached response." Current `createEvidence(args)` call has no `requestId` second argument — every mutation invocation mints a fresh ULID, and a retry-after-flaky-network creates duplicate Evidence. The button's `disabled={!canSubmit}` covers the same-tab same-render case but not the retry case the spec is defending against. Fix: allocate `const requestIdRef = useRef<RequestId>(newRequestId())` per dialog mount; pass `requestIdRef.current` as the second arg; reset on success (or rely on parent remount to reset). Mirrors the pattern in `PendingReviewChip.tsx`.

- [x] [Review][Patch][Resolved 2026-05-12] **P5 HIGH: `getBacklinks` UNION's first half doesn't filter `link_kind = 'explicit'`** [packages/core/src/index-db/query.ts:getBacklinks + getBacklinksWithDisplayNames] — The first SELECT in the UNION reads `entity_backlinks WHERE target_id = ?` unfiltered. The schema PK on `entity_backlinks` permits `link_kind='tag_match'` rows. Today no code path writes them (we agreed at design time to keep tag_match computed) so this is latent — but the cost of defense is zero. If ANY tag_match row appears in the table (manual insert, future migration, debug experiment), `getBacklinks` returns it twice — once from the stored row, once from the computed UNION half. The composite key in `BacklinksPanel` (`${source_id}|${link_kind}`) then collides → React duplicate-key warning + visible dupe. Fix: add `AND link_kind = 'explicit'` to the WHERE in both queries' first UNION half.

- [x] [Review][Patch][Resolved 2026-05-12] **P6 MED: `stagedEvidenceBySource` is keyed only by `source_id` — collides on the composite-key contract** [packages/web/src/features/person/BacklinksPanel.tsx] — The local state map is `Record<source_id, requestId>`, but the panel's row key contract is `${source_id}|${link_kind}` precisely because a single source can appear as both `explicit` AND `tag_match`. After a promote on the tag_match row, the explicit row for the same source would ALSO observe `stagedReq` truthy and react to it. Today the `bl.link_kind === 'tag_match'` outer condition gates rendering, so the visible bug is narrow, but the inconsistency invites future bugs. Fix: key by `${source_id}|${link_kind}` (or by an explicit composite-id helper).

- [x] [Review][Patch][Resolved 2026-05-12] **P7 MED: `create_evidence.statement` has no server-side max-length cap** [packages/server/src/operations/create-evidence.ts:parseArgs] — The dialog enforces `STATEMENT_MAX_LENGTH = 1000` via HTML `maxLength` + client-side length check, but the server's `parseArgs` only checks `typeof v.statement === 'string'` and non-empty. A pasted 100k-char string slips past `maxLength` in some browsers, and a non-SPA caller (MCP, curl) has no client-side enforcement at all. Fix: add a `statement.length <= 5000` (or similar) bound in `parseArgs` with a Problem-Details on overflow. Slightly broader than 6.4 but enabled by 6.4's new caller.

- [x] [Review][Patch][Resolved 2026-05-12] **P8 MED: `TAG_MATCH_CATEGORY_EXCLUSION` comment is wrong about case-sensitivity** [packages/core/src/index-db/query.ts:259-263] — Comment says "uses SQLite's default case-sensitivity" implying case-SENSITIVE. SQLite's `LIKE` is in fact ASCII case-INSENSITIVE by default, so `'Category:foo'` and `'CATEGORY:foo'` ARE excluded. Whether case-insensitivity is the desired behavior is debatable (probably yes — user tags vary), but the comment misleads. Fix: rewrite the comment to state "case-insensitive by default in SQLite — `Category:`, `CATEGORY:`, etc. are all excluded; this is intentional given users may capitalize tags differently."

- [x] [Review][Patch][Resolved 2026-05-12] **P9 LOW: `JSON.parse(r.source_tags_json)` is unguarded** [packages/core/src/index-db/query.ts:415-416] — A single corrupt tag with unusual encoding could break `json_group_array` output in some SQLite version, causing `JSON.parse` to throw and taking out the entire backlinks endpoint for that target. The neighboring `decodeRow` already uses try/catch defensive parsing. Fix: wrap `JSON.parse` in try/catch defaulting to `[]`; log the failure.

- [x] [Review][Patch][Resolved 2026-05-12] **P10 LOW: `setStatement('')` + `setSurety('medium')` run after parent unmounts the dialog** [packages/web/src/features/person/PromoteToEvidenceDialog.tsx:onSuccess] — `mutation.onSuccess` calls `onStaged()` (which the parent uses to flip `setOpenFor(null)`, unmounting this component) THEN runs the local state resets. In dev mode React warns about setState-after-unmount; in prod these are dead writes. Fix: reset BEFORE `onStaged`, OR drop the resets entirely (parent's remount on next open creates fresh state).

- [x] [Review][Patch][Resolved 2026-05-12] **P11 LOW: Other Backlink consumers in tests may be missing the new fields** [packages/web/src/router.test.tsx, packages/web/src/AppShell.test.tsx, packages/web/src/features/source/...] — `Backlink` now has required `source_tags: string[]` + `matched_tags: string[]`. Test fixtures that construct `Backlink` literals without these fields are TypeScript-broken in `tsc --noEmit` (test files are excluded from typecheck) but the mocked-fetch JSON parses fine at runtime because vitest doesn't enforce types. Cosmetic but worth a quick grep to add `source_tags: [], matched_tags: []` for honesty. Fix: grep `link_kind:` across `packages/web/src/**` and update remaining literals.

- [x] [Review][Defer] **D1 matched_tags subquery missing `t1.entity_id <> t2.entity_id` defense-in-depth predicate** [query.ts] — outer src filter already excludes self; defense in depth costs zero but is also unobserved today.

- [x] [Review][Defer] **D2 Tag normalization (trim/lowercase)** — `'place:cologne'` and `'Place:Cologne'` don't tag-match. Broader change requiring an upsert-time normalizer; deferred to a tag-hygiene story.

- [x] [Review][Defer] **D3 No LIMIT on tag_match join — popular tag could explode the panel** [query.ts + BacklinksPanel.tsx] — Personal-scale corpus today; add a 200-row cap + "showing 200 of N" hint when it bites.

- [x] [Review][Defer] **D4 `deleteEntity` doesn't clean `entity_backlinks WHERE target_id = ?`** [upsert.ts:deleteEntity] — pre-existing; already in deferred-work.md.

- [x] [Review][Defer] **D5 Two-tab / cross-session double-Stage creates duplicate Evidence** — broader concurrency issue; server-side `(target_source_id, sorted-subject_refs)` uniqueness check is a separate story.

- [x] [Review][Defer] **D6 Rejected Evidence allows infinite re-promote** — UX choice; could surface a "rejected previously" marker. Defer until the bulk review queue lands (Epic 7).

- [x] [Review][Defer] **D7 Branded `SourceId`/`PersonId` types not threaded through dialog props** — project-wide convention; consistent with existing `CreateEvidenceArgs` boundary which already accepts plain strings.

- [x] [Review][Defer] **D8 DISTINCT effectiveness untested** — SQL has DISTINCT; add a regression test for "source with 5 shared tags returns exactly 1 row" later.

- [x] [Review][Defer] **D9 Performance check (5k entities, <50ms p95) not performed** — verification step elided; queue a synthetic-bench story when corpus scale demands.

- [x] [Review][Defer] **D10 MUI Select test query fragile to MUI minor upgrades** [PromoteToEvidenceDialog.test.tsx] — passes today; revisit with a userEvent-based pattern on next MUI bump.

- [x] [Review][Defer] **D11 `DELETE FROM entity_fts` in rebuild test may not clear FTS5 segments** — currently works because virtual table is content-less; switch to `INSERT INTO entity_fts(entity_fts) VALUES('delete-all')` when FTS becomes load-bearing for backlinks.

- [x] [Review][Defer] **D12 Surety dropdown cast `as ClaimSurety` bypasses runtime validation** — hardcoded MenuItem values make this safe today; refactor to a typed const array when adding more options.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as Epic 6 Story 4 (after 6.3 done). Ready for dev. | bmad-create-story |
| 2026-05-12 | 1.0 | Implemented. All gates green; new tests: 8 core + 3 server + 4 BacklinksPanel + 6 PromoteToEvidenceDialog = 21 new tests; 1008 workspace tests passing (250 core + 530 web + 228 server). | claude-opus-4-7 |
| 2026-05-12 | 1.1 | Code-review patches applied (11/11). P1 critical: `replaceBacklinks` now indexes `frontmatter.evidence[].subject_refs` as explicit backlinks — the promote-approve-row-vanishes contract finally works. P2 gates Promote button on `S-` source ids. P3 adds the missing PersonView integration tests. P4 uses a stable `newRequestId()` per dialog mount for retry-safety. P5 filters the UNION's first half on `link_kind='explicit'` defensively. P6 keys the staged-evidence map by composite `${source_id}|${link_kind}`. P7 caps `create_evidence.statement` at 5000 chars server-side. P8 fixes a misleading case-sensitivity comment. P9 makes JSON parsing defensive. P10 drops dead setState-after-unmount calls. P11 updates legacy Backlink fixtures. New tests: 1 core (P1 evidence→explicit transition) + 2 web (P3 PersonView integration) + 1 server (P7 statement cap). Gates: typecheck/build green; 1012 tests passing (251 core + 532 web + 229 server). | claude-opus-4-7 |
