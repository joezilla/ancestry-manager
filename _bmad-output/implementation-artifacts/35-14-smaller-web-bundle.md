# Story 35.14: Smaller web bundle

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story, lane B worktree ~/src/am-lane-b on branch lane/b from dev 775c34b; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.14 ("Code-split routes, lazy PDF viewer, no source maps in the production image. (C-6)"); architecture-review-2027-01-01.md C-6 (verified and re-measured below); deferred-work.md "Bundle grew 481→592 kB — investigate" (Story 12.x era, closed by this story); docs/ui/ui-rules.md; project-context ("Pages render MUI Skeleton during initial load. No blank pages. No full-page spinners."); previous story 35-13. -->

## Story

As the owner (opening Rootline on a phone as well as on the desktop),
I want the web app to download only the code for the screen I open, with the PDF viewer fetched only when a PDF is shown and no source maps shipped in the image,
so that the first screen appears sooner on slow connections and the image carries no 10 MB of maps nobody reads.

## Scope

**In:** C-6 as verified: route-level code splitting of the screens rendered through the shell's `<Outlet>` (and the auth-free full-page setup screens where it is free), one loading state for a screen whose code is still on the way (MUI Skeleton in the page area, ui-rules tokens, shell stays visible), the PDF viewer (react-pdf + pdfjs-dist + its worker bootstrap + its two CSS files) loaded only when a PDF viewer mounts, production source maps off (opt-in for debugging). Deferred-work "Bundle grew 481→592 kB" closes here.

**Out (recorded, not done here):** the tree screen (the landing page `/tree` is rendered by the shell itself and kept mounted; it stays in the main chunk on purpose: splitting it would only delay the first screen); manual vendor chunking (`codeSplitting` groups) — rolldown's automatic shared chunks are enough and keep the config simple; splitting MUI itself (used by the shell); Markdown/annotorious (they follow the screens that use them; whatever the shell needs stays); preloading chunks on hover; a bundle-size CI gate (could come with 35.16). No server, core, schema, route, MCP or dependency change.

## Evidence (measured at 775c34b, `vite build --outDir <tmp> --emptyOutDir`, gzip -9)

| File | Raw | Gzip |
|---|---|---|
| `index-*.js` (the one app chunk) | 2,277,531 B (2.27 MB) | 656,723 B |
| `index-*.js.map` | 10,308,679 B | — |
| `pdf.worker.min-*.mjs` (only fetched by pdfjs when a PDF opens) | 1,369,805 B | 398,907 B |
| `index-*.css` | 55,017 B | 10,770 B |
| `__vite-browser-external-*.js` | 153 B | 196 B |

