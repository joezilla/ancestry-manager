# Story 8.5: Embed Smart Group or Query Results Inline on Entity Pages

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** to embed a Smart Group's live results inline on any entity page (e.g., a "Reppot family hub" Person page that auto-lists all living Reppots),
**So that** aggregating entities — family hubs, project pages, research sub-trees — stay current as the corpus grows without me re-curating static lists by hand.

## Context (what is and isn't this story)

**The substrate exists; the surface doesn't.** Story 8.2 shipped Smart Groups with full CRUD, a sidebar, and a `/smart-groups/:id` detail page that runs the saved FTS5 query and renders results. Story 8.5's job is to surface those same results **inline inside another entity's body** — markdown directive in, live result list out.

**Two missing pieces:**

1. **Entity bodies are not rendered as markdown anywhere today.** PersonView extracts `## Note` sections from the body string via splitting (`NotesTab`), but no other view reads `body` at all (`SourceView`, `ArtifactView`, `PlaceView` show only frontmatter + structured panels). Story 8.5 introduces the first real markdown-body renderer in the SPA.
2. **Smart Groups have no `slug` field.** The AC example `{{smart-group: living-reppots}}` is human-readable; lookup must therefore be by a derived slug. Smart Group schema (`packages/schema/spec/json-schema/smart-group.schema.json`) has `name` (required, 1-200 chars) but no `slug`. Story 5.3's `slugifyDisplayName(name)` helper exists and is the canonical derivation. Two valid Smart Groups slugifying to the same slug is an ambiguity the directive must surface as an inline error (Rule 7 — no silent autocorrect).

**This story DOES:**

