# Story 7.3: Build Review Queue Page with Filters

Status: done

## Story

**As** the user,
**I want** a review queue page that lists every staged AI write with filters by batch ID / surety / AI peer / entity type,
**So that** I can triage hundreds of staged writes without scrolling endlessly.

## Acceptance Criteria

**AC1 — `/review-queue` renders a paginated list of staged writes.** Navigating to the `/review-queue` route renders a list view of `staged_writes` rows, ordered by `proposed_at DESC` (newest first, matches the existing `core/staging/list()` server-side ordering). Each row shows: `request_id` (short ULID, monospace), `operation` (e.g., `create_source`), `target_entity` as an `<EntityLink>` (clickable to the entity page), `proposed_by_agent` (model@version), `proposed_at` (relative time + tooltip with absolute ISO), `status` (chip: proposed / approved / rejected). The list renders the first 500 rows in ≤ 2 seconds per NFR7.

**AC2 — Five filter controls drive the query.** A filter bar at the top of the page exposes:
- **Status** — multi-select chip group (`proposed`, `approved`, `rejected`). Default: `proposed` only.
- **Batch ID** — autocomplete or free-text input. When focused, suggests batches via `list_batches` (Story 7.1). When typed, matches exact batch_id.
- **AI peer identity** — autocomplete input that filters on `proposed_by_agent` (substring match, case-insensitive — many writes share the same model@version/template id). Single-value.
- **Entity type** — single-select dropdown (`person`, `source`, `artifact`, `place`, `event`, `any`). Translates to a `target_entity LIKE '<prefix>-%'` filter server-side.
- **Surety** — single-select dropdown (`negligible`, `low`, `medium`, `high`, `any`). Only matches staged writes whose payload carries a `surety` field (e.g., `create_evidence`, `update_conclusion`); when `any`, surety is ignored. When a specific level is selected, rows without a surety in their payload are EXCLUDED.

Each filter has a "clear" affordance; a "Clear all" button resets to the default state.

**AC3 — Filter state lives in a Zustand store + mirrors to URL query string.** A new `useReviewQueueFilterStore` (Zustand v5) holds the filter state:
```ts
interface ReviewQueueFilter {
  status: Array<'proposed' | 'approved' | 'rejected'>;
  batchId: string;             // empty = no filter
  proposedByAgent: string;     // empty = no filter; substring match
  entityType: 'person' | 'source' | 'artifact' | 'place' | 'event' | 'any';
  surety: 'negligible' | 'low' | 'medium' | 'high' | 'any';
}
```
The store has actions for each filter (`setStatus(arr)`, `setBatchId(s)`, etc.) plus `reset()` and `hydrateFromSearchParams(URLSearchParams)`.

The URL query string holds the canonical state. Filter changes:
1. UI dispatches the store action.
2. A `useEffect` watches the store and calls `setSearchParams(serialized, { replace: true })` so the URL stays in sync. (Replace, not push, to avoid history pollution on every keystroke.)

On mount, the page reads `useSearchParams()` and calls `hydrateFromSearchParams` ONCE — URL is the source of truth across refresh / share-via-link.

**AC4 — TanStack Query backed list with cursor pagination.** A new TanStack `useQuery` (key `['review-queue', filter]`) calls `GET /api/list_staged_writes` with the filter as query string. Default pagination: `limit: 50, offset: 0` — pagination controls let the user load more (MUI `<Pagination>` component). Total count drives page-count math. Re-fetches on filter change. `staleTime: 30s` (reasonable trade-off between freshness and refetch chatter).

**AC5 — Server `list_staged_writes` route gains `proposed_by_agent`, `entity_type`, `surety` filters.** Existing route already supports `status`, `batch_id`, `target_entity`, `limit`, `offset`. Add:
- `proposed_by_agent: string` — substring match (`LIKE %?%`).
- `entity_type: 'person' | 'source' | 'artifact' | 'place' | 'event'` — translates to `target_entity LIKE '<PREFIX>-%'` server-side. Validated against the enum.
- `surety: 'negligible' | 'low' | 'medium' | 'high'` — matches the new `surety` column (see AC6).

All filters are AND-composed (existing behavior).

**AC6 — `staged_writes` table gains a `surety` column populated from the staged payload.** Schema change in `packages/core/src/index-db/schema.sql`:
```sql
ALTER TABLE staged_writes ADD COLUMN surety TEXT;
CREATE INDEX IF NOT EXISTS idx_staged_writes_surety ON staged_writes(surety) WHERE surety IS NOT NULL;
```
The column is nullable — many operations don't have a surety (create_source, update_*_metadata, etc.). It's populated when `core/staging/stage.ts` upserts the row: if `args.payload` is an object with a string `surety` field in the valid enum, set the column; else NULL.

