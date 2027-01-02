# Story 36.3: "Changed on this branch" views and deleted records

Status: review

## Story

As the owner reviewing a branch,
I want one view per library that lists only what the branch touched, deleted records included, and a page for a
record the branch deleted,
so that a branch with hundreds of changes stays reviewable and nothing it removed is invisible.

## Acceptance Criteria

1. **Library row.** In Sources (`SourcesPanel`) and Albums (`AlbumsPanel`), off main and off snapshots, a
   "Changed on this branch" row sits under *Needs a date*: a `difference` tile in `--info-container` / `--info`
   (mockups `Sources`, `Album`), the count line "5 sources" / "2 photos" (every record of that library in the status
   map, deleted included), words by branch kind ("Changed on this hypothesis", "Changed in your workspace",
   "Changed in this workspace"). It is absent on main and on snapshots, and it shows whatever the "Show branch
   markers" preference says.
2. **The view.** Selecting the row opens the view as URL state through `useUrlState` like the other library jobs:
   `/collections?view=changed` and `/albums?view=changed` (a `Link`, so push); Back returns to the previous view.
   Sources shows the year list limited to the branch's new and changed sources; Albums shows the photo wall limited to
   the branch's new and changed photos. The title is the row's words; the meta line counts "5 sources · 2 new ·
   2 changed · 1 deleted" (parts with 0 left out). The filter button still refines the list (replace). In the view the
   chips show even with the preference off (the view is asked for, like the banner count). `view=changed` on main or a
   snapshot leaves the URL (replace) and shows the library's default view.
3. **Empty.** A view with nothing to show says "This branch hasn't changed any sources." / "…any photos." (hypothesis:
   "This hypothesis hasn't…"; workspace: "Your workspace hasn't…" / "This workspace hasn't…").
4. **Deleted group.** When the branch deleted records of that library (status map, `S-` / `PH-` ids), they are listed
   last under "Deleted on this branch" (heading in `--fg-3`): Sources as rows (dimmed title, the year from the old
   `document_date` when there is one, the line "Still on main until the branch is merged" by branch kind, the Deleted
   chip and a `compare_arrows` icon); Albums as wall tiles at 45 % opacity with the Deleted badge (thumbnail of the old
   front image, read from main). Names come from
   `GET /api/branches/changes?name=<branch>&kinds=deleted&types=source|photo&limit=200` (one request per view, under the
   `['branch-changes', branch, …]` key so the live refresh reaches it). More than 200 shows "Showing 200 of 340 · see all
   in History" (the link opens History's branch item with `kind=deleted`, push). A click opens the shared Main / Branch
   `CompareDialog`.
5. **Album and collection rows.** Off main with the preference on, a row in the library column whose album / collection
   holds new (or changed) records of the branch adds "· 2 new" (and "· 1 changed", as in the approved mockups) to its
   count line, the numbers in bold accent. Nothing on main, on a snapshot, or with the preference off.
6. **Deleted record page.** Opening the URL of a record (person, source, photo, album, collection, artifact, place)
   that is not on the branch:
   - marked `deleted` in the status map: instead of "not found" the page says "<Name> was deleted on this branch."
     plus "It stays on main until the branch is merged." (words by branch kind), with the Deleted chip after the name
     and `IdCopy`, a type icon on an `--error-container` disc (mockup `PhoneDeleted`), and two actions,
     *Compare with main* (the shared `CompareDialog`) and *Open it on main* (push, the viewed-branch parameter set to
     main: dropped when main is the default), as a full-width stack below 600 px. The name comes from
     `GET /api/diff?id=&from=<from_sha>&to=<branch>`, `from_sha` being the merge base from the status map's response.
     A box "Other records deleted here" lists up to 5 other deleted records of the branch, each linking to its own page.
   - not in the map but on main (main added it after the branch left; `GET /api/diff?id=&from=main&to=<branch>`
     answers `deleted`): "Added on main after this branch started." with *Open it on main*.
   - otherwise (and on main, snapshots): the page's existing "not found".
7. **Two taps.** For a branch that deleted a source, a photo and a person: library → Changed view → the row/tile
   (Compare), and tree → the banner's "deleted" link → History's row (Compare); tested in Playwright at 390, 768 and
   1280 px (and 360 px `@narrow` for the views and the deleted page) with the Back cases.
8. **History.** On a branch's page and on an abandoned hypothesis's page (`discarded/…` over HTTP) in History, each
   change row carries the ChangeMark of its kind (New / Changed / Deleted; moved: none) with the branch kind's phrase
   ("… on this hypothesis" for hypotheses), shown regardless of the preference and of the viewed branch; no markers
   appear elsewhere for an abandoned hypothesis. Snapshot lists stay unmarked.
