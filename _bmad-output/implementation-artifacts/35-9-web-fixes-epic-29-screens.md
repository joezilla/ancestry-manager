# Story 35.9: Web fixes on the Epic 29 screens

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story on dev, authorised by the owner; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.9; architecture-review-2027-01-01.md Top 10 #8, I-19, I-20, and the web sub-review (web.md §2, §3); deferred-work.md web items from the Epic 29 and 35 reviews. Surveyed on dev at 8411e48. -->

## Story

As the owner working with branches, snapshots and the review queue in the web app,
I want the History and Review screens to show fresh data after I update a branch, to leave my open dialogs alone when I type, to show where the keyboard focus is, and to let me settle conflicts when I bring main's changes into a branch,
so that the screens I use most for Epic 29 behave as they look, without a reload or a trip to the API.

## Scope

**In:** the web fixes named by the review for this story (Top 10 #8: History cache drop after *Update from main*, review-queue shortcuts while a dialog is open; I-19: focus ring token; I-20: `apiGetText` auth handling, and the I-20 items verified on the code: full-screen dialogs on the Epic 29 / review screens, `dvh`, the two hard-coded cream bars); the verified History bugs from the web sub-review (§2, §3); deferred web items that fit: conflict resolutions in the web's *Update from main* (only HTTP/MCP could send them), the 35.7 "edited" marker on an open proposal, the 35.2/35.3 tokens-screen workspace line, the 29.2 `ConfirmDeleteDialog` full screen on phones, the 29.6 History change list bare-ID fallback.

**Out (recorded, not done here):** Story 35.13 (shared reason/confirm/merge dialogs, `relativeTime`, panel toggle, moving `TitleBar`/`AddFab`/`PanelRow` to `ui/`, review-queue URL state through `useUrlState`); Epic 36 (branch markers, the switcher's branch titles, 29.8 deferral); `IdCopy` on History panel rows (needs a `PanelRow` slot, 35.13); code splitting (35.14); dead code (35.10); the other ~25 dialogs outside the Epic 29 / review screens that are not full screen on phones (35.13 makes them full screen through the shared dialogs); hex colours outside the two bars (Quality hover, gallery, region annotator, step badges); `isOwnWrite`'s 8 s window; review-row accessible names that carry the ULID (tests pin them; 35.13 with the queue rework); 54 `useQuery` calls without `signal`; the Users/Tokens tables on phones. No server route, MCP tool, capability, schema or dependency change.

## Evidence (verified against the code at 8411e48)

- **#8a History cache (confirmed).** `BranchDetail.update()` (`features/history/HistoryPage.tsx:911`) calls `setTimeout(() => dropQueryClient(b.name), 0)` also when `viewing`. `dropQueryClient` (`api/query-client.ts:77`) does `clear()` and removes the client from the map, but `BranchScopedApp` (`main.tsx:45`, `key={branch}`) keeps rendering that cleared client; `LiveUpdatesProvider` (`live/LiveUpdatesProvider.tsx:132`) reaches branches through the map (`existingQueryClient`); mounted observers point at removed queries, so the branch page stays stale and gets no live refresh until the branch is switched. The other three call sites (snapshot delete `:327`, discard `:352`, merge with branch deleted `:361`) navigate off the branch first, so they drop a client no longer viewed — but only if the navigation has already updated the branch store.
- **#8b Review-queue shortcuts (confirmed).** `ReviewQueueView.tsx:189-227`: `a`/`r`/`s` check the target's tag and role only; nothing checks `bulkApproveOpen`, `bulkRejectOpen`, `spotCheckOpen` or focus inside a dialog, so with focus on a button in Bulk approve, `r` opens Bulk reject on top and `s` the spot check. The shared `isListKeyInert(target, key, { ignoreInDialogs })` (`ui/useListKeyboard.ts:64`) exists (used by BranchReviewView).
- **I-19 focus ring (confirmed, 15 sites).** `outline: '2px solid var(--ring)'` where `--ring` is a box-shadow list (`design/colors_and_type.css:127`, `theme/dark.css:79`) — invalid, no ring draws: `HistoryPage.tsx:590,742`; `CollectionsPage.tsx:263,342,454,481,510,773,829`; `AlbumsPage.tsx:247,319,368`; `AlbumsPanel.tsx:257` (shared `PanelRow`, the History panel rows too); `FilterPopover.tsx:57`; `SourceFilterPopover.tsx:55`. Elsewhere the app already uses `outline: 'none', boxShadow: 'var(--ring)'` (e.g. `ui/EntityLink.tsx:127`).
- **I-20 `apiGetText` (confirmed).** `api/client.ts:334-385` calls `fetch` directly: no `credentials`, no `reportAuthError`, so a 401 there never reaches the auth state (no sign-in screen). `apiHeadContentType` (`:318`) returns null on 401. `apiGetText`'s JSDoc sits above `apiHeadContentType`.
- **I-20 rest (verified).** Not full screen below `sm`: `ui/ConfirmDeleteDialog.tsx` (History's discard/abandon, snapshot delete; 29.2 deferral), review-queue `ApproveDialog:189`, `RejectDialog:174`, `EditApproveDialog:273,289`, `BulkApproveDialog:168`, `BulkRejectDialog:129`, `SpotCheckModal:181`. `100vh`/`vh` heights: `AuthScreens.tsx:50`, `AuthGate.tsx:27,49,60`, `ServerSetupPage.tsx:79,101`, `ModalShell.tsx:79`, `EvidencePeek.tsx:255`, `RegionAnnotator.tsx:109,350`, `PhotoStage.tsx:43,129`, `TranscriptionPane.tsx:288`, `MediaViewerDialog.tsx:147`. Cream bars `rgba(252, 251, 245, 0.96)` at `person/edit/EditHeader.tsx:53`, `SaveBar.tsx:52` (wrong in dark mode).
- **Update from main cannot settle conflicts in the web (confirmed).** The server takes `resolutions` (record id → path → `main` | `branch` | `{ value }`) and `dry_run` (answers a `MergePlan` preview whose `conflicts[{path, base, main, branch}]` use `main`/`branch` sides) at `POST /api/branches/update` (`server/src/routes/branch-merge.ts:137`, core `updateBranchFromMain` `merge.ts:828`). The web sends `{ name }` only (`api/branches.ts` `updateBranchFromMain`) and on `409 merge_conflicts` toasts "those records need a decision in the branch review queue first" — wrong: the branch review decides a merge *into* main, not an update of the branch, so the owner had no way to update a conflicted branch without the API.
- **History small bugs (confirmed).** "No other branches." shows while the list loads (`[]` → `0 <= 1`, `:216`); with `/api/branches` failed and snapshots still loading, the skeleton is skipped (`!branchesQ.isError`, `:299`) and *All snapshots* says "No snapshots yet"; *Show more* passes `new AbortController().signal`, never aborted (`:771`); a change row without a name shows the bare ID as its text and has no `IdCopy` (`:736`, 29.6 deferral, ui-rules §3.1/3.2); `CompareDialog.tsx:45` falls back to the bare ID as the dialog title.
- **Review screen (confirmed).** Literal `✕` close button (`ReviewQueueView.tsx:481`) and "Open →" text arrow (`ReviewQueueTable.tsx:275`) against ui-rules §5 (icons through `<Icon>`); the selection-cap `console.warn` prints a staged-write id in production (`use-review-queue-selection-store.ts:43`).
- **35.7 edited marker (confirmed).** `get_staged_write` returns `updated` and `updated_by` for open proposals; `updateStagedPayload` sets both (`core/staging/update-payload.ts:193`), `stage()` sets `updated = proposed_at`. `StagedWriteProvenancePanel` shows "Updated" only for decided rows.
- **Tokens line (confirmed).** `TokensPage.tsx:93` says nothing about workspaces; a workspace user's token writes on main are staged (Story 35.3). `effectiveWorkspace(user)` (`auth/use-can.ts`) tells whether the signed-in user has one.
- **Not changed, with reasons.** Snapshot stepping in the reader replaces history (`HistoryPage.tsx:317`): kept — it is the reader's step through a list, like the photo viewer (ui-rules §2.4), and the list/snapshot links push. The "All snapshots" back label on branch pages names where it goes (`/history`), so it stays. BranchReviewView's two buttons (*Approve all…*, *Merge into main…*) are 29.7 AC6 as designed.

## Acceptance Criteria

1. **History refreshes after Update from main (#8a).** Dropping a branch's cache never drops the client the app is rendering: `dropQueryClient(branch)` for the viewed branch invalidates its queries instead (active ones refetch, the rest are marked stale) and keeps it in the map, so live updates keep reaching it; a branch not viewed is dropped as before. After *Update from main* while viewing the branch, the page shows the branch's new state without a branch switch or reload. Unit tests on `query-client.ts`; a History test that the viewed branch's client survives the update.
2. **Review-queue shortcuts leave dialogs alone (#8b).** `a`, `r` and `s` do nothing while Bulk approve, Bulk reject or the spot check is open, or while focus is inside any dialog, menu or listbox (shared `isListKeyInert` with `ignoreInDialogs`, plus today's role checks). Keyboard tests with each dialog open.
3. **Keyboard focus is visible (I-19).** The 15 invalid rings become `outline: 'none'` + `boxShadow: 'var(--ring)'` (`inset var(--ring)` where the row sits inside a clipping frame, today's `outlineOffset: -2` sites). A unit test scans `packages/web/src` and fails on `solid var(--ring)` (a `box-shadow` token used as an outline).
4. **Expired sessions reach sign-in from text files too (I-20).** `apiGetText` sends the same credentials as every call and reports auth errors through the same path (`401` → sign-in screen; a workspace refusal re-reads the session); `apiHeadContentType` reports a `401` before answering null. Its JSDoc sits on it again. Unit tests.
5. **Update from main settles conflicts in the web (deferred 29.6/29.7).** *Update from main* (the ⋯ menu and the "main has N newer changes" alert) opens a dialog: the dry run first (`POST /api/branches/update { name, dry_run: true }`), then "N records changed on main: x added, y changed, z deleted"; records changed on both sides listed by name (`unknownLabel` + `IdCopy`) with one `MergeConflictField` per conflict (wording for this direction: *Take main's* / *Keep the branch's*, an edited value where the merge API takes one); *Update* is disabled until every conflict has a choice and sends `resolutions` only for conflicts. Refusals: `merge_conflicts` / `invalid_resolution` fetch the plan again and clear the choices ("Main changed since you opened this; choose again"); `branch_has_pending_proposals`, `branch_busy`, `branch_dirty`, `branch_moved` and `merge_invalid` (problems named by record) show in the dialog. Full screen below `sm`; toast and cache refresh (AC1) on success; "The branch already has everything on main" for `up_to_date`. No server change.
6. **History small fixes.** "No other branches." only once the list has loaded; the *All snapshots* skeleton shows while snapshots load even when the branch list failed; *Show more* aborts its request when the list unmounts or its first page changes; change rows show the name or "Unknown person/source…" (never the bare ID) with an `IdCopy` outside the row's button; the compare dialog's title is the name or the type label, never the ID.
7. **Dialogs full screen on phones (I-20, 29.2 deferral).** `ConfirmDeleteDialog` and the review dialogs (Approve, Reject, Edit and approve, Bulk approve, Bulk reject, Spot check) go full screen below `sm` (ui-rules §4.4).
8. **Review screen words and icons.** The bulk-results drawer's close button is an `Icon` (`close`) with an accessible name; the row's "Open →" becomes "Open" with a Material Symbol; the selection-cap warning prints no id and only in development.
9. **"Edited" on an open proposal (35.7 deferral).** The staged-write detail shows "Edited by you / by <user> / by an agent, <time>" for a proposal whose `updated` differs from `proposed_at`; unchanged for unedited and decided ones. The web DTO's `updated_by` type gains `user?`.
10. **Tokens screen and workspaces (35.2/35.3 deferral).** A signed-in user with a workspace sees one more sentence: their tokens' changes to main wait in the review queue, also direct calls.
11. **`dvh` and dark bars (I-20).** Heights listed in Evidence use `dvh`; the person editor's sticky header and save bar use the surface token (`color-mix(in srgb, var(--surface) 96%, transparent)`), so dark mode gets a dark bar.
12. **Verification.** Unit tests for each fix; Playwright at 390/600/768/1280 for the touched screens (History *Update from main* dialog with a conflict settled in the browser on scratch data; review queue with a dialog open), no sideways overflow; no route/tool change (`permissions.ts`, `local-mode-routes.txt`, MCP pins, 35.3 policy tables unchanged). `pnpm -s build`, `pnpm -s typecheck` (exit 0), `pnpm lint` (0 errors), full Vitest and full Playwright.

## Tasks / Subtasks

- [x] T1 Query cache (AC1): `query-client.ts` `dropQueryClient` checks the viewed branch (`viewedBranch()` from branch-store, no cycle: branch-store imports only zustand); tests.
- [x] T2 Update from main dialog (AC5, AC1): `api/branches.ts` `updateBranchFromMain(name, { resolutions? })`, `planBranchUpdate(name)` (dry run, typed `MergePlan`); `MergeConflictField` optional `labels`; `UpdateFromMainDialog` in `HistoryDialogs.tsx`; `BranchDetail` opens it; tests (dialog, resolutions sent, stale refetch, errors, up to date).
- [x] T3 Review shortcuts (AC2): `ReviewQueueView` guard; keyboard tests.
- [x] T4 Focus ring (AC3): 15 sites; source-scan test.
- [x] T5 `apiGetText` / `apiHeadContentType` (AC4); tests.
- [x] T6 History small fixes (AC6); `CompareDialog` title; tests.
- [x] T7 Full-screen dialogs (AC7); tests for `ConfirmDeleteDialog` and one review dialog at phone width.
- [x] T8 Review words/icons and the warn (AC8).
- [x] T9 Edited marker (AC9); tests.
- [x] T10 Tokens line (AC10); test.
- [x] T11 `dvh` and bars (AC11).
- [x] T12 Playwright (temporary spec deleted after; or added to `branches.spec.ts` if it stays deterministic) and full verification (AC12).

### Review Findings

Code review 2027-01-01 (Blind Hunter 16, Edge Case Hunter 14, Acceptance Auditor 5; 35 raw findings, deduplicated to 29): 21 patches applied, 3 deferred (one found during verification), 6 dismissed. Would-be decisions resolved by the binding priorities: the stale-base finding needed a minimal server change (below); the checkbox-letters change is kept (review 29.7 rule).

- [x] [Review][Patch] (High) *Update from main* sent no base, so a main that changed the same conflict path again (same path set, new value) was merged with a resolution the user never saw [packages/web/src/api/branches.ts, HistoryDialogs.tsx; server routes/branch-merge.ts, mcp-tools/register.ts; core git/merge.ts] — the web can't be correct without it, so the one minimal server change: `POST /api/branches/update` / `update_branch_from_main` take optional `tip` and `main` (the dry run's), and any move of either is `409 branch_moved` / `main_moved`, nothing changed; the dialog always sends both. No new route or tool; permissions, pins, local-mode routes and the 35.3 policy tables unchanged; git-refs-spec §9 updated. Tests: core "the dry run's tips pin the update"; server "an update pinned to its dry run refuses a moved main"; web dialog tests; Playwright (main moved while the dialog was open, in the browser).
- [x] [Review][Patch] (High) A whole-record conflict (deleted on one side, changed on the other) showed "Kept, with its changes" on both sides: the server sends `deleted`/`changed`/`present` (or `unreadable`/`readable`), not null [packages/web/src/features/review-queue/MergeConflictField.tsx] — `entityWord` maps the server's words (Deleted, Kept with its changes, Present, Can’t be read, Readable); fixes the branch review page too. Test: MergeConflictField "the server's words for a whole-record conflict".
- [x] [Review][Patch] A stale refusal wiped every choice, and `invalid_resolution` was explained as "Main changed" without the server's detail [HistoryDialogs.tsx] — choices are stored with the conflict's three values and hold only while those are unchanged, so after the plan reloads only changed conflicts are asked again; `invalid_resolution` shows the server's detail; stale codes are `branch_moved`, `main_moved`, `merge_conflicts`, `invalid_resolution`. Tests: dialog "main moved … keeps choices on unchanged values", "invalid_resolution also fetches the plan again".
- [x] [Review][Patch] The old plan stayed on screen with *Update* enabled while the stale plan was fetched again [HistoryDialogs.tsx] — *Update* is disabled while the plan is fetching, with a progress bar. Test: same dialog test (disabled until the new plan arrives).
- [x] [Review][Patch] A failed refresh after a done update showed "could not be updated" and left *Update* enabled [HistoryDialogs.tsx] — the dialog closes as soon as the update answers, then refreshes; a refresh error is not reported as a failed update. Test: "a failed refresh after a done update".
- [x] [Review][Patch] A retry after a lost answer minted a new request id (a second update, or a misleading "already up to date") [HistoryDialogs.tsx, api/branches.ts] — one request id per plan and choices (the server replays the first result); a network error keeps the plan and says the retry is never applied twice. Test: "a lost answer keeps the plan; the retry sends the same request id".
- [x] [Review][Patch] Pending proposals were refused only after every conflict was settled [HistoryDialogs.tsx, HistoryPage.tsx] — BranchDetail passes `pending_proposals`; the dialog says so up front and keeps *Update* disabled (the server refuses it; visibility of the action already follows the 35.3 update rule through `mayDiscardBranch`). Tests: dialog "pending proposals", merge.test "the dialog tells the branch has pending proposals".
- [x] [Review][Patch] Enter in a one-line "Value to keep" submitted the whole update [MergeConflictField.tsx] — Enter is kept from submitting in one-line edits (merge dialog alike). Tests: MergeConflictField and dialog "Enter in a one-line edited value".
- [x] [Review][Patch] No double submit guard beyond the disabled button [HistoryDialogs.tsx] — the submit handler returns while busy. Test: "one click, one request".
- [x] [Review][Patch] After an update the viewed branch refetched twice (explicit invalidations plus the whole client) and the still-open dialog sent another dry run [api/query-client.ts, HistoryPage.tsx] — `refreshQueryClient` (viewed: invalidate in place; else drop) for the update; the dialog closes before the refresh (its plan query is no longer active); History invalidates its lists itself only when not viewing the branch. Tests: query-client "refreshes the viewed branch in place", "refreshing a branch not viewed drops it"; merge.test "keeps its cache client".
- [x] [Review][Patch] Discard/delete relied on the navigation having updated the branch store before `setTimeout(0)`; otherwise the discarded branch's client was only invalidated (refetching a branch that is gone) and kept [api/query-client.ts] — `dropQueryClient` of a still-viewed branch now drops it as soon as the viewed branch changes (store subscription), never refetching it. Test: query-client "a discarded branch still viewed is kept (not refetched) until the view leaves it".
- [x] [Review][Patch] *Show more* was not aborted when its first page changed (AC6) [HistoryPage.tsx] — the abort effect depends on the first page's stamp. Test: history-fixes "aborts its request when the first page changes" (fails without the fix).
- [x] [Review][Patch] Review-queue shortcuts still fired with the failures drawer open (a temporary Drawer is no `role=dialog`) [ReviewQueueView.tsx] — `failureDrawerOpen` joins the guard. Test: keyboard "with the failures drawer open" (fails without the fix).
- [x] [Review][Patch] "Edited by you" for an edit with no user in a signed-in archive; a person's own token read "an agent" [StagedWriteProvenancePanel.tsx] — signed in, no user → "someone"; a token edit with a user → "an agent with your token" / "an agent with <user>’s token"; local mode unchanged. Test: editedBy "signed in, an edit with no user is someone".
- [x] [Review][Patch] The new "edited at" time is focusable but drew no focus ring (AC9 vs I-19) [StagedWriteProvenancePanel.tsx `AccessibleTime`] — ring on `:focus-visible`, transparent outline for forced colours. Test: "the edited time is focusable and draws the focus ring".
- [x] [Review][Patch] `outline: 'none'` on the 15 fixed rings left nothing in forced-colours mode (box-shadow is dropped there) [HistoryPage, CollectionsPage, AlbumsPage, AlbumsPanel, FilterPopover, SourceFilterPopover] — `outline: '2px solid transparent'` (inset rows `outlineOffset: -2`) beside the box-shadow ring. Test: focus-ring "the rings fixed here keep a transparent outline".
- [x] [Review][Patch] The HEAD helper signed the user out on any 401 (also one not from the app) and ignored a workspace refusal [api/client.ts] — for same-origin `/api/` URLs a 401 or 403 re-reads the session (sign-in or workspace only when that is what happened); other origins touch nothing. Tests: client.text-auth "a 401 or 403 from the app re-reads the session", "a 401 from another origin touches nothing".
- [x] [Review][Patch] Refused-update problems were cut at 20 silently [HistoryDialogs.tsx] — "and N more". Test: "more than 20 problems".
- [x] [Review][Patch] The dry run had no abort signal and a failed dry run left the dialog unusable [HistoryDialogs.tsx, api/branches.ts] — the query's signal goes to `planBranchUpdate`; the error view has *Try again*. Test: "a failed dry run offers Try again".
- [x] [Review][Patch] `color-mix()` on the person editor bars had no fallback (transparent bar on older browsers) [person/edit/SaveBar.tsx, EditHeader.tsx] — a solid `var(--surface)` background first. Test: viewport-and-bars "set a solid surface before the color-mix one".
- [x] [Review][Patch] Unrecorded change: `a`/`r`/`s` now fire from a focused row checkbox (shared `isListKeyInert`) — kept as designed (review 29.7: a checkbox is not typing; only space is its own), pinned by keyboard test "letters still work from a focused row checkbox", recorded in Completion Notes.
- [x] [Review][Patch] The Playwright evidence for the update dialog was a deleted temporary spec (AC12) [packages/web/e2e/branches.spec.ts] — a permanent, deterministic check at 390/600/768/1280: a conflict settled in the dialog, main changed meanwhile → refused, plan reloaded and the changed choice asked again, full screen below `sm`, no sideways scroll, the viewed branch refreshed without a reload.
- [x] [Review][Defer] Hundreds of conflicts render at once with no "all main's / all the branch's" choice — deferred to 35.13 (shared merge dialogs; the branch review page has the same shape).
- [x] [Review][Defer] The branch discarded by someone else while the dialog is open: BranchDetail unmounts and the dialog vanishes — deferred to 35.13 (the merge dialog has the same pattern; no wrong merge can result: the server refuses a missing branch).
- [x] [Review][Defer] Found during verification: every problem answer of the branch routes (`/api/branches/update`, `/merge`, `/discard`, also before this story) logs Fastify's "Reply was already sent" and a 500 response line although the client gets the right 4xx — deferred, pre-existing server double send (as the 35.6 note for `/api/search`).
- [x] [Review][Dismiss] Edited values not checked before *Update*: edits exist only for text fields, a blank edit is the documented "remove the field" resolution, and schema problems come back as `422 merge_invalid` named by record (shown).
- [x] [Review][Dismiss] Shortcuts might fire while typing in the filter field: `isListKeyInert` treats every text input, textarea, select and contenteditable as inert (existing TEXTAREA test); only checkboxes and radios pass letters (patched item above).
- [x] [Review][Dismiss] "Edited" shown for system rewrites: only `updateStagedPayload` changes `updated` on an open proposal (`stage()` sets it to `proposed_at`; decided rows are excluded).
- [x] [Review][Dismiss] Endless History skeleton when the branch list fails: the snapshots query does not depend on the branch list and its error branch comes first.
- [x] [Review][Dismiss] Full-screen confirm dialogs on phones: required by AC7 (29.2 deferral, ui-rules §4.4).
- [x] [Review][Dismiss] `dvh` without a `vh` fallback: ui-rules §4.7 mandates `dvh` (used app-wide before this story); the build's browser baseline supports it.

## Dev Notes

### Current state / what changes / must preserve

- **Query clients (`api/query-client.ts`, `main.tsx`).** One `QueryClient` per viewed branch; `BranchScopedApp` remounts under `getQueryClient(branch)` on a branch change (`key={branch}`). Preserve: main's client is never dropped; logout clears all; the 30-minute drop of idle clients; `existingQueryClient` for live events on other branches.
- **History (`features/history/HistoryPage.tsx`, 1,253 lines; `HistoryDialogs.tsx`).** Preserve the URL (`snapshot`, `branch_name`, `abandoned`, push), the panel/sheet layout, the merge dialog, the 29.8/29.9 rules (`mayDiscardBranch`, `mayMergeBranch`), the existing test ids (`branch-update`, `branch-update-inline`, `history-change-<id>`, …). Don't split the file or move shared pieces (35.13).
- **Update direction.** For `update_branch_from_main`, ours = the branch, theirs = main; a conflict's `main` is main's value and `branch` the branch's; resolution `'main'` takes main's, `'branch'` keeps the branch's. Every preview entry is a record main changed. Resolutions for a record with no conflict are refused (`400 invalid_resolution`), so only conflicted paths are sent.
- **MergeConflictField** is shared with the branch review page (29.7); the new `labels` prop defaults to today's wording so BranchReviewView is untouched.
- **ReviewQueueView.** Keep today's modifier check (Shift+key ignored) and the combobox/textbox/option role checks (shortcut tests pin them).
- **API client.** `executeFetch` adds credentials and reports auth errors; `apiGetText` must keep returning a string and throwing `ApiError` with the problem body; the `no-direct-fetch` gate allows fetch only in `client.ts`.

### Testing

- Web: Vitest + Testing Library, co-located; invented names (Holm, Keller, Reppot); mock `api/branches` as `merge.test.tsx` does.
- Playwright: own server on 3997 (`e2e/serve.mjs`, scratch repo), never port 3000; the owner's `run.sh` watchers run from the main checkout, so this worktree's `dist` is free for `pnpm build`.
- Known flakes: blob-maintenance "the delete waits for an upload holding the gate"; TreeExplorer "re-centring … Back returns".

### References

- `_bmad-output/implementation-artifacts/architecture-review-2027-01-01.md` (Top 10 #8, I-19, I-20) and the web sub-review notes.
- `_bmad-output/implementation-artifacts/deferred-work.md` (29.2, 29.6, 35.2, 35.3, 35.7 sections).
- `docs/ui/ui-rules.md` §2, §3, §4.4, §4.7, §5; `docs/design/git-refs-spec.md` §9 (update, resolutions).
- Previous story: `35-8-pdf-text-index-rebuild.md` (pattern: evidence first, deviations recorded).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-dev-story, 2027-01-01.

### Debug Log References

- The first Playwright run of the update dialog showed "touch no records": main's `update_person_metadata` over HTTP with the `human-ui` shim was **staged**, so main's only new commit was a staging file (`ignored_paths: 1`). The check now approves it first, as `branches.spec.ts` does. Not a product bug.
- The temporary spec's person-page check matched the heading's display form ("Ida (letters) … Holm"), not the stored "Holm, Ida (letters) …".

### Completion Notes List

- **AC1 (#8a):** `dropQueryClient(branch)` refreshes the viewed branch's client in place (`invalidateQueries()`, stays in the map) and drops only branches not viewed; every History call site benefits (update, discard, delete, merge). After *Update from main* History also invalidates that branch's change list and main's branch list.
- **AC2 (#8b):** the review queue's `a`/`r`/`s` listener is detached while Bulk approve, Bulk reject or Spot check is open, and ignores keys from inside any dialog, menu or listbox (shared `isListKeyInert`, `ignoreInDialogs`); the role checks stay.
- **AC3 (I-19):** 15 rings now `outline: 'none'` + `boxShadow: 'var(--ring)'` (`inset` on the 4 rows that sat inside a clipping frame with `outlineOffset: -2`). `theme/focus-ring.test.ts` scans the source for the token used as an outline.
- **AC4 (I-20):** `apiGetText` uses the shared auth headers (same-origin credentials) and `reportAuthError`; `apiHeadContentType` reports a 401; the JSDoc is back on `apiGetText`.
- **AC5:** new `UpdateFromMainDialog` (HistoryDialogs.tsx): dry run via `planBranchUpdate` (`POST /api/branches/update { dry_run: true }`), counts, conflicted records by name + `IdCopy` with one `MergeConflictField` per field (new optional `labels` prop: *Take main's* / *Keep the branch's*; BranchReviewView keeps its words), *Update* disabled with "N fields still to choose" until all are chosen, resolutions sent only for conflict paths, `merge_conflicts`/`invalid_resolution` refetch the plan and clear choices, other refusals shown with problems named by record, full screen below `sm`. Both entry points (⋯ menu and the alert) open it. The wrong "decide in the branch review queue" toast is gone.
- **AC6:** "No other branches." waits for the list; the snapshots skeleton no longer depends on the branch list; *Show more* aborts on unmount/new first page; change rows: name or `unknownLabel` + `IdCopy` outside the row button; CompareDialog title never the ID.
- **AC7:** new `ui/use-full-screen-dialog.ts`; `ConfirmDeleteDialog` and the six review dialogs go full screen below `sm`.
- **AC8:** `✕` → `<Icon name="close">`; "Open →" → "Open" + `arrow_forward`; the selection-cap warning is DEV-only and names no id.
- **AC9:** `editedBy()` + an "Edited by you/<user>/an agent, <time>" line on open proposals whose `updated` differs from `proposed_at`; the decided "Updated" time's aria-label now says "updated at" (it said "proposed at").
- **AC10:** TokensPage adds one sentence for a signed-in user with an effective workspace.
- **AC11:** 15 `vh` heights → `dvh` in 9 files; EditHeader/SaveBar use `color-mix(in srgb, var(--surface) 96%, transparent)`. `theme/viewport-and-bars.test.ts` guards both.
- **Decisions (conservative, for the owner):** (a) *Update from main* now always opens a dialog (preview first, like *Merge into main…*), also without conflicts — one click more, in exchange for seeing what comes in; (b) the new small hook `useFullScreenDialog` lives in `ui/` because seven files needed it — 35.13's shared dialogs can absorb it; (c) snapshot stepping keeps `replace` (reader stepping, like the photo viewer, ui-rules §2.4), the "All snapshots" back label stays; (d) the tokens sentence doesn't claim how token writes behave in the workspace itself (their default branch is the caller's choice); (e) the edited marker is on the detail page only (the list DTO has no `updated`; a list column would need a server change).
- **Not done (see Scope → Out):** the ~25 other dialogs outside these screens, other hex colours, ULIDs in review-row accessible names, History panel `IdCopy`, switcher titles (Epic 36), `isOwnWrite` window, query signals.
- **No route/tool change:** `permissions.ts`, `local-mode-routes.txt`, MCP pins and the 35.3 policy tables untouched; no server or core change; no dependency.
- **Verification:** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); `npx vitest --run --maxWorkers=4`: 490 files passed, 2 skipped; 4565 tests passed, 34 skipped, 0 failed; full Playwright (390/600/768/1280): 189 passed, 3 skipped. A temporary Playwright spec (deleted) checked at all four widths: the update dialog settles a real conflict in the browser and the viewed branch page refreshes (alert gone, branch kept its value), the review queue's `r`/`s` leave Bulk approve alone, a History change row shows its name with `IdCopy` and draws an inset focus ring, dialogs full width at 390, no sideways scroll — 12 passed.
- deferred-work.md: four items marked resolved (29.2 ConfirmDeleteDialog, 29.6 change-list ID, 35.2/35.3 tokens line, 35.7 edited marker).
- **Code review 2027-01-01 (deviations):** (a) the one server change of this story: `update` takes the dry run's `tip`/`main` (optional; any move refused with `409 branch_moved` / `main_moved`), because without it the web could not keep a wrong merge out (same conflict path, new value); HTTP and MCP alike, no new route or tool, permissions/pins/policy tables unchanged, git-refs-spec §9 updated. This deviates from "No server change" in Scope/AC5. (b) After a stale refusal the dialog no longer clears every choice: choices whose three values are unchanged stay (AC5 said "clear the choices"); only changed ones are asked again. (c) `dropQueryClient` (discard, delete, merge-and-close) no longer refreshes a still-viewed branch: it drops it once the view leaves it; the update uses the new `refreshQueryClient` (AC1 behaviour). (d) Review-queue `a`/`r`/`s` fire from a focused row checkbox (shared `isListKeyInert`, review 29.7 rule); pinned by a test. (e) The Playwright check of the update dialog is now permanent in `e2e/branches.spec.ts`.
- **Code review verification:** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); `npx vitest --run --maxWorkers=4`: 488 files passed, 2 skipped, 2 failed = the two known flakes (blob-maintenance gate, TreeExplorer re-centring), both passing when rerun; 4586 tests passed, 34 skipped; full Playwright (390/600/768/1280): 193 passed, 3 skipped (the new update-dialog check at all four widths included).

### File List

New:
- packages/web/src/api/client.text-auth.test.ts
- packages/web/src/api/query-client.test.ts
- packages/web/src/features/history/history-fixes.test.tsx
- packages/web/src/features/history/update-from-main.test.tsx
- packages/web/src/theme/focus-ring.test.ts
- packages/web/src/theme/viewport-and-bars.test.ts
- packages/web/src/ui/use-full-screen-dialog.ts
- packages/web/src/ui/use-full-screen-dialog.test.tsx

Modified:
- packages/core/src/git/merge.ts, merge.test.ts (code review: update pinned to the dry run's tips)
- packages/server/src/routes/branch-merge.ts, branch-merge.test.ts, mcp-tools/register.ts (code review: `tip`/`main` on update)
- docs/design/git-refs-spec.md (code review: §9 update arguments)
- packages/web/e2e/branches.spec.ts (code review: permanent update-dialog check)
- packages/web/src/api/branches.ts, client.ts, client.text-auth.test.ts, entities.ts, query-client.ts, query-client.test.ts
- packages/web/src/auth/AuthGate.tsx, AuthScreens.tsx, auth-ui-review.test.tsx
- packages/web/src/features/account/TokensPage.tsx
- packages/web/src/features/albums/AlbumsPage.tsx, AlbumsPanel.tsx, FilterPopover.tsx
- packages/web/src/features/attachments/MediaViewerDialog.tsx, TranscriptionPane.tsx
- packages/web/src/features/collections/CollectionsPage.tsx, SourceFilterPopover.tsx
- packages/web/src/features/history/CompareDialog.tsx, HistoryDialogs.tsx, HistoryPage.tsx, merge.test.tsx, history-fixes.test.tsx, update-from-main.test.tsx
- packages/web/src/features/person/EvidencePeek.tsx, edit/EditHeader.tsx, edit/SaveBar.tsx, modals/ModalShell.tsx
- packages/web/src/theme/focus-ring.test.ts, viewport-and-bars.test.ts (code review)
- packages/web/src/features/photos/PhotoStage.tsx
- packages/web/src/features/review-queue/ApproveDialog.tsx, BulkApproveDialog.tsx, BulkRejectDialog.tsx, EditApproveDialog.tsx, MergeConflictField.tsx, MergeConflictField.test.tsx, RejectDialog.tsx, ReviewQueueTable.tsx, ReviewQueueTable.test.tsx, ReviewQueueView.tsx, ReviewQueueView.keyboard.test.tsx, SpotCheckModal.tsx, StagedWriteProvenancePanel.tsx, StagedWriteProvenancePanel.test.tsx, use-review-queue-selection-store.ts, use-review-queue-selection-store.test.ts
- packages/web/src/features/server/ServerSetupPage.tsx
- packages/web/src/features/source/RegionAnnotator.tsx
- packages/web/src/ui/ConfirmDeleteDialog.tsx
- _bmad-output/implementation-artifacts/deferred-work.md, sprint-status.yaml, 35-9-web-fixes-epic-29-screens.md

## Change Log

- 2027-01-01: story created (ready-for-dev).
- 2027-01-01: implemented (bmad-dev-story); all 12 tasks done; status review.
- 2027-01-01: Code review: 21 patches applied, 3 deferred, 6 dismissed. Status → done.