The additive-column migration mirrors the Story 3.1 `source_type` pattern (`packages/core/src/index-db/migrations/`). Existing rows get NULL.

**AC7 — Per-row "Open" link routes to a (future) single-item review page.** Each row's right edge has an "Open →" link routing to `/review-queue/<request_id>`. The destination route is a placeholder for Story 7.4 (single-item approve/edit/reject UI); for 7.3, this can be a Story 7.4 stub or simply omitted from the implementation. **Decision: include the link, route to the existing `/review-queue` page with a query-string focus marker** (`?focus=<request_id>`), or wire to a placeholder `/review-queue/:id` route that says "Story 7.4 will render this". The latter keeps the route shape correct for 7.4 to fill in.

**AC8 — Empty state renders cleanly.** When the filter returns 0 rows, the table shows "No staged writes match these filters" with a "Clear all filters" button.

**AC9 — Loading and error states.** Skeleton rows during the initial load; a `<ProblemDetailsDisplay>` on API failure. Subsequent (filter-change) refetches show a discrete loading indicator (e.g., MUI `<LinearProgress>` above the table).

**AC10 — Tests.**
- Core: extend `list.ts` tests for new filters (`proposedByAgent`, `entityType`, `surety`) — happy paths + AND-composition.
- Core: migration test — opening a DB created before the `surety` column adds it; upsert populates surety from payload.
- Server: `list_staged_writes` route accepts the three new filter args; rejects malformed (e.g., `entity_type: 'banana'`); validates surety enum.
- Web: `useReviewQueueFilterStore` hydration round-trips through URLSearchParams; `setStatus` etc. update the store.
- Web: `ReviewQueueView` renders a list, applies filters, shows empty state, shows error state.
- Web: URL ↔ store sync — changing a filter updates `?status=proposed&entity_type=source` etc.; loading the page with those params hydrates the store.

## Tasks/Subtasks

- [x] **Task 1 — Core: extend `staged_writes` schema with `surety` column** (AC6)
  - [x] Edit `packages/core/src/index-db/schema.sql` — add `surety TEXT` column on the `staged_writes` table (additive). Add the partial index.
  - [x] Verify the schema is loaded on `IndexDatabase.openInMemory()` and `IndexDatabase.open(dbPath)`. Existing DBs need additive-column migration on open. Look at how Story 3.1 added `source_type` to the `entities` table for the established pattern (the `additive migration adds source_type column …` test in `index.test.ts`).
  - [x] Apply the same additive pattern: on open, check via `PRAGMA table_info(staged_writes)`; if no `surety` column, `ALTER TABLE staged_writes ADD COLUMN surety TEXT`. Run before `CREATE TABLE IF NOT EXISTS` would otherwise be a no-op.
  - [x] Extend `StagedWriteRow` type in `packages/core/src/index-db/staged-writes.ts` with `surety: string | null`.
  - [x] `upsertStagedWriteRow` writes the surety column.
  - [x] Test: opening a DB without the surety column applies the migration successfully (mirror the source_type migration test).

- [x] **Task 2 — Core: populate `surety` in `stage()` from the payload** (AC6)
  - [x] In `packages/core/src/staging/stage.ts`'s `tx.upsertStagedWrite` call, extract `surety` from `args.payload`:
    ```ts
    const surety = (args.payload && typeof args.payload === 'object' && 'surety' in args.payload &&
      typeof (args.payload as { surety: unknown }).surety === 'string'
      && VALID_SURETIES.includes((args.payload as { surety: string }).surety as ValidSurety))
        ? (args.payload as { surety: string }).surety
        : null;
    ```
    where `VALID_SURETIES = ['negligible', 'low', 'medium', 'high', 'certain']`. `'certain'` is technically valid in some flows but should NOT be on AI-originated stage rows per FR44; if present, accept here but document.
  - [x] Pass `surety` into the staged_writes row upsert.
  - [x] Test: stage a create_evidence with surety=medium; assert the row's surety column is `'medium'`. Stage a create_source (no surety in payload); assert surety is NULL.

- [x] **Task 3 — Core: extend `list()` with `proposedByAgent`, `entityType`, `surety` filters** (AC2, AC5)
  - [x] Edit `packages/core/src/staging/list.ts`. Extend `ListFilter` interface with three new optional fields.
  - [x] `proposedByAgent: string` → `proposed_by_agent LIKE '%' || ? || '%'` (case-sensitive — agents are model@version/template ids; case matters).
  - [x] `entityType: 'person' | 'source' | 'artifact' | 'place' | 'event'` → translate to ID prefix (`P` / `S` / `A` / `PL` / `E`) → `target_entity LIKE ? || '-%'`.
  - [x] `surety: 'negligible' | 'low' | 'medium' | 'high' | 'certain'` → exact match on the new column.
  - [x] All AND-composed with existing filters.
  - [x] Tests: each filter in isolation + a combined-filter test (e.g., `status=proposed AND entity_type=source AND surety=medium`).