9. **Cross-cutting.** ui-rules (360 px, tokens and Material Symbols only, names first / `IdCopy`, URL state only
   through `useUrlState` with Back tests), colour never alone (icon + word, aria-label), amber untouched, lint clean, no
   story markers in source comments, no real family data, no new routes or tools (pins unchanged), no new dependencies.

## Tasks / Subtasks

- [x] Branch status: keep `from_sha` with the map (`BranchStatus.fromSha`) (AC 6)
- [x] ChangeMark: `force` (show without an active branch / with the preference off) and `place` override (AC 2, 4, 8)
- [x] `branch/changed-view.ts`: words (row title, empty line, "still on main" line), per-library counts from the map,
      the deleted-list hook (AC 1–4)
- [x] Sources: library row, `view=changed` view (year list + deleted rows + overflow line), meta, redirect on main (AC 1–4)
- [x] Albums: library row, `view=changed` view (wall + ghost tiles), meta, redirect on main (AC 1–4)
- [x] PanelRow `sub` as a node; album / collection rows "· N new · N changed" (AC 5)
- [x] `branch/MissingRecord.tsx` and its use on person, source, photo, album, collection, artifact and place pages (AC 6)
- [x] History `ChangeList` marks (AC 8)
- [x] Unit tests (words, counts, views, deleted page states, history marks, off/main)
- [x] Playwright `e2e/branch-changed-views.spec.ts` (AC 7), incl. `@narrow`; screenshots 1280 / 360, light / dark

## Dev Notes

### What exists (Stories 36.1, 36.2)

- `packages/web/src/branch/branch-status.tsx`: `BranchStatusProvider` (first page of `/api/branches/changes`, `limit=1`,
  no filter) → `{ active, loaded, status, place }`; `useChangeStatus(id)`; `BranchStatusValue` for tests. The query key
  is `['branch-changes', branch, 'status']` (History's and live refreshes invalidate `['branch-changes', branch]`).
  The response also has `from_sha` (merge base) and `to_sha`; today only `summary.status` is kept. Add `fromSha`.
- `packages/web/src/ui/ChangeMark.tsx`: `ChangeMark` (`iconOnly`, `kind`, `long`, `focusable`), `useChangeMarker`,
  `CHANGE_MARK_STYLES` (deleted: `remove_circle`, `--error-container` / `--error`), `phraseInLabel`.
- `packages/web/src/api/diff.ts`: `getBranchChanges(name, { types, kinds, cursor, limit })`, `getEntityDiff(id, from, to)`;
  `BranchChanges.from_sha`, `summary.status`.
- `packages/web/src/ui/CompareDialog.tsx`: the shared Main / Branch dialog (id, from, to, labels, columns, unchangedText).
- Banner (`features/settings/BranchBanner.tsx`): count links go to `/history?branch_name=<b>&kind=<k>`; History's
  `BranchDetail` filters by `kind` (replace) and its `ChangeList` rows open `CompareDialog`.
- The server side is complete: `kinds` filter, `discarded/…` over HTTP, `/api/diff` with a SHA. No API change.

### Surfaces (read before changing)

- **Sources**: `features/collections/SourcesPanel.tsx` (library rows; `jobOf` decides the selected job),
  `CollectionsPage.tsx` (`view` from `url.get('view')`: `sources` → all; add `changed`; `AllSourcesView`, `YearList`,
  `SourceRow` with the 36.2 marks; the reader opens with `read=`), `source-library.ts` (`LibrarySource` has `id`,
  `year`, `sort_key`, `title`…).
- **Albums**: `features/albums/AlbumsPanel.tsx`, `AlbumsPage.tsx` (`view=photos`; `LibraryView` kind `gallery|photos`;
  add `changed`), `PhotoWall.tsx` (`ChangeBadge`), `library.ts` (`lib.all`, `subtree`).
- **PanelRow** (`ui/PanelRow.tsx`): `sub: string` → `ReactNode`.
- **Record pages**: `PersonView` / `SourceView` have `NotFoundSurface` on `ERROR_TYPES.not_found`; `ArtifactView`,
  `PlaceView` show `ProblemDetailsDisplay` for every error (add not-found detection, else unchanged);
  `PhotoViewerPage` (`q.isError`), `AlbumsPage` `AlbumView` (`q.isError`), `CollectionsPage` ("Collection not found"
  when the collection is not in the library).
- **Thumbnails**: `AttachmentThumb` uses `getAttachmentThumbnailUrl` / `attachmentFileUrl` (both add the viewed branch):
  add an optional `branch` prop so a ghost tile reads main's copy. The deleted photo's front attachment id is in the
  deleted change's `fields` (`path: '/front'`, `before.attachment_id`).
- **History** `features/history/HistoryPage.tsx` `ChangeList` (rows: type icon, name, `changeLine`, Compare, IdCopy):
  add an optional `marks` (the place words) prop; `BranchDetail` passes the branch's place, `AbandonedDetail`
  "on this hypothesis"; `SnapshotDetail` none.

### Decisions

- Library scope: Sources = `source` records, Albums = `photo` records (rows and the deleted group). Changed or new
  collections and albums are marked on their panel rows (36.2); deleted albums and collections are reached through the
  banner's "deleted" link (History), like deleted people.
- The year of a deleted source comes from the old `document_date` (first four-digit year in its value); "–" otherwise.
- The "Other records deleted here" box and the per-library deleted list read the same kind of request (`kinds=deleted`);
  the box asks for 6 so it can show 5 others.
- The mockup's "On main: born 1856, Bremen · 1 source · 2 relations" line is left out (it needs a main-side record read
  per type); the name, chip and actions carry the page.

