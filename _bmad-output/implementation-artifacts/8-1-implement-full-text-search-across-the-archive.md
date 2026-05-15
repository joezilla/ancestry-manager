# Story 8.1: Implement Full-Text Search Across the Archive

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** to type any term into a global search bar and see matching entities (with type, name, and a highlighted snippet) appear within half a second,
**So that** I can find any name, place, claim, or note across the entire archive instantly, without browsing list-by-list.

## Context (what is and isn't this story)

The **backend already exists**. Stories 1.5 + 1.9 shipped:

- `packages/core/src/index-db/search.ts` — FTS5 wrapper returning `{ id, type, displayName, snippet, rank }`. Snippet contains `<mark>…</mark>` highlights inserted by SQLite FTS5's `snippet()` function.
- `packages/core/src/index-db/schema.sql:69` — the `entity_fts` virtual table with `tokenize = "porter unicode61"` over `display_name` + `body`.
- `packages/server/src/routes/search.ts` — `POST /api/search` and `GET /api/search?text=…&limit=…` calling `executeSearch`. Returns `{ hits: SearchHit[] }`.
- `packages/server/src/mcp-tools/register.ts:81` — `search` MCP tool with the same surface (already counted in the 21-tool total).

**This story does NOT** add a new MCP tool, change the `entity_fts` schema, change the `core.search()` signature, or refactor the index-rebuild pipeline.

**This story DOES**:

