# Story 29.7: One review surface — branches in the review queue, decided record by record

Status: review

<!-- Created 2027-01-01 by bmad-create-story (unattended Epic 29 build authorised by the owner on 2026-12-31). Epic 29, sixth build story after 29.4 (80c1def), 29.3 (497e7d5), 29.2 (d0c3dff + 8157e08), 29.5 (1837c30 + 5d1d301) and 29.6 (724d06c + review 2ba6b91). Contract: docs/design/git-refs-spec.md §11 (review surface), §9 + "As built (29.6)" and "(29.6 code review)" (merge API: decisions[], tip, main, resolutions), §8 as built (pointer segments, EntityDiff), §4 as built 29.5 (review requests, pending proposals), §13 row 29.7; UX spec §11.10 ("Review queue" bullet: BranchReviewItem, MergeConflictField); ADR-P6 (architecture.md). Surveyed on dev at 2ba6b91. Next in the build order: 29.10. -->

## Story

As a reviewer,
I want branches waiting for review in the same queue as proposals,
so that I review everything in one place with the same keys and reasoning dialog.

## Scope

**In:**
- web, review queue (`packages/web/src/features/review-queue/`): a **Branches waiting for review** section at the top of `/review-queue` (one item per branch whose latest `branch(review)` request is newer than its latest write), and a **branch review page** `/review-queue/branch?name=<branch>` (the `BranchReviewItem` of UX §11.10) with the summary by type, the records one by one (their field diff), per-record approve / reject, conflicts inline with a resolution choice (`MergeConflictField`: main, branch, or an edited value where the merge API takes one), approve-all with reasoning, j/k and a/r, the same reasoning dialog, and *Merge into main* through 29.6's `POST /api/branches/merge` (`decisions[]`, `all`, `tip`, `main`, `resolutions`);
- the header's review bell counts branches waiting for review as well as proposals;
- History's *Merge into main…* dialog (29.6) points records with conflicts to the branch review page instead of saying "comes with the branch review queue";
- server / MCP: `list_branches` (MCP) and `GET /api/branches` take an optional `review_requested` filter, so an agent lists the same branch items the queue shows; MCP instructions say where branch reviews appear and that agents that may approve decide them with `merge_branch`;
- docs: spec §11 "As built (29.7)", §6 row for `list_branches`, §13 row, epics, UX §11.10 note, keyboard conventions.

**Out:** pushing branches (29.10), `hypo/` promote/abandon wording (29.8), `work/` branches (29.9), editing a whole object or array value in a conflict (main or branch only, see D4), a two-pane queue at `lg` (the queue is single-pane today; unchanged).

## Acceptance Criteria

