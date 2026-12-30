# Story 32.5: Phones, page by page

Status: review

<!-- Rootline 2.0, Epic 32. Branch v2. Rules: docs/ui/ui-rules.md §4; UX spec §12.1. Mockups: PhoneShell, ReviewPhone, TreePhone (approved 2026-12-30). -->

## Story

As the owner,
I want every page to work on my phone, for browsing and editing,
so that I can use the archive away from my desk.

## Acceptance Criteria

1. **At 390px wide no page scrolls sideways.** `.sh-page` `scrollWidth <= clientWidth`. Wide content (the tree canvas, a diff) scrolls inside its own frame.
2. **Tree** (below `md`):
   - The saved-views column is hidden and opens as a bottom sheet from a "Views" button in the tree toolbar, with a backdrop and a close button.
   - The person quick view docks as a bottom sheet across the full width.
   - The title truncates instead of forcing a 220px minimum.
   - The canvas pans with one finger (native scrolling).
3. **Review queue:**
   - below `sm` the table becomes a list of cards: change in words, target name, time, surety, the ID copy control and the select checkbox;
   - the bulk action bar spans the width at the bottom with safe-area padding;
   - the failure drawer is full width.
4. **Person page:**
   - the tab bar sticks at the top of the scrolling page (offset 0);
   - tabs scroll sideways;
   - the identity header stacks.
5. **Lists (sources, people, artifacts):** below `sm` only the name column and the IdCopy stay, as one line per row; the secondary columns hide.
6. **Other:**
   - Collections heading and "New collection" stack;
   - photo viewer height uses `dvh`;
   - page padding is 16px below `sm`;
   - dialogs keep 16px from the screen edge.
7. **Tests:** the review card list below `sm` (`matchMedia` mocked); the tree Views sheet opens and closes. Full suite, lint, typecheck. Browser sweep at 390px on a throwaway server with invented records.

## Tasks / Subtasks

- [x] T1. Shell padding, dialog margins (theme), photo viewer `dvh`, Collections heading.
- [x] T2. Tree phone layout (`tree-phone.css` + Views sheet button).
- [x] T3. Review queue cards, bulk bar, failure drawer.
- [x] T4. Person page tab bar and header.
- [x] T5. List pages: hide secondary columns below `sm`.
- [x] T6. Tests; checks; browser sweep and fixes.

## Dev Notes

- **The reference CSS stays untouched.** The reference CSS in `docs/design/rootline-app/` is shared with the design; phone rules go in app CSS files imported after it.
- **Breakpoints:** MUI only (`theme.breakpoints`, `useMediaQuery`); plain CSS uses `599.98px`, `899.98px` and `1199.98px`.
- **Tree zoom:** pinch zoom is not built (the canvas keeps native panning; zoom stays on the +/− buttons). If pinch is wanted, it's a follow-up.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- **Tree** (`features/tree/tree-phone.css`; the reference `tree-v4.css` is untouched):
  - below `md` the canvas is full width; a "Saved views and notes" button opens the side column as a bottom sheet (backdrop, close button, Escape; opening a view closes it);
  - the quick view docks full width at the bottom;
  - the title truncates;
  - `touch-action: pan-x pan-y` gives one-finger panning; the zoom buttons are 40px; keyboard hints are hidden.
- **Review queue:**
  - below `sm` the table becomes cards: checkbox, change in words linking to the detail, target name, time, surety, `IdCopy`;
  - the bulk bar is full width at the bottom with the safe area;
  - the failure drawer is full width;
  - the filter row uses `useFlexGap`, so wrapped fields line up.
  - It uses `useMediaQuery('(max-width: 599.98px)')`: a plain query, so it works without a ThemeProvider in tests.
- **Person page:**
  - the tab bar sticks at `var(--sh-sticky-top)` (41px under the section sub-navigation) and scrolls sideways with buttons on mobile;
  - the identity header stacks, with a 96px portrait and a smaller name on phones;
  - the action row wraps;
  - the disabled "coming soon" Share, Print, More and Favorite buttons were removed (rules §1.5).
- **Lists:** below `sm` the sources and artifacts lists keep only the name, with `IdCopy`. The people list already had a single column.
- **Other:**
  - page padding is 16px below `sm`, and the sub-navigation scrolls sideways;
  - dialogs keep 16px from the edges (theme);
  - the photo viewer uses `dvh`;
  - Collections and Albums headings and the collection toolbar wrap.
- **Browser sweep** (throwaway server :3998, invented records, removed afterwards): 23 routes at 390px.
  - The first pass found three problems: the person header actions (537px), the collection toolbar (432px), and the Quality people row, which stays inside its frame.
  - After the fixes every route measures `scrollWidth == 390`.
  - Screenshots checked: person page, review cards, tree, Views sheet.
- **Tests:** review cards below `sm` (matchMedia mocked); tree Views sheet open and close.
- **Checks:** typecheck 0; lint 0 errors; full suite 425 files and 3,764 tests passed.
- **Not built:** pinch zoom on the tree (zoom stays on the buttons).

### File List

- **New:**
  - `packages/web/src/features/tree/tree-phone.css`
- **Changed:**
  - Tree: `packages/web/src/features/tree/TreeExplorer.tsx` (+ test)
  - Review queue: `packages/web/src/features/review-queue/ReviewQueueTable.tsx` (+ test), `BulkActionBar.tsx`, `ReviewQueueView.tsx`, `ReviewQueueFilterBar.tsx`
  - Person: `packages/web/src/features/person/TabBarV2.tsx`, `EnrichedIdentityHeader.tsx`
  - Lists: `packages/web/src/features/source/SourcesListView.tsx`, `packages/web/src/features/artifact/ArtifactsListView.tsx`
  - Collections and albums: `packages/web/src/features/collections/CollectionsPage.tsx`, `packages/web/src/features/albums/AlbumsPage.tsx`
  - Photo viewer: `packages/web/src/features/photos/PhotoViewerPage.tsx`
  - Shell and theme: `packages/web/src/shell/shell-app.css`, `packages/web/src/theme/rootlineTheme.ts`

## Change Log

- 2026-12-30: Implemented; status review.
- 2026-12-30: Story created and started.
