# Story 32.2: Shell and navigation

Status: review

<!-- Rootline 2.0, Epic 32. Branch v2. Mockups approved 2026-12-30: https://claude.ai/artifact/DsbTi4srUoXzCEg7xgxrbZ (Main, PhoneShell, PhoneDrawer). Rules: docs/ui/ui-rules.md §1, §4. -->

## Story

As the owner,
I want one tidy header that never overflows and has no dead controls, with every page in exactly one place, a working branch switcher and a menu drawer on phones,
so that I can always find and reach every page, on my desktop and on my phone.

## Acceptance Criteria

1. **Branch switcher replaces "Family research".**
   - The header slot after the logo is `BranchSwitcher`, a button showing the branch in use with a `call_split` icon. It is amber when not on `main` and neutral on `main`.
   - Its menu lists the local branches as radio items: main "your research"; others "N changes" or "no changes". It ends with "New branch or discard changes…", which opens /settings.
   - Picking a branch switches at once (`switchBranch`), then resets the query cache (as `BranchPanel` does). A refusal shows the server's message in a toast.
   - It renders nothing when `/api/branches` fails: server mode (409) or not allowed (403).
   - `BranchBadge` is removed; `BranchBanner` on pages stays.
2. **No dead controls.**
   - The Share button is removed.
   - Places leaves the section tabs (owner, 2026-12-30). `/places/:id` pages highlight Sources; the `/places` route stays but nothing links to it.
3. **One menu per destination.** The avatar menu keeps only:
   - the account group (auth mode);
   - Data: Export GEDCOM, Storage maintenance;
   - App: Settings, plus Users and activity for the owner;
   - Dark mode;
   - About Rootline.

   The pages that leave it move as follows:

   | Page | Where it lives |
   |---|---|
   | People | Tree sub-navigation |
   | Sources, Artifacts | Sources sub-navigation |
   | Inbox | Header button (drawer on phones) |
   | Review queue | Bell |
   | To-dos | New Quality sub-navigation: Quality, To-dos |
   | Saved searches, Categories, Search | Search box (its Browse group and "Search all records") |
4. **Header never overflows.**
   - From `lg` to the 1180px breakpoint: tab icons hidden (as today).
   - Below 1180px: the "Rootline" word is hidden (logo mark stays) and the search box may shrink to 160px.
   - Below `md` (899.98px):
     - the tabs, the branch switcher and the Inbox button are hidden;
     - a menu button appears at the left;
     - the search box collapses to a search icon that opens it across the header, with a close button and Escape to collapse;
     - the header shows menu, logo mark, search icon, upload chip (when active), bell, avatar.
   - At 360px nothing overflows.
5. **Menu drawer below `md`.** The menu button opens a left drawer with:
   - the logo and a close button;
   - the branch switcher (full width);
   - each section with its sub-pages indented, and the current page marked `aria-current="page"`;
   - then Inbox (write permission).

   Picking an item navigates and closes the drawer. Targets are at least 44px tall. When not on `main`, the menu button shows an amber dot and its label says so.
6. **Tests.**
   - Shell tests are updated for the tabs (Tree, Sources, Albums, Quality), no Share, no tree stub, the new avatar menu, and the Quality sub-navigation with To-dos.
   - The drawer opens, lists sections with sub-pages, navigates and closes.
   - The branch switcher lists, switches and refuses with a toast, and is hidden when the request fails.
   - The phone search icon opens and closes the search.
   - Lint stays at 0 errors; no new UI-rule warnings in touched files.

## Tasks / Subtasks

- [x] T1. `shell/sections.ts`: drop Places from `SECTIONS`; `/places` and `/todos` prefixes; Quality sub-navigation (Quality, To-dos).
- [x] T2. `shell/BranchSwitcher.tsx` (new): header and drawer variants; remove `BranchBadge` and update `features/settings/branches.test.tsx`.
- [x] T3. `RootlineShell.tsx`: remove the stub and Share; new `MENU_GROUPS`; menu button and `NavDrawer`; amber dot.
- [x] T4. `ShellSearch.tsx`: compact mode below `md` (icon button, expanded overlay, close, Escape).
- [x] T5. CSS (`shell-app.css`; leave the reference `shell.css` untouched apart from what must change): breakpoints at 1180 and 899.98, drawer items, branch button, menu-button dot, search overlay.
- [x] T6. Tests (shell, switcher, drawer, compact search); typecheck, lint, full suite; check in the browser at 390px and 1280px on a throwaway server with scratch data.

