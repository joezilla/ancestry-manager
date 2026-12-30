# Story 32.3: Deep links and Back

Status: review

<!-- Rootline 2.0, Epic 32. Branch v2. Rules: docs/ui/ui-rules.md §2 (URL state); UX spec §11.9. -->

## Story

As the owner,
I want everything worth coming back to in the address bar, and Back to return to where I just was,
so that reloads, bookmarks, links I give Claude and the Back button all behave predictably.

## Acceptance Criteria

1. **One hook.** `ui/useUrlState.ts` provides:
   - `useUrlParams()`: `get`, `set(patch, 'push'|'replace')` and `setAll`;
   - `useUrlState(key, {defaultValue, values, history})`.

   Defaults are left out of the URL. Outside a router it keeps the state in memory.
2. **No direct `useSearchParams` left.** Every web file uses the hook (the lint warning count for it goes from 14 to 0). Behaviour stays the same except where AC 3 changes it.
3. **Push vs replace** per the rules:
   - **The tree pushes** when it re-centres on another person or opens a saved view, so Back returns to the previous person. Redirects replace: `/tree` → `/tree/HOME`, and legacy `?person=`/`?view=`.
   - **Person tabs push.**
   - **Quality:**
     - switching view (checks, people, stats) and opening a check push;
     - area and score filters replace.
   - **Search results:** the "include attachments" toggle replaces.
   - **The photo viewer replaces** when stepping to the previous or next photo, so Back leaves the viewer.
   - **Approve, edit-and-approve and reject on a staged-write detail** go to the list with push, so Back returns to the detail.
4. **New URL state (replace):**
   - the person Documents tab role filter (`doc_role`);
   - the to-do list's view and kind (`todo_view`, `todo_kind`), on the To-dos page and on the person's To-dos tab.
5. **Tests:**
   - hook unit tests (push and replace, defaults, outside a router);
   - Back after a tree re-centre, a person tab change, a Quality view change and a photo step;
   - Documents and to-do filters survive a reload (read from the URL).

## Tasks / Subtasks

- [x] T1. `ui/useUrlState.ts` (+ tests), exported from `ui/index.ts`.
- [x] T2. Migrate the 14 files that use `useSearchParams`.
- [x] T3. Push and replace changes: tree `syncUrl`, PersonView tabs, QualityPage, SearchResultsView, PhotoViewerPage, the three review dialogs.
- [x] T4. New URL state: DocumentsTab role, TodoList view and kind.
- [x] T5. Back tests; typecheck, lint (0 `useSearchParams` warnings), full suite. (Browser check left to the owner's test; see the completion notes.)

## Dev Notes

- **Inventory:** the Epic 32 routing audit (in the plan). The review queue already keeps its store and the URL in sync; it moves to `setAll(next, 'replace')`.
- **`PersonRecordPill`:** it clears `?tab` to show the Overview card. That is moving to another tab, so it pushes.
- **Paging** (people and sources lists): the page fix-up keeps replace. A page change keeps today's behaviour; it's a different page of the same list, and push matches the browser's default for links.
- **Tree:** `syncUrl` navigates paths (not search params), so it doesn't use the hook. It is still covered by the rule through the push and replace choice.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- **`ui/useUrlState.ts`:**
  - `useUrlParams()` provides `get`, `set(patch, history)` and `setAll`; `useUrlState()` handles one parameter with a default and allowed values.
  - `patchParams` drops `null`, `''` and `false`; `true` becomes `1`.
  - Outside a router it keeps the state in memory, so component tests that render without a router still work.
- **Migration:** all 14 files that used `useSearchParams` now use the hook. The lint warning for it went from 14 to 0. Remaining UI-rule warnings: EntityLink 19 (Story 32.4), icons 35 (Story 32.6).
- **History changes:**
  - **Tree:** re-centring and saved views push; `/tree` and legacy `?person=`/`?view=` replace.
  - **Person tabs:** push. `PersonRecordPill` pushes too when it clears the tab.
  - **Quality:** a view change or an opened check pushes; area and score filters replace; the default Checks view is left out of the URL.
  - **Search:** the attachments toggle replaces.
  - **Photo viewer:** prev/next replaces.
  - **Approve, edit-and-approve, reject:** push to the list.
  - **Unchanged:** paging (page change pushes, fix-up replaces), the scan choice (replace), collection filters (replace), review-queue filters (`setAll`, replace).
- **New URL state:** `doc_role` on the person Documents tab; `todo_view` and `todo_kind` on the to-do list.
- **Tests:**
  - hook (6);
  - Back after a tree re-centre, plus the legacy redirect replacing;
  - Back across person tabs;
  - Quality: Back returns to the filtered checks;
  - to-do filters read from the URL;
  - the photo viewer replaces and Back leaves it.
- **Checks:** typecheck 0; lint 0 errors; full suite 423 files and 3,754 tests passed.
- **Not checked in a browser:** this story changes history behaviour only. The router-level tests above drive real memory routers.

### File List

- `packages/web/src/ui/useUrlState.ts` (new)
- `packages/web/src/ui/useUrlState.test.tsx` (new)
- `packages/web/src/ui/index.ts`
- `packages/web/src/auth/AuthScreens.tsx`
- Quality: `packages/web/src/features/quality/PersonRecordPill.tsx`, `PeopleScores.tsx`, `QualityPage.tsx` (+ `QualityPage.test.tsx`)
- Person: `packages/web/src/features/person/PersonView.tsx` (+ test), `PeopleListView.tsx`, `DocumentsTab.tsx`
- Source: `packages/web/src/features/source/SourceView.tsx`, `SourcesListView.tsx`
- Search: `packages/web/src/features/search/GlobalSearchBar.tsx`, `SearchResultsView.tsx`
- `packages/web/src/features/artifact/ArtifactView.tsx`
- Review queue: `packages/web/src/features/review-queue/ReviewQueueView.tsx`, `use-review-queue-url-sync.ts`, `ApproveDialog.tsx`, `EditApproveDialog.tsx`, `RejectDialog.tsx`
- `packages/web/src/features/collections/CollectionsPage.tsx`
- `packages/web/src/features/todos/TodoList.tsx` (+ test)
- `packages/web/src/features/tree/TreeExplorer.tsx` (+ test)
- `packages/web/src/features/photos/PhotoViewerPage.tsx`, `PhotoViewerPage.test.tsx` (new)

## Change Log

- 2026-12-30: Implemented; status review.
- 2026-12-30: Story created and started.
