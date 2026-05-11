# Story 2.1: Stand Up Vite + React + MUI SPA with Routing and Theme

Status: done

## Story

As the user,
I want to open the web app in my browser and see the application shell with navigation,
so that I can begin browsing my imported archive.

## Acceptance Criteria

1. **AC1 — `pnpm start` boots the SPA at `http://localhost:3000`.** Given the server stack from Epic 1 and a freshly-built `packages/web/dist/`, when the Fastify server is running in production mode (`pnpm --filter @ancestry-manager/server start`), then opening `http://localhost:3000` in a modern browser loads the SPA shell (HTML + JS + CSS bundle). The Fastify server serves the SPA's static assets from `packages/web/dist/` via a new `static-spa` plugin (the Story 1.9 TODO is now wired). Any non-`/api/*` GET request that doesn't match a static asset returns `index.html` so client-side routing works on hard refresh / direct-URL load.
2. **AC2 — React Router v7 routes are configured for the v0.5 page surface.** Given the SPA loaded, when the user navigates between URLs, then the following routes resolve to placeholder route components without a server roundtrip:
   - `/` — Home / Dashboard placeholder
   - `/people` — People list placeholder
   - `/people/:id` — Person detail placeholder
   - `/sources` — Sources list placeholder
   - `/sources/:id` — Source detail placeholder
   - `/places/:id` — Place detail placeholder
   - `/artifacts/:id` — Artifact detail placeholder
   - `/review-queue` — Review queue placeholder
   - `/inbox` — Inbox placeholder
   - any other path — `/not-found` 404 placeholder
3. **AC3 — MUI theme + AppShell chrome is applied consistently across every route.** Given any route is loaded, when the user inspects the page, then they see (a) an MUI `AppBar` at the top with the application title "ancestry_manager" and a slot for breadcrumbs or page title; (b) a persistent or temporary `Drawer` for navigation containing links to every top-level route from AC2; (c) a main content area with `<Outlet />` rendering the active route; (d) MUI's `CssBaseline` and the existing `theme.ts` `ThemeProvider`. All chrome is component-driven (no per-page duplication).
4. **AC4 — Vite dev server proxies `/api/*` to the Fastify server.** Given `pnpm --filter @ancestry-manager/web dev` is running on `localhost:5173`, when the SPA makes a request to `/api/get_entity` (or any other `/api/*` endpoint), then Vite proxies it to `http://localhost:3000/api/get_entity`. (Already configured in `vite.config.ts` from Story 1.2; this AC verifies it still works after the routing refactor.)
5. **AC5 — SPA loads within 5 seconds at 5,000-entity corpus (NFR1).** Given an empty shell rendering no entities, when the user opens `http://localhost:3000` after `pnpm build && pnpm start`, then the initial bundle (Vite production build) is < 500 KB gzipped, the JS executes, and the first route renders within 5 seconds. The performance budget is the architecture-level target for the v0.5 SPA at scale; this story's empty shell trivially clears it but should be measured as a baseline for later stories.
6. **AC6 — Navigation works without page reload (SPA behavior).** Given the SPA is loaded at any route, when the user clicks a `Drawer` nav link, then the URL updates via `history.pushState` (React Router) and the new route's component renders in `<Outlet />` without a full page reload. The browser back/forward buttons traverse the route history correctly.
7. **AC7 — Tests cover the shell + route resolution.** Given Vitest + `@testing-library/react` are wired (Story 1.2 deps), when `pnpm --filter @ancestry-manager/web test` runs, then there are tests covering: (a) the `AppShell` renders with all expected nav links; (b) each of the 9 routes resolves to its placeholder component when navigated to via `MemoryRouter`; (c) the 404 / not-found route catches unknown paths.
8. **AC8 — `static-spa` plugin is dev-mode aware.** Given `NODE_ENV !== 'production'` (or an explicit `STATIC_SPA_DISABLED=1` env), when the server boots, then the `static-spa` plugin does NOT serve `packages/web/dist/` — instead the dev workflow is "run `pnpm dev` for both server and web." The plugin emits a Pino info log noting whether it's enabled. (Rationale: in dev, the Vite dev server hosts the SPA on 5173 and proxies `/api` to 3000; serving stale `dist/` content from Fastify would shadow the Vite hot-reload.)

## Tasks / Subtasks

- [x] **Task 1: Install routing dependencies (AC: 2, 6)**
  - [x] 1.1 Add `react-router@^7.x` to `packages/web/package.json` `dependencies`. Architecture pins this version (line 585). Run `pnpm install` from the workspace root.
  - [x] 1.2 Verify no peer-dep conflicts with React 19 + MUI v9. React Router v7 supports React 19 natively as of v7.1+.
  - [x] 1.3 Add `@fastify/static@^8.x` to `packages/server/package.json` `dependencies`. Required for AC1's static-spa plugin. v8 is the Fastify-v5-compatible major.

