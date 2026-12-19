# Story 18.5: Explorer UI and `/tree` Route

Status: review

## Story

**As** the user, **I want** the explorer page itself, **so that** I can work in the view the design describes.

## Context

Implemented directly from `docs/design/rootline-app/TREE_VIEW_V4_SPEC.md` at the user's request (2026-12-18), without the create-story pipeline; this file records what was built. Acceptance criteria: see `_bmad-output/planning-artifacts/epics.md` → Epic 18.

## Tasks / Subtasks

- [x] Port `TreeExplorerV4`, `Handle4`, `QuickView4`, `Search4`, `useV4Animated` and the kit `Button`/`IconButton` (TreeExplorer.tsx, parts.tsx, primitives.tsx)
- [x] Data hooks (use-tree-data.ts) + API client (api/tree.ts)
- [x] Reference files copied into `design/ui_kits/web/` (spec, JSX, CSS); `tree-v4.css` and `design/assets` aliased in vite + vitest configs; app.css btn/ib/toast rules copied scoped to `.x4-shell` (tree-v4-kit.css) plus the missing `btn-sm`
- [x] `/tree` route outside AppShell (`?person=`, `?view=`); "Tree" nav item; Family tab "Open in tree"
- [x] Tests: TreeExplorer.test.tsx (13) against a fake server serving the sample data; FamilyTab navigation test; placeholder test removed

## Dev Notes

- Full-window page outside AppShell, like the prototype: it has its own top bar and side panel, so nesting would stack two of each.
- Real-data differences from the prototype: graph loads async (handles appear once a person's relatives are loaded; previous graph kept while widening); search also queries server FTS; a jump to an unloaded person waits for their neighborhood; "Open profile" links to `/people/:id`; icon ligatures are aria-hidden so button names read correctly.
- Browser smoke test on a generated demo repo (prototype sample families as real Person files): render, quick-view parent-set switch, save → git commit, reopen; no console errors.

### Follow-up fixes (2026-12-18, user feedback)

- Opening with nobody selected now starts from the tree's central person (lineage anchor, else first person by id: the GEDCOM home person) instead of the most recent saved view.
- Search: picking a result did nothing in Safari/Firefox (they don't focus buttons on click, so the input's blur closed the list before the click landed): the list now prevents mousedown default. Added arrow-key selection (combobox/listbox ARIA), Enter before server results arrive picks the first result when they do, and server hits are shown given-name first.
- Note for local testing: the running server registers static-file routes at start-up (`@fastify/static`, `wildcard: false`), so after rebuilding the web bundle the server must be restarted or the new hashed assets 404 (blank page).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Verification at completion (Node 24.24.0): full suite 2482 passed / 3 skipped, typecheck and build clean, lint at the pre-existing 98-problem baseline (no new problems), `pnpm audit` clean.

### File List

- packages/web/src/features/tree/TreeExplorer.tsx (new)
- packages/web/src/features/tree/TreeExplorer.test.tsx (new)
- packages/web/src/features/tree/parts.tsx (new)
- packages/web/src/features/tree/primitives.tsx (new)
- packages/web/src/features/tree/use-tree-data.ts (new)
- packages/web/src/features/tree/tree-v4-kit.css (new)
- packages/web/src/api/tree.ts (new)
- packages/web/src/routes/tree.tsx
- packages/web/src/router.tsx
- packages/web/src/AppShell.tsx
- packages/web/src/routes/placeholders.test.tsx
- packages/web/src/features/person/FamilyTab.tsx
- packages/web/src/features/person/FamilyTab.test.tsx
- packages/web/vite.config.ts
- packages/web/vitest.config.ts
- docs/design/rootline-app/TREE_VIEW_V4_SPEC.md (new)
- docs/design/rootline-app/TreeExplorer-v4.jsx (new)
- docs/design/rootline-app/tree-v4.css (new)
