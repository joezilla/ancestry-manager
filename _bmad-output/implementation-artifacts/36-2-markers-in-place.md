# Story 36.2: Markers in place

Status: review

## Story

As the owner reviewing a branch,
I want new and changed records marked where I already look (the tree, lists, the photo wall, record pages and search),
so that I can see the branch's work without opening History.

## Acceptance Criteria

1. **Tree cards: outlines, no chip.** On a branch with the preference on, an `x4-card` whose person is in the status map
   gets no chip (the `.x4-tag` corner tag stays for candidate / adoptive only). A new person gets a **dashed `--accent`
   (green)** outline, a changed person a **solid `--info` (blue)** outline (owner decision, mockups approved 2027-01-01).
   Both meet 3:1 non-text contrast against the tree canvas (`--bg`, and `--surface` for the card edge) in light and dark
   (unit test over the token values). The outline takes no layout space (drawn outside the card, no shift at 184 px /
   390 px) and does not hide the keyboard focus ring. The card's `aria-label` ends ", new on this branch" /
   ", changed on this branch" (wording by branch kind: "on this hypothesis", "in your workspace", "in this workspace") and
   its tooltip (`title`) says "New on this branch" / "Changed on this branch". Deleted people do not appear in the tree.
2. **Quick view chip.** The tree's quick view (docked at the bottom on phones) shows a ChangeMark with the full phrase
   ("New on this branch" / "Changed on this branch") under the name, for a person in the map.
3. **Lists.** The ChangeMark shows on rows of: the Sources library year list (`SourceRow` in `CollectionsPage`), the
   People list, the Sources table (`/sources`), the Artifacts list, album rows (`AlbumsPanel`) and collection rows
   (`SourcesPanel`) in the library column, and search results (`SearchResultItem` and the ⌘K box's people and
   "Recently edited" options).
   - `SourceRow`: first in the right-hand status area, before `attach_file`; **below 600 px** (where the status area's
     flag is hidden) it starts the row's second line ("New · Dear Anna, the ship…", mockup `PhoneSources`).
   - Table lists (People, Sources, Artifacts): after the name link, wrapping under it on phones (these tables have no
     status area; written reason in Dev Notes).
   - Library column rows: after the title line, before the chevron.
   - Search results: at the right of the result; icon-only below 600 px.
4. **Photo wall.** A tile whose photo is in the map shows the ChangeMark first in the top-right badge row, in the
   existing 24 px `Badge` look (`--surface` ground) with the kind's ink and filled icon and the word (New / Changed);
   below 600 px icon-only, keeping the phrase as its accessible name and tooltip.
