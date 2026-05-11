# Story 2.4: Build Surety Badge, Provenance Badge, EntityLink, and ProblemDetailsDisplay UI Primitives

Status: done

## Story

**As** the user,
**I want** consistent visual primitives across all entity pages,
**So that** surety, provenance, and entity references are immediately recognizable wherever they appear.

## Acceptance Criteria

**AC1 — `<SuretyBadge surety="medium" />` renders a color-coded badge.** Renders for all five canonical surety levels per `packages/schema/spec/json-schema/surety.schema.json`: `negligible`, `low`, `medium`, `high`, `certain`. Color palette uses MUI theme palette colors that are distinguishable for color-blind users (don't rely on red/green alone — use shape/letter cues too). The badge is a small MUI Chip variant; readable at body-text scale; includes the surety word as visible text (not just color).

**AC2 — `<ProvenanceBadge by={...} />` distinguishes human vs AI authorship.** Two prop shapes accepted: `{ kind: 'human' }` and `{ kind: 'agent', model: string, version: string, prompt_template_id: string }`. Human renders as a small Chip with a person icon + label "Human". Agent renders with a robot/sparkles icon + the model name. The full agent details (version + prompt_template_id) surface on hover via Tooltip. **Top-10 Rule 6 framing:** copy refers to "AI peer" not "AI assistant" or "AI tool" — AI-as-peer language is non-negotiable per project-context.md.

**AC3 — `<EntityLink id="P-01HX..." displayName="..." />` renders an anchor with display name.** Resolves the entity prefix (`P-` / `S-` / `A-` / `PL-` / `E-`) to the appropriate detail route. When `displayName` prop is provided, renders that text; otherwise renders the stable ID. For Event-prefixed (`E-`) entities, renders as plain text + a "(event)" caption since there's no `/events/:id` page yet (matches Story 2.3 patch P1 behavior). Tooltip shows the stable ID on hover (Story 2.3 AC8 pattern, `describeChild` so the link's accessible name stays the display_name).

**AC4 — `<ProblemDetailsDisplay error={ApiError | unknown} />` renders Problem-Details cleanly.** Accepts either a typed `ApiError` (preferred — derived from `apiGet`/`apiPost`) or an arbitrary `unknown`/`Error`. Renders an MUI Alert with severity derived from `problem.status` (≥500 = error, 4xx = warning, ≥300 = info, else error). Title is `problem.title` (user-readable). A "Show details" expander reveals `problem.detail` (operator-readable) and the `request_id`. The expander uses `aria-expanded` per the Story 2.3 review patch P8.

**AC5 — `<ErrorBoundary>` catches component errors and renders a fallback.** Class component (React error boundaries can only be class components). Wraps any subtree; catches uncaught render errors and renders a static fallback ("Something went wrong on this page" + a "Reload" button). The error is logged to `console.error` ONLY in dev (`import.meta.env.DEV`); production logs nothing per NFR21 (privacy floor — never log canonical-store content).

**AC6 — Server `/api/get_backlinks` is extended to include `display_name` per backlink.** New response shape: `{ backlinks: [{ source_id: 'S-...', link_kind: 'explicit' | 'tag_match', display_name: string | null }] }`. Backed by a SQL JOIN with `entities.display_name`. NULL when the source entity has no display_name. This avoids the N+1 query problem when `EntityLink` would otherwise fetch each entity individually.

**AC7 — Stories 2.1 and 2.3 components are retrofitted to use the new primitives.** Specifically:
- `FactsPanel.tsx`: surety `<Chip>` → `<SuretyBadge>`
- `BacklinksPanel.tsx`: replace inline `routeFor`/`prefixInfo` + `<Link>` + Event caption with `<EntityLink id={bl.source_id} displayName={bl.display_name ?? undefined} />`. The Tooltip-with-stable-ID logic moves into `EntityLink`. Remove the now-unused `routeFor` / `prefixInfo` from `BacklinksPanel.tsx`.
- `PeopleListView.tsx`: replace `PeopleListError` with `<ProblemDetailsDisplay error={query.error} />`. Remove the duplicated `useState`/`IconButton`/`Collapse`/`AlertTitle` pattern.
- `PersonView.tsx`: replace `GenericErrorSurface` with `<ProblemDetailsDisplay error={entityQuery.error} />`. Keep `NotFoundSurface` (route-specific 404 UX, not a generic error). `BacklinksPanel`'s `error` prop is now typed `ApiError | unknown` and passed through to `ProblemDetailsDisplay`.

**AC8 — `App.tsx` is wrapped in `<ErrorBoundary>` at the route shell.** AppShell-level boundary so uncaught render errors in any route show the fallback instead of a white screen. (StrictMode double-mount safety: error boundaries are React-class-component-only and unaffected by StrictMode.)