### Testing

- Vitest co-located: words and counts (`changed-view.test.ts`), the Sources / Albums views and rows with
  `BranchStatusValue` and mocked fetch, `MissingRecord` states (deleted, added on main, unknown, main), History marks.
- Playwright: `packages/web/e2e/branch-changed-views.spec.ts`. The app has no delete for people or sources, so the spec
  makes the branch with git (as a branch made elsewhere would be): it creates an invented person and source on main
  over the API, makes the branch ref with git plumbing in the scratch repo (path written by `serve.mjs` to
  `e2e/.repo-path`, gitignored, removed on exit) with those two files removed, then deletes the seeded photo on the
  branch over the API. `E2E_PORT=3995`.

### References

- `_bmad-output/planning-artifacts/epics.md` Epic 36, Story 36.3
- `_bmad-output/planning-artifacts/ux-branch-record-markers.md` (Per surface: Library column, Photo wall, Deleted record
  page; Words; Data 3–4; Mockups approved)
- Mockups https://claude.ai/artifact/Vi8yj4mc4WksuMQtnZvuBK: `Sources` (library row, the view, the deleted group),
  `Album` / `PhoneAlbum` (row, count line "· 1 new · 1 changed"), `PhoneDeleted` (the deleted page), `rl.css`
  (`.tile.chg`, `.r.gone`, `.ph-t.gone`, `.s b`)
- `_bmad-output/implementation-artifacts/36-1-…md`, `36-2-markers-in-place.md`
- `docs/ui/ui-rules.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- `DELETE /api/photos/:id` from Playwright needs the request without `content-type` (Fastify refuses an empty JSON body), as 36.1's spec does.
- The dark theme flips `--neutral-100` to a dark value, so a caption in `--neutral-100` over a faded ghost tile was
  unreadable in dark: the ghost tile's name sits on a `--surface` pill in `--fg-2` instead.
- `TreeExplorer.test.tsx` › "re-centring on someone else pushes" timed out (5 s) in the full run; it fails the same way
  with this story's changes stashed (2 of 2 runs) and passes alone: a timing flake under load, not from this story.
- Full Playwright first run: `branch-markers.spec.ts` counted `[data-testid^="history-change-"]`, which also matched the
  new History mark ids (`history-change-mark-…`): renamed to `history-mark-<id>`. `code-split.spec.ts` "leaving the
  tree…" failed once on desktop and passed on the rerun (flake).

### Implementation Plan / decisions

- **Status map**: `BranchStatus.fromSha` (the merge base from the same first page), for the deleted page's name.
- **ChangeMark** `force` (shown off a branch and with the preference off) and `place` (words for another branch);
  `useChangeMarker(id, kind, { force, place })`. Used by the Changed views (their chips show with the preference off:
  the view is asked for, like the banner count), the deleted groups, the deleted page and History.
- **`branch/changed-view.ts`**: words by branch kind (title, empty line, "Still on main until…"), per-library counts from
  the map (`S-` sources, `PH-` photos), the meta line, `useDeletedRecords` (`kinds=deleted&types=<lib>&limit=200`, key
  under `['branch-changes', branch, …]` so the live refresh and History's invalidations reach it), the old year
  (`/document_date`) and front image (`/front`) of a deleted record from its change's `fields`.
- **Sources** `/collections?view=changed` and **Albums** `/albums?view=changed`: the Library row under *Needs a date*
  (`difference` tile in `--info-container` / `--info`, count of that library's records in the map incl. deleted) only
  while `active`; the row is a `Link` (push). The view reuses the year list / photo wall limited to the branch's new
  and changed records (the filter still refines them), then "Deleted on this branch": source rows (dimmed, year, "Still
  on main…", Deleted chip, `compare_arrows`) or ghost tiles (main's thumbnail via `AttachmentThumb fromMain`, 45 %
  opacity, Deleted badge). A click opens the shared `CompareDialog` (`useBranchCompareProps`, the banner's words).
  Over 200: "Showing 200 of N · see all in History" (History filtered to deleted, push). `view=changed` on main or a
  snapshot is dropped from the URL (replace).
- **Album and collection rows**: `PanelRow.sub` is a node; `BranchCountSuffix` adds "· 2 new · 1 changed" (bold accent,
  as the mockups `Sources` / `Album`) while active and the preference is on.
- **`branch/MissingRecord.tsx`**: on a not-found read off main, `deleted` in the map → the deleted page (type icon on an
  `--error-container` disc, name from `/api/diff?from=<from_sha>&to=<branch>`, IdCopy, Deleted chip, "… was deleted on
  this branch. It stays on main until the branch is merged.", *Compare with main*, *Open it on main* via
  `useGoToBranch(main)` (push), full-width stack below 600 px, "Other records deleted here" with up to 5 links);
  not in the map but `/api/diff?from=main` says `deleted` → "Added on main after this branch started." with *Open it on
  main*; else the page's own not-found. Wired into person, source, photo, album, collection, artifact and place pages
  (artifact and place gained a not-found check; other errors unchanged). On main and snapshots no request.
- **History**: `ChangeList` takes `marks` (place words); branch pages pass the branch's place, the abandoned hypothesis's
  page "on this hypothesis"; each row gets the forced ChangeMark of its kind (moved: none), icon-only below 600 px.
  Snapshot lists unmarked.
- **Scope**: Sources = sources, Albums = photos. Deleted albums, collections and people are reached through the banner's
  counts (History), like the tree's deleted people.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created
- Verification: `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 warnings, existing
  scripts' console); `CI=1 npx vitest --run --maxWorkers=3`: 521 files passed, 1 failed (the TreeExplorer flake above),
  3 skipped; 4984 tests passed, 1 failed, 1 expected fail, 43 skipped; new tests 13 (changed-view 3, changed-views 10).
  Playwright full run: 414 passed, 6 skipped, 6 failed (5 × branch-markers test-id collision, fixed; 1 code-split
  flake); rerun of branch-markers + code-split + branch-changed-views after the fix: 79 passed. New spec 28 tests
  (5 projects, incl. phone-360).
