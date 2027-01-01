# Story 35.13: Shared web building blocks

Status: review

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story, lane B worktree ~/src/am-lane-b on branch lane/b from dev 42247f4; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.13 (and Epic 36, which reuses these blocks); architecture-review-2027-01-01.md C-5 (verified against the code below); deferred-work.md items assigned to 35.13 (29.5 History panel IdCopy, 35.9 update dialog "all main's / all the branch's", 35.9 dialog vanishing when the branch is discarded, 35.9's ~25 dialogs not full screen on phones, 35.9 `ui/use-full-screen-dialog.ts` to absorb); docs/ui/ui-rules.md; the owner-approved Rootline Design System artifact (LibraryPanel, PageTitleRow). -->

## Story

As the owner (and as the developer of Epic 36, which builds on these pieces),
I want the web app's repeated dialogs, the side-panel toggle and layout, the title row, library rows, relative times and the review queue's URL state to exist once in `ui/`,
so that every screen behaves the same way, a fix lands everywhere at once, and the branch-marker work can reuse the blocks instead of copying them again.

## Scope

**In:** C-5 as verified: one dialog frame that goes full screen below `sm` (absorbs `ui/use-full-screen-dialog.ts`) used by every dialog; one confirm/reason dialog for the seven hand-written reason/confirm dialogs; shared merge-dialog parts for History's *Merge into main…*, *Update from main* and the branch review's merge; one `relativeTime` (short style) instead of four copies; one side-panel hook, toggle and layout instead of four copies; `TitleBar` / `AddFab` / `Head` (two full copies) and `PanelRow` / `LibIcon` / `SheetHandle` / `CompareDialog` / `EntityDiff` / `MergeConflictField` (imported across features) moved to `ui/`; the review queue's filter and page read and written through `useUrlParams` only (the zustand filter store and the three-way sync effect removed). Deferred fixes that belong here: History panel rows get `IdCopy` (29.5 deferral); *Update from main* gets "Take main's for all" / "Keep the branch's for all" and pages its conflicts (35.9 deferral); a merge or update dialog stays open, and says so, when the branch disappears under it (35.9 deferral); the ~26 remaining dialogs go full screen on phones (35.9 deferral). For Epic 36: the avatar menu's switch row becomes a `MenuSwitchItem` so 36.1 adds "Show branch markers" in one line; `ui/` is the home for 36.1's `ChangeMark`.

**Out (recorded, not done here):** `ChangeMark`, the banner count and the preference store (Epic 36); `IdCopy` on album and collection panel rows (same rule 3.2 gap; the owner-approved LibraryPanel design shows none, so it waits for a design decision; the `PanelRow` slot makes it one prop); moving the albums/collections filter parts (`ChipGroup`, `GroupTitle`, `YearInput`, `albums/library.ts` decades) — library-internal, shared by the two library screens only, better moved with 36.3's Changed view; per-record "all main's" buttons in the update dialog (global buttons + per-field choices cover it); the branch review page's conflicts (only the focused record is expanded, so it does not render hundreds at once); review-row accessible names carrying the ULID (tests pin them; no queue rework of the rows here); code splitting (35.14); dead code (35.10; `source/AttachmentEditor.tsx` is dead and left as is); a shared render helper for tests (35.16). No server route, MCP tool, schema, capability or dependency change.

## Evidence (verified against the code at 42247f4)

- **Dialog frames.** 49 `<Dialog` sites in 28 files. Full screen below `sm` today: History's six (`HistoryDialogs.tsx` local `usePhone()`), `CompareDialog`, `UnusedFileDialog`, review-queue `ReasoningDialog` (own `useMediaQuery`), the seven review dialogs and `ConfirmDeleteDialog` via `ui/use-full-screen-dialog.ts` (Story 35.9). Not full screen (ui-rules §4.4): `use-navigation-guard.tsx`, `RootlineShell.tsx` (log out everywhere), `McpSettingsPanel`, `DisambiguationView`, `GalleryUploadModal`, `person/modals/ModalShell` (photo/source/artifact/relative modals), `EditRelationshipsPage` ×2, `EditCoreProfilePage` ×2, `AboutDialog`, `AcquisitionRecordsList`, `AcquisitionRecordEditor`, `CustodyChainTimeline`, `CustodyChainEditor`, `CreateArtifactDialog`, `DeleteUnusedFilesDialog`, `UsersPage` ×3, `TokensPage` ×3, `MediaViewerDialog`, `CollectionDialog`, `AddSourcesDialog`, `SourceReader` (link a person), `EditSmartGroupDialog`, `SaveSmartGroupDialog`, `DeleteSmartGroupConfirm`, `AlbumDialog` (and dead `AttachmentEditor` ×2). The theme already drops the phone margin for a full-screen paper (`theme/rootlineTheme.ts` `MuiDialog`).
- **Seven reason/confirm dialogs.** `review-queue/ReasoningDialog.tsx` (branch record approve/reject, branch merge), `history/HistoryDialogs.tsx` `ReasonDialog` (undo a record's merge, revert a merge), `HistoryPage.tsx` discard/abandon = `ConfirmDeleteDialog` + its own `TextField` and a thrown "Say why" error, `disambiguation/DisambiguationView.tsx` `CandidateReasoningDialog` (⌘↵ submits), review-queue `ApproveDialog`, `RejectDialog`, `BulkApproveDialog`, `BulkRejectDialog` (frame + one reasoning field each, around their own mutations). `ui/ConfirmDeleteDialog.tsx` is the plain confirm (albums, collections, History snapshot delete, disambiguation).
- **Merge dialog twice.** `HistoryDialogs.tsx` `MergeDialog` (plan preview, records list with "Show all", problems as lines, keep-branch checkbox + sentence, `STALE_PLAN` refetch) and `BranchReviewView.tsx` merge `ReasoningDialog` (counts, implicit approvals, keep-branch checkbox + the same sentence, problems with "and N more", `STALE` handling); `UpdateFromMainDialog` repeats the records list, `PlanRecord`, problem lines and "and N more".
- **`relativeTime` ×4** (the review said five; `BranchReviewList`/`BranchReviewView` import the table's): `SpotCheckModal.tsx:58`, `StagedWriteProvenancePanel.tsx:20` (future → "just now"), `ReviewQueueTable.tsx:41` (exported), `BatchHeader.tsx:46` — all the short style ("5m ago", "3d ago"); `ui/format-relative-time.ts` is the long style ("5 minutes ago") used by nine other screens.
- **Panel toggle ×4 + layout ×3.** The `localStorage` hidden flag + sheet state + toggle in `HistoryPage.tsx:159`, `CollectionsPage.tsx:104`, `AlbumsPage.tsx:99`, `TreeExplorer.tsx:99` (flag only); the same `left_panel_close/open` `IconButton` in the first three; the same `aside` (width transition, reduced motion) / bottom `Drawer` (90 dvh, 24 px corners, safe area, `SheetHandle`) layout in the first three.
- **Title row ×2.** `TitleBar`, `AddFab`, `Head` in `CollectionsPage.tsx:249-304` (exported; History imports them from that page) and private copies in `AlbumsPage.tsx:232-295` (only the title/meta test ids and the FAB icon differ). `PanelRow`/`LibIcon` live in `albums/AlbumsPanel.tsx` (used by Sources and History), `SheetHandle` in `albums/FilterPopover.tsx` (used by Collections and History), `CompareDialog` in `history/` (used by `settings/BranchBanner.tsx`), `EntityDiff` and `MergeConflictField` in `review-queue/` (used by History).
- **Review-queue URL state.** `use-review-queue-filter-store.ts` (zustand) + `use-review-queue-url-sync.ts` (three effects, two `eslint`-style exhaustive-deps exclusions, a last-written ref) mirror `status`, `batch_id`, `proposed_by_agent`, `entity_type`, `surety`, `page` into the URL with replace; `ReviewQueueFilterBar` reads the store; `SpotCheckModal` and `BulkApproveDialog` take the filter as a prop.
- **History panel rows** have no `IdCopy` (`PanelRow` has no slot; a button inside its link would be invalid HTML).
- **Update dialog** renders every conflicted record and field at once and has no global choice; **BranchDetail** (with its dialogs) unmounts when the branch leaves the list (discarded or merged elsewhere), also mid-request.
- **Avatar menu** builds the Dark mode switch row inline (`shell/RootlineShell.tsx:398`); 36.1 adds a second one under it.

## Acceptance Criteria

1. **One dialog frame (`ui/AppDialog.tsx`).** `AppDialog` is MUI's `Dialog` that goes full screen below `sm` unless the caller passes `fullScreen` explicitly; `useFullScreenDialog()` moves into it (the separate `ui/use-full-screen-dialog.ts` is removed, its test moves). Every dialog in `packages/web/src` uses `AppDialog` (the list in Evidence, the already full-screen ones included), so all of them are full screen below 600 px and unchanged above. ESLint refuses importing `Dialog` from `@mui/material` outside `ui/AppDialog.tsx` (error), and `docs/ui/ui-rules.md`'s enforcement table says so. Unit test: full screen at 390 px, not at 1280 px, explicit `fullScreen` wins.
2. **One confirm/reason dialog (`ui/ConfirmDialog.tsx`).** A form dialog with a title, content, an optional reasoning field (`required` or optional label "Reasoning (required/optional)" unless given, placeholder, `maxLength`, optional counter, `minRows`, seed text on open), confirm label and colour, Cancel, busy state (spinner, no closing while busy), ⌘/Ctrl+Enter submits when allowed. Two modes: **managed** (`onConfirm` returns a promise: busy until it settles, a thrown error is shown in the dialog and it stays open, success closes it) and **controlled** (`busy`, `error` and `open` from the caller, for dialogs around a mutation). Slots: `children` above the field, `after` below it, `extraActions` before Cancel, `confirmDisabled`. Test ids keep every existing one (`testId`, `${testId}-title`, field and confirm ids overridable). `ConfirmDeleteDialog` becomes a thin wrapper (same props, same `confirm-delete` id). Users: BranchReviewView (record approve/reject, merge), History's undo/revert (old `ReasonDialog` removed), History's discard/abandon (field with its 2000 counter, no thrown "Say why": confirm disabled until a reason is typed), DisambiguationView's candidate dialog (label, helper and "Mark as candidate (⌘↵)" kept), Approve/Reject/Bulk approve/Bulk reject (frame and field only; mutations, optimistic updates, navigation and "Try again" unchanged). `review-queue/ReasoningDialog.tsx` is removed. Unit tests for both modes, required/optional, counter, ⌘↵, error stays open, busy blocks close.
3. **Shared merge parts (`ui/merge-parts.tsx`).** `PlanRecord` (name or `unknownLabel` + note + `IdCopy`), `PlanRecordList` (first 50, "Show all N records"), `ProblemAlert` (message + lines), `problemLines(err, names)` (each problem / conflict / id named by record, first 20, "and N more"), `KeepBranchField` (checkbox + the "Every record …/Main gets one change …" sentence in branch or hypothesis words) and the stale-refusal code sets. History's `MergeDialog`, `UpdateFromMainDialog` and BranchReviewView's merge dialog use them; their flows (dry run, `tip`/`main`, stale refetch, implicit approvals, deletions checkbox) are unchanged. History's merge problems are now named by record (they were bare details). `MergeConflictField`, `EntityDiff` and `CompareDialog` move to `ui/` (with the conflict helpers they need from `review-queue/branch-review.ts`: `canEditConflict`, `conflictLabel`, `editedResolution`, `editSeed` → `ui/merge-conflict.ts`, re-exported where the queue imports them today); their tests move with them.
4. **Update from main: all at once, and paged (35.9 deferral).** With conflicts, the dialog offers *Take main's for all* and *Keep the branch's for all* (outlined buttons, 40 px) which set every conflict's choice (an edited value is replaced); per-field choices still work afterwards. Conflicted records show 20 at a time with "Show 20 more (N left)"; choices on records not shown are kept and counted in "N fields still to choose". Unit tests.
5. **The dialog stays when the branch goes (35.9 deferral).** While *Merge into main…* or *Update from main* is open, a branch that leaves the branch list (discarded or merged in another tab or by someone else) keeps its page and the dialog mounted; the dialog says "This branch is gone: it was discarded or merged elsewhere. Nothing was changed here." and its confirm is disabled; a request in flight settles and shows its answer. Closing the dialog then shows "Branch not found" as today. Your own successful merge that closes the branch is unaffected (the message never shows while busy or after success). Unit test.
6. **One relative time.** `ui/format-relative-time.ts` gains `formatRelativeTimeShort(iso, now?)` with today's short output ("12s ago", "5m ago", "3h ago", "4d ago"; an unparseable value is returned as given); the four copies are removed and their screens import it. Only difference: a future time reads "just now" on every screen (only the provenance panel did; the others showed "-3s ago"). Unit tests.
7. **One side panel (`ui/side-panel.tsx`).** `usePanelHidden(storageKey)` (the remembered flag, private-mode safe), `useSidePanel({ storageKey, wide })` (hidden flag + phone sheet: `panelOpen`, `sheetOpen`, `setSheetOpen`, `togglePanel`, `closeSheetOnPhone`), `PanelToggle` (the `left_panel_close`/`left_panel_open` button with `aria-expanded`/`aria-controls`, accent while open) and `SidePanelLayout` (the `aside` column with the 240 ms width transition and reduced-motion rule, or the bottom sheet with `SheetHandle`, then `main`). History, Albums and Collections use all four; the tree uses `usePanelHidden`. Storage keys, ids, labels, tooltips and test ids stay, so a hidden panel stays hidden after the update. Unit tests (remembered, private mode, phone sheet, toggle labels).
8. **Page chrome in `ui/`.** `ui/TitleBar.tsx` exports `Head`, `TitleBar` (title/meta test ids as props, defaults as Collections today) and `AddFab` (`icon` defaults to `add`); Collections, Albums and History use it (Albums' private copies removed; History no longer imports from a page). `ui/PanelRow.tsx` exports `PanelRow`, `LibIcon`, `SheetHandle`; `PanelRow` gains an optional `idCopy` shown at the right of the row, outside its link (no button inside the link), the row's hover area unchanged. Albums, Sources and History import from `ui/`.
9. **History panel `IdCopy` (29.5 deferral).** Branch, workspace, hypothesis, abandoned-hypothesis and snapshot rows carry `IdCopy` with the branch name / tag / snapshot ref (branch rows only when the title differs from the name, as on the branch page); main and All snapshots don't. At 390 px the sheet rows don't overflow.
10. **Review queue URL state through `useUrlParams` only.** `useReviewQueueFilter()` reads `status`, `batch_id`, `proposed_by_agent`, `entity_type`, `surety` and `page` from the URL (same parsing and defaults: empty or bogus `status` → proposed) and writes them with **replace** (refinements, ui-rules §2.4; page kept as replace, as today); any filter change drops `page`; *Clear all* removes the filter keys; other parameters (`branch`) are kept. `ReviewQueueFilterBar` becomes controlled (`filter`, `onChange`, `onReset`; the 300 ms text debounce kept); `ReviewQueueView`, `SpotCheckModal`, `BulkApproveDialog` read the hook's filter. The zustand filter store and `use-review-queue-url-sync.ts` are removed; `serializeFilter`/`parseFilter`/`parsePage` stay as pure functions with their tests. Tests: URL → filter, filter → URL, page reset, Back/Forward restores a filter (router test), the branch parameter kept.
11. **Menu switch row for Epic 36.** `ui/MenuSwitchItem.tsx` (`menuitemcheckbox` + icon + label + switch, `aria-checked`) renders the avatar menu's Dark mode row; same look and test behaviour.
12. **Behaviour otherwise unchanged.** Every screen that switched over looks and behaves as before apart from AC1 (phones), AC3 (History merge problems named), AC4, AC5, AC6 (future times), AC9; existing unit and e2e tests pass with at most test-id-neutral import changes. Net lines removed from `packages/web/src` (production code).
13. **Verification.** Unit tests per block; Playwright at 390/768/1280 on the switched screens (History panel + a merge/update dialog, Albums, Sources, the review queue with filters and Back, a converted dialog full screen at 390) on scratch data with invented names, no sideways overflow; temporary specs deleted. `pnpm -s build`, `pnpm -s typecheck` (exit 0), `pnpm lint` (0 errors), `npx vitest --run --maxWorkers=2`, full Playwright on `E2E_PORT=3995`.

## Tasks / Subtasks

- [x] T1 `ui/AppDialog.tsx` + lint rule + move every dialog (AC1); remove `use-full-screen-dialog.ts`; ui-rules enforcement row.
- [x] T2 `ui/ConfirmDialog.tsx`; `ConfirmDeleteDialog` wrapper; switch the seven dialogs (AC2); remove `ReasoningDialog.tsx` and History's `ReasonDialog`.
- [x] T3 Move `EntityDiff`, `MergeConflictField`, conflict helpers, `CompareDialog` to `ui/` with tests (AC3).
- [x] T4 `ui/merge-parts.tsx`; History merge/update + BranchReviewView use it (AC3).
- [x] T5 Update dialog: all-main/all-branch + paging (AC4).
- [x] T6 Branch-gone hold in History (AC5).
- [x] T7 `formatRelativeTimeShort`; remove the four copies (AC6).
- [x] T8 `ui/side-panel.tsx`; History, Albums, Collections, Tree (AC7).
- [x] T9 `ui/TitleBar.tsx`, `ui/PanelRow.tsx`; switch Albums, Collections, Sources panel, History (AC8); `idCopy` on History rows (AC9).
- [x] T10 Review queue URL hook; controlled filter bar; remove store + sync (AC10).
- [x] T11 `ui/MenuSwitchItem.tsx` in the shell (AC11).
- [x] T12 Tests, Playwright at 390/768/1280, full verification (AC12, AC13).

## Dev Notes

### Current state and what must be preserved

- **History (`features/history/HistoryPage.tsx`, 1,262 lines; `HistoryDialogs.tsx`).** URL `snapshot`, `branch_name`, `abandoned` (push); snapshot stepping replace; test ids (`history-panel-toggle`, `history-branch-<name>`, `history-snapshot-<slug>`, `branch-update`, `branch-update-inline`, `merge-*`, `update-*`, `reason-dialog`/`reason-text`/`reason-save`, `branch-discard-reason`, `confirm-delete`); `mayDiscardBranch` / `mayMergeBranch`; 35.9's update flow (dry run tips, one request id per plan+choices, stale-choice keeping by `conflictSig`, pending proposals disable). The merge dialog's refetch on `STALE_PLAN`.
- **BranchReviewView.** `record-reason*` and `branch-merge-dialog*` test ids; decisions reset on a new plan; Shift+A; navigation guard; STALE clears decisions and closes the dialog.
- **Review queue.** `?status=…&page=N` links from elsewhere (e.g. banners, BatchHeader links with `batch_id`) keep working; the SSE stream; selection store (stays zustand — multi-selection is not URL state, ui-rules §2.2); a/r/s guard (35.9).
- **Albums / Collections.** Filters replace; views push; `read` push and reader stepping replace; panel drag-and-drop in AlbumsPanel; `albums-title-button`/`albums-meta` vs `sources-title-button`/`sources-meta` test ids.
- **Tree.** `rootline.tree.savedViewsHidden`; its own CSS toggle button stays (class-based shell).

### Design choices (conservative, recorded)

- `AppDialog` over a theme trick: MUI cannot set `fullScreen` by breakpoint in theme `defaultProps`; a CSS-only override would fight `maxWidth`. The lint rule keeps new dialogs on it.
- One `ConfirmDialog` with an optional field rather than two components: the seven dialogs differ only in the field; `ConfirmDeleteDialog` stays as the named wrapper for the destructive case.
- ⌘/Ctrl+Enter submit moves from the disambiguation dialog to all reason dialogs (harmless addition; multiline Enter still adds a line).
- Review queue page changes stay **replace** (today's behaviour); ui-rules §2.1 lists paging as URL state but §2.3/2.4 do not name it; changing Back behaviour is not this refactor's call.
- History row `IdCopy`: as a sibling of the link (absolute at the right, the link padded), because `IdCopy` is a `<button>`.
- Files stay flat in `ui/` (project-context: organise by feature; `ui/` is the shared feature).

### Testing

- Vitest + RTL, co-located; MUI breakpoints in jsdom via `window.matchMedia` stubs as in `use-full-screen-dialog.test.tsx` (move that pattern).
- Playwright: `packages/web/e2e/`, `E2E_PORT=3995`, scratch data repo from the e2e harness; invented names only ("Reppot" approved). Temporary specs are deleted before review; known flakes: blob-maintenance "the delete waits for an upload holding the gate"; TreeExplorer "re-centring … Back returns".

### Project Structure Notes

- New: `ui/AppDialog.tsx`, `ui/ConfirmDialog.tsx`, `ui/merge-parts.tsx`, `ui/merge-conflict.ts`, `ui/side-panel.tsx`, `ui/TitleBar.tsx`, `ui/PanelRow.tsx`, `ui/MenuSwitchItem.tsx`, `features/review-queue/use-review-queue-filter.ts`; moved: `ui/EntityDiff.tsx`, `ui/MergeConflictField.tsx`, `ui/CompareDialog.tsx`.
- Removed: `ui/use-full-screen-dialog.ts`, `review-queue/ReasoningDialog.tsx`, `review-queue/use-review-queue-url-sync.ts`, the zustand part of `use-review-queue-filter-store.ts`.

### References

- `_bmad-output/planning-artifacts/epics.md` — Story 35.13; Epic 36 (reuse: `ChangeMark` in `ui/`, shared confirm dialog, side-panel toggle, compare dialog in `ui/`, `useUrlState` only).
- `_bmad-output/implementation-artifacts/architecture-review-2027-01-01.md` — C-5; I-20 (dialogs on phones).
- `_bmad-output/implementation-artifacts/deferred-work.md` — 29.5 (History panel IdCopy), 35.9 (update dialog at scale; dialog vanishing).
- `_bmad-output/implementation-artifacts/35-9-web-fixes-epic-29-screens.md` — decision (b): `useFullScreenDialog` to be absorbed here.
- `docs/ui/ui-rules.md` §2 (URL state), §3 (IdCopy), §4.4 (dialogs full screen), §5 (tokens, icons).
- Rootline Design System artifact — `LibraryPanel` (column, rows, toggle, phone sheet), `PageTitleRow` (title row, FAB).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-dev-story, lane B worktree (`lane/b` from `dev` 42247f4).

### Debug Log References

- `tsc -p .` in packages/web checks nothing (the tsconfig only has references); used `npx tsc -b --noEmit` while working and `pnpm -s typecheck` at the end.
- `theme/focus-ring.test.ts` counts the forced-colours focus rings in a fixed list of page files. The rings moved with the title row and panel rows, so `ui/TitleBar.tsx`, `ui/PanelRow.tsx` and `ui/side-panel.tsx` were added to the list, and the floor dropped from 15 to 14 (Albums' duplicate title row, which had one ring, is gone).
- `e2e/branches.spec.ts` matched `getByText('Take main’s')`, which now also finds the new "Take main’s for all" button. The two locators are now exact matches.

### Completion Notes List

- **AC1:** `ui/AppDialog.tsx` (`AppDialog`, `useFullScreenDialog`). 37 files moved from MUI `Dialog` to it, and the leftover `fullScreen`/`phone`/`usePhone` plumbing was removed. `ui/use-full-screen-dialog.ts` is removed; its test moved to `AppDialog.test.tsx`. ESLint `UI_RULE_DIALOG` (error) refuses `Dialog` from `@mui/material` or `@mui/material/Dialog` outside `ui/AppDialog.tsx`. ui-rules §4.4 and the enforcement table say so.
- **AC2:** `ui/ConfirmDialog.tsx`: managed and controlled modes, an optional reason field, ⌘/Ctrl+Enter, busy state, `after`, `extraActions`, test-id overrides, and an exported `problemText`. `ConfirmDeleteDialog` is now a thin wrapper. Switched dialogs:
  - BranchReviewView: record reason and merge.
  - History undo/revert (the old `ReasonDialog` is removed).
  - History discard/abandon: the confirm is disabled until a reason is typed (no thrown "Say why").
  - The Disambiguation candidate dialog.
  - Approve, Reject, Bulk approve, Bulk reject (frame and field only).

  `review-queue/ReasoningDialog.tsx` is removed.
- **AC3:** `ui/merge-parts.tsx` holds the shared parts: `MOVED_REFUSALS`, `STALE_MERGE_REFUSALS`, `STALE_UPDATE_REFUSALS`, `refusalCode`, `changeNote`, `deletionsFirst`, `changeCounts`, `LIST_MAX`/`andMore`, `problemLines`, `ProblemLineList`, `ProblemAlert`, `PlanRecord`, `PlanRecordList`, `KeepBranchField`, `BranchGoneAlert`.
  - History's `MergeDialog` and `UpdateFromMainDialog` and BranchReviewView's merge dialog use them. History merge problems are now named by record.
  - `EntityDiff`, `MergeConflictField`, `CompareDialog` and `is-person-id` (now `ui/record-ids.ts`) moved to `ui/` with their tests.
  - The conflict helpers are in `ui/merge-conflict.ts`, re-exported from `branch-review.ts`.
- **AC4:** The update dialog has *Take main’s for all* and *Keep the branch’s for all* (`update-all-main`, `update-all-branch`). Conflicted records show 20 at a time (`update-conflicts-more`, "Show 20 more (N left)"); choices on hidden records are kept and counted.
- **AC5:** While a merge or update dialog is open, History keeps the last known branch. `BranchDetail` reports `onHoldChange` and the page holds `heldBranch`. The dialog gets `gone`, shows `BranchGoneAlert` (never while busy) and disables its confirm; closing it shows "Branch not found". Tests: page level in `merge.test.tsx`, dialog level in `update-from-main.test.tsx`.
- **AC6:** `formatRelativeTimeShort` is in `ui/format-relative-time.ts`. The four copies are removed (SpotCheckModal, StagedWriteProvenancePanel, ReviewQueueTable, BatchHeader), and BranchReviewList and BranchReviewView import the shared one. A future time reads "just now" everywhere.
- **AC7:** `ui/side-panel.tsx` (`usePanelHidden`, `useSidePanel`, `PanelToggle`, `SidePanelLayout`). History, Albums and Collections use all four; the tree uses `usePanelHidden`. Storage keys, ids, labels and test ids are unchanged.
- **AC8:** `ui/TitleBar.tsx` exports `Head`, `TitleBar` (with `titleTestId`/`metaTestId`) and `AddFab` (with `icon`). `ui/PanelRow.tsx` exports `PanelRow` (with `idCopy`), `LibIcon` and `SheetHandle`. Albums' private copies are removed; History, the Sources panel and both filter popovers import from `ui/`.
- **AC9:** History rows carry `IdCopy`, outside the link: branch rows (only when the title differs from the name), workspace, hypothesis, abandoned (tag) and snapshot (ref).
- **AC10:** `features/review-queue/use-review-queue-filter.ts` reads the filter and page from the URL. It writes patches with replace through `useUrlParams().set`, which is functional, so two quick changes both land. Other params such as `branch` are kept, and any filter change drops `page`.
  - `ReviewQueueFilterBar` is controlled; the 300 ms debounce is kept.
  - The zustand store and `use-review-queue-url-sync.ts` are removed. The pure functions are in `review-queue-filter.ts`, with the new `parseFilterFromSearchParams`.
  - Tests: parse and serialize; a harness that ties the bar to the URL (page reset, branch kept, Clear all); the view reading the URL; Back/Forward through the router.
- **AC11:** `ui/MenuSwitchItem.tsx` renders the Dark mode row.
- **AC12/AC13:** see Verification. A temporary Playwright spec passed 18/18 at 390/768/1280 and was deleted. It checked:
  - the side panels on Albums, Collections and History (hidden state remembered on reload, phone sheet);
  - AppDialog full screen on phones only;
  - the review-queue filter in the URL and restored by Back;
  - the Dark mode checkbox.
- **Deviations and notes:**
  - `use-review-queue-filter-store.ts` was renamed to `review-queue-filter.ts`, since no store is left in it.
  - `source/AttachmentEditor.tsx` was converted to AppDialog before lane A (35.10) said it deletes that file as dead code. The merge keeps lane A's delete.
  - Dark mode: the menu stays open after the toggle, as it did before.
  - Production code in `packages/web/src`: 1452 lines added, 1485 removed (net −33), including the new `ui/` blocks (+813) and the new AC4, AC5 and AC9 behaviour.

### Verification

- `pnpm -s build`: exit 0. `pnpm -s typecheck`: exit 0. `pnpm lint`: 0 errors, 4 warnings (existing `no-console` warnings).
- `npx vitest --run --maxWorkers=2`: 495 files passed, 2 skipped; 4619 tests passed, 38 skipped, 0 failed. An earlier run had 2 failures: the known blob-maintenance flake and the focus-ring list, fixed as above.
- Full Playwright, `E2E_PORT=3995`: 189 passed, 3 skipped, 4 failed. The 4 failures were the branches.spec locator above, in all 4 projects. After the fix that test passed 4/4.

### File List

- modified: `docs/ui/ui-rules.md`
- modified: `eslint.config.js`
- modified: `packages/web/e2e/branches.spec.ts`
- modified: `packages/web/src/features/about/AboutDialog.tsx`
- modified: `packages/web/src/features/account/TokensPage.tsx`
- modified: `packages/web/src/features/account/UsersPage.tsx`
- modified: `packages/web/src/features/albums/AlbumDialog.tsx`
- modified: `packages/web/src/features/albums/AlbumsPage.tsx`
- modified: `packages/web/src/features/albums/AlbumsPanel.tsx`
- modified: `packages/web/src/features/albums/FilterPopover.tsx`
- modified: `packages/web/src/features/artifact/AcquisitionRecordEditor.tsx`
- modified: `packages/web/src/features/artifact/AcquisitionRecordsList.tsx`
- modified: `packages/web/src/features/artifact/CreateArtifactDialog.tsx`
- modified: `packages/web/src/features/artifact/CustodyChainEditor.tsx`
- modified: `packages/web/src/features/artifact/CustodyChainTimeline.tsx`
- modified: `packages/web/src/features/attachments/MediaViewerDialog.tsx`
- modified: `packages/web/src/features/collections/AddSourcesDialog.tsx`
- modified: `packages/web/src/features/collections/CollectionDialog.tsx`
- modified: `packages/web/src/features/collections/CollectionsPage.tsx`
- modified: `packages/web/src/features/collections/SourceFilterPopover.tsx`
- modified: `packages/web/src/features/collections/SourceReader.tsx`
- modified: `packages/web/src/features/collections/SourcesPanel.tsx`
- modified: `packages/web/src/features/disambiguation/DisambiguationView.tsx`
- modified: `packages/web/src/features/history/HistoryDialogs.tsx`
- modified: `packages/web/src/features/history/HistoryPage.tsx`
- modified: `packages/web/src/features/history/history-fixes.test.tsx`
- modified: `packages/web/src/features/history/merge.test.tsx`
- modified: `packages/web/src/features/history/update-from-main.test.tsx`
- modified: `packages/web/src/features/maintenance/DeleteUnusedFilesDialog.tsx`
- modified: `packages/web/src/features/maintenance/UnusedFileDialog.tsx`
- modified: `packages/web/src/features/person/GalleryUploadModal.tsx`
- modified: `packages/web/src/features/person/edit/EditCoreProfilePage.tsx`
- modified: `packages/web/src/features/person/edit/EditRelationshipsPage.tsx`
- modified: `packages/web/src/features/person/modals/ModalShell.tsx`
- modified: `packages/web/src/features/review-queue/ApproveDialog.tsx`
- modified: `packages/web/src/features/review-queue/BatchHeader.tsx`
- modified: `packages/web/src/features/review-queue/BranchReviewList.tsx`
- modified: `packages/web/src/features/review-queue/BranchReviewView.tsx`
- modified: `packages/web/src/features/review-queue/BulkApproveDialog.test.tsx`
- modified: `packages/web/src/features/review-queue/BulkApproveDialog.tsx`
- modified: `packages/web/src/features/review-queue/BulkRejectDialog.tsx`
- modified: `packages/web/src/features/review-queue/EditApproveDialog.tsx`
- modified: `packages/web/src/features/review-queue/ProposedDiff.tsx`
- deleted: `packages/web/src/features/review-queue/ReasoningDialog.tsx`
- modified: `packages/web/src/features/review-queue/RejectDialog.tsx`
- modified: `packages/web/src/features/review-queue/ReviewQueueFilterBar.test.tsx`
- modified: `packages/web/src/features/review-queue/ReviewQueueFilterBar.tsx`
- modified: `packages/web/src/features/review-queue/ReviewQueueTable.tsx`
- modified: `packages/web/src/features/review-queue/ReviewQueueView.keyboard.test.tsx`
- modified: `packages/web/src/features/review-queue/ReviewQueueView.test.tsx`
- modified: `packages/web/src/features/review-queue/ReviewQueueView.tsx`
- modified: `packages/web/src/features/review-queue/SpotCheckModal.test.tsx`
- modified: `packages/web/src/features/review-queue/SpotCheckModal.tsx`
- modified: `packages/web/src/features/review-queue/StagedWriteProvenancePanel.tsx`
- modified: `packages/web/src/features/review-queue/branch-review.ts`
- modified: `packages/web/src/features/review-queue/edit-approve-operations.tsx`
- moved: `packages/web/src/features/review-queue/use-review-queue-filter-store.test.ts` → `packages/web/src/features/review-queue/review-queue-filter.test.ts`
- moved: `packages/web/src/features/review-queue/use-review-queue-filter-store.ts` → `packages/web/src/features/review-queue/review-queue-filter.ts`
- new: `packages/web/src/features/review-queue/use-review-queue-filter.ts`
- deleted: `packages/web/src/features/review-queue/use-review-queue-url-sync.ts`
- modified: `packages/web/src/features/settings/BranchBanner.tsx`
- modified: `packages/web/src/features/settings/McpSettingsPanel.tsx`
- modified: `packages/web/src/features/settings/branches.test.tsx`
- modified: `packages/web/src/features/smart-groups/DeleteSmartGroupConfirm.tsx`
- modified: `packages/web/src/features/smart-groups/EditSmartGroupDialog.tsx`
- modified: `packages/web/src/features/smart-groups/SaveSmartGroupDialog.tsx`
- modified: `packages/web/src/features/source/AttachmentEditor.tsx`
- modified: `packages/web/src/features/tree/TreeExplorer.tsx`
- modified: `packages/web/src/shell/RootlineShell.tsx`
- modified: `packages/web/src/theme/focus-ring.test.ts`
- moved: `packages/web/src/ui/use-full-screen-dialog.test.tsx` → `packages/web/src/ui/AppDialog.test.tsx`
- new: `packages/web/src/ui/AppDialog.tsx`
- moved: `packages/web/src/features/history/CompareDialog.tsx` → `packages/web/src/ui/CompareDialog.tsx`
- modified: `packages/web/src/ui/ConfirmDeleteDialog.tsx`
- new: `packages/web/src/ui/ConfirmDialog.test.tsx`
- new: `packages/web/src/ui/ConfirmDialog.tsx`
- moved: `packages/web/src/features/review-queue/EntityDiff.test.tsx` → `packages/web/src/ui/EntityDiff.test.tsx`
- moved: `packages/web/src/features/review-queue/EntityDiff.tsx` → `packages/web/src/ui/EntityDiff.tsx`
- new: `packages/web/src/ui/MenuSwitchItem.test.tsx`
- new: `packages/web/src/ui/MenuSwitchItem.tsx`
- moved: `packages/web/src/features/review-queue/MergeConflictField.test.tsx` → `packages/web/src/ui/MergeConflictField.test.tsx`
- moved: `packages/web/src/features/review-queue/MergeConflictField.tsx` → `packages/web/src/ui/MergeConflictField.tsx`
- new: `packages/web/src/ui/PanelRow.test.tsx`
- new: `packages/web/src/ui/PanelRow.tsx`
- new: `packages/web/src/ui/TitleBar.tsx`
- modified: `packages/web/src/ui/format-relative-time.test.ts`
- modified: `packages/web/src/ui/format-relative-time.ts`
- modified: `packages/web/src/ui/index.ts`
- new: `packages/web/src/ui/merge-conflict.ts`
- new: `packages/web/src/ui/merge-parts.test.tsx`
- new: `packages/web/src/ui/merge-parts.tsx`
- moved: `packages/web/src/features/review-queue/is-person-id.ts` → `packages/web/src/ui/record-ids.ts`
- new: `packages/web/src/ui/side-panel.test.tsx`
- new: `packages/web/src/ui/side-panel.tsx`
- deleted: `packages/web/src/ui/use-full-screen-dialog.ts`
- modified: `packages/web/src/ui/use-navigation-guard.tsx`

### Change Log

- 2027-01-01: Story 35.13 implemented (shared web building blocks); status → review.
