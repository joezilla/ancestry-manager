# Story 5.1: Build Place Entity with Temporal-Validity Name History

Status: done

## Story

**As** the user,
**I want** Places as first-class entities that can be known by different names across history,
**So that** "Königsberg in 1850" and "Kaliningrad in 1950" resolve to the same place with the correct contemporaneous name.

## Acceptance Criteria

**AC1 — Place detail page renders at `/places/:id`.** The existing placeholder at `packages/web/src/routes/places-detail.tsx` (Story 2.1 placeholder shape: `Place — {id}`) is replaced with a real `<PlaceView>` component. The route still uses `useParams<{ id: string }>()` to extract the Place ID.

**AC2 — Name history is the dominant visual element.** When a Place has multiple `names[]` entries (each `{ name, from?, to?, evidence_refs? }`), the page renders them as a chronological vertical timeline: oldest first, with each entry showing the contemporaneous name, the date range using `<DateInput>` display formatting (`formatPreciseDate`), and an `<EntityLink>` chip per `evidence_refs[]` Source citation. Example: `Königsberg, Prussia · 1255 → 1946 · cites S-...; Kaliningrad, Russia · 1946 → present · cites S-...`.

**AC3 — Reference rendering resolves to the contemporaneous name based on event date.** When another entity references this Place (e.g., a Person's `birth_place` with `birth_date.value = '1850'`), the existing `<EntityLink id="PL-...">` continues to resolve via the same display-name lookup. **For v0.5 the resolver returns the Place's primary `display_name`**, not a date-aware resolution. The "resolve to contemporaneous name" capability requires a new helper `resolvePlaceNameAt(place, isoDate)` exported from `packages/web/src/features/place/` — implement it and use it ONLY in the Place detail's own name-history rendering. Cross-entity date-aware resolution lands in a follow-up story (it requires re-plumbing every callsite that renders a Place reference).

**AC4 — Name history is editable.** A "Edit name history" button toggles the timeline into an editor that uses React Hook Form-style controlled state (no new dependency). Each entry has `name` (text), `from` and `to` (`<DateInput>` from Story 5.2 — `null` = open-ended start/end), `evidence_refs[]` (multi-add via `<EntityLink>`-style picker; v0.5 accepts raw `S-<ULID>` text input). Save stages a single `update_place_metadata` server write (see AC7).

**AC5 — Place hierarchy is editable with the same temporal-validity discipline.** Below the name history, the page shows the place hierarchy (`parent_places[]`, each with `{ place_id, from?, to? }`). Each hierarchy entry is a `<EntityLink id={parent.place_id} />` plus its temporal range via `formatPreciseDate`. Edit mode allows adding / editing / removing entries.

**AC6 — Place frontmatter shape (schema).** Place schema lives at `packages/schema/spec/json-schema/place.schema.json` (already exists from Story 1.1). Verify it has fields for `display_name`, `names[]`, `parent_places[]`. If `names[]` is missing the temporal `from` / `to` shape, extend the schema (with care — this is the canonical Source for the data model). Run `pnpm --filter @ancestry-manager/schema build` after any schema change.

**AC7 — Server op: `update_place_metadata`.** New op at `packages/server/src/operations/update-place-metadata.ts` mirroring `update_source_metadata`'s pattern (Story 3.4). Whitelist: `display_name`, `names`, `parent_places`, `tags`, `visibility`. Stages a write per FR60. Route at `packages/server/src/routes/update-place-metadata.ts`. Registered in `routes/register.ts` and `operations/index.ts`. The MCP tool count test bumps from 13 → 14.

**AC8 — `resolvePlaceNameAt` returns the name whose `[from, to]` window contains the given ISO date.** Pure function. Handles `from: undefined` (open-ended start), `to: undefined` (open-ended end), and gaps (returns `display_name` as fallback). Co-located test covers: exact-year-match, before-first-entry, after-last-entry, gap between entries, single-entry, empty `names[]`.

**AC9 — Tests cover:** PlaceView read-only render with multi-name history; edit-mode add/remove/edit entry; `resolvePlaceNameAt` boundary cases; server `update_place_metadata` happy path + rejection of non-whitelisted fields + whitespace-only `display_name` (mirror P7 from Story 3.4 code review).

**AC10 — Story 3.5.5's placeholder route is replaced; navigation works.** `places-detail.tsx` no longer renders the placeholder. `/places/PL-...` shows the real PlaceView.

## Tasks/Subtasks

- [ ] **Task 1 — Schema check + extend if needed** (AC6)
  - [ ] Read `packages/schema/spec/json-schema/place.schema.json`. Confirm `names: [{ name, from?, to?, evidence_refs? }]` and `parent_places: [{ place_id, from?, to? }]` shapes exist; otherwise extend.
  - [ ] If extending: `pnpm --filter @ancestry-manager/schema build`.
  - [ ] Mirror the TypeScript type into `packages/web/src/features/person/types.ts` (or a new `features/place/types.ts`) — schema is the source of truth.

- [ ] **Task 2 — Server: `update_place_metadata` op + route** (AC7)
  - [ ] Pattern follows `update-source-metadata.ts` exactly: whitelist fields, parseArgs rejects unknown keys (Story 2.6 P14 lesson), apply() merges partial frontmatter, idempotency via `processed_requests`.
  - [ ] Validate `names[]` shape at boundary: each entry must have `name: string`; `from`/`to` (if present) validate via `validateDateValueAtBoundary` (already exported helper from `update-source-metadata.ts` — extract to a shared module or duplicate).
  - [ ] Validate `parent_places[]`: each `place_id` matches `^PL-[0-9A-HJKMNP-TV-Z]{26}$`.
  - [ ] Reject whitespace-only `display_name` (Story 3.4 review P7 lesson).
  - [ ] Register in `routes/register.ts` and `operations/index.ts`.
  - [ ] Update `server.integration.test.ts` to expect 14 tools instead of 13.
  - [ ] Co-located tests covering happy path, rejection of non-editable fields, schema-validation errors, idempotency replay.

- [ ] **Task 3 — Web: API wrapper** (AC7)
  - [ ] Add `updatePlaceMetadata(args, requestId?)` to `packages/web/src/api/entities.ts`.
  - [ ] Sends `HUMAN_UI_PROVENANCE_HEADERS`.
  - [ ] Co-located test asserting POST to `/api/update_place_metadata` with the right headers.

- [ ] **Task 4 — Web: mutation hook** (AC7)
  - [ ] `packages/web/src/features/place/use-update-place-metadata.ts`. Pattern follows `useUpdateSourceMetadata` (Story 3.4).
  - [ ] Invalidate `['place', id]`, `['places-list']`, `['recent-edits']`.

- [ ] **Task 5 — Web: `resolvePlaceNameAt` helper + test** (AC8)
  - [ ] Pure function at `packages/web/src/features/place/resolve-place-name-at.ts`.
  - [ ] Walks `names[]` in document order; returns the first entry whose `[from, to]` window contains `isoDate`. Open-ended `from` matches anything ≤ `to`; open-ended `to` matches anything ≥ `from`.
  - [ ] Falls back to `place.display_name` when no entry matches.

- [ ] **Task 6 — Web: `<PlaceView>` read-mode** (AC1, AC2, AC5)
  - [ ] New file `packages/web/src/features/place/PlaceView.tsx`.
  - [ ] Uses `useQuery(['place', id], () => getEntity(id))` — extend `entities.ts` if a `getPlaceById` wrapper doesn't exist, or reuse the generic `getEntity`.
  - [ ] Renders: page title (display_name) + name-history timeline + hierarchy + tags + Edit button.
  - [ ] Each name-history entry uses `formatPreciseDate` for date display + `<EntityLink>` for evidence_refs.

- [ ] **Task 7 — Web: edit-mode form** (AC4)
  - [ ] `<PlaceNameHistoryEditor>` and `<PlaceHierarchyEditor>` as sibling sub-components.
  - [ ] Add/remove rows via "+ Add" button + per-row delete.
  - [ ] Each row uses `<DateInput>` (Story 5.2) for `from`/`to` slots.
  - [ ] Save flows through `useUpdatePlaceMetadata` → PendingReviewChip (same pattern as Story 3.4 SourceMetadata).

- [ ] **Task 8 — Replace the placeholder route** (AC10)
  - [ ] `packages/web/src/routes/places-detail.tsx`: drop the Story 2.1 placeholder; render `<PlaceView />` with the `id` param.

- [ ] **Task 9 — Tests** (AC9)
  - [ ] `resolve-place-name-at.test.ts` — boundary cases.
  - [ ] `PlaceView.test.tsx` — read + edit-mode render.
  - [ ] `use-update-place-metadata.test.tsx` — happy path + invalidation.
  - [ ] `update-place-metadata.test.ts` (server route) — happy path, rejection of non-whitelisted fields, whitespace `display_name` rejection, idempotency.
  - [ ] Update `router.test.tsx` if the `/places/:id` expected heading changes (it will — from "Place — PL-…" to whatever PlaceView renders for the display_name).

- [ ] **Task 10 — Run all gates**
  - [ ] `pnpm -r typecheck` clean.
  - [ ] `pnpm -r test` passes.
  - [ ] `pnpm --filter @ancestry-manager/server build` succeeds.
  - [ ] Manual smoke: navigate to `/places/PL-...` of a Place with multi-name history; verify timeline renders + edit-mode adds/removes entries.

## Dev Notes

### What this story is, exactly

The "place lifecycle" surface. Story 1.7's GEDCOM import already populated Place entities; this story is what makes them browsable, editable, and *temporally honest*. The temporal-validity discipline ("Königsberg in 1850" vs "Kaliningrad in 1950" are the same place under different names) is a genealogy-specific concern that this product takes seriously per the brief.

### Critical patterns to follow

1. **Top-10 Rule 1 — single-write-path.** All Place edits go through `update_place_metadata` op + staged write + approval. No direct file writes.
2. **Top-10 Rule 4 — snake_case at data boundaries.** `place_id`, `names`, `parent_places`, `display_name`, `from`, `to`.
3. **Top-10 Rule 7 — no silent autocorrect.** Whitespace-only display names must be rejected at the server boundary (Story 3.4 review P7 lesson).
4. **Story 3.4 review P4 lesson** — if `external_image_url`-style URL fields ever land on Place (unlikely in v0.5), apply the same protocol allowlist.
5. **Story 3.4 review P6 lesson** — DateValue shape validation must run at the server boundary, not just at apply-time. Extract or duplicate `validateDateValueAtBoundary` from `update-source-metadata.ts`.
6. **Story 5.2's `<DateInput>`** is the canonical date editor. Use it everywhere this story needs a date field.

### Files to UPDATE

- `packages/schema/spec/json-schema/place.schema.json` (if `names[]`/`parent_places[]` shape is missing)
- `packages/web/src/routes/places-detail.tsx` — replace placeholder with `<PlaceView />`
- `packages/web/src/api/entities.ts` — add `updatePlaceMetadata`
- `packages/web/src/features/person/types.ts` — add `PlaceFrontmatter` type (or split into a new `features/place/types.ts`)
- `packages/server/src/operations/index.ts` — register `updatePlaceMetadataOperation`
- `packages/server/src/routes/register.ts` — register route
- `packages/server/src/server.integration.test.ts` — bump tool-count assertion 13 → 14
- `packages/web/src/router.test.tsx` — if `/places/:id` heading changes

### Files to CREATE

- `packages/server/src/operations/update-place-metadata.ts`
- `packages/server/src/routes/update-place-metadata.ts`
- `packages/server/src/routes/update-place-metadata.test.ts`
- `packages/web/src/features/place/PlaceView.tsx` (+ test)
- `packages/web/src/features/place/PlaceNameHistoryEditor.tsx` (+ test)
- `packages/web/src/features/place/PlaceHierarchyEditor.tsx` (+ test, optional — can be combined with name-history editor for v0.5)
- `packages/web/src/features/place/resolve-place-name-at.ts` (+ test)
- `packages/web/src/features/place/use-update-place-metadata.ts` (+ test)
- `packages/web/src/features/place/place-query-keys.ts` (mirrors `source-query-keys.ts` pattern)

### What this story does NOT touch

- **No date-aware Place name resolution at cross-entity render sites.** Person pages displaying birthplace still show `place.display_name`, not the date-aware contemporaneous name. The hook is in place (`resolvePlaceNameAt`) but call sites are not retrofitted in this story.
- **No Place merge UI.** Two Place entities suspected to be the same (e.g., import duplicates) cannot be merged through this UI. Merge is Epic 10 territory.
- **No map view.** Place coordinates / geo-rendering are post-MVP per the brief.
- **No autocomplete for evidence_refs.** Story 3.3 review noted the SPA has rudimentary `[[type:` autocomplete; v0.5 Place editor accepts raw `S-<ULID>` strings.

### Library / framework requirements

- `<DateInput>` from `packages/web/src/ui/` (Story 5.2 — shipped).
- `useMutation` from `@tanstack/react-query` (already in repo).
- No new dependencies.

### Previous-story intelligence

- **Story 3.4 (`update_source_metadata`)** is the architectural twin — same whitelist-fields + parseArgs rejection + apply() merge pattern.
- **Story 5.2 `<DateInput>`** ships the date editor and `formatPreciseDate`. Use both.
- **Story 3.5.5** scaffolded `places-detail.tsx` as a placeholder. This story replaces that placeholder.
- **Code-review patches P3 (uniqueness), P4 (URL allowlist), P6 (DateValue boundary), P7 (whitespace title)** all apply by analogy to `update_place_metadata`. Port the lessons.

### Open questions for the dev agent

1. **Place schema shape.** Verify `place.schema.json` matches the AC's assumed shape. If it differs significantly, update the AC during implementation, not the schema (schema is authoritative for now).
2. **Date-aware resolution everywhere** — when to land it. Recommendation: this story's `resolvePlaceNameAt` helper is internal-only. A follow-up story (post-Epic-4) can retrofit every Place reference. Don't try to do both in this story.
3. **Open-ended ranges** — when `from: undefined` and `to: undefined`, that's "always". Verify schema permits both being missing (or document the convention).

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 5 + Epic 4 sprint creation (post code-review). Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