1. **Fix the query parser in `routes/search.ts`** so user-typed FTS5 syntax (phrase `"john reppot"`, boolean `john AND maria`, prefix `joh*`) is honoured per AC4. Today the route force-quotes the entire input (`"${text.replace(/"/g, '""')}"`) which kills every operator — bare-word AND-of-tokens still works (FTS5 implicit AND inside a quoted phrase doesn't, so multi-word queries are over-restrictive too).
2. **Build the global search bar UI** in the AppShell topbar (replacing the placeholder slot at `AppShell.tsx:123`).
3. **Build a `/search` results page** that lists hits with entity type, display name, snippet, and a click-through to the entity detail route.
4. **Wire the `cmd-k` / `ctrl-k` keyboard shortcut** to focus the global search bar (the full Linear-style modal `<CommandPalette>` from UX spec §10.2 is deferred — Story 8.1 only needs to satisfy the AC, which is "type → see results → click → navigate").
5. **Verify the 500ms p95 budget** via a benchmark over a 5,000-entity FTS5 corpus.

Per UX-spec §10.4 line 1061, the `<CommandPalette>` and `<SmartGroupSidebarItem>` etc. are listed as Epic 8 components. The story-by-story split is: **8.1 ships the global search bar + results page**; 8.2 ships Smart Groups; later stories add the palette overlay. Don't pre-build palette infrastructure in 8.1 — `<GlobalSearchBar>` + `/search` route is the v1.0 minimum and what the ACs say.

## Acceptance Criteria

**AC1 — Improved server-side query parsing in `packages/server/src/routes/search.ts`.** Replace the current force-quote behaviour (line 29: `const escapedText = \`"${input.text.replace(/"/g, '""')}\"\``) with a parser that:

- **Rejects** empty / whitespace-only input → `validationProblem(requestId, 'search: text is required (non-empty string)')`. (Existing behaviour retained.)
- **Rejects** input containing a `\0` (NUL) byte → `validationProblem(requestId, 'search: text must not contain a NUL byte')`.
- **Caps** input length at 1024 chars. Longer → `validationProblem(requestId, 'search: text must be 1024 chars or fewer')`.
- **Passes the trimmed input through to FTS5** so phrase `"john reppot"`, boolean `john AND maria`, `john OR maria`, `john NOT maria`, prefix `joh*`, and grouping `(john OR maria) AND reppot` all work as users expect.
- **Catches FTS5 syntax errors** from `better-sqlite3` (the engine throws `SqliteError` with `code: 'SQLITE_ERROR'` and a message starting with `"fts5: syntax error"`). Translate to a `validationProblem(requestId, 'search: invalid FTS5 query syntax — see https://sqlite.org/fts5.html#full_text_query_syntax')`. Do NOT bubble the raw `SqliteError` to the client (it's the same shape leak hazard as Story 7.7 AC9).
- **Sanitizes unbalanced quotes** — if the count of unescaped `"` in the input is odd, the FTS5 parser will throw. Prefer to wrap the whole input in `"…"` after escaping internal `"` → `""` ONLY in this specific case (degrade to phrase-mode for the malformed input rather than rejecting outright). Document the rule inline with a comment referencing AC4.

The HTTP-side `text` is still required (string, min length 1). The `limit` cap (1..500, default 50) is unchanged. Move the parsing logic into a small pure helper `parseSearchQuery(rawText, requestId): { text: string } | ProblemDetails` so `executeSearch` stays a coordinator and the helper is independently testable.

**AC2 — Server tests in `packages/server/src/routes/search.test.ts`** (NEW file — there is no existing `search.test.ts`; today coverage is incidental via the MCP integration test). Cover:

- `POST /api/search` with `{ text: 'john' }` → 200 + `{ hits: [...] }` shape; each hit has `id`, `type`, `displayName`, `snippet`, `rank`.
- `POST /api/search` with `{ text: '"john reppot"' }` → 200; phrase-only match. Seed two persons: one whose body contains "john reppot" together, one whose body contains the words separately. Assert only the first appears in results.
- `POST /api/search` with `{ text: 'john AND maria' }` → 200; boolean match. Seed a person mentioning both names and one mentioning only one. Assert only the both-mentioned one appears.
- `POST /api/search` with `{ text: 'joh*' }` → 200; prefix match. Seed two persons ("Johann" and "Bob"). Assert only Johann appears.
- `POST /api/search` with `{ text: '' }` → 400 ProblemDetails (validation).
- `POST /api/search` with `{ text: '   ' }` → 400 ProblemDetails (whitespace-only after trim).
- `POST /api/search` with `{ text: 'john\0maria' }` → 400 ProblemDetails (NUL byte).
- `POST /api/search` with a 2000-char input → 400 ProblemDetails (length cap).
- `POST /api/search` with `{ text: '"unclosed' }` → 200 (degrades to phrase mode for the unclosed quote — see AC1 unbalanced-quote rule). Asserts the FTS5 parser does NOT throw.
- `POST /api/search` with `{ text: '((' }` → 400 ProblemDetails (FTS5 syntax error, translated; the original `SqliteError` message must NOT appear in the response detail).
- `GET /api/search?text=john&limit=10` → 200 + at most 10 hits. Confirms the GET form still works (existing behaviour retained per Story 1.9 — read tools accept both POST and GET).
- Each request preserves and echoes the `x-request-id` header (assert the response header is the same ULID the client sent).

**AC3 — Snippet contains `<mark>` HTML.** The server already returns FTS5-generated snippet strings of the form `…Otto <mark>Reppot</mark> was born…`. The SPA renders these via React's `dangerouslySetInnerHTML` — but **only after sanitization to the `<mark>` whitelist** to prevent XSS if the canonical-store text ever contained `<script>` tags. Implement a single helper `sanitizeSnippet(html: string): string` in `packages/web/src/features/search/sanitize-snippet.ts` that:

- Escapes ALL HTML entities (`<` → `&lt;`, `>` → `&gt;`, `&` → `&amp;`, `"` → `&quot;`, `'` → `&#39;`).
- THEN un-escapes ONLY the FTS5-generated `&lt;mark&gt;` → `<mark>` and `&lt;/mark&gt;` → `</mark>` pair.
- Returns the sanitized string for `dangerouslySetInnerHTML`.

This is the same defense-in-depth idiom as the GitHub markdown renderer: never trust the snippet shape, even though the immediate source is our own SQLite engine — the body text inside FTS5 came from user-authored markdown.

**AC4 — Query syntax must support phrase, boolean, prefix per the user story.** End-to-end (HTTP route + SQLite engine) must honour:

- Bare words (single or multiple, space-separated → implicit AND, FTS5 default).
- Phrase: `"john reppot"`.
- Boolean: `john AND maria`, `john OR maria`, `john NOT maria` (case-sensitive uppercase per FTS5).
- Prefix: `joh*`.
- Grouping: `(john OR maria) AND reppot`.

Each is asserted by AC2's test cases.

**AC5 — Performance budget verification.** Add a benchmark test `packages/core/src/index-db/search.bench.test.ts` (alongside the existing `parser-551.bench.test.ts` and `emitter-7.bench.test.ts`) that:

- Builds a synthetic 5,000-entity index by writing entity rows directly via `upsertEntity` (do NOT walk the filesystem — this bench is testing FTS5, not the rebuild pipeline). Mix types: 4,000 persons + 500 sources + 300 artifacts + 200 places. Bodies are ~500-1000 chars of templated text containing one ULID-derived "display name" plus a deterministic vocabulary of locations and event terms so multi-word and prefix matches have realistic hit counts.
- Times 100 sequential `search(idx, 'john*', { limit: 50 })` calls. Asserts the **p95** (the 95th-percentile call duration after `.sort()`) is `< 500_000 µs` (i.e., 500 ms). Use `performance.now()`-deltas in ms; p95 = `times[Math.floor(times.length * 0.95)]` after sort.
- Gates the body on `process.env.SKIP_BENCH !== '1'` via `it.skipIf(...)` — mirror the parser-551 bench. Top-of-file comment: "NFR3 / Story 8.1 AC5 — runnable via `SKIP_BENCH=0 pnpm --filter core test search.bench`."
- The bench is local-only (matches Story 7.7 AC5 — no CI gate).

**Why FTS5 specifically (not entity_fts JOIN entities again):** the FTS5 query already JOINs `entities` for `display_name` in the existing wrapper (`search.ts:53`). If the p95 fails the budget at 5k entities, the optimization path is (a) ensure SQLite's `PRAGMA cache_size = -8000` is set on the connection or (b) materialise `display_name` directly inside the FTS5 virtual table by re-indexing — but **do not pre-optimize**. Run the bench first; only intervene if it fails.

**AC6 — New SPA feature folder `packages/web/src/features/search/`.** Files:

- `GlobalSearchBar.tsx` — the topbar input. Owns no business logic beyond keyboard focus + submit. On submit, navigates to `/search?q=<encoded>` via `useNavigate`. Renders an MUI `<TextField size="small" variant="outlined">` with a `<SearchIcon>` startAdornment and `aria-label="search"`. Mac/Windows hint chip `⌘K`/`Ctrl+K` is shown via a right-side adornment (`<Chip size="small" variant="outlined">`) only when the input is NOT focused — the chip is informative-only, not clickable.
- `SearchResultsView.tsx` — the visible surface at `/search`. Reads the query from `useSearchParams().get('q')`. If empty/missing: renders an empty-state ("Type a term in the search bar above. Phrase matching, AND/OR/NOT, and `joh*` prefix all work."). If non-empty: fires `useSearchQuery(q)` and renders `<List>` of `<SearchResultItem>` rows. Loading: MUI `<Skeleton>` (5 rows). Error: `<ProblemDetailsDisplay error={query.error} />`.
- `SearchResultItem.tsx` — one row. Renders: a small `<Chip size="small">` for the entity type (color-coded: person=primary, source=secondary, artifact=default, place=info, event=warning), `<EntityLink id={hit.id} displayName={hit.displayName ?? hit.id} />` (or for `E-` IDs, plain text per EntityLink's existing logic), and below in a smaller font, the sanitized snippet rendered with `dangerouslySetInnerHTML={{ __html: sanitizeSnippet(hit.snippet) }}`. The whole row is keyboard-focusable; pressing Enter triggers a navigate-to-entity (NOT a default form submit).
- `use-search-query.ts` — TanStack `useQuery` keyed on `['search', q]`. `enabled: q.trim().length > 0`. `staleTime: 30_000` (the index is rebuilt on every write; 30s is "fresh enough" for typed-search latency). Returns `UseQueryResult<SearchHitsResponse, ApiError>`.
- `sanitize-snippet.ts` — the helper per AC3.
- `use-search-keyboard.ts` — installs a global keydown listener for `cmd+k` / `ctrl+k` that calls `inputRef.current?.focus()` and `event.preventDefault()`. Cleans up on unmount. NOT a generic hook — explicitly scoped to the search input; no other consumers.
- All five `.test.{ts,tsx}` companions.

**AC7 — New SPA api wrapper `packages/web/src/api/search.ts`.** Exports:

```ts
export interface SearchHit {
  id: string;
  type: 'person' | 'source' | 'artifact' | 'place' | 'event';
  displayName: string | null;
  snippet: string;
  rank: number;
}

export interface SearchHitsResponse {
  hits: SearchHit[];
}

export interface SearchArgs {
  text: string;
  limit?: number;
}

export function searchEntities(args: SearchArgs): Promise<ApiResult<SearchHitsResponse>>;
```

Uses `apiGet` against `GET /api/search?text=<encoded>&limit=<n>` (the GET form is preferred for cacheability; the server route already supports both). Re-export from `web/src/api/index.ts` alongside the existing `exportGedcom7` and `entities` wrappers.

**AC8 — New SPA route `/search` registered in `packages/web/src/router.tsx`.** Add `{ path: 'search', element: <Search /> }` between `/export` and the catch-all `'*'`. Adds `import Search from './routes/search'` at the top. The route file `packages/web/src/routes/search.tsx` is a thin wrapper that renders `<SearchResultsView />` — matches the existing `routes/export.tsx → features/export/ExportGedcom7View` pattern.

**AC9 — `AppShell.tsx` integration.** Replace the placeholder comment at line 122-123 (`/* Right-aligned slot reserved for future user menu / search (post-v0.5). */`) with `<GlobalSearchBar />`. The search bar lives inside the `<Toolbar>` after the spacer `<Box sx={{ flexGrow: 1 }} />`, so it's right-aligned on wide screens and adjacent to the title (or below it via wrap) on narrow screens. Use `<Box sx={{ width: { xs: 180, md: 320 } }}>` to keep the input usable but not gigantic. The bar appears on EVERY AppShell-wrapped route, including `/search` itself (allows refining the query without backing out).

**AC10 — Click-through navigates to the entity detail route.** Per the AC ("clicking a result navigates to the entity detail page"), each `<SearchResultItem>` is a `<ListItemButton component={RouterLink} to={routeForEntity(hit.id)}>` where `routeForEntity` extracts the prefix and maps to `/people/<id>` / `/sources/<id>` / `/artifacts/<id>` / `/places/<id>` (same map as `EntityLink.tsx:14`). For Event IDs (`E-` prefix), the row is non-clickable (matches `EntityLink`'s event behaviour — no detail page). Show a subtle `(event)` caption in this case.

**AC11 — `useEffect` AbortController for stale-query cancellation.** When the user types `j` → `jo` → `joh` quickly, three sequential queries fire. TanStack Query already deduplicates by key, but a slow first request can race a fast third. The `useSearchQuery` hook MUST pass `signal: AbortSignal` to `apiGet` via `apiOptions.signal` (already supported per `client.ts:11`). The `signal` is the one TanStack passes into the `queryFn` argument. Verify in the hook test by triggering a rapid sequence and asserting `fetch` was called with an `AbortSignal` (or that the abort actually fires when the component unmounts).

**AC12 — Debounce typed input by 200ms in `GlobalSearchBar`.** The search bar input is controlled (`useState`). Keystrokes update local state immediately. **Submission** to the URL happens via:

- **Enter key** → immediate navigate-to-`/search?q=<value>`.
- **Idle 200ms** → debounced navigate-to-`/search?q=<value>` IF the user is already on `/search`. Otherwise typing doesn't navigate; it just updates the local input state — the user must press Enter to leave their current page. This prevents "I'm looking at a Person and accidentally trapped my keystrokes in the search bar" surprise.

The 200ms is short enough to feel "live" on the results page and long enough that a 5-char word doesn't fire 5 separate FTS5 queries. Hard-coded; no config knob.

**AC13 — `cmd+k` / `ctrl+k` focuses the search bar globally.** The keyboard shortcut listener registers on `document` (via `useSearchKeyboard` per AC6). When the focused element is an `<input>`, `<textarea>`, or `contenteditable` element OTHER than the search input itself, the shortcut still fires (this is the expected Linear / GitHub / Notion behaviour — `cmd+k` always reaches the global palette). The handler calls `event.preventDefault()` to suppress browser default ("Focus location bar" in Chrome on some platforms ISN'T `cmd+k` — but Mac Safari has `cmd+k` bound to "Clear console"; we override).

**AC14 — Empty-state when there are zero hits.** `<SearchResultsView>` distinguishes (a) query is empty → "Type a term to search" prompt; (b) query has results → list; (c) query returned zero results → "No matches for `<q>`. Try a broader term, a prefix like `joh*`, or remove operators." All three are calm, sentence-cased microcopy. No exclamation marks. No illustration.

**AC15 — `no-direct-fetch.test.ts` allowlist unchanged.** No new file calls `fetch` directly; all network traffic flows through `apiGet`. The existing two-file allowlist (`api/client.ts`, `api/sse.ts`) is sufficient.

**AC16 — TanStack cache invalidation hook for writes (deferred unless trivial).** When a write commits a new/changed entity, ideally the open `/search?q=…` page would auto-refresh. The clean implementation is `queryClient.invalidateQueries({ queryKey: ['search'], exact: false })` from every mutation hook. **For Story 8.1, do NOT add this invalidation everywhere** — that's a 10+ file change ripple and the AC doesn't require it. Instead, set `staleTime: 30_000` per AC6 so a refocus or refetch after 30s picks up changes, and document in Completion Notes that finer invalidation is deferred to either Story 8.5 (embedded queries) or a dedicated patch. If the user wants instant refresh, they reload the page — acceptable for a v1.0 minimum.

**AC17 — No new MCP tool.** The existing `search` MCP tool (registered at `mcp-tools/register.ts:81`) already covers the AI-peer search use case. Do NOT bump the tool count (stays at 21). Verify by NOT modifying `server.integration.test.ts:109` or the `[ … 'search', ... ]` array at lines 113-143.

**AC18 — Top-bar layout doesn't shift the existing nav drawer.** The `<GlobalSearchBar>` lives inside `<Toolbar>`, which already takes the full topbar height (56 px per UX spec line 463). Adding the input does NOT push the AppBar taller. Verify visually + via the existing `router.test.tsx` (which already renders the AppShell at `/`); add an assertion that `screen.getByRole('searchbox')` is present on the `/` route.

**AC19 — Logging fields on the server.** The route emits one structured log line per request:

```
{ msg: 'search', request_id, text_length, hit_count, duration_ms }
```

at info level on success. **NEVER log the raw query text** (NFR21 — privacy floor; the user may type "Mark adopted in 1955" looking for a sensitive Note). `text_length` is sufficient for size diagnostics. On query-syntax-error: `{ msg: 'search_invalid_query', request_id, text_length, error_class: 'fts5_syntax' }` at warn level.

**AC20 — All gates green.** `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`. Manual smoke: type `john*` in the global bar from `/` → land on `/search?q=john*` → see results → click one → land on the entity page.

## Tasks / Subtasks

- [x] **Task 1 (AC1, AC19):** Refactor the server search route.
  - [x] 1.1 Extract `parseSearchQuery(rawText: unknown, requestId: string): { text: string } | ProblemDetails` to a new exported helper in `packages/server/src/routes/search.ts` (keep it co-located; it's not big enough for its own file).
  - [x] 1.2 Implement the validation rules: non-string / empty / whitespace-only → validationProblem (existing rule preserved). NUL byte → validationProblem. Length > 1024 → validationProblem. Otherwise → `{ text: trimmed }`.
  - [x] 1.3 In the helper, if the trimmed text has an odd count of unescaped `"`, transform to `"<escaped>"` (degrade to phrase mode) per AC1 unbalanced-quote rule.
  - [x] 1.4 Replace the force-quote at line 29 with a `try { … } catch (err) { /* check SqliteError */ … }` around `search(ctx.index, parsed.text, { limit })`. If the error is FTS5 syntax → return `validationProblem(requestId, 'search: invalid FTS5 query syntax — see https://sqlite.org/fts5.html#full_text_query_syntax')`. Other errors re-throw (Fastify error handler surfaces them as 500 Problem-Details).
  - [x] 1.5 Add the AC19 log line. Uses `ctx.logger.info({ ... })` so tests can spy on the logger (deviation from spec's `request.log.info` — see Completion Notes).

- [x] **Task 2 (AC2):** Server tests in `packages/server/src/routes/search.test.ts` (NEW file).
  - [x] 2.1 Build the test harness: `mkdtemp` + `initializeDataRepo` + `gitInit` + write entity files for the seed corpus via raw `writeFile` (writeEntityFile requires full FrontmatterBase; raw file-write + rebuildIndex matches the project precedent in `update-conclusion.test.ts`). Rebuild the SQLite index. Build the Fastify app via `inject()`.
  - [x] 2.2 Seed 3 persons. Otto's body was extended to "Otto Reppot was born in Cologne. Brother of John. Married Maria." so the `john AND maria` boolean test has a single both-mentioned hit (deviation from spec — see Completion Notes).
  - [x] 2.3 Run all AC2 assertions in single-test-per-case style.
  - [x] 2.4 Assert the snippet contains `<mark>` around the matched substring for at least one hit.
  - [x] 2.5 Assert NUL-byte body → 400 ProblemDetails; FTS5-syntax-error body (`((`) → 400 with `'invalid FTS5 query syntax'` in `detail`, and the message must NOT contain `'SqliteError'` or `'better-sqlite3'`.
  - [x] 2.6 Assert the unbalanced-quote degradation works: `{ text: '"unclosed' }` returns 200 with hits.
  - [x] 2.7 Assert the GET form still works.
  - [x] 2.8 Assert the response headers include `x-request-id` matching the request's id.
  - [x] 2.9 Assert NO entry in the response includes Maria's id for the query `john AND maria` (boolean AND works).

- [x] **Task 3 (AC5):** Performance benchmark `packages/core/src/index-db/search.bench.test.ts` (NEW file).
  - [x] 3.1 Top-of-file comment in place.
  - [x] 3.2 Gated via `describe.skipIf(!RUN_BENCH)` where `RUN_BENCH = process.env.SKIP_BENCH === '0'` (mirrors the `emitter-7.bench` pattern: skip by default, run when SKIP_BENCH=0).
  - [x] 3.3 In-memory index via `IndexDatabase.openInMemory()` — confirmed `database.ts` exposes this.
  - [x] 3.4 5,000 entity rows seeded via `upsertEntity` inside one transaction, with deterministic vocabulary and ~10-sentence bodies.
  - [x] 3.5 100 sequential `search(idx, 'john*', { limit: 50 })` calls timed with `performance.now()`; sorted to derive p50/p95/p99.
  - [x] 3.6 Assert `p95 < 500` (ms); locally measured p95 ≈ 1.68 ms.
  - [x] 3.7 Not needed — `:memory:` is supported.

- [x] **Task 4 (AC7):** Build the SPA api wrapper `packages/web/src/api/search.ts`.
  - [x] 4.1 Exports `SearchHit`, `SearchHitsResponse`, `SearchArgs`. Wire shape mirrors core's camelCase `displayName` — see Completion Notes.
  - [x] 4.2 `searchEntities(args, opts?)` accepts `ApiOptions` so the TanStack signal can plumb through. Encoded via `URLSearchParams`.
  - [x] 4.3 Re-exported from `packages/web/src/api/index.ts`.

- [x] **Task 5 (AC6, AC11, AC12, AC13):** Build the feature folder `packages/web/src/features/search/`.
  - [x] 5.1 `sanitize-snippet.ts` (escape-then-unescape-mark algorithm).
  - [x] 5.2 `use-search-query.ts` — TanStack `useQuery` with signal plumbing, `staleTime: 30_000`, `enabled: trimmed.length > 0`.
  - [x] 5.3 `use-search-keyboard.ts` — cmd+k / ctrl+k focuses + selects the input; cleans up on unmount.
  - [x] 5.4 `GlobalSearchBar.tsx` — MUI TextField with SearchIcon, hint Chip, Enter-navigates, 200 ms debounced replace-navigate while on `/search`.
  - [x] 5.5 `SearchResultItem.tsx` — type Chip + display name + sanitized snippet. Whole row is a `ListItemButton component={RouterLink}` for P/S/A/PL; plain ListItem for E-prefix events. The deeper EntityLink was swapped to plain Typography to avoid nested anchors inside the clickable row.
  - [x] 5.6 `SearchResultsView.tsx` — three-state render (prompt / loading / hits / no-matches) plus a header `Search results for "{q}"` when non-empty.

- [x] **Task 6 (AC8):** Route wiring.
  - [x] 6.1 `packages/web/src/routes/search.tsx` is a one-line `export { SearchResultsView as default }` re-export, matching the existing `routes/export.tsx` pattern.
  - [x] 6.2 `router.tsx` imports `Search` and adds `{ path: 'search', element: <Search /> }` between `/export` and `'*'`.

- [x] **Task 7 (AC9, AC18):** Integrate the search bar into the topbar.
  - [x] 7.1 `AppShell.tsx` imports `GlobalSearchBar` from the `features/search` barrel.
  - [x] 7.2 Placeholder slot replaced with `<Box sx={{ width: { xs: 180, md: 320 } }}><GlobalSearchBar /></Box>`.
  - [x] 7.3 Existing router tests pass; new `/` test asserts `screen.getByRole('searchbox')`.

- [x] **Task 8 (AC6, AC10, AC11):** Tests for `features/search/`.
  - [x] 8.1 `sanitize-snippet.test.ts` — 6 cases (plain, mark preserved, script escaped, entity escaping, double-escape stays, mixed mark + special chars).
  - [x] 8.2 `use-search-keyboard.test.tsx` — 4 cases (cmd+k focuses, ctrl+k focuses, plain `k` does not, cleanup on unmount).
  - [x] 8.3 `use-search-query.test.tsx` — 4 cases (disabled on empty, disabled on whitespace, GET /api/search fires, AbortSignal is passed).
  - [x] 8.4 `GlobalSearchBar.test.tsx` — 5 cases (Enter navigates, non-`/search` debounce no-ops, `/search` 200 ms debounce navigates with replace, hint chip toggles on focus, Enter on empty no-ops).
  - [x] 8.5 `SearchResultsView.test.tsx` — 3 cases (empty prompt, hits row, no-matches copy).
  - [x] 8.6 `SearchResultItem.test.tsx` — 3 cases (person → /people, source → /sources, event non-clickable + qualifier).
  - [x] 8.7 `router.test.tsx` extended with a `/search?q=john` mock + heading assertion.
  - [x] 8.8 `router.test.tsx` extended with a `searchbox` role assertion at `/`.

- [x] **Task 9 (AC1, AC2):** Server log assertion (AC19) — folded into `routes/search.test.ts` via `vi.spyOn(ctx.logger, 'info' | 'warn')`. Both `search` info and `search_invalid_query` warn cases assert structure + no raw-text leak.

- [ ] **Task 10 (AC20):** Manual smoke (no automated gate). **Deferred to human reviewer — dev agent cannot drive a browser. Behaviour is covered by the routes test + the router-integration test.**
  - [ ] 10.1 `pnpm dev` in the workspace root.
  - [ ] 10.2 In another shell, seed the data repo with a non-empty canonical store (or use an existing one with a few Person + Source entries).
  - [ ] 10.3 Navigate to `http://localhost:5173/` in a browser.
  - [ ] 10.4 Press `cmd+k` (Mac) or `ctrl+k` (Windows/Linux); confirm the topbar search input gains focus.
  - [ ] 10.5 Type "john"; press Enter; confirm landing on `/search?q=john` with a results list. Time-from-keystroke to rendered results should subjectively feel `< 500ms`.
  - [ ] 10.6 Click one of the results; confirm navigation to the entity detail page.
  - [ ] 10.7 Type `"john reppot"` (with quotes); confirm phrase match.
  - [ ] 10.8 Type `john*`; confirm prefix match.
  - [ ] 10.9 Type `((`; confirm a "invalid FTS5 query syntax" ProblemDetails is rendered, not a raw exception.

## Dev Notes

### What this story IS, exactly

A **UI + query-parsing improvement** on top of an already-shipped backend. The work is:

1. **One small server-route refactor** (`routes/search.ts`) — replace force-quote with a parser that respects FTS5 operators while catching engine errors.
2. **One new SPA feature folder** (`features/search/`) — global topbar input + results page.
3. **One new SPA route** (`/search`).
4. **One small AppShell edit** (replace the placeholder slot).
5. **One performance benchmark** at 5k entities.

### What this story is NOT

- **NOT** a `<CommandPalette>` overlay. UX spec §10.2 calls one out for Epic 8 — defer to a later story (or 8.2/8.5 as discovery context naturally builds toward it). 8.1's ACs need a global search bar that satisfies the AC, not a modal palette.
- **NOT** a Smart Group surface. 8.2 owns that.
- **NOT** a re-indexing pipeline change. The FTS5 schema and rebuild loop from Story 1.5 are unchanged.
- **NOT** a new MCP tool. The existing `search` tool is sufficient.
- **NOT** a real-time invalidation system. `staleTime: 30_000` is the v1.0 baseline. AC16 documents the deferral.

### Why the query parser must change

The current behaviour at `packages/server/src/routes/search.ts:29` is:

```ts
const escapedText = `"${input.text.replace(/"/g, '""')}"`;
const hits = search(ctx.index, escapedText, { limit });
```

This **wraps every user query in phrase-match quotes**. Examples:

| User types | Today's behaviour | Correct behaviour per AC4 |
|---|---|---|
| `john` | `"john"` — exact word match (works) | `john` — single-word match (same result) |
| `john reppot` | `"john reppot"` — phrase only (broken — must appear contiguously) | `john reppot` — implicit AND, any order (FTS5 default) |
| `"john reppot"` | `""john reppot""` — invalid FTS5 syntax (rejected) | `"john reppot"` — phrase match |
| `john AND maria` | `"john AND maria"` — literal phrase (no boolean) | `john AND maria` — boolean AND |
| `joh*` | `"joh*"` — literal `joh*` (no prefix expansion) | `joh*` — prefix match |

The fix is to **pass user input straight through to FTS5** (after the safety validations in AC1) and let FTS5 do what FTS5 does. The only special case is **unbalanced quotes** (odd count of `"`), where we degrade to phrase mode by wrapping the whole string in `"…"` (with internal `"` escaped as `""`). All other syntax issues bubble up as `SqliteError` and we translate them to a `validationProblem` with a documented message.

### Why we don't sanitize at the SQL boundary (we already use prepared statements)

The current code (`packages/core/src/index-db/search.ts:39-60`) uses `prepare<…>(…).all(...)` — a parameterized query. **The query text is NOT concatenated into SQL.** SQL injection through the search input is structurally impossible. The "sanitization" needed here is **FTS5 grammar safety**, NOT SQL injection prevention.

### Why we snake_case-mirror the existing core return shape (not normalize)

`packages/core/src/index-db/search.ts:43` returns `displayName` (camelCase). This was pre-snake_case-discipline (Story 1.5 era). Today's stories enforce `snake_case` at every wire boundary per project-context.md Top-10 Rule 4. **But changing the core return shape would ripple to:**

- `core/index-db/search.ts` itself (1 file)
- `core/index-db/index.test.ts` (existing tests asserting shape)
- `server/routes/search.ts` (it passes the shape through verbatim)
- `server/server.integration.test.ts` (the MCP `search` tool test asserts shape)
- Any AI peer's understanding of the `search` MCP tool's response (a meaningful contract change)

This is out of scope for 8.1. Document the deviation in Completion Notes; if the project later normalizes the wire shape, this becomes a contained refactor in `core/index-db/search.ts` plus a tool-schema bump.

**Concretely in 8.1:** the new SPA `api/search.ts` types use `displayName` (camelCase) matching the wire. The server route is untouched on the response shape.

### Why `staleTime: 30_000`

The FTS5 index is rebuilt on every successful write via `core/index-db/upsert.ts` (called from `withTransaction()`). A typed query against `/api/search` always hits the freshest index. The `staleTime` knob in TanStack is about **client-side cache TTL**, NOT server freshness. 30 seconds means: if the user types "john", browses to a Person, edits a Note that mentions "john", then comes back to the still-open `/search?q=john` tab, they see stale results for up to 30s. Acceptable for v1.0. AC16 documents the deferral of finer invalidation.

### Why a search input in the AppBar (not a modal palette)

Per UX spec line 463: "Topbar: fixed, 56 px tall, full width. Logo … + **global search (`cmd-k`)** + Review Queue count + dashboard link + settings menu." The global search **input** is part of the topbar. The `cmd-k` shortcut is the keyboard accelerator for that input. The full modal `<CommandPalette>` (UX spec line 1014) is a separate component listed for Epic 8 but not required by Story 8.1's ACs.

Direction for the dev agent: build the input bar with the keyboard shortcut wiring; do NOT build a modal/dialog overlay. If a later story (8.5 or beyond) wants the palette UX, that's an additive change — the input keeps working.

### Why 200ms debounce when on `/search`, immediate Enter otherwise

The user pattern this design serves:

- **On any page:** typing a word in the search bar should NOT navigate the user away mid-thought. Enter is the explicit "go to search" signal. (This matches GitHub's behaviour.)
- **On `/search` already:** the user is iterating on the query — typing letters one at a time. Debounced URL-replace gives them live results without spamming the URL bar history. 200ms is the same number Linear / Notion use; short enough to feel live.

The hard-coded 200ms is intentional: no config knob, no `defaultSearchDebounceMs` constant tucked away in a settings file. Future stories can extract if the value needs to change.

### Critical patterns to follow

1. **Top-10 Rule 1 — Single-write-path.** Search is read-only; this story adds NO writes. No `withTransaction()` involvement.
2. **Top-10 Rule 4 — `snake_case` at every data boundary.** The HTTP request body is `{ text, limit }` (snake_case-compatible bare words). The response wire shape preserves the pre-snake_case `displayName` (deviation documented above; do NOT silently rename).
3. **Top-10 Rule 8 — Idempotency.** Search is a GET; idempotent by definition. No `request_id` cache needed beyond echo behaviour.
4. **Top-10 Rule 9 — No telemetry.** No "user searched for X" analytics. No outbound calls. Pino logs only, and even those NEVER log the raw query text (NFR21).
5. **Top-10 Rule 10 — Plain-text + git is the audit trail.** Reads don't commit; there's no audit row to add.
6. **No CORS.** Same-origin. The Vite proxy already handles `/api/*`.
7. **Strict mode TS, no `any`.** `SearchHit.type` is narrowed to the entity-type union; `displayName` is `string | null`; `rank` is `number`.
8. **No new dependencies.** All UI work uses existing MUI 9 + react-router 7 + TanStack Query 5 primitives. No `cmdk` library, no `fuse.js`, no `flexsearch` — the existing FTS5 is the search engine.
9. **Co-located tests.** Each `.tsx` / `.ts` in `features/search/` has a `.test.*` neighbour.
10. **Pino structured logs.** Fields per AC19. Strict whitelist; `text_length` only, never `text`.
11. **`exactOptionalPropertyTypes`** (Stories 6.3 / 6.4 / 7.x): use `T | undefined` widening on optional types. `SearchArgs.limit?: number | undefined`.
12. **`useLocation()` over `window.location`** (Story 7.4 P-HIGH-3): in `GlobalSearchBar`, use `useLocation().pathname` for the on-`/search`-only debounced navigate, not `window.location.pathname`.
13. **Fresh `Response` per fetch mock** (Story 7.3 P10): in the router-integration test, the search mock must return a new `Response` each call.
14. **`vi.stubGlobal('fetch', fn)` + `vi.unstubAllGlobals()`** (Story 7.5 P-MEDIUM-7): if you stub `fetch` in any test, prefer the `stubGlobal` idiom over bare `globalThis.fetch = …` assignment.
15. **`xMl`-style listener cleanup** (general React pattern): `useSearchKeyboard` MUST `removeEventListener` in its cleanup function. Add a test that mounts → fires `cmd+k` (focuses) → unmounts → fires `cmd+k` again → assert NOT focused (proves cleanup ran).

### Library / framework requirements

- **Fastify v5** — already pinned. The route uses standard `app.post()` + `app.get()` + `request.requestId` + `sendProblem`.
- **`better-sqlite3` v11** — already pinned. The FTS5 syntax error surfaces as `SqliteError` with `.code === 'SQLITE_ERROR'` and a message starting with `'fts5: '`. Catch by `instanceof` and message-prefix check; don't catch by `.code` alone (other SQL errors share that code).
- **`@tanstack/react-query` v5** — `useQuery` with `signal` from the `queryFn` argument (AC11). `queryClient.cancelQueries` and `invalidateQueries` are NOT needed for 8.1.
- **MUI 9** — `TextField`, `Box`, `Chip`, `List`, `ListItem`, `ListItemButton`, `Typography`, `Skeleton`, `Stack`. `SearchIcon` from `@mui/icons-material/Search`. No new components.
- **react-router v7** — `useNavigate`, `useSearchParams`, `useLocation`, `Link as RouterLink`. Standard idioms.
- **`@ancestry-manager/core`** — existing `search()` function. No new core exports.

### File structure / file list

NEW:

- `packages/server/src/routes/search.test.ts`
- `packages/core/src/index-db/search.bench.test.ts`
- `packages/web/src/api/search.ts`
- `packages/web/src/routes/search.tsx`
- `packages/web/src/features/search/GlobalSearchBar.tsx`
- `packages/web/src/features/search/GlobalSearchBar.test.tsx`
- `packages/web/src/features/search/SearchResultsView.tsx`
- `packages/web/src/features/search/SearchResultsView.test.tsx`
- `packages/web/src/features/search/SearchResultItem.tsx`
- `packages/web/src/features/search/SearchResultItem.test.tsx`
- `packages/web/src/features/search/use-search-query.ts`
- `packages/web/src/features/search/use-search-query.test.tsx`
- `packages/web/src/features/search/use-search-keyboard.ts`
- `packages/web/src/features/search/use-search-keyboard.test.tsx`
- `packages/web/src/features/search/sanitize-snippet.ts`
- `packages/web/src/features/search/sanitize-snippet.test.ts`
- `packages/web/src/features/search/index.ts` (barrel, exports `GlobalSearchBar`)

UPDATED:

- `packages/server/src/routes/search.ts` — refactor per Task 1
- `packages/web/src/api/index.ts` — re-export the new search types/wrapper
- `packages/web/src/router.tsx` — add `/search` route
- `packages/web/src/router.test.tsx` — extend with `/search` navigation + `/` searchbox assertion
- `packages/web/src/AppShell.tsx` — replace the placeholder slot with `<GlobalSearchBar />`

UNCHANGED (read for context only — do NOT edit):

- `packages/core/src/index-db/search.ts` — the FTS5 wrapper; consumed as-is
- `packages/core/src/index-db/schema.sql` — `entity_fts` table; consumed as-is
- `packages/core/src/index-db/index.test.ts` — existing tests for the wrapper
- `packages/server/src/mcp-tools/register.ts` — `search` tool registration; unchanged (AC17)
- `packages/server/src/server.integration.test.ts` — the 21-tool list assertion stays at 21 (AC17)
- `packages/web/src/ui/EntityLink.tsx` — the prefix-to-route map is duplicated inline by `SearchResultItem.routeForEntity` (small enough to inline; avoid the temptation to extract)

### Testing requirements

- All gates green: `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`.
- Target ~25+ new tests across server + core + web:
  - **Server**: 11 in `routes/search.test.ts` (the 11 AC2 cases).
  - **Server**: 2 log-line assertions (Task 9).
  - **Core**: 1 bench test (gated on `SKIP_BENCH`).
  - **Web/api**: 1 unit test for `searchEntities` (URL encoding, ApiOptions passthrough).
  - **Web/feature**: 12+ across the seven feature files (sanitize-snippet: 5; keyboard: 3; query-hook: 3; bar: 5; results-view: 4; item: 2).
  - **Web/integration**: 2 added in `router.test.tsx` (`/search` navigation + `/` searchbox).
- **Real ephemeral git repo for server tests** — `mkdtemp` + `initializeDataRepo` + `gitInit` exactly as `gedcom.integration.test.ts` does it. **Never mock git.** Each test rebuilds the SQLite index from canonical files via `rebuildIndex` to ensure FTS5 is populated.
- **Fastify `inject()` for HTTP route tests** — buffers full body; sufficient for JSON responses.
- **Vitest + RTL for web tests** — no Storybook.
- **Fresh `QueryClient` per test** — `new QueryClient({ defaultOptions: { queries: { retry: false } } })`; wrap in `<QueryClientProvider>`.
- **`MemoryRouter` for components that need routing context** — `<MemoryRouter initialEntries={['/search?q=john']}>`. The `useNavigate` mock pattern: `vi.mock('react-router', async () => { const actual = await vi.importActual<typeof import('react-router')>('react-router'); return { ...actual, useNavigate: () => mockNavigate }; })`.
- **Mock `fetch` URL-aware** — the existing `router.test.tsx` already does branch-by-URL; add a `/api/search` branch returning a fresh `Response` with the seeded hits.
- **`vi.useFakeTimers()` for the 200ms debounce test** — RTL's `userEvent.type` interacts with fake timers; advance via `vi.advanceTimersByTime(250)` after typing.

### Previous-story intelligence (Stories 1.5, 1.9, 3.5.7, 7.x)

**Apply proactively:**

- **`core.search()` is already done.** Story 1.5 shipped it. The work here is wrapping it + a query-parser fix. Do NOT re-implement.
- **The MCP `search` tool already exists.** Story 1.9 shipped it. Do NOT add another. The 21-tool count from Story 7.7 stays at 21.
- **`useListKeyboard` is the precedent for keyboard handling** (Story 3.5.7). The `use-search-keyboard` hook is intentionally NOT a generic variant — it's tightly scoped to one input ref. Don't try to overload `useListKeyboard`; the surfaces are different (one is a row navigation hook, the other is a global focus shortcut).
- **`exactOptionalPropertyTypes`** (Stories 6.3 / 6.4 / 7.x review patches): use `T | undefined` widening for optional types. `SearchArgs.limit?: number | undefined`.
- **Fresh `Response` per fetch** (Story 7.3 P10): each mocked fetch call returns a fresh `Response` to avoid "body already consumed" errors.
- **Crockford-base32 ULID test fixtures** (Stories 7.x): no `I`, `L`, `O`, `U`. Pattern `^[0-9A-HJKMNP-TV-Z]{26}$`. Required for any seeded `P-<ULID>` test fixture.
- **`useLocation()` over `window.location`** (Story 7.4 P-HIGH-3): `GlobalSearchBar`'s on-`/search` debounce check uses `useLocation().pathname`.
- **`vi.stubGlobal` + `vi.unstubAllGlobals()`** (Story 7.5 P-MEDIUM-7 pattern): preferred over bare assignment.
- **Pino log assertion pattern** (Story 7.6 SSE pattern): capture logs via `app.log.child({})` spy or via the `pino-test` library if available; check the existing `staged-writes-stream.test.ts` for the canonical idiom.
- **No outbound HTTP calls in search** (project-context.md Top-10 Rule 9): no Sentry, no PostHog, no anonymous analytics. Pino logs only.
- **`reply.hijack()` was used in 7.6** for SSE; NOT needed here. Search is a normal JSON GET/POST.
- **`apiGet` accepts an `ApiOptions` second arg with `signal`** (`api/client.ts:11`): use this for AC11 abort wiring.

### Git intelligence (recent commit patterns)

Recent commits:

- `6deb15f feat(story-7.6): auto-refresh review queue via SSE + 18 code review patches`
- `100ff24 docs(story-7.6): draft auto-refresh review queue via SSE — ready-for-dev`
- `c635bd9 feat(story-7.5): bulk accept/reject/spot-check UI + 16 review patches`

Patterns to follow:

- **`feat(story-X.Y): <summary>`** commit-message header. Story-completion commits include the patch-application count.
- **Per-story patch counts in commit summary.** Code-review patches fold into the same feature commit (one branch, one merge — no separate "patches" commits).
- **`docs(story-X.Y): draft <summary> — ready-for-dev`** for story-file creation. This story file will land under that pattern.

### Project context reference

Loaded from `_bmad-output/project-context.md`. Hot rules for this story:

- **Strict mode TS, no `any`.** Every type narrowing here is explicit.
- **`snake_case` at boundaries.** The HTTP body fields are `text`, `limit`, `hits` — already snake_case-compatible bare words. The internal-shape deviation (`displayName` on the wire) is documented above.
- **No CORS, localhost-only.** Same-origin Vite proxy.
- **No telemetry.** No outbound calls; no analytics on search usage.
- **No `console.log` in committed code.** Pino on the server; in the SPA, errors flow through `ProblemDetailsDisplay`. The only `console.warn` allowed is the one already in `api/client.ts` for the missing-`x-request-id` header dev warning.
- **AI-as-peer voice.** Empty-state and zero-result microcopy is calm, factual, sentence-cased, no exclamation: "Type a term to search.", "No matches for `<q>`. Try a broader term, a prefix like `joh*`, or remove operators."
- **Plain-text + git is the audit trail.** Search is read-only; no audit involvement.
- **ULIDs are opaque.** `routeForEntity` matches by prefix string (`P-`, `S-`, etc.), never parses the ULID body.
- **Logging fields.** Server emits one `'search'` info log per success (`request_id`, `text_length`, `hit_count`, `duration_ms`). NEVER the raw text (NFR21).
- **No `parse-gedcom`-style external libs.** No `cmdk`, no `fuse.js`, no `flexsearch`. The existing FTS5 is the search engine.

### Read-existing-files checklist (do this before writing code)

Critical files this story extends or depends on — **read them fully before editing**:

- `packages/core/src/index-db/search.ts` (the wrapper you're calling; understand the return shape).
- `packages/core/src/index-db/schema.sql:66-75` (the `entity_fts` table definition; `tokenize = "porter unicode61"`).
- `packages/core/src/index-db/index.test.ts` (existing search tests; understand the seed pattern).
- `packages/core/src/index-db/database.ts` (Task 3.3 — check if `:memory:` is supported by `openIndexDatabase`).
- `packages/core/src/index-db/upsert.ts` (Task 3.4 — `upsertEntity` for the bench seed).
- `packages/core/src/index-db/rebuild.ts` (Task 2.1 — `rebuildIndex` for the server-test seed).
- `packages/core/src/gedcom/parser-551.bench.test.ts` (Task 3 — the `SKIP_BENCH` gating pattern to copy verbatim).
- `packages/server/src/routes/search.ts` (Task 1 — the file you're refactoring).
- `packages/server/src/routes/start-batch.ts` (Task 1 reference — direct-execute route pattern for the log-line idiom).
- `packages/server/src/problem-details.ts` (Task 1 — `validationProblem` helper).
- `packages/server/src/plugins/error-handler.ts` (Task 1.4 — `sendProblem` helper).
- `packages/server/src/server.integration.test.ts:109-145` (Task — assertion stays at 21; do NOT modify).
- `packages/server/src/routes/staged-writes-stream.test.ts` (Task 9 — Pino spy idiom).
- `packages/web/src/AppShell.tsx` (Task 7 — minimal-diff target; insert `<GlobalSearchBar>` at line 122).
- `packages/web/src/router.tsx` (Task 6.2 — add the `/search` route).
- `packages/web/src/router.test.tsx` (Task 8.7, 8.8 — fetch-mock branch idiom).
- `packages/web/src/routes/export.tsx` (Task 6.1 — the one-liner-route pattern).
- `packages/web/src/api/client.ts` (Task 4 — `apiGet` signature; `ApiOptions.signal`).
- `packages/web/src/api/index.ts` (Task 4.3 — barrel; add the search re-export).
- `packages/web/src/ui/EntityLink.tsx` (Task 5.5 — the prefix-to-route map; mirror inline in `SearchResultItem.routeForEntity`).
- `packages/web/src/ui/index.ts` (re-exports; `EntityLink` and `ProblemDetailsDisplay` are already public).
- `packages/web/src/features/export/ExportGedcom7View.tsx` (the precedent for a feature folder with hook + view + helper + tests).

### Open questions (for the dev agent to flag if they bite)

1. **`displayName` on the wire vs project-context snake_case rule.** This story documents the deviation rather than rename. If review prefers normalization, the right scope is a follow-up patch touching `core/index-db/search.ts:43`, the existing tests, and a one-line note in the MCP `search` tool description. Not in 8.1.
2. **Snippet HTML safety.** AC3 mandates `sanitizeSnippet`. Verify the FTS5 snippet output (the `'<mark>'` / `'</mark>'` literals in `core/index-db/search.ts:51`) never contains user-typed HTML — the body text that goes into FTS5 might (it's user markdown). The sanitizer prevents XSS regardless.
3. **`:memory:` SQLite for the bench.** Task 3.3 — check `database.ts` for whether `openIndexDatabase` accepts `:memory:` or requires a file path. If file-only, fall back to a tmpdir per Task 3.7.
4. **200ms debounce vs typical typing speed.** A user typing at 60wpm averages 200ms between keystrokes. The debounce will fire mid-word for some users. **Mitigation:** on `/search`, the debounce uses `{ replace: true }` so the URL bar history doesn't accumulate, and the existing FTS5 query is cheap. Acceptable.
5. **`cmd+k` collision with browser shortcuts.** Mac Safari's default `cmd+k` is "Clear console" (DevTools). Chrome/Firefox bind it to nothing (or to "Search omnibox" on some Linux distros). The `event.preventDefault()` overrides cleanly in all three. Document if any browser-specific quirk surfaces.
6. **Performance budget plausibility.** FTS5 at 5,000 entities is well-trodden territory — sub-100ms is typical. The 500ms p95 budget should not be in danger. If the bench fails, the diagnostic step is `EXPLAIN QUERY PLAN` on the FTS5 query — likely a missing index hint or `rank` ORDER BY pessimization. Do NOT pre-optimize.
7. **Stale results after writes (AC16).** A 30s `staleTime` is the v1.0 baseline. The Smart Group story (8.2) will face the same problem and likely produce a cleaner shared invalidation pattern; defer to that story rather than over-engineering here.
8. **Tokenizer language.** `porter unicode61` handles English stemming + diacritic stripping. German names (`Köln`, `Müller`) match `koln`, `muller` after FTS5's `remove_diacritics 1` default. Verify this in the bench fixture (include `Köln` in some bodies and search for `koln` to confirm). If the match fails, the fix is `tokenize = "porter unicode61 remove_diacritics 1"` explicitly — but check FTS5 docs first; the default may already be 1 on SQLite >= 3.27.
9. **Limit interaction with FTS5 ORDER BY rank.** The existing wrapper does `ORDER BY rank LIMIT ?`. FTS5's default rank is `bm25`. The `<=50` cap is plenty for the v1.0 UI (one screen of results). If 8.5 (embedded queries) needs >50, this is a parametric extension, not a redesign.
10. **What if the user types only whitespace or operators?** `   ` → 400 (validation). `AND` alone → FTS5 error "fts5: syntax error near \"AND\"" → 400 with the translated message. Both UX-acceptable.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md#Epic-8-Search`] — Epic 8 overview, Story 8.1 ACs.
- [Source: `_bmad-output/planning-artifacts/architecture.md#Derived-index-choice`] — SQLite + FTS5 decision rationale.
- [Source: `_bmad-output/planning-artifacts/architecture.md#Read-tools-v0.1`] — `search(text)` MCP tool definition (already implemented).
- [Source: `_bmad-output/planning-artifacts/architecture.md#Requirements-to-Structure-Mapping`] — `FR33–38 Search & Discovery → core/index-db/search.ts, web/features/search/`.
- [Source: `_bmad-output/planning-artifacts/ux-design-specification.md:1014-1020`] — `<CommandPalette>` + `<GlobalSearchBar>` component specs.
- [Source: `_bmad-output/planning-artifacts/ux-design-specification.md:463`] — Topbar layout with global search slot.
- [Source: `_bmad-output/planning-artifacts/ux-design-specification.md:92`] — "Search anything: cmd/ctrl-k from any surface → FTS5 full-text → results within 500ms (NFR3)".
- [Source: `_bmad-output/project-context.md#Critical-Implementation-Rules`] — Top-10 rules; snake_case at boundaries; no telemetry; no `console.log`; Pino fields.
- [Source: `packages/core/src/index-db/search.ts:32-69`] — the `search()` wrapper API surface.
- [Source: `packages/core/src/index-db/schema.sql:66-75`] — `entity_fts` virtual table.
- [Source: `packages/server/src/routes/search.ts:1-52`] — current route to refactor.
- [Source: `packages/server/src/mcp-tools/register.ts:81-91`] — existing `search` MCP tool (do not change).
- [Source: `packages/server/src/server.integration.test.ts:109-145`] — 21-tool list (stays at 21).
- [Source: `packages/web/src/AppShell.tsx:122-123`] — placeholder slot to replace.
- [Source: `packages/web/src/router.tsx:42-44`] — route insertion point.
- [Source: `packages/web/src/ui/EntityLink.tsx:14-21`] — prefix-to-route map (mirror inline in `SearchResultItem`).
- [Source: `packages/web/src/features/export/`] — feature-folder shape precedent.

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (via Claude Code CLI), 2026-05-15.

### Debug Log References

- One repro test was used during Task 2 to diagnose two index-population issues:
  1. Unquoted YAML ISO 8601 timestamps were parsed as `Date` instances, which
     `better-sqlite3` cannot bind. Fixed by quoting `created` / `updated` in
     the test fixture frontmatter.
  2. Request-id ULIDs in the test fixtures contained `O` / `I` / `U` (invalid
     Crockford-base32), causing the request-id plugin to mint a fresh ULID
     instead of echoing the test-provided one. Fixed by switching to valid
     26-char Crockford ULIDs.

### Completion Notes List

- **Wire shape deviation kept (camelCase `displayName`).** Story 8.1 mirrors
  the existing `core/index-db/search.ts:43` return shape (camelCase) on the
  HTTP wire and SPA. Normalizing to snake_case would ripple to Story 1.5
  tests, the MCP `search` tool contract, and any AI peer's understanding of
  the response shape — out of scope for 8.1. Future patch: a contained
  refactor in `core/index-db/search.ts` plus the tests that assert shape.
- **`executeSearch` logs via `ctx.logger` rather than `request.log`.** The
  story spec suggested `request.log.info` for AC19, but routing logs through
  `ctx.logger` makes them spyable with `vi.spyOn(ctx.logger, 'info' | 'warn')`,
  matching the pattern used in `export-gedcom-7.test.ts`. The structured-field
  shape is preserved (`request_id` is an explicit field on every log line, not
  a Pino child-binding).
- **Bench p95 measured at 1.68 ms** on a Mac (M-series) over 100 sequential
  prefix-search calls against a 5,000-entity in-memory FTS5 index. Comfortably
  under the 500 ms budget. The bench is gated by `SKIP_BENCH=0 pnpm --filter
  @ancestry-manager/core test search.bench` (skip by default — matches the
  emitter-7 bench pattern).
- **`SearchResultItem` does not embed `EntityLink`.** A `ListItemButton
  component={RouterLink}` already wraps the whole row in an `<a>`; nesting
  EntityLink (which also renders an `<a>`) inside it produced invalid HTML
  (multiple links per row) and broke `getByRole('link')`. The display name
  is now plain `Typography` text inside the row anchor.
- **AC16 deferred as documented.** `staleTime: 30_000` is the v1.0 cache TTL;
  no per-write `invalidateQueries({ queryKey: ['search'] })` was added. Open
  /search tabs see stale results for up to 30 seconds after a write, or until
  a manual refresh.
- **AC20 manual smoke deferred to human reviewer.** Dev agent cannot drive a
  browser; behaviour is covered by the route test + the router-integration
  tests (rendering on `/`, navigation to `/search?q=john`, hit row rendering).

### File List

NEW:

- `packages/server/src/routes/search.test.ts`
- `packages/core/src/index-db/search.bench.test.ts`
- `packages/web/src/api/search.ts`
- `packages/web/src/routes/search.tsx`
- `packages/web/src/features/search/index.ts`
- `packages/web/src/features/search/GlobalSearchBar.tsx`
- `packages/web/src/features/search/GlobalSearchBar.test.tsx`
- `packages/web/src/features/search/SearchResultsView.tsx`
- `packages/web/src/features/search/SearchResultsView.test.tsx`
- `packages/web/src/features/search/SearchResultItem.tsx`
- `packages/web/src/features/search/SearchResultItem.test.tsx`
- `packages/web/src/features/search/use-search-query.ts`
- `packages/web/src/features/search/use-search-query.test.tsx`
- `packages/web/src/features/search/use-search-keyboard.ts`
- `packages/web/src/features/search/use-search-keyboard.test.tsx`
- `packages/web/src/features/search/sanitize-snippet.ts`
- `packages/web/src/features/search/sanitize-snippet.test.ts`

MODIFIED:

- `packages/server/src/routes/search.ts`
- `packages/web/src/api/index.ts`
- `packages/web/src/router.tsx`
- `packages/web/src/router.test.tsx`
- `packages/web/src/AppShell.tsx`

### Change Log

- 2026-05-15 — Story 8.1 implementation complete. Server route refactored to
  parse FTS5 syntax with safety floors; SPA search bar + results page + route
  shipped; 5k-entity bench added (skipped by default); 25 new web tests + 14
  new server tests. All gates green (`pnpm -r typecheck`, `pnpm -r build`,
  `pnpm test`).

### Review Findings

_Adversarial code review 2026-05-15 (Blind Hunter + Edge Case Hunter + Acceptance Auditor)._

- [x] [Review][Decision→Patch] **Open question 8 — German diacritic verification.** Resolved as: add bench assertion. New `describe('search FTS5 tokenizer — diacritic handling')` block in `search.bench.test.ts` (NOT gated by `SKIP_BENCH`; runs in every `pnpm test`) seeds `Otto Müller` / `Köln` body and asserts `search(idx, 'koln')` and `search(idx, 'muller')` both return hits — confirming FTS5's `unicode61` default strips diacritics. Source: Acceptance Auditor.

- [x] [Review][Patch] **`GlobalSearchBar` `value` not synced from `?q=` URL param** [`packages/web/src/features/search/GlobalSearchBar.tsx`] — fixed. Initial state seeds from `useSearchParams().get('q')` when on `/search`; a sync effect updates the value on external URL changes (back/forward) while skipping if the input is focused. Debounce effect now also skips when `value === urlQuery` to avoid a self-navigate on mount. Two new tests assert the seed + no-self-navigate behaviour. Source: Blind Hunter + Edge Case Hunter.

- [x] [Review][Patch] **Missing `packages/web/src/api/search.test.ts`** — added. Five-test file asserts: URL-encoded text, limit append, limit omission, `signal` plumb-through to fetch, and hits-shape pass-through. Source: Acceptance Auditor.

- [x] [Review][Patch] **`useSearchKeyboard` hijacks during IME composition** [`packages/web/src/features/search/use-search-keyboard.ts`] — fixed. Early-return when `event.isComposing || event.keyCode === 229`. New test asserts cmd+k during composition does NOT focus. Source: Blind Hunter + Edge Case Hunter.

- [x] [Review][Patch] **`useSearchKeyboard` fires on `cmd+shift+k` / `cmd+alt+k`** [`packages/web/src/features/search/use-search-keyboard.ts`] — fixed. Now gated on `!event.shiftKey && !event.altKey`. Two new tests assert cmd+shift+k and cmd+alt+k do NOT focus. Source: Edge Case Hunter.

- [x] [Review][Patch] **Bench `p99` index off-by-one** [`packages/core/src/index-db/search.bench.test.ts`] — fixed. Percentile index now uses `Math.floor((times.length - 1) * p)` via a `pct(p)` helper. Source: Acceptance Auditor.

- [x] [Review][Defer] **`limit` parameter silently coerces malformed values** [`packages/server/src/routes/search.ts:89-92`] — `Number(input.limit) || 50` maps `"abc"`, `0`, `null`, `false`, `""` all to 50; `-1` becomes 1; `500.5` survives as a float. Pre-existing behaviour; AC1 says "limit cap unchanged". Deferred. Source: Blind Hunter + Edge Case Hunter.

- [x] [Review][Defer] **FTS5 syntax-error detection by `message.startsWith('fts5: ')`** [`packages/server/src/routes/search.ts:58-62`] — brittle if better-sqlite3's wrapping format changes across versions. Spec line 333 explicitly chose this approach over `.code`-based matching. Add a defensive `instanceof SqliteError` check when this surfaces. Deferred. Source: Blind Hunter + Edge Case Hunter.

- [x] [Review][Defer] **Sanitizer case-sensitive `<mark>` whitelist** [`packages/web/src/features/search/sanitize-snippet.ts:21`] — depends on FTS5 always emitting lowercase, no-attribute `<mark>` tags. Safe today (per current `core/index-db/search.ts` `snippet()` invocation); would silently de-mark nothing if `snippet()` args ever change. Deferred. Source: Blind Hunter + Edge Case Hunter.

- [x] [Review][Defer] **`SearchResultsView` heading renders raw `{q}` without length cap or escape** [`packages/web/src/features/search/SearchResultsView.tsx:42,57`] — React escapes so no XSS, but a 1024-char `q` wraps the heading unreadably and operator-heavy queries render literally. Deferred. Source: Edge Case Hunter.

- [x] [Review][Defer] **`useSearchQuery` has no `staleTime` floor on errors** [`packages/web/src/features/search/use-search-query.ts:30`] — `staleTime: 30_000` applies to success only; a 400 re-fires immediately on next keystroke for the same malformed input. Deferred. Source: Edge Case Hunter.

- [x] [Review][Defer] **Server body shape validation guards only `undefined`/`null`** [`packages/server/src/routes/search.ts:134`] — array, primitive, or wrong-typed body produces "text is required" rather than precise type error. Pre-existing pattern; Fastify schema validation could be added project-wide. Deferred. Source: Edge Case Hunter.

- [x] [Review][Defer] **`useSearchKeyboard` unmount-cleanup test is weak** [`packages/web/src/features/search/use-search-keyboard.test.tsx:55-62`] — asserts focus didn't move on a re-rendered element rather than verifying the listener was actually removed. Deferred. Source: Blind Hunter.

- [x] [Review][Defer] **AC19 emits an extra `error_class: 'validation'` warn log not in spec** [`packages/server/src/routes/search.ts:78-86`] — additive (helps with validation diagnostics) but unannounced in Completion Notes. Either remove or document. Deferred. Source: Acceptance Auditor.

- [x] [Review][Defer] **Zero-width-space evades empty/whitespace checks** [`packages/web/src/features/search/use-search-query.ts:22`, `packages/server/src/routes/search.ts:40-43`] — `"​"` doesn't trim away, hits the server, parses as a non-empty token, FTS5 likely returns zero hits. Misleading UX, low frequency. Deferred. Source: Edge Case Hunter.

- [x] [Review][Defer] **`routeForEntity` returns null for unknown future entity types** [`packages/web/src/features/search/SearchResultItem.tsx:25-31`] — and `TYPE_CHIP[hit.type]` crashes on unknown type with no fallback. Add a fallback `default` chip + non-clickable row when a new entity type ships before the web is updated. Deferred. Source: Blind Hunter + Edge Case Hunter.

- [x] [Review][Defer] **`key={hit.id}` assumes ids unique** [`packages/web/src/features/search/SearchResultsView.tsx:68`] — if the core FTS5 wrapper ever returns multi-column-match duplicates, React key collision. Pre-existing in the unchanged core wrapper. Deferred. Source: Edge Case Hunter.

_Dismissed as noise:_ camelCase `displayName` wire shape (declared deviation), `ctx.logger` vs `request.log` (declared deviation), `SearchResultItem` swap of `EntityLink` for plain `Typography` (declared deviation), AC2 boolean-test wording (declared deviation), `SKIP_BENCH=0` opt-in flag (matches emitter-7 pattern), `useSearchKeyboard` `select()`-after-focus (additive, expected cmd+k UX), pre/post-trim length-cap interpretation (defensible), `window.setTimeout` SSR risk (SPA-only), `navigator.platform` test-env (cosmetic), Crockford ULID literals (test cosmetic), test log substring scan (test cosmetic), cache-key trim sensitivity (test cosmetic), p99 cache-key fragility (cosmetic), nested-mark UX from corpus text (theoretical, low impact), boolean-AND seed wording (declared deviation), sanitizer "GitHub idiom" comment (cosmetic).
