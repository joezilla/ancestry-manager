# UI patterns

The layouts the screens share. Copy them for a new screen instead of inventing a variant. Each one has a card, with its tokens, in the Otlet Design System artifact (group **Patterns**). The binding rules are in [`ui-rules.md`](ui-rules.md); section numbers below (§1.6, §2.3, …) point there. Where a reference design and the code differ, the code wins until a story changes it (see the last section).

Examples use invented names only (Anna Keller, Hartmut's letters).

## 1. App header and sub-navigation

**Where:** every page. `src/shell/OtletShell.tsx`, `shell/shell-app.css`, `docs/design/otlet-app/shell.css`.

- One 60 px header on `--surface`, no app-wide sidebar (§1.1).
- Desktop, left to right: logo mark (26 px) and the wordmark in `--font-display` 22 px (hidden below 1180 px); the branch pill (§1.6); the section tabs; the search pill; Inbox (writers), the review bell, the avatar.
- Tabs: Tree `account_tree`, Sources `collections_bookmark`, Albums `photo_library`, Quality `verified`. 14 px / 500 in `--fg-2`. The active tab has `--fg-1` text, a filled `--accent` icon and a 3 px `--accent` underline. Arrow keys move between tabs.
- Search pill: 38 px, `--surface-variant`, up to 440 px, placeholder "Search people and sources", a `⌘K` key cap.
- Review bell badge: `--secondary-60`, 18 px, "99+" past 99. Avatar: 32 px amber (`.av-amber`).
- Sub-navigation (`.sh-subnav`): 40 px on `--bg` with a `--border-1` rule, sticky at the top of the page. The current item has a 2 px `--accent` underline. Tree: Explorer, People. Sources: Collections, Artifacts, All Sources. Quality: Quality, To-dos.
- Phone, below 900 px: menu, logo mark, space, search icon, bell, avatar. Tabs, the branch pill and Inbox move into the menu drawer (§1.4, §4.3). Off main, the menu button gets an 8 px amber dot.

Rules: every destination in exactly one place (§1.2); the avatar menu holds only account, data, app, the display switches (Dark mode, Show branch markers) and About (§1.3); collapse order tab icons, then search, then the drawer (§1.4); no entry for something not built (§1.5).

## 2. Library side column

**Where:** Albums (`features/albums/AlbumsPanel.tsx`), Sources / Collections (`features/collections/SourcesPanel.tsx`), History (`features/history/HistoryPage.tsx`, branches and snapshots; Story 29.2).

- 280 px column on `--surface` with a `--border-1` right edge; padding 12 / 10 / 24 px.
- Headings 16 px / 600. First **Library** (All collections, All sources, Needs a transcript, Needs a date; or All albums, All photos, Needs a date), then **Your collections** / **Your albums** with a 40 px `add` button for writers.
- Rows (`PanelRow`): at least 56 px, radius `--radius-md`, a 40 px tile, the name at 14 px / 500, a count at 12 px `--fg-3`. Library tiles are a Material Symbol on `--surface-variant`; collection tiles show the first year in mono on `--accent-bg`; album tiles show a photo.
- Selected row: `--accent-bg`, name in `--accent` at 600, `aria-current="page"`. A row with children shows `chevron_right` and opens them in the panel with a back button.
- The toggle sits beside the page title: `left_panel_close` (in `--accent`) / `left_panel_open`, with `aria-expanded`.
- Phone: no column; the page title becomes a button with `unfold_more` that opens the same panel as a bottom sheet (24 px top corners, handle, up to 90 dvh, safe area).

Rules: a screen's own left column (§1.1); the selection is in the URL, push (§2.1, §2.3); sheet below `md` (§4.3); names, never IDs (§3.1).

## 3. Page title row

**Where:** Albums, Sources (`TitleBar` in `CollectionsPage.tsx`, the header in `AlbumsPage.tsx`), History (the exported `TitleBar` and `AddFab`).

- Serif title: `--font-display`, 400, -0.01em; 28 px (`--text-headline`) as built. `IdCopy` after the name when the page is a record (§3.2).
- Meta line under it: 14 px `--fg-3`, facts joined with " · ".
- Right side: the filter icon button (`filter_list`; with filters on it gets `--accent-bg`, `--accent` and a count badge, label "Filter, 2 on"), then one filled primary pill (MUI contained, start icon). One main action per page.
- Active filters appear under the row as removable chips with "Clear all".
- Phone: title as the list button (30 px, `unfold_more`); the main action becomes a 56 px FAB at the bottom right (radius 16, safe-area offset).

Rules: filters are URL state, written with replace (§2.4); touch targets 40 px (§4.5); no sideways scroll at 360 px (§4.1).

## 4. Year-grouped list

**Where:** Sources, a collection or all sources (`YearList`, `SourceRow` in `CollectionsPage.tsx`); the snapshot list on History (`AllSnapshots` in `HistoryPage.tsx`).

- Year heading: `--font-display` 28 px, the count in 14 px `--fg-3`, a `--border-2` rule. Undated items last under "No date" in `--secondary-60`.
- Row: a full-width button, padding 12 px, radius `--radius-md`, hover background. A 50 px mono date column (13 px `--fg-3`), the title (15 px / 600), one ellipsized line (14 px `--fg-2`), status at the right: 18 px icons with an `aria-label` (`attach_file` "Has a scan"), a "Needs transcript" flag in `--secondary-60` (hidden below 600 px).
- Past 200 items: "Show more" (outlined) and "Showing 200 of 418".

Rules: opening a row pushes `?read=` (§2.3); titles, never IDs (§3.1); one column, no sideways scroll (§4.1, §4.4).

## 5. Reader / detail view

**Where:** the source reader (`features/collections/SourceReader.tsx`). Designed for a snapshot's page.

- Top row: a back link in `--accent` with `chevron_left` and where you came from; "3 of 86" in `--fg-3`; previous and next icon buttons; a `more_horiz` menu for everything else.
- Serif title (28 px as built) with `IdCopy`, a 14 px `--fg-3` meta line.
- Body up to 640 px wide at 17 / 1.65.
- Sections with 13 px / 600 `--fg-2` headings ("People in this source", "Files") over 40 px chips or a bordered list of 56 px rows.
- Phone: previous and next move to a fixed bottom bar (Earlier · 3 of 86 · Later) with safe-area padding (§4.6).

Rules: opening pushes (§2.3); stepping replaces (§2.4); Back returns to the list.

## 6. Branch and snapshot switcher

**Where:** the header's branch pill (`src/shell/BranchSwitcher.tsx`). Snapshots since story 29.2.

- Pill: 32 px, `--border-2`, `call_split` + name + `expand_more`. Off main: `--secondary-60` border, `--warning-container` fill, `--fg-1`. A snapshot shows `history` and its title.
- Menu: MUI `Menu`. Subheaders "Branch" and "Snapshot" (`.sh-menu-h`: 11 px / 600 uppercase, `--fg-3`). Radio rows (`menuitemradio`, `radio_button_checked` / `_unchecked`), the current one bold and selected, meta at the right in 12 px `--fg-3` ("your research", "4 changes", a date). A divider, then the management entry "Branches and snapshots…" (`history` icon), which opens `/history`.

Rules: choosing opens the same page with `?branch=`, push (§1.6, §2.3); hidden only when main is the one branch, no snapshot exists and you are on main; managing lives in one place (§1.2).

## 7. Off-main / read-only banner

**Where:** every page while the tab is off main (`features/settings/BranchBanner.tsx`, rendered by the shell).

- Target: at least 48 px, radius `--radius-sm`, a faint amber ground, a 22 px `--secondary-60` icon (`warning` for a branch, `lock` for a snapshot), 15 px text with the name in bold, and a "Back to main" text button (14 px / 600, `white-space: nowrap`). On a phone the button drops under the text, aligned right.
- As built (29.2): an MUI warning `Alert` with a Material Symbol `lock` for snapshots (MUI's own warning icon for branches), "Compare with main" on record pages, and nowrap buttons that drop under the text on phones.

Rules: always shown off main (§1.6); works at 360 px (§4.1); tokens only (§5).

## 8. Dark theme tokens

**Where:** everything. `src/theme/dark.css` (`html.dark`), MUI dark palette in `theme/otletTheme.ts`.

| Token | Dark | Use |
| --- | --- | --- |
| `--bg` | `#0e0e0c` | page, sub-navigation row |
| `--surface` | `#1a1a17` | header, side column, sheets, cards |
| `--surface-variant` | `#2b2b27` | search pill, hover, tile ground |
| `--surface-raised` | `#24241f` | menus, popovers |
| `--fg-1` / `--fg-2` / `--fg-3` | `#f3f1ea` / `#c5c5bd` / `#a6a69e` | text / secondary / meta |
| `--border-1` / `--border-2` | white 8 % / 14 % | hairlines / rules, pills |
| `--accent` | `#74b89a` (primary-70) | active tab, links, filled pills, FAB |
| `--accent-bg` | green 12 % | selected row, filter on |
| `--warning-container` | amber 22 % | off-main pill |
| `--secondary-60` | `#c89858` | badges, amber dots, flags |

Filled pills are MUI contained buttons: `--primary-70` with dark text in dark, `--primary-40` with white in light. Use these semantic tokens, not raw palette steps or hex (§5); `html.dark` flips the palette steps only so older screens keep working.

## Where the designs and the code differ

The code wins until a story changes it. Open points for the owner:

- Titles: 28 px in the code (`--text-headline`), 36 px in the designs; phone title 30 px vs 32; meta lines 14 px vs 13.
- Icon buttons: 40 px in the code, 44 px in the designs.
- Side column: 280 px vs 268 px; selected tint 12 % (`--accent-bg`) vs about 20 %.
- Banner: for branches the code still uses MUI's warning icon rather than a Material Symbol, and MUI's Alert ground rather than the design's faint amber.
- Logo mark: a fixed `#1f6b4a` SVG in the code, so it is dark on the dark header; the designs use `#4ea07c`.
- Bell badge in dark: `html.dark` turns `--secondary-10` light, so the count is light text on amber (low contrast); the designs keep dark text.