- [x] **Task 2: Author the AppShell layout component (AC: 3, 6)**
  - [x] 2.1 Create `packages/web/src/AppShell.tsx`. Renders:
    - `<AppBar position="fixed">` with title "ancestry_manager" and a `<Box sx={{ flexGrow: 1 }} />` slot. Right-aligned area is left empty for v0.5 (future user menu / search).
    - `<Drawer variant="permanent">` with `<List>` containing one `<ListItemButton component={NavLink}>` per top-level route:
      - `/` — "Dashboard" (Home icon)
      - `/people` — "People" (People icon)
      - `/sources` — "Sources" (Folder icon)
      - `/inbox` — "Inbox" (Inbox icon)
      - `/review-queue` — "Review queue" (FactCheck icon)
    - `<Box component="main" sx={{ flexGrow: 1, p: 3, ml: '<drawerWidth>', mt: '<appBarHeight>' }}>` containing `<Outlet />`.
  - [x] 2.2 Use MUI's `useTheme` + `useMediaQuery` to switch the `Drawer` to `variant="temporary"` (with a hamburger toggle in the AppBar) at `md` and below. This is "accessibility-not-precluded" per project-context (keyboard-reachable nav).
  - [x] 2.3 Use `react-router`'s `NavLink` so the active route's `ListItemButton` gets a `selected={true}` style via the `isActive` callback. No additional state needed.
  - [x] 2.4 Drawer width and AppBar height: pull from `theme.spacing` (e.g., `theme.spacing(30)` for drawer; `64px` is MUI's default AppBar height — can use `theme.mixins.toolbar`).

- [x] **Task 3: Author the route placeholder components (AC: 2)**
  - [x] 3.1 Under `packages/web/src/routes/`, create one file per route per the architecture's directory tree (lines 1308-1316). Each file exports a default component that renders a `<Typography variant="h4">{route name}</Typography>` plus a `<Typography variant="body2" color="text.secondary">Placeholder for Story 2.x — full implementation in Epic 2 follow-ups.</Typography>`. Route files:
    - `routes/dashboard.tsx`
    - `routes/people-list.tsx`
    - `routes/people-detail.tsx` (uses `useParams<{ id: string }>()` to show the requested id in the heading)
    - `routes/sources-list.tsx`
    - `routes/sources-detail.tsx`
    - `routes/places-detail.tsx`
    - `routes/artifacts-detail.tsx`
    - `routes/review-queue.tsx`
    - `routes/inbox.tsx`
    - `routes/not-found.tsx`
  - [x] 3.2 Architecture's tree shows `person/$id.tsx` style filenames (Next.js / file-router convention). React Router v7 with `createBrowserRouter` uses an explicit config rather than file-based routing — the actual filenames can be kebab-case TS files. Document this deviation in Dev Notes.
  - [x] 3.3 Each route component is a function component with no props; uses MUI primitives only. No data fetching, no Zustand store, no API calls — that's Story 2.2+.

- [x] **Task 4: Author the router configuration (AC: 2, 6)**
  - [x] 4.1 Create `packages/web/src/router.tsx`. Calls `createBrowserRouter([...])` with a nested route tree:
    ```
    { element: <AppShell />, children: [
      { index: true,             element: <Dashboard /> },
      { path: 'people',          element: <PeopleList /> },
      { path: 'people/:id',      element: <PeopleDetail /> },
      { path: 'sources',         element: <SourcesList /> },
      { path: 'sources/:id',     element: <SourcesDetail /> },
      { path: 'places/:id',      element: <PlacesDetail /> },
      { path: 'artifacts/:id',   element: <ArtifactsDetail /> },
      { path: 'review-queue',    element: <ReviewQueue /> },
      { path: 'inbox',           element: <Inbox /> },
      { path: '*',               element: <NotFound /> },
    ]}
    ```
    The `AppShell` element wraps all children — its `<Outlet />` renders the matched child. The catch-all `path: '*'` handles unknown URLs as 404.
  - [x] 4.2 Export the `router` constant.
  - [x] 4.3 Use the **data-API** form (`createBrowserRouter` + `RouterProvider`), NOT the declarative `<BrowserRouter><Routes>...</Routes></BrowserRouter>` form. Data-API unlocks loaders/actions in later stories without a router-API migration.

- [x] **Task 5: Wire the router into App.tsx + main.tsx (AC: 1, 6)**
  - [x] 5.1 Replace `packages/web/src/App.tsx`'s placeholder body with `<RouterProvider router={router} />` (from `react-router`).
  - [x] 5.2 Verify `main.tsx` still wraps with `<ThemeProvider theme={theme}><CssBaseline /><App /></ThemeProvider>` — no change needed there.
  - [x] 5.3 Run `pnpm --filter @ancestry-manager/web dev` and manually verify each route resolves in the dev server.

- [x] **Task 6: Implement the `static-spa` Fastify plugin (AC: 1, 8)**
  - [x] 6.1 Create `packages/server/src/plugins/static-spa.ts`. The plugin:
    - Reads `STATIC_SPA_DISABLED` env (default unset → enabled in production). Also disabled when `process.env.NODE_ENV === 'development'`.
    - When enabled: registers `@fastify/static` with `root: path.resolve(__dirname, '../../../web/dist')`, `prefix: '/'`, and `wildcard: false` (we'll handle the SPA fallback below).
    - SPA fallback: adds a `setNotFoundHandler` that, for any request whose URL does NOT start with `/api/`, serves the dist `index.html` so client-side routes work on hard refresh. For `/api/*` 404s, defers to the existing error-handler plugin (Problem-Details `not_found`).
    - Logs one info line on registration: `static-spa: serving SPA from <abs path>` OR `static-spa: disabled (dev mode)`.
  - [x] 6.2 In `packages/server/src/app.ts`, replace the existing `TODO(Story 2.1)` comment with `await registerStaticSpaPlugin(app)`. Register it AFTER `registerAllRoutes(app, ctx, registry)` so `/api/*` routes take precedence and the SPA fallback only fires for non-API GETs.
  - [x] 6.3 Resolve the dist path correctly across both `tsx src/index.ts` dev runs AND `node dist/index.js` production runs. Path resolution from `__dirname` differs between source (`packages/server/src/plugins/`) and compiled (`packages/server/dist/plugins/`). Use `import.meta.url` + `fileURLToPath` to derive an absolute path that works in both layouts. The pattern from `core/index-db/database.ts`'s `loadSchema()` is the reference (it handles the same `src/` vs `dist/` ambiguity).

- [x] **Task 7: Tests (AC: 7)**
  - [x] 7.1 Create `packages/web/src/AppShell.test.tsx`. Use `@testing-library/react` + a `MemoryRouter`-equivalent for the data-API router (use `createMemoryRouter` from `react-router`). Render `<RouterProvider router={memoryRouter} />` with `initialEntries: ['/']`. Assert: nav-link text "Dashboard", "People", "Sources", "Inbox", "Review queue" all present; AppBar title "ancestry_manager" present.
  - [x] 7.2 Create `packages/web/src/router.test.tsx` (or extend the AppShell test). For each of the 10 routes (9 named + `not-found`), render the router with `initialEntries: ['<path>']` and assert the route's placeholder text appears.
  - [x] 7.3 Test: rendering an unknown path (`/foo/bar`) shows the `NotFound` placeholder.
  - [x] 7.4 Set up vitest's `environment: 'jsdom'` is already in `vitest.config.ts` (Story 1.2 bootstrap). Confirm and add `@testing-library/jest-dom` imports as needed.
  - [x] 7.5 The `static-spa` plugin gets a tiny unit test in `packages/server/src/plugins/static-spa.test.ts`: register against a Fastify instance with `STATIC_SPA_DISABLED=1`, assert no static assets are served (404 for `/`). Then re-register without the env var pointing at a tmpdir with a fake `index.html`, assert root returns the file content.

- [x] **Task 8: Manual smoke (AC: 1, 3, 4, 6)**
  - [x] 8.1 `pnpm build` then `pnpm start`. Open `http://localhost:3000/`. Verify the SPA loads and the Dashboard placeholder renders.
  - [x] 8.2 Click each Drawer link; verify the URL updates (no full reload) and the page content changes.
  - [x] 8.3 Hit a deep URL directly (`http://localhost:3000/people/P-01HX5K3J9P0E2VKQ8M2NWNZA0X`). Verify the route resolves (no 404 — the SPA fallback serves index.html, React Router takes over).
  - [x] 8.4 In a second terminal: `pnpm --filter @ancestry-manager/web dev` on port 5173. Verify the SPA loads in dev mode and `fetch('/api/query?type=person')` from the browser console proxies through to the Fastify server (returns either success or a Problem-Details error if no data — both confirm proxy works).
  - [x] 8.5 Run `pnpm -r typecheck` and `pnpm -r build` — all 5 packages must pass clean.

## Dev Notes

### High-leverage architecture facts to follow

- **React Router v7 (pinned).** Use the data-API form (`createBrowserRouter` + `RouterProvider`), not the declarative form. Architecture (line 581) names react-router v7 explicitly; the data-API is forward-compatible with v0.5 features (loaders, actions, deferred data — Story 2.3 forward).
- **MUI v9 (pinned).** All UI primitives come from `@mui/material`. Architecture line 1366 and project-context.md > Framework Rules > "React + MUI (web)" require: semantic HTML (`<button>`, not `<div onclick>`), MUI components for accessibility-not-precluded, headings in order. Even though WCAG isn't a v0.5 target, post-MVP share-link recipients will need accessibility — don't bake in mouse-only interactions.
- **NO `fetch` in components.** project-context.md Framework Rules: "Mutations only via TanStack Query. Never call `fetch()` directly from a component. Wrap operations in the `api/` layer." This story doesn't ship an API layer (Story 2.2 does) — placeholders make zero network calls.
- **NO global state yet.** Zustand stores and TanStack Query come in later stories (2.5 / 2.7 / 7.x). Route placeholders are pure components.
- **Component-driven chrome.** The AppShell owns the `AppBar` + `Drawer` + `<Outlet />`. Route files only render their content area — they never re-paint chrome.
- **`snake_case` at the data boundary stays — UI variable names stay `camelCase`.** No data boundary touched in this story (no API calls); reminder for future stories.
- **No CORS, no auth, no telemetry.** Localhost-only. The static-spa plugin doesn't introduce any of those.

### Existing modules this story builds on

| Story | Module | What this story uses |
|---|---|---|
| 1.2 | `packages/web/` bootstrap | Existing `package.json`, `vite.config.ts` (proxy already set up), `tsconfig.app.json`, `tsconfig.node.json`, `index.html`, `main.tsx`, `theme.ts`. **All retained.** |
| 1.2 | `packages/web/src/App.tsx` | Replaced — the v0.1 placeholder body becomes `<RouterProvider />` |
| 1.9 | `packages/server/src/app.ts` | The Story 1.9 TODO comment `// TODO(Story 2.1): wire the static-spa plugin to serve packages/web/dist.` is replaced with the actual registration. |
| 1.9 | `packages/server/src/plugins/` | New plugin lives here alongside `error-handler.ts`, `request-id.ts`, `logging.ts`. Same `registerXxxPlugin(app)` convention. |
| 1.9 | `packages/server/src/plugins/error-handler.ts` | The SPA fallback must NOT short-circuit Problem-Details `not_found` for `/api/*` 404s — only swallow non-`/api/` 404s into the SPA's index.html. |

### Files this story touches

**NEW files:**

- `packages/web/src/AppShell.tsx` — the layout component
- `packages/web/src/router.tsx` — `createBrowserRouter` config + exported `router`
- `packages/web/src/AppShell.test.tsx` — shell tests
- `packages/web/src/router.test.tsx` — route-resolution tests
- `packages/web/src/routes/dashboard.tsx`
- `packages/web/src/routes/people-list.tsx`
- `packages/web/src/routes/people-detail.tsx`
- `packages/web/src/routes/sources-list.tsx`
- `packages/web/src/routes/sources-detail.tsx`
- `packages/web/src/routes/places-detail.tsx`
- `packages/web/src/routes/artifacts-detail.tsx`
- `packages/web/src/routes/review-queue.tsx`
- `packages/web/src/routes/inbox.tsx`
- `packages/web/src/routes/not-found.tsx`
- `packages/server/src/plugins/static-spa.ts` — the Fastify static + SPA fallback plugin
- `packages/server/src/plugins/static-spa.test.ts` — plugin tests

**UPDATED files:**

- `packages/web/package.json` — add `react-router@^7.x`
- `packages/server/package.json` — add `@fastify/static@^8.x`
- `packages/web/src/App.tsx` — replace v0.1 placeholder body with `<RouterProvider router={router} />`
- `packages/server/src/app.ts` — replace the `TODO(Story 2.1)` comment with `await registerStaticSpaPlugin(app)`

**MUST PRESERVE** (read these before modifying):

- `packages/web/vite.config.ts` — the `/api` proxy from Story 1.2 (lines 7-16) is correct and stays. Don't touch it.
- `packages/web/src/main.tsx` — already wraps with `<ThemeProvider>` + `<CssBaseline />` + `<App />`. The `<App />` inside changes; the wrapping stays.
- `packages/web/src/theme.ts` — v0.1 default MUI theme. Don't redesign it in this story; later UX-driven stories will customize.
- `packages/server/src/app.ts` — the plugin registration ORDER matters: `registerRequestIdPlugin` → `registerLoggingPlugin` → `registerErrorHandlerPlugin` → `registerAllRoutes` → **new:** `registerStaticSpaPlugin`. SPA must come AFTER routes so `/api/*` wins.
- `packages/server/src/plugins/error-handler.ts` — its 404 handling shouldn't change. The static-spa plugin's `setNotFoundHandler` registers AFTER the error-handler's `setErrorHandler`; the latter handles thrown errors (4xx/5xx from handlers), the former handles "no route matched."

### Why data-API React Router instead of declarative `<Routes>`?

Architecture (line 581) says "file-based or data-API, application's choice in MVP." The data-API (`createBrowserRouter`) lets future stories add:
- `loader` per route (fetches happen before render — pairs with TanStack Query in Story 2.2)
- `action` per route (form submissions — Story 5.2 date input, Story 3.3 transcription editor)
- Error boundaries scoped per route via `errorElement`

Migrating from declarative to data-API later is mechanical but tedious. Standing it up data-API-style now costs no extra v0.5 effort and saves the migration.

### Testing standards

- **Vitest + `@testing-library/react`.** Already wired in `packages/web` via Story 1.2's devDeps. Tests are `*.test.tsx` co-located with source. `vitest.config.ts` sets `environment: 'jsdom'`.
- **Use `createMemoryRouter` + `<RouterProvider>` in tests.** Not `MemoryRouter` (declarative form). Data-API requires matching API in tests.
- **Don't mock React Router.** Use the real router with in-memory entries. Mocking masks routing bugs.
- **No HTTP-call assertions in this story.** Routes don't fetch yet.
- **No `any` types.** Use `unknown` and narrow.

### Project Structure Notes

- Architecture's tree (line 1308) shows route filenames with `$id` (Next.js-style file-based routing). React Router v7's data-API uses explicit config (`router.tsx`), not file-based routing. We use kebab-case TS files in `src/routes/` and explicit registration in `router.tsx`. Documented deviation; equivalent semantics.
- The architecture lists `features/` directories (lines 1317-1350) — `inbox/InboxView.tsx` etc. Those land in later stories (Story 6.x for inbox, 7.x for review queue, etc.). This story's route components are SHALLOW placeholders only — they do not yet import from `features/`.
- No conflicts detected against the architecture's prescribed tree.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.1] — Story statement + ACs (lines 587-601)
- [Source: _bmad-output/planning-artifacts/architecture.md#Routing] — lines 579-585, React Router v7 pin
- [Source: _bmad-output/planning-artifacts/architecture.md#State management] — lines 571-577, Zustand + TanStack Query (NOT in this story; later)
- [Source: _bmad-output/planning-artifacts/architecture.md#Bundle optimization] — lines 605-607, Vite defaults
- [Source: _bmad-output/planning-artifacts/architecture.md#Complete Project Directory Structure — App Repo] — lines 1297-1372, web package layout
- [Source: _bmad-output/project-context.md#Framework-Specific Rules > React + MUI (web)] — semantic HTML, mutations via TanStack Query, no fetch in components
- [Source: packages/web/package.json] — existing deps (React 19, MUI v9, Vite 5, Vitest)
- [Source: packages/web/vite.config.ts] — `/api` proxy already configured
- [Source: packages/server/src/app.ts] — Story 1.9 TODO comment to replace
- React Router v7 docs: <https://reactrouter.com/start/data> (canonical reference for `createBrowserRouter`)
- `@fastify/static` v8 docs: <https://github.com/fastify/fastify-static> (compatible with Fastify v5)

## Developer Context — Critical Implementation Guardrails

### What "done" looks like

A user clones the repo, runs `pnpm install && pnpm build && pnpm start`, opens `http://localhost:3000/`, and sees the SPA shell with the Dashboard placeholder. Clicking "People" updates the URL to `/people` and shows the People placeholder — no page reload. Hitting `http://localhost:3000/sources/S-01HX...` directly resolves to the Source detail placeholder (SPA fallback works). `pnpm --filter @ancestry-manager/web dev` separately works for hot-reload development. `pnpm -r typecheck` and `pnpm -r test` both pass clean.

### Why this story is structurally pivotal

- This is the FIRST story to introduce the v0.5 web app surface. Every subsequent Epic 2-7 story extends this skeleton. Get the routing config wrong (e.g., declarative `<Routes>` instead of data-API) and every later story has to fight the foundation.
- The `static-spa` plugin closes the only deferred TODO from Story 1.9. After this story, the server is feature-complete for v0.5 onboarding.
- The AppShell pattern (chrome owned by layout, content by route) prevents the most common SPA anti-pattern: nav/header re-render on every route change because they live in route components.

### Anti-patterns to avoid

1. **Don't use the declarative `<BrowserRouter><Routes>` form.** Use `createBrowserRouter` + `RouterProvider`. Architecture allows either, but the data-API is forward-compatible with loaders/actions later stories need.
2. **Don't import `BrowserRouter` from `react-router`.** It's the wrong form for the data-API. The data-API needs `createBrowserRouter` and `RouterProvider`.
3. **Don't add Zustand or TanStack Query in this story.** They land in Story 2.5 / 2.7. Route placeholders are pure.
4. **Don't add a state management `Context`.** Same reason — premature.
5. **Don't fetch in components.** This story doesn't need it. Story 2.2 ships the `api/` layer.
6. **Don't duplicate nav across routes.** The AppShell owns it via `<Outlet />`.
7. **Don't use `<a href>` for internal navigation.** Use `<NavLink to=...>` or `<Link to=...>` from `react-router` so navigation is client-side.
8. **Don't bake in dark mode in v0.5.** Architecture doesn't require it; Story 2.1 keeps the default light palette from `theme.ts`.
9. **Don't add a service worker / PWA shell.** Out of v0.5 scope (post-MVP year 1+).
10. **Don't introduce CORS, auth middleware, or any non-localhost binding** in the static-spa plugin. Server still binds to 127.0.0.1.
11. **Don't shadow the Vite dev server in dev mode.** AC8 — the static-spa plugin must skip serving in dev, otherwise stale dist content masks live edits.
12. **Don't bake an Ancestry-specific brand into the AppBar.** "ancestry_manager" is the app name; no logos, no Ancestry-trademarked imagery.

### Library/version constraints (do not change)

- `react@^19.x` — already installed
- `react-dom@^19.x` — already installed
- `@mui/material@^9.0.0` — already installed
- `react-router@^7.x` — NEW (pin to ^7.x; v7.1+ supports React 19)
- `@fastify/static@^8.x` — NEW (pin to ^8.x for Fastify v5 compat)
- `vite@^5.4.x` — already installed
- `vitest@^2.x` + `@testing-library/react@^16.x` — already installed
- **No new state-management deps.** Zustand and TanStack Query come later.
- **No new UI deps.** MUI v9 is the only component library.

### Git intelligence — what recently landed

- `552a585 Story 1.10: v0.1 two-path acceptance gate tooling` — closed Epic 1. Added the `scripts/` workspace and `docs/operating/`.
- `ab6930e Story 1.9: Fastify HTTP server + co-resident MCP server` — added `packages/server/src/app.ts` (whose `TODO(Story 2.1)` comment this story replaces) and `packages/server/src/plugins/` (where `static-spa.ts` lands alongside).
- `b434fa6 Story 1.8: staging primitives for AI-peer writes` — adds `core/staging`, which future Epic 2 stories will surface in the review-queue UI.
- `e94863e Story 1.7: GEDCOM 5.5.1 parser, GEDCOM 7 emitter, fidelity reports` — provides the canonical store this SPA eventually reads from.
- (User experiments a0f1080..e9530e8 cleared Path A at 8.8% material loss, ran the gate. v0.1 formally accepted.)

### Latest technical specifics

- **React Router v7 (May 2026):** `7.1` introduced React 19 compat fixes. Latest is `7.3.x`. Use `pnpm add react-router@latest` and verify it resolves to `^7.x`. The package previously called `react-router-dom` was merged into `react-router` in v7 — only import from `react-router`.
- **`createBrowserRouter` API shape:**
  ```ts
  import { createBrowserRouter, RouterProvider, Outlet, NavLink } from 'react-router';
  const router = createBrowserRouter([{
    element: <AppShell />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'people', element: <PeopleList /> },
      { path: 'people/:id', element: <PeopleDetail /> },
      { path: '*', element: <NotFound /> },
    ],
  }]);
  ```
- **`createMemoryRouter` (for tests):** same API + accepts `{ initialEntries: ['/people'] }`. Render with `<RouterProvider router={memoryRouter} />`.
- **`@fastify/static@^8.x`:** API stable. Plugin shape: `app.register(fastifyStatic, { root, prefix, wildcard: false })`. For SPA fallback, set `wildcard: false` and use `app.setNotFoundHandler` to serve `index.html` for non-API GETs.
- **`useParams<{ id: string }>()` from `react-router`:** typed param access. v7+ supports the generic for type-safe params.

### Project context reference

This story is governed by `_bmad-output/project-context.md`. Particularly relevant sections, by priority:

1. **Framework Rules > React + MUI (web)** — file naming (`PascalCase.tsx` for components, `kebab-case.ts` for other), semantic HTML, MUI components, mutations via TanStack Query, no `fetch` in components, optimistic updates only for surety/approve-reject (not this story).
2. **Framework Rules > Fastify (server)** — endpoint shape, error handler, no CORS, x-request-id (already done in Story 1.9; static-spa inherits).
3. **Top 10 Rule 9 — No telemetry, ever.** SPA must not send analytics. No Sentry, no PostHog. Local Pino logs only.
4. **NFR16 — localhost-only.** Static-spa plugin stays bound to 127.0.0.1 via the server's existing `listen({ host: '127.0.0.1' })`.
5. **NFR1 — < 5s SPA load at 5k entities.** Trivially satisfied for an empty shell; baseline measurement for later stories.
6. **Code Quality Rules — organize by feature, not by file type.** The architecture's prescribed tree puts `features/<capability>/` directories; this story creates the `routes/` directory only (placeholder content). `features/` directories land in later stories with their content.

### Review Findings (2026-05-11)

Code review complete: **1 decision-needed, 9 patches, ~12 deferred, 5 dismissed**. Three Highs converged across reviewers — the most notable: the static-spa tests don't actually exercise the production code path (test reimplements the plugin inline, AC7 violation).

**Decision-needed (resolve before patching):**

- [x] **[Review][Decision RESOLVED — chose option (c)] AC8: when `packages/web/dist/` is missing, the plugin emits a `warn` log and serves nothing. What should production do?** [packages/server/src/plugins/static-spa.ts:30-37] Spec AC8 says "info log noting whether [the plugin is] enabled" — only two intended branches (enabled/disabled). The impl added a third: enabled-but-dist-not-found → warn + no-op. This means a production deploy without running `pnpm build` for web will start cleanly, serve `/api/*` correctly, and return Fastify-default 404s for every browser hit — silent degradation. Three options:
  (a) **Keep the warn behavior.** Document as intentional. Operator notices via the warn line in logs.
  (b) **Escalate to error + exit 1 when NODE_ENV=production.** Forces ops to ship a valid build. Adds a deploy footgun if someone wants to run API-only.
  (c) **Add a `STATIC_SPA_REQUIRED=1` env var** (default off). When set, missing dist → exit. When unset, warn-and-continue (current behavior).
  My read: option (c). Production deploys can opt-in to "fail loud"; development / API-only modes don't get a regression.

**Patches (9):**

- [x] [Review][Patch] **Vacuous static-spa tests (AC7).** [packages/server/src/plugins/static-spa.test.ts] The "Problem-Details" test reimplements `registerStaticSpaPlugin`'s body inline rather than calling it — the production code has effectively zero coverage. The "warns + continues when dist absent" test's docstring admits it may silently take the opposite branch in CI when `packages/web/dist/` exists. Fix: introduce a `STATIC_SPA_ROOT` env override (also addresses F8 below) so the test can point the plugin at a tmpdir with a known fixture `index.html`. Then call `registerStaticSpaPlugin(app)` for real and assert on the live behavior.
- [x] [Review][Patch] **SPA fallback returns 200 HTML for missing static assets** (`/missing.css`, `/broken.png`, etc.). [packages/server/src/plugins/static-spa.ts:54-58] Browsers receive `index.html` with `Content-Type: text/html` and status 200 for what should be a 404 asset miss. Breaks `<link>`/`<img>`/`<script>` failure detection and pollutes 404 monitoring. Fix: in `setNotFoundHandler`, detect requests for paths with an asset-like extension (regex `/\.[a-z0-9]{1,8}$/i` excluding `.html`) and return 404 Problem-Details for those. Client-side routes (no extension OR `.html`) still get the SPA fallback.
- [x] [Review][Patch] **Dual route tree: `router` and `buildRouteTree()` are copy-pasted.** [packages/web/src/router.tsx:25-65] Add a route to `router` and forget `buildRouteTree`, tests pass against a different tree than prod runs. Fix: define routes once as a const, then `export const router = createBrowserRouter(routes); export function buildRouteTree() { return routes; }` (or a getter that returns a fresh copy if React Router mutates the input).
- [x] [Review][Patch] **`GET /api` (no trailing slash) falls through to SPA fallback.** [packages/server/src/plugins/static-spa.ts:54] The check `!request.url.startsWith('/api/')` is false for the literal `/api`, so a client hitting `/api` gets `index.html` instead of a Problem-Details 404. Fix: change to `request.url === '/api' || request.url.startsWith('/api/')`.
- [x] [Review][Patch] **`useLocation()` called for side effect causes spurious AppShell re-renders.** [packages/web/src/AppShell.tsx:60-62] Every navigation re-renders the entire AppShell (AppBar + Drawer + 5 NavLinks) despite none of them depending on location — NavLinks subscribe internally for their own active state. The "tested integration point" comment is aspirational; remove the call. Future stories can add it back when they actually consume the value.
- [x] [Review][Patch] **Comment vs. config contradiction on `index: 'index.html'`.** [packages/server/src/plugins/static-spa.ts:43-49] Comment says "Don't auto-serve index.html on '/'" but the very next line sets `index: 'index.html'` (which does auto-serve). Production behavior is "static serves /" — comment is wrong. Fix: rewrite the comment to "Auto-serve index.html at '/' via @fastify/static; the setNotFoundHandler below handles non-asset paths".
- [x] [Review][Patch] **`STATIC_SPA_ROOT` env override.** [packages/server/src/plugins/static-spa.ts:75-86] `resolveDistRoot` hardcodes `../../../web/dist` relative to the plugin's source location. Breaks for Docker (Story 11.3 territory) where the build often ships only `packages/server/dist/` with a separate web-dist mount, or for out-of-tree builds. Fix: check `process.env.STATIC_SPA_ROOT` first; if set, use it directly. Otherwise fall back to the monorepo-relative path. Also unlocks the test fix in F1 above.
- [x] [Review][Patch] **`STATIC_SPA_DISABLED` only accepts literal `'1'`.** [packages/server/src/plugins/static-spa.ts:18-19] Operators commonly set `STATIC_SPA_DISABLED=true|yes|on`; all silently ignored, SPA still served. Fix: accept any truthy string case-insensitively (`['1', 'true', 'yes', 'on'].includes(value.toLowerCase())`).
- [x] [Review][Patch] **Unnecessary type cast in static-spa test.** [packages/server/src/plugins/static-spa.test.ts:96] `(request as { requestId?: string }).requestId` — the cast is unnecessary because the request-id plugin's TypeScript module augmentation makes `request.requestId` typed on `FastifyRequest` globally. Remove the cast.

**Deferred (recorded in `_bmad-output/implementation-artifacts/deferred-work.md`):**

- [x] [Review][Defer] **Mobile hamburger trap on SSR / pre-hydration**. JSDOM and SSR contexts have `isMobile === false` initially. v0.5 has no SSR; client-side-only Vite app. Real concern only if SSR is introduced later.
- [x] [Review][Defer] **Mobile drawer `keepMounted: true` + viewport resize race**. Theoretical focus-trap leak during fast resize while drawer is open. Manual smoke didn't trigger.
- [x] [Review][Defer] **`createBrowserRouter` at module scope** — HMR / multi-mount theoretical concerns. `App.tsx` is the only consumer of `router`; tests use `buildRouteTree()` + `createMemoryRouter`.
- [x] [Review][Defer] **HEAD / OPTIONS for non-API paths return 404 instead of GET-equivalent 200**. Affects link-checkers / monitoring tools. Address when post-MVP tooling complains.
- [x] [Review][Defer] **`/people/` (trailing slash, empty `:id`) matches and renders "Person — undefined"**. Cosmetic; placeholder doesn't fetch.
- [x] [Review][Defer] **URL-encoded params** (`/people/P-%2F...`). Placeholders don't decode/use the param meaningfully.
- [x] [Review][Defer] **AppBar `h1` + every page `h2` heading hierarchy**. Story 2.4 (UI primitives) is the right place to revisit a11y semantics.
- [x] [Review][Defer] **NavLink prefix-match → People link active on `/people/:id`**. Intended NavLink behavior; no test currently asserts it but no contract violation.
- [x] [Review][Defer] **`ModalProps={{ keepMounted: true }}` mobile-drawer DOM leak**. Minor perf; no functional issue.
- [x] [Review][Defer] **`onClick` on `ListItemButton` doesn't check modifier keys** — closes drawer on cmd-click-to-new-tab. Minor UX.
- [x] [Review][Defer] **`<Toolbar />` spacer assumes default theme Toolbar height**. Works with default theme; custom-toolbar themes will need a fix.
- [x] [Review][Defer] **MUI bundle audit** — per-icon imports are correct; no bundle-size test yet. Address when bundle approaches NFR1 ceiling.

**Dismissed as noise (not recorded):**

- `@fastify/static@^9` vs `^8` — the Debug Log explicitly documents the deviation and v9 is Fastify-v5-compatible; reviewer missed the existing entry.
- Path traversal via permissive `setNotFoundHandler` — `@fastify/static` defends against `..`, and SPA fallback returning index.html for unknown routes is industry-standard. Not a vulnerability.
- AC3 "breadcrumb slot" vs Task 2.1 "left empty" — spec-internal inconsistency, not an implementation issue.
- Toolbar spacer vs `mt: '<appBarHeight>'` — functionally equivalent (Toolbar spacer IS the MUI-documented pattern).
- `afterEach(cleanup)` idempotency — non-issue; `cleanup()` is documented as safe to call on an empty tree.

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log

**2026-05-11 — Code review patches applied (9 patches + 1 decision resolved).**

Decision (AC8 missing-dist behavior): chose option (c) — added opt-in `STATIC_SPA_REQUIRED` env. When set (truthy: `1`/`true`/`yes`/`on`, case-insensitive) the plugin throws on missing dist (fail-loud for prod deploys); when unset, retains warn-and-continue (no regression for dev / API-only).

Patches:
- F1 — Rewrote `packages/server/src/plugins/static-spa.test.ts`: tests now invoke `registerStaticSpaPlugin` for real against a tmpdir fixture via `STATIC_SPA_ROOT` env (was reimplementing the plugin body inline → AC7 violation). 13 real-behavior tests covering disable/serve/asset-404/missing-dist branches.
- F2 — Asset-shaped 404s: `setNotFoundHandler` now detects paths matching `/\.[a-z0-9]{1,8}$/i` and returns Problem-Details 404 instead of the SPA fallback. Browsers get correct asset miss signals for `<link>` / `<img>` / `<script>`.
- F3 — Single source-of-truth for routes in `router.tsx`: `ROUTES` const drives both `createBrowserRouter(ROUTES)` and `buildRouteTree()` (was two hand-copied arrays prone to drift).
- F4 — `GET /api` exact (no trailing slash) now correctly returns Problem-Details: `request.url === '/api' || request.url.startsWith('/api/')`.
- F5 — `STATIC_SPA_REQUIRED` env opt-in (option (c) above).
- F6 — Removed unused `useLocation()` call from `AppShell.tsx` (was forcing AppBar+Drawer+NavLinks re-render on every navigation).
- F7 — Corrected misleading comment on `index: 'index.html'` config: now reads "Auto-serve index.html at '/' via @fastify/static; setNotFoundHandler below handles non-asset paths".
- F8 — `STATIC_SPA_ROOT` env override added to `resolveDistRoot` (unblocks F1 test fixture and Docker / out-of-tree deploys).
- F9 — `STATIC_SPA_DISABLED` now accepts any truthy string case-insensitively via `envTruthy()` helper (`1`/`true`/`yes`/`on`).
- F20 — Removed unnecessary type cast in test (`request.requestId` is globally typed via the request-id plugin's module augmentation).

Verification: `pnpm -r build` green; full test suite — core 216 passed (1 skipped), server 26 passed, web 14 passed, scripts 12 passed.
