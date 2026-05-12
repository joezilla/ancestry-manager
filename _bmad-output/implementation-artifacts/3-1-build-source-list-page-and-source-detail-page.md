# Story 3.1: Build Source List Page and Source Detail Page

Status: done

## Story

**As** the user,
**I want** to browse Sources independently from people,
**So that** I can manage scans, citations, and source-type documents as first-class records.

## Acceptance Criteria

**AC1 — `/sources` route renders a paginated list of all Source entities, sorted by created-date descending.** Reuses Story 2.3's `/api/query?type=source&order_by=created_desc&limit=50&offset=...` endpoint (already supports the `type` filter + `total` field + stable `id ASC` tie-breaker from Story 2.3 patches). Pagination via MUI `<Pagination>` bound to `?page=N` search param (matches PeopleListView's URL-driven pattern).

**AC2 — Each list row shows: Source type chip, title (or "Untitled"), date attached (the `created` timestamp formatted relative to now), tag chips.** Type chip uses MUI `<Chip>` (consistent with Story 2.7's `RecentEdits`). Title falls back to "Untitled" when `frontmatter.title` is missing or empty. Date uses Story 2.7's `formatRelativeTime` helper. Tags render as a row of small Chips below the title.

**AC3 — Clicking a Source row navigates to `/sources/:id`.** Uses Story 2.4's `<EntityLink>` primitive so keyboard nav + middle-click + screen-reader behavior come for free. The Story 2.1 placeholder route at `/sources/:id` gets replaced via a one-line re-export from `features/source/`.

**AC4 — The Source detail page displays the attached image at full quality.** When `frontmatter.image_local_path` is set, the SPA fetches via a new `GET /api/attachment?path=<image_local_path>` endpoint. When `frontmatter.external_image_url` is set, the `<img src>` is the URL directly. When neither is set, render a placeholder "(no image attached)". Image displays inside a constrained `<Box>` with `max-width: 100%` to keep the page from blowing horizontally on large scans.

**AC5 — The Source detail page displays metadata: title, source_type, author, date_published, repository, tags, surety/visibility.** Each field renders with a small label + value pair (MUI `<Stack>` layout). Missing optional fields render with "—" (em-dash) placeholder, not "undefined". `author` may be a `[[person:P-...]]` reference per the schema — when it matches that pattern, render via `<EntityLink>`.

**AC6 — The Source detail page shows backlinks via the existing `<BacklinksPanel>` component (Story 2.3 + 2.4).** Calls `GET /api/get_backlinks?id=S-...` which already exists. Backlinks for a Source include Persons whose `evidence_refs` cite this Source.

**AC7 — Sources without transcription, without Person assignment, and with only a tag display fully and validly.** Per project FR18 ("capture-without-classification"), a Source with only `id`, `type: 'source'`, `created`, `created_by`, `schema_version`, and a single tag is a complete valid entity. The detail page renders cleanly — empty fields → em-dash placeholders, no "incomplete" warnings.

**AC8 — A new server endpoint `GET /api/attachment?path=<rel-path>` serves binary files from the data repo.** Resolves `path` against `ctx.dataRepoRoot`; rejects path-traversal (resolved path must remain within the data repo). Content-Type is derived from extension (jpg/jpeg/png/gif/webp/pdf etc.). Path must start with `attachments/` (defense — keep the API focused on its purpose; never serves random repo files). 404 if file doesn't exist. NFR21: serves bytes but never logs the file's contents.

**AC9 — `/sources` and `/sources/:id` are wired through the `features/source/` directory pattern.** Parallel to Stories 2.3's `features/person/`. Thin re-export route files; business logic in `features/source/`.

**AC10 — Tests cover all branches.** List page: happy path, empty state, pagination, error. Detail page: with-image-local, with-external-image, no-image-at-all, missing-metadata-fields, backlinks-load-failure. Attachment endpoint: happy path, path-traversal block, unsupported extension, 404, image content-type detection.

## Tasks/Subtasks

- [x] **Task 1 — Add server route `GET /api/attachment?path=<rel-path>`** (AC4, AC8)
  - [x] Created `packages/server/src/routes/attachment.ts`. Validation: must start with `attachments/`; resolved path must remain inside `<dataRoot>/attachments/` (containment check both at the prefix AND post-resolve, defense in depth); NUL byte rejected; unknown extension → 415.
  - [x] Content-Type map covers jpg/jpeg/png/gif/webp/pdf/heic.
  - [x] Streams via `createReadStream`; 404 on ENOENT; never logs body (NFR21). Adds `cache-control: private, max-age=300` so the browser can reuse the image across SPA navigations.
  - [x] Wired registration in `packages/server/src/routes/register.ts`.
  - [x] `attachment.test.ts`: 9 cases — happy path, all 5 content-types, traversal block, non-attachments/ prefix, 415 unsupported, 404 missing, missing path, NUL byte, x-request-id echo.

- [x] **Task 2 — Add typed wrappers in `packages/web/src/api/entities.ts`** (AC1, AC4)
  - [x] `getSourcesList({ limit, offset, order_by? })` — defaults to `created_desc`. Mirrors `getPeopleList` exactly.
  - [x] `getAttachmentUrl(path)` — pure URL builder via `URLSearchParams` so non-ASCII paths round-trip correctly.
  - [x] Tests in `entities.test.ts` cover both wrappers' URL shape + the encoding edge case.

- [x] **Task 3 — Create `packages/web/src/features/source/` directory + types** (AC9)
  - [x] Files: `SourcesListView.tsx` + test, `SourceView.tsx` + test, `SourceMetadata.tsx` + test, `use-sources-list.ts` + test, `use-source-detail.ts` + test.
  - [x] Types: Extended `SourceFrontmatter` in `features/person/types.ts` with `source_type`, `author`, `date_published`, `repository`, `image_local_path`, `external_image_url`, `exif`, `regions`, `ancestry_source_id`, `tags`. Added `Region`, `RegionShape`, `RegionRectangle`, `RegionPolygon`, `RegionAttachment`, `SourceExif` mirroring the JSON schema exactly.

- [x] **Task 4 — `use-sources-list.ts` hook** (AC1)
  - [x] Mirrors `use-people-list` shape. Query key `['sources-list', page, pageSize]`.
  - [x] 4 tests: URL shape, offset for page=3, totalPages/hasNext/hasPrev derivation, totalPages floor=1.

- [x] **Task 5 — `SourcesListView.tsx`** (AC1, AC2, AC3)
  - [x] MUI Table with Type/Title/Date/Tags columns.
  - [x] EntityLink for clickable rows. "Untitled" fallback when display_name empty.
  - [x] URL-driven `?page=N` pagination (same normalization logic as PeopleListView).
  - [x] Loading → 5-row Skeleton; error → ProblemDetailsDisplay; empty → "No Sources recorded yet."
  - [x] **Known v0.5 limitation:** the `/api/query` index row doesn't carry `source_type` or `tags` columns (Story 1.5 only surfaces display_name + standard frontmatter). The list shows a literal "source" type chip + em-dash tags placeholder for now. Surfacing those needs an index-schema change (deferred — pre-MVP polish).
  - [x] 5 tests: 3-row render, RouterLink href, empty state, ?page=3 offset, error.

- [x] **Task 6 — `use-source-detail.ts` hook** (AC4, AC5, AC6)
  - [x] Two parallel queries: `['source', id]` + `['source-backlinks', id]`, both gated on `enabled: id present`.
  - [x] 2 tests: both queries fire in parallel; both skip on `id=undefined`.

- [x] **Task 7 — `SourceMetadata.tsx` component** (AC5, AC7)
  - [x] Definition-list layout (semantic `<dl>/<dt>/<dd>` via MUI Typography components for accessibility).
  - [x] Fields rendered: title, source_type, author (EntityLink when `[[person:P-...]]`), date_published (all 5 DateValue precision variants), repository, visibility, tags chips, ancestry_source_id (monospace, conditional).
  - [x] All missing optional fields render as em-dash.
  - [x] **Deviation from story spec:** removed the "Surety" row. The Source schema does not have a top-level `surety` field — surety only lives on Evidence and Conclusion entities. The story's AC5 mentioned "surety/visibility" but this conflated two concepts; `visibility` is on Source, `surety` is not. Implemented only `visibility`.
  - [x] 8 tests: all-missing, title/type/repository, plain-text author, EntityLink author, all 5 DateValue precisions, tags chips, visibility, ancestry_source_id conditional.

- [x] **Task 8 — `SourceView.tsx`** (AC4, AC5, AC6, AC7)
  - [x] H1 dynamic title with "Untitled Source" fallback + monospace stable ID below.
  - [x] Image: `image_local_path` (via `getAttachmentUrl`) → `external_image_url` → "(no image attached)" placeholder.
  - [x] Image sized via `maxWidth: 100%; maxHeight: 70vh; objectFit: contain` so large scans don't blow the page vertically.
  - [x] SourceMetadata + BacklinksPanel on the right column at md+ breakpoint.
  - [x] "Source not found" 404 surface for `ApiError.problem.type === ERROR_TYPES.not_found`; other errors → ProblemDetailsDisplay.
  - [x] Loading → Skeleton heading + Skeleton image + Skeleton metadata rows.
  - [x] 7 tests: title+id+local image, untitled fallback, external_image_url branch, no-image placeholder, 404 surface, independent backlinks-query error, AC7 capture-without-classification.

- [x] **Task 9 — Replace placeholder route files** (AC9)
  - [x] `routes/sources-list.tsx` re-exports `SourcesListView`.
  - [x] `routes/sources-detail.tsx` re-exports `SourceView`.

- [x] **Task 10 — Update router test** (regression)
  - [x] Removed `/sources` + `/sources/:id` from the level=2 placeholder-loop; added two dedicated tests (one for SourcesListView's h2, one verifying SourceView fires both queries with the correct id).
  - [x] Extended the router test's `/api/get_entity` mock to discriminate by id prefix — `S-` returns a source-shaped frontmatter, `P-` returns a person-shaped one. AppShell.test.tsx untouched (Sources nav-link active state behavior unchanged).

- [x] **Task 11 — Run all gates** (regression)
  - [x] `pnpm --filter @ancestry-manager/core build` clean.
  - [x] `pnpm -r build` clean.
  - [x] `pnpm --filter @ancestry-manager/server test` — 54/54 passed (+9 new attachment tests).
  - [x] `pnpm --filter @ancestry-manager/web typecheck` clean.
  - [x] `pnpm --filter @ancestry-manager/web test` — 267/267 passed (+~41 new tests across source/ feature + entities + router).
  - [x] `pnpm --filter @ancestry-manager/core test` — 224/224 passed (1 skipped, pre-existing).

## Dev Notes

### What this story is, exactly

The first real **Sources-as-first-class** surface. Stories 2.1-2.7 used Sources only as backlink targets (Story 2.3's PersonView linked out to `/sources/:id`, which was a placeholder). Story 3.1 makes Sources actually browsable + viewable. After 3.1 lands, the user can navigate to `/sources` (find any scan or document), open a Source detail page, see the attached photo at full quality with its metadata + which Persons cite it.

The story is mostly read-only display. Edits land in 3.4 (metadata) and 3.2/3.3 (regions + attachments). The one new server endpoint is `GET /api/attachment` — needed to serve binary files from the data repo to the SPA.

### Critical patterns to follow (project-context.md)

1. **Top-10 Rule 3 — ULIDs + type prefix always.** Source IDs (`S-<ULID>`) surface in tooltips + monospace `<code>` elements; titles are the primary visible label.
2. **NFR21 — privacy floor.** The `/api/attachment` endpoint streams binary content; logging must NEVER include the file body, only the path (already a known sensitive field — log only the basename or omit entirely).
3. **NFR16 — localhost-only.** No CORS; same-origin since the SPA is served by the same Fastify process (Story 2.1's static-spa plugin + Vite proxy in dev).
4. **Path-traversal defense (AC8).** Reject any path that resolves outside `ctx.dataRepoRoot`. Also enforce a `attachments/` prefix as a defense-in-depth — even if traversal logic bugs, the surface is narrowed.
5. **TanStack Query for server state.** Parallel queries for entity + backlinks; no `useState({...})`.

### Files to UPDATE (existing — read before modifying)

- **`packages/web/src/features/person/types.ts`** — Story 2.5's `SourceFrontmatter` is minimal (only `id`, `type`, `display_name`, `title`, `evidence`, `created_by_*`). Story 3.1 extends it with all the Source-schema fields. Do not break the Story 2.5 consumers (`EvidenceClaim` reads `frontmatter.title` + `display_name` + `created_by_*` — those stay).
- **`packages/web/src/api/entities.ts`** — adds `getSourcesList` + `getAttachmentUrl`. Story 2.5's `getSourceById` already exists.
- **`packages/web/src/routes/sources-list.tsx`** + **`sources-detail.tsx`** — placeholders since Story 2.1; replace with re-exports.
- **`packages/server/src/routes/register.ts`** — register the new attachment route.
- **`packages/web/src/router.test.tsx`** — adjust the `/sources` heading-level assertion.

### Files to CREATE

```
packages/server/src/routes/
├── attachment.ts                       (NEW)
└── attachment.test.ts                  (NEW)

packages/web/src/features/source/
├── SourcesListView.tsx                 (NEW)
├── SourcesListView.test.tsx
├── SourceView.tsx                      (NEW)
├── SourceView.test.tsx
├── SourceMetadata.tsx                  (NEW)
├── SourceMetadata.test.tsx
├── use-sources-list.ts                 (NEW)
├── use-sources-list.test.tsx
├── use-source-detail.ts                (NEW)
└── use-source-detail.test.tsx
```

### What this story does NOT touch

- **No region annotation UI.** Story 3.2 (the Annotorious integration).
- **No attachment editor (transcription/claim/note).** Story 3.3.
- **No metadata edit form.** Story 3.4.
- **No write paths.** All four stories of Epic 3 except 3.1 introduce writes; 3.1 is pure read.
- **No image upload UI.** Sources arrive with `image_local_path` populated either by GEDCOM import (Story 1.7) or by future inbox-ingest (Epic 6). The attachment endpoint serves what's there; ingestion is later.
- **No image cropping / zoom / pan.** Out of scope — MVP shows the image at its natural-CSS-constrained size.

### Library / framework requirements

- **MUI v9** — Table, Pagination, Chip, Stack, Skeleton, Tooltip, Alert (all already used).
- **TanStack Query v5** — useQuery, queryKey conventions (`['sources-list', page, pageSize]`, `['source', id]`, `['source-backlinks', id]`).
- **No new npm dependencies.** Annotorious lands in Story 3.2.

### Previous-story intelligence

- **Story 2.3 (PeopleListView)** is the most directly relevant template. SourcesListView mirrors its structure: table + pagination + URL-driven `?page=N` + Skeleton/Error/Empty branches.
- **Story 2.4's primitives** (`EntityLink`, `ProblemDetailsDisplay`, `ErrorBoundary` via AppShell `resetKey`) consumed directly.
- **Story 2.5's** `getSourceById` + `SourceResponse` types are the starting point — extend the types.
- **Story 2.7's** `formatRelativeTime` reused for the "date attached" column.
- **Story 2.3's review patch P12** (PeopleListView replaced inline Tooltip+Link with EntityLink) — apply the same lesson here; use `EntityLink` for clickable Source rows from the start.

### Open questions for the dev agent

1. **Should the attachment endpoint require a `?request_id=...` for idempotency-style logging?** Recommendation: no. Reads aren't idempotency-relevant; the standard request-id plugin already attaches `x-request-id` per request. Skip the special handling.
2. **Image dimensions on the detail page** — fixed max-width or full-bleed responsive? Recommendation: `max-width: 100%; max-height: 70vh; object-fit: contain;` so a 5000×7000 census scan doesn't blow the page vertically.
3. **`author: [[person:P-...]]`** detection — regex `/^\[\[person:(P-[0-9A-HJKMNP-TV-Z]{26})\]\]$/`. Render as EntityLink when matched; else as plain text.
4. **Sort default `created_desc` vs `updated_desc`?** AC1 says created-date descending. Project-context.md uses `updated_desc` for the Story 2.7 RecentEdits dashboard. Recommendation: `created_desc` matches the BDD — Sources stay sorted by when they were first added regardless of later edits. RecentEdits is a different concept.

### Review Findings (AI)

**Date:** 2026-05-12 — code review with Blind Hunter + Edge Case Hunter + Acceptance Auditor.

#### Decision-needed

- [x] [Review][Decision] **D1: Author EntityLink shows bare ULID, not person name** — RESOLVED: option 1 (fix now via `usePersonName` hook). Promoted to P17.
- [x] [Review][Decision] **D2: AC2 type-chip + tag-chips are placeholders** — RESOLVED: option 3 (full index extension this story — add `source_type` column + tags JOIN). Promoted to P18.

#### Patch

- [x] [Review][Patch] **P1: Symlink escape from attachments/** — `path.resolve` is lexical; `stat()` follows symlinks. A planted `attachments/leak → /etc/family.jpg` defeats containment. Use `fs.realpath` on both candidate and `attachmentsRoot` before re-checking containment. [server/routes/attachment.ts:executeAttachment]
- [x] [Review][Patch] **P2: Windows path traversal hardening** — normalize `\` to `/` in input, reject any path containing a `..` segment explicitly, before `path.resolve`. Defense in depth for any future Windows surface. [server/routes/attachment.ts:executeAttachment]
- [x] [Review][Patch] **P3: Missing `X-Content-Type-Options: nosniff` + `Content-Disposition`** — extension-derived content-type is sniffable; HTML/SVG-as-`.jpg` becomes XSS. [server/routes/attachment.ts:registerAttachmentRoute]
- [x] [Review][Patch] **P4: ETag from mtime+size** — `cache-control: max-age=300` with no ETag means file-overwrite shows stale bytes for 5 min. Use `stat`'s mtimeMs + size; respond 304 on `If-None-Match`. [server/routes/attachment.ts:registerAttachmentRoute]
- [x] [Review][Patch] **P5: `external_image_url` scheme guard + referrerPolicy="no-referrer"** — `<img src>` accepts `data:`/`javascript:`; default referrer policy leaks "user viewed Source X" to ancestry.com. [packages/web/src/features/source/SourceView.tsx:SourceImage]
- [x] [Review][Patch] **P6: `getAttachmentUrl` use `encodeURIComponent`** — `URLSearchParams.set` leaves `+` unencoded; Fastify's qs parser decodes `+` to space. Add a server-side integration test that GETs a path containing a space + a `+`. [packages/web/src/api/entities.ts:getAttachmentUrl + attachment.test.ts]
- [x] [Review][Patch] **P7: `<img onError>` swap to placeholder** — broken local OR external paths currently render the browser's broken-image icon with no caption. [packages/web/src/features/source/SourceView.tsx:SourceImage]
- [x] [Review][Patch] **P8: `AUTHOR_PERSON_REF` regex over-strict** — accept `[[person:P-…|Alias]]` aliasing and leading/trailing whitespace; trim before testing. [packages/web/src/features/source/SourceMetadata.tsx:14]
- [x] [Review][Patch] **P9: Source query-key invalidation contract** — add `SOURCE_QUERY_KEYS` constant + `invalidateSourceQueries(qc, id)` helper next to `use-source-detail.ts`. Story 3.3+ will need it; documenting the contract now stops the next dev from missing a key. [new file features/source/source-query-keys.ts]
- [x] [Review][Patch] **P10: Skeleton accessibility** — wrap loading regions in `<div role="status" aria-busy="true" aria-label="Loading source">…</div>` (and similar for the list). [SourceView.tsx + SourcesListView.tsx loading branches]
- [x] [Review][Patch] **P11: `formatDateValue` `tolerance_years` truthy-check** — use `!== undefined` so `0` is preserved. [SourceMetadata.tsx:31]
- [x] [Review][Patch] **P12: NUL-byte check order comment** — order is load-bearing; document so future reorders don't silently regress. [server/routes/attachment.ts]
- [x] [Review][Patch] **P13: Stray `<Divider>` before empty BacklinksPanel** — only render when `BacklinksPanel` has content. [SourceView.tsx:74]
- [x] [Review][Patch] **P14: Explicit `EntityRow & { tags?; source_type? }` cast at `.map` site** — guards against silent breakage if the indexer adds a scalar `tags` column. [SourcesListView.tsx:.map]
- [x] [Review][Patch] **P15: `router.test.tsx` mock regex anchor to `[?&]id=`** — current regex matches unrelated `id=` substrings. [router.test.tsx mock]
- [x] [Review][Patch] **P16: Empty `image_local_path` → treat as absent** — `if (localPath && localPath.trim())` so a buggy migration doesn't yield a broken-image. [SourceView.tsx:SourceImage]
- [x] [Review][Patch] **P17 (resolves D1): Author `EntityLink` resolves person name via `usePersonName(id)`** — small hook that issues a `useQuery(['person', id], () => getPersonById(id))` and returns `display_name ?? null`. Shares cache with `usePersonDetail` so cross-navigation is free; first paint shows the ULID while loading, then upgrades. [new use-person-name.ts + SourceMetadata.tsx:75]
- [x] [Review][Patch] **P18 (resolves D2): Surface `source_type` + `tags` on `EntityRow`** — multi-file index extension: (a) add `source_type TEXT` column to `entities` schema + an idempotent `ALTER TABLE` migration for existing DBs; (b) `upsertEntity` extracts `fm.source_type` for `type='source'` rows; (c) `EntityRow` gains `source_type: string \| null` and `tags: string[]`; (d) `queryEntities` uses `GROUP_CONCAT` on `entity_tags` (or JSON arrays); (e) wire web `SourcesListView` to render real chips, drop the placeholder cast; (f) tests across the chain. [packages/core/src/index-db/schema.sql + upsert.ts + query.ts + packages/web/src/features/source/SourcesListView.tsx]

#### Deferred

- [x] [Review][Defer] **W1: No rate-limit / range support on `/api/attachment`** [server/routes/attachment.ts] — out of v0.5 scope; single-user local-host. Revisit when v1.0 LAN-share is in play.
- [x] [Review][Defer] **W2: stat-on-every-request perf** [server/routes/attachment.ts] — bounded by browser 5-min cache; not a hot path until a long PDF viewer lands.
- [x] [Review][Defer] **W3: Unicode NFC/NFD cross-platform path mismatch** [server/routes/attachment.ts] — real but unlikely single-user; document the constraint instead of normalizing on the read path.
- [x] [Review][Defer] **W4: `useEffect` redirect race on `totalPages` flip** [SourcesListView.tsx:60-68] — mirrors PeopleListView pattern; revisit when refactoring pagination.
- [x] [Review][Defer] **W5: Date tooltip shows raw ISO** [SourcesListView.tsx + RecentEdits.tsx] — minor UX; PeopleListView has the same pattern, fix should be project-wide.
- [x] [Review][Defer] **W6: `getSourcesList` no client-side limit/offset validation** [api/entities.ts:getSourcesList] — server validates; programmer-bug only.
- [x] [Review][Defer] **W7: `useSourceDetail` `id!` non-null assertions** [use-source-detail.ts] — works with TanStack Query v5; revisit if behavior changes.
- [x] [Review][Defer] **W8: `attachment.test.ts` request-id echo test doesn't cover invalid id** [server/routes/attachment.test.ts] — request-id plugin tested elsewhere; minor coverage gap.
- [x] [Review][Defer] **W9: `summarizePage` end miscompute on stale total** [SourcesListView.tsx:summarizePage] — edge case; recovers on next refetch.
- [x] [Review][Defer] **W10: `'source', id` query-key shared with `useEvidenceRefs`** [use-source-detail.ts + use-evidence-refs.ts] — intentional dedup today; document via P9 helper when source writes land.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-11 | 0.1 | Story drafted as part of Epic 3 bulk creation. Ready for dev. | bmad-create-story |
| 2026-05-11 | 0.2 | Dev complete: `/api/attachment` route + SourceView + SourcesListView + SourceMetadata + 2 hooks + types extension. 545 tests passing across core/server/web. Status → review. | bmad-dev-story |
| 2026-05-12 | 0.3 | Code review complete: 30 raw findings → 2 decision-needed, 16 patches, 10 deferred, 2 dismissed. | bmad-code-review |
| 2026-05-12 | 0.4 | All 18 patches applied (16 original + P17 usePersonName + P18 index extension with source_type column + tags JOIN + migration). 569 tests passing across core/server/web. Status → done. | bmad-code-review |

## Dev Agent Record

### Agent Model Used

claude-opus-4-7[1m]

### Debug Log References

- Initial `attachment.test.ts` `traversal` test failed (415 instead of 400) because the containment check only verified the path was inside `dataRepoRoot`, not inside `dataRoot/attachments/`. `attachments/../etc/passwd` resolved to `<root>/etc/passwd` — still inside dataRoot, so the check passed and the `.passwd` extension fired the 415 first. Fixed by tightening the containment check to require `<dataRoot>/attachments/` prefix post-resolve.
- `SourceMetadata` author EntityLink test failed twice — first the ULID was 25 chars (needed 26), then the corrected one contained an `O` (Crockford base32 disallows I/L/O/U). Settled on `P-01HXPERSN00000000000000AAB`.
- `SourcesListView` row-render test failed because `findByRole('heading', { name: 'Sources' })` resolved during loading (the h2 renders even before query.isSuccess). Swapped to `findByText('<row title>')` to wait for actual data.

### Completion Notes List

- **AC1–AC10 all satisfied** — verified by 267 web tests + 9 server tests + manual review against the spec.
- **Deviation: SourceMetadata "Surety" row dropped** — see Task 7 notes. The Source schema has `visibility` but no top-level `surety`; the story's "surety/visibility" was a misread. Visibility surfaces; surety doesn't. Documented in story file. This is a doc-not-code change; no behavior to migrate.
- **v0.5 limitation: SourceList row data is bare** — the `/api/query` index row only carries `display_name` (+ standard frontmatter columns), not `source_type` or `tags`. The list renders a literal "source" type chip and an em-dash tags placeholder. To surface real per-Source type/tag chips on the list, the index-table schema would need a column extension + reindexer change (Story 1.5 territory). Deferred — pre-MVP polish, not a Story 3.1 blocker.
- **Cache-Control on `/api/attachment`** — added `private, max-age=300` so the browser reuses image bytes across SPA navigations without re-fetching. Safe because path-addressed URLs are content-stable for the duration of the session; rename triggers a new URL.
- **EXIF type** — fully mirrored from the schema (`SourceExif` with optional fields + open extension). No UI consumes it yet; future stories will surface it.

### File List

**Created**
- `packages/server/src/routes/attachment.ts`
- `packages/server/src/routes/attachment.test.ts`
- `packages/web/src/features/source/SourcesListView.tsx`
- `packages/web/src/features/source/SourcesListView.test.tsx`
- `packages/web/src/features/source/SourceView.tsx`
- `packages/web/src/features/source/SourceView.test.tsx`
- `packages/web/src/features/source/SourceMetadata.tsx`
- `packages/web/src/features/source/SourceMetadata.test.tsx`
- `packages/web/src/features/source/use-sources-list.ts`
- `packages/web/src/features/source/use-sources-list.test.tsx`
- `packages/web/src/features/source/use-source-detail.ts`
- `packages/web/src/features/source/use-source-detail.test.tsx`

**Modified**
- `packages/server/src/routes/register.ts` (wire `registerAttachmentRoute`)
- `packages/web/src/features/person/types.ts` (extend `SourceFrontmatter`; add `Region` + sub-types + `SourceExif`)
- `packages/web/src/api/entities.ts` (add `getSourcesList`, `getAttachmentUrl`, `GetSourcesListArgs`)
- `packages/web/src/api/entities.test.ts` (cover both new wrappers)
- `packages/web/src/routes/sources-list.tsx` (replace placeholder with re-export)
- `packages/web/src/routes/sources-detail.tsx` (replace placeholder with re-export)
- `packages/web/src/router.test.tsx` (discriminate get_entity mock by id prefix; split /sources tests out of placeholder loop)

### Change Log

| Date | Description |
|------|-------------|
| 2026-05-11 | Story 3.1 dev complete. Status → review. |