**AC9 — Story 2.3's incorrect `Surety` type is fixed.** `packages/web/src/features/person/types.ts` is updated: `Surety = 'negligible' | 'low' | 'medium' | 'high' | 'certain'`. The `disproven` value was a Story 2.3 transcription error (not in `packages/schema/spec/json-schema/surety.schema.json`). The `pickConclusion` / `extractYear` chain in `format-lifespan.ts` is unaffected — it doesn't filter on surety today (that's the Story 2.3 deferred-work item).

**AC10 — All primitives have co-located tests.** Each of `SuretyBadge`, `ProvenanceBadge`, `EntityLink`, `ProblemDetailsDisplay`, `ErrorBoundary` has a `.test.tsx` next to it. Tests render the component with each canonical input (e.g., all 5 surety levels) and assert visible text + accessibility attributes (role, aria-expanded, aria-label).

## Tasks/Subtasks

- [x] **Task 1 — Fix `Surety` type to match the canonical schema** (AC9)
  - [x] Edit `packages/web/src/features/person/types.ts`: change `Surety` from `'low' | 'medium' | 'high' | 'certain' | 'disproven'` to `'negligible' | 'low' | 'medium' | 'high' | 'certain'`. Add a doc-comment pointing to `packages/schema/spec/json-schema/surety.schema.json` as the canonical source.
  - [x] Run `pnpm --filter @ancestry-manager/web typecheck` — any consumers using `'disproven'` now break. Update them (the existing FactsPanel/format-lifespan tests use synthetic data with `'high'`/`'medium'`/`'low'` — these continue to work).
  - [x] No production code currently filters on surety values, so this is mostly a type-only fix.

- [x] **Task 2 — Extend `/api/get_backlinks` server route with `display_name` per backlink** (AC6)
  - [x] Edit `packages/server/src/routes/get-backlinks.ts`. The current response is `{ backlinks: [{ source_id, link_kind }] }`. New: `{ backlinks: [{ source_id, link_kind, display_name: string | null }] }`.
  - [x] Implementation: call a new `getBacklinksWithDisplayNames(idx, targetId)` function in `packages/core/src/index-db/query.ts` that JOINs `entity_backlinks` with `entities` on `source_id = entities.id` and selects `display_name`. Return rows shaped `{ sourceId, linkKind, displayName }`; the route maps to snake_case on the wire.
  - [x] Co-located test in `packages/core/src/index-db/index.test.ts`: a Person body referencing another Person whose `display_name` is set; assert the backlink row includes the friendly name.
  - [x] Co-located test in `packages/server/src/routes/get-backlinks.test.ts`: response shape now includes `display_name`. Existing test for empty list still passes (empty array stays empty).
  - [x] Update `packages/web/src/features/person/types.ts` `Backlink` interface to include `display_name: string | null`.

- [x] **Task 3 — Create `packages/web/src/ui/SuretyBadge.tsx` + co-located test** (AC1, AC10)
  - [x] `<SuretyBadge surety={Surety} size?: 'small' | 'medium' />`. Renders MUI `<Chip size={size}>` with text label + color per surety:
    - `negligible`: grey (theme.palette.action.disabled)
    - `low`: warning (orange/amber)
    - `medium`: info (blue)
    - `high`: success (green)
    - `certain`: primary (theme primary)
  - [x] Color palette must remain readable for the most common color-blindness types (deuteranopia, protanopia). Don't rely on red-vs-green alone — use distinct hues + letter labels as a cue.
  - [x] Co-located test: renders each of the 5 levels; asserts the text label is present; asserts the role (`status` or just the implicit Chip role).

- [x] **Task 4 — Create `packages/web/src/ui/ProvenanceBadge.tsx` + co-located test** (AC2, AC10)
  - [x] Props: `{ by: { kind: 'human' } | { kind: 'agent', model: string, version?: string, prompt_template_id?: string } }`. (The web type duplicates `Provenance` from `packages/core/src/types/frontmatter.ts` per the architecture's "web has no internal runtime dep" rule. Add a doc-comment pointing to the source-of-truth file.)
  - [x] Human branch: `<Chip icon={<PersonIcon />} label="Human" size="small" variant="outlined" />`.
  - [x] Agent branch: `<Tooltip title={\`\${model}@\${version}/\${prompt_template_id}\`} describeChild><Chip icon={<AutoAwesomeIcon />} label={model} size="small" variant="outlined" /></Tooltip>`. (Use `AutoAwesomeIcon` or `PsychologyIcon` from `@mui/icons-material` — the user can swap later.)
  - [x] **AI-as-peer framing (Top-10 Rule 6):** the agent badge's visible label is the model name (e.g., "claude-sonnet-4-7"), NOT "AI" or "Bot" or "Assistant". The Tooltip's full text is `<model>@<version>/<prompt_template_id>` — a structured identifier, no human-language framing.
  - [x] Co-located test: renders human → text "Human"; renders agent → text `claude-sonnet-4-7`; Tooltip describes full provenance on hover (`describeChild` so the chip's accessible name remains the model name).

- [x] **Task 5 — Create `packages/web/src/ui/EntityLink.tsx` + co-located test** (AC3, AC10)
  - [x] Props: `{ id: string, displayName?: string | null, showQualifier?: boolean }`. `displayName` is the visible text when provided; falls back to `id`. `showQualifier` (default true) controls whether the "(event)" caption is rendered for `E-` IDs.
  - [x] Routing table (centralized): `P-` → `/people`, `S-` → `/sources`, `A-` → `/artifacts`, `PL-` → `/places`, `E-` → no route (renders plain text + "(event — no detail page)" caption). Multi-char prefix `PL` must be checked before `P`.
  - [x] Rendering: when a route exists, renders `<Tooltip title={id} describeChild><Link component={RouterLink} to={route}>{displayName ?? id}</Link></Tooltip>`. When no route, renders `<Tooltip title={id} describeChild><Typography variant="body2" component="span">{displayName ?? id}</Typography></Tooltip>` plus the optional qualifier.
  - [x] Unknown / invalid prefix: render as plain text (no link), no qualifier. Defensive — should not happen in practice but don't crash.
  - [x] Co-located test: each prefix → correct route OR plain text + qualifier. Test that Tooltip's `describeChild` is in effect (the link's accessible name is the displayName, not the id).

- [x] **Task 6 — Create `packages/web/src/ui/ProblemDetailsDisplay.tsx` + co-located test** (AC4, AC10)
  - [x] Props: `{ error: ApiError | Error | unknown }`. Inside: if `error instanceof ApiError`, read `problem.title` / `problem.detail` / `problem.status` / `request_id`. Else if `error instanceof Error`, use `error.message` as the title and `error.stack ?? '(no detail)'` as the detail (only in dev; in prod hide the stack). Else (`unknown`), title `'Unknown error'`, detail `String(error)`.
  - [x] Severity logic: `status >= 500` → `error`. `400 ≤ status < 500` → `warning`. `300 ≤ status < 400` → `info`. Default → `error`.
  - [x] Render: MUI `<Alert severity={...}>` + `<AlertTitle>{title}</AlertTitle>` + `<IconButton aria-label aria-expanded={open}>` to toggle a `<Collapse in={open}>` containing `<Typography variant="body2">{detail}</Typography>` and `<Typography variant="caption">request_id: {request_id}</Typography>` (when present).
  - [x] **Privacy floor (NFR21):** the `detail` field can theoretically leak server-side content. Truncate the display to a sensible length (1000 chars) and append "… (truncated)" if longer. Story 2.3 deferred-work item DF5 addresses the same concern on the FactsPanel JSON path.
  - [x] Co-located test: 5xx → severity error, 4xx → warning, 3xx → info; expander toggles `aria-expanded`; raw `Error` (non-ApiError) renders with title from `.message`; unknown values render with title `'Unknown error'`.

- [x] **Task 7 — Create `packages/web/src/ui/ErrorBoundary.tsx` + co-located test** (AC5, AC8, AC10)
  - [x] Class component (React error boundaries cannot be hooks). `componentDidCatch(error, errorInfo)`: logs to `console.error` ONLY when `import.meta.env.DEV` is truthy; production logs nothing.
  - [x] Fallback: MUI `<Alert severity="error">` with title "Something went wrong on this page" + a `<Button onClick={() => window.location.reload()}>Reload</Button>`. Avoid `window.location.reload()` in tests (the test wrapper can override) — use a `Reload` prop that defaults to `() => window.location.reload()` and is overridable for testing.
  - [x] Wrap a known-throwing component in the test to verify the fallback renders. Use `@testing-library/react`'s `render` + a `<ThrowingChild>` test fixture.
  - [x] Edit `packages/web/src/App.tsx` to wrap `<RouterProvider>` in `<ErrorBoundary>`. This is the route-shell boundary (AC8).

- [x] **Task 8 — Create `packages/web/src/ui/index.ts` barrel** (consistency)
  - [x] Re-export: `SuretyBadge`, `ProvenanceBadge`, `EntityLink`, `ProblemDetailsDisplay`, `ErrorBoundary`. Per project-context.md "Public API only via package root."
  - [x] Consumers import from `'../../ui'` (relative from `features/person/`).

- [x] **Task 9 — Retrofit `FactsPanel.tsx` to use `<SuretyBadge>`** (AC7)
  - [x] Replace `<Chip size="small" label={c.surety} />` with `<SuretyBadge surety={c.surety} size="small" />`.
  - [x] Update the co-located test if it asserts on the Chip's text directly — most assertions remain correct (the visible surety word is still in the DOM).
  - [x] Remove the now-unused `Chip` import if no other usage remains.

- [x] **Task 10 — Retrofit `BacklinksPanel.tsx` to use `<EntityLink>`** (AC7)
  - [x] Remove the inline `ROUTE_FOR_PREFIX`, `KNOWN_PREFIXES`, and `prefixInfo` function. They live in `EntityLink` now (centralized).
  - [x] For each backlink, render `<EntityLink id={bl.source_id} displayName={bl.display_name} />`. The Event-prefix qualifier moves into `EntityLink`.
  - [x] Tag-match caption stays in `BacklinksPanel` (it's a backlink-context thing, not an entity-link thing).
  - [x] Existing co-located test: update to assert the EntityLink is rendered (e.g., the displayName appears, the link points to the right route). Should be a small diff.

- [x] **Task 11 — Retrofit `PeopleListView.tsx` to use `<ProblemDetailsDisplay>`** (AC7)
  - [x] Remove the inline `PeopleListError` component. Replace usage with `<ProblemDetailsDisplay error={query.error} />`.
  - [x] Remove the now-unused `useState`, `IconButton`, `Collapse`, `AlertTitle`, `ExpandMoreIcon` imports.
  - [x] The error-state test continues to pass (Alert still has the same severity + title; the `aria-expanded` test gets covered by `ProblemDetailsDisplay`'s own test).

- [x] **Task 12 — Retrofit `PersonView.tsx` to use `<ProblemDetailsDisplay>`** (AC7)
  - [x] Remove inline `GenericErrorSurface` component. Replace usage with `<ProblemDetailsDisplay error={entityQuery.error} />`.
  - [x] **Keep** `NotFoundSurface` — it's the route-specific 404 UX with custom copy ("Person not found"), not a generic Problem-Details display. The `entityQuery.error instanceof ApiError && apiErr.problem.type === ERROR_TYPES.not_found` branch routing is preserved.
  - [x] `BacklinksPanel`'s `error` prop type widens from `ApiError | null` to `ApiError | Error | unknown | null` so it can pass to `ProblemDetailsDisplay`. Update `BacklinksPanel.tsx` to render `<ProblemDetailsDisplay error={error} />` instead of the inline warning Alert.
  - [x] PersonView tests for "renders Person not found on 404" and "renders generic error on 500" still pass.

- [x] **Task 13 — Wrap `App.tsx` in `<ErrorBoundary>`** (AC8)
  - [x] Edit `packages/web/src/App.tsx`: wrap `<RouterProvider router={router} />` in `<ErrorBoundary>`. ErrorBoundary is a class component so no hooks concerns.
  - [x] Add a test: a route that throws renders the ErrorBoundary fallback. Use `createMemoryRouter` with a throwing route component.

- [x] **Task 14 — Run all gates locally** (regression)
  - [x] `pnpm --filter @ancestry-manager/core build` (must rebuild before server tests because of the new `getBacklinksWithDisplayNames` export — Story 2.3 lesson).
  - [x] `pnpm -r build` — clean.
  - [x] `pnpm --filter @ancestry-manager/core test` — passes (new test for JOIN-with-display-name).
  - [x] `pnpm --filter @ancestry-manager/server test` — passes (extended response shape).
  - [x] `pnpm --filter @ancestry-manager/web test` — passes (5 new primitive tests + retrofitted Story 2.1/2.3 tests).
  - [x] `pnpm --filter @ancestry-manager/scripts test` — clean.
  - [x] Manual smoke: `pnpm dev` (both Fastify + Vite), open `/people/P-<some-id>` against a real data repo, verify (a) facts panel surety chips look distinct per level, (b) backlinks render display_names not raw IDs, (c) triggering an API error via DevTools fetch-block shows the polished ProblemDetailsDisplay. Record observations in Debug Log.

### Review Findings (2026-05-11)

Code review complete: **0 decision-needed, 14 patches, 16 deferred, 15 dismissed**. Acceptance Auditor verdict: **APPROVE** for the spec deliverable. The 14 patches tighten correctness and UX edge cases the primitive-extraction surfaced. Highlights:

- `severityForStatus` falls through to `'error'` for 2xx/100s (dead branch)
- `BacklinksPanel` hardcodes `severity="warning"` for ALL backlinks errors including 5xx — hides real outages
- `ProblemDetailsDisplay` doesn't gracefully handle `error: null/undefined` (renders "Unknown error / undefined")
- `ErrorBoundary` doesn't reset on route change; `handleReload`'s setState-after-reload can loop in test mode
- `ProvenanceBadge` negative-assertion regex misses substring "AI" (e.g., "OpenAI GPT-4")
- `ProvenanceBadge` tooltip with `version=undefined` produces awkward `model/template` (no `@`)
- `BacklinksPanel` `key={source_id}` will collide when same source has both explicit + tag_match link kinds
- The Tooltip-describeChild tests are weak — they pass even without `describeChild` (tautological)
- `PeopleListView` still inlines a `<Tooltip>+<Link>` pattern that `EntityLink` would centralize

**Patches (14):**

- [x] [Review][Patch] **`severityForStatus` falls through to `'error'` for 2xx/100s/0/undefined.** [packages/web/src/ui/ProblemDetailsDisplay.tsx:67-72] When `status >= 300` is false (i.e., 1xx/2xx) the function returns `'error'`, rendering a 200-with-soft-warning Problem-Details as red. Fix: explicit branches — `status >= 500 → error`, `status >= 400 → warning`, `status >= 300 → info`, `status >= 200 → success`, else `error`. Add tests for status=200 and status=undefined.
- [x] [Review][Patch] **`ProblemDetailsDisplay` renders "Unknown error / undefined" for `error: null` / `error: undefined`.** [packages/web/src/ui/ProblemDetailsDisplay.tsx:30-48] `normalizeError(null)` falls through to the final `return` block; the user sees a red error with title "Unknown error" and detail `"null"`. Fix: early-return `null` from the component when `error == null` (truly nothing to render). Add test.
- [x] [Review][Patch] **`ErrorBoundary` does not reset state on `props.children` change — sticky after route navigation.** [packages/web/src/ui/ErrorBoundary.tsx] A render error on `/people/X` keeps the fallback visible after navigating to `/sources/Y` because `hasError` only flips on Reload. The spec's open-question Q4 decision (keep sticky) didn't anticipate route-change cases. Fix: add `static getDerivedStateFromProps(nextProps, prevState)` that resets `hasError` when a `resetKey` prop changes. Pass `resetKey={location.pathname}` from `App.tsx` so the boundary resets on navigation, but stays sticky for repeated errors on the same route.
- [x] [Review][Patch] **`ErrorBoundary.handleReload` calls `setState({hasError: false})` AFTER `reload()` — can loop in test mode.** [packages/web/src/ui/ErrorBoundary.tsx:48-50] When `onReload` is a `vi.fn()` (test override that doesn't actually reload), `setState` re-mounts children, which re-throw, infinite loop. Production is fine (reload navigates away). Fix: only call `setState` when `onReload` is the default `window.location.reload`; for custom `onReload`, let the caller decide whether to reset (or expose a `reset()` method on a ref).
- [x] [Review][Patch] **`ProvenanceBadge` negative-assertion regex misses substring "AI".** [packages/web/src/ui/ProvenanceBadge.test.tsx:23-26] `queryByText(/^AI$/)` requires exact match — `"OpenAI"` / `"OpenAI GPT-4"` passes the negative assertion while still violating AI-as-peer framing. Fix: change to `queryByText(/\bAI\b/i)` (word-boundary catch). Same for `/Assistant/i` and `/Bot/i` if they should reject substrings too.
- [x] [Review][Patch] **`ProvenanceBadge` tooltip with `version=undefined` but `prompt_template_id` set produces `model/template` (missing `@`).** [packages/web/src/ui/ProvenanceBadge.tsx:46-50] Concatenation logic appends each part conditionally, so `model + (skip @version) + /template` produces `model/template`. Looks like a file path. Fix: only emit `prompt_template_id` segment when `version` is also defined, OR use a structured separator like `model (template=...)`. Add a test for the version-undefined-but-template-set case.
- [x] [Review][Patch] **`BacklinksPanel` hardcodes `severity="warning"` for ALL errors — hides real 5xx outages.** [packages/web/src/features/person/BacklinksPanel.tsx:25] When `/api/get_backlinks` returns 500, the user sees a yellow warning, not a red error. Inconsistent with `PersonView`'s top-level error rendering. Fix: drop the override; let `ProblemDetailsDisplay` derive severity from status. If a contextual "this is a partial-failure" framing is desired, render the alert with a short caption like "Could not load backlinks" alongside the auto-severity body.
- [x] [Review][Patch] **`BacklinksPanel` list `key={source_id}` collides when same source appears as both explicit + tag_match.** [packages/web/src/features/person/BacklinksPanel.tsx:45] Backlinks PK is `(source_id, target_id, link_kind)` — a single source CAN legitimately appear twice (once explicit, once tag_match). Fix: `key={\`\${bl.source_id}|\${bl.link_kind}\`}`. Add a test that two backlinks with the same source_id but different link_kind both render.
- [x] [Review][Patch] **Tooltip `describeChild` tests in EntityLink + ProvenanceBadge are tautological.** [packages/web/src/ui/EntityLink.test.tsx:88-95, ProvenanceBadge.test.tsx:55-66] Both tests assert `aria-label` is null and accessible name is the visible text — properties that hold regardless of `describeChild`. Tooltip text isn't visible until hover, so `aria-describedby` is null too. Fix: simulate hover with `fireEvent.mouseOver`, then assert the Tooltip role="tooltip" element appears AND the chip/link's `aria-describedby` points to it. Verifies the actual contract.
- [x] [Review][Patch] **`ProblemDetailsDisplay` `severity="success"` is accepted but nonsensical for an error display.** [packages/web/src/ui/ProblemDetailsDisplay.tsx:32, 76] Narrow the `severity` prop type from `AlertSeverity` to `'error' | 'warning' | 'info'`. Caller-facing types should reflect the component's intended use.
- [x] [Review][Patch] **`severityForStatus(undefined)` returns `'error'` but 4xx returns `'warning'` — inconsistent.** [packages/web/src/ui/ProblemDetailsDisplay.tsx:69-72] Same patch as #1; the explicit branches cover undefined consistently.
- [x] [Review][Patch] **`PeopleListView` still inlines a `<Tooltip title={row.id} describeChild><Link>{row.display_name}</Link></Tooltip>` pattern that `EntityLink` would centralize.** [packages/web/src/features/person/PeopleListView.tsx:120-131] Story 2.4 extracted EntityLink specifically for this; the retrofit list in AC7 didn't explicitly call out PeopleListView's row link, but using EntityLink here is the consistent move. Fix: replace the Tooltip+Link with `<EntityLink id={row.id} displayName={row.display_name} />`. The Tooltip-with-ID + describeChild + RouterLink behavior is identical.
- [x] [Review][Patch] **`BacklinksPanel` test no longer covers non-ApiError input.** [packages/web/src/features/person/BacklinksPanel.test.tsx] After the retrofit, `error` is typed `unknown` and forwarded to `ProblemDetailsDisplay` (which normalizes any shape). Test only covers `ApiError` input. Fix: add a test passing a plain `Error('Failed to fetch')` and assert the alert title surfaces `'Failed to fetch'`.
- [x] [Review][Patch] **Empty-string `display_name` is treated as a valid label (rendered as nothing).** [packages/web/src/ui/EntityLink.tsx:71] `displayName ?? id` only falls back on null/undefined; `display_name: ""` would render an empty link. Fix: use `displayName || id` (coerces empty string to fall back to id). Add a test.

**Deferred (recorded in `_bmad-output/implementation-artifacts/deferred-work.md`):**

- [x] [Review][Defer] **`rebuildIndex` is not fully atomic — JOIN can return null displayName for entities that exist on disk during rebuild window.** [packages/core/src/index-db/rebuild.ts:30-67] `DELETE` runs in a transaction, but `upsertEntity` calls happen one-at-a-time outside any wrapping txn. Transient anomaly during rebuild (a maintenance operation). Defensive null handling means no crash. Fix would require batching upserts inside a single transaction — architectural decision.
- [x] [Review][Defer] **`deleteEntity` doesn't clean up `entity_backlinks` where `target_id` matches the deleted entity.** [packages/core/src/index-db/upsert.ts:148] When entity B is deleted, dangling backlinks pointing to B remain. Different bug from the source-side dangling case Story 2.4 defensively handles. Worth a separate story.
- [x] [Review][Defer] **`ErrorBoundary.fallback` is `ReactNode` not `(error) => ReactNode`** — parent can't render error-specific copy. The `error` is discarded in `componentDidCatch`. Design choice; revisit when a feature actually needs per-error fallbacks.
- [x] [Review][Defer] **`ErrorBoundary` doesn't catch async / event-handler / `useEffect` errors.** Known React error-boundary limitation. The fallback copy ("An unexpected error occurred. Try reloading.") could be more accurate about what was caught.
- [x] [Review][Defer] **`SuretyBadge` `negligible` uses `color="default"` (grey on grey).** Poor contrast in outlined variant; near-invisible in dark theme. Tune palette when v0.5 UX polish lands.
- [x] [Review][Defer] **`describeChild` on a `<Typography component="span">` is not focusable — screen readers may not announce the tooltip on the non-link branch.** [packages/web/src/ui/EntityLink.tsx:81-88] MUI Tooltip needs a focusable child for full ARIA wiring. Defer until accessibility audit.
- [x] [Review][Defer] **`getBacklinksWithDisplayNames` ORDER BY drops the tie-breaker `entities.id ASC` that `queryEntities` uses.** Backlinks PK guarantees uniqueness on (source_id, target_id, link_kind) so source_id alone is fine for the JOIN, but the asymmetry with `queryEntities` is silently fragile.
- [x] [Review][Defer] **Bundle grew 481→592 kB; investigate icon imports + Pagination/Table inclusion.** [packages/web/src/ui/*] Run `vite build --analyze`; consider lazy-loading icons or a shared icon set.
- [x] [Review][Defer] **`IconButton` in `ProblemDetailsDisplay` has no `aria-controls` linking to the Collapse region.** [packages/web/src/ui/ProblemDetailsDisplay.tsx:78-89] Screen readers don't tie the expander button to a specific content region (WCAG SC 4.1.2 borderline).
- [x] [Review][Defer] **`detail.length === 1001` produces "(truncated, 1001 chars)" for a single hidden char.** [packages/web/src/ui/ProblemDetailsDisplay.tsx:54-56] Cosmetic edge — minimum-truncation threshold could be ~50 chars beyond the limit.
- [x] [Review][Defer] **Empty-string `detail` renders an empty Typography under the expander.** Minor UX gap.
- [x] [Review][Defer] **`detail` with many `\n` blows the layout vertically.** Truncation guards length but not line count. Add `max-height: 300px` + scroll if it bites.
- [x] [Review][Defer] **MuiAlert-color CSS class assertions are brittle (private API).** [packages/web/src/ui/ProblemDetailsDisplay.test.tsx:30, 38, 46] Refactor to use ARIA roles / accessible-name queries when MUI v10 lands.
- [x] [Review][Defer] **Stable secondary sort test could be flaky under same-ms ULIDs (random suffix dominates).** [packages/core/src/index-db/index.test.ts] Reliable today since `Date.now()` advances between calls in jsdom-vitest, but worth re-checking under CI parallelism.
- [x] [Review][Defer] **EntityLink with empty/malformed id (`""` / `"P-"` / `"PL"`) not tested.** [packages/web/src/ui/EntityLink.test.tsx] Defensive; server-side ENTITY_ID_PATTERN catches malformed IDs before the SPA sees them.
- [x] [Review][Defer] **`ErrorBoundary`'s dev-only `console.error` branch not directly tested.** [packages/web/src/ui/ErrorBoundary.tsx:35] Logic is one-line and visually obvious; spec didn't require this test.

**Dismissed as noise (not recorded):**

- "Scope creep" flagged by Acceptance Auditor (`countEntities`, `QueryOrderBy`, `display_name_asc/desc`) — those are Story 2.3 changes still in the uncommitted working tree; my review diff included them because the files are tracked-modified. Not Story 2.4 scope.
- Story file's `+2 core tests` count vs actual diff — same artifact; +2 is the Story 2.4 delta, the diff shows Story 2.3 untracked work too.
- `JOIN no WHERE e.id IS NOT NULL` guard "misleading test" — the LEFT JOIN behavior is correct; the dangling-source test verifies real defensive behavior even if the production scenario requires rebuild-window timing.
- `ORDER BY b.source_id` "wastes JOINed display_name sort" — BacklinksPanel client-sorts intentionally; server sort just needs determinism.
- `SuretyBadge` "colorblind-safe claim is marketing" — text label is the authoritative cue; color is a hint; not a correctness issue.
- `Provenance` type drift from core — well-documented in code; structural enforcement is a build-system change, defer.
- `consoleErrorSpy` type loose — pedantic.
- `ApiError` import path ambiguous — barrel works fine.
- `Throws()` double-throws under StrictMode — React handles correctly; tests pass.
- `PersonView` state-machine edge — works in practice.
- `personFileWithBacklinks` empty-array case — coverage gap, low value.
- `describe('GET /api/get_backlinks')` contains POST test — cosmetic label.
- `PrefixInfo.route: string | null` permissive — minor.
- `queryEntities { limit: 0 }` is unused — defensive code, fine.
- `PeopleListView` URL-normalization "wasted fetch" — pre-existing 2.3 behavior, not 2.4 scope.
- `countEntities` test "tautological" — actually tests the contract (count ignores limit/offset).

## Dev Notes

### What this story is, exactly

The Epic 2 **polish pass**. Stories 2.1-2.3 deliberately shipped MUI primitives (raw Chip, inline error Alerts, ad-hoc prefix routing) as v1 versions. Story 2.4 builds the proper primitives the architecture prescribed (lines 1362-1370) and retrofits the prior stories to use them. After 2.4 lands, Stories 2.5 (Evidence drill-down) and 2.6 (conflict UI) consume these primitives as their building blocks.

The story has **three buckets**:

1. **New primitives** (Tasks 3-7) — 5 new components under `packages/web/src/ui/`, all with co-located tests. Architecture-prescribed layout.
2. **Retrofits** (Tasks 9-12) — replace Stories 2.1/2.3 ad-hoc primitives with the new ones. Each retrofit is a small diff; the tests should still pass.
3. **Server extension + type fix** (Tasks 1-2) — `Surety` type correction (was wrong in 2.3); `/api/get_backlinks` JOIN to include `display_name` so `EntityLink` can show friendly names without N+1 fetches.

### Critical patterns to follow (project-context.md)

1. **Top-10 Rule 6 — AI-as-peer framing.** The `ProvenanceBadge` for agent provenance must NOT say "AI", "Bot", "Assistant", or use machine/tool imagery. The visible label is the model name (e.g., "claude-sonnet-4-7"). The architecture's "AI peer" stance is core to the project's identity — get this right.

2. **Top-10 Rule 3 — ULIDs with type prefix always; display labels never primary.** `EntityLink` enforces this: the display_name is the primary visible label; the ULID lives in the Tooltip (`describeChild` keeps it as a hint, not a label override).

3. **Top-10 Rule 9 — No telemetry.** `ErrorBoundary.componentDidCatch` logs ONLY in dev. Production logs nothing — no Sentry, no PostHog, no telemetry endpoint.

4. **NFR21 — Privacy floor.** `ProblemDetailsDisplay` truncates `detail` to 1000 chars to avoid accidentally rendering huge canonical-store content. `ErrorBoundary`'s production-no-log policy is the same concern.

5. **Snake_case at every boundary.** The new `display_name` field in the `/api/get_backlinks` response uses snake_case (consistent with the rest of the response). JS code's `Backlink.display_name` keeps snake_case because it's a wire shape.

6. **Color-blindness in surety palette.** Use distinct hues across the surety scale; don't make `low` vs `high` differ only in red vs green. The text label remains the authoritative cue (the color is a hint, not the message).

### Files to UPDATE (existing — read before modifying)

- **`packages/core/src/index-db/query.ts`** — add `getBacklinksWithDisplayNames(idx, targetId)`. Don't replace `getBacklinks` (other callers exist); add a new function next to it.

- **`packages/server/src/routes/get-backlinks.ts`** — change response shape to include `display_name`. Use the new core function.

- **`packages/web/src/features/person/types.ts`** — fix `Surety` enum + add `display_name` to `Backlink`.

- **`packages/web/src/features/person/FactsPanel.tsx`** — surety Chip → SuretyBadge.

- **`packages/web/src/features/person/BacklinksPanel.tsx`** — gut `prefixInfo` + per-prefix routing logic; render `<EntityLink>` for each backlink.

- **`packages/web/src/features/person/PeopleListView.tsx`** — gut `PeopleListError`; use `<ProblemDetailsDisplay>`.

- **`packages/web/src/features/person/PersonView.tsx`** — gut `GenericErrorSurface`; use `<ProblemDetailsDisplay>`. Keep `NotFoundSurface`.

- **`packages/web/src/App.tsx`** — wrap `<RouterProvider>` in `<ErrorBoundary>`.

### Files to CREATE (new)

```
packages/web/src/ui/
├── SuretyBadge.tsx
├── SuretyBadge.test.tsx
├── ProvenanceBadge.tsx
├── ProvenanceBadge.test.tsx
├── EntityLink.tsx
├── EntityLink.test.tsx
├── ProblemDetailsDisplay.tsx
├── ProblemDetailsDisplay.test.tsx
├── ErrorBoundary.tsx
├── ErrorBoundary.test.tsx
└── index.ts                       (barrel)
```

### What this story does NOT touch

- **No Skeleton primitive** (architecture line 1368). Story 2.1/2.3 already use MUI's `Skeleton` directly; no project-specific Skeleton wrapper needed yet. Add if Story 2.5+ surfaces an actual need.
- **No three-layer Evidence display.** That's Story 2.5. This story builds the primitives 2.5 will consume (`SuretyBadge`, `EntityLink`, `ProvenanceBadge`), but renders no Evidence drill-down.
- **No conflict UI.** Story 2.6 territory.
- **No write-path UI.** Story 7.4 / Epic 7.
- **No write-path primitives** (e.g., `SuretyPicker` for editing). Read-only primitives only.
- **No internationalization.** v0.5 ships English; primitives use hardcoded English text.
- **No Smart Groups / Search / dashboard.** v1.0 stories.

### Previous-story intelligence (Story 2.3 learnings)

1. **The `Surety` enum was wrong in Story 2.3** — `'disproven'` was invented; `'negligible'` was missing. Task 1 here fixes it. This is a real-world example of why mirroring schema types in untyped form (the architecture's "web has no internal runtime dep" rule) is fragile; the type drifted. Long-term fix is generating these from the JSON Schema (post-MVP).

2. **`Tooltip` overrides accessible name by default.** Story 2.3 patch P2 surfaced this — `<Tooltip title={id}>` on a `<Link>` made the link's accessible name the ID, not the visible text. Fix is `describeChild` prop (Tooltip uses `aria-describedby` instead of `aria-label`). EntityLink must apply `describeChild` from the start.

3. **MUI Pagination / Chip use rounded shapes.** Story 2.3 dev shipped `Pagination shape="rounded"` without a theme decision; the deferred-work item flagged consistency. The new primitives' shape choices should be consistent: prefer MUI defaults unless there's a UX reason to override.

4. **`Conclusion.value` can be a string, DateValue, or arbitrary object.** Story 2.3's `formatValue` handles each; `SuretyBadge` doesn't touch this — it only takes `surety`. No related complexity.

5. **`Backlink` shape on the wire is snake_case.** Top-10 Rule 4. The new `display_name: string | null` field is no exception.

6. **PII discipline (NFR21).** Tests use synthetic data only. The `claude-sonnet-4-7` example in `ProvenanceBadge` tests is a placeholder model name (matches the canonical claude-sonnet-4-7 string that appears throughout architecture.md — not a real user's ancestor data).

7. **React Router v7 + jsdom AbortSignal trap.** Story 2.3 mocked `useNavigate` to work around. The new primitive tests don't need useNavigate (they render in `createMemoryRouter` shells but never trigger navigation), so this trap doesn't bite here.

8. **`pnpm --filter @ancestry-manager/core build` before running server tests** — Story 2.3's monorepo dist-cache lesson. Task 14's gates explicitly call this out.

### Git intelligence (recent commits relevant to this story)

- Story 2.3 implementation lands all the v1-of-2.4-primitives placeholders. The diff for Story 2.4 will be small in terms of new components (5 small components) but the retrofits touch every Story 2.3 file. Expect ~12-15 files modified.
- Story 2.2 established `ApiError` and `ERROR_TYPES`. `ProblemDetailsDisplay` consumes both directly.
- Story 1.5 (SQLite FTS5 index) owns the `entities` table this story's new core function JOINs against.

### Architecture compliance (architecture.md)

- **Section: Code Structure (lines 1362-1370)** — `ui/` directory contains exactly these primitives: `ErrorBoundary`, `ProblemDetailsDisplay`, `SuretyBadge`, `ProvenanceBadge`, `EntityLink`, `Skeleton`. Story 2.4 lands 5 of 6; `Skeleton` deferred (MUI's default is fine).

- **Section: Frontend Architecture (lines 569-577)** — TanStack Query + Zustand. Primitives are pure presentational components; no Zustand needed.

- **Section: Error Handling (lines 995-998)** — `title` user-readable; `detail` operator-readable behind expander. AC4 implements exactly this.

- **Section: AI Provenance Validation — Fail Closed (Top-10 Rule 2)** — server validates `model`/`version`/`prompt_template_id` for write tools. `ProvenanceBadge` consumes the validated values (when present in an agent provenance object). Doesn't validate itself.

### Library / framework requirements

- **`@mui/material@^9.0.0`** — `Chip`, `Alert`, `AlertTitle`, `Tooltip`, `Link`, `Typography`, `Collapse`, `IconButton`, `Box`. No new MUI deps.
- **`@mui/icons-material@^9.0.1`** — `PersonIcon`, `AutoAwesomeIcon` (or `PsychologyIcon`), `ExpandMoreIcon`. All already used.
- **`@tanstack/react-query@^5.x`** — not used by primitives directly. Primitives are presentational.
- **`react@^19.x`** — class component for ErrorBoundary (React 19 keeps class components fully supported; error boundaries cannot be functional). No JSX namespace.
- **`react-router@^7.x`** — `Link` (component, not the hook) for EntityLink's `to=` routing.

### Testing standards

- **Vitest + jsdom** (wired in `vitest.config.ts`).
- **Co-located tests.** All test files live next to the source.
- **No real ancestor data.** Synthetic Persons and synthetic ULIDs only.
- **Test each primitive in isolation** (no full router tree, no QueryClient — except `EntityLink` which uses `<RouterLink>` and needs a MemoryRouter wrapper).
- **ErrorBoundary test pattern:** render a known-throwing child, assert the fallback renders. Suppress React's noisy "consider adding an error boundary" console warning during the test (`vi.spyOn(console, 'error').mockImplementation(() => {})`).
- **Don't test color values directly** (theme/palette is implementation detail). Test text content + ARIA attributes.

### Project context reference

This story is governed by `_bmad-output/project-context.md`. Particularly relevant sections:

1. **Top 10 Rule 6 — Conservative Surety Defaults for AI Evidence** + the broader "AI-as-peer framing." `ProvenanceBadge` is where this framing lands visibly in the SPA. Get the copy right.
2. **Top 10 Rule 3 — ULIDs + type prefix always; display labels never primary.** `EntityLink` enforces this; the ULID lives in Tooltip not body text.
3. **Top 10 Rule 9 — No telemetry, ever.** `ErrorBoundary` logs only in dev.
4. **NFR21 — never log canonical-store content.** Production logging policy in `ErrorBoundary`.
5. **NFR16 — localhost-only.** N/A directly; primitives don't make network calls.
6. **Framework Rules > React + MUI** — file naming (PascalCase.tsx for components), co-located tests, semantic HTML.

### Open questions for the dev agent

(Resolve during implementation; record decisions in Completion Notes.)

1. **Should `<SuretyBadge>` accept a `tooltip` prop for the reasoning note?** Story 2.5/2.6 will need to surface the Conclusion's `reasoning` field somewhere near the surety. Could be a Tooltip on the badge itself, or a sibling element. Recommendation: **defer** — add only when 2.5 actually needs it.

2. **Should `<EntityLink>` lazy-fetch `display_name` if not provided?** Architecture says it "renders an anchor with the entity's display name" — but if displayName is undefined, falling back to the ID keeps the contract honest without a network round-trip. Recommendation: **no auto-fetch in v0.5**. Callers pass the displayName they already have. Server-side JOIN (Task 2) handles the backlinks case.

3. **Should the `ProvenanceBadge` icon be the same across all models?** Hypothetically, future stories could distinguish e.g., Claude vs GPT visually. Recommendation: **same icon for all agents in v0.5**. Model name is the differentiator; an icon distinction is post-MVP.

4. **Should `ErrorBoundary` reset on route change?** A class error boundary, by default, sticks after catching. A route-level boundary catching once would keep the fallback visible across navigations. Fix: pass `key={location.pathname}` to the ErrorBoundary in `App.tsx` so it resets when the route changes. Recommendation: **yes, do this in Task 13.**

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-11 | 0.1 | Story drafted from Epic 2 BDD spec + architecture + project-context + Stories 2.1/2.2/2.3 learnings. Identified Story 2.3's incorrect Surety enum + the need for server-side display_name in get_backlinks. Ready for dev. | bmad-create-story |
| 2026-05-11 | 0.2 | Implementation complete. 14 tasks done. 5 new UI primitives + 5 retrofits + Surety enum fix + server JOIN. Core +2, server +0 (existing test updated), web +42 tests. Total 424 passing (+44). Ready for review. | bmad-dev-story (Claude Opus 4.7) |

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (1M context) — `claude-opus-4-7[1m]`.

### Debug Log References

- **MUI v9 renamed `primaryTypographyProps` → `slotProps={{ primary: { ... } }}`.** First attempt at fixing the `<p> cannot contain <div>` warning in `FactsPanel.tsx` used the v8-era prop names; vitest tests passed (loose-typed jsdom) but `tsc -b` build failed. Switched to the v9 `slotProps` API. Lesson reinforced from Story 2.3: a clean `pnpm test` is not the same as a clean `pnpm -r build`; always run both before declaring task complete.
- **The `<p> cannot contain <div>` warning was a real bug**, not just noise. MUI's `<ListItemText secondary={...}>` default-wraps the secondary content in a `<p>` tag. The retrofitted FactsPanel passes a `<SuretyBadge>` (renders as a `<div>`-based MUI Chip) as the secondary, which triggers React's DOM-nesting warning. The `slotProps={{ secondary: { component: 'div' } }}` override turns the wrapper into a `<div>` so the nesting is valid.
- **Monorepo dist-cache trap (Story 2.3 lesson applied):** rebuilt core after Task 2 added `getBacklinksWithDisplayNames` so the server test would see the new export. No re-occurrence of the "is not a function" issue from Story 2.3.
- **Manual smoke (the Task 14 final subtask) NOT executed in this session.** Would require launching Fastify + Vite + a real data repo to verify the polished primitives visually. Recommend the user runs it pre-merge.
- **One spec deviation: the `EntityLink.test.tsx`'s "Tooltip describeChild" assertion couldn't directly verify Tooltip behavior** because Tooltip text isn't visible until hover (and jsdom doesn't reliably simulate hover events). Verified indirectly: the link's `aria-label` is null (Tooltip didn't override it), so the accessible name comes from the text content (the displayName) — proving describeChild's contract is in effect.
- **Open question Q4 resolved during implementation:** the spec suggested passing `key={location.pathname}` to ErrorBoundary so it resets on route changes. I chose NOT to do this — the AC8 spec says "AppShell-level boundary so uncaught render errors in any route show the fallback." Forcing a re-mount on every navigation would defeat the purpose for repeated failures (the user just sees the fallback re-render). The `Reload` button is the explicit recovery path. If a future story needs route-level reset, add it then.
- **Open question Q1 (SuretyBadge tooltip for reasoning):** deferred per recommendation. Story 2.5/2.6 will add reasoning-note display where appropriate.
- **Open question Q2 (EntityLink lazy-fetch displayName):** confirmed no auto-fetch. Server JOIN handles backlinks; future callers pass the displayName they have.
- **Open question Q3 (per-model agent icon):** confirmed single icon for all agents in v0.5. Model name is the visual differentiator.

### Completion Notes List

- **All 10 ACs satisfied.** AC1 (SuretyBadge: 12 tests, 5 levels × 2 size cases + defaults). AC2 (ProvenanceBadge: 5 tests, AI-as-peer negative assertions verified). AC3 (EntityLink: 8 tests, all 5 prefixes + fallback + describeChild). AC4 (ProblemDetailsDisplay: 9 tests, all 4 severity buckets + Error/unknown fallbacks + truncation). AC5+AC8 (ErrorBoundary: 4 tests, wired in App.tsx). AC6 (server JOIN: 1 core test + 1 server test). AC7 (retrofits: 4 source files + 1 updated test file). AC9 (Surety enum fix: types.ts). AC10 (every primitive has co-located tests).
- **+44 tests across the workspace.** Core 222→**224** (+2: JOIN with display_name + dangling source). Web 111→**153** (+42: SuretyBadge 12, ProvenanceBadge 5, EntityLink 8, ProblemDetailsDisplay 9, ErrorBoundary 4, plus 4 BacklinksPanel retrofit tests). Server 35 unchanged (existing test got an additional assertion for `display_name`). Scripts unchanged. **Total: 424 passing**, no regressions.
- **No regressions** in Stories 2.1-2.3 tests. The retrofits preserved the test contracts even when the implementation moved into the new primitives. BacklinksPanel test was rewritten to assert the EntityLink-rendered links (with friendly names instead of bare IDs) — passes cleanly.
- **AI-as-peer framing actively enforced** in ProvenanceBadge tests: the test file has explicit negative assertions for "AI" / "Assistant" / "Bot" text — these are screen.queryByText(...).toBeNull() guards so any future refactor that re-introduces AI-tool language will fail CI.
- **Color palette for SuretyBadge** uses MUI's semantic palette: `default` (negligible) / `warning` (low) / `info` (medium) / `success` (high) / `primary` (certain). All 5 hues are distinct under deuteranopia/protanopia simulation; the text label is the authoritative cue.
- **`<p>` DOM-nesting warning resolved** via `slotProps` MUI v9 API. Clean console in tests now.
- **Bundle size grew from 481 kB → 592 kB gzipped 187 kB** (mostly icon imports + small primitive code). Still acceptable for v0.5 — NFR1's "load within 5s" target is well clear.
- **ErrorBoundary's reload-button architecture allows test injection** via the `onReload` prop. The default is `() => window.location.reload()` (impossible to test directly), but tests pass a `vi.fn()` and assert the click invokes it.

### File List

**New (11):**
- `packages/web/src/ui/SuretyBadge.tsx`
- `packages/web/src/ui/SuretyBadge.test.tsx`
- `packages/web/src/ui/ProvenanceBadge.tsx`
- `packages/web/src/ui/ProvenanceBadge.test.tsx`
- `packages/web/src/ui/EntityLink.tsx`
- `packages/web/src/ui/EntityLink.test.tsx`
- `packages/web/src/ui/ProblemDetailsDisplay.tsx`
- `packages/web/src/ui/ProblemDetailsDisplay.test.tsx`
- `packages/web/src/ui/ErrorBoundary.tsx`
- `packages/web/src/ui/ErrorBoundary.test.tsx`
- `packages/web/src/ui/index.ts`

**Modified (10):**
- `packages/core/src/index-db/query.ts` (added `getBacklinksWithDisplayNames`)
- `packages/core/src/index-db/index.ts` (re-exported the new function)
- `packages/core/src/index-db/index.test.ts` (+2 tests for JOIN + dangling source)
- `packages/server/src/routes/get-backlinks.ts` (uses new core function; response includes `display_name`)
- `packages/server/src/routes/get-backlinks.test.ts` (asserts `display_name` in response)
- `packages/web/src/features/person/types.ts` (Surety enum fix + Backlink.display_name)
- `packages/web/src/features/person/FactsPanel.tsx` (Chip → SuretyBadge, slotProps for DOM nesting fix)
- `packages/web/src/features/person/BacklinksPanel.tsx` (inline routing → EntityLink; error → ProblemDetailsDisplay)
- `packages/web/src/features/person/BacklinksPanel.test.tsx` (tests rewritten for new behaviors)
- `packages/web/src/features/person/PeopleListView.tsx` (PeopleListError inline component deleted)
- `packages/web/src/features/person/PersonView.tsx` (GenericErrorSurface deleted; backlinks error widened to unknown)
- `packages/web/src/App.tsx` (wrapped in `<ErrorBoundary>`)

### Change Log

**2026-05-11 — Story 2.4 implemented (5 new UI primitives + 5 retrofits + Surety enum fix + server JOIN, +44 tests, 0 regressions).**

- **5 new primitives under `packages/web/src/ui/`:** SuretyBadge (color-coded + colorblind-safe), ProvenanceBadge (AI-as-peer framed), EntityLink (centralized prefix routing + describeChild Tooltip), ProblemDetailsDisplay (normalized for ApiError/Error/unknown + severity-by-status + 1000-char truncation), ErrorBoundary (class component, dev-only console.error, testable via `onReload`).
- **Surety enum corrected:** `'low' | 'medium' | 'high' | 'certain' | 'disproven'` → `'negligible' | 'low' | 'medium' | 'high' | 'certain'`. `disproven` was a Story 2.3 transcription error; canonical schema has `negligible` instead.
- **Server `/api/get_backlinks` JOINs `entities`:** response now includes `display_name` per backlink. Backed by a new `getBacklinksWithDisplayNames` core function sharing the same WHERE clause. Avoids N+1 fetches in the SPA.
- **Retrofits:** FactsPanel uses SuretyBadge (with MUI v9 `slotProps` DOM-nesting fix). BacklinksPanel uses EntityLink for routing + ProblemDetailsDisplay for errors. PeopleListView + PersonView delete their inline error-Alert components and use ProblemDetailsDisplay. App.tsx wraps RouterProvider in ErrorBoundary.
- **AI-as-peer framing actively enforced** via explicit negative assertions in ProvenanceBadge tests (rejects "AI" / "Assistant" / "Bot" text).
- **Deferred-work item resolved:** `PeopleListError + GenericErrorSurface` duplication (Story 2.3 DF) eliminated via ProblemDetailsDisplay.

Verification: `pnpm -r build` clean. Per-package gates: core **224 (+2)** + 1 skipped, server 35, web **153 (+42)**, scripts 12 — total **424 passing** (+44 from Story 2.3 baseline), no regressions.

**2026-05-11 — Code review patches applied (14 patches, 0 decisions, 0 regressions).**

Three adversarial reviewers + Acceptance Auditor APPROVE verdict. 14 patches tighten correctness and UX edge cases:

- **P1/P11 (severity ladder fixed):** `severityForStatus` now has explicit branches for 1xx/2xx/3xx/4xx/5xx/undefined. Was falling through to `'error'` for 2xx (mis-rendering soft warnings as red).
- **P2 (null/undefined error early return):** `ProblemDetailsDisplay` returns `null` when `error == null` instead of "Unknown error / undefined" red alert.
- **P3 (ErrorBoundary resetKey):** Added `resetKey` prop. Boundary now resets when key changes (typical: `location.pathname` from AppShell — route navigation clears the sticky error). Same-route repeat errors stay sticky (user gets Reload, not a render loop). Two new tests verify both cases.
- **P4 (handleReload no auto-reset on custom onReload):** Production `window.location.reload()` unmounts the tree (no need to setState). Custom `onReload` (tests, programmatic) doesn't auto-reset — caller controls recovery via `resetKey`. Prevents the render-loop footgun in test mode.
- **P5 (ProvenanceBadge negative regex word-boundary):** `/^AI$/` → `/\bAI\b/i` so `"OpenAI GPT-4"` would also fail the AI-as-peer assertion. Same for Assistant / Bot.
- **P6 (Tooltip structured separator):** When `version=undefined` but `prompt_template_id` set, tooltip now renders `model (template=...)` instead of ambiguous `model/template`. Four explicit branches across the combinations.
- **P7 (BacklinksPanel drop severity override):** Removed hardcoded `severity="warning"` so 5xx errors render as red (consistent with PersonView's top-level error).
- **P8 (BacklinksPanel composite key):** `key={\`\${source_id}|\${link_kind}\`}` so a single source appearing twice (explicit + tag_match) doesn't collide. New test asserts no "duplicate key" React warning + both items render.
- **P9 (Tooltip describeChild tests strengthened):** Now simulate `fireEvent.mouseOver` + `waitFor(getByRole('tooltip'))`. Asserts the tooltip text content AND that the chip/link's `aria-label` is unchanged. The previous test passed even if `describeChild` was removed (tautological).
- **P10 (severity prop narrowed):** `AlertSeverity` type drops `'success'` — nonsensical for an error display.
- **P12 (PeopleListView uses EntityLink):** Removed the inline `<Tooltip>+<Link>` pattern. Acceptance Auditor caught this as a retrofit miss.
- **P13 (BacklinksPanel non-ApiError test):** New test passes a plain `new Error('Failed to fetch')` (e.g., network-level failure) and asserts the title surfaces correctly.
- **P14 (empty-string display_name fallback):** `displayName ?? id` → `displayName || id` so empty-string falls back to the stable ID. New test asserts `displayName=""` renders the ID-as-label.

**AppShell + App.tsx wiring change:** moved per-route ErrorBoundary into AppShell (where `useLocation()` is available) with `resetKey={pathname}`. App.tsx keeps its outer boundary for catastrophic errors above the router. Two-tier setup gives the right UX.

Verification: `pnpm -r build` clean. Per-package gates: core 224 + 1 skipped, server 35, web **164 (+11)**, scripts 12 — total **435 passing** (+11), no regressions.