Main chunk composition by source size (from the map's `sourcesContent`, pre-minification): app code ~2.2 MB, `@mui/material` 1.19 MB, `react-dom` 620 KB, **`pdfjs-dist` 614 KB**, `react-router` 370 KB, `@annotorious/annotorious` 195 KB, `@tanstack/query-core` 164 KB, `@mui/system` 134 KB, the micromark/mdast/unified Markdown stack ~500 KB, `@popperjs/core` 67 KB, **`react-pdf` 59 KB**.

Why it is all in one chunk:
- `packages/web/src/router.tsx` imports all ~40 route components eagerly (no `lazy`).
- `packages/web/src/main.tsx:12` imports `features/attachments/pdf-worker.ts`, which imports `react-pdf` (and with it pdfjs-dist) at boot.
- `features/attachments/index.ts` (the barrel) re-exports `PDFViewer`, so every screen importing anything from `../attachments` (SourceView, ArtifactView, GalleryTab, FactMedia, SourceReader, source-scans, use-evidence-image) pulls react-pdf statically even with the boot import gone. `AttachmentSlot → AttachmentPDFViewer → PDFViewer` and `SourceUploadModal → PDFViewer` do too.
- `vite.config.ts` `build.sourcemap: true` emits a 10 MB map into `dist/`, which the Docker image copies (`docker/Dockerfile` runs `pnpm -r build` and keeps `packages/web/dist`).

## Acceptance Criteria

1. **Route screens load on demand.** Every element route inside the shell (`router.tsx` children of `<AuthGate>`) whose component is a screen (people, sources, places, artifacts, review queue and its detail/branch pages, todos, quality, albums, photos, history, collections, inbox, disambiguation, export, search, smart groups, categories, settings and its users/tokens/server pages, maintenance, not found, the "later" placeholder) is a `React.lazy` component. Route paths, nesting, `RequireCap`/`AuthOnly` wrappers and the `buildRouteTree()` export stay the same (still the single source of truth). The auth screens (`login`, `setup`, `account/password`) and `setup/server` stay eager (outside the shell; small; first paint in auth mode). The tree stays eager (see Scope).
2. **One loading state.** `ui/RouteFallback.tsx` is the Suspense fallback around the shell's `<Outlet>`: MUI `Skeleton`s shaped like a page (title row + a few rows), `role="status"` with an accessible label "Loading…", tokens only (no hex, no px outside the spacing the theme gives), no full-page spinner; it appears only after a short delay (~150 ms, CSS animation delay, reduced-motion safe) so fast loads don't flicker. The shell (header, tabs, sub-navigation, banners) stays visible while a screen loads. Works at 360 px. The Suspense boundary sits inside the existing `ErrorBoundary`, so a chunk that fails to load (e.g. after a deploy) shows the existing error fallback, not a blank page.
3. **No flash on navigation.** React Router navigations are transitions, so moving between screens keeps the old screen visible until the new one's code has arrived (no skeleton flash once a screen is shown); only a cold start on a not-yet-loaded screen (deep link, reload) shows the fallback. No flash of unstyled content: the global CSS (tokens, dark palette, shell, tree) stays in the entry; a lazy screen's CSS arrives with its chunk before it renders (Vite's preload of the chunk's CSS).
4. **Lazy PDF viewer.** react-pdf, pdfjs-dist, the worker bootstrap and react-pdf's TextLayer/AnnotationLayer CSS are in a chunk fetched only when a PDF viewer mounts: `main.tsx` no longer imports `pdf-worker`; the PDF implementation module imports it; `features/attachments/LazyPDFViewer.tsx` (same props as `PDFViewer`) wraps `React.lazy` + `Suspense` with a fallback the size of the viewer (Skeleton, `data-testid="pdf-viewer-loading"`); `AttachmentPDFViewer` and `SourceUploadModal` use it; the barrel exports the lazy one (no static path from the barrel to react-pdf). The viewer looks and behaves the same once loaded (deep-linked page, zoom, fit-width, max height).
5. **No source maps in the production image.** `build.sourcemap` is off by default; `ROOTLINE_SOURCEMAP=1 vite build` turns them on for debugging (documented in the config comment). The Docker build therefore ships no `.map` files.
6. **Smaller.** Measured the same way as Evidence: the main entry chunk is at most half of today's 2.27 MB raw (target; record the real number), the pdfjs/react-pdf code is not in it, and there are no `.map` files. Before/after table (raw + gzip, main chunk, the largest lazy chunks, total JS) recorded in the Completion Notes. The >500 kB warning may remain for the entry if MUI + React + router + tree alone exceed it (recorded, not hidden by raising the limit).
7. **Deep links and Back still work.** Playwright: a cold deep link to a lazy screen (e.g. `/people/<id>`, `/sources`, `/review-queue?status=…`, `/history`) renders the screen, a screen → screen → Back → Forward sequence restores each screen and its URL state, and a source with a PDF attachment still shows the PDF viewer. At 390 px and 1280 px. Temporary spec deleted, or kept if it adds lasting coverage.
8. **Nothing else changes.** Every screen shows what it showed before. Existing unit tests pass with at most `getBy` → `findBy` (await the lazy screen) changes; existing e2e pass.
9. **Verification.** `pnpm -s build`, `pnpm -s typecheck` (exit 0), `pnpm lint` (0 errors), `npx vitest --run --maxWorkers=2`, full Playwright on `E2E_PORT=3995` (whole suite rerun after the last change). Measurement builds go to a temp `--outDir` (never the main checkout's `dist`, where the owner's `vite build --watch` runs).

## Tasks / Subtasks

- [x] T1 Baseline measurement (Evidence) (AC6).
- [x] T2 `ui/RouteFallback.tsx` + unit test; Suspense around the shell's `<Outlet>` inside its ErrorBoundary (AC2, AC3).
- [x] T3 `router.tsx`: `lazy()` for the screens in AC1; keep paths/wrappers; keep `buildRouteTree()` (AC1).
- [x] T4 PDF: move the worker bootstrap into the PDF module path, `LazyPDFViewer`, barrel, callers; drop the import from `main.tsx` (AC4).
- [x] T5 `vite.config.ts` sourcemap opt-in (AC5).
- [x] T6 Fix unit tests that render lazy screens synchronously (AC8).
- [x] T7 Playwright: deep links, Back/Forward, PDF viewer, 390/1280 (AC7).
- [x] T8 After measurement + full verification (AC6, AC9); close the deferred-work bundle item.

### Review Findings

Code review 2027-01-01 (commit 311f3d6; Blind Hunter 14, Edge Case Hunter 10, Acceptance Auditor 9 → 15 patch, 2 defer, 6 dismissed after dedup and checks against the code). Would-be decisions resolved by the priorities (no screen breaks or loses behaviour > same content > first-download win > ui-rules > run.sh/Docker):

- [x] [Review][Patch] A screen's chunk that fails to load (an open tab after a rebuild: the old hash answers 404 problem+json, `static-spa.ts`) broke that screen until a manual reload (`React.lazy` keeps the rejection) [router.tsx, new lazy-screen.ts] — `lazyScreen()` reloads the page once (the URL is already the target's), guarded by a sessionStorage stamp (30 s) and skipped offline, so no reload loop; a second failure goes to the shell's ErrorBoundary as before. Decision: reload rather than a "new version" notice — the user asked for that screen and the reload opens it. (blind+edge+auditor)
- [x] [Review][Patch] The PDF viewer's chunk failing took down the whole screen, including an open SourceUploadModal with its typed data [LazyPDFViewer.tsx] — local ErrorBoundary: "The PDF viewer couldn't load." with Try again (a fresh `lazy`) and, for URL files, "Open the file". (edge+auditor)
- [x] [Review][Patch] Leaving the tree for a screen not loaded yet flashed the skeleton (the page section, with its Suspense, was mounted fresh, and a new boundary shows its fallback even in a transition), against AC3 [shell/RootlineShell.tsx] — the page section stays mounted, `hidden` on the tree (banners/notice/subnav still only off the tree), so the tree stays until the screen is ready. (edge)
- [x] [Review][Patch] `router.test.tsx` passed the 10 s timeout as a 4th argument (`findByRole(role, opts, undefined, LAZY)`), so it waited 1 s [router.test.tsx] — 3-argument form. (blind+edge)
- [x] [Review][Patch] Other tests waiting on lazy content kept the 1 s default [server-setup.test.tsx (`/settings/server`), wiring.test.tsx (the viewer)] — 10 s waits. (edge)
- [x] [Review][Patch] Guards too narrow: `sideEffects` unpinned (the entry shrink depends on it), a bare `import './x'` of a non-CSS module would be dropped from production only, router check single-line only, PDFViewer check on three files [bundle-split.test.ts] — pins the `sideEffects` list; fails on any side-effect-only import that is neither CSS nor listed; multi-line router imports; no module but the router imports a route module; no value import of `*/PDFViewer` anywhere in src; react-pdf/pdfjs imported only by PDFViewer and pdf-worker. Mutation-checked. (blind+edge+auditor)
- [x] [Review][Patch] AC4's CSS clause not met and not recorded: react-pdf's two stylesheets stay in the one entry stylesheet (`cssCodeSplit: false`) [LazyPDFViewer.tsx comment; Completion Notes] — recorded as a deviation (as before the story, ~1 kB gz); the comment no longer claims they load with the viewer. (auditor+blind)
- [x] [Review][Patch] "cascade order exactly as before" was not true [vite.config.ts comment; Completion Notes] — rule-by-rule diff of the before/after stylesheets: same 492 rules; only ui/markdown.css and react-pdf's CSS moved after the entry's own; no equal-specificity rule that can match the same element changes winner, dark.css (variables on `html.dark`) unaffected. Comment and notes corrected. (blind+edge)
- [x] [Review][Patch] RouteFallback used raw px (AC2) [ui/RouteFallback.tsx] — `--space-*` tokens; test checks no px in its inline sizes. (auditor)
- [x] [Review][Patch] The PDF placeholder dropped `data-attachment-id` (AC4 "same props") [LazyPDFViewer.tsx] — forwarded to the placeholder and the error slot. (auditor)
- [x] [Review][Patch] AC7 e2e weaker than asked: only synthetic pushState navigations, the real-click test skipped at phone widths, URL state checked only in the address bar [e2e/code-split.spec.ts] — a real click from the tree at every width (tab, or the menu drawer below 900 px) with no skeleton and the screen's chunk fetched on demand; a cold /tree fetches no screen chunk; the restored `?status=rejected` is checked on the filter chip. (auditor+blind)
- [x] [Review][Patch] 360 px not checked for the loading states [e2e/code-split.spec.ts] — the screen's and the viewer's chunks are held back: skeleton inside the shell, no sideways scroll, at 360 px on the phone project. (auditor)
- [x] [Review][Patch] "No PDF viewer here" assertions passed vacuously with a lazy viewer [AttachmentSlot.test.tsx, AttachmentPDFViewer.test.tsx] — also assert no `pdf-viewer-loading`. (edge)
- [x] [Review][Patch] Source-map check read one marker in one file [e2e/code-split.spec.ts] — the `.map` of the entry and of a screen chunk answer 404. (blind)
- [x] [Review][Patch] run.sh losing source maps was noted only in the story [CLAUDE.md] — one line under Commands. (auditor)
- [x] [Review][Defer] No pending feedback while a chunk downloads (old screen stays interactive) — needs a UI decision; deferred-work.md. (blind+edge)
- [x] [Review][Defer] No prefetch of likely next screens — out of Scope; deferred-work.md. (blind)
- Dismissed (6): other pdfjs users needing the worker (none: only PDFViewer and pdf-worker import react-pdf/pdfjs, now pinned); non-transition navigations showing the skeleton (`<Navigate>`, `useUrlState`, `useAppNavigate` all go through the router's `startTransition`; the one `flushSync` wraps a setState, not a navigation); `?branch=` switching before the screen (a branch change remounts the app under its own QueryClientProvider, `main.tsx`, so screen and branch change together); skeleton height for string `maxHeight` (the viewer's own placeholder uses the same formula; the one caller passes 360); barrel keeps the name `PDFViewer` (AC4 asks for it); `ROOTLINE_SOURCEMAP` accepting only `1` (documented value).

