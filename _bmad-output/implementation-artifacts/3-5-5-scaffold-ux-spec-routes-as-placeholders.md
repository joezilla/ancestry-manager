# Story 3.5.5: Scaffold UX-Spec Routes as Placeholders

Status: done

## Story

**As** the developer-user,
**I want** `/tree`, `/import`, `/import/reports/:date`, `/backup`, `/disambiguation/:slug`, and `/settings` added to the SPA router as placeholder pages,
**So that** Epics 5, 7, 9, 10 land features into routes that already exist rather than each epic also touching `router.tsx`.

## Acceptance Criteria

**AC1 — Six new routes are registered in `router.tsx`.** The `ROUTES` array in `packages/web/src/router.tsx` adds entries for `/tree`, `/import`, `/import/reports/:date`, `/backup`, `/disambiguation/:slug`, `/settings`, each pointing to a new placeholder route file under `packages/web/src/routes/`.

**AC2 — Each placeholder route is a minimal component.** Each new file under `packages/web/src/routes/` is a small functional component matching the pattern of the existing `inbox.tsx` / `review-queue.tsx` placeholders: a page title (MUI `<Typography variant="h4" component="h2">`), a one-line description, and a JSDoc comment naming the owning epic + story. Example shape:

```tsx
import { Typography } from '@mui/material';

/**
 * Story 3.5.5 placeholder. Full Tree canvas ships in a future v0.5 / v1.0 story
 * (likely tied to Epic 6 or a dedicated tree-canvas story).
 */
export default function Tree() {
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Tree
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for the pedigree tree canvas with pan / zoom, focused-person amber halo,
        and selected-branch primary green selection state.
      </Typography>
    </>
  );
}
```

**AC3 — Left rail adds `/tree`, `/settings` links.** `AppShell.tsx`'s left navigation (currently includes `/inbox`, `/review-queue`, and entity sections) adds `/tree` between the dashboard and `/people`, and `/settings` at the bottom. `/import`, `/backup`, `/disambiguation/:slug`, `/import/reports/:date` are deep-link-only — not in the rail.

**AC4 — `/disambiguation/:slug` accepts a `slug` URL param.** The placeholder uses `useParams<{ slug: string }>()` to render `"Disambiguation — {slug}"` in the page title (so the route is at least minimally observable in dev).

**AC5 — `/import/reports/:date` accepts a `date` URL param.** Same pattern as AC4: render `"Import report — {date}"`.

**AC6 — Router tests pass + new placeholders get a smoke test.** `router.test.tsx` continues to pass. A new test asserts that each new route renders without error when navigated to. Each new placeholder's own co-located test (one per route) is a 3-line render-and-assert-title smoke test.

**AC7 — `not-found.tsx` still catches unknown routes.** The trailing `{ path: '*', element: <NotFound /> }` entry is preserved at the end of the children array.

**AC8 — No left-rail navigation regression.** Existing navigation (Dashboard, People, Sources, Places, Artifacts, Inbox, Review Queue) still works.

## Tasks/Subtasks

- [ ] **Task 1 — Create the six placeholder route files** (AC2, AC4, AC5)
  - [ ] `packages/web/src/routes/tree.tsx`
  - [ ] `packages/web/src/routes/import.tsx`
  - [ ] `packages/web/src/routes/import-reports-detail.tsx` (uses `:date` param)
  - [ ] `packages/web/src/routes/backup.tsx`
  - [ ] `packages/web/src/routes/disambiguation.tsx` (uses `:slug` param)
  - [ ] `packages/web/src/routes/settings.tsx`
  - [ ] Each follows the existing `inbox.tsx` placeholder shape exactly.

- [ ] **Task 2 — Register routes in `router.tsx`** (AC1, AC7)
  - [ ] Insert in this order inside the `children` array of `ROUTES[0]`, between existing entity routes and the `*` catch-all:
    ```
    { path: 'tree', element: <Tree /> },
    { path: 'import', element: <Import /> },
    { path: 'import/reports/:date', element: <ImportReportsDetail /> },
    { path: 'backup', element: <Backup /> },
    { path: 'disambiguation/:slug', element: <Disambiguation /> },
    { path: 'settings', element: <Settings /> },
    ```
  - [ ] Import each new component at the top of `router.tsx`.

