# Story 36.3: "Changed on this branch" views and deleted records

Status: done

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

- Code review fixes (2027-01-02, after merging `dev` with 36.2's review fixes into `lane-e`): see Review Findings.
  The deleted page decides from git, not from the status map: the record where the branch left main means the branch
  deleted it (the map is read again if it lags), not there but on main now means main added it later; main having
  deleted it too is said, with no *Open it on main*, and Compare (page and lists) then compares from the merge base.
  The live refresh invalidates the whole `['branch-changes', branch]` family; the deleted lists also follow the map
  (their key carries a fingerprint of the map's deleted ids). A map that could not be read shows "This branch’s
  changes couldn’t be loaded." with Try again (views), "Couldn’t be loaded" (library row), and the page's own "not
  found" (record pages). `view=changed` waits for a workspace user's default branch (`useViewedBranchSettled`). The
  filter refines the deleted group (old year, people, kind, place; files / needs leave none) and the meta line counts
  what it leaves ("2 of 5 sources · …"). Deleted records are listed by their old date (as the index reads it). The
  tree's strip's one count link opens History filtered to deletions when the branch deleted records (the row is
  the second tap; History's "All" shows the rest); "see all in History" keeps the library (`type=`,
  new on History's branch page with a chip that clears it). Ghost thumbnails ask `branch=main` and never fall back
  to the original. The album, collection and photo deleted pages keep their panel toggle / way back.
- TreeExplorer › "re-centring on someone else pushes": not slowness. Profiled with React's Profiler (6 renders of
  `/tree/p-mo` plus the move animation, twice each): 36.2's `CardButton` costs ~64 ms against ~62 ms without it (3 %).
  The test failed 2/8 with the pre-36.2 `TreeExplorer.tsx` and 3/8 with the current one: a race in the test. It waited
  for `router.state` (updated at once), but the router hands the location to React as a transition, which the cards'
  260 ms move animation (a frame-by-frame state update) keeps interrupting; pressing Back before the push was
  rendered folds both navigations into one, so the screen never sees the person change. The test now waits for the
  rendered location (a `useLocation` probe next to the explorer) before Back and after it: 0/10 failures, 41 ms.
- Verification (final tree): `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors
  (4 warnings, existing scripts' console); `CI=1 npx vitest --run --maxWorkers=3` twice: 522 files passed, 3 skipped;
  5012 tests passed, 1 expected fail, 43 skipped (both runs clean); full Playwright (`E2E_PORT=3995`): 445 passed,
  6 skipped, 0 failed (6.1 min); `npx playwright test --list`: 451 tests in 8 files, no server needed.
- Screenshots looked at after the fixes (1280 and 360, light and dark): Sources and Albums Changed views (deleted
  row, ghost tile, pill caption readable in dark), the deleted person and deleted photo pages (photo keeps its
  "Albums" way back; full-width stack at 360), the tree's strip at 360 (one row; a first try with a second
  "N deleted" link scrolled sideways at 360 and broke 36.1's one-link strip, so the count link filters instead, and
  the strip's buttons may wrap rather than overflow).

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
- Review fixes: `packages/web/src/branch/workspace-default.ts`, `packages/web/src/ui/CompareDialog.tsx`,
  `packages/web/src/features/settings/BranchBanner.tsx`, `packages/web/src/features/attachments/AttachmentThumb.test.tsx`,
  `packages/web/src/features/history/history-fixes.test.tsx`, `packages/web/src/features/history/hypotheses.test.tsx`,
  `packages/web/src/features/tree/TreeExplorer.test.tsx` (and the files above)

### Change Log

- 2027-01-02: Code review: merged `dev` (36.2 review fixes) into `lane-e`; 26 patches applied (one from the merge), 9 deferred, 6 dismissed
  (see Review Findings); status done.
- 2027-01-02: Story 36.3 built (Changed on this branch views in Sources and Albums with the deleted group, album and
  collection row counts, the deleted / added-on-main record page, marked History change lists).

### Review Findings

Code review 2027-01-02 of commit 231750a (Blind Hunter 19, Edge Case Hunter 16, Acceptance Auditor 13: 48 raw
findings, 39 after dedupe). The owner pre-approved applying all patches. 25 patch, 8 defer (plus 36.2's carried
"2 fields" sentence), 6 dismiss; one more patch came from the merge. Fixed on the tree after `git merge dev` (94951cd).

- [x] [Review][Patch] Live refresh reached only the status map, not the deleted lists, the missing-record query or "Other records deleted here"; the overflow line could lie (edge 1, audit 1) [branch-status.tsx, changed-view.ts] — live events invalidate the whole `['branch-changes', branch]` family; the deleted lists' key carries a fingerprint of the map's deleted ids (previous list kept meanwhile), so the list never lags the counts.
- [x] [Review][Patch] A failed status map left endless skeletons (edge 2, audit 10) [changed-view.ts, CollectionsPage.tsx, AlbumsPage.tsx, SourcesPanel.tsx, AlbumsPanel.tsx, MissingRecord.tsx] — 36.2's `failed` / `reload`: the views say "This branch’s changes couldn’t be loaded." with Try again, the library row "Couldn’t be loaded", record pages fall back to their own "not found".
- [x] [Review][Patch] `view=changed` was dropped while a workspace user's default branch was still opening (edge 3, blind 9) [workspace-default.ts, CollectionsPage.tsx, AlbumsPage.tsx, MissingRecord.tsx] — `useViewedBranchSettled()`; the view shows its placeholder until the branch is known, the deleted page waits too.
- [x] [Review][Patch] "Stays on main" and Open on main / Compare when main deleted the record too (blind 4, edge 4) [MissingRecord.tsx, CompareDialog.tsx, use-branch-compare.ts] — main is read as well: "Main has deleted it too.", no *Open it on main*; the compare dialog falls back to the merge base (`missing`) and says "Main no longer has it either. This is how it was when this branch started." (page and the Changed views' rows and tiles).
- [x] [Review][Patch] "Added on main" vs "deleted here" decided from a possibly stale map, and the wrong answer cached (blind 3, edge 5) [MissingRecord.tsx] — decided from git: the record at the merge base means deleted here (then the map is reloaded), absent there but on main means added on main; both answers are keyed by their point and refreshed with the family.
- [x] [Review][Patch] Ghost thumbnails relied on the server's default branch (blind 1) [AttachmentThumb.tsx] — `branch=main` explicitly; unit test.
- [x] [Review][Patch] Failed ghost thumbnails fell back to full originals, up to 200 at once (blind 2) [AttachmentThumb.tsx] — main's copy goes straight to the fallback icon; unit test.
- [x] [Review][Patch] Blank Changed view while the deleted list loads, fails or disagrees (edge 6, blind 11, audit 11) [ChangedParts.tsx, CollectionsPage.tsx, AlbumsPage.tsx] — the deleted group shows from the map's count with a placeholder, the error with Try again, or "Showing 0 of N · see all in History"; new or changed records the library doesn't list yet say so.
- [x] [Review][Patch] The filter ignored the deleted group and the counts (blind 10, edge 8) [changed-view.ts, CollectionsPage.tsx, AlbumsPage.tsx] — `deletedMatches` (old year, people, source kind, place; a files / needs filter leaves none); meta "2 of 5 sources · 1 new · 1 deleted"; "No matches" only when nothing at all matches.
- [x] [Review][Patch] "see all in History" dropped the library's type (edge 9) [ChangedParts.tsx, HistoryPage.tsx] — `&type=source|photo`; History's branch page narrows to it with a "Sources only ×" chip (replace), the parameter leaves the URL where it doesn't apply; unit test.
- [x] [Review][Patch] Tree → deleted record not reliably two taps (audit 2) [BranchBanner.tsx] — when the branch deleted records, the strip's "N changed" link opens History filtered to them (its label says so: "Open the deleted ones in History"); the strip stays one row (its buttons may wrap rather than overflow); e2e in both specs.
- [x] [Review][Patch] "Other records deleted here" filled with attachments / evidence before limiting (edge 7) [MissingRecord.tsx] — asks only for types with a page (`types=person,source,photo,album,collection,artifact,place`).
- [x] [Review][Patch] Deleted album / collection / photo pages lost the page's chrome (blind 16, edge 14) [MissingRecord.tsx, AlbumsPage.tsx, CollectionsPage.tsx, PhotoViewerPage.tsx] — `chrome`: the panel toggle (wide), "All albums" / "All collections" (phones), the photo viewer's way back to its album.
- [x] [Review][Patch] Deleted source rows didn't name their action (blind 17) [CollectionsPage.tsx] — aria-label "…, deleted on this branch. Still on main…. Compare with main", like the ghost tiles; unit test.
- [x] [Review][Patch] Ghost fallback icon nearly invisible in dark mode (edge 16) [AlbumsPage.tsx] — only the image is faded; the icon stays at full strength in `--fg-2`.
- [x] [Review][Patch] Raw `borderRadius: 999` (audit 8) [AlbumsPage.tsx] — `var(--radius-full)`.
- [x] [Review][Patch] Sources and artifacts had no type icon on the deleted page's disc (audit 6 part) [MissingRecord.tsx] — `description`, `inventory_2`.
- [x] [Review][Patch] `deletedYear` took the first four digits of the stringified value (blind 18, edge 10) [changed-view.ts] — mirrors the index's date key (value, a range's `from`; else `date_published`; a photo's `date`); deleted lists sorted by it; unit tests.
- [x] [Review][Patch] A server error on the missing-record read showed as "not found" (edge 13) [MissingRecord.tsx] — the problem with Try again; only 404s fall back.
- [x] [Review][Patch] The library row dropped the active filter (edge 15) [SourcesPanel.tsx, AlbumsPanel.tsx] — keeps it, like All sources / All photos (not a job's filter).
- [x] [Review][Patch] The e2e spec read `.repo-path` at import (blind 5, edge 11) [branch-changed-views.spec.ts] — read in `beforeAll`; `playwright test --list` works without a server.
- [x] [Review][Patch] One `.repo-path` shared by concurrent servers, left stale after a kill (blind 6, edge 11) [serve.mjs, .gitignore] — `.repo-path-<port>`; files pointing at a gone folder are removed at start.
- [x] [Review][Patch] The spec's git inherited `GIT_DIR` / `GIT_WORK_TREE` / `GIT_INDEX_FILE` and the developer's global config (blind 7, edge 12) [branch-changed-views.spec.ts] — strips the repo-redirecting variables (core's `REPO_REDIRECTING_GIT_ENV` list plus `GIT_CEILING_DIRECTORIES`), `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, `-c commit.gpgsign=false -c core.hooksPath=/dev/null`.
- [x] [Review][Patch] AC 8 only partly tested (audit 4) [hypotheses.test.tsx] — the abandoned hypothesis's page asserts the row's mark "New on this hypothesis".
- [x] [Review][Patch] No full green suite after the test-id change; a TreeExplorer test "flake" (audit 12) — full Vitest twice and the full Playwright suite on the final tree (Completion Notes); the TreeExplorer test's race found and fixed (Completion Notes).
- [x] [Review][Patch] Merge with 36.2's review fixes: deleted rows and "Other records deleted here" use one mark per row (`phone`) and `inRow`; forced marks also name the photo wall's tile link [CollectionsPage.tsx, MissingRecord.tsx, PhotoWall.tsx].
- [x] [Review][Defer] The mockup's "On main: born 1856, Bremen · 1 source · 2 relations" line (audit 6) — deferred: **owner decision** (needs a main-side read per record type; or accept leaving it out).
- [x] [Review][Defer] Deleted people, albums and collections reached only through History, not a library's Changed view (audit 3) — deferred: **owner decision** (the UX spec names deleted people in "the Changed view"; a People / Albums-and-collections Changed view is its own piece).
- [x] [Review][Defer] The per-record "was changed on this branch: 2 fields" sentence (36.2 audit 3, carried) — deferred: **owner decision**, still needs a per-record diff read.
- [x] [Review][Defer] Ghost tile caption on a `--surface` pill instead of the wall's gradient (audit 7) — deferred: owner confirms the deviation (the gradient caption is unreadable over a faded tile in dark).
- [x] [Review][Defer] No `IdCopy` on deleted rows, ghost tiles and "Other records deleted here" links (audit 9) — deferred: consistent with the library's own rows and tiles, which have none; decide for all rows at once.
- [x] [Review][Defer] Screenshots are looked at, not kept (audit 5) — deferred: no screenshot-assertion setup in the repo; a visual-regression story would add one.
- [x] [Review][Defer] With more than 200 deleted records of a library, a filter counts only the listed 200 — deferred: needs the filter on the server (`/api/branches/changes` has no field filters).
- [x] [Review][Defer] Tree: Back pressed within the cards' 260 ms move animation after a re-centre can leave the view on the later person while the URL shows the earlier one (found with the TreeExplorer test race) — deferred: the URL sync effect keys on the rendered location; a fix (navigate with `flushSync`, or re-check the handled key after the commit) touches the tree's URL model.
- [x] [Review][Defer] Two extra requests when a deleted page opens a sibling (blind 19) — deferred: info only; sharing the 200-item cache would couple the page to the library views.
- Dismissed (6): photo delete removes a blob main still uses (blind 8: `executeDeletePhoto` removes records, never blobs); two selected rows on the Changed view (blind 12: `jobOf` is null off `all`); `PanelRow.sub` as a string (blind 13: only rendered as a child); id injection into `/api/diff` (blind 14: the client encodes, core checks `ID_SHAPE`, 400 otherwise); a 404 revealing a name (blind 15: `/api/diff`, `/api/branches/changes` and the entity reads are all `read`); spec wording deviations and scope additions (audit 13, info).