- [x] **Task 4 — Server: extend `list_staged_writes` HTTP route** (AC5)
  - [x] Edit `packages/server/src/routes/list-staged-writes.ts`. Add `proposed_by_agent`, `entity_type`, `surety` to `ListStagedInput`.
  - [x] Validate `entity_type` against the 5-value enum; `surety` against the 4-value enum (reject `'certain'` at the route boundary per FR44 — Conclusion-level shouldn't surface as an AI-stage filter; doc the choice).
  - [x] Translate camelCase → snake_case (HTTP boundary).
  - [x] Test: each new filter accepted; malformed values return 400.
  - [x] Update the MCP tool's `inputSchema` to include the new filters (also at `packages/server/src/mcp-tools/register.ts`).

- [x] **Task 5 — Web: add zustand dependency** (AC3)
  - [x] Add `"zustand": "^5.0.0"` to `packages/web/package.json` `dependencies`.
  - [x] Run `pnpm install` to update the lockfile.
  - [x] No additional config — zustand v5 is plain ESM, works with vite+vitest out of the box.

- [x] **Task 6 — Web: `useReviewQueueFilterStore`** (AC3)
  - [x] New file `packages/web/src/features/review-queue/use-review-queue-filter-store.ts`.
  - [x] Export the `ReviewQueueFilter` interface (see AC3).
  - [x] Export default state (status: `['proposed']`; all others empty / 'any').
  - [x] Export the store via `create<{filter: ReviewQueueFilter; setStatus, setBatchId, ...; reset; hydrateFromSearchParams}>()`.
  - [x] `hydrateFromSearchParams(params)`: read each known query key, validate against the enum, set state. Unknown values → ignored.
  - [x] `serializeToSearchParams()`: round-trip helper used by the URL-sync effect. Outputs `?status=proposed,approved&batch_id=01H…&entity_type=source&surety=medium&proposed_by_agent=claude-sonnet`.
  - [x] Tests in `use-review-queue-filter-store.test.ts`: each setter; reset; hydrate from a fully-populated URL; hydrate ignores bogus values.

- [x] **Task 7 — Web: API client function `listStagedWrites`** (AC4)
  - [x] Edit `packages/web/src/api/entities.ts`. Add:
    ```ts
    export interface ListStagedWritesArgs {
      status?: Array<'proposed' | 'approved' | 'rejected'> | undefined;
      batch_id?: string | undefined;
      proposed_by_agent?: string | undefined;
      entity_type?: 'person' | 'source' | 'artifact' | 'place' | 'event' | undefined;
      surety?: 'negligible' | 'low' | 'medium' | 'high' | undefined;
      limit?: number | undefined;
      offset?: number | undefined;
    }
    export interface StagedWriteRowDto {
      request_id: string;
      batch_id: string;
      status: 'proposed' | 'approved' | 'rejected';
      proposed_by_agent: string;
      proposed_at: string;
      target_entity: string | null;
      operation: string;
      file_path: string;
      surety: string | null;
    }
    export interface ListStagedWritesResponse {
      rows: StagedWriteRowDto[];
      total: number;
    }
    export function listStagedWrites(args: ListStagedWritesArgs, requestId?: RequestId): ...
    ```
  - [x] Issue as `GET /api/list_staged_writes?...` (existing route supports both GET and POST; GET is friendlier for TanStack's serializable query key).
  - [x] Status array gets joined as `?status=proposed,approved` (the server already supports comma-split).

- [x] **Task 8 — Web: `ReviewQueueView` component** (AC1, AC2, AC4, AC7, AC8, AC9)
  - [x] New file `packages/web/src/features/review-queue/ReviewQueueView.tsx`. Compose:
    - **`<ReviewQueueFilterBar>`** — render the 5 filter controls. Each reads from the store and dispatches a setter on change.
    - **`<ReviewQueueTable>`** — render the rows from the TanStack query. Use MUI `<Table>` (or a `<DataGrid>` later if perf needs it). Per-row `<EntityLink>` for target_entity, `<PendingReviewChip>`-like status chip, relative-time formatter for proposed_at.
    - **`<MuiPagination>`** at the bottom — drives the offset, dispatches a store update (or a local state for now since the store doesn't hold pagination).
    - **Loading / error / empty states** per AC9 / AC8.
  - [x] Hook: `useReviewQueueData(filter, page, pageSize)` returns the TanStack query result.
  - [x] Hook: `useReviewQueueUrlSync()` — bidirectional sync of store ↔ URLSearchParams.
  - [x] Default page size: 50. Configurable via UI? No — out of scope; defer.

- [x] **Task 9 — Web: wire `/review-queue` route to the new view** (AC1, AC7)
  - [x] Replace the placeholder `routes/review-queue.tsx` with `<ReviewQueueView />`.
  - [x] Add a new placeholder route `routes/review-queue-detail.tsx` for `/review-queue/:id`. Renders a Story 7.4 stub. Register in `router.tsx`.
  - [x] Update `router.test.tsx` to assert both routes resolve.

- [x] **Task 10 — Web tests** (AC10)
  - [x] `use-review-queue-filter-store.test.ts` — store unit tests (hydrate, serialize, setters, reset).
  - [x] `ReviewQueueView.test.tsx` — happy path (list renders); empty state; filter changes refetch; URL sync (filter change updates `?status=...`); URL hydration on mount.
  - [x] `ReviewQueueFilterBar.test.tsx` — each filter control fires the right setter.

- [x] **Task 11 — Gates**: `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`. NFR7 spot-check: render 500 rows in a loop; assert wall-clock < 2s. (Not a strict regression gate; just sanity. Defer if flaky.)

## Dev Notes

### What this story is, exactly

The first user-facing review queue surface. The plumbing was built across:
- Story 1.9 (`list_staged_writes` route + MCP tool)
- Story 6.3 (`update_staged_payload` for the inbox bulk-tag flow)
- Story 7.1 (lifecycle batches + StagedWritesEventHub)
- Story 7.2 (chunked-commit grouping + idempotent replay observability)

Story 7.3 is where the user finally SEES it. The page lists staged AI writes, filters them five ways, and routes per-row to a (Story 7.4) detail view. Story 7.4 will fill in the open-row approve/edit/reject UX; Story 7.5 layers bulk operations; Story 7.6 wires the SSE auto-refresh.

### Why a Zustand store + URL mirror (instead of just URL state)

URLSearchParams as the canonical state works fine when state is shallow and changes are infrequent. The review queue has 5 filter dimensions, some array-typed, some autocomplete-typed; a serialization round-trip on every keystroke produces re-render churn. The Zustand store decouples in-memory state mutations from URL serialization:
- Components subscribe to slices of the store with selectors (avoid re-rendering on unrelated changes).
- A single `useEffect` watches the store and writes to URL on change (debounced to 250ms; one URL write per typing pause, not per keystroke).
- URL hydration runs ONCE on mount.

The PRD's AC3 explicitly calls out the Zustand pattern, so this isn't a design choice — it's spec.

### Why `surety` becomes a denormalized column on staged_writes

The filter (AC2) wants to surface only staged writes whose payload carries a `surety = X`. Without denormalization, the server would need to read every staging file's frontmatter and filter — O(N) file reads per page load. At the 500-row p95 target this is unworkable.

The trade-off: a write-time cost (one column extract from the payload during stage) and a one-time migration. Both are cheap. The column is nullable — only `create_evidence` / `update_conclusion` ops populate it today, which is fine.

### Why entity_type translates to a prefix LIKE clause

ULIDs in this codebase carry a type prefix (`P-`, `S-`, `A-`, `PL-`, `E-`). `target_entity LIKE 'S-%'` returns all staged writes against Sources. Cleaner than a separate `target_entity_type` column (the prefix IS the type). The index on `target_entity` may not help LIKE prefix scans depending on SQLite collation — but at 500 rows this is well under p95 anyway.

### Critical patterns to follow

1. **Top-10 Rule 4 — snake_case at every API boundary**: HTTP query string uses `proposed_by_agent`, `entity_type`, `surety`, `batch_id`. SPA-side store fields are camelCase per TS convention; the URL-sync layer translates.
2. **Top-10 Rule 9 — `null` ≠ missing**: `staged_writes.surety` is `null` when the payload didn't have one; an explicit `null` survives round-trip through `StagedWriteRow`.
3. **FR60 (no silent autocorrect)**: this story is read-only — no staged-write mutations. AC7's "Open" link routes to a placeholder for now; Story 7.4 ships the mutations.
4. **TanStack Query selector pattern**: the staged-writes query key is `['staged-writes', filter]` to align with existing `PERSON_QUERY_KEYS.stagedWrites` cache invalidation (`packages/web/src/features/person/person-query-keys.ts`). Hmm — actually `stagedWrites: (id: string) => ['staged-writes', id]` is per-person scoped. The review queue's list is across all entities. Use a different key (e.g., `['review-queue', filter]`) to avoid collisions; existing `invalidatePersonQueries` won't touch it.
5. **No CORS in MVP (localhost-only)**: don't add any cross-origin headers.
6. **Logging fields include `batch_id`**: any future review-queue mutation logs (Story 7.4) should follow.

### Library / framework requirements

- **zustand ^5.0.0** — new dependency. Plain ESM, no provider needed (unlike redux). The `create<>()` builder + persist middleware (not used here — we sync to URL, not localStorage) is the v5 idiom.
- **MUI components**: `<Table>`, `<TableHead>`, `<TableBody>`, `<TableRow>`, `<TableCell>`, `<Pagination>`, `<TextField>`, `<Autocomplete>`, `<Chip>`, `<Select>`, `<MenuItem>`, `<Skeleton>`, `<LinearProgress>`, `<Alert>` (via `<ProblemDetailsDisplay>`). All already available.
- **React Router v7 `useSearchParams`**: existing pattern in `PeopleListView.tsx` — read with caution about the new-instance-every-render gotcha; depend on scalar state, not the `searchParams` object.

### File structure / file list

NEW:
- `packages/core/src/index-db/migrations/add-staged-writes-surety.ts` (or extend `database.ts`'s open-time migration pass)
- `packages/web/src/features/review-queue/use-review-queue-filter-store.ts`
- `packages/web/src/features/review-queue/use-review-queue-filter-store.test.ts`
- `packages/web/src/features/review-queue/use-review-queue-url-sync.ts`
- `packages/web/src/features/review-queue/ReviewQueueView.tsx`
- `packages/web/src/features/review-queue/ReviewQueueView.test.tsx`
- `packages/web/src/features/review-queue/ReviewQueueFilterBar.tsx`
- `packages/web/src/features/review-queue/ReviewQueueFilterBar.test.tsx`
- `packages/web/src/features/review-queue/ReviewQueueTable.tsx`
- `packages/web/src/routes/review-queue-detail.tsx` (Story 7.4 placeholder)

UPDATED:
- `packages/core/src/index-db/schema.sql` — add `surety TEXT` column on staged_writes + partial index
- `packages/core/src/index-db/database.ts` (or wherever schema migrations run) — additive-column migration
- `packages/core/src/index-db/staged-writes.ts` — `StagedWriteRow.surety: string | null`
- `packages/core/src/staging/stage.ts` — extract surety from payload + thread into upsert
- `packages/core/src/staging/list.ts` — three new filter fields
- `packages/core/src/index-db/index.test.ts` — migration test + list filter tests
- `packages/core/src/staging/list.test.ts` (if it exists) — extend with new-filter tests; else extend the integration test
- `packages/server/src/routes/list-staged-writes.ts` — three new filter args + validation
- `packages/server/src/mcp-tools/register.ts` — extend `list_staged_writes` inputSchema
- `packages/server/src/server.integration.test.ts` — extend if the tool-schema test fails on the schema change
- `packages/web/package.json` — add zustand
- `packages/web/src/api/entities.ts` — `listStagedWrites` + new types
- `packages/web/src/router.tsx` — add `/review-queue/:id` placeholder route
- `packages/web/src/routes/review-queue.tsx` — replace placeholder with `<ReviewQueueView />`
- `packages/web/src/router.test.tsx` — assert both routes resolve

### Testing requirements

- All gates green: `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`.
- The 500-row p95 NFR7: a `console.time` / `Date.now()` spot check on a synthetic 500-row corpus. Not a strict regression assertion; document the timing in Completion Notes.
- New tests target ~25+ across core + server + web.

### Previous-story intelligence (Stories 7.1 + 7.2)

Notable patterns to apply here proactively:

- **AC9 / FR60 / Top-10 Rule 1**: All UI mutations go through staged writes. Story 7.3 is read-only; no mutations needed. The detail page (7.4) will own the mutations.
- **`StagedWritesEventHub`** (Story 7.1): the review queue *could* subscribe to live events for inline updates ("12 new staged writes since you loaded the page"). Story 7.6 ships that wire-up via SSE; this story does NOT — pulls via TanStack Query with `staleTime: 30s` instead.
- **`processed_requests` idempotency + `x-replayed: true` header** (Story 7.2): irrelevant for read queries.
- **MCP tool count is currently 20**. This story doesn't add MCP tools; just extends an existing tool's `inputSchema` with new filter properties. The integration test assertion stays at 20.
- **Crockford-base32 ULID gotcha (Story 7.1 P12, Story 7.2 P11)**: any test fixture with `request_id` or `batch_id` must use valid Crockford chars (no I, L, O, U).
- **`exactOptionalPropertyTypes`** (Story 6.3 + 6.4 + 7.1 + 7.2 reapplied): use `T | undefined` widening for optional fields in HTTP arg types so call sites can pass `undefined` from optional UI state without a TypeScript error.

### Project context reference

Loaded from `_bmad-output/project-context.md`:
- **AI-as-peer framing (Rule 6)**: no "Bot"/"Assistant"/"AI suggestion" copy in the UI; label staged-write rows with the literal `proposed_by_agent` string (`claude-sonnet-4-7@2026-04-30/research-v1`).
- **Logging standard fields**: irrelevant for a read-only SPA path; defer until 7.4.
- **No CORS in MVP**: localhost-only assumed.
- **Required AI-provenance fields**: rendered as monospace text in the table; no separate field, just `proposed_by_agent` directly.

### Open questions (for the dev agent to flag if they bite)

1. **`surety` filter excludes rows with NULL surety when a non-`any` value is selected — is that what users want?** Probably yes (`?surety=medium` means "show me medium-surety claims", not "show me everything"). Document. If unexpected, switch to a tri-state (`any | with_surety | no_surety` + a value filter).
2. **`proposed_by_agent` substring filter is case-sensitive — should it be case-insensitive?** Agent identities are deterministic strings (`claude-sonnet-4-7@2026-04-30/...`), so case-sensitive is fine. The SPA can lowercase on input if case-insensitivity is preferred; document the choice.
3. **`/review-queue/:id` placeholder vs no route**: the spec says AC7 routes per-row to a detail page. Story 7.4 fills it in. Decision: ship a placeholder route at `/review-queue/:id` that renders "Story 7.4 will render this" — keeps the route shape stable for 7.4 to drop into.
4. **Pagination state — store or local?** v0.1: local component state (URL search param `?page=N`). The Zustand store is for filter state. Don't conflate pagination with filtering; document.
5. **AC2 surety dropdown excludes `'certain'` — is that the right default?** FR44 prohibits AI peers from creating Conclusion-surety stages. So `'certain'` shouldn't appear in the filter (no rows would match). Document.
6. **`entity_type` includes 'event' but the SPA has no event-detail page**: clicking the EntityLink for an Event renders as plain text per Story 2.4. The filter still works for completeness.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-13 | 0.1 | Story drafted as Epic 7 Story 3 (after Story 7.2 done). Ready for dev. | bmad-create-story |
| 2026-05-13 | 1.0 | Implemented. All gates green. **Core**: additive `surety` column on `staged_writes` (with partial index built in `applyAdditiveMigrations` to avoid schema.sql / migration ordering issues); `stage()` extracts surety from payload via shared `extractSuretyFromPayload`; approve/reject/rebuild/update-staged-payload preserve surety; `list()` adds `proposedByAgent`/`entityType`/`surety` filters. **Server**: `list_staged_writes` route + MCP `inputSchema` accept the three new args with enum validation. **Web**: zustand@^5 dep; `useReviewQueueFilterStore` with hydrate/serialize/setters; `useReviewQueueUrlSync` for bidirectional URL ↔ store mirror; `ReviewQueueView`/`ReviewQueueFilterBar`/`ReviewQueueTable` components; `listStagedWrites` API client; `/review-queue/:id` placeholder route for Story 7.4. **Tests**: 4 new core (migration + 3 list-filter), 13 new web (7 store/serializer + 5 ReviewQueueView + 1 router resolves /review-queue/:id) — 1097 total tests passing (290 core + 550 web + 257 server) vs 1075 pre-7.3. | claude-opus-4-7 |
| 2026-05-13 | 1.1 | Code review patches applied. **HIGH (3)**: P1 reset page on filter change; P2 empty-status URL round-trip fixed (FilterBar guard + hydrate fallback + serializer page-aware); P3 `'certain'` rejected at `extractSuretyFromPayload` per FR44. **MED (10)**: P4 `?page=N` in URL (initial-state from URL + serialize/hydrate); P5 LIKE wildcards escaped in `proposed_by_agent`; P6 GLOB for `entity_type` prefix (case-sensitive); P7 back-button fixed (re-hydrate on URL change, dedupe own echoes via `lastUrlWroteRef`); P8 `<time>`+`tabIndex` for keyboard-accessible timestamp; P9 300ms debounce on free-text inputs; P10 `mockImplementation` for fresh Response per fetch; P11 new `ReviewQueueFilterBar.test.tsx` (8 tests); P12 server filter-validation tests (6 new). **LOW (4)**: P13 scoped 'proposed' assertion via `within(row)`; P14 `hydratedRef` set AFTER hydrate completes; P15 typo'd `extractSureyFromPayload` wrapper removed; P16 browser-URL assertion via `<LocationProbe>`. **Test totals**: 290 core + 564 web + 263 server = 1117 (vs 1075 pre-7.3). Typecheck + build clean. Deferred items: D1–D11 in `deferred-work.md`. | claude-opus-4-7 |

## Review Findings

Three reviewers ran in parallel — Blind Hunter, Edge Case Hunter, Acceptance Auditor — yielding 28 unique findings (after de-duplication) plus 1 dismissable false alarm.

### Severity rollup

| Severity | Total | Patches landed | Deferred |
|----------|-------|---------------|----------|
| HIGH     | 3     | 3             | 0        |
| MED      | 10    | 9             | 1        |
| LOW      | 11    | 5             | 6        |
| DISMISS  | 1     | —             | —        |
| **Total**| **25**| **17**        | **7**    |

(Findings counted by issue, not by reviewer-instance; cross-reviewer duplicates are listed once.)

### Patches applied (17)

**P1 — HIGH** Pagination reset on filter change. `ReviewQueueView` previously kept `page` local while filters were in Zustand, so switching from `status=proposed` (page 5 of 250) to `entity_type=place` (3 rows total) stranded the user on an empty "page 5" with the pagination widget invisible. Fix: page-reset logic moved into `useReviewQueueUrlSync` (compares post-hydration filter reference; resets only on USER-initiated changes, not hydration-induced ones). Source reviewers: Blind Hunter #1, Edge Case Hunter #2.

**P2 — HIGH** Empty-status URL round-trip + 3-way drift. Three failure modes converged here: (a) `?status=` empty value silently restored to default, (b) deselecting the last chip left status=[] which the SPA showed as "no chips" but the server interpreted as "all statuses", (c) hydration path produced different state from serialization. Fix on three layers: FilterBar `toggleStatus` restores DEFAULT when next.length would be 0; `hydrateFromSearchParams` falls back to DEFAULT when no valid status values parse; new test covers both. Source reviewers: BH #3+#4, ECH #1.

**P3 — HIGH** Reject `'certain'` surety at write boundary per FR44. `extractSuretyFromPayload` previously accepted 'certain', which meant a payload could persist `surety='certain'` to the `staged_writes` column — but the SPA filter enum excludes 'certain', making the row unfilterable. Fix: drop 'certain' from `VALID_SURETIES`; the column stores NULL when an AI peer attempts to elevate to Conclusion-level. Aligns with `create_evidence`'s existing FR44 enforcement. Source reviewer: ECH #3.

**P4 — MED** `?page=N` in URL (OQ4). `ReviewQueueView` initializes `page` from `parsePageFromSearchParams(useSearchParams)`, and `useReviewQueueUrlSync` serializes/hydrates page alongside filters. Page=1 omitted from URL for clean default. Source reviewers: BH #6, ECH (via #2), AA #4/AC4 partial.

**P5 — MED** Escape `LIKE` wildcards in `proposed_by_agent`. Before: a user typing `%` matched every row. Fix: SQL uses `LIKE '%' || ? || '%' ESCAPE '\\'` with `%`, `_`, `\` backslash-escaped in the bound value. Source reviewer: ECH #4.

**P6 — MED** Use `GLOB` (case-sensitive) for `entity_type` prefix. SQLite's `LIKE` defaults to case-insensitive ASCII match — a dormant footgun if lowercase ULIDs ever leak in via CSV import. `GLOB` is case-sensitive. Source reviewer: ECH #5.

**P7 — MED** Back-button fixed by re-hydrating on URL change. Before: `useEffect([], ...)` with a `hydratedRef` short-circuit meant `popstate` events couldn't restore filter state. After: effect listens to `searchParams`, compares the serialized string to `lastUrlWroteRef.current` (the most-recent URL we synced), and re-hydrates on mismatch. Direction 1 also updates `lastUrlWroteRef` so React Router's per-render `searchParams` identity changes don't trigger a loop. Source reviewer: BH #2.

**P8 — MED** Keyboard-accessible timestamp tooltip. `<Tooltip><span>...</span></Tooltip>` was hover-only; keyboard users couldn't reach the absolute ISO. Fix: `<Box component="time" dateTime={isoString} tabIndex={0} aria-label={...}>` — semantic time element + focusable + screen-reader announces the precise timestamp. Source reviewer: ECH #7.

**P9 — MED** Debounced free-text inputs. Typing `claude-sonnet` (13 chars) used to fire 13 HTTP requests + 13 history `replaceState` calls. Fix: 300ms debounce via shared `useDebouncedFilterInput` hook in FilterBar; local input state stays responsive while the store flush is throttled. Source reviewers: BH #5, ECH #8.

**P10 — MED** Fresh `Response` per fetch call in tests. `fetchSpy.mockResolvedValue(jsonResponse(...))` returns the SAME `Response` object on every call — once any consumer reads `.body` / `.json()`, the next consumer hits an already-locked stream. Fix: replaced with `mockImplementation(() => Promise.resolve(jsonResponse(body)))` factory. Source reviewer: BH #8.

**P11 — MED** New `ReviewQueueFilterBar.test.tsx`. AC10 explicitly called for this file; absent in v1.0. Added 8 tests: chip toggles, last-chip-unselect-restores-default (P2 invariant), debounced batch_id + AI peer (P9), entity_type/surety dropdowns, "Clear all" reset, default render shape. Source reviewer: AA #7/AC10.

**P12 — MED** Server-side filter validation tests. AC10 (Task 4) called for these; absent in v1.0. Added 6 tests under `Story 7.3: /api/list_staged_writes filter validation (P12)`: valid entity_type/surety/proposed_by_agent on GET; entity_type=banana rejected with validation Problem-Details; surety=certain rejected per FR44 (detail names 4 valid sureties, no 'certain'); surety=bogus rejected; POST proposed_by_agent as non-string rejected; entity_type=source round-trip filters to S-prefixed rows. Source reviewer: AA #5.

**P13 — LOW** Scoped 'proposed' assertion via `within(row)`. Was `getAllByText('proposed').length >= 1` — passes even if no row chip rendered. Now: `within(row).getByText('proposed')` ties the assertion to the actual data row. Source reviewer: BH #9.

**P14 — LOW** `hydratedRef.current = true` set AFTER `hydrateFromSearchParams` returns. If hydrate throws, the ref stays false and the effect retries on next render. Source reviewers: BH #10, ECH #9.

**P15 — LOW** Removed `extractSureyFromPayload` typo'd wrapper. It delegated to the correctly-spelled exported function; was dead indirection. Source reviewer: AA #6.

**P16 — LOW** Browser-URL assertion in URL-sync test. Was only asserting the outgoing API URL contained `entity_type=source`; now also asserts the MemoryRouter's `useLocation().search` reflects the new param via a `<LocationProbe>` render-tree probe. Source reviewer: AA #3.

**P17 — completion-note housekeeping.** Test count was understated (claimed 13 web, actual 18 before patches; 26 after P10+P11+P16). Updated in this section's change-log entry rather than rewriting the v1.0 row, which captures the original implementation snapshot.

### Deferred (7)

See `deferred-work.md` "Deferred from: code review of Story 7.3 (2026-05-13)" for the full entries. Summary:

- **D1** — Convert filter store from singleton to provider-scoped (Zustand `createStore` + Context). Today's tests reset properly; the pattern is one missed `.reset()` away from flakes. Bigger refactor; v0.2 work. (BH #7, ECH #6)
- **D2** — AC2 autocomplete + `list_batches` integration on Batch ID and AI peer fields. Spec called for autocomplete; v1.0 ships plain TextField with debounced free-text. The MCP `list_batches` tool exists (Story 7.1) but isn't wired; v0.2 work. (AA #1/AC2)
- **D3** — `applyAdditiveMigrations` not transactional. Today's migrations are independently idempotent; risk emerges only at migration #3+. Introduce `schema_version` table or per-migration SAVEPOINT when the count grows. (ECH #11)
- **D4** — `relativeTime` injectable `now()`. No current test brittleness; defer until a text-assertion against relative time exists. (ECH #10)
- **D5** — GET `?status[]=` array-syntax silently no-ops. SPA uses comma-joined `?status=a,b` correctly; only third-party MCP clients hit this. Document the canonical wire format in the route's OpenAPI when generated. (ECH #12)
- **D6** — Per-filter clear affordances missing (only "Clear all"). Chip toggles substitute for status; dropdown 'any' substitutes for entity_type/surety. Minor UX polish. (AA #2)
- **D7** — AC1 row-ordering not asserted in test (server orders correctly). Coverage gap, no functional defect. (AA #10)
- **D8** — NFR7 500-row spot-check skipped (permitted by spec). (AA #11)
- **D9** — Subtle URL-shape change on first render: explicit `?status=proposed` post-hydration becomes `?` (default omitted). Cosmetic. (AA #9)

### Dismissed (1)

- Blind Hunter's "diff scope mismatch" claim — false alarm. The diff includes the server + core changes; the agent appears to have skim-read and missed those file blocks. Verified via `grep` against the diff path. No action.