- [ ] **Task 3 — Add left-rail links** (AC3)
  - [ ] Edit `AppShell.tsx` left-nav list to add:
    - `{ to: '/tree', icon: 'park', label: 'Tree' }` between Dashboard and People
    - `{ to: '/settings', icon: 'settings', label: 'Settings' }` at the bottom of the list, below the existing items
  - [ ] Use the `<Icon name="…">` wrapper from Story 3.5.3 if that story has shipped; otherwise inline the `<span>`.

- [ ] **Task 4 — Add per-route smoke tests** (AC6)
  - [ ] `tree.test.tsx`, `import.test.tsx`, etc. — three lines each: render the component, assert the page title text.

- [ ] **Task 5 — Update `router.test.tsx`** (AC6)
  - [ ] If the test asserts the full route list, update the list. If it only asserts a few representative routes, add `/tree` and `/settings` to the assertions.

- [ ] **Task 6 — Run all gates** (AC8)
  - [ ] `pnpm -r typecheck` clean.
  - [ ] `pnpm -r build` succeeds.
  - [ ] `pnpm -r test` passes.
  - [ ] Manual smoke: open dev server, navigate to each new route, confirm the placeholder renders.

## Dev Notes

### What this story is, exactly

Plumbing. The UX spec proposes six routes the current router doesn't have. This story scaffolds them as placeholders so future feature stories (5.3 disambiguation, 7.7 import report, 10.1 backup, etc.) plug into pre-existing slots rather than each touching `router.tsx`.

### Critical patterns to follow

1. **Mirror the existing placeholder pattern.** `inbox.tsx` and `review-queue.tsx` are the templates. Don't invent a new placeholder style.
2. **Don't pre-build feature behavior.** A `/settings` route doesn't get a settings form. A `/tree` route doesn't get a tree canvas. Just the placeholder.
3. **JSDoc names the owning story.** This is the project's convention (see existing placeholders). It tells future readers when to expect content.

### Files to UPDATE

- `packages/web/src/router.tsx`
- `packages/web/src/router.test.tsx`
- `packages/web/src/AppShell.tsx`

### Files to CREATE

- `packages/web/src/routes/tree.tsx`
- `packages/web/src/routes/tree.test.tsx`
- `packages/web/src/routes/import.tsx`
- `packages/web/src/routes/import.test.tsx`
- `packages/web/src/routes/import-reports-detail.tsx`
- `packages/web/src/routes/import-reports-detail.test.tsx`
- `packages/web/src/routes/backup.tsx`
- `packages/web/src/routes/backup.test.tsx`
- `packages/web/src/routes/disambiguation.tsx`
- `packages/web/src/routes/disambiguation.test.tsx`
- `packages/web/src/routes/settings.tsx`
- `packages/web/src/routes/settings.test.tsx`

### What this story does NOT touch

- **Does NOT build the Tree canvas.** That's a v0.5 / v1.0 follow-up story (likely Epic 6 or dedicated).
- **Does NOT build the Import wizard.** That's Story 7.7 / a v0.5 follow-up.
- **Does NOT build the Backup status panel.** That's Story 10.1.
- **Does NOT build the Disambiguation list.** That's Story 5.3.
- **Does NOT add a settings form.** Settings UI is post-MVP.

### Library / framework requirements

- React Router v7 (already in repo).
- No new dependencies.

### Previous-story intelligence

- **Story 2.1's `router.tsx`** is the template. The `ROUTES` constant is exported for tests; the prod export is `router = createBrowserRouter(ROUTES)`. Match this shape.
- **`AppShell.tsx`** owns the left rail. Look for the existing nav list and insert new items consistently.

### Open questions for the dev agent

1. **Left-rail icon choice.** `park` for Tree (per Rootline icon vocabulary, `design/README.md`). `settings` for Settings. No deliberation needed.
2. **`Import` and `Backup` deep-link-only — should they appear in a "More" submenu?** No, for v0.5 simplicity. Users navigate to them via in-context links (e.g., dashboard "Push to backup" button takes them to `/backup`).

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 3.5 sprint creation. Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