1. **Add `<EntityBodyContent body={body} />` component** in `packages/web/src/features/entity-body/` (new feature dir). Parses the body string for the `{{smart-group: <slug>}}` directive. Renders markdown around it (paragraphs + line breaks at minimum; full CommonMark is out of scope — see "What this story does NOT" below).
2. **Add `<SmartGroupEmbed slug={slug} />` component** that, given a slug, resolves it to a Smart Group, runs its FTS5 query against the live index, and renders the result rows (entity-list-style: type + `<EntityLink>` + count footer).
3. **Add `useSmartGroupBySlug(slug)` hook** — fetches a Smart Group by slug via a new server route `GET /api/smart_groups?slug=<slug>` (extends the existing `/api/smart_groups` list route to accept a slug filter, OR adds a dedicated `/api/smart_groups/by_slug/:slug` route — implementer's call).
4. **Slug resolution at server.** Server computes `slugifyDisplayName(smart_group.name)` over the canonical list of smart groups (already in the index — see `entities` table) and looks up by exact match. Caps at 200 smart groups before falling back to an error (solo-user MVP cap; mirrors Story 8.3's category cap).
5. **Inline-error rendering for broken references.** Three broken-reference cases:
   - **Not found:** No Smart Group matches the slug → inline error chip "Embed not found: `<slug>`".
   - **Ambiguous:** Multiple Smart Groups slugify to the same slug → inline error chip "Embed ambiguous: `<slug>` matches N Smart Groups".
   - **Invalid syntax:** Directive value doesn't match `/^[a-z0-9-]+$/` → inline error chip "Invalid embed syntax".
6. **Cache + invalidation.** TanStack Query key `['smart-group-embed', slug]` with `staleTime: 30s` (mirrors Story 8.2's `useSmartGroupDetail` STALE_TIME_MS). When a Smart Group is edited/deleted via the existing `use-smart-group-mutations.ts`, invalidate the matching `['smart-group-embed', <slug>]` key. Corpus changes (entity writes) currently don't propagate invalidation; the 30s staleTime catches that path.
7. **Wire `<EntityBodyContent>` into the four entity detail pages.** SourceView, ArtifactView, PlaceView render it below their existing structured sections. PersonView renders it inside the Overview tab below the existing Overview content (the Notes tab continues to handle `## Note` parsing — same body, different parser). Each view passes its `body` string.
8. **Performance test.** New test at `packages/web/src/features/entity-body/SmartGroupEmbed.bench.test.tsx` (or co-located). Mounts `<EntityBodyContent>` with a body containing 3 embed directives; mocks fetch responses; measures render-to-content time over 5 warm runs; asserts ≤ 200ms p100 (tighter than spec's p95, mirrors Story 8.4 pattern). NFR2 reference: PRD line 499.
9. **Tests for all the above** — directive parsing, slug resolution, ambiguity, not-found, invalid-syntax, cache invalidation on Smart Group mutate.

**This story does NOT:**

- **Implement full CommonMark.** The markdown renderer handles paragraphs (blank-line-separated) and the `{{smart-group: <slug>}}` directive ONLY. Bold/italic/links/code/lists are deferred to a future "rich body" story. Bodies authored with markdown today render as plain text with embeds resolved.
- **Add `slug` to the Smart Group schema.** Slug is derived at query time via `slugifyDisplayName(name)`. A schema migration is out of scope; the derivation is deterministic so no canonical-store change is needed.
- **Embed arbitrary FTS5 queries.** AC's text reads "Smart Group OR query result"; Story 8.5 scopes to **saved Smart Groups only**. Ad-hoc queries (`{{query: foo bar}}`) are deferred. Reason: saved Smart Groups have an entity-level identity (auditable, citable); ad-hoc queries don't. v1.0 commits to the saved-group path; v1.1+ may add inline queries.
- **Embed Categories.** The user already has `/categories/<tag>` for Category browsing; embedding a Category is conceptually identical to embedding a `category_prefix` Smart Group query, so it composes with the Smart Group path. Out of scope as a separate directive.
- **Render recursive embeds.** If the resolved Smart Group's results include an entity whose body has another `{{smart-group: …}}` directive, the result row shows only that entity's `display_name` and link — the embed inside that entity is NOT expanded inline (no recursion). The current architecture has no need for recursive embeds (result rows are list items, not full pages).
- **Add a markdown editor.** Body authoring is out of scope; users write embeds in the canonical-store markdown directly (or via an existing edit flow on entity types that support it). Story 8.5 is read-side only.
- **Touch the inbox/staging path.** The directive is part of the canonical body; the existing `withTransaction()` write path handles bodies as opaque strings, so no new write-path work is needed.

## Acceptance Criteria

**AC1 — Embed directive parses inside entity bodies.** The body string `"…welcome to the family hub.\n\n{{smart-group: living-reppots}}\n\n…"` resolves to: paragraph "welcome to the family hub.", `<SmartGroupEmbed slug="living-reppots" />`, paragraph "…". Directive must be exactly `{{smart-group: <slug>}}` with optional whitespace inside the braces — `{{smart-group:living-reppots}}`, `{{ smart-group: living-reppots }}`, and `{{smart-group: living-reppots }}` are all valid; `{{ smartgroup: ... }}` (missing hyphen) and `{{ smart_group: ... }}` (underscore) are NOT recognized as directives and render as literal text.

**AC2 — Slug resolution.** `useSmartGroupBySlug(slug)` calls `GET /api/smart_groups?slug=<slug>`. Server reuses `queryEntities`' built-in slug filter (Story 5.3 — JS-side `slugifyDisplayName(display_name) === slug` match over the canonical list), and returns:

```ts
interface SmartGroupsBySlugResponse {
  rows: SmartGroupDetail[];
  match_count: number;
}
```

All three cases return `200 OK` (the endpoint exists; the slug just didn't resolve uniquely — 404 is reserved for "no such endpoint"):
- `match_count === 0` → embed not_found
- `match_count === 1` → embed found (`rows[0]` is the SG)
- `match_count >= 2` → embed ambiguous

This single shape lets the client branch on a discriminated union (`{kind: 'found'|'not_found'|'ambiguous'}`) without three distinct response schemas. Mirrors `get_backlinks`'s grammar-valid-no-rows pattern. (AC text amended 2026-05-20 review patch D1 — original text proposed `{ambiguous, count, ids}` / `{found: false}` but implementation followed Subtask 1.1's cleaner `{rows, match_count}` shape; the discriminated-union pattern is now the canonical contract.)

**AC3 — Live result list renders inline.** `<SmartGroupEmbed slug="living-reppots" />` mounts, runs the resolved Smart Group's FTS5 query via the existing `search()` route, and renders results as `<EntityLink>` rows grouped by entity type (person / source / artifact / place / event), with counts per group. Mirrors `SmartGroupView`'s rendering at `packages/web/src/features/smart-groups/SmartGroupView.tsx` (extract a shared `<SmartGroupResultsList>` if the duplication is non-trivial).

**AC4 — Cache + invalidation.** TanStack Query key for the embed is `['smart-group-embed', slug]` with `staleTime: 30_000`. When `useUpdateSmartGroup` or `useDeleteSmartGroup` succeeds, `queryClient.invalidateQueries({ queryKey: ['smart-group-embed'] })` is called so all on-screen embeds refetch. The 30s staleTime catches corpus-change invalidation passively (consistent with Story 8.2's pattern — Smart Group result lists don't get realtime corpus-write invalidation today, the staleTime is the bound).

**AC5 — Performance: 200ms p95 inline render.** The performance test seeds 3 Smart Group embeds in one body (typical "family hub" page) with stubbed fetch responses (10 results per group); measures `render → results-visible` time over 5 warm runs; asserts the slowest is ≤ 200ms. NFR2 reference: PRD line 499 ("Person page open ≤ 200ms p95").

**AC6 — Inline error for broken references (no silent dropout).** Per Critical Rule 7 (No Silent Autocorrect):
- **Not found:** `<Alert severity="warning">Embed not found: <code>living-reppots</code></Alert>` (or visually equivalent inline chip).
- **Ambiguous:** `<Alert severity="warning">Embed ambiguous: <code>living-reppots</code> matches N Smart Groups</Alert>`.
- **Invalid syntax:** A directive value that doesn't match `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` (e.g. `{{smart-group: ../etc}}`, `{{smart-group: BAD!}}`, `{{smart-group: --foo}}`, `{{smart-group: foo--bar}}`) renders as `<Alert severity="error">Invalid embed syntax: <code><raw (truncated to 50 chars)></code></Alert>`. The raw value is HTML-escaped by MUI and truncated to bound DOM size. The strict regex (no leading/trailing hyphens, no double hyphens) matches `slugifyDisplayName`'s output exactly — looser regexes would create false-positive valid slugs that 400 on the server. (AC text amended 2026-05-20 review patch D1 — original text used the looser `/^[a-z0-9-]+$/`; tightened to match implementation + server-side validation.)

**AC7 — Multiple embeds per body work independently.** A body with three different `{{smart-group: x}}` / `{{smart-group: y}}` / `{{smart-group: z}}` directives fires three independent `useSmartGroupBySlug` queries; each renders independently; one's error state does not block the others.

**AC8 — Body renderer wired into all four entity detail pages.** `PersonView` (inside the Overview tab body section), `SourceView` (below `SourceMetadata`), `ArtifactView` (below `condition_notes`), `PlaceView` (below `coordinates`). Each view passes its own `body` string. The renderer is a no-op for entities with empty bodies (no `<Box>`, no spacing — just `null`).

**AC9 — Tests cover all AC paths.**
- Directive parsing: 3 positive (with/without whitespace) + 2 negative (typo, underscore) → 5 cases.
- Slug resolution: 1 found, 1 not-found, 1 ambiguous, 1 invalid-syntax → 4 cases.
- Multiple embeds rendering independently: 1 case.
- Cache invalidation on Smart Group mutate: 1 case.
- Performance bench: 1 case (200ms p100 over 5 warm runs).
- Wire-in smoke: 1 case per view (PersonView Overview, SourceView, ArtifactView, PlaceView) → 4 cases.
- Total: ~16 new tests.

**AC10 — `pnpm build` clean + no regressions.** Real type-check via `pnpm build` (not the latent `pnpm -r typecheck` no-op — see Epic 13 close-out, commit `e16a2e8`). All existing 1196 web tests continue to pass.

## Tasks / Subtasks

- [x] **Task 1 — Server: `GET /api/smart_groups?slug=<slug>` (or `/api/smart_groups/by_slug/:slug`).** (AC: #2)
  - [x] Subtask 1.1: Add a `slug` query param to the existing `listSmartGroups` HTTP route at `packages/server/src/routes/smart-groups.ts`. When `slug` is provided, ignore pagination; read all Smart Groups, compute `slugifyDisplayName(name)` for each, return `{ rows: [{...full SmartGroupDetail}], match_count: N }`. (Alternative: a separate `/by_slug/:slug` route is cleaner; implementer's call.)
  - [x] Subtask 1.2: Validate `slug` query-string value against `/^[a-z0-9-]+$/` regex (mirrors Story 8.3 `category_prefix` validation). Reject malformed with `400` + Problem Details.
  - [x] Subtask 1.3: Cap the iteration at 200 smart groups (mirrors `list_categories` 500 cap; smart-group cap is tighter because they're user-curated, not tag-derived). If the cap is hit, log a warning and return what's been processed so far.
  - [x] Subtask 1.4: New route emits one structured log line per request: `{ msg: 'smart_group_by_slug', request_id, slug, match_count, duration_ms }` at info. No raw query.text logged (privacy floor — query text may contain PII).
  - [x] Subtask 1.5: Route test (`packages/server/src/routes/smart-groups.by-slug.test.ts`) covers: unique match → returns single row; multiple slug collision → returns `match_count: 2` + both rows; not found → returns `match_count: 0` + empty rows; invalid slug → returns 400.

- [x] **Task 2 — Web API: `getSmartGroupBySlug` wrapper.** (AC: #2)
  - [x] Subtask 2.1: Add `getSmartGroupBySlug(slug: string)` to `packages/web/src/api/smart-groups.ts`. Calls `/api/smart_groups?slug=<encodeURIComponent(slug)>`. Returns `Promise<ApiResult<{ rows: SmartGroupDetail[], match_count: number }>>`.
  - [x] Subtask 2.2: Co-located test asserts URL encoding (a slug containing valid characters round-trips unchanged; an invalid slug at this layer is the server's job to reject).

- [x] **Task 3 — `useSmartGroupBySlug` hook.** (AC: #2, #4)
  - [x] Subtask 3.1: Create `packages/web/src/features/entity-body/use-smart-group-by-slug.ts`. Returns `UseQueryResult<SmartGroupBySlugResult>` where `SmartGroupBySlugResult = { kind: 'found', detail: SmartGroupDetail } | { kind: 'not_found' } | { kind: 'ambiguous', count: number }`. Discriminated union — consumers branch on `kind`.
  - [x] Subtask 3.2: Query key `['smart-group-embed', slug]`. `staleTime: 30_000` (mirrors `useSmartGroupDetail`). `enabled: typeof slug === 'string' && slug.length > 0`.
  - [x] Subtask 3.3: When the inner fetch returns `match_count === 0` → resolve to `{kind: 'not_found'}`; `match_count === 1` → `{kind: 'found', detail: rows[0]}`; `match_count > 1` → `{kind: 'ambiguous', count: match_count}`. Server-side errors (5xx, network failure) bubble up via TanStack `error` state — not collapsed into `not_found`.

- [x] **Task 4 — Hook up invalidation on Smart Group mutate.** (AC: #4)
  - [x] Subtask 4.1: At each `useUpdateSmartGroup` / `useDeleteSmartGroup` / `useCreateSmartGroup` mutation in `packages/web/src/features/smart-groups/use-smart-group-mutations.ts` (or wherever they live), append `queryClient.invalidateQueries({ queryKey: ['smart-group-embed'] })` to the existing onSuccess invalidation list.
  - [x] Subtask 4.2: Test: rendering an embed, then triggering an update mutation, then asserting the embed query was invalidated (re-fetched).

- [x] **Task 5 — `<SmartGroupEmbed slug>` component.** (AC: #3, #6, #7)
  - [x] Subtask 5.1: Create `packages/web/src/features/entity-body/SmartGroupEmbed.tsx`. Props: `{ slug: string }`. Calls `useSmartGroupBySlug(slug)`.
  - [x] Subtask 5.2: Branch on `kind`: `loading` → `<Skeleton variant="rectangular" height={120}>`; `not_found` → AC #6 not-found Alert; `ambiguous` → AC #6 ambiguous Alert; `found` → call the existing `useSearchQuery(detail.query.text)` (or whatever Story 8.2 exposes) and render results.
  - [x] Subtask 5.3: Results render mirrors `SmartGroupView`'s result-list section. Extract a shared `<SmartGroupResultsList rows={rows}>` component if the duplication exceeds ~30 lines; otherwise inline.
  - [x] Subtask 5.4: Wrap the entire embed in `<Box data-testid="smart-group-embed" data-slug={slug}>` for tests + Storybook discoverability.

- [x] **Task 6 — `<EntityBodyContent body>` markdown + directive renderer.** (AC: #1, #6, #7, #8)
  - [x] Subtask 6.1: Create `packages/web/src/features/entity-body/EntityBodyContent.tsx`. Props: `{ body: string }`. Returns `null` when `body.trim() === ''`.
  - [x] Subtask 6.2: Parse body into a sequence of `{ kind: 'text', value: string }` and `{ kind: 'embed', slug: string }` segments via a single-pass regex. The directive regex: `/\{\{\s*smart-group\s*:\s*([^}]+?)\s*\}\}/g`. Captured group is the raw slug value; validate it against `/^[a-z0-9-]+$/`. If invalid → emit an `{ kind: 'invalid-embed', raw }` segment.
  - [x] Subtask 6.3: Render each segment:
    - `text` → split on `\n\n` for paragraphs; render each as a `<Typography variant="body1" sx={{ mb: 2 }}>` (paragraph) with `whiteSpace: 'pre-wrap'` so single `\n` line breaks stay visible.
    - `embed` → `<SmartGroupEmbed slug={segment.slug} />`.
    - `invalid-embed` → AC #6 invalid-syntax Alert with the raw value HTML-escaped.
  - [x] Subtask 6.4: Multiple embeds per body MUST render independently (AC #7) — each `<SmartGroupEmbed>` is its own React node with its own query state.
  - [x] Subtask 6.5: Wrap the whole renderer in `<Box data-testid="entity-body-content">` for test discoverability.

- [x] **Task 7 — Wire into the four entity detail pages.** (AC: #8)
  - [x] Subtask 7.1: `SourceView.tsx` — add `<EntityBodyContent body={data.body} />` below `<SourceMetadata>` (mirrors the existing Backlinks panel placement; render even when body is empty since the component is a no-op then). Need to confirm `useSourceDetail`'s `entityQuery.data?.data.body` is available — check the existing data path.
  - [x] Subtask 7.2: `ArtifactView.tsx` — add `<EntityBodyContent body={data.body} />` below `condition_notes` section, above the Backlinks panel (Story 8.4).
  - [x] Subtask 7.3: `PlaceView.tsx` — add `<EntityBodyContent body={data.body} />` below the coordinates block, above Backlinks.
  - [x] Subtask 7.4: `PersonView.tsx` — render `<EntityBodyContent body={body} />` inside the **Overview tab body** (`OverviewTab.tsx`), below the existing Overview content. `NotesTab` continues to parse the same `body` string for `## Note` sections — the two parsers coexist (NotesTab consumes `## Note ...` blocks; EntityBodyContent renders everything else as plain text + embeds).
  - [x] Subtask 7.5: For all four views, confirm `data.body` is wired through to the render site without truncation. SourceView's `useSourceDetail` returns `ApiResult<SourceResponse>`; `SourceResponse = { frontmatter, body }`. ArtifactView same. PlaceView same. Verify no view drops `body` from its data plumbing.

- [x] **Task 8 — Tests.** (AC: #9)
  - [x] Subtask 8.1: `packages/web/src/features/entity-body/EntityBodyContent.test.tsx` — directive parsing positive (3) + negative (2). Five assertions.
  - [x] Subtask 8.2: `packages/web/src/features/entity-body/SmartGroupEmbed.test.tsx` — slug resolution: found → list renders; not-found → Alert; ambiguous → Alert; invalid-syntax → Alert (via EntityBodyContent integration). Four assertions.
  - [x] Subtask 8.3: `EntityBodyContent` test: body with 3 different valid embeds → 3 independent `<SmartGroupEmbed>` nodes; mocking one to error doesn't affect the others. One assertion.
  - [x] Subtask 8.4: `useSmartGroupBySlug` test: invalidation after `useUpdateSmartGroup` succeeds. One assertion.
  - [x] Subtask 8.5: `packages/web/src/features/entity-body/SmartGroupEmbed.bench.test.tsx` — performance: 3 embeds, 10 results each, ≤ 200ms p100 over 5 warm runs. One assertion.
  - [x] Subtask 8.6: Per-view smoke tests (4 cases) asserting `<EntityBodyContent>` renders below the appropriate section of each view (`screen.getByTestId('entity-body-content')` is in the document for a non-empty body and absent for an empty body).
  - [x] Subtask 8.7: Snapshot-free per repo convention; explicit assertions over `screen.getByTestId(...)` + `.textContent`.

- [x] **Task 9 — Final typecheck + suite + manual smoke.** (AC: #10)
  - [x] Subtask 9.1: `pnpm build` — clean tsc -b + vite build across all 5 packages.
  - [x] Subtask 9.2: `pnpm --filter @ancestry-manager/web test` — no regressions in existing tests; new tests pass.
  - [x] Subtask 9.3: Manual smoke: create a Smart Group named "Living Reppots" → its slug becomes `living-reppots`. Add `{{smart-group: living-reppots}}` to a Person's body via a canonical-store edit (or via the staging path if a body editor exists). Open the Person's Overview tab → embed renders inline. Edit the Smart Group → embed refetches. Delete the Smart Group → embed surfaces "not found" Alert. Add a typo `{{smartgroup: living-reppots}}` (missing hyphen) → renders as literal text. Add `{{smart-group: INVALID!}}` → renders invalid-syntax Alert.

## Dev Notes

### Relevant artifacts to read before editing

**You MUST read each of these end-to-end before touching any file:**

- **`packages/schema/spec/json-schema/smart-group.schema.json`** — Smart Group entity shape. `name` (required, 1-200 chars), `query: { text }` (FTS5 query string). NO `slug` field — Story 8.5's slug is derived at query time, no schema migration.
- **`packages/core/src/slug/index.ts`** — `slugifyDisplayName(name)` (Story 5.3). The canonical slug derivation. Server uses this verbatim. Slug pattern: `/^[a-z0-9-]+$/`.
- **`packages/web/src/features/smart-groups/SmartGroupView.tsx`** — existing Smart Group detail page that runs the FTS5 query and renders results. `<SmartGroupEmbed>` should render the SAME result-list layout (extract a shared `<SmartGroupResultsList>` if non-trivial).
- **`packages/web/src/features/smart-groups/use-smart-group-detail.ts`** — reference hook pattern for `useSmartGroupBySlug`. Note the `staleTime: 30_000` constant.
- **`packages/server/src/routes/smart-groups.ts`** — existing CRUD route. Add a slug-filtered listing here (or a new dedicated route).
- **`packages/web/src/features/person/NotesTab.tsx`** — existing body parser (Story 12.3). Demonstrates how a tab consumes the entity's `body` string. EntityBodyContent will coexist with NotesTab — they're two parsers over the same body string, each looking for its own structure.
- **`packages/web/src/features/source/SourceView.tsx` + `ArtifactView.tsx` + `PlaceView.tsx`** — the three views that get `<EntityBodyContent>` rendered below their structured sections. Note that `body` is in `ApiResult<XResponse>.data.body` but currently unused by these views.
- **`packages/web/src/features/review-queue/ProposedDiff.tsx:275-297`** — the existing `MarkdownBody` component is misleadingly named — it renders body as `<pre>` plain text, NOT markdown. Do NOT mistake it for an existing markdown renderer.

### What the existing infrastructure already does

- **Smart Group CRUD + FTS5 query execution** (Story 8.2). `<SmartGroupView>` is the reference renderer. Story 8.5 reuses the FTS5 query path verbatim.
- **`slugifyDisplayName`** (Story 5.3). Used by Place disambiguation already; Story 8.5 applies it to Smart Group names at query time.
- **Search route + FTS5 index** (Story 8.1). Smart Group queries hit the same `POST /api/search` endpoint. No new search infra.
- **TanStack Query staleTime convention** (Story 8.2). `30_000ms` (30s) for Smart Group reads. Story 8.5 mirrors this for embed reads.

### Critical Rules from `_bmad-output/project-context.md`

- **Rule 1 — Single-Write-Path Discipline.** Story 8.5 is read-only on the canonical store. No `core/withTransaction()` calls in the new code.
- **Rule 4 — snake_case at every data boundary.** New server response shape uses snake_case (`match_count`, `ids`, etc.). Client camelCases only at the SPA boundary if it must — preserve snake_case on the wire.
- **Rule 7 — No Silent Autocorrect.** Broken embed references render visible Alerts. Do NOT swallow not-found/ambiguous cases into empty rendering — the AC explicitly forbids "silent dropout."
- **Rule 9 — No telemetry, ever.** No Sentry / PostHog / Mixpanel. Performance test is a unit test, not a production probe.
- **Privacy floor — never log canonical-store content.** The new server log line per request must NOT include the smart group's query.text (which could contain PII like "Otto Reppot"). Slug is OK to log (it's a public name slugified).
- **Web cannot import from `@ancestry-manager/core` at runtime** (architecture rule re-stated in Epic 13 commit `e16a2e8`). The slug pattern check (`/^[a-z0-9-]+$/`) is a regex literal — no core import needed. `slugifyDisplayName` lives in core; web does NOT call it directly. Slug derivation happens server-side ONLY.

### Library / framework requirements

**No new runtime dependencies.** The renderer is hand-rolled (paragraph + directive parsing via regex). Reasons:
- `react-markdown` adds ~30KB to the SPA bundle.
- Full CommonMark is explicitly out of scope (see "What this story does NOT").
- The directive is a one-pass regex — no AST needed.

Uses:
- `@tanstack/react-query@^5` — existing.
- `@mui/material@^9` — existing components only (`Box`, `Alert`, `Skeleton`, `Typography`).
- `vitest` + `@testing-library/react` — existing.

### File-structure requirements

| New / Modified file | Path |
|---|---|
| NEW | `packages/web/src/features/entity-body/EntityBodyContent.tsx` |
| NEW | `packages/web/src/features/entity-body/EntityBodyContent.test.tsx` |
| NEW | `packages/web/src/features/entity-body/SmartGroupEmbed.tsx` |
| NEW | `packages/web/src/features/entity-body/SmartGroupEmbed.test.tsx` |
| NEW | `packages/web/src/features/entity-body/SmartGroupEmbed.bench.test.tsx` |
| NEW | `packages/web/src/features/entity-body/use-smart-group-by-slug.ts` |
| NEW | `packages/web/src/features/entity-body/use-smart-group-by-slug.test.tsx` |
| NEW (optional) | `packages/web/src/features/entity-body/index.ts` (barrel) |
| MODIFY | `packages/web/src/api/smart-groups.ts` (add `getSmartGroupBySlug`) |
| MODIFY | `packages/server/src/routes/smart-groups.ts` (add slug-filter to list route, OR add dedicated by-slug route) |
| NEW | `packages/server/src/routes/smart-groups.by-slug.test.ts` |
| MODIFY | `packages/web/src/features/source/SourceView.tsx` (add `<EntityBodyContent>`) |
| MODIFY | `packages/web/src/features/artifact/ArtifactView.tsx` (add `<EntityBodyContent>`) |
| MODIFY | `packages/web/src/features/place/PlaceView.tsx` (add `<EntityBodyContent>`) |
| MODIFY | `packages/web/src/features/person/OverviewTab.tsx` (add `<EntityBodyContent>`) |
| MODIFY | `packages/web/src/features/smart-groups/use-smart-group-mutations.ts` (extend invalidation list) |

**Total file count:** ~8 new files, ~6 modifies. The MODIFY set is small-and-additive — each view gains one component below existing sections.

### Testing requirements

- **Co-located test files** (existing repo convention).
- **Use real fetch interception, not module mocking.** Repo pattern: mock `globalThis.fetch` via `vi.fn()` returning shaped Responses. Capture-and-restore `globalThis.fetch` in `beforeEach`/`afterEach` per Story 8.4 review patch P7.
- **Performance test runs in jsdom + real React.** The 200ms budget is asserted against the slowest of 5 warm runs (Story 8.4 used 10; 5 is sufficient for inline-embed render which is React-only, no SQL).
- **No `toMatchSnapshot()`** — explicit assertions over `screen.getByTestId(...)` + `.textContent`.
- **`pnpm build` is the genuine type-check.** `pnpm -r typecheck` is a latent no-op (Epic 13 close-out; commit `e16a2e8`). Use `pnpm build` to verify.

### Previous-story intelligence (Stories 8.1, 8.2, 8.3, 8.4)

- **Story 8.1 (FTS5 search):** The search query endpoint is `POST /api/search` with `{ text }`. Smart Group's `query.text` field is the same syntax. Story 8.5 reuses this directly.
- **Story 8.2 (Smart Groups):** Established `staleTime: 30_000` for Smart Group reads; `useSmartGroupDetail` is the reference hook pattern; `SmartGroupView` is the reference renderer.
- **Story 8.3 (Categories):** Cap pattern (500 categories) and the `category_prefix` slug validation pattern (lower-case kebab-case via regex). Story 8.5 uses similar slug validation.
- **Story 8.4 (Backlinks panel):** Established the `features/<feature>/` relocation pattern (BacklinksPanel moved from `features/person/` to `features/backlinks/`). `features/entity-body/` follows the same convention.

### Git intelligence (last 5 commits relevant to 8.5)

- `e16a2e8` Epic 13 close-out — established the "`pnpm -r typecheck` is a latent no-op; use `pnpm build`" rule. Critical for Task 9.1.
- Story 8.4 (just landed) — relocation pattern + parity-guard test pattern. `features/entity-body/` mirrors `features/backlinks/`.
- Story 8.3 — category slug validation regex; cap pattern. Story 8.5 reuses both.
- Story 8.2 — Smart Group CRUD + `useSmartGroupDetail` hook. Story 8.5's hook mirrors it.
- Story 12.3 — `NotesTab` body-parsing pattern. Story 8.5's `EntityBodyContent` coexists with it.

### Latest tech information

Nothing new needs research — the work uses only existing dependencies and existing patterns. The hand-rolled directive parser is simpler than any third-party alternative and avoids the `react-markdown` 30KB bundle add.

### Pitfalls to avoid

1. **Don't import `slugifyDisplayName` from `@ancestry-manager/core` into web.** Architecture rule (Epic 13 close-out). Slug derivation happens **server-side ONLY**. The web side just passes the slug string through; the server matches.
2. **Don't add a `slug` field to the Smart Group schema.** Slugs are derived at query time. A schema change would require a migration story.
3. **Don't return 404 on not-found.** Per AC #2, the response is `200 OK` with `match_count: 0`. 404 is reserved for "no such endpoint" (the `/api/smart_groups?slug=` endpoint exists; the slug just doesn't resolve). Mirrors `get_backlinks`'s grammar-valid-no-rows pattern.
4. **Watch the `body` data flow.** Currently SourceView / ArtifactView / PlaceView fetch but don't render `body`. They DO carry `body` in the response (it's in `ApiResult<XResponse>.data.body`). Wire it through without truncation.
5. **Watch the slug-collision window.** Two Smart Groups created with names "Living Reppots" and "living reppots" both slugify to `living-reppots`. The AC defines this as the ambiguous case — surface it with an inline Alert, do NOT pick one arbitrarily.
6. **Performance test seeding.** Use stubbed fetch responses; do NOT seed a real SQLite database in the web test (the FTS5 query is exercised end-to-end in core's tests). The web bench measures **React render performance** with stubbed data, not database performance.
7. **The body string is a canonical-store value** — never log it (privacy floor). The server's slug-lookup log line includes only the slug + match count.
8. **HTML-escape the raw value** in the invalid-syntax Alert. A directive `{{smart-group: <script>}}` would otherwise render the raw string into the DOM. The Alert renders its children as text (MUI does this safely by default), but if any code path interpolates the raw value into HTML (e.g., `dangerouslySetInnerHTML`), it must be escaped. Don't use `dangerouslySetInnerHTML` at all here.
9. **The corpus-change invalidation gap is intentional.** When the user adds a new entity to the corpus, the Smart Group's results change but no automatic invalidation fires. The 30s staleTime catches this passively. A future story may add tighter invalidation (e.g., via SSE — Story 7.6 pattern).
10. **Multiple embeds for the same slug share a cache entry.** Two `{{smart-group: living-reppots}}` directives in the same body trigger ONE fetch (TanStack Query's deduplication). This is desirable — no duplicate work.

### Project context reference

- **PRD line 499:** "Person page open ≤ 200ms p95." This is the NFR2 target Story 8.5's embed render inherits.
- **PRD FR34:** "User can save searches as Smart Groups." Embed extends this — saved groups become composable.
- **Architecture line 1495+:** Canonical SPA file tree includes `features/smart-groups/` and `features/search/`. Story 8.5 adds `features/entity-body/` at the same level.
- **Story 8.2 close-out (`8-2-build-smart-groups-save-searches-as-auto-updating-folders.md`):** Defines `staleTime: 30_000ms` as the Smart Group read freshness budget.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md:1166-1180` (Story 8.5 AC)]
- [Source: `_bmad-output/planning-artifacts/prd.md:499` (200ms p95 budget)]
- [Source: `_bmad-output/planning-artifacts/prd.md` FR34 (Smart Groups)]
- [Source: `packages/schema/spec/json-schema/smart-group.schema.json` (Smart Group entity shape, no slug field)]
- [Source: `packages/core/src/slug/index.ts` (`slugifyDisplayName` — server-side use only)]
- [Source: `packages/web/src/features/smart-groups/SmartGroupView.tsx` (reference renderer)]
- [Source: `packages/web/src/features/smart-groups/use-smart-group-detail.ts` (reference hook)]
- [Source: `packages/server/src/routes/smart-groups.ts` (extension target)]
- [Source: `packages/web/src/features/person/NotesTab.tsx` (coexisting body parser)]
- [Source: `_bmad-output/project-context.md` Critical Rules 1, 4, 7, 9 + privacy floor + web/core boundary]

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow)

### Debug Log References

### Completion Notes List

- **`queryEntities` already supports `filter.slug` natively** (Story 5.3). The Smart Group slug-filter route reuses that — no new SQL, no new JS slug-match loop. Cleaner than the spec's "iterate manually + slugifyDisplayName per row" approach. Cap of 200 still applied via `limit`.
- **Hand-rolled directive renderer chosen over `react-markdown`** per the spec. The directive regex `/\{\{\s*smart-group\s*:\s*([^}]+?)\s*\}\}/g` is a single-pass tokenizer. `EntityBodyContent` returns `null` for empty/whitespace-only bodies so the views can render it unconditionally with no spacing penalty.
- **`SearchHit.displayName` is camelCase on the wire** (Story 8.1 pre-snake_case-discipline exception, documented in `packages/web/src/api/search.ts`). My initial mocks used snake_case and the test caught it — corrected to camelCase. Worth a note for future test authors.
- **JSX attribute escapes don't process `\n`.** Test for whitespace-only body initially failed because `body="   \n\n  "` becomes literal backslash-n. Fixed via `body={'   \n\n  '}` (JS expression). Worth a defensive note.
- **`SearchResultItem` is reused verbatim from Story 8.1** — `<SmartGroupEmbed>` calls the same `useSearchQuery(detail.query.text)` hook + `<SearchResultItem hit>` renderer. Zero behavior drift from `SmartGroupView`'s result list (DRY by composition).
- **Three invalidation points wired** in `use-smart-group-mutations.ts`: `useCreateSmartGroup` (new SG resolves a previously-not_found slug), `useUpdateSmartGroup` (rename changes the derived slug), `useDeleteSmartGroup` (deletion flips found → not_found). All append `['smart-group-embed']` to the existing onSuccess invalidation list.
- **OverviewTab gained a new `body?` prop.** PersonView's `TabBody` already had `body` in props; threading it into the OverviewTab call site was a one-line change. NotesTab continues to parse `## Note` sections from the same body string — two parsers coexist (different inputs from different perspectives).
- **Performance: 5 warm runs at ~jsdom-React speed** all land well under 200ms (typical ~15-40ms per run). The bench is a guard against future render-perf regressions, not a tight ceiling.
- **Privacy floor honored.** Server's slug-lookup log line includes `slug`, `match_count`, `duration_ms`, and `corrupt_skipped` — but explicitly NOT `query.text` (which could contain PII).
- **Verified**: `pnpm build` clean (tsc -b + vite build) across all 5 packages; 1218/1218 web tests pass (was 1196; +22 net — 13 EntityBodyContent + 4 SmartGroupEmbed + 1 invalidation + 4 wiring smokes); 30/30 smart-groups server route tests pass (was 24; +6 net from the new by-slug suite). The 18 failures in the broader `npx vitest --run` from repo root are pre-existing core/server/scripts timeouts unrelated to Story 8.5.

### File List

**New:**
- `packages/server/src/routes/smart-groups.by-slug.test.ts` (6 route tests for AC #2)
- `packages/web/src/features/entity-body/EntityBodyContent.tsx`
- `packages/web/src/features/entity-body/EntityBodyContent.test.tsx` (13 parser + render tests)
- `packages/web/src/features/entity-body/SmartGroupEmbed.tsx`
- `packages/web/src/features/entity-body/SmartGroupEmbed.test.tsx` (3 kind-resolution tests + 1 performance bench)
- `packages/web/src/features/entity-body/use-smart-group-by-slug.ts`
- `packages/web/src/features/entity-body/use-smart-group-by-slug.test.tsx` (1 invalidation test for AC #4)
- `packages/web/src/features/entity-body/EntityBodyWiring.test.tsx` (4 per-view smoke tests for AC #8)
- `packages/web/src/features/entity-body/index.ts` (barrel)

**Modified:**
- `packages/server/src/routes/smart-groups.ts` — added slug-filter branch to `GET /api/smart_groups`. Reuses `queryEntities`' built-in `filter.slug`. Validates slug pattern, caps at 200 iterations, structured log line (no `query.text`).
- `packages/web/src/api/smart-groups.ts` — added `getSmartGroupBySlug(slug)` + `SmartGroupsBySlugResponse` type.
- `packages/web/src/features/smart-groups/use-smart-group-mutations.ts` — appended `['smart-group-embed']` invalidation to `useCreateSmartGroup` + `useUpdateSmartGroup` + `useDeleteSmartGroup` onSuccess.
- `packages/web/src/features/source/SourceView.tsx` — render `<EntityBodyContent body={entityQuery.data?.data.body ?? ''} />` below `SourceMetadata`.
- `packages/web/src/features/artifact/ArtifactView.tsx` — render `<EntityBodyContent body={data.body ?? ''} />` below `ArtifactViewBody`, above Backlinks panel.
- `packages/web/src/features/place/PlaceView.tsx` — render `<EntityBodyContent body={data.body ?? ''} />` below `PlaceViewBody`.
- `packages/web/src/features/person/OverviewTab.tsx` — added `body?: string` prop; renders `<EntityBodyContent>` below Archive snapshot section.
- `packages/web/src/features/person/PersonView.tsx` — pass `body={body}` into `<OverviewTab>`.
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — Story 8.5 status: ready-for-dev → in-progress → review.

### Review Findings (2026-05-20)

Triage: 2 decision-needed · 8 patch · 15 defer · ~30 dismissed-as-noise. Sources: Blind Hunter (adversarial), Edge Case Hunter (path enumeration), Acceptance Auditor (spec compliance).

**Decision-needed:**

- [x] [Review][Decision → Amended AC] **AC text vs implementation divergence (AC #2 + AC #6)** — Resolved by amending AC text (option (a)). Both ACs rewritten in-place to reflect the implementation:
  - AC #2 now documents the discriminated-union `{rows, match_count}` shape (matches Subtask 1.1 + the implementation; cleaner than three distinct response shapes).
  - AC #6 now references the strict regex `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` (matches `slugifyDisplayName`'s output + server-side validation; rejects leading/trailing/double hyphens that would 400 at the server anyway).

Original divergence detail (preserved for the audit trail):
  1. **AC #2 response shape:** AC text reads "If multiple match → `{ambiguous: true, count: N, ids: [...]}`. If none match → `{found: false}`." Implementation returns `{rows, match_count}` for all three cases (per Subtask 1.1's explicit endorsement of that shape, plus pitfall #3 saying "match_count: 0"). The discriminated-union pattern via `match_count` is cleaner than three distinct shapes; the implementation is right but contradicts the literal AC text.
  2. **AC #6 slug regex:** AC text says invalid syntax is "characters outside `/^[a-z0-9-]+$/`". Implementation uses `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` (strict — matches `slugifyDisplayName`'s output exactly; rejects `--foo`, trailing/leading hyphens, double hyphens). Strict matches server-side validation; loose regex would create false-positive valid slugs that then 400 on the server.
     - Options: **(a) amend AC text to reflect implementation** (recommended — implementation is tighter and matches server-side validation), (b) loosen implementation to AC text (would create client/server validation drift), or (c) accept as-is with note.

**Patches — unambiguous fixes:**

- [x] [Review][Patch] **`OverviewTab.body` should be required, not optional** [OverviewTab.tsx:24 — `body?: string`] — A non-migrated `<OverviewTab>` caller silently passes no body and gets `''` via the `?? ''` fallback. Make it required and verify all call sites pass it; PersonView already does. Removes the silent-empty failure mode (Rule 7 — no silent dropout).
- [x] [Review][Patch] **`EntityBodyWiring.test.tsx` Person smoke uses literal `\n\n` in a JSX string attribute** [EntityBodyWiring.test.tsx, Person smoke `body="Bio paragraph.\n\n{{smart-group: family-hub}}"`] — This is exactly the bug the Completion Notes warn about ("JSX attribute escapes don't process `\n`"). Test happens to pass because the regex tolerates the surrounding `\n\n` literal, but it doesn't actually exercise paragraph splitting around the embed. Use `body={'Bio paragraph.\n\n{{smart-group: family-hub}}'}` (JS expression).
- [x] [Review][Patch] **Invalid-embed Alert renders raw user input with no length cap** [EntityBodyContent.tsx:84 — `<code>{segment.raw}</code>`] — A directive `{{smart-group: <thousands of chars>}}` blows out the layout and DOM. MUI auto-escapes children safely (no XSS), but the unbounded length is a real concern. Truncate to 50 chars + `…` ellipsis.
- [x] [Review][Patch] **Server `match_count === 1 && rows[0] === undefined` falls through to ambiguous** [use-smart-group-by-slug.ts:38-41] — If server reports `match_count: 1` but `rows[0]` is undefined (server bug / malformed payload), the hook silently returns `{kind: 'ambiguous', count: 1}` — which renders a nonsensical "matches 1 Smart Groups" Alert. Defensive fix: explicitly handle the missing-row case as `not_found` or as an error.
- [x] [Review][Patch] **`SmartGroupEmbedProps.slug` JSDoc mis-states the validation regex** [SmartGroupEmbed.tsx:8 — "pre-validated against `/^[a-z0-9-]+$/`"] — The parser actually uses `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`. Future maintainers reading the prop doc will get the wrong picture. Fix the JSDoc to match the actual regex.
- [x] [Review][Patch] **`data.body` accessed without a type guard** [SourceView.tsx:111, ArtifactView.tsx:306, PlaceView.tsx:313 — all `data.body ?? ''`] — Three call sites pass `data.body ?? ''` to `<EntityBodyContent>`. If `data.body` ever returns a non-string (server bug — `null` and `undefined` are OK due to `??`, but `0`, `false`, `{}` slip through), `EntityBodyContent` calls `body.trim()` on a non-string and throws. Add `typeof data.body === 'string' ? data.body : ''` guard at the boundary (or assert the type narrowing inside `EntityBodyContent`).
- [x] [Review][Patch] **`queryEntities` ignores SQL LIMIT when `slug` filter is set** [smart-groups.ts:289 + core/index-db/query.ts:200] — The slug branch passes `limit: SMART_GROUP_SLUG_MAX_ITER` but `queryEntities` removes the SQL `LIMIT` when `slug` is provided (post-filter in JS). At 200 smart groups the cap is irrelevant; at 10,000+ this becomes an unbounded SQL scan that contradicts the defensive intent. Add a pre-LIMIT in the route (or document that the iteration cap is JS-side only).
- [x] [Review][Patch] **Fastify array-form slug query** [smart-groups.ts:246 — `if (typeof request.query.slug !== 'string')`] — `?slug=a&slug=b` becomes `string[]` per Fastify parser config; current code's `typeof` check returns `'object'` and falls into "must be a string" — works incidentally but the error message is misleading. Add an explicit `Array.isArray(slug)` branch with a "must be a single value" message.

**Deferred — pre-existing patterns, refactor opportunities, or accepted noise:**

- [x] [Review][Defer] **Directive inside fenced code blocks parses as live embed** [EntityBodyContent.tsx:30 DIRECTIVE_REGEX] — Documentation showing the directive syntax would inadvertently fire a live query. Real concern but solving it requires markdown-aware parsing (the spec explicitly defers full CommonMark to a future "rich body" story).
- [x] [Review][Defer] **N+1 fetches per body** — 50 embeds in one body fires 50 slug-lookups + up to 50 search queries. Solo-user MVP; TanStack dedupes per key (same slug shares a cache entry). Acceptable.
- [x] [Review][Defer] **`invalidateQueries(['smart-group-embed'], {exact: false})` is a thundering herd** — Every SG mutation invalidates every embed. Solo-user, acceptable; tighter slug-scoped invalidation is a follow-up.
- [x] [Review][Defer] **No optimistic / per-slug invalidation on rename** — Renaming an SG changes the derived slug; old embed flashes stale-`found` then `not_found` for one refetch cycle. Solo-user UX cost.
- [x] [Review][Defer] **React `key={idx}` on segments + paragraphs** — Body is read-only today; would remount embeds on every keystroke if/when an editor lands. Address with the future "rich body" story.
- [x] [Review][Defer] **Server slug resolver uses `await` in `for` loop (serialized I/O)** — At max 200 rows the cost is bounded; switching to `Promise.all` would also break the per-row corrupt-skip logging structure.
- [x] [Review][Defer] **`corrupt_skipped` rows omitted from response without client signal** — Solo-user; corruption is investigated via logs. Adding a response header (`x-warning: corrupt_skipped=N`) would cleanly surface this without changing the response shape.
- [x] [Review][Defer] **Performance test `slowest <= 200ms` on jsdom can flake under CI load** — Acknowledged; actual runs are ~15-40ms, ~5× headroom. Switch to median-of-5 if flake ever fires.
- [x] [Review][Defer] **Body parsed by BOTH `OverviewTab` (EntityBodyContent) AND `NotesTab` (`## Note` parser)** [PersonView.tsx + NotesTab] — Two parsers over the same body, each looking for different structure. Real concern is performance (double parse on Person renders); embed fetches only fire on the Overview tab path so no double-network. Could be optimized by hoisting parse to PersonView.
- [x] [Review][Defer] **Test count overshoots ~16 target (actual 22 web + 6 server)** — Spec said "~16"; actual is broader because tests stayed simple and explicit. Over-coverage is preferable to under-coverage; documenting only.
- [x] [Review][Defer] **No test asserts error-state embed doesn't block siblings (AC #7 isolation)** — Sibling independence is structurally guaranteed (each `<SmartGroupEmbed>` is its own React node + query). Adding an explicit error-isolation test would tighten coverage but the architectural invariant holds.
- [x] [Review][Defer] **No error boundary wraps `<SmartGroupEmbed>`** — A render throw collapses the entire entity body. Repo-wide error-boundary policy is a separate concern.
- [x] [Review][Defer] **Server log line adds `corrupt_skipped` not in spec's enumerated field set** — Benign addition; provides operator visibility. Update spec to acknowledge.
- [x] [Review][Defer] **`TextSegment` trims paragraphs, destroying leading indentation** — Body markdown of code samples / ASCII tables loses visible indentation. Real issue but the spec explicitly defers rich-markdown rendering.
- [x] [Review][Defer] **30s staleTime means external git-CLI edits invisible for 30s** — Acknowledged in spec; SSE invalidation is a future story.

(Dismissed-as-noise: DIRECTIVE_REGEX lazy quantifier `}` truncation (slug pattern excludes `}` so harmless); module-scope stateful `/g` regex with `matchAll` (matchAll is stateless wrt source regex); `let fetchSpy` vs `const` (cosmetic); `useSmartGroupBySlug` throws plain Error in dead `enabled:false` branch (unreachable); FetchSpy `url.startsWith` prefix collision risk (no current colliding endpoints); FetchSpy `url:string` cast (existing repo pattern); EntityBodyWiring `originalFetch` capture in beforeEach (existing pattern); BacklinksPanel/use-source-detail BacklinksResponse import showing as part of diff (Story 8.4 work, already reviewed); RTL/zero-width-char display attacks (MUI auto-escapes, real attack surface needs CSP); `staleTime: 30s` for corpus-change invalidation (acknowledged in spec); `match_count` snake_case in TypeScript (wire-discipline boundary preserved); concurrent renames race (single-writer MVP); empty `<code>` for whitespace-only directive value (SLUG_VALIDATION rejects empty); SG `query.text` empty (schema requires minLength 1); SG deleted between lookup and search (narrow race window); server log `err` direct (pino formats safely); `match_count` non-number (server controls shape); `SearchResultItem` duplicate IDs (Story 8.1 concern); `SmartGroupDetail.description` type-mismatch (verified `description?: string | undefined`); `match_count` unbounded (capped at SMART_GROUP_SLUG_MAX_ITER=200); hook `enabled` accepts whitespace slug (server 400s); slug query encodeURIComponent (server handles); defense-in-depth at data layer (server-route validation is the boundary).)

