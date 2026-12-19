# Story 19.1: App Shell — Header, Section Tabs, Routes, Global Search

Status: review

## Story

**As** the user, **I want** one header with section tabs and a global search on every page, **so that** I move between Tree, Sources and the other sections without losing my place.

## Context

Implemented directly from `docs/design/rootline-app/APP_SHELL.md` (+ `AppShell.jsx`, `shell.css`) and the approved `PLAN.md` §1 on 2026-12-19. The user asked for "just the header and nav" this round. Acceptance criteria: `_bmad-output/planning-artifacts/epics.md` → Epic 19 → Story 19.1.

## Tasks / Subtasks

- [x] `RootlineShell` layout route (header, tablist, global search, Share stub, bell → review queue, user menu), `shell.css` aliased from `docs/design/rootline-app/` (tokens only), app-only rules in `shell-app.css`
- [x] Routes: `/` → `/tree`; `/tree`, `/tree/:personId`, `/tree/views/:viewId`; `/timeline`, `/places`, `/collaborators` placeholders; all existing pages inside the shell; Dashboard route retired; MUI `AppShell` removed
- [x] Tree explorer `embedded` mode (no logo/search, 52 px toolbar), mounted once and hidden across tabs; reads `/tree/:personId` and `/tree/views/:viewId` (legacy `?person=`/`?view=` still read) and mirrors its center / open view into the URL (replace)
- [x] Tabs return to where each section was left; ← → move between tabs (roving tabindex, wrapping); ⌘K / Ctrl+K focuses search (existing `useSearchKeyboard`)
- [x] Global search: up to five people from the server FTS → `/tree/:personId`; last option searches everything (`/search?q=`) until the Sources library exists
- [x] Shared kit: `src/ui-kit/kit.css` (btn/ib/toast/avatar copied from app.css, scoped with `:where(.sh-app, .x4-shell)`) and `src/ui-kit/primitives.tsx`
- [x] Single source for the v4 tree design: old copies in `design/ui_kits/web/` removed; alias and references point at `docs/design/rootline-app/`
- [x] Tests: `shell/RootlineShell.test.tsx` (22), router tests updated, tree tests updated for path routes

## Dev Notes

- Real routes instead of the spec's hash routes (user's brief). Screens keep state by staying mounted (the prototype's `visited` + `hidden`), while the URL stays the source of truth.
- Smart Group and Category sidebar components are no longer mounted (spec: no app-wide sidebar) but kept in the codebase for the screens they may move into; their pages stay reachable from the user menu.
- People search in the header uses the existing FTS until Story 19.2 adds spelling-variant normalization.
- Local testing note: the running server registers static-file routes at start-up, so restart it after rebuilding the web bundle.

### Follow-up: page reachability (2026-12-19, user request)

Audit of every route vs. every entry point after the shell replaced the drawer: Inbox, People list, Artifacts list, Export, Smart groups, Categories and Settings were reachable only from the avatar menu; the Dashboard's "recently edited" list was gone entirely; `import`, `import-reports-detail` and `backup` placeholders were never routed (unchanged). Changes:

- Section sub-navigation row on section pages: Tree → Explorer | People; Sources → Sources | Artifacts (not on the tree explorer, which has its own toolbar). The Sources tab returns to the Sources-section page last used; the Tree tab always returns to the explorer.
- Header: Inbox button; the bell shows the number of proposed staged writes (refreshes every minute).
- Global search with nothing typed: saved searches (5), recently edited records (5, routable types only) and Browse links (all saved searches, categories): the old sidebars' and Dashboard's quick access, moved where the spec puts it.
- User menu grouped: Browse / Work / Data / App; "Smart groups" labelled "Saved searches".
- Removed the now-unused Dashboard feature (`RecentEdits`, `useRecentEdits`); `formatRelativeTime` moved to `ui/` (used by notes, staged-writes banner and sources list).
- Tests: shell tests 26 (bell badge, Inbox, grouped menu, sub-navigation, Sources tab memory, empty-search quick links).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Full suite 2509 passed / 3 skipped (Node 24), typecheck and build clean, lint at the 98-problem baseline, audit clean. Browser check on a copy of the user's archive: shell on `/tree/<home person>`, Sources tab renders the existing list inside the shell, ⌘K → search → Enter opened Tree on the person.

### File List

- packages/web/src/shell/RootlineShell.tsx (new), RootlineShell.test.tsx (new), ShellSearch.tsx (new), LaterPage.tsx (new), sections.ts (new), shell-app.css (new)
- packages/web/src/ui-kit/kit.css (new), packages/web/src/ui-kit/primitives.tsx (moved from features/tree)
- packages/web/src/router.tsx, packages/web/src/router.test.tsx, packages/web/vite.config.ts, packages/web/vitest.config.ts
- packages/web/src/features/tree/TreeExplorer.tsx, TreeExplorer.test.tsx, parts.tsx, tree-v4-kit.css
- removed: packages/web/src/AppShell.tsx, AppShell.test.tsx, routes/dashboard.tsx, routes/tree.tsx, design/ui_kits/web/{tree-v4.css, TreeExplorer-v4.jsx, TREE_VIEW_V4_SPEC.md}
