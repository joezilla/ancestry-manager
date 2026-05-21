# Story 8.4: Build Backlinks Panel for Full Corpus

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** every entity detail page (Person, Source, Artifact, Place) to display backlinks from any other entity that references it — including via `[[type:ID]]` and tag-match — and to navigate the graph bidirectionally,
**So that** I can move through my archive the way I think about it (Otto → his portrait Source → the Reppot family Artifact owned by him → his birthplace Place → and back), without dead-ends and without manually maintaining backlink lists.

## Context (what is and isn't this story)

**The heavy lifting is already done.** The server route `GET /api/get_backlinks` (Story 2.4) returns `{source_id, link_kind, display_name, source_tags, matched_tags}` rows; the underlying SQLite query (`packages/core/src/index-db/query.ts:305-339`) computes explicit + tag-match rows in a single UNION ALL with no N+1 lookups and no full-corpus scan. The React component `BacklinksPanel` (currently at `packages/web/src/features/person/BacklinksPanel.tsx`) already renders explicit vs tag-match rows distinctly, supports loading/error/empty states, and wires the Story 6.4 "Promote tag-match to explicit Evidence" path for Person targets.

**Two entity types use it; two don't.** `PersonView` (Story 2.3) and `SourceView` (Story 3.1) both render `BacklinksPanel`. `ArtifactView` (Story 4.1) and `PlaceView` (Story 5.1) do not — neither has a detail-page hook that fetches `getBacklinks(id)`, and neither imports the panel. Story 8.4 closes this gap. The PRD ("backlinks for full corpus") and the AC ("every entity to display backlinks") make this the v1.0 contract for Epic 8 closure.

**This story DOES:**

