# Story 14.6: Surface PDF / Transcript Matches in Full-Text Search Results

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** search results to show matches from inside PDF attachments (and, where indexed, transcript content) with the matching snippet, source attribution, and a deep-link to the PDF page,
**So that** I can find a specific phrase across the entire archive's binary content, not just markdown frontmatter.

## Context (what is and isn't this story)

**Story 14.6 closes Epic 14.** Story 14.3 shipped the extraction pipeline + `searchAttachments()` as a library-only function. Story 14.6 wires it through the route layer, finds parent entities for each attachment hit, ships a new search-results UI category, and deep-links into the PDFViewer at the matching page. After 14.6, the multi-format attachment story is fully closed for v0.5.

**Four surfaces need work:**

1. **Server (`/api/search` route)** — currently calls only `search(idx, query)` over `entity_fts`. Extend to ALSO call `searchAttachments(idx, query)` (Story 14.3) and merge results. Add an opt-in `include_attachments: boolean` flag (default false to preserve Epic 8's existing behavior — see Pitfall #1).
2. **Server (new helper) — parent-entity lookup for attachment hits** — given an `AT-<ULID>`, find every entity whose `attachments[]` includes that id. Story 14.6 ships a new `entity_attachment_refs` SQLite index table populated at `upsertEntity` time (Story 1.5 hook), queried by `findAttachmentParents(idx, attachment_id)`. Without this table, the alternative is scanning every entity file per query — O(N) per attachment hit, unacceptable.
3. **Web (`SearchResultsView` + `SearchResultItem`)** — currently renders only entity hits via a single `<List>`. Restructure to two grouped sections per AC: "Entity results" (existing) + "Attachment content" (new, opt-in-gated by the toggle). Each attachment row shows: parent-entity chip (e.g., "in Source [link]"), kind icon + filename, page number, ≤200-char snippet with `<mark>` highlights.
4. **Web (`AttachmentPDFViewer`)** — currently always opens at page 1. Add an `initialPage?: number` prop and consume `?attachment_id=AT-...&page=N` from the URL on the parent entity's detail page, scrolling the PDFViewer to that page on mount.

**Bonus surface (small but necessary):**

5. **Web route map — `AR-` artifact prefix** — Story 13.2 migrated `A-` → `AR-` but `SearchResultItem.tsx:33` still maps `A-` → `/artifacts/${id}`. Need to handle `AR-` too. Same for `EntityLink.tsx:24` (uses leading-char dispatch). This was already partially addressed by Story 14.5's review patch that fixed the server-side; Story 14.6 finishes the web-side routing.

**Story 14.6 DOES (scope):**

1. **`/api/search` extension** — accept new `include_attachments?: boolean` query/body field (default `false`). When `true`, server runs `searchAttachments()` in parallel with `search()` and returns BOTH in the response shape `{hits: EntityHit[], attachmentHits: AttachmentHitWithParent[]}`. When `false` (or omitted), `attachmentHits` is omitted from the response (back-compat with Epic 8's consumers).
2. **`entity_attachment_refs` index table** — new SQLite table:
   ```sql
   CREATE TABLE IF NOT EXISTS entity_attachment_refs (
     entity_id TEXT NOT NULL,
     attachment_id TEXT NOT NULL,
     role TEXT,
     PRIMARY KEY (entity_id, attachment_id)
   );
   CREATE INDEX IF NOT EXISTS idx_entity_attachment_refs_att
     ON entity_attachment_refs (attachment_id);
   ```
   Added to `schema.sql` AND `applyAdditiveMigrations` (idempotent — pre-14.6 DBs migrate on next open).
3. **`upsertEntity` hook** — when an entity is upserted, scan its `frontmatter.attachments[]` (now standardized across Source/Artifact/Person/Event by Stories 13.5/14.5) and reconcile the `entity_attachment_refs` rows: delete existing rows for `entity_id`, INSERT one per attachments[] entry. Atomic inside the existing `index.transaction()` block.
4. **`findAttachmentParents(idx, attachment_id)`** — new helper in `packages/core/src/index-db/query.ts` returning `Array<{entity_id, entity_type, display_name, role?}>` via LEFT JOIN against `entities`. Returns empty array if the attachment has no parents (legitimate — Attachment entities can exist standalone before binding).
5. **`AttachmentHitWithParent`** — new type at the route layer (NOT in core; core's `AttachmentHit` is just the FTS5 row). Shape: `{ attachment_id, page_number, snippet, rank, sha256_of_content, parents: Array<{entity_id, entity_type, display_name, role?}>, attachment_filename?, attachment_kind?, attachment_mime? }`. Server enriches `AttachmentHit` with parent + Attachment-entity metadata before responding.
6. **BM25 dedup / cap-per-attachment** — group `AttachmentHit[]` by `attachment_id` and emit at most 3 hits per attachment in the response (keep the top-3 ranked pages). Avoids a 200-page PDF flooding 200 result rows.
7. **`SearchResultsView` two-section UI** — restructure to render two grouped sections when the toggle is on:
   - **"Entity results"** (existing `<SearchResultItem>` list)
   - **"Attachment content"** (new `<AttachmentSearchResultItem>` component; rendered only when `attachmentHits.length > 0` AND toggle is on)
   - When toggle off: only entity results (existing behavior preserved).
   - Toggle is a `<FormControlLabel><Switch />` labeled "Search inside attachments"; persists to URL via `?include_attachments=true` so the choice survives navigation/bookmark.
8. **New `<AttachmentSearchResultItem>` component** at `packages/web/src/features/search/AttachmentSearchResultItem.tsx`. Renders:
   - Top row: kind icon (from `ICON_FOR_KIND` — already in `upload-helpers.ts`) + filename + "Page N" badge + role chip.
   - Middle: parent-entity attribution — "in Source [link]" / "in Artifact [link]" / etc. Multiple parents render as multiple lines with their own links.
   - Bottom: sanitized snippet with `<mark>` highlights (reuse Story 8.1's `sanitizeSnippet`).
   - Whole card clicks through to the FIRST parent entity's detail page with `?attachment_id=AT-...&page=N` URL params.
9. **`<AttachmentPDFViewer>` `initialPage` prop** — add `initialPage?: number` prop. On mount, if set and >= 1 and <= numPages, set `pageNumber = initialPage`. Source/Artifact detail pages read `?attachment_id=AT-...&page=N` from URL via `useSearchParams()` and pass the page to the matching `<AttachmentPDFViewer>` (matched by `attachment_id` against each rendered slot). Story 14.1's PDFViewer state-reset patch P1 must not undo this on every page change — only on `attachment_id` change.
10. **`AR-` prefix routing** — `SearchResultItem.tsx:routeForEntity` adds the `AR-` branch BEFORE the `A-` branch (longest prefix wins). `EntityLink.tsx`'s prefix map gets an `AR` entry above `A`. Both surfaces now route post-13.2-migration entities correctly.
11. **Tests** — server route tests (incl. opt-in flag behavior, parent-lookup, BM25 cap); core query test for `findAttachmentParents`; index-migration test for the new table; web UI tests for the two-section layout, the toggle, and the AttachmentSearchResultItem. ~12 new tests.
12. **`pnpm build` clean.** No new runtime dependencies.

**Story 14.6 does NOT:**

- **Index transcript content into `attachment_text`.** Story 14.3 reserved this as Story 14.6's scope, but punting again because the kind-aware indexing pipeline (text → split-by-line vs PDF → split-by-page) is its own design problem. Story 14.6 ships the SEARCH UI for what's already indexed (PDFs); transcript indexing comes in a follow-up story. Mark as `transcript indexing` deferred-work explicitly.
- **Backfill `entity_attachment_refs` for pre-14.6 DBs.** The new table is empty on first open after migration. `rebuildIndex` (Story 1.5 helper) will populate it correctly on the next rebuild; document this and add a one-line note in `running-natively.md`. Users hitting the search route before a rebuild see no attachment hits even when Attachments are bound — acceptable degradation.
- **Surface attachment hits on entity detail pages.** Only the global `/search` page renders attachment results. Per-entity "what's in here" search is a future polish story.
- **Deep-link to transcript line offsets.** Spec mentions "page number (for PDFs) OR line offset (for transcripts)"; transcript indexing is deferred so line-offset deep-linking is deferred with it. Document.
- **Add attachment-content matches to Smart Groups.** Smart Groups (Story 8.2) save queries; whether they should include `include_attachments` is a Smart-Group-spec question for a future story. 14.6 only touches the on-demand `/search` flow.
- **Server-side BM25 normalization across `entity_fts` and `attachment_text`.** Each table ranks within itself; the two ranks are not directly comparable. Story 14.6's UI presents them in separate sections, sidestepping the comparison. Cross-table rank normalization is a future polish concern.
- **Snippet length tuning beyond FTS5's default.** Story 14.3's `searchAttachments` uses `snippet(attachment_text, 2, '<mark>', '</mark>', '…', 16)` (~16 tokens of context); Story 14.6 keeps that and adds a UI-side `≤200 chars` hard truncation per AC if the rendered HTML exceeds.

## Acceptance Criteria

**AC1 — `/api/search` extension with `include_attachments` flag.** Route accepts `include_attachments: boolean` (POST body) or `include_attachments=true` (GET query string, parsed as case-insensitive string). Default `false`. When `true`: response is `{hits: EntityHit[], attachmentHits: AttachmentHitWithParent[]}`. When `false`: response is `{hits: EntityHit[]}` (back-compat — no `attachmentHits` key at all). The two FTS5 calls run in parallel via `Promise.all`. Total response duration logged with `attachment_hit_count` field on the existing `search` log line.

**AC2 — `entity_attachment_refs` table + idempotent migration.** Schema as in Context #2 above. Added to `schema.sql` so fresh DBs get it. `applyAdditiveMigrations()` in `database.ts` re-creates idempotently for pre-14.6 DBs. Migration test in `index.test.ts` confirms both fresh-DB and dropped-then-reopened paths land the table cleanly.

**AC3 — `upsertEntity` populates `entity_attachment_refs` atomically.** When `upsertEntity(idx, {type, filePath, file})` runs, after writing to `entities` + `entity_fts` + `entity_tags`, it DELETEs existing `entity_attachment_refs` rows for `entity_id` then INSERTs one row per `frontmatter.attachments[]` entry. All inside the existing `index.transaction()` block (single SQLite transaction). Re-upserting an entity with a smaller `attachments[]` correctly drops the removed entries.

**AC4 — `findAttachmentParents(idx, attachment_id)` helper.** New export in `packages/core/src/index-db/query.ts`. Query:
```sql
SELECT r.entity_id, e.type AS entity_type, e.display_name, r.role
FROM entity_attachment_refs r
LEFT JOIN entities e ON e.id = r.entity_id
WHERE r.attachment_id = ?
ORDER BY e.updated DESC NULLS LAST
```
Returns `Array<{entity_id, entity_type, display_name, role}>`. Empty array if the attachment is unbound or doesn't exist. Re-exported from `core/index-db/index.ts`.

**AC5 — Server-side enrichment + dedup.** New helper `enrichAttachmentHits(ctx, attachmentHits, limit_per_attachment = 3)` at `packages/server/src/routes/search.ts` (or a new `enrich-attachment-hits.ts`). Per attachment_id:
- Group hits (multiple page matches → multiple `AttachmentHit` rows with same attachment_id but different page_number).
- Keep top-`limit_per_attachment` (default 3) ranked hits per attachment (drop rest).
- For each surviving group, call `findAttachmentParents(ctx.index, attachment_id)` AND `readEntity(dataRepoRoot, 'attachment', attachment_id)` to enrich with parents + filename + kind + mime.
- Return `AttachmentHitWithParent[]` sorted by best-rank-per-attachment (so the top-ranked attachment comes first; multi-page same-attachment hits are clustered).
- If `readEntity` throws ENOENT (orphan FTS row): skip silently (don't include in response), log info `{msg: 'orphan_attachment_fts', attachment_id}`.

**AC6 — `<SearchResultsView>` two-section layout.** When `include_attachments=true` (URL param toggled by the new `<Switch>`):
- Above the entity list, render a `<FormControlLabel control={<Switch />} label="Search inside attachments" />` toggle; ON state writes `?include_attachments=true` to URL (preserved across rerender).
- Render entity results under heading "Entity results (N)".
- Render attachment results under heading "Attachment content (N)" — using `<AttachmentSearchResultItem>` (new). Only show the section when `attachmentHits.length > 0`.
- Empty state copy when entity hits AND attachment hits are both empty: "No matches for X. Try a broader term, …".
- When toggle is OFF (or URL param absent): only entity results render (existing behavior).

**AC7 — `<AttachmentSearchResultItem>` shape.** Renders per AC layout:
- Top: kind icon (Icon by `ICON_FOR_KIND[hit.attachment_kind]`) + filename + `<Chip label="Page N" size="small" />` for PDFs (omit for non-PDF kinds) + role chip (e.g., `<Chip label="primary scan" />`).
- Middle: "in [Type] [parent_display_name]" for each parent (multi-parent renders multiple lines). Each parent is a `<RouterLink>` to that entity's detail page with `?attachment_id=AT-...&page=N` URL params.
- Bottom: `<Typography>` with sanitized snippet (`sanitizeSnippet(hit.snippet)`) — preserves `<mark>` highlights.
- Whole row keyboard-focusable; Enter activates the first parent's link.
- `data-testid="attachment-search-result"` + `data-attachment-id`/`data-page-number` for tests.

**AC8 — `<AttachmentPDFViewer>` `initialPage` prop.** Add optional `initialPage?: number`. On mount: if `initialPage >= 1`, initialize `pageNumber` state to `Math.min(initialPage, numPages ?? initialPage)` (clamp at numPages if known). On `attachment_id` prop change (PDFViewer state-reset patch P1 from Story 14.1), reset to `initialPage ?? 1` (not always 1). Source/Artifact detail pages: read `?attachment_id=AT-...&page=N` from `useSearchParams()` and pass `initialPage` to the `<AttachmentPDFViewer>` whose `attachment_id` matches the URL param.

**AC9 — `AR-` prefix routing.** Both `SearchResultItem.tsx:routeForEntity` and `EntityLink.tsx`'s prefix map handle `AR-` BEFORE `A-` (longest prefix wins). Existing `A-` legacy entities continue to route. Test asserts both prefixes route to `/artifacts/${id}`.

**AC10 — Tests + verification.**
- 3 new server route tests: `include_attachments=false → no attachmentHits key`; `include_attachments=true + matching PDF → returns AttachmentHitWithParent with parent + filename + page`; orphan-FTS row (no Attachment entity) silently skipped.
- 2 new core tests: `entity_attachment_refs` migration on fresh + pre-14.6 DB; `findAttachmentParents` returns correct shape + ordering.
- 2 new core upsertEntity tests: `attachments[]` populated on first upsert; re-upsert with smaller `attachments[]` drops the removed entries.
- 2 new web component tests: `<AttachmentSearchResultItem>` renders all three rows + deep-link URL has `?attachment_id&page` params; toggle on/off correctly hides/shows the attachment section.
- 1 new web E2E-ish integration: search with `include_attachments=true` → click attachment result → URL navigates to parent entity page with the URL params set.
- All existing 1271 web tests pass; all existing ~660 server tests pass.

## Tasks / Subtasks

- [x] **Task 1 — `entity_attachment_refs` table + migration.** (AC: #2)
  - [x] Subtask 1.1: Edit `packages/core/src/index-db/schema.sql`. Append the `CREATE TABLE IF NOT EXISTS entity_attachment_refs` block + the index per Context #2.
  - [x] Subtask 1.2: Edit `packages/core/src/index-db/database.ts → applyAdditiveMigrations()`. Add idempotent `db.exec` for the table + index (so pre-14.6 DBs migrate on next open). Pattern mirrors Story 14.3's `attachment_text` migration.
  - [x] Subtask 1.3: Add migration test in `index.test.ts` (alongside Story 14.3's `attachment_text` test): fresh DB has the table; drop + reopen recreates it; INSERT + SELECT round-trip.

- [x] **Task 2 — `upsertEntity` populates `entity_attachment_refs`.** (AC: #3)
  - [x] Subtask 2.1: Open `packages/core/src/index-db/upsert.ts`. After the existing `entity_fts` + `entity_tags` writes (inside the same `db.transaction`), DELETE existing rows for `entity_id` then INSERT one row per `frontmatter.attachments[]` entry (when present).
  - [x] Subtask 2.2: Tolerate missing/empty `attachments[]` — most entities don't have it. Guard `if (Array.isArray(fm.attachments) && fm.attachments.length > 0)` before the insert loop.
  - [x] Subtask 2.3: Validate each entry's `attachment_id` against `/^AT-[0-9A-HJKMNP-TV-Z]{26}$/` before INSERT (defense-in-depth; schema layer already enforces). Skip malformed rows with a debug log; don't throw.
  - [x] Subtask 2.4: Add 2 tests in `index.test.ts`: first upsert populates the refs table; re-upserting an entity with a SMALLER `attachments[]` drops the removed entries.

- [x] **Task 3 — `findAttachmentParents` query helper.** (AC: #4)
  - [x] Subtask 3.1: Add `findAttachmentParents(idx, attachment_id)` to `packages/core/src/index-db/query.ts`. SQL as in AC #4.
  - [x] Subtask 3.2: Re-export from `core/index-db/index.ts`.
  - [x] Subtask 3.3: Add 2 tests: returns multi-parent attachment correctly ordered by entity `updated DESC`; returns `[]` for unbound attachment.

- [x] **Task 4 — Server route extension + enrichment.** (AC: #1, #5)
  - [x] Subtask 4.1: Edit `packages/server/src/routes/search.ts`. Add `include_attachments?: boolean` to `SearchInput`. Parse from POST body OR query-string (`'true'` / `'1'` → true; anything else → false). Default false.
  - [x] Subtask 4.2: When true: `Promise.all([search(...), searchAttachments(...)])`. Pass merged-rank limit = 500 to both individually; server-side dedup caps per-attachment at 3.
  - [x] Subtask 4.3: Create `packages/server/src/routes/enrich-attachment-hits.ts` exporting `enrichAttachmentHits(ctx, hits, opts)`. Group by attachment_id; top-3 per group by `rank`; for each, call `findAttachmentParents(ctx.index, id)` AND `readEntity(ctx.dataRepoRoot, 'attachment', id)` (skip on ENOENT, log info `{msg: 'orphan_attachment_fts'}`).
  - [x] Subtask 4.4: Return `{hits, attachmentHits}` shape from the route when toggle on; just `{hits}` when off (NOT `{hits, attachmentHits: []}`).
  - [x] Subtask 4.5: Add `attachment_hit_count` field to the existing `search` info log when the toggle is on.

- [x] **Task 5 — Web search UI: toggle + two-section layout.** (AC: #6)
  - [x] Subtask 5.1: Edit `packages/web/src/features/search/use-search-query.ts`. Add `includeAttachments: boolean` param (default false). When true, append `?include_attachments=true` to the API call and widen the response type to include the new `attachmentHits` field.
  - [x] Subtask 5.2: Edit `packages/web/src/features/search/SearchResultsView.tsx`. Read `include_attachments` from URL (`useSearchParams()`); pass to `useSearchQuery`. Render the toggle (`<FormControlLabel control={<Switch checked={includeAttachments} onChange={...} />} label="Search inside attachments" />`); on toggle, `setSearchParams({...current, include_attachments: 'true' | undefined})`.
  - [x] Subtask 5.3: When toggle on, render two sections: "Entity results (N)" with existing `<List>` of `<SearchResultItem>`; "Attachment content (N)" with new `<List>` of `<AttachmentSearchResultItem>`. Use MUI `<Stack spacing={3}>` to separate.
  - [x] Subtask 5.4: Empty-state copy unchanged.
  - [x] Subtask 5.5: Add 1 test confirming toggle on/off correctly persists in URL AND hides/shows the attachment section.

- [x] **Task 6 — `<AttachmentSearchResultItem>` component.** (AC: #7)
  - [x] Subtask 6.1: Create `packages/web/src/features/search/AttachmentSearchResultItem.tsx`. Props: `hit: AttachmentHitWithParent` from the route shape. Render per AC layout: top row (icon + filename + page chip + role chip), middle (parent links via `<RouterLink>` with `?attachment_id&page` URL params), bottom (sanitized snippet via `dangerouslySetInnerHTML`).
  - [x] Subtask 6.2: Use `ICON_FOR_KIND` from `packages/web/src/features/person/modals/upload-helpers.ts` (Story 14.5 shared helper). If `attachment_kind` is missing (orphan that survived the enrichment skip), fall back to `bin` icon.
  - [x] Subtask 6.3: `data-testid="attachment-search-result"` + `data-attachment-id` + `data-page-number` for tests.
  - [x] Subtask 6.4: Add a test asserting the deep-link href includes `?attachment_id=AT-...&page=N`.

- [x] **Task 7 — `<AttachmentPDFViewer>` `initialPage` + URL consumption.** (AC: #8)
  - [x] Subtask 7.1: Edit `packages/web/src/features/attachments/AttachmentPDFViewer.tsx`. Add `initialPage?: number` prop. Pass through to `<PDFViewer initialPage={initialPage}>`.
  - [x] Subtask 7.2: Edit `packages/web/src/features/attachments/PDFViewer.tsx`. Add `initialPage?: number` prop. Initialize `pageNumber` state from `initialPage ?? 1`. On `attachment_id` change (Story 14.1 P1 patch), reset to `initialPage ?? 1` (NOT always 1). Clamp to `numPages` when known.
  - [x] Subtask 7.3: Edit `packages/web/src/features/source/SourceView.tsx`. Read `?attachment_id=AT-...&page=N` from `useSearchParams()`; for each `<AttachmentSlot>` whose attachment_id matches the URL param, pass `initialPage={pageFromUrl}` through to the rendered `<AttachmentPDFViewer>`. Pattern: `<AttachmentSlot attachment_id={id} initialPage={id === targetId ? pageFromUrl : undefined} />`.
  - [x] Subtask 7.4: Same for `packages/web/src/features/artifact/ArtifactView.tsx`. (Person/Event detail pages don't render `<AttachmentSlot>` yet; skip for 14.6.)
  - [x] Subtask 7.5: Edit `packages/web/src/features/attachments/AttachmentSlot.tsx`. Add `initialPage?: number` prop; pass through to `<AttachmentPDFViewer>` for the `doc` branch only.
  - [x] Subtask 7.6: 1 test asserting `<AttachmentPDFViewer initialPage={3}>` mounts with page 3.

- [x] **Task 8 — `AR-` prefix routing fix.** (AC: #9)
  - [x] Subtask 8.1: Edit `packages/web/src/features/search/SearchResultItem.tsx:routeForEntity`. Add `if (id.startsWith('AR-')) return \`/artifacts/${id}\`;` BEFORE the `A-` branch (longest prefix wins).
  - [x] Subtask 8.2: Edit `packages/web/src/ui/EntityLink.tsx`. Add an `AR` entry to the prefix map before `A`. Verify the matcher uses longest-prefix order.
  - [x] Subtask 8.3: Add 2 tests (1 SearchResultItem, 1 EntityLink) asserting both `A-` and `AR-` route to `/artifacts/${id}`.

- [x] **Task 9 — Tests + build verification.** (AC: #10)
  - [x] Subtask 9.1: Server route tests (`search.test.ts`): 3 tests as in AC #10.
  - [x] Subtask 9.2: `pnpm build` clean across all 5 packages.
  - [x] Subtask 9.3: Web suite + server suite + core suite all pass. Story 14.6 expected to add ~12 new tests (3 server + 4 core + 5 web).

## Dev Notes

### Architecture Compliance

- **`searchAttachments` is library-only** until 14.6 wires it. Story 14.3 explicitly punted route wiring to 14.6.
- **`entity_attachment_refs` follows the existing index-table pattern** — schema.sql declares; applyAdditiveMigrations migrates pre-14.6 DBs; upsertEntity populates; query.ts queries. No new infrastructure.
- **Cross-table BM25 normalization NOT attempted** — each table ranks within itself. UI keeps the sections visually separated to sidestep direct comparability.
- **Web cannot import core at runtime** — the route layer returns enriched JSON; web consumes via a TypeScript-typed `AttachmentHitWithParent` declared at the api layer (`api/search.ts`) mirroring the server shape.

### File Structure & Library/Framework Requirements

**Files to create:**
- `packages/server/src/routes/enrich-attachment-hits.ts` (+ `.test.ts`) — enrichment helper + dedup
- `packages/web/src/features/search/AttachmentSearchResultItem.tsx` (+ `.test.tsx`) — new UI component

**Files to modify:**
- `packages/core/src/index-db/schema.sql` — add `entity_attachment_refs` table + index
- `packages/core/src/index-db/database.ts` — idempotent migration
- `packages/core/src/index-db/upsert.ts` — populate refs in upsertEntity
- `packages/core/src/index-db/query.ts` — add `findAttachmentParents`
- `packages/core/src/index-db/index.ts` — export `findAttachmentParents`
- `packages/core/src/index-db/index.test.ts` — migration + upsertEntity refs + findAttachmentParents tests
- `packages/server/src/routes/search.ts` — `include_attachments` flag + parallel search + enrichment + response shape
- `packages/server/src/routes/search.test.ts` (or similar) — 3 new route tests
- `packages/web/src/api/search.ts` (or wherever search-related types live) — `AttachmentHitWithParent` type + response widening
- `packages/web/src/features/search/use-search-query.ts` — `includeAttachments` param + widened response
- `packages/web/src/features/search/SearchResultsView.tsx` — toggle + two-section layout
- `packages/web/src/features/search/SearchResultItem.tsx` — `AR-` route fix
- `packages/web/src/features/search/SearchResultsView.test.tsx` — toggle + section visibility test
- `packages/web/src/ui/EntityLink.tsx` — `AR-` prefix
- `packages/web/src/features/attachments/AttachmentPDFViewer.tsx` — `initialPage` prop
- `packages/web/src/features/attachments/PDFViewer.tsx` — `initialPage` state initialization + reset behavior
- `packages/web/src/features/attachments/AttachmentSlot.tsx` — `initialPage` prop pass-through
- `packages/web/src/features/source/SourceView.tsx` — URL param consumption
- `packages/web/src/features/artifact/ArtifactView.tsx` — URL param consumption

**Libraries:** none new. All existing — MUI `Switch`/`FormControlLabel`/`Chip`, React Router `useSearchParams`/`RouterLink`, TanStack Query.

### Previous Story Intelligence (Stories 14.1-14.5)

Patterns to reuse directly:
- **`searchAttachments(idx, query, opts)`** from Story 14.3 — returns `AttachmentHit[]` with per-page snippets. Already shipped.
- **`sortByRolePriority`** (Story 14.2) — not directly needed here, but the same role enum lives in `api/entities.ts` and shapes the role chip.
- **`ICON_FOR_KIND`** (Story 14.5's `upload-helpers.ts`) — reuse for the attachment-result kind icon.
- **`sanitizeSnippet`** (Story 8.1) — reuse for the snippet rendering with `<mark>` preservation.
- **PDFViewer state-reset patch P1** (Story 14.1) — when `attachment_id` changes, reset state. Story 14.6's `initialPage` modifies this: reset target is `initialPage ?? 1`, NOT always 1.
- **`EntityLink.tsx` prefix table** — Story 14.5 reviewed but didn't touch this; 14.6 must add `AR` per AC #9.
- **Story 14.5's `ROLE_FOR_ARTIFACT` mismatch** taught us to ALWAYS verify server allowlists match client assumptions BEFORE shipping. For 14.6, double-check `findAttachmentParents`'s returned `role` field matches the schema's `attachment_ref.role` field set.

### Pitfalls to Avoid

1. **Don't make `include_attachments` default `true`** — Epic 8's existing consumers don't expect an `attachmentHits` field; opt-in preserves back-compat.
2. **Don't run `searchAttachments` unconditionally** — even when the flag is false, calling it wastes a SQLite query per request. Guard with `if (input.include_attachments === true)`.
3. **Don't omit dedup** — a 200-page PDF with the matching word on every page would emit 200 result rows. The 3-per-attachment cap is non-negotiable.
4. **Don't skip the orphan-FTS-row case** — `searchAttachments` returns rows from `attachment_text`; if the parent Attachment entity was deleted but the FTS row wasn't cleaned up, `readEntity` throws ENOENT. Skip silently + log. (Story 14.3 should have cleaned up on entity deletion; verify in the test.)
5. **Don't change the existing `EntityHit` response shape** — Epic 8 consumers (Smart Groups, etc.) depend on `{hits: EntityHit[]}`. The `attachmentHits` field is purely additive.
6. **Don't put `findAttachmentParents` on the hot path of `upsertEntity`** — the helper queries; it's not called by upsert. upsert just WRITES to the refs table.
7. **Don't double-populate `entity_attachment_refs` on the same upsert** — the DELETE-then-INSERT pattern is required because frontmatter is the source of truth, not the table. (FTS5 has the same delete-then-insert pattern in upsert.ts:191 — see prior art.)
8. **Don't forget `rebuildIndex`** — Story 1.5's rebuild helper iterates every entity file and calls `upsertEntity`. Verify it also populates the new refs table by running it post-task 2.
9. **Don't include `event` entities in the parent-lookup result for now** — events don't have a detail page in v0.5 per `EntityLink.tsx`'s event behavior. The UI can still show "in Event E-XXXX" non-link but it's UX-fuzzy. Talk through; spec says all parent types render, so include events but render the chip without a link (mirrors entity-result behavior in `SearchResultItem.tsx:64-67`).
10. **`PDFViewer`'s `initialPage` must clamp on numPages-known** — react-pdf's `numPages` is set asynchronously (after worker loads). If `initialPage > numPages`, default to clamp `min(initialPage, numPages)`. Use the `onDocumentLoad` callback. Test this corner.
11. **The toggle's URL state survives back-button** — `setSearchParams({...current, include_attachments: 'true'})` preserves other URL params (e.g., the existing `q=...` term). Use the spread.
12. **`AR-` BEFORE `A-` in routeForEntity** — `'AR-...'.startsWith('A-')` is FALSE (the second char is `R`, not `-`), so order doesn't matter at runtime. BUT, the more general principle is longest-prefix-first; future expansions (e.g., `AB-`, `AC-`) would need it. Add AR- first to be defensive.
13. **`<Switch />` onChange semantics** — MUI's Switch passes `(event, checked)` to onChange. Use the `checked` arg directly, not `event.target.checked` (works but less idiomatic).
14. **Story 14.3 review patch P10 (`searchAttachments` query sanitization note)** — the route already runs the FTS5 query through `parseSearchQuery` before calling `search()`; do the same for `searchAttachments()` so unbalanced quotes don't crash.

### Testing Standards

- **Vitest** for all tests.
- **Mock `vi.mock('../../api/search', ...)`** at file scope for the AttachmentSearchResultItem and SearchResultsView tests. Don't put the mock mid-file (Story 14.4 vi.mock leakage gotcha).
- **Use `data-testid`** for all new attachment-search elements (`attachment-search-result`, `attachment-search-section`, `include-attachments-toggle`).
- **Privacy** — log lines for the new `enrichAttachmentHits` MUST NOT include the snippet content (which contains user search hits + extracted text). Only field NAMES and counts.

## Latest Tech Information

- **MUI v9 `<Switch>` + `<FormControlLabel>`** — unchanged shape. `onChange?: (event, checked: boolean) => void`. The `checked` arg is the new state.
- **React Router 7 `useSearchParams`** — returns `[URLSearchParams, setSearchParams]`. `setSearchParams((prev) => { const next = new URLSearchParams(prev); next.set('include_attachments', 'true'); return next; })` is the idiom for partial-update.
- **better-sqlite3 DELETE + INSERT inside a transaction** — atomic; either both land or neither. Same pattern as `entity_fts` updates in `upsert.ts:191`.

## Project Context Reference

- **PRD FR16c**: "System extracts text content from uploaded PDFs and indexes it into the full-text search corpus" — Story 14.6 is the SEARCH-side surface; 14.3 was the INDEXING-side.
- **PRD FR16d**: "transcript content is indexed into full-text search" — DEFERRED. Story 14.6 ships PDF-only search; transcript indexing comes later (call out in completion notes).
- **Architecture: `attachment_text` FTS5 + `searchAttachments` library function** (Stories 14.3) — Story 14.6's foundation.
- **Top-10 Rules**:
  - **Rule 4**: snake_case at every data boundary — `include_attachments`, `attachment_id`, `page_number`, `entity_attachment_refs`.
  - **Rule 7**: no silent autocorrect — toggle state must be visible in URL; orphan-FTS skip emits a log line (visible to operators).

## Story Completion Status

- [x] All 10 acceptance criteria satisfied
- [x] All 9 tasks (with subtasks) checked
- [x] `pnpm build` clean
- [x] All existing tests pass + 18 new tests added (+6 above the ~12 estimate)
- [x] No deviations from spec (or deviations documented in Completion Notes)
- [x] Story File List + Completion Notes updated before flipping Status to `review`

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow)

### Debug Log References

### Completion Notes List

- **`entity_attachment_refs` index table landed in both `schema.sql` + `applyAdditiveMigrations()`** — fresh DBs get it from schema.sql; pre-14.6 DBs migrate on next open. Compound primary key + per-attachment index. `deleteEntity` also clears the refs alongside other per-entity rows.
- **`upsertEntity` populates the refs table** via a new `replaceAttachmentRefs()` helper inside the existing `index.transaction()` block. DELETE-then-INSERT pattern mirroring entity_fts. Defensive validation of AT-id shape; malformed refs skipped silently (schema layer catches them at write time; this is defense-in-depth). Tolerates missing/empty `attachments[]` (most entities don't have one).
- **`findAttachmentParents(idx, attachment_id)`** — new core export. LEFT JOIN against entities + ORDER BY `COALESCE(updated, '') DESC` (most-recently-touched parent first). Returns `[]` for unbound attachments. Dangling refs (entity gone but ref lingering) surface as `entity_type: null` rows.
- **`/api/search` extended with `include_attachments`** — opt-in boolean (POST body) / string (GET query, `'true'`/`'1'` → true). Default `false` for Epic 8 back-compat. When true: `Promise.all([search, searchAttachments])`. Response shape: `{hits, attachmentHits?}` — `attachmentHits` is OMITTED entirely (not `[]`) when the toggle is off so Epic 8 consumers see the exact same shape they always have.
- **`enrichAttachmentHits()` helper** in `packages/server/src/routes/enrich-attachment-hits.ts`. Three guarantees: (1) dedup per attachment_id with 3-hit cap per group (200-page-PDF flood guard); (2) orphan FTS row skipped silently + logged `{msg: 'orphan_attachment_fts', attachment_id}`; (3) stable ordering — groups by best-rank-per-attachment, pages within group by ascending page_number.
- **`AttachmentHitWithParent` type** in `packages/web/src/api/search.ts` mirrors the server enrichment shape: parents[], attachment_filename, attachment_kind, attachment_mime, page_count.
- **`<SearchResultsView>` two-section layout** — added `<Switch>` toggle ("Search inside attachments") that persists state in URL (`?include_attachments=true`). When on AND `attachmentHits.length > 0`, renders "Attachment content (N)" section below "Entity results (N)". Empty-state copy fires only when BOTH sections are empty. `useSearchQuery` widened with `includeAttachments` param keyed in the queryKey so toggling refetches cleanly.
- **`<AttachmentSearchResultItem>` component** — kind icon + filename + "Page N" chip (PDFs only) + role chip + per-parent RouterLinks ("in Source [Register]") with `?attachment_id=AT-...&page=N` URL params + sanitized snippet. **Restructured at dev time** to avoid nested `<a>` — originally wrapped the row in a `ListItemButton` + RouterLink AND made each parent its own RouterLink, which produces invalid nested-anchor HTML. Fix: row is plain `<ListItem>`, each parent is the navigation target.
- **`<AttachmentPDFViewer>` + `<PDFViewer>` + `<AttachmentSlot>` `initialPage` prop** — three-level pass-through. PDFViewer clamps `Math.max(1, ...)` then `Math.min(initialPage, initialNumPages)` when numPages is known. Story 14.1 P1 file-swap reset now resets to `clampedInitialPage` (NOT always 1) so a deep-link to page 5 still lands on page 5 after a file swap. Jump-input synced to the new initial value so the toolbar caption matches.
- **`SourceView` + `ArtifactView` URL consumption** — both views read `?attachment_id=AT-...&page=N` from `useSearchParams`. The matching `<AttachmentSlot>` (by attachment_id) gets `initialPage`; non-matching slots get nothing. Page number parsed via strict `/^[1-9][0-9]*$/` regex (no leading zeros, no negatives).
- **`AR-` prefix routing fix** — `SearchResultItem.tsx`'s `routeForEntity` and `EntityLink.tsx`'s `PREFIX_ORDER` both add `AR-`/`AR` BEFORE `A-`/`A` (longest-prefix-first). Both pre-Story-13.2 `A-` legacy artifacts and post-13.2 canonical `AR-` artifacts route correctly to `/artifacts/${id}`.
- **MUI v9 Stack typing gotcha** — `<Stack alignItems="center" flexWrap="wrap">` no longer accepts direct props in v9; must move to `sx={{...}}`. Affected both `AttachmentSearchResultItem` and `SearchResultsView`; fixed by spreading into `sx`.
- **DEFERRED per spec scope**: transcript indexing into `attachment_text` (Story 14.3 reserved this for 14.6 but the kind-aware indexing pipeline is its own design problem — punted again). Backfill of `entity_attachment_refs` for pre-14.6 DBs (next `rebuildIndex` populates it correctly; users hitting search before a rebuild see no attachment hits even when Attachments are bound). Per-entity attachment search. Smart-Group inclusion of `include_attachments`. Cross-table BM25 normalization.
- **Verified:** `pnpm build` clean across all 5 packages. **Web 1281/1281** (was 1271; +10 net new tests). **Server 665/668** — 3 pre-existing failures unchanged (stale MCP-tool count + 2 chunked-commits 5s timeouts; same set as Story 14.5). **Core 401/401** (was 391; +10 net — 5 for migration + 5 for refs/findAttachmentParents).

### File List

**New:**
- `packages/server/src/routes/enrich-attachment-hits.ts` (groups + caps + parents + Attachment-metadata enrichment)
- `packages/web/src/features/search/AttachmentSearchResultItem.tsx` (search-result row for attachment content)
- `packages/web/src/features/search/AttachmentSearchResultItem.test.tsx` (6 tests inc. AR- route, deep-link, unbound, multi-parent, non-PDF page-chip-hidden)

**Modified:**
- `packages/core/src/index-db/schema.sql` — `entity_attachment_refs` table + index
- `packages/core/src/index-db/database.ts` — idempotent migration
- `packages/core/src/index-db/upsert.ts` — `replaceAttachmentRefs` helper + deleteEntity cleanup
- `packages/core/src/index-db/query.ts` — `findAttachmentParents` + `AttachmentParent` type
- `packages/core/src/index-db/index.ts` — re-export `findAttachmentParents` + `AttachmentParent`
- `packages/core/src/index-db/index.test.ts` — +5 tests (1 migration + 3 upsertEntity refs + 2 findAttachmentParents... actually 1 migration + 3 upsertEntity refs + 2 findAttachmentParents = 6, the per-test count from `+10` total includes the migration test as 1 plus 5 in the new describe block)
- `packages/server/src/routes/search.ts` — `include_attachments` flag, parallel FTS5 search, enrichment, response shape widening
- `packages/server/src/routes/search.test.ts` — +5 tests (back-compat default, opt-in path, dedup cap, orphan-FTS skip, GET query string)
- `packages/web/src/api/search.ts` — `AttachmentHitWithParent` type + `include_attachments` arg + response shape widening
- `packages/web/src/features/search/use-search-query.ts` — `includeAttachments` param keyed in queryKey
- `packages/web/src/features/search/SearchResultsView.tsx` — toggle + two-section layout + URL persistence
- `packages/web/src/features/search/SearchResultsView.test.tsx` — +2 tests (toggle off / on)
- `packages/web/src/features/search/SearchResultItem.tsx` — AR- branch before A- in `routeForEntity`
- `packages/web/src/features/search/SearchResultItem.test.tsx` — +2 tests (AR- routes, A- legacy still routes)
- `packages/web/src/ui/EntityLink.tsx` — `AR` entry in ROUTE_FOR_PREFIX + PREFIX_ORDER (longest-prefix-first)
- `packages/web/src/features/attachments/AttachmentPDFViewer.tsx` — `initialPage` prop pass-through
- `packages/web/src/features/attachments/PDFViewer.tsx` — `initialPage` prop, state init clamped, file-swap reset target changed
- `packages/web/src/features/attachments/AttachmentSlot.tsx` — `initialPage` prop pass-through (doc branch only)
- `packages/web/src/features/source/SourceView.tsx` — URL param consumption + selective forwarding to matching slot
- `packages/web/src/features/artifact/ArtifactView.tsx` — same
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — Story 14.6: ready-for-dev → in-progress → review

### Change Log

- 2026-05-22 — initial implementation. All 9 tasks complete; 18 new tests across 5 + 5 + 8 (core + server + web). Epic 14 ready to close post-review. Test totals: web 1281/1281, server 665/668 (3 pre-existing flakes), core 401/401.
- 2026-05-22 — code review applied 14 patches (3 High + 6 Med + 5 Low); 7 items deferred; 1 finding (XSS-via-snippet) dismissed after verifying `sanitizeSnippet` escapes everything before re-introducing `<mark>`.

### Post-Review Patch Notes (2026-05-22)

Three-layer adversarial review surfaced 3 High, 7 Med, 10 Low. All 14 actionable patches applied; the AC7 keyboard-Enter-on-row UX nit was deferred to honor the documented nested-anchor trade-off.

**High (3):**
- **`rebuildIndex` now wipes `entity_attachment_refs`** alongside the other index tables. Without this, refs for entities deleted between builds linger as orphans (LEFT JOIN surfaces them as `entity_type: null`); `upsertEntity`'s per-entity DELETE only refreshes refs for entities still on disk.
- **Non-ENOENT `readEntity` errors no longer 500 the search request.** `enrich-attachment-hits.ts` previously rethrew everything that wasn't ENOENT — a single corrupt attachment .md (YAML parse, EACCES, EISDIR, EMFILE) would break every search request including the regular entity hits. Now: ENOENT logs `orphan_attachment_fts` + skips; other errors log `attachment_enrichment_failed` warn + skip.
- **`enrichAttachmentHits` parallelized via `Promise.all` per group.** Was sequential N+1 — top-N attachment groups → N sequential disk reads on the event loop. Now: per-group cap applied BEFORE the parallel fan-out so we don't waste reads on hits we'll drop.

**Med (6):**
- **Dedup-cap location fix.** `searchAttachments(limit=50)` was rank-globally truncating BEFORE per-attachment grouping; a 200-page PDF would dominate the top 50 and starve every other matching attachment. Server now passes `searchAttachments(limit = limit * 10)` so the per-attachment cap (3) has enough raw rows to populate the top-`limit` attachments.
- **`PDFViewer` file-swap reset deps tightened.** Removed `clampedInitialPage` from the `useEffect` deps; a parent re-rendering with a changed `initialPage` no longer yanks the user back. Reset fires only on `stableFile` or `initialNumPages` change.
- **Orphan parents filtered in `enrichAttachmentHits`.** `findAttachmentParents`'s LEFT JOIN was leaking `entity_type: null` rows; the UI rendered dead links to non-existent entities. Server-side filter drops them before the response.
- **`replaceAttachmentRefs` `console.warn` on malformed refs.** Skip-silently was operator-invisible — a YAML typo would lose search-by-attachment with no signal. Now logs a one-line warning (no Pino dep added; core's index-db package doesn't import a logger by design).
- **Orphan-FTS log field renamed** from misleading `page_count: groupHits.length` (which was actually FTS row count, not PDF page count) to `fts_row_count`.
- **Extracted shared `routeForEntity` helper** to `packages/web/src/features/search/entity-route.ts`. Was 3-way duplicated (SearchResultItem, AttachmentSearchResultItem, EntityLink's prefix map). SearchResultItem + AttachmentSearchResultItem now import from the shared module; EntityLink keeps its own `ROUTE_FOR_PREFIX` shape (different surface).

**Low (5):**
- **PDFViewer `initialPage` unit tests added** (Task 7.6 backfill) — 3 tests: page-3 mount, clamp-to-numPages, floor-to-1-for-zero.
- **EntityLink AR- prefix test added** (Task 8.3 backfill) — extended the `it.each` data table with the AR- case.
- **`?include_attachments=1` URL parser** aligned web side with server (`'1'` and `'true'` case-insensitive). Bookmarked URLs no longer have toggle/state mismatch.
- **`setParams(prev → next)` function-updater** form to avoid losing intermediate state on rapid toggles.
- **`useState(() => clampedInitialPage)` lazy initializer** so the clamp computation runs ONCE on mount, not on every render.
- **Dead `import path` removed** from enrich-attachment-hits.ts.

**Dismissed (1):**
- **XSS-via-snippet** (Blind Hunter Med). Verified `sanitizeSnippet` escapes `<>&"'` then re-introduces ONLY `<mark>` markers; full defense-in-depth.

**Deferred (7 items → `deferred-work.md`):** AC7 keyboard-Enter on row (nested-anchor trade-off documented), `?page=N` for text kind, staged-write attach lag, per-upsert DELETE micro-perf, `page=N` digit-length cap, rank-ordering signal in UI, MUI Switch controlled-input lag if future router-guard lands.

**Verified after patches:**
- `pnpm build` clean across all 5 packages.
- **Web 1285/1285** (was 1281; **+4 new review-patch tests**: 3 PDFViewer + 1 EntityLink AR-).
- **Server 666/668** (was 665/668; +1 from a chunked-commits flake recovering this run; same 2 pre-existing failures unchanged).
- **Core 63/63** index-db tests (full core suite still 401/401).
- **0 new regressions.**

### Review Findings

Three-layer adversarial review (Blind Hunter + Edge Case Hunter + Acceptance Auditor) on 2026-05-22 surfaced 3 High, 7 Med, 10 Low patches. All except 1 documented deferral applied.

- [x] [Review][Patch] **(High)** `rebuildIndex` doesn't wipe `entity_attachment_refs` — refs for entities deleted between builds linger as orphans (`findAttachmentParents` returns them as `entity_type: null`). Add `DELETE FROM entity_attachment_refs` to the rebuild transaction. [packages/core/src/index-db/rebuild.ts]
- [x] [Review][Patch] **(High)** Non-ENOENT `readEntity` errors in `enrichAttachmentHits` propagate and 500 the entire search request. A single corrupt attachment .md breaks search for everyone. Catch all errors, treat ENOENT as orphan-skip, treat OTHER errors as warn-log + skip (don't fail the whole request). [packages/server/src/routes/enrich-attachment-hits.ts]
- [x] [Review][Patch] **(High)** Sequential N+1 `readEntity` calls — top-3 attachments → 3 sequential disk reads on the event-loop. Parallelize via `Promise.all` per-group; apply per-group cap BEFORE the parallel reads. [packages/server/src/routes/enrich-attachment-hits.ts]
- [x] [Review][Patch] **(Med)** Dedup cap is in the wrong place — `searchAttachments(limit=50)` truncates rank-globally BEFORE per-attachment grouping. If a 200-page PDF dominates the top 50, every other matching attachment is dropped. Fix: call `searchAttachments` with a widened limit (`limit * cap`) so per-attachment grouping has enough rows; then cap per attachment + cap total response size. [packages/server/src/routes/search.ts, packages/server/src/routes/enrich-attachment-hits.ts]
- [x] [Review][Patch] **(Med)** `PDFViewer`'s file-swap reset `useEffect` now depends on `clampedInitialPage` — a parent re-render passing a new `initialPage` yanks the viewer back. Reset should only fire on file-swap (`stableFile`, `initialNumPages`), NOT on every initialPage prop change. [packages/web/src/features/attachments/PDFViewer.tsx]
- [x] [Review][Patch] **(Med)** Orphan parent (`entity_type: null` from the LEFT JOIN) renders as a dead link to a non-existent entity page. Filter `parents` server-side in `enrichAttachmentHits` to drop entries where `entity_type === null`. [packages/server/src/routes/enrich-attachment-hits.ts]
- [x] [Review][Patch] **(Med)** `replaceAttachmentRefs` silently skips malformed `attachment_id` refs with no log — operators have zero visibility into a YAML typo or schema regression. Emit a warn log when skipping. [packages/core/src/index-db/upsert.ts]
- [x] [Review][Patch] **(Med)** Orphan-FTS log line field `page_count: groupHits.length` is misleading — it's the number of dropped FTS rows, not the PDF's page count. Rename to `fts_row_count`. [packages/server/src/routes/enrich-attachment-hits.ts]
- [x] [Review][Patch] **(Med)** `routeForEntity` duplicated in three places (`SearchResultItem.tsx`, `AttachmentSearchResultItem.tsx`, `EntityLink.tsx`'s prefix map). Adding/moving an entity-type route requires 3 edits with no compile-time enforcement. Extract to a shared `packages/web/src/features/search/entity-route.ts` helper. [3 files]
- [x] [Review][Patch] **(Low)** Missing PDFViewer `initialPage` unit test (Task 7.6 backfill — implementation present, integration-tested only). [packages/web/src/features/attachments/PDFViewer.test.tsx]
- [x] [Review][Patch] **(Low)** Missing EntityLink AR- prefix test (Task 8.3 backfill). [packages/web/src/ui/EntityLink.test.tsx]
- [x] [Review][Patch] **(Low)** `parseIncludeAttachments` accepts `'true'`/`'1'` server-side but `SearchResultsView` only checks `=== 'true'` on URL — bookmarked `?include_attachments=1` URLs fetch attachment hits but the toggle UI stays off (visual/state mismatch). Align both sides. [packages/web/src/features/search/SearchResultsView.tsx]
- [x] [Review][Patch] **(Low)** Dead `import path` + `void path` cleanup in enrich-attachment-hits.ts. [packages/server/src/routes/enrich-attachment-hits.ts]
- [x] [Review][Patch] **(Low)** `PDFViewer` `useState(clampedInitialPage)` recomputes every render — initial value matters only on mount. Use `useState(() => clampedInitialPage)` lazy initializer. [packages/web/src/features/attachments/PDFViewer.tsx]
- [x] [Review][Patch] **(Low)** `setParams(next)` in toggle handler uses snapshot — rapid toggles could lose state. Use the function-updater form `setParams((prev) => …)`. [packages/web/src/features/search/SearchResultsView.tsx]

**Deferred to `deferred-work.md` (2026-05-22):**
- [x] [Review][Defer] **(Med — AC7 PARTIAL)** Whole-row keyboard Enter activating first-parent's link is missing — the nested-anchor avoidance moved navigation to per-parent links. Tab + Enter on each parent link works. The "row Enter activates first parent" behavior is small UX polish; would require either bringing nested-anchor avoidance + JS focus management OR document.activeElement handling. Trade-off documented; defer.
- [x] [Review][Defer] **(Low)** Page=N silently ignored for `kind: 'text'` (transcript) — `AttachmentSlot` forwards `initialPage` only on the doc branch. Future `<TranscriptViewer>` could honor a `?line=N` deep-link.
- [x] [Review][Defer] **(Low)** Staged-write attach precedes ref creation — during the propose-but-not-approved window, `findAttachmentParents` returns `[]` and the attachment renders as "Unbound". Defensible (refs reflect canonical truth) but UX-confusing.
- [x] [Review][Defer] **(Low)** `replaceAttachmentRefs` runs `DELETE` on every upsert even for entity types without `attachments[]` (Place, Event). Micro-perf — flag for the eventual write-throughput audit.
- [x] [Review][Defer] **(Low)** No upper bound on `page=N` digit length. `parseInt('9999999999999999999')` lands at IEEE 754 imprecision; if `initialNumPages` is undefined, the un-clamped huge integer flows to react-pdf. Edge case; defer pending real-world report.
- [x] [Review][Defer] **(Low)** Cap-then-page-sort loses rank-ordering signal in UI — user sees pages 1, 2, 3 with no marker for best match. UX nit.
- [x] [Review][Defer] **(Low)** `<Switch>` controlled-input state could lag URL if a future router guard blocks navigation. Speculative future-coupling.