## Dev Notes

- **Reuse:**
  - `getBranches`/`switchBranch`/`MAIN_BRANCH` (`api/branches.ts`) and `branchesKey` (`features/settings/BranchPanel.tsx`);
  - `useToastStore` (`features/smart-groups`) for refusals;
  - `qc.resetQueries()` after a switch (Story 31.2 learning: `clear()` left the badge stale);
  - `IconButton` from `ui-kit/primitives`;
  - MUI `Drawer`.
- **Tree screen:** it is persistent and hidden, not unmounted, so the drawer must not remount it. The drawer sits in the shell next to the header.
- **Test hooks:** keep the tabs' `role="tab"` and arrow-key behaviour. Keep `data-testid` hooks used elsewhere (`branch-banner`).
- **jsdom:** it doesn't evaluate media queries. Test the drawer through the menu button, which is always in the DOM and hidden by CSS on wide screens. Check visibility by hand in the browser.
- **Breakpoint values:** take them from docs/ui/ui-rules.md §4.2.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- **Header:**
  - `BranchSwitcher` replaces the "Family research" stub and `BranchBadge`. It is amber off main and lists branches with "your research" or "N changes". It switches, then calls `resetQueries`; a refusal shows a toast. It is hidden when `/api/branches` fails (server mode 409, non-owner 403).
  - The Share button is removed.
  - Places is removed from the tabs; `/places/:id` now belongs to Sources.
  - To-dos moved into a new Quality sub-navigation.
- **Avatar menu:** only the account group (auth), Data, App, Dark mode and About. Inbox lives in the header (the drawer on phones), Review queue in the bell, and Saved searches, Categories and Search in the search box.
- **Narrow screens:**
  - Below 1180px the "Rootline" word is hidden and search can shrink to 160px.
  - Below 899.98px a menu button opens `NavDrawer`: branch, sections with their sub-pages, then Inbox. The tabs, the branch switcher and Inbox leave the header; the search collapses to an icon that opens across the header (close button, Escape).
  - The menu button shows an amber dot off main.
- **Kit styles:** `ui-kit/kit.css` scope widened to `.sh-drawer`, because the drawer is portaled outside `.sh-app`.
- **Fixtures:** the local-mode header fixture was regenerated on purpose, and the test comment says why. Auth menu tests now expect Inbox and Review queue in the header instead of the menu.
- **Browser check** (throwaway server on :3998, scratch repo with main and dev, removed afterwards):
  - at 1280px the header fits and the branch menu switches, turning amber with the banner;
  - at 390px and 768px (frames) the compact header, drawer and search work;
  - there's no sideways overflow (`scrollWidth == width`).
- **Checks:** typecheck 0, lint 0 errors, full suite 421 files and 3,742 tests passed.
- **Seen for 32.5 (phones, page by page):** on the Collections page at 390px the "New collection" button wraps onto two lines next to the heading.

### File List

- `packages/web/src/shell/BranchSwitcher.tsx` (new)
- `packages/web/src/shell/NavDrawer.tsx` (new)
- `packages/web/src/shell/RootlineShell.tsx`
- `packages/web/src/shell/ShellSearch.tsx`
- `packages/web/src/shell/sections.ts`
- `packages/web/src/shell/shell-app.css`
- `packages/web/src/ui-kit/kit.css`
- `packages/web/src/features/settings/BranchBanner.tsx`
- `packages/web/src/features/settings/branches.test.tsx`
- `packages/web/src/shell/RootlineShell.test.tsx`
- `packages/web/src/shell/local-mode-header.test.tsx`
- `packages/web/src/shell/__fixtures__/local-mode-header.html`
- `packages/web/src/shell/__fixtures__/local-mode-menu.json`
- `packages/web/src/auth/auth-ui.test.tsx`

## Change Log

- 2026-12-30: Implemented; status review.
- 2026-12-30: Story created from the approved plan and mockups.
