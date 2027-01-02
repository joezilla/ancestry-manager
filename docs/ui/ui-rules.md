# UI rules

The short, checkable rules for every screen in the web app (Otlet 2.0 onwards). The reasoning and the details are in the UX spec (`_bmad-output/planning-artifacts/ux-design-specification.md` §11.4, §11.8, §11.9, §12). When the two disagree, this file wins until the spec is fixed.

Every BMAD story, dev and code-review run loads this file. A change that breaks a rule needs a written reason in its story.

## 1. Navigation

1. There is one header and no app-wide sidebar. A screen may have its own left column or toolbar.
2. Every destination appears in exactly one menu: a section tab, a section's sub-navigation, a header action, or the avatar menu. Don't add a second way in.
3. The avatar menu holds only account, data (export, storage maintenance), app (settings, users, and *Branches and snapshots* while the branch switcher is hidden, see 6), the display switches (Dark mode, Show branch markers) and About. The two switches are settings, not destinations, and also sit at the end of the phone menu drawer.
4. The header never overflows or overlaps. As width shrinks, items collapse in this order: tab icons, then the search box (becomes an icon that opens `⌘K`), then tabs and actions (move into the menu drawer, below `md`, 900 px).
5. No controls that do nothing. A feature that isn't built yet has no button, tab or menu entry (e.g. Places stays out of the menus until its overview page exists).
6. The branch switcher sits after the logo (local and server mode; anyone who can read). It sets the viewed branch (`?branch=`, push). It also lists snapshots (the five newest, read only; Story 29.2) and shows whenever there is more than one branch, any snapshot, or a branch other than main is viewed. Its last item, *Branches and snapshots…*, opens `/history`. While the switcher is hidden (main is the only branch, no snapshot exists and main is viewed), the avatar menu's App group lists *Branches and snapshots* instead, so `/history` always has exactly one way in (rule 2); the two never show at the same time.

## 2. URL state

1. Everything a person would come back to, reload, bookmark or send to Claude goes in the URL: the record (route params), the selected item, tabs, views, filters, sorting, paging, and the tree's focus person or view.
2. Keep out of the URL: dialogs, menus, hover and expansion state, multi-selection, unsaved input, zoom. A dialog that is really a page (staged-write detail) is a route.
3. Push a new history entry when moving to a different thing: another record, tab, view, collection, Quality view, or a new tree focus.
4. Replace the current entry for refinements of the same thing: typing in a filter, fixing an invalid page number, redirects, and stepping through photos in the viewer.
5. After an action that ends a page (approve or reject on a detail page), navigate with push.
6. Read and write URL state only through `useUrlState` (`packages/web/src/ui/useUrlState.ts`), never `useSearchParams` directly. Leave defaults out of the URL.
7. Every new route or URL parameter gets a test that Back returns to the previous state.

## 3. Identifiers

1. A record's visible label is its name or title. An ID is never the main text of a link, row, heading, chip, dialog title or toast.
2. Wherever a record is the subject of a page, row or card, put an `IdCopy` next to its name. `IdCopy` is a `tag` icon whose tooltip shows the ID; a click or tap copies it.
3. If no name is known, show a type label ("Unknown person") plus `IdCopy`, never the bare ID.
4. `EntityLink` always gets a `displayName`. Lint enforces this.
5. Server responses that reference other records include their names (e.g. `subject_name`, `target_name`). The web app batches any remaining lookups through `resolve_names`, never one request per ID.
6. Staged-write operations show plain labels from the shared map ("Change person details"). The technical operation name appears only in the provenance details.
7. A bare ID is allowed only in: `IdCopy`'s tooltip, technical or provenance details, error details, and a picker's secondary line next to a name.

## 4. Phones and touch

1. Every page works from 360 px wide. The page itself never scrolls sideways; wide content (tree canvas, diffs, tables at `sm`+) scrolls inside its own frame.
2. Breakpoints are MUI's only: `sm` 600, `md` 900, `lg` 1200, `xl` 1536. Use `theme.breakpoints` in `sx` or `useMediaQuery`. In plain CSS use `599.98px`, `899.98px` and `1199.98px`.
3. Below `md`: the menu drawer replaces the tabs, and screen left columns become sheets or stack above the content.
4. Below `sm`: tables become two-line row lists (name first, then secondary facts, then `IdCopy`), dialogs go full screen (use `AppDialog` from `ui/AppDialog.tsx`, never MUI's `Dialog` directly; lint enforces this), and two-column cards stack.
5. Touch targets are at least 40 × 40 px below `md`. Anything that works on hover also works on tap or focus.
6. Fixed and sticky bars span the width on phones and respect the safe area (`env(safe-area-inset-*)`). Sticky offsets are measured inside the scrolling page (usually `top: 0`), not from the header.
7. Heights use `dvh`, not `vh`.
8. New screens are checked at 390, 768 and 1280 px (Playwright, `packages/web/e2e/`) before they're done.

## 5. Look, words and icons (existing rules, unchanged)

- **Tokens only:** CSS variables (`--space-*`, `--fg-*`, `--surface`, `--radius-*`, …) or the MUI theme; no raw hex values. Dark mode must work (`html.dark`, `src/theme/dark.css`).
- **Words and icons:** `docs/ui/voice-and-iconography.md`. Sentence case, no exclamation marks, no emoji, Material Symbols Rounded through `<Icon>`, never `@mui/icons-material`.
- **Keyboard:** `docs/ui/keyboard-conventions.md`.
- **Component names:** `docs/ui/component-naming.md`.

## Enforcement

| Rule | Checked by |
|---|---|
| `EntityLink` without `displayName`; `useSearchParams` outside `useUrlState`; `@mui/icons-material`; MUI `Dialog` or `Modal` outside `AppDialog` (deep paths and namespace imports included) | ESLint (`eslint.config.js`), as errors |
| No sideways overflow, every menu destination reachable, Back cases | Playwright viewport checks (`packages/web/e2e/`), in CI |
| Everything else | `bmad-code-review` (this file is a persistent fact) and the `web-design-guidelines` skill on UI stories |