## Dev Notes

### Current state (read before changing)

- `src/router.tsx` — `ROUTES` constant is the single route tree; `router = createBrowserRouter(ROUTES)`; `router.subscribe` keeps the branch store in step; `buildRouteTree()` is the test export (used by `router.test.tsx`, `auth/auth-ui*.test.tsx`, `shell/RootlineShell.test.tsx`, `shell/local-mode-header.test.tsx`, `features/server/server-setup.test.tsx`). Mixed default and named exports: for named ones use `lazy(() => import('…').then((m) => ({ default: m.TodosPage })))`.
- `src/shell/RootlineShell.tsx` ~l.475 — `<ErrorBoundary resetKey={location.pathname}> <BranchBanner/> <SyncBanner/> <Outlet/> <LiveChangeNotice/> </ErrorBoundary>`; the tree screen is rendered by the shell, kept mounted (`treeVisited`). Put `<Suspense fallback={<RouteFallback/>}>` around `<Outlet/>` only (banners stay).
- React Router 7 (`createBrowserRouter`) wraps navigation state updates in `React.startTransition` by default, so a lazy component suspending during a navigation keeps the previous UI (React does not re-show an already revealed boundary's fallback in a transition). The first render is not a transition → fallback on a cold deep link. Chose `React.lazy` over the route object's `lazy` property: route `lazy` on initial load makes the router wait with no shell (HydrateFallback) — a visible blank; `React.lazy` keeps the shell up and changes no route objects.
- `src/main.tsx:12` — `import './features/attachments/pdf-worker'` (side effect: sets `pdfjs.GlobalWorkerOptions.workerSrc`). Its test `pdf-worker.test.ts` imports the module directly (unchanged).
- `features/attachments/PDFViewer.tsx` — the real viewer (imports `react-pdf` and its two CSS files). Keep it as the implementation (its test stays); add `import './pdf-worker'` at its top so the worker is configured before any `<Document>` mounts, in the same chunk.
- Tests that render PDFs through SourceView/ArtifactView/AttachmentSlot (`wiring.test.tsx`, `AttachmentSlot.test.tsx`, `ArtifactView.attachments.test.tsx`, `AttachmentPDFViewer.test.tsx`) mock `react-pdf`; with the lazy viewer they must await `findByTestId('pdf-viewer')` (vi.mock applies to dynamic imports too).

### Guardrails

- No new dependencies (no visualizer plugin; measure with the map's `sourcesContent` or file sizes).
- ui-rules: tokens and Material Symbols only; works from 360 px; no route/URL-state change (`useUrlState` untouched).
- project-context: "Pages render MUI Skeleton during initial load. No blank pages. No full-page spinners."
- Never build into `packages/web/dist` of the main checkout; the worktree's own `pnpm -s build` is fine.
- Privacy: invented names in tests.

### Testing

- Unit: `RouteFallback` (status role, label); `LazyPDFViewer` renders the viewer after load; router tests await screens.
- Playwright (`packages/web/e2e/`, `E2E_PORT=3995`, scratch data from the harness).
- Known flakes: blob-maintenance "the delete waits for an upload holding the gate"; TreeExplorer "re-centring … Back returns" — rerun alone.

### Previous story (35.13) intelligence

- Playwright locators that match text can start matching new elements — prefer exact matches.
- Run the whole Playwright suite after the last change; 4 projects (390/600/768/1280).
- Lint has 4 known `no-console` warnings; 0 errors is the bar.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.14]
- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md#C-6 Bundle]
- [Source: _bmad-output/implementation-artifacts/deferred-work.md — "Bundle grew 481→592 kB"]
- [Source: docs/ui/ui-rules.md; _bmad-output/project-context.md l.137]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-dev-story, lane B worktree.

### Debug Log References

- Measurements: `vite build --outDir /Users/mreppot/.claude/jobs/4c65cd23/tmp/{before,after,after2,after3,final} --emptyOutDir` (never the main checkout's dist); sizes with `wc -c` and `gzip -9c | wc -c`; composition from the map's `sourcesContent` (`ROOTLINE_SOURCEMAP=1` for the analysis builds).

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created
- **Routes (AC1):** `router.tsx` — every screen inside the shell is `React.lazy` (named exports via `.then((m) => ({ default: m.X }))`); paths, wrappers and `buildRouteTree()` unchanged. Auth screens and `setup/server` eager; tree eager (shell-rendered landing page).
- **Loading state (AC2, AC3):** `ui/RouteFallback.tsx` (Skeleton title + rows, `role="status"` "Loading…", fades in after 150 ms) inside `<Suspense>` around the shell's `<Outlet>`, inside its `ErrorBoundary`; banners stay outside it. Navigations are transitions (React Router 7), so the old screen stays until the new code arrives — Playwright checks that the skeleton never appears on in-app navigation.
- **Barrel tree-shaking (beyond the story text, same goal):** after the lazy routes the entry was still 1.11 MB because the `ui/` and `features/*` barrels imported from eager code (e.g. the shell's `../ui`, `../features/smart-groups`) kept whole screens' modules (Markdown stack, smart-group views…) in it. Declared `"sideEffects": ["*.css", "./src/main.tsx", "./src/features/attachments/pdf-worker.ts"]` in `packages/web/package.json` so Rolldown drops unused barrel re-exports: entry 1.11 MB → 0.87 MB. Checked: the only module-level side effects outside `main.tsx` are in modules imported for their values (`router.tsx` subscribe, `query-client.ts`, the toast and selection stores' `onUserReset`), and `pdf-worker.ts` is listed.
- **CSS (AC3) — conservative choice:** `build.cssCodeSplit: false`. JS is split, CSS stays one 55 kB (11 kB gz) stylesheet in the entry, so no screen can render before its CSS (split CSS would also be appended after Emotion's styles). Review correction: the order is not exactly as before — ui/markdown.css and react-pdf's two stylesheets, now reached only from lazy chunks, come after the entry's own; a rule-by-rule diff found no rule whose winner changes. **AC4 deviation (recorded at review):** react-pdf's TextLayer/AnnotationLayer CSS therefore stays in the one entry stylesheet (as before the story, ~1 kB gz), not in the PDF chunk.
- **PDF (AC4):** `main.tsx` no longer imports `pdf-worker`; `PDFViewer.tsx` imports it; `LazyPDFViewer.tsx` (same props, Skeleton `pdf-viewer-loading` the viewer's height) is used by `AttachmentPDFViewer`, `SourceUploadModal` and exported by the barrel under the old name `PDFViewer`. react-pdf + pdfjs + their CSS: `PDFViewer-*.js` 344 kB, fetched only when a PDF shows (Playwright checks both ways).
- **Source maps (AC5):** `build.sourcemap: process.env.ROOTLINE_SOURCEMAP === '1'`. Default builds (Docker, CI, run.sh) emit no `.map`; Playwright checks the served entry has no `sourceMappingURL`. Note for the owner: the run.sh watch build loses maps too; set `ROOTLINE_SOURCEMAP=1` to get them back.
- **Sizes (AC6)** — same method, gzip -9:

| | Before (775c34b) | After |
|---|---|---|
| Entry `index-*.js` | 2,277,531 B / 656,723 gz | **867,089 B / 266,002 gz** (38 % raw, 41 % gz) |
| Largest lazy chunks | — | PDFViewer 344,192 / 100,975; Markdown 164,219 / 48,264; people-detail 139,870 / 38,203; sources-detail 126,753 / 38,624; HistoryPage 49,156 / 14,072 |
| All JS (excl. pdf worker) | 2,277,684 / 656,919 (2 files) | 2,313,477 / 729,160 (95 files) |
| pdf.worker (unchanged, on demand) | 1,369,805 / 398,907 | same |
| CSS | 55,017 / 10,770 | 55,029 / 10,842 (one file) |
| Source maps | 10,308,979 B | none |
| `dist/` on disk | 13.7 MB | 3.9 MB |

  Total JS is ~1.6 % larger raw / ~11 % gz (per-chunk overhead, smaller gzip windows), but a first load of `/tree` downloads 266 kB gz instead of 657 kB. The >500 kB warning remains for the entry (MUI + React + router + tree + shell); not hidden by raising the limit.
- **Tests (AC7, AC8):** `router.test.tsx` awaits lazy screens (`findBy` / `waitFor`, 10 s timeout on a loaded machine) — no other test needed changes. New: `ui/RouteFallback.test.tsx`, `features/attachments/LazyPDFViewer.test.tsx`, `bundle-split.test.ts` (static guards: no screen import in the router, nothing loads react-pdf at boot), `e2e/code-split.spec.ts` (kept: cold deep link loads only its screen and no PDF code; push/Back/Forward restores screens and URL state with no skeleton flash; sub-page link; a source with a PDF attachment (invented, generated PDF) shows the viewer and fetches its chunk; no source maps) — 20/20 across 390/600/768/1280.
- **Recorded, not done:** stale chunks after a deploy (an open tab requesting an old hash) end in the existing ErrorBoundary fallback; an automatic reload on `vite:preloadError` could come later (risk of reload loops offline). Manual vendor chunking and preloading on hover not done (Scope).
- Sprint status went backlog → in-progress (skipped the ready-for-dev write since dev started at once) → review.
- **Code review (2027-01-01), 15 patches:** `lazy-screen.ts` — a screen chunk that fails to load (old tab after a rebuild) reloads the page once (sessionStorage guard, not offline), then falls to the ErrorBoundary; `LazyPDFViewer` — local error slot with Try again / Open the file, forwards `data-attachment-id`; the shell keeps its page section (and Suspense) mounted, hidden on the tree, so leaving the tree never flashes the skeleton; `RouteFallback` on spacing tokens; guards in `bundle-split.test.ts` (sideEffects pinned, side-effect-only imports, multi-line imports, all of src for PDFViewer/react-pdf/route modules); router test timeouts fixed (the 10 s was a 4th argument); e2e: real click from the tree at every width, stale-chunk reload, skeleton and PDF placeholder at 360 px with the chunk held back, rendered URL state, `.map` 404s; CLAUDE.md notes the source-map switch. 2 deferred (pending indicator, prefetch), 6 dismissed (see Review Findings).
- **Sizes after review** (same method): entry `index-*.js` 867,652 B / 266,285 gz (+563 B for the reload wrapper and the shell change); PDFViewer 344,192 / 100,961; all JS excl. worker 2,314,589 / 729,739 (94 files); CSS 55,029 / 10,842; no `.map`; `dist/` 3.8 MB.

### File List

- added: `_bmad-output/implementation-artifacts/35-14-smaller-web-bundle.md`
- modified: `_bmad-output/implementation-artifacts/deferred-work.md` (bundle item closed)
- modified: `packages/web/package.json` (`sideEffects`)
- modified: `packages/web/vite.config.ts`
- modified: `packages/web/src/main.tsx`
- modified: `packages/web/src/router.tsx`
- modified: `packages/web/src/router.test.tsx`
- modified: `packages/web/src/shell/RootlineShell.tsx`
- added: `packages/web/src/ui/RouteFallback.tsx`, `packages/web/src/ui/RouteFallback.test.tsx`
- added: `packages/web/src/features/attachments/LazyPDFViewer.tsx`, `packages/web/src/features/attachments/LazyPDFViewer.test.tsx`
- modified: `packages/web/src/features/attachments/PDFViewer.tsx`, `AttachmentPDFViewer.tsx`, `index.ts`, `pdf-worker.ts`
- modified: `packages/web/src/features/person/modals/SourceUploadModal.tsx`
- added: `packages/web/src/bundle-split.test.ts`
- added: `packages/web/e2e/code-split.spec.ts`
- review: added `packages/web/src/lazy-screen.ts`, `packages/web/src/lazy-screen.test.tsx`, `packages/web/src/features/attachments/LazyPDFViewer.error.test.tsx`
- review: modified `packages/web/src/router.tsx`, `router.test.tsx`, `shell/RootlineShell.tsx`, `shell/RootlineShell.test.tsx`, `ui/RouteFallback.tsx`, `ui/RouteFallback.test.tsx`, `features/attachments/LazyPDFViewer.tsx`, `LazyPDFViewer.test.tsx`, `AttachmentSlot.test.tsx`, `AttachmentPDFViewer.test.tsx`, `wiring.test.tsx`, `features/server/server-setup.test.tsx`, `bundle-split.test.ts`, `packages/web/e2e/code-split.spec.ts`, `packages/web/vite.config.ts` (comment), `CLAUDE.md` (source-map note), `_bmad-output/implementation-artifacts/deferred-work.md` (2 items)

### Verification

- `pnpm -s build` exit 0 (no `.map` in `packages/web/dist`); `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors, 4 warnings (the known `no-console` ones).
- `npx vitest --run --maxWorkers=2`: 493 files passed, 2 skipped; 4617 tests passed, 39 skipped, 0 failed.
- Full Playwright, `E2E_PORT=3995`, after the last change: 217 passed, 3 skipped, 0 failed (4.0 min), including the new `code-split.spec.ts` 20/20.
- After code review: `pnpm -s build` exit 0 (no `.map`); `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors, 4 warnings (known `no-console`); `npx vitest --run --maxWorkers=2`: 494 files passed, 2 skipped, 1 failed (the known blob-maintenance "the delete waits for an upload holding the gate" flake; 18/18 alone) — 4627 tests passed, 39 skipped; full Playwright `E2E_PORT=3995` after the last change: 229 passed, 3 skipped, 0 failed (4.0 min), `code-split.spec.ts` 32/32.

## Change Log

- 2027-01-01: Story 35.14 implemented — lazy routes with a Skeleton fallback, lazy PDF viewer, barrel tree-shaking via `sideEffects`, one stylesheet, source maps opt-in; entry 2.28 MB → 0.87 MB.
- 2027-01-01: Code review: 15 patches applied, 2 deferred, 6 dismissed. Status → done.