5. **Record pages.** On person, source (page and the Sources reader), photo, album, collection, artifact and place pages,
   a record in the map shows a ChangeMark after the title and `IdCopy`, wrapping under the title on phones.
   - For *Changed*, the banner's *Compare with main* reads **"See what changed"** (accessible name too) and is the
     banner's main action (first, bold); on the tree's thin strip it stays "Compare".
   - For *New*, the banner adds "Only on this branch. It reaches main when the branch is merged." (words by branch kind:
     "Only on this hypothesis … when the hypothesis is promoted", "Only in your workspace / this workspace … when the
     workspace is merged").
6. **Off, main, snapshot.** With "Show branch markers" off, or on main, or on a snapshot, none of the chips, outlines,
   badges, the "See what changed" wording or the "Only on this branch" line appear, and no space is reserved for them;
   on main and snapshots no status request is made (36.1's provider). The banner count line stays (36.1).
7. **Reachable phrase.** The icon-only ChangeMark (36.1's deferred item): where it stands alone it is keyboard focusable
   (its tooltip opens on focus) and opens on a tap; inside an interactive row (a link or option) it is not a nested tab
   stop, and the phrase is part of the row's accessible name (`role="img"` + `aria-label`). Tooltips open on a tap
   (`enterTouchDelay` 0) for both variants.
8. **Deleted kept for 36.3.** No deleted-record UI is built; ChangeMark keeps its `kind` override and deleted styles;
   surfaces render nothing for ids that are not in the current index (deleted records aren't listed).
9. **One map, no per-row requests.** Every marker reads `useChangeStatus(id)` / `useBranchStatus()` from the one
   provider; no new queries or routes.
10. **Cross-cutting.** ui-rules (360 px, tokens and Material Symbols only, names first / `IdCopy`, no URL state added),
    colour never alone (icon + word, or word in `aria-label`/tooltip), amber untouched, lint clean, no story markers in
    source comments, no real family data. Playwright (`e2e/branch-markers.spec.ts`, `E2E_PORT=3994`): tree outlines
    (new dashed, changed solid, no chip, aria-label/title), a list (People and the Sources year list), a detail header
    (person page chip + "See what changed"; new record's "Only on this branch"), the phone quick-view chip, the photo-wall
    badge, search (⌘K), preference off hides all, main and a snapshot show none; at phone-360 (`@narrow`) the tree,
    a list and a detail page with no sideways overflow.

## Tasks / Subtasks

- [x] ChangeMark (AC 7, 8)
  - [x] `phrase` variant (full phrase as the visible text, for the quick view); icon colour forced to inherit (host CSS such as `.sh-opt .material-symbols-rounded` must not recolour it)
  - [x] `focusable` prop for standalone icon-only marks (tabIndex 0); `enterTouchDelay={0}`
  - [x] `useChangeMarker(id)` hook: `{ status, phrase } | null` honouring active + preference (for the tree, banner, photo wall)
- [x] Tree (AC 1, 2)
  - [x] `is-branch-new` / `is-branch-changed` classes, aria-label suffix, `title`; CSS in `tree-v4-kit.css` via `::before` (outside the card, `pointer-events: none`) so focus `outline` still shows
  - [x] QuickView chip (`phrase`)
  - [x] Contrast test for the outline tokens (3:1 over `--bg` and `--surface`, light and dark)
- [x] Lists (AC 3)
  - [x] `CollectionsPage` `SourceRow` (status area ≥ 600 px, second line below)
  - [x] `PeopleListView`, `SourcesListView`, `ArtifactsListView` name cells
  - [x] `PanelRow` `mark` prop; `AlbumsPanel`, `SourcesPanel` pass the record id
  - [x] `SearchResultItem`, `ShellSearch` options
- [x] Photo wall (AC 4): `ChangeBadge` in `PhotoWall`
- [x] Record pages (AC 5)
  - [x] `EnrichedIdentityHeader`, `SourceView`, `SourceReader`, `ArtifactView`, `PlaceView`, `PhotoViewerPage`, `TitleBar` (album and collection pages)
  - [x] `BranchBanner`: "See what changed" for modified; "Only on this branch…" for added
- [x] Tests: unit (ChangeMark variants, tree card classes/labels, banner words, list/wall/search rendering, off/main), Playwright incl. phone-360; screenshots 1280 / 360, light / dark

## Dev Notes

### What exists (Story 36.1)

- `packages/web/src/branch/branch-status.tsx`: `BranchStatusProvider` (mounted per branch cache in `main.tsx`),
  `useBranchStatus()` → `{ active, loaded, status, place }`, `useChangeStatus(id)`, `BranchStatusValue` (fixed map for
  tests). `active` is false on main and snapshots; no request there.
- `packages/web/src/ui/ChangeMark.tsx`: chip + `iconOnly` (role img), `kind` override, `CHANGE_MARK_STYLES`
  (single source of icon / word / ground / ink tokens), renders nothing when inactive, preference off, or id not in map.
  The visible chip carries the phrase tail in a visually hidden span, so its text reads "New on this branch".
- `useShowBranchMarkers()` in `packages/web/src/preferences/preferences-store.ts`.
- `changePlaceOf` / `ChangePlace` in `branch/branch-words.ts`.
- Deferred from 36.1 to here: the icon-only tooltip must be keyboard / touch reachable (AC 7).

### Surfaces (current code, read before changing)

- **Tree** `features/tree/TreeExplorer.tsx` ~l.707: the card `<button className="x4-card …" data-id={id} aria-label=…>`;
  ids are person ids (`P-…`). Styles come from `docs/design/otlet-app/tree-v4.css` (design kit, aliased
  `@otlet-design/tree-v4-css`; do not edit it) plus `features/tree/tree-v4-kit.css` (app-only additions: put the marker
  CSS here) and `tree-phone.css`. Existing card state: `:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px }`,
  `.is-selected` uses `box-shadow`, `.is-pinned::after` is the pinned dot (so use `::before` for the marker). The mockup
  uses `outline … offset 4px`; drawing it with `::before` at `inset: -6px` keeps the focus ring (3–5 px) visible inside it.
  The `.x4-slot` is absolutely positioned; `::before` with `position:absolute` takes no layout space.
- **Quick view** `features/tree/parts.tsx` `QuickView`: `.x4-q-name` block (given, surname, née); the chip goes under it.
  On phones `tree-phone.css` docks it at the bottom.
- **Sources library** `features/collections/CollectionsPage.tsx` `SourceRow` (~l.717): date, title + line, status area
  (`Needs transcript` hidden below `sm`, `attach_file`). Below 600 px the chip starts the second line.
- **Tables** `features/person/PeopleListView.tsx`, `features/source/SourcesListView.tsx`, `features/artifact/ArtifactsListView.tsx`:
  MUI tables, name via `EntityLink`; no status column, so the chip follows the name (written reason: AC 3's
  "status area" exists only in the library rows; adding a column would break the phone one-line rule §4.4).
- **Library column** `ui/PanelRow.tsx` (albums, collections, History): add optional `mark?: string` (record id).
- **Photo wall** `features/albums/PhotoWall.tsx`: badge row `position:absolute; top:6; right:6` with local `Badge`.
  Tiles are ~112 px tall on phones: icon-only there.
- **Search** `features/search/SearchResultItem.tsx` (search page) and `shell/ShellSearch.tsx` (⌘K; `.sh-opt` styles in
  `docs/design/otlet-app/shell.css`, which colours `.material-symbols-rounded` inside options — force the mark's icon colour).
- **Record headers**: `features/person/EnrichedIdentityHeader.tsx` (h1 with given/surname, then a row with née + star:
  the chip starts that row), `features/source/SourceView.tsx` (~l.217), `features/collections/SourceReader.tsx` (~l.158),
  `features/artifact/ArtifactView.tsx` (~l.134), `features/place/PlaceView.tsx` (~l.203),
  `features/photos/PhotoViewerPage.tsx` (~l.120, no IdCopy today: chip after the h1 text), `ui/TitleBar.tsx`
  (`idCopy` → albums and collections; add the mark after it and let the row wrap).
- **Banner** `features/settings/BranchBanner.tsx`: `recordId = comparableIdOfPath(pathname)`; `banner-compare` button.
  Read the map with `useChangeStatus(recordId)` and the preference.

### Decisions

- Review queue: the branch review view already lists only the branch's changes, so a marker there repeats itself;
  staged writes are not on the branch yet. Not marked (written reason).
- Places have no list screen (`/places` is a "later" page); the place page header is marked.
- Attachment roll-up to parents (UX caveat) is not done in v1: an attachment change marks the attachment only.
- Words: "New" / "Changed"; phrase by `place`; outlines by kind, never colour alone (aria-label + title).

### Testing

- Vitest co-located; use `BranchStatusValue` to inject a map; `usePreferences.setState({ showBranchMarkers })`.
- Playwright: extend `packages/web/e2e/branch-markers.spec.ts` (scratch archive; a branch with a new person, a changed
  seeded person, a deleted album; add a new source and a photo on the branch); `@narrow` for 360 px checks.
- Snapshot: use the existing snapshot helpers in `e2e/snapshots.spec.ts` / API to make one.

### References

- `_bmad-output/planning-artifacts/epics.md` Epic 36, Story 36.2
- `_bmad-output/planning-artifacts/ux-branch-record-markers.md` (The marker, Per surface, Owner decisions, Mockups approved)
- Mockups https://claude.ai/artifact/Vi8yj4mc4WksuMQtnZvuBK: `Main` (tree outlines), `PhoneTreeQuick` (quick-view chip),
  `PhoneSources` (chip on the second line), `Record` (title chip + "See what changed"), `rl.css` (`.card.n` / `.card.c`, `.cm`, `.pb`)
- `_bmad-output/implementation-artifacts/36-1-branch-status-map-banner-count-changemark-and-preference.md`
- `docs/ui/ui-rules.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Tree width check: the canvas is zoomed (90 %), so the e2e compares the card's `offsetWidth` (184) rather than its on-screen box.
- jsdom renders at a wide width, so the phone-only icon mark in search results is checked by test id and `aria-label`, not by role.

### Implementation Plan / decisions

- **One map**: every surface reads `useChangeStatus` / `useChangeMarker` from 36.1's provider; no new queries, routes or tools.
- **`useChangeMarker(id, kind?)`** (in `ui/ChangeMark.tsx`): `{ status, phrase } | null`, honouring active branch, snapshot
  and the preference; used by the tree, the banner and the photo-wall badge. `phraseInLabel` lower-cases the phrase for
  labels that carry on ("…, new on this branch").
- **ChangeMark** gains `long` (the full phrase as text: the quick view, as in mockup `PhoneTreeQuick`) and `focusable`
  (a tab stop for a standalone icon-only mark); tooltips open on a tap (`enterTouchDelay` 0); the icon colour is forced to
  `inherit` so host rules (`.sh-opt .material-symbols-rounded`) can't recolour it.
- **Tree**: classes `is-branch-new` / `is-branch-changed`, drawn with `::before` at `inset: -8px` (`tree-v4-kit.css`):
  dashed `--accent`, solid `--info`. `::before` because `::after` is the pinned dot and `outline` is the focus ring; the
  ring (3–5 px) stays visible inside the marker, and nothing moves. Label suffix and `title` by branch kind; no chip.
- **Lists**: library `SourceRow` has the chip first in the status area ≥ 600 px and at the start of the second line below
  (two instances, one hidden by breakpoint, so only one is ever in the accessibility tree). Table lists (People, Sources,
  Artifacts) have no status area: the chip follows the name and wraps under it on phones. `PanelRow` gains `mark` (albums,
  collections). Search page: chip ≥ 600 px, icon-only below. ⌘K: icon-only at every width (the box is ≤ 440 px wide),
  on people and "Recently edited" options.
- **Photo wall**: `ChangeBadge` first in the badge row, the 24 px `Badge` look with the kind's ink, filled icon and word
  (word hidden below 600 px); `role="img"` + phrase as name and tooltip.
- **Record pages**: chip after the title and `IdCopy` on person (starts the née/star line under the name), source page,
  Sources reader, artifact, place, photo and `TitleBar` (album and collection pages); rows wrap on phones.
- **Banner**: on a record page, a changed record's compare button reads "See what changed" (bold, the banner's first
  action; not on the tree's thin strip); a new record gets "Only on this branch. It reaches main when the branch is
  merged." (hypothesis: "…promoted"; workspace: "…merged"). Both follow the preference (off = "Compare with main", no line).
- **Not marked (written reasons)**: the review queue's branch view (it lists only the branch's changes already; staged
  writes are not on the branch); places have no list screen; attachment roll-up to parents left for later (UX caveat).
- **Deleted (36.3)**: nothing built; `kind` override and deleted styles kept; deleted records aren't in the branch index,
  so no list shows them and the tree doesn't draw them.
- **ui-rules**: tokens and Material Symbols only; names first, `IdCopy` unchanged; no URL state added; 360 px checked.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created
- All ACs built. Screens covered: tree cards (outlines) and quick view (chip); People list, Sources table, Artifacts list,
  Sources library year list, album and collection rows in the library column; photo wall; person, source, Sources reader,
  artifact, place, photo, album and collection page titles; search page and ⌘K; the branch banner on record pages.
- Tests: unit (ChangeMark `long`/`focusable`; outline tokens ≥ 3:1 over `--bg`/`--surface` and badge inks ≥ 4.5:1 on
  `--surface`, light and dark; tree classes, labels, tooltip, quick-view chip, words by kind, preference off, main;
  banner "See what changed" / "Only on this hypothesis" / preference off; PanelRow, TitleBar, SearchResultItem,
  PhotoWall, off and main) and Playwright `e2e/branch-markers-in-place.spec.ts` (tree outlines with no chip and the 184 px
  card, quick-view chip, People list and Sources library rows incl. the phone second line, album row and wall badge,
  person page chip + "See what changed" + Compare dialog, new person's "Only on this branch", ⌘K, preference off,
  main and a snapshot with no marks and no status request; 7 of 8 tests tagged `@narrow` for phone-360).
- Screenshots checked at 1280 and 360, light and dark: tree (changed solid blue, new dashed green), quick view chip
  (phone, dark), Sources library (chip in the status area; on the second line at 360), People list, person page
  (chip under the name, "See what changed"), album wall badge and new album row. They match the mockups `Main`,
  `PhoneTreeQuick`, `PhoneSources`, `Record`.
- Verification: `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in
  scripts); `CI=1 npx vitest --run --maxWorkers=3`: 516 files passed, 3 skipped; 4918 tests passed, 1 expected fail,
  43 skipped; Playwright (`E2E_PORT=3994`, all projects): 392 passed, 6 skipped, 0 failed (4.5 min).
- Deviations from the mockups: the tree outline is drawn 7 px off the card edge by a pseudo-element instead of
  `outline-offset: 4px` (keeps the focus ring); the record banner keeps its normal text (the mockup's "Anna Keller was
  changed on this branch: 2 fields" sentence is not built: it needs a per-record diff read); table lists put the chip after
  the name (no status column); ⌘K marks are icon-only at all widths.

### File List

- `_bmad-output/implementation-artifacts/36-2-markers-in-place.md` (new)
- `packages/web/src/ui/ChangeMark.tsx`, `packages/web/src/ui/ChangeMark.test.tsx`
- `packages/web/src/ui/PanelRow.tsx`, `packages/web/src/ui/TitleBar.tsx`
- `packages/web/src/ui/markers-in-place.test.tsx` (new)
- `packages/web/src/features/tree/TreeExplorer.tsx`, `packages/web/src/features/tree/parts.tsx`, `packages/web/src/features/tree/tree-v4-kit.css`, `packages/web/src/features/tree/TreeExplorer.test.tsx`
- `packages/web/src/features/collections/CollectionsPage.tsx`, `packages/web/src/features/collections/SourcesPanel.tsx`, `packages/web/src/features/collections/SourceReader.tsx`
- `packages/web/src/features/albums/AlbumsPanel.tsx`, `packages/web/src/features/albums/PhotoWall.tsx`
- `packages/web/src/features/person/PeopleListView.tsx`, `packages/web/src/features/person/EnrichedIdentityHeader.tsx`
- `packages/web/src/features/source/SourcesListView.tsx`, `packages/web/src/features/source/SourceView.tsx`
- `packages/web/src/features/artifact/ArtifactsListView.tsx`, `packages/web/src/features/artifact/ArtifactView.tsx`
- `packages/web/src/features/place/PlaceView.tsx`, `packages/web/src/features/photos/PhotoViewerPage.tsx`
- `packages/web/src/features/search/SearchResultItem.tsx`, `packages/web/src/shell/ShellSearch.tsx`, `packages/web/src/shell/shell-app.css`
- `packages/web/src/features/settings/BranchBanner.tsx`, `packages/web/src/branch/branch-status.test.tsx`
- `packages/web/e2e/branch-markers-in-place.spec.ts` (new)

### Change Log

- 2027-01-02: Story 36.2 built (tree outlines and quick-view chip, list/wall/search/title markers, banner wording on record pages, reachable icon-only marks).