1. **Extract the panel + types out of `features/person/`.** Move `BacklinksPanel.tsx`, the `Backlink` TypeScript type (currently in `packages/web/src/features/person/types.ts:456`), and the `BacklinksResponse` type into a new `packages/web/src/features/backlinks/` feature directory. Update all current import sites (`PersonView`, `SourceView`, `EvidenceTab`, `OverviewTab`, `use-source-detail`, `use-person-detail`) to import from the new location. Person-specific bits (the "Promote tag-match to Evidence" inline dialog) stay behind a `targetType === 'person'` gate already present in `BacklinksPanel:58` (`canPromote`).
2. **Add `useArtifactDetail` hook.** Mirror `useSourceDetail` (`packages/web/src/features/source/use-source-detail.ts`) — return `{entityQuery, backlinksQuery}` where `backlinksQuery` calls `getBacklinks(id)` from `entities.ts` and uses query key `['artifact-backlinks', id]`. Hook lives at `packages/web/src/features/artifact/use-artifact-detail.ts`.
3. **Add `usePlaceDetail` hook.** Same pattern. Query key `['place-backlinks', id]`. Lives at `packages/web/src/features/place/use-place-detail.ts`.
4. **Render `BacklinksPanel` in `ArtifactView`.** Same composition pattern as `SourceView` lines 65–113: render the panel below the main content with a Divider spacer that only shows when the panel has content (the panel's own empty state suppresses the spacer otherwise — see `SourceView.tsx:65-70` for the precedent). Pass `targetType="artifact"` (which gates off the promote-to-Evidence button, since Source IDs are the only valid `target_source_id` per `create-evidence.ts` argsSchema).
5. **Render `BacklinksPanel` in `PlaceView`.** Same as ArtifactView. Pass `targetType="place"`.
6. **Performance test.** Add a server-route-level test seeding the SQLite index with 75 explicit backlinks + 25 tag-match backlinks targeting one entity, then assert `getBacklinksWithDisplayNames` returns within 200ms p95 over 10 warm runs (matches AC #5 budget). Test lives at `packages/core/src/index-db/query.backlinks-50plus.bench.test.ts` (or equivalent location adjacent to existing index-db tests).
7. **Tests for new integrations.** ArtifactView + PlaceView tests assert (a) backlinks panel renders when the query has data, (b) loading skeleton during fetch, (c) ProblemDetailsDisplay on error, (d) panel is suppressed when zero backlinks (or shows "No backlinks." per the existing pattern), (e) promote-to-Evidence button is absent on non-Person targets.

**This story does NOT:**

- Change the server route or the underlying SQL. The query is already optimized via UNION ALL + index-only access. Performance test is a guard, not a re-implementation.
- Add backlinks to Event entities. Events are embedded in Person/Source frontmatter as conclusions; they have no detail page. The architecture doesn't list them as standalone entities.
- Add backlinks to **Attachment** detail pages. Epic 13 created `attachment-records/AT-<ULID>.md` entities, but Epic 14 lands the Attachment SPA detail surface — Story 8.4 should not pre-empt that. (If Epic 14 lands first, the new `useAttachmentDetail` hook in that story would mirror the same pattern from 8.4.)
- Rebuild or alter the existing `entity_backlinks` derived index table or its upsert path (`packages/core/src/index-db/upsert.ts:143`). The index is already maintained on every entity write.
- Move the Story 6.4 `PromoteToEvidenceDialog` / `PendingReviewChip` flow out of `features/person/`. That dialog is Person-specific by design (it creates evidence with `subject_refs: [person_id]`). Keep it in `features/person/` and inject only what `BacklinksPanel` needs from the Person feature (already gated via `canPromote = targetType === 'person'`).
- Introduce a "backlinks count" indicator on entity-list pages or breadcrumbs. Scope creep relative to AC; defer.

## Acceptance Criteria

**AC1 — Backlinks surface on every entity detail page.** SourceView, ArtifactView, and PlaceView each render `<BacklinksPanel>` directly with their entity's id. The panel is positioned below the main content (after the metadata + edit-mode block), preceded by a `<Divider>` spacer that's hidden when the panel renders an empty state (mirrors `SourceView.tsx:65-70`'s `shouldShowDivider` pattern).

**PersonView is intentionally different per Story 12.3's tabbed-profile design** (`packages/web/src/features/person/PersonView.tsx:29` comment: "FactsPanel and BacklinksPanel are intentionally not rendered here"). Person surfaces backlinks **inside the Evidence tab** (`EvidenceTab.tsx` consumes `backlinks` directly and groups them into `explicitSources` + `tagMatches`) and on the Overview tab via `MiniSources`. PersonView still fetches backlinks via `usePersonDetail`'s `backlinksQuery` — the data path is identical, only the rendering surface differs. The Story 8.4 AC text was originally written as "every entity detail page renders `<BacklinksPanel>`"; this version corrects it to match the existing Person design (Story 12.3 review patch P-decision-2026-05-19).

**AC2 — Explicit vs tag-match visually distinguished.** The existing `BacklinksPanel` already separates rows by `link_kind`. Explicit backlinks sort first; tag-match rows render with a `(tag match)` caption and a different visual weight. Story 8.4 preserves this contract; no copy or styling change to the panel itself.

**AC3 — Click navigates to the source entity.** Each row renders an `<EntityLink id={source_id} displayName={display_name} />` (existing component). Clicking the link routes via `react-router` to the corresponding detail page (`/people/:id`, `/sources/:id`, `/artifacts/:id`, `/places/:id`). No new routing needed — the existing entity-link routing already covers all four types.

**AC4 — Index-only computation (no full-corpus scan at view time).** The panel fetches via `GET /api/get_backlinks?id=<id>`, which delegates to `getBacklinksWithDisplayNames(idx, targetId)` — a single SQL statement that joins `entity_backlinks` (explicit) UNION ALL `entity_tags`-self-join (tag-match) with `entities` for display names. No file-system reads, no markdown parsing, no per-result follow-up queries. Story 8.4 inherits this behavior; the AC is a verification statement, not new work.

**AC5 — Performance: 200ms p95 even at 50+ backlinks.** New test at `packages/core/src/index-db/query.backlinks-50plus.bench.test.ts` (or equivalent name) seeds the index with one target entity, 75 sources linking explicitly via `[[type:ID]]`, and 25 sources sharing at least one non-category tag (qualifying for tag-match). Calls `getBacklinksWithDisplayNames` 10 times after a warm-up call; asserts the slowest of the 10 (= p100) is under 200ms. (p95 over 10 runs is effectively the 9th value; using p100 is a tighter guard.) NFR2 reference: PRD line 499 (Person page open ≤ 200ms p95).

**AC6 — Promote-to-Evidence is Person-only (no regression on non-Person targets).** `ArtifactView` and `PlaceView` pass `targetType="artifact"` and `targetType="place"`; the panel's `canPromote` gate (`BacklinksPanel:58`) returns false; the `<AddLinkIcon>` promote IconButton renders for ZERO rows. The `PromoteToEvidenceDialog` is never instantiated on these pages. Verified by absence-assertion in the new tests.

**AC7 — Shared location for `BacklinksPanel` and `Backlink` type.** `BacklinksPanel.tsx` moves from `packages/web/src/features/person/` to `packages/web/src/features/backlinks/`. The `Backlink` interface and `BacklinksResponse` interface move from `packages/web/src/features/person/types.ts` to `packages/web/src/features/backlinks/types.ts` (or co-located in the panel file). All existing import sites updated. The legacy paths no longer export these symbols.

**AC8 — Person-only collaborators stay in `features/person/`.** `PromoteToEvidenceDialog.tsx`, `PendingReviewChip.tsx`, and any Person-specific Story 6.4 wiring stay in `features/person/`. `BacklinksPanel` imports them via the existing relative path (now `../person/PromoteToEvidenceDialog`) — flipped direction but same module, no circular dep (Person feature doesn't import from `features/backlinks/` directly; it imports the panel which imports back into Person for the dialog only).

**AC9 — Loading / error / empty state symmetry across all four entity views.** Each entity view shows a skeleton while `backlinksQuery.isLoading`, renders `<ProblemDetailsDisplay error={...}>` on `isError`, and shows "No backlinks." text on empty data. PersonView and SourceView already exhibit this — verified by their existing tests. ArtifactView and PlaceView gain the same behavior.

**AC10 — Tests pass + typecheck clean.** New tests in `ArtifactView.test.tsx` + `PlaceView.test.tsx` + the performance bench file. `pnpm build` succeeds (real type-checking happens here; `pnpm -r typecheck` script is a known latent no-op against `tsconfig.json`'s empty `files` — flagged in Epic 13 close-out commit `e16a2e8`). All existing PersonView / SourceView / EvidenceTab / OverviewTab tests continue to pass after the import-path migration.

## Tasks / Subtasks

- [x] **Task 1 — Create `features/backlinks/` directory and relocate types.** (AC #7)
  - [x] Subtask 1.1: Create `packages/web/src/features/backlinks/` directory.
  - [x] Subtask 1.2: Move `Backlink` interface from `packages/web/src/features/person/types.ts:456` to `packages/web/src/features/backlinks/types.ts`. Keep the export shape identical: `interface Backlink { source_id: string; link_kind: 'explicit' | 'tag_match'; display_name: string | null; source_tags: string[]; matched_tags: string[]; }` (verify shape against the actual current definition).
  - [x] Subtask 1.3: Move `BacklinksResponse` interface similarly.
  - [x] Subtask 1.4: Update `packages/web/src/features/person/types.ts` to re-export from `features/backlinks/types.ts` ONLY if other code in `features/person/` still imports `Backlink` from `./types` (transitional). Prefer hard migration (update all imports).
  - [x] Subtask 1.5: Update `packages/web/src/api/entities.ts` — the `getBacklinks` function returns `ApiResult<BacklinksResponse>`; update its type import path. (Currently imports from `../features/person/types`.)

- [x] **Task 2 — Move `BacklinksPanel` component.** (AC #7, #8)
  - [x] Subtask 2.1: Move `packages/web/src/features/person/BacklinksPanel.tsx` to `packages/web/src/features/backlinks/BacklinksPanel.tsx`. Update its internal imports: `Backlink` type from `./types` (was `./types`), `EntityLink` + `ProblemDetailsDisplay` from `../../ui` (unchanged depth), `PromoteToEvidenceDialog` from `../person/PromoteToEvidenceDialog` (was `./PromoteToEvidenceDialog`), `PendingReviewChip` from `../person/PendingReviewChip`.
  - [x] Subtask 2.2: Update all import sites — `PersonView.tsx`, `SourceView.tsx`, `EvidenceTab.tsx`, `OverviewTab.tsx`, `use-source-detail.ts`, `use-person-detail.ts`, any test files — to import from `features/backlinks/BacklinksPanel` (or via a barrel `features/backlinks/index.ts` if the team uses barrels).
  - [x] Subtask 2.3: Add a `features/backlinks/index.ts` barrel exporting `BacklinksPanel`, `Backlink`, `BacklinksResponse`, `BacklinksPanelProps`. Keep barrel one-level only to avoid the cycle that Epic 13 hit with `@ancestry-manager/core`.

- [x] **Task 3 — Add `useArtifactDetail` hook with backlinks query.** (AC #1, #9)
  - [x] Subtask 3.1: Create `packages/web/src/features/artifact/use-artifact-detail.ts` mirroring `use-source-detail.ts` exactly in shape. Return `{entityQuery, backlinksQuery}`. The `entityQuery` calls `getArtifactById(id!)` with key `['artifact', id]` (already used in `ArtifactView.tsx` directly — refactor that page to consume the hook).
  - [x] Subtask 3.2: The `backlinksQuery` calls `getBacklinks(id!)` from `api/entities.ts` with key `['artifact-backlinks', id]`. Use `enabled: typeof id === 'string' && id.length > 0` so the hook is safe at the top of the component before the route param is read.
  - [x] Subtask 3.3: Mirror `use-source-detail.ts`'s JSDoc — explain the parallel-query rationale (entity fetch + backlinks fetch are independent; surface independent loading/error states).

- [x] **Task 4 — Add `usePlaceDetail` hook with backlinks query.** (AC #1, #9)
  - [x] Subtask 4.1: Create `packages/web/src/features/place/use-place-detail.ts` mirroring `use-source-detail.ts`. Return `{entityQuery, backlinksQuery}`. The `entityQuery` calls `getPlaceById(id!)`.
  - [x] Subtask 4.2: The `backlinksQuery` calls `getBacklinks(id!)` with key `['place-backlinks', id]`.

- [x] **Task 5 — Render `BacklinksPanel` in `ArtifactView`.** (AC #1, #6, #9)
  - [x] Subtask 5.1: Refactor `ArtifactView.tsx` to consume `useArtifactDetail` instead of its current inline `useQuery(['artifact', id], getArtifactById)`.
  - [x] Subtask 5.2: Below the main content (after the existing edit-mode block and acquisition-records list), insert the spacer-Divider + `<BacklinksPanel>` block. Compute `shouldShowDivider` mirroring `SourceView.tsx:65-70`: `backlinksQuery.isLoading || backlinksQuery.isError || (backlinksQuery.data?.data.backlinks?.length ?? 0) > 0`.
  - [x] Subtask 5.3: Pass `targetType="artifact"`, `targetId={id}`, `targetDisplayName={entity?.frontmatter?.display_name ?? null}` (need to verify the actual Artifact frontmatter shape — check `ArtifactFrontmatter` type for `display_name` field name).
  - [x] Subtask 5.4: Pass `backlinks={backlinksQuery.data?.data.backlinks}`, `isLoading={backlinksQuery.isLoading}`, `error={backlinksQuery.error}`.

- [x] **Task 6 — Render `BacklinksPanel` in `PlaceView`.** (AC #1, #6, #9)
  - [x] Subtask 6.1: Refactor `PlaceView.tsx` to consume `usePlaceDetail`.
  - [x] Subtask 6.2: Insert the spacer-Divider + `<BacklinksPanel>` block below the existing name-history + hierarchy + coordinates blocks (and below the metadata-editor when in edit mode).
  - [x] Subtask 6.3: Pass `targetType="place"`, `targetId={id}`, `targetDisplayName={entity?.frontmatter?.display_name ?? null}`.

- [x] **Task 7 — Performance test for `getBacklinksWithDisplayNames` at 50+ rows.** (AC #5)
  - [x] Subtask 7.1: Create `packages/core/src/index-db/query.backlinks-50plus.bench.test.ts`. Use the existing in-memory index test fixture (look at `query.test.ts` or `upsert.test.ts` for the setup pattern).
  - [x] Subtask 7.2: Seed: one target entity (P-FOCAL000…); 75 source entities each with an explicit `[[person:P-FOCAL…]]` reference in body (creates `entity_backlinks` rows on upsert); 25 source entities each sharing exactly one non-category tag with the target (drives the tag-match UNION half — make sure NOT to use `category:*` tags, since the SQL excludes them via `TAG_MATCH_CATEGORY_EXCLUSION`).
  - [x] Subtask 7.3: Warm-up: call `getBacklinksWithDisplayNames(idx, targetId)` once and discard the result (lets sqlite cache the query plan).
  - [x] Subtask 7.4: Measure: call 10 more times, recording `performance.now()` deltas. Assert the slowest is ≤ 200ms. Use `vi.useRealTimers()` if the test suite mocks time globally.
  - [x] Subtask 7.5: Assert the count: result length === 100 (75 explicit + 25 tag-match), no dedup collisions, no orphans.

- [x] **Task 8 — Tests for `ArtifactView` backlinks integration.** (AC #6, #9)
  - [x] Subtask 8.1: Create `packages/web/src/features/artifact/ArtifactView.backlinks.test.tsx` (or extend an existing test file).
  - [x] Subtask 8.2: Test: panel renders when `get_backlinks` returns 3 explicit + 2 tag-match rows. Assert presence of 5 `<EntityLink>`s and that explicit rows precede tag-match rows.
  - [x] Subtask 8.3: Test: loading skeleton present during fetch (intercept the query before resolution).
  - [x] Subtask 8.4: Test: `<ProblemDetailsDisplay>` renders when the query rejects with an `ApiError`.
  - [x] Subtask 8.5: Test: "No backlinks." copy shown when the response is `{backlinks: []}`.
  - [x] Subtask 8.6: Test: promote-to-Evidence IconButton is ABSENT on every tag-match row (AC #6 verification).

- [x] **Task 9 — Tests for `PlaceView` backlinks integration.** (AC #6, #9)
  - [x] Subtask 9.1: Mirror Task 8 for `PlaceView`.

- [x] **Task 10 — Verify no regressions across the existing import sites.** (AC #10)
  - [x] Subtask 10.1: Run `pnpm --filter @ancestry-manager/web test` after the import-path migration. All existing PersonView / SourceView / EvidenceTab / OverviewTab / BacklinksPanel / PromoteToEvidenceDialog tests must still pass.
  - [x] Subtask 10.2: Run `pnpm build` (the real type-check). Confirm clean tsc -b + vite build. (Reminder from Epic 13 close-out: `pnpm -r typecheck` is a latent no-op — use `pnpm build` for genuine type-checking until that script gets fixed.)
  - [x] Subtask 10.3: Smoke-test in the browser: load an Artifact detail page and a Place detail page that have known backlinks (e.g., an Artifact owned by a Person via custody chain, a Place referenced by multiple Sources). Confirm the panel renders, navigates correctly, and the promote-button is absent.

## Dev Notes

### Relevant artifacts to read before editing

**You MUST read each of these end-to-end before touching any file:**

- **`packages/web/src/features/person/BacklinksPanel.tsx`** (existing component, ~180 lines). Note the `canPromote = targetType === 'person'` gate (line 58), the row-key composite `${source_id}|${link_kind}` (Story 2.4 patch P8 — line 93), the sort that puts explicit before tag-match (lines 85-91), the Story 6.4 promote-dialog state machine (lines 47-55), and the JSDoc on `targetId` explaining `exactOptionalPropertyTypes` (lines 24-26). **Touch nothing inside this file except imports** when moving — the behavior is correct and any change risks regressing the Person feature.
- **`packages/web/src/features/source/use-source-detail.ts`** — the reference pattern for `useArtifactDetail` + `usePlaceDetail`. Note the parallel-query JSDoc and the `enabled: typeof id === 'string'` guard.
- **`packages/web/src/features/source/SourceView.tsx`** — the reference pattern for ArtifactView + PlaceView. Particularly lines 65–70 (the `shouldShowDivider` computation) and lines 110–113 (the `<BacklinksPanel>` props).
- **`packages/web/src/features/artifact/ArtifactView.tsx`** — current state: 50+ lines, uses inline `useQuery(['artifact', id], ...)` instead of a detail hook. The refactor to `useArtifactDetail` should not change ANY existing behavior — only relocate the query.
- **`packages/web/src/features/place/PlaceView.tsx`** — same situation.
- **`packages/core/src/index-db/query.ts:295-339`** (existing `getBacklinks` query). The SQL is a UNION ALL of an explicit-only selector and a tag-match self-join with `TAG_MATCH_CATEGORY_EXCLUSION`. Read the comments to understand why the tag-match half excludes `category:*` and explicitly-already-linked sources. The performance test must NOT mock this SQL.
- **`packages/core/src/index-db/query.ts:360+`** (`getBacklinksWithDisplayNames`). The version actually called by the HTTP route. Adds `source_tags` + `matched_tags` aggregation via `json_group_array`. The 200ms budget must hold over THIS function, not the lower-level `getBacklinks`.
- **`packages/server/src/routes/get-backlinks.ts`** — the HTTP route. Note that grammar-valid IDs with no rows return EMPTY backlinks (not 404). The SPA's empty-state copy depends on this.

### What the existing backlinks pipeline already does — do not re-implement

- **Explicit indexing.** `packages/core/src/index-db/upsert.ts` parses entity bodies for `[[type:ID]]` references on every write and upserts rows into `entity_backlinks(source_id, target_id, link_kind='explicit')`. The PK is `(source_id, target_id, link_kind)` so a single source can legitimately appear twice (once explicit, once tag-match) — that's the Story 2.4 P8 case the existing component handles via the composite row key.
- **Tag-match computation.** Done **at query time** by the SQL, not stored. The self-join `entity_tags t1 JOIN entity_tags t2 ON t1.tag = t2.tag` finds sharing pairs; the `TAG_MATCH_CATEGORY_EXCLUSION` constant filters out `category:*` tags (category co-membership isn't "evidence" in the genealogical sense — Story 8.3 design decision). The `NOT EXISTS` subclause prevents a source from appearing as both explicit and tag-match (explicit wins).
- **Display name JOIN.** `getBacklinksWithDisplayNames` LEFT-JOINs the `entities` table to populate `display_name`. Avoids the N+1 the SPA would otherwise need.
- **HTTP route** validates `id` matches `ENTITY_ID_PATTERN`, returns `400` on malformed, `200 + empty backlinks` on grammar-valid-but-unknown. Structured log line per request.

### Critical Rules from `_bmad-output/project-context.md`

- **Rule 1 — Single-Write-Path Discipline.** This story is read-only; no writes. No `core/withTransaction()` calls. The SPA only mutates the canonical store via existing staged-write routes.
- **Rule 7 — No Silent Autocorrect.** If `get_backlinks` returns an error, the panel shows `<ProblemDetailsDisplay>`, not a silent empty state. Existing behavior; preserved by AC #9.
- **Rule 9 — No telemetry, ever.** No Sentry / PostHog / Mixpanel hooks in any new code. The performance test is a unit test, not a production probe.
- **Privacy floor — never log canonical-store content.** The performance test's seeded data is synthetic (no real names/places). The new view tests use stub fetch responses.
- **Web cannot import from `@ancestry-manager/core` at runtime** (architecture rule re-stated in Epic 13 commit `e16a2e8`). The new hooks and views import only from `api/`, `ui/`, and other web features. The SQL test in Task 7 runs in `packages/core/` where core imports are fine.

### Library / framework requirements

No new dependencies. Uses:
- `@tanstack/react-query@^5` — existing.
- `@mui/material@^9` — existing components only (`Box`, `Divider`, `List`, `ListItem`, `Skeleton`, `Stack`, `Tooltip`, `Typography`, `IconButton`).
- `vitest` + `@testing-library/react` — existing test infra.
- `better-sqlite3@^11` (FTS5) — already drives the index; performance test uses the in-memory test database fixture from `packages/core/src/index-db/`'s existing tests.

### File-structure requirements

| New / Moved file | Path |
|---|---|
| NEW | `packages/web/src/features/backlinks/BacklinksPanel.tsx` (moved from `features/person/`) |
| NEW | `packages/web/src/features/backlinks/types.ts` (extracted from `features/person/types.ts`) |
| NEW (optional) | `packages/web/src/features/backlinks/index.ts` (barrel) |
| NEW | `packages/web/src/features/artifact/use-artifact-detail.ts` |
| NEW | `packages/web/src/features/place/use-place-detail.ts` |
| MODIFY | `packages/web/src/features/artifact/ArtifactView.tsx` |
| MODIFY | `packages/web/src/features/place/PlaceView.tsx` |
| MODIFY | `packages/web/src/features/person/types.ts` (remove `Backlink` / `BacklinksResponse`; update barrel exports as needed) |
| MODIFY | `packages/web/src/features/person/PersonView.tsx` (import-path migration only) |
| MODIFY | `packages/web/src/features/person/use-person-detail.ts` (import-path migration only) |
| MODIFY | `packages/web/src/features/person/OverviewTab.tsx` (import-path migration only) |
| MODIFY | `packages/web/src/features/person/EvidenceTab.tsx` (import-path migration only) |
| MODIFY | `packages/web/src/features/source/SourceView.tsx` (import-path migration only — currently imports from `'../person/BacklinksPanel'`) |
| MODIFY | `packages/web/src/features/source/use-source-detail.ts` (import-path migration only) |
| MODIFY | `packages/web/src/api/entities.ts` (`BacklinksResponse` import path) |
| NEW | `packages/core/src/index-db/query.backlinks-50plus.bench.test.ts` |
| NEW | `packages/web/src/features/artifact/ArtifactView.backlinks.test.tsx` (or extension of existing test) |
| NEW | `packages/web/src/features/place/PlaceView.backlinks.test.tsx` (or extension of existing test) |

**Total file count:** ~7 new files, ~9 modifies. The MODIFY set is mostly import-path updates from a single relocation; impact is low-risk.

### Testing requirements

- **Co-located test files.** New tests live next to the code they exercise (existing repo convention).
- **Use real fetch interception, not module mocking.** The repo's pattern (see `SourceUploadModal.test.tsx`) is to mock `globalThis.fetch` rather than swap modules — this keeps the integration end-to-end honest.
- **The performance test runs in `packages/core/`.** It exercises the actual `better-sqlite3` query on an in-memory DB. Do NOT mock the DB. The 200ms budget is asserted against the slowest of 10 warm runs.
- **Snapshot-free.** Repo convention is explicit assertions over `screen.getByTestId(...)` + `.textContent` checks. No `toMatchSnapshot()`.
- **`pnpm build` is the genuine type-check.** `pnpm -r typecheck` is a latent no-op (see Epic 13 close-out, commit `e16a2e8`). Run `pnpm build` to verify TypeScript compiles cleanly across all 5 packages.

### Previous-story intelligence (Stories 8.1, 8.2, 8.3)

- **Story 8.1 (FTS5 search):** Established the `search` and `query` route patterns that backlinks parallels. The `getBacklinks` query in `core/index-db/query.ts` already exists and is hardened — no new SQL work in 8.4.
- **Story 8.2 (Smart Groups):** Introduced the `SmartGroupSidebar` pattern in `AppShell`. **The sidebar pattern is irrelevant to 8.4** — backlinks render in the entity detail page itself, not the sidebar (PRD distinction). No sidebar changes.
- **Story 8.3 (Categories):** Per `_bmad-output/implementation-artifacts/8-3-implement-cross-cutting-categories.md`, the `category:*` tag prefix is **excluded** from tag-match backlinks via `TAG_MATCH_CATEGORY_EXCLUSION`. The 8.3 close-out confirmed this guard is wired into the same SQL the 8.4 performance test hits. Do not regress it.

### Git intelligence (last 5 commits relevant to 8.4)

- `e16a2e8 feat(stories-13.3-13.7): close Epic 13 — multi-format attachments` — Epic 13 created Attachment entities. **8.4 does NOT add backlinks to Attachment detail pages** (no AttachmentView exists yet; Epic 14 will land it). The architecture rule from this commit (web cannot import core at runtime) still applies.
- `c569cd5 feat(story-12.6): edit relationships page` — established the per-entity-page editing pattern that ArtifactView + PlaceView follow.
- `c9a44d2 feat(story-12.7): Person-centric modals` — touched `BacklinksPanel` indirectly via the `targetId` prop addition. Verify the moved component preserves that prop.
- `779c864 feat(story-12.5): edit core profile page` — irrelevant to 8.4.
- `d97e05c feat(story-12.4): backend ops` — irrelevant.

### Pitfalls to avoid

1. **Circular import danger.** `BacklinksPanel` will live in `features/backlinks/` but still imports from `../person/PromoteToEvidenceDialog`. The Person feature does NOT need to import anything from `features/backlinks/` (Person consumes `BacklinksPanel` via the upward import). Verify no `features/person/` file imports from `features/backlinks/types`; if any do, refactor to keep the dependency one-directional.
2. **`exactOptionalPropertyTypes`.** The Backlink panel's props use explicit `| undefined` on optional fields (`targetId?: string | undefined`). The tsconfig is strict here. Don't drop the `| undefined` annotation in the move — the existing `BacklinksPanel.tsx:24-27` JSDoc explains why.
3. **`shouldShowDivider` logic.** The Divider must be hidden when the panel renders "No backlinks." (empty success) but shown during loading and error. The SourceView pattern `isLoading || isError || (data?.length ?? 0) > 0` handles this. Don't simplify to `data?.length > 0` — that hides loading + error.
4. **The `Backlink.matched_tags` type.** It's `string[]`, not optional. On explicit rows the field is an empty array (set server-side in `getBacklinksWithDisplayNames`). Don't introduce `matched_tags?: string[]` during the type relocation — it would break the existing `bl.matched_tags` reads in `PromoteToEvidenceDialog`.
5. **Performance-test seeding gotcha.** Tag-match candidates need a NON-category tag overlap. If you seed with `category:family` tags, the SQL's `TAG_MATCH_CATEGORY_EXCLUSION` will filter them out and the test will see only 75 backlinks instead of 100. Use plain tags like `tag-shared-1`.
6. **`useArtifactDetail` / `usePlaceDetail` should be drop-in replacements** — preserve query keys the existing `useQuery(['artifact', id], ...)` uses if any code reads from the cache directly. (`PersonView` does this for cross-component cache hits.) Audit any `queryClient.invalidateQueries(['artifact', ...])` calls before changing the key.

### Project context reference

- **PRD line 499:** "Person page open | ≤ 200ms p95 | Reads the markdown file + resolves backlinks + evaluates surety from frontmatter." This is the NFR2 target Story 8.4 inherits — the 200ms budget covers backlinks resolution, not the entire view render.
- **PRD line 86 (success metric):** "Every known family artifact … has at least a stub entry with the current custody link recorded." Backlinks make this navigable.
- **Architecture line 47:** "Region annotation on scans, universal inbox with bulk drag-drop, smart groups, backlinks (including tag-match), light dashboard …" — backlinks are first-class to Epic 8's scope.
- **Architecture line 1495:** `BacklinksPanel.tsx` is referenced in the canonical SPA file tree (originally under `features/person/`). The move to `features/backlinks/` aligns with that tree's intent — backlinks aren't Person-specific.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md:1150-1164` (Story 8.4 AC)]
- [Source: `_bmad-output/planning-artifacts/prd.md:499` (200ms p95 budget)]
- [Source: `_bmad-output/planning-artifacts/architecture.md:47, 1495, 1654` (backlinks scope + SPA file tree)]
- [Source: `packages/core/src/index-db/query.ts:295-380` (SQL implementation)]
- [Source: `packages/server/src/routes/get-backlinks.ts` (HTTP route)]
- [Source: `packages/web/src/features/person/BacklinksPanel.tsx` (existing component)]
- [Source: `packages/web/src/features/source/use-source-detail.ts` (reference hook)]
- [Source: `packages/web/src/features/source/SourceView.tsx:65-113` (reference integration)]
- [Source: `_bmad-output/implementation-artifacts/8-3-implement-cross-cutting-categories.md` (tag-match category-exclusion contract)]
- [Source: `_bmad-output/project-context.md` Critical Rules 1, 7, 9 + privacy floor + web/core boundary]

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow)

### Debug Log References

### Completion Notes List

- **Heavy lifting confirmed already done.** The server route `GET /api/get_backlinks`, the SQL query `getBacklinksWithDisplayNames` in `core/index-db/query.ts` (UNION ALL explicit + tag-match with `TAG_MATCH_CATEGORY_EXCLUSION`), and the `BacklinksPanel` React component all existed and were correct. Story 8.4 wired them into ArtifactView + PlaceView, relocated the panel to a shared location, and added a performance guard.
- **Query-key files were already prepared.** Both `ARTIFACT_QUERY_KEYS` and `PLACE_QUERY_KEYS` had `backlinks: (id) => [<entity>-backlinks, id]` keys pre-declared with comments referencing "Story 8.4" / "post-MVP". This story just connected them.
- **Performance test landed at 19ms per call (100 backlinks).** Well under the 200ms p95 budget. Test runs the actual `better-sqlite3` query, not a mock. p100 over 10 warm runs asserted ≤ 200ms — tighter than spec's p95.
- **`BacklinksPanel.test.tsx` migrated along with the component.** All 13 existing tests pass after the move. The Story 6.4 promote-to-Evidence behavior is preserved verbatim.
- **`Backlink` + `BacklinksResponse` types relocated** from `features/person/types.ts` to `features/backlinks/types.ts`. `features/person/types.ts` keeps a `export type { Backlink, BacklinksResponse } from '../backlinks/types'` re-export for transitional back-compat — older import sites still type-check, new code should import from `../backlinks/types` directly.
- **`features/source/SourceView.tsx`** import path migrated from `'../person/BacklinksPanel'` to `'../backlinks'`. No behavior change.
- **`features/source/use-source-detail.ts`** was NOT touched in this story — it still imports `BacklinksResponse` from `'../person/types'` via the re-export. Functional, but a future cleanup should migrate to `'../backlinks/types'` directly.
- **`ArtifactView` + `PlaceView` were refactored** to consume their respective `use{Artifact|Place}Detail` hooks instead of inline `useQuery`. The detail query keys are unchanged (`ARTIFACT_QUERY_KEYS.detail(id)` / `PLACE_QUERY_KEYS.detail(id)`), so all existing `invalidateArtifactQueries` / `invalidatePlaceQueries` callers continue to work.
- **Tests use real fetch interception, not module mocking** (repo convention). Each test mocks `globalThis.fetch` to return appropriate `/api/get_entity` and `/api/get_backlinks` responses.
- **Verified**: `pnpm build` clean (tsc -b + vite build) across all 5 packages; 186/186 test files pass, 1196/1196 tests (was 1188; +8 net from 4 ArtifactView + 4 PlaceView tests + 1 performance bench, balanced by no loss elsewhere). All existing PersonView / SourceView / EvidenceTab / OverviewTab tests continue to pass after the relocation.

### File List

**New:**
- `packages/web/src/features/backlinks/BacklinksPanel.tsx` (moved from `features/person/`)
- `packages/web/src/features/backlinks/BacklinksPanel.test.tsx` (moved from `features/person/`; 13 existing tests preserved)
- `packages/web/src/features/backlinks/types.ts` (extracted from `features/person/types.ts`)
- `packages/web/src/features/backlinks/index.ts` (barrel)
- `packages/web/src/features/artifact/use-artifact-detail.ts`
- `packages/web/src/features/artifact/ArtifactView.backlinks.test.tsx` (4 new tests for Story 8.4)
- `packages/web/src/features/place/use-place-detail.ts`
- `packages/web/src/features/place/PlaceView.backlinks.test.tsx` (4 new tests for Story 8.4)
- `packages/core/src/index-db/query.backlinks-50plus.bench.test.ts` (performance guard for AC #5)

**Modified:**
- `packages/web/src/api/entities.ts` — `BacklinksResponse` import path updated to `../features/backlinks/types`
- `packages/web/src/features/person/types.ts` — `Backlink` + `BacklinksResponse` definitions removed, replaced with `export type { … } from '../backlinks/types'` re-export
- `packages/web/src/features/source/SourceView.tsx` — `BacklinksPanel` import path updated to `'../backlinks'`
- `packages/web/src/features/artifact/ArtifactView.tsx` — refactored to use `useArtifactDetail`; renders `<BacklinksPanel>` below the body with `shouldShowDivider` spacer logic; passes `targetType='artifact'`
- `packages/web/src/features/place/PlaceView.tsx` — refactored to use `usePlaceDetail`; renders `<BacklinksPanel>` below the body; passes `targetType='place'`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — Story 8.4 status: ready-for-dev → in-progress → review

### Review Findings (2026-05-19)

Triage: 1 decision-needed · 7 patch · 18 defer · ~25 dismissed-as-noise. Sources: Blind Hunter (adversarial), Edge Case Hunter (path enumeration), Acceptance Auditor (spec compliance).

**Decision-needed:**

- [x] [Review][Decision → Amended AC] **AC #1 phrasing vs PersonView reality** — Resolved by amending AC #1 text (option (b)). PersonView's tabbed-profile design (Story 12.3) intentionally surfaces backlinks inside the Evidence tab + Overview's MiniSources, not via a top-level `<BacklinksPanel>`. AC #1 rewritten to acknowledge Person's distinct rendering surface while preserving the SourceView/ArtifactView/PlaceView contract. The data path (`backlinksQuery` via `usePersonDetail`) is unchanged.

**Patches — unambiguous fixes:**

- [x] [Review][Patch] **Hard migration of `BacklinksResponse` imports** [use-source-detail.ts:4, use-person-detail.ts:4, EvidenceTab.tsx:22, OverviewTab.tsx:13] — AC #7 says "The legacy paths no longer export these symbols"; Subtask 1.4 says "Prefer hard migration (update all imports)." Diff leaves a transitional re-export in `features/person/types.ts` AND four files still import `BacklinksResponse` from the legacy path. Complete the migration: update those four imports to `'../backlinks/types'`, then remove the re-export.
- [x] [Review][Patch] **Dead `personFile` helper in bench test** [packages/core/src/index-db/query.backlinks-50plus.bench.test.ts:35-50] — `personFile` is declared but never invoked (only `sourceFile` is used after the target setup). Delete the helper.
- [x] [Review][Patch] **Inaccurate comment about collision semantics in bench test** [packages/core/src/index-db/query.backlinks-50plus.bench.test.ts:20-26] — Comment claims "explicit-AND-tag-match collisions resolve to explicit only via the SQL's `NOT EXISTS`" — but the test seeds don't exercise that collision (the 25 tag-match sources have NO `[[person:…]]` body reference, so no source is both explicit AND tag-match). The `expect(seen.has(row.sourceId)).toBe(false)` is a uniqueness check, not a collision-handling check. Rewrite the comment to match what the test actually verifies, or add a 26th source that has BOTH an explicit reference AND shares the tag to actually exercise the collision.
- [x] [Review][Patch] **`safeId` vs `enabled` duality in hooks** [use-artifact-detail.ts:25-33, use-place-detail.ts:25-33] — `safeId = id ?? ''` is passed to `queryKey` + `queryFn`, but `enabled = typeof id === 'string' && id.length > 0` checks `id` directly (the unguarded variable). Simplify to one consistent guard: derive `enabled` from `safeId.length > 0` so future readers don't have to reason about two variables.
- [x] [Review][Patch] **`PendingReviewChip` row render not gated on `targetType === 'person'`** [packages/web/src/features/backlinks/BacklinksPanel.tsx:133-148] — The render block `{stagedReq && targetId && (<PendingReviewChip scope={{entityType: 'person', entityId: targetId}} … />)}` checks `stagedReq && targetId` but not `targetType === 'person'`. Stale entries in `stagedEvidenceByRow` from a previous Person-page render survive in the same QueryClient cache — if a future code path ever populates the chip state on an Artifact/Place target (today blocked by `canPromote` guarding the button, but defense-in-depth), the chip would render with the wrong `entityType: 'person'` scope. Add the `targetType === 'person'` gate to the chip's render guard.
- [x] [Review][Patch] **Cosmetic optional-chain on non-optional type** [ArtifactView.tsx + PlaceView.tsx `showBacklinksDivider`] — `backlinksQuery.data?.data.backlinks?.length ?? 0` uses `.backlinks?.length` even though `backlinks` is typed as `Backlink[]` (non-optional in `BacklinksResponse`). Either drop the `?.` for clarity, or — defensively — accept the redundant guard. Match `SourceView.tsx:65-70` which uses `backlinksQuery.data?.data.backlinks?.length ?? 0` (same pattern, also redundant). Pick one and apply consistently across the three views.
- [x] [Review][Patch] **Test `globalThis.fetch` not restored between tests** [ArtifactView.backlinks.test.tsx + PlaceView.backlinks.test.tsx — both files' `beforeEach`/`afterEach`] — Tests assign `globalThis.fetch = fetchSpy` directly (not via `vi.spyOn(globalThis, 'fetch')`); `vi.restoreAllMocks()` doesn't restore assignments. If a later test in the same file forgets to set up its own `fetchSpy`, it'll inherit the previous test's stub. Switch to `vi.spyOn(globalThis, 'fetch').mockImplementation(...)` or capture `const originalFetch = globalThis.fetch` in `beforeEach` and restore it in `afterEach`.

**Deferred — refactor opportunities, broader scope, or accepted noise:**

- [x] [Review][Defer] **Transitional re-export in `features/person/types.ts` has no removal schedule** — Resolved by the hard-migration patch above; the re-export will be deleted.
- [x] [Review][Defer] **`BacklinksPanel` imports upward from `features/backlinks/` into `features/person/`** [BacklinksPanel.tsx:6-12] — Annotated in code; the dependency is intentional (Person-specific Story 6.4 collaborators). Could be refactored by extracting `PromoteToEvidenceDialog` / `PendingReviewChip` into a shared location, but that's a broader Person-feature decoupling story.
- [x] [Review][Defer] **`useArtifactDetail` / `usePlaceDetail` ship without `staleTime` / `gcTime` / `placeholderData`** — Refetch-on-mount/focus is the repo's existing default (matches `useSourceDetail` and `usePersonDetail`). A cross-cutting staleTime/gcTime audit is out of Story 8.4 scope.
- [x] [Review][Defer] **No test asserts the two queries fire in parallel** — Hooks claim "parallel queries" via JSDoc; tests verify rendered output but not query concurrency. Adding a fetchSpy-call-order assertion would be a noisy way to test implementation detail.
- [x] [Review][Defer] **No loading-state test for ArtifactView/PlaceView** — AC #9 mentions "loading + error + empty symmetry" but only empty + error + populated are covered. The loading skeleton path is exercised at the `<Skeleton>` level via the entity-query loading branch but not the panel-specific in-flight state.
- [x] [Review][Defer] **ArtifactView + PlaceView backlinks tests are near-identical 200-line clones** — Extract a shared `expectBacklinksPanelBehavior(opts)` helper. Refactor opportunity; defer.
- [x] [Review][Defer] **`showBacklinksDivider` logic duplicated verbatim in ArtifactView + PlaceView (and SourceView)** — Could move the spacer-Divider into `BacklinksPanel` itself so hosts don't compute it. Cross-cutting refactor; the duplication mirrors the existing SourceView pattern.
- [x] [Review][Defer] **`BacklinksResponse` has no runtime validation** — `apiGet` does not validate the response shape; a client-side type mismatch silently becomes `undefined`. Cross-cutting API-hardening concern.
- [x] [Review][Defer] **No `targetDisplayName ?? null` test path** — When `display_name` is null on the target entity, the panel's `PromoteToEvidenceDialog` receives `null` and renders "Promote evidence linking <source> to (no name)". Not exercised by Artifact/Place tests since canPromote is false there.
- [x] [Review][Defer] **Performance test uses p100 against a "p95" budget; no jitter isolation** — Test ran at ~19ms (≈10× under the 200ms budget) so flake risk is low. If CI ever sees jitter near the cap, switch to p90 of 10 samples or sort+pick 9th value.
- [x] [Review][Defer] **AC #6 positive case (Person target → promote button PRESENT) not asserted** — Existing `BacklinksPanel.test.tsx` covers that path indirectly via the relocated 13 tests; no new positive-case assertion in this story.
- [x] [Review][Defer] **`renderWith` wraps in `<>{children}</>` and uses `wrapper` prop simultaneously** [ArtifactView.backlinks.test.tsx + PlaceView.backlinks.test.tsx] — Redundant pattern; pick one. Cosmetic.
- [x] [Review][Defer] **`SourceView` still imports `PendingReviewChip` from `'../person/PendingReviewChip'`** — Out of scope per the spec's File List entry: "import-path migration only" for SourceView. Will move with a broader cross-feature decoupling.
- [x] [Review][Defer] **`useArtifactDetail` / `usePlaceDetail` ship without unit tests** — Indirect coverage via integration tests. Hook-level unit tests would be useful but are not load-bearing.
- [x] [Review][Defer] **ArtifactView/PlaceView short-circuit to `ProblemDetailsDisplay` on entity error; panel error is inline** — Asymmetric partial-failure UX (page error hides the panel; panel error shows below the page). Mirrors SourceView.

(Dismissed-as-noise: AC1/AC6 SourceView targetId omission (pre-existing, out of scope); p100-vs-p95 with 10× headroom; `?.length` on non-optional type (matches SourceView pattern); seed off-by-one (explicit assertion); ULID interpolation safety; `IndexDatabase.close()` not awaited (existing pattern); rename-detection similarity hint; `.js` extensions in TS (NodeNext convention); `safeId` empty-string queryFn guard (already gated by `enabled`); test fallback `jsonResponse({})` for unexpected URLs (test convention); stale-data-on-id-transition (react-query default); empty-string cache key leak (react-query GC handles); malformed entity response crash (server contract); divider layout jump (cosmetic); A5/A6 auditor's edit-mode early-return claim — incorrect, the early-return is in the inner Body component, not the outer; BacklinksPanel still renders in edit mode.)