- All ACs built (details under Implementation Plan). No API, route or tool change; no new dependency.
- Deviations from the mockups: the deleted page leaves out the "On main: born 1856, Bremen · 1 source · 2 relations"
  line (it needs a main-side read per type); the ghost tile's name is on a surface pill (readable in dark) instead of the
  wall's gradient caption; the tree's thin banner strip has one "N changed" link (36.1), so the tree path is that link,
  then History's row (two taps), rather than a "deleted" link.
- Screenshots checked (1280 and 360/390, light and dark): Sources Changed view with the deleted group, Albums Changed
  view with a ghost tile, the deleted person page (phone stack, disc, chip, "Other records deleted here"), History's
  marked rows. They match the mockups `Sources`, `Album`, `PhoneDeleted`.

### File List

- `_bmad-output/implementation-artifacts/36-3-changed-on-this-branch-views-and-deleted-records.md` (new)
- `.gitignore`
- `packages/web/e2e/serve.mjs`
- `packages/web/e2e/branch-changed-views.spec.ts` (new)
- `packages/web/src/branch/branch-status.tsx`
- `packages/web/src/branch/changed-view.ts` (new), `packages/web/src/branch/changed-view.test.ts` (new)
- `packages/web/src/branch/ChangedParts.tsx` (new)
- `packages/web/src/branch/MissingRecord.tsx` (new)
- `packages/web/src/branch/use-branch-compare.ts` (new)
- `packages/web/src/branch/changed-views.test.tsx` (new)
- `packages/web/src/ui/ChangeMark.tsx`, `packages/web/src/ui/PanelRow.tsx`
- `packages/web/src/features/attachments/AttachmentThumb.tsx`
- `packages/web/src/features/collections/CollectionsPage.tsx`, `packages/web/src/features/collections/SourcesPanel.tsx`
- `packages/web/src/features/albums/AlbumsPage.tsx`, `packages/web/src/features/albums/AlbumsPanel.tsx`, `packages/web/src/features/albums/PhotoWall.tsx`
- `packages/web/src/features/history/HistoryPage.tsx`
- `packages/web/src/features/person/PersonView.tsx`, `packages/web/src/features/source/SourceView.tsx`
- `packages/web/src/features/photos/PhotoViewerPage.tsx`, `packages/web/src/features/artifact/ArtifactView.tsx`, `packages/web/src/features/place/PlaceView.tsx`

### Change Log

- 2027-01-02: Story 36.3 built (Changed on this branch views in Sources and Albums with the deleted group, album and
  collection row counts, the deleted / added-on-main record page, marked History change lists).