1. **Branch items in the queue.** `/review-queue` shows, above the proposals table, a section *Branches waiting for review* when at least one branch has `review.requested === true` in `GET /api/branches` (the query `branchesKey`, shared with the switcher). Each item: the branch title (UX §11.10: "Claude's branch: <title>" for an agent's branch, via the same words History uses), who asked and when (relative time), the review summary (one line, ellipsized), how many records it changed (`ahead` is commits, so the count comes from the branch's change summary `GET /api/branches/changes?name=&limit=1` → `summary.total` and counts by type), a *proposals still waiting* note when `pending_proposals > 0`, and `IdCopy` for the branch name (the name is never text, ui-rules §3.7). Activating an item opens `/review-queue/branch?name=<name>` (push). The section is hidden while the queue is filtered to one batch (a batch is a proposals concept). Phones: the same two-line card look as the proposals list below `sm`; 360 px without sideways scroll.
2. **Branch review page** `/review-queue/branch?name=<name>[&record=<id>]` (route in `router.tsx`; a static segment, so it wins over `review-queue/:id`). It loads the merge plan with a dry run (`POST /api/branches/merge {name, dry_run: true}`) and the branch list entry. Header: back link to the queue, the title (as AC1) with `IdCopy` for the name, a meta line (who opened it, review requested by/at, the purpose as a lead paragraph when present, the summary). **Summary by type:** one line per record type with counts per change ("People: 2 added, 1 changed"; "1 deleted"), plus "N with conflicts". Errors: unknown branch → the problem and a back link; a branch with no changes → "This branch changed no records" (merge still possible? no: nothing to merge; the page offers *Back to the queue*).
3. **Records.** Each plan entry is a row: name first (`unknownLabel` when unnamed) with `IdCopy`, the change word (added / changed / deleted), "changed on main too" when `main_changed`, a conflict count, and the decision state (Approved / Rejected / Not decided; a rejected record's note shown). Order: records with conflicts first, then deleted, changed, added (as History's dialog lists deletions first). The **focused** record (`record` URL param; the first record by default, left out of the URL) shows its field diff (`EntityDiff`, from `GET /api/diff?id=&from=<merge_base>&to=<tip>`, i.e. what the branch changed), and its conflicts inline (AC4). Clicking a record focuses it (push); j/k focus the next/previous record (replace, as stepping in a viewer, ui-rules §2.4).
4. **Conflicts inline** (`MergeConflictField`, one per conflict of the focused record): the field's label (`fieldLabel` from `EntityDiff`; `body` → "Notes", `entity` → "The whole record", `file:translations/<AT>/<lang>.md` → "Translation (<lang>)"), the base value, and a radio group *Keep main* (main's value, rendered with `ValueCell`), *Take the branch's* (branch's value), *Edit* (a text field seeded with the branch's value) — *Edit* only where a `{ value }` resolution makes sense and can be typed: `body`, translation files, and fields whose values are strings or absent on every side; `entity` and object/array/number values offer main or branch only (D4). A record's resolutions are local state and sent as `decisions[i].resolutions` (`{ [path]: 'main' | 'branch' | { value } }`). A record with an unresolved conflict can't be approved (its approve action explains why and focuses the first conflict); rejecting it needs no resolutions (the API refuses resolutions on a rejected record, so they are dropped).
5. **Decisions and the same reasoning dialog.** With `approve` capability (`useCan('approve')`; false on a snapshot and for viewers, who see the page read only with "Only owners and editors can approve or reject"), each record has *Approve* and *Reject*. Both open the queue's reasoning dialog (`ReasoningDialog`, one component shared by the branch page, with the look and words of the proposals' Approve/Reject dialogs: *Reasoning (optional)* for approve, *Reasoning (required)* for reject, full screen below `sm`). Confirming records the decision locally (decisions are unsaved input, not URL state, ui-rules §2.2) and moves the focus to the next undecided record. A decided record offers *Change decision* (clears it). Nothing is written until the merge (AC6).
6. **Approve all and merge.** *Approve all…* (button; keystroke `Shift+A`) and *Merge into main…* open one merge dialog (the reasoning dialog with the merge's fields): the counts it will send (approved, rejected, records without a decision that `all: "approve"` approves — only those without conflicts), overall *Why merge?* (required, ≤ 4000), *Keep the branch open*, *Merge*. Records with conflicts and no decision block the dialog's *Merge* with their names listed (ui-rules §3.1). The request: `{ name, decisions: [explicit decisions, with resolutions for approved records], all: 'approve' when any undecided conflict-free record remains, reasoning, keep_branch, tip: plan.tip, main: plan.main }`. Success: a toast on the queue ("Merged “<title>” into main: N approved, M rejected") after navigating to `/review-queue` (push, ui-rules §2.5); the branches, merges, review-queue and main's query caches are invalidated (as History does).
7. **Refusals.** `409 branch_moved` / `main_moved` → the plan is fetched again, local decisions and resolutions are cleared, and the page says "The branch or main changed since you opened it; review it again" (conservative: nothing reaches main that the reviewer didn't see, spec §9 as built). `409 branch_has_pending_proposals` → the page's alert (AC8). `422 merge_invalid` → the problems listed under the dialog's error, each with the record's name (`problems[].id` → plan names) and its `detail`. `409 merge_conflicts` / `400 decisions_incomplete` / `invalid_resolution` → the error with the records named. Any other problem → `ProblemDetailsDisplay`.
8. **Pending proposals.** When the branch list says `pending_proposals > 0`, the page shows an alert ("N proposals on this branch still wait for a decision; a branch is merged only when none wait") with *Open them* (`/review-queue?branch=<name>`, push) and the merge actions are disabled.
9. **Keys** (docs/ui/keyboard-conventions.md, inert while typing or while a dialog is open, no modifier except `Shift+A`): `j`/`k` next/previous record; `a` approve the focused record (opens the reasoning dialog); `r` reject it (opens the reasoning dialog); `Shift+A` approve all (opens the merge dialog). Without `approve`, only j/k.
10. **Review bell.** The header's review count = proposed staged writes + branches waiting for review (from the shared branches query); its tooltip stays "Review queue (N waiting)".
11. **History.** The 29.6 merge dialog's conflict alert says the records need a decision field by field and links *Review in the queue* → `/review-queue/branch?name=<name>` (push).
12. **MCP / HTTP.** `list_branches { review_requested?: boolean }` and `GET /api/branches?review_requested=true|false` filter the list (main is never listed when the filter is `true`); an invalid value → `400` validation problem (HTTP; MCP by its schema). The tool description and the MCP instructions (`mcp-text-format.ts` Branches paragraph) say: branches waiting for review appear in the researcher's review queue beside proposals; `list_branches` with `review_requested: true` lists them; an agent that may approve decides one record by record with `merge_branch` (dry run first). Tool count unchanged (71); pins unchanged; `local-mode-routes.txt` unchanged (no new route).
13. **ui-rules:** names first, IDs behind `IdCopy` (§3); URL state only through `useUrlState` / `useUrlParams` (`name`, `record`; defaults left out; Back tests, §2.7); tokens and Material Symbols through `<Icon>` only (§5); 360 px without sideways scroll, diffs scroll inside their frame (§4.1); touch targets ≥ 40 px below `md` (§4.5); dialogs full screen below `sm` (§4.4); dark mode by tokens.
14. **Tests** (spec §13 29.7 row; invented names):
    - server: `GET /api/branches?review_requested=true` lists only branches after `request_branch_review` (and drops one written to after its request), `400` for a bad value; MCP `list_branches { review_requested: true }`; an agent (token with `approve`) lists the branch, dry-runs and merges it with per-record decisions, a `{ value }` resolution and a rejection via `merge_branch`; the instructions text pin updated;
    - web (Vitest + Testing Library): the queue section renders branch items from `review.requested` only, opens the page (push); the page shows the summary by type, records in order, the focused diff; a/r open the reasoning dialog and record decisions, j/k move the focus (URL `record`, replace); conflict resolution main / branch / edit and approve blocked until resolved; approve-all sends `all` + explicit decisions + resolutions + `tip`/`main`; `branch_moved` refetches the plan and clears decisions; pending proposals disable merging; read-only without `approve`; the bell counts branches;
    - Playwright (`e2e/branches.spec.ts`): a branch with a review request appears in the queue, opens, records are approved/rejected with keys, a conflict is resolved, the merge lands; no sideways scroll at every width; Back from the branch page returns to the queue.
15. **Docs:** spec §11 "As built (29.7)" with every decision below; §6 `list_branches` row gains `review_requested?`; §13 row marked built; epics Story 29.7 "Built" line; UX spec §11.10 review-queue bullet as built; `docs/ui/keyboard-conventions.md` consumer line for the branch review page (`Shift+A`).

## Tasks / Subtasks

- [x] **T1 Server filter** (AC12): `review_requested` on `GET /api/branches` and `list_branches`; tool description; instructions paragraph; tests (HTTP, MCP, agent merge with decisions/resolutions); update the instructions pin in `branch-merge.test.ts` if it pins the changed sentence.
- [x] **T2 Web API** (AC2, AC6): `api/branches.ts` — `mergeBranch` body type gains `resolutions` per decision; `planBranchMerge` unchanged; `MergeProblem` type for `merge_invalid` problems.
- [x] **T3 Shared pieces** (AC5): `ReasoningDialog` (review-queue) — title, optional/required reasoning, confirm label/colour, children, full screen below `sm`; `branchTitle(b)` / `whoseLine` moved or re-exported from History for the queue (one source of words).
- [x] **T4 Queue section** (AC1, AC10): `BranchReviewList.tsx` in `ReviewQueueView`; bell count in `RootlineShell.tsx`; tests.
- [x] **T5 Branch review page** (AC2–AC9, AC13): route `routes/review-queue-branch.tsx`, `BranchReviewView.tsx`, `BranchRecordRow`, `MergeConflictField.tsx`, `BranchMergeDialog`, keyboard; tests (component + keyboard + merge request shape + refusals).
- [x] **T6 History link** (AC11): `HistoryDialogs.tsx` MergeDialog conflict alert; test update.
- [x] **T7 Playwright** (AC14): `e2e/branches.spec.ts` scenario at all widths; screenshots at 390 and 1280 checked by hand (temporary, deleted).
- [x] **T8 Docs** (AC15).
- [x] **T9 Full run:** `pnpm build`, `pnpm -s typecheck` (exit code), `pnpm lint` (0 errors), `npx vitest --run --maxWorkers=4`, Playwright (own server on 3997).

## Dev Notes

### Guardrails

- **Merge through 29.6's API only.** No new merge logic in the web or the server. Dry run first (`dry_run: true` → `MergePlan` with `tip`, `main`, `merge_base`, `entries[]` with `conflicts[{path, base, main, branch}]`); the merge sends `tip` (required, `400 tip_required`) and `main` (refuses a main that moved under the plan's records). Every changed record needs a decision or `all: "approve"` (covers only conflict-free undecided records). A rejected record takes **no** resolutions (`400 invalid_resolution`). Resolution values: `'main' | 'branch' | { value }`; `entity` takes main or branch only; `{ value: null }` removes a field.
- **Staging stays main's inbox** (ADR-P6): branch items are *not* staged writes; they come from `GET /api/branches` (`review.requested`: the latest `branch(review)` commit is newer than the latest write). Do not add rows to `staged_writes` or a SQLite table.
- **Agents may approve** (owner decision 2026-12-19): `merge_branch` needs `approve`, agents included; MCP wording must not reintroduce "only when the researcher asks".
- **No new route, no new tool, no new dependency, no schema change.** `list_branches` gains an optional argument only (pins unchanged).
- **Privacy:** branch names, titles and summaries are free text; never log them (NFR21). Tests use invented names (Anna Keller, Lindqvist, …).
- **Don't refactor the proposals' Approve/Reject dialogs** (they carry optimistic updates and navigation); the shared `ReasoningDialog` copies their layout and words for the branch page (decision D3).

### What exists today (dev at 2ba6b91)

| Area | Today | Where |
|---|---|---|
| Queue list | `ReviewQueueView` (filters, table/cards, bulk bar, a/r/s keys on selection, spot-check j/k) | `web/src/features/review-queue/ReviewQueueView.tsx`, `ReviewQueueTable.tsx` |
| Detail | `StagedWriteDetailView` (a/r/e keys, Approve/EditApprove/Reject dialogs, push back to the queue) | `StagedWriteDetailView.tsx`, `ApproveDialog.tsx`, `RejectDialog.tsx` |
| Diff | `EntityDiff`, `ValueCell`, `fieldLabel`, `DiffNames` | `EntityDiff.tsx` |
| Keys | `useListKeyboard` (j/k/space/a/r/t, inert in inputs, no modifiers) | `web/src/ui/useListKeyboard.ts` |
| Branch API | `getBranches`, `planBranchMerge`, `mergeBranch` (no resolutions yet), `MergePlan`, `branchesKey`, `mergesKey` | `web/src/api/branches.ts` |
| Diff API | `getEntityDiff(id, from, to)`, `getBranchChanges(name, {limit})` | `web/src/api/diff.ts` |
| History merge | `MergeDialog` (all or nothing; conflicts named and blocking), `ReasonDialog`, `whoseLine` | `web/src/features/history/HistoryDialogs.tsx`, `HistoryPage.tsx` |
| Bell | `useReviewCount` (proposed count) | `web/src/shell/RootlineShell.tsx` |
| Server | `listBranches`, routes, `executeMergeBranch` | `server/src/routes/branches.ts`, `branch-merge.ts`, `mcp-tools/register.ts`, `mcp-text-format.ts` |

### Design notes (decisions for the unattended build; the owner checks them)

- **D1 Where branch items live:** a section above the proposals table on `/review-queue` (not mixed into the paged table: the table's rows, selection, bulk bar and filters are staged-write concepts, and a branch is reviewed as a whole, ADR-P6). Hidden when the queue is filtered to a batch.
- **D2 Route:** `/review-queue/branch?name=` (names contain slashes, so the query string, as `/api/branches/changes?name=`); `record` is the focused record (push on click, replace on j/k).
- **D3 Reasoning dialog:** one `ReasoningDialog` component for per-record approve (optional) / reject (required) and the merge (required overall reasoning); the proposals' dialogs are left as they are.
- **D4 Edited values:** offered for `body`, translation files and string-valued fields; objects, arrays, numbers and `entity` take main or the branch (typing JSON in a phone form is error-prone; the API would take it).
- **D5 Record diff:** `GET /api/diff` from the plan's `merge_base` to its `tip` (what the branch did); main's side is shown in the conflict fields.
- **D6 Stale plan:** on `branch_moved` / `main_moved` decisions are cleared and the plan reloaded (the reviewer reviews again).
- **D7 Bell:** counts branches waiting too, so the one review surface has one count.
- **D8 MCP:** `list_branches { review_requested }` instead of a new tool; merging stays `merge_branch`.

### Previous story intelligence

- 29.6: `MergeDialog` pattern (dry run → reason → merge with `tip` + `main`; refetch plan on `STALE_PLAN` codes; `mergeProblems(err)` lines); `usePhone()` for full-screen dialogs; invalidate `branchesKey`, `mergesKey` and `mainQueryClient` after a merge; decisions/resolutions validation messages; `unknownLabel` for unnamed records; `minHeight: 40` on buttons; `--text-body-sm` etc. for sizes.
- 29.5: `whoseLine` words ("Claude's branch" from `opened_by` of an `ai` branch); branch name only behind `IdCopy`; `pending_proposals` blocks merges.
- 29.3: `EntityDiff` heading with name + `IdCopy` + change word; `fieldLabel(path, names, itemLabels)`.
- Reviews keep asking for: IdCopy on every record row, names not IDs, 40 px targets, tokens not raw sizes, Back tests for URL params, phone layouts checked in Playwright.

### Project Structure Notes

- New: `web/src/features/review-queue/BranchReviewList.tsx`, `BranchReviewView.tsx`, `MergeConflictField.tsx`, `ReasoningDialog.tsx`, `branch-review.ts` (pure helpers: ordering, counts by type, request building, editable check), tests beside them; `web/src/routes/review-queue-branch.tsx`.
- Changed: `router.tsx`, `ReviewQueueView.tsx`, `RootlineShell.tsx`, `api/branches.ts`, `features/history/HistoryDialogs.tsx` (+ `HistoryPage.tsx` if `whoseLine` moves), server `routes/branches.ts`, `mcp-tools/register.ts`, `mcp-text-format.ts`, tests, docs.

### References

- [Source: docs/design/git-refs-spec.md §4 as built (29.5), §6, §8 as built, §9 + as built (29.6) + (29.6 code review), §11, §13]
- [Source: _bmad-output/planning-artifacts/ux-design-specification.md §11.10, Review Queue components, §12.1]
- [Source: _bmad-output/planning-artifacts/epics.md#Story 29.7]
- [Source: _bmad-output/planning-artifacts/architecture.md#ADR-P6]
- [Source: _bmad-output/project-context.md; docs/ui/ui-rules.md; docs/ui/patterns.md; docs/ui/keyboard-conventions.md; CLAUDE.md]
- [Source: _bmad-output/implementation-artifacts/29-6-entity-level-merge-with-recorded-reasoning.md, 29-5-ai-works-on-a-branch.md]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), unattended Epic 29 build.

### Debug Log References

- Playwright: a quick `r` right after approving a record reached the keyboard handler before the router had moved the focus (URL `record`, replace), so it could overwrite the decision just made. Fixed by giving a decided record no a/r key until *Change decision* (component test added).
- Vitest: the new queue test's fetch mock first answered `/api/list_batches` with the staged-writes shape (BatchHeader threw an unhandled error, exit 1 with every test green); mock answers `{ batches: [] }` now.

### Completion Notes List

- 2027-01-01: Ultimate context engine analysis completed - comprehensive developer guide created.
- Mockup step skipped: owner authorised the unattended Epic 29 build (2026-12-31); UI follows docs/ui/patterns.md and the existing review queue.
- Server: `GET /api/branches?review_requested=true|false` (400 otherwise) and `list_branches { review_requested }` filter the branch list (no new route or tool; 71 tools, pins and `local-mode-routes.txt` unchanged); tool description and MCP instructions say branch reviews appear in the queue beside proposals. 3 server tests: an agent token with approve opens a branch, writes, asks for review, lists it, dry-runs and merges with an edited `{ value }` resolution, an approval with reasoning and a rejection; a write after the request withdraws it; the instructions pin.
- Web: `BranchReviewList` (queue section, hidden for a batch filter), `BranchReviewView` (route `/review-queue/branch?name=&record=`), `MergeConflictField`, `ReasoningDialog`, pure `branch-review.ts` (order, summary by type, editable check, request builder); `branch/branch-words.ts` now holds History's branch words (`branchTitle`, `isYours`, `whoseLine`) plus `reviewItemTitle`; the bell counts waiting branches; History's merge dialog links conflicts to the review item; a merge toast on the queue. Tests: 6 logic, 11 page/list (keys, URL push/replace and Back, conflict choice, request shape, stale plan, 422 problems, pending proposals, read only), 3 conflict field, 2 queue view, 1 bell, 1 History link; Playwright: decide-and-merge flow with keys and a conflict at all four widths (no sideways scroll on queue, page and dialog) and Back from the review item. Screenshots at 390 and 1280 checked by hand, then deleted.
- Decisions / deviations for the owner: D1–D8 as written. Additionally (a) the capability check is `useCanOnMain('approve')` (not `useCan`, AC5's wording): merging is a main-only action like History's, so a snapshot viewed in the tab doesn't hide it; (b) a decided record ignores a/r until *Change decision* (prevents a fast second key from overwriting a decision); (c) *Approve all…* and *Merge into main…* open the same dialog (approve all = the undecided conflict-free records, via `all: "approve"`); (d) the proposals' Approve/Reject dialogs were not refactored onto `ReasoningDialog` (D3); (e) "Review requested by you" when the requester is the person using the app.
- Verification (final run): `pnpm build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); `npx vitest --run --maxWorkers=4` 455 files passed / 2 skipped, 4153 tests passed / 34 skipped, exit 0; Playwright (own server, port 3997) 181 passed / 3 skipped.

### File List

- `_bmad-output/implementation-artifacts/29-7-one-review-surface.md` (new)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)
- `_bmad-output/planning-artifacts/epics.md`
- `_bmad-output/planning-artifacts/ux-design-specification.md`
- `docs/design/git-refs-spec.md`
- `docs/ui/keyboard-conventions.md`
- `packages/server/src/routes/branches.ts`
- `packages/server/src/routes/branch-merge.test.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/mcp-text-format.ts`
- `packages/web/src/api/branches.ts`
- `packages/web/src/branch/branch-words.ts` (new)
- `packages/web/src/features/history/HistoryPage.tsx`
- `packages/web/src/features/history/HistoryDialogs.tsx`
- `packages/web/src/features/history/merge.test.tsx`
- `packages/web/src/features/review-queue/BranchReviewList.tsx` (new)
- `packages/web/src/features/review-queue/BranchReviewView.tsx` (new)
- `packages/web/src/features/review-queue/BranchReview.test.tsx` (new)
- `packages/web/src/features/review-queue/MergeConflictField.tsx` (new)
- `packages/web/src/features/review-queue/MergeConflictField.test.tsx` (new)
- `packages/web/src/features/review-queue/ReasoningDialog.tsx` (new)
- `packages/web/src/features/review-queue/branch-review.ts` (new)
- `packages/web/src/features/review-queue/branch-review.test.ts` (new)
- `packages/web/src/features/review-queue/ReviewQueueView.tsx`
- `packages/web/src/features/review-queue/ReviewQueueView.test.tsx`
- `packages/web/src/features/review-queue/ReviewQueueTable.tsx` (`relativeTime` exported)
- `packages/web/src/routes/review-queue-branch.tsx` (new)
- `packages/web/src/router.tsx`
- `packages/web/src/shell/RootlineShell.tsx`
- `packages/web/src/shell/RootlineShell.test.tsx`
- `packages/web/e2e/branches.spec.ts`

## Change Log

- 2027-01-01: Story created (ready-for-dev).
- 2027-01-01: Implemented (branch items in the queue, branch review page with per-record decisions and inline conflicts, approve all, merge via 29.6's API; bell count; History link; `list_branches { review_requested }`; docs). Final run: build 0, typecheck exit 0, lint 0 errors (4 pre-existing warnings), vitest 455 files / 4153 tests passed (34 skipped), Playwright 181 passed / 3 skipped (port 3997). Status: review.
