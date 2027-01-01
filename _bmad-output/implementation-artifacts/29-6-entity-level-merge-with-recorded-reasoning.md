# Story 29.6: Merge per entity with recorded reasoning — `merge_branch`, `update_branch_from_main`, undo

Status: done

<!-- Created 2027-01-01 by bmad-create-story (unattended Epic 29 build authorised by the owner on 2026-12-31). Epic 29, fifth build story after 29.4 (80c1def), 29.3 (497e7d5), 29.2 (d0c3dff + 8157e08) and 29.5 (1837c30 + review 5d1d301). Contract: docs/design/git-refs-spec.md §9 (merge), §6 (merge_branch / update_branch_from_main rows), §3 (lock order), §4 (pending-proposal guard), §8 as built (pointer segments), §13 (29.6 row); ADR-P6 decision 9 (architecture.md). Surveyed on dev at 5d1d301. Next in the build order: 29.7 (one review surface). -->

## Story

As the owner,
I want to merge a branch into main entity by entity, with conflicts shown per field and my reasoning kept,
so that nothing reaches main unreviewed and every decision stays in the history.

## Scope

**In:**
- core `git/merge.ts`: the three-way field merge (`merge3`), the merge **plan** (what the branch changed, what main changed meanwhile, conflicts per field), **graph validation** (ids exist, symmetric relations, at most two parents, no ancestry cycle, schema), `mergeBranch` (one single-parent commit on main with `merged_from`, `merge_base`, `merge_decisions_json`, `decided_by`; the tip kept as `merged/<branch>/<time>`; the branch deleted unless kept), `updateBranchFromMain` (two-parent commit on the branch only), `undoMerge` (revert a whole merge, or one entity of it, as a new direct write on main), `listMerges`, `parseMergeMessage`;
- server: routes `POST /api/branches/merge`, `POST /api/branches/update`, `POST /api/branches/undo-merge`, `GET /api/branches/merges`; MCP `merge_branch`, `update_branch_from_main`, `undo_merge`, `list_merges`; permissions, local-mode routes, tool pins, MCP instructions;
- web (minimal, History branch detail; the review queue item with per-entity decisions is 29.7): *Merge into main…* (approve all without conflicts, reasoning, keep branch), *Update from main*, and a **Merges** list on main's page with *Undo this entity's merge* and *Revert this merge*;
- docs: spec §9 "As built (29.6)", epics, running-natively paragraph.

**Out (later stories):** the review queue item for branches with j/k, a/r and per-entity conflict resolution in the web (29.7); pushing branches and `merged/` tags (29.10); `hypo/` promote (29.8); `work/` (29.9); Story 10.4's entity merge (reuses `validateMergeGraph`).

## Acceptance Criteria

1. **Three-way merge (`merge3`, pure)** in `packages/core/src/git/merge.ts`, on parsed frontmatter (`base`, `main`, `branch`; `null` = the record is absent on that side) and bodies:
   - a field changed on one side only → that side; equal on both → taken; changed differently on both → **conflict** at its JSON pointer (spec §8 segments: object keys, `id` / `kind:other_id` for keyed array items);
   - `null` on one side and missing on the other is no change (as the diff);
   - objects merge key by key (key order: main's, then keys new on the branch);
   - arrays of objects keyed by `id` (or relations' `kind:other_id`) merge item by item (order: main's, then items new on the branch in the branch's order); an item deleted on one side and changed on the other is a conflict at the item's pointer;
   - `uniqueItems` arrays of scalars (the diff's sets) merge as sets and never conflict (added/removed members from both sides); album `items` (ordered) merge members the same way, keep main's order, put new members where the branch has them last; a reorder on both sides that differs is a conflict at the array's pointer;
   - other arrays (by position, e.g. `tags`) changed differently on both sides conflict as a whole at the array's pointer;
   - top-level `updated` / `updated_by`: the later of main and branch (never a conflict);
   - body changed differently on both sides → conflict `body` (no field pointer starts without `/`);
   - record deleted on one side and changed on the other → conflict `entity`; deleted on the branch and unchanged on main → deleted; added on the branch → taken as is (added on both with different content merges with an empty base);
   - `resolutions` (`{ [path]: 'main' | 'branch' | { value } }`) settle conflicts; `{ value: null }` removes a field; `entity` takes `main` or `branch` only; an unknown resolution path → `400 invalid_resolution`.
2. **Plan** `planMerge(mainRoot, name)` (core, read only): `tip` = the branch tip, `main` = main's tip, `base` = `git merge-base`; the branch's changes from one `git diff --raw -z --no-renames base tip` (entity files mapped by id in both layouts, translation files `translations/<AT-id>/<lang>.md` grouped with their attachment, other paths counted as `ignored_paths`); main's changes since `base` for the same ids; blobs read through one `cat-file --batch`; a record whose content the branch did not change (a layout move) is left out. Each entry `{ id, type, name, change: added|deleted|modified, main_changed, conflicts: [{ path, base, main, branch }], merged }`. Translation files: changed on the branch only → taken; on both with different content → conflict `file:translations/<AT-id>/<lang>.md` (resolution `main`, `branch` or `{ value: <text> | null }`).
3. **Decisions** (`mergeBranch(mainRoot, name, opts)`): `decisions[] { id, decision: 'approve' | 'reject', reasoning?, resolutions? }` and/or `all: 'approve'` (approves every changed record without a conflict that has no decision of its own); `reasoning` (overall) required, 1–4000 characters, no control characters except newline/tab; per-entity reasoning ≤ 2000. Errors: an id that the branch did not change → `400 invalid_decision`; a changed record with no decision and not covered by `all` → `400 decisions_incomplete` (listing ids); an approved record with unresolved conflicts → `409 merge_conflicts` with `conflicts: [{ id, paths }]`; `dry_run: true` answers the plan with the decisions applied (no write). Rejected records are not written; their reasoning is recorded.
4. **Graph validation** `validateMergeGraph` (core, exported for Story 10.4) on the would-be result (main's tree + approved merged records): `422 merge_invalid` with `problems: [{ id, code, detail }]` when
   - `missing_ref`: an approved record references an id (any entity-id-shaped string in its frontmatter other than its own `id`, `S-…#EV-…` counted as its source) that exists neither on main nor among the approved records, or that the merge deletes;
   - `dangling_ref`: an approved delete leaves a reference to it in a main record the merge doesn't rewrite (found with one `git grep` on main's tree);
   - `asymmetric_relation`: a person the merge writes has a relation whose reciprocal (core `RECIPROCAL_KIND`) is missing on the other person, or the other way round — only for pairs whose relations differ from main (a pre-existing asymmetry on main never blocks a merge);
   - `too_many_parents`: a person whose parent set the merge changes ends with more than two birth parents (pedigree absent or `birth`; adoptive and candidate parents don't count), from `parent` relations and the other side's `child` relations;
   - `ancestry_cycle`: a cycle in the parent graph that contains a person the merge writes;
   - `schema`: a merged file fails the schema validator (run on a copy; AJV defaults never reach the file).
   The people graph is read from main's tree (one `ls-tree` + one `cat-file --batch`) only when the merge writes or deletes a person.
5. **Commit** (spec §9.5): one `withTransaction` on main's context, under main's write lock and then the branch's (fixed order, spec §3); the branch tip is re-read under the locks and a moved tip answers `409 branch_moved` (nothing written); pending proposals on the branch (29.5 `assertNoPendingProposals`) → `409 branch_has_pending_proposals`; an open batch pinning the branch → `409 branch_busy`. Content: the approved merged records (writes, deletes, translation files). Message:
   ```
   merge(<branch>): <title>

   request_id: <ulid>
   provenance: <human | agent:…>
   merged_from: refs/heads/<branch>@<sha>
   merge_base: <sha>
   merge_decisions_json: [{"id":"P-…","decision":"approve","reasoning":"…","resolutions":{…}}, …]
   decided_by: <principal>
   reasoning: |
     <overall reasoning>
   ```
   One parent only. Decisions above 256 KB of JSON: `merge_decisions_json_parts: N` and N lines `merge_decisions_json_part: <chunk>` (ASCII JSON, `\u` escapes). A merge that approves nothing that changes main (all rejected, or all already equal) still makes the commit (the decisions are history) — an empty commit through the same transaction path.
6. **After the commit** (spec §9.6): the annotated tag `merged/<branch>/<time>` at the branch tip (message `branch(merge): <branch>`, `merge_commit:`, `decided_by:`); unless `keep_branch`, the branch's worktree is closed first (refused like discard while dirty or busy) and the ref deleted with its old value checked (`update-ref -d <ref> <tip>`: never a force move), its batches and request ids forgotten (as discard). Returns `{ merge_commit, merged_tag, branch_deleted, approved, rejected, merge_base, merged_from }`. The live event comes from `withTransaction` on main.
7. **`updateBranchFromMain(pool, name, opts)`** (spec §9.8): the same three-way merge the other way (base, branch, main) for every record main changed since `base` (records the branch didn't change take main's version); `resolutions: { [id]: { [path]: … } }`; unresolved conflicts → `409 merge_conflicts`; written in the branch's worktree through `withTransaction` (`skipGitCommit`) on the branch's index, then **one commit with two parents** (the branch tip, then main's tip) via `write-tree` + `commit-tree -p <tip> -p <main>` + `update-ref refs/heads/<branch> <new> <tip>`; subject `branch(update): main@<short sha>`, with `merged_from: refs/heads/main@<sha>`, `merge_base: <old base>`, provenance and `request_id`. Only the branch's lock is taken; main is read through git objects. Main never gets a two-parent commit. Nothing to bring in (main not ahead) → `{ status: 'up_to_date' }`. After it, `git merge-base main <branch>` is main's tip. `branch(update): ` commits do not count in `ahead` and do not withdraw a review request. `dry_run: true` answers the plan.
8. **Undo** (`undoMerge(mainRoot, commit, { id?, reasoning, … })`): `commit` must be a `merge(…)` commit on main's first-parent line (else `404 merge_not_found`); each record (or the one `id`, else `400 not_in_merge`) the merge changed is restored to its version just before the merge (`<merge>^:<path>`; absent then → deleted), translation files likewise — as **one new direct write on main** (`withTransaction`, index updated), subject `undo(merge): <branch>` / `undo(merge:<id>)`, trailers `undoes_merge: <sha>` and `undone_ids_json`, reasoning required. A record changed on main after the merge (current content ≠ the merge's) → `409 changed_since_merge` listing ids (nothing written). The merge commit has one parent, so plain `git revert <merge>` also works (FR55) — tested.
9. **`listMerges(mainRoot, { limit })`**: merge commits on main's first-parent line, newest first (≤ 50): `{ commit, branch, title, merged_at, decided_by, merge_base, merged_from, reasoning, decisions: [{ id, decision, reasoning }], names }`, plus `undone_ids` (from later `undo(merge…)` commits).
10. **HTTP routes** (`server/src/routes/branch-merge.ts`, names in the body as 29.5 D6):
    - `POST /api/branches/merge { name, decisions?, all?, reasoning, keep_branch?, dry_run? }` — `approve`;
    - `POST /api/branches/update { name, resolutions?, dry_run? }` — `write`, plus the 29.5 ownership rule for `ai/` branches (another principal's needs `approve`, `403 not_your_branch`);
    - `POST /api/branches/undo-merge { commit, id?, reasoning }` — `approve`;
    - `GET /api/branches/merges?limit=` — `read`.
    Provenance: the person (web session), or the `x-ai-*` envelope. Problem Details with `code`. In `auth/permissions.ts`; `auth/local-mode-routes.txt` regenerated.
11. **MCP tools** (main-only, in the retry ledger like `discard_branch`): `merge_branch { name, decisions?, all?, reasoning, keep_branch?, dry_run?, _provenance, _request_id? }` (`approve`), `update_branch_from_main { name?, resolutions?, dry_run?, … }` (`write`; `name` defaults to the `branch` argument), `undo_merge { commit, id?, reasoning, … }` (`approve`), `list_merges { limit? }` (`read`). Descriptions say what each does and that agents may merge. Tool pins (67 → 71) in `server.integration.test.ts` and `blob-maintenance.test.ts`. MCP instructions (`mcp-text-format.ts`) Branches paragraph: the owner (or an agent that may approve) merges a branch entity by entity with `merge_branch` (preview with `dry_run`), conflicts need resolutions, and `update_branch_from_main` brings main's newer changes in.
12. **Web** (History, `features/history/`): on a branch (not main): *Merge into main…* (with `approve`) opens a dialog that first runs the dry run: counts, records with conflicts named (they must be decided in the review queue later, 29.7; the dialog then offers only approving the others when there are none, or says why it can't merge), reasoning, *Keep the branch open*, *Merge*; *Update from main* (with write on the branch) when `behind > 0`, with the conflict message when there are conflicts; on main's page a **Merges** section listing recent merges (branch title, date, who decided, how many records) and per record *Undo this entity's merge* and, in the ⋯ menu of a merge, *Revert this merge* — each with a reasoning dialog. Names first, `IdCopy` for the commit, tokens and Material Symbols only, dialogs full screen below `sm`, 360 px without sideways scroll.
13. **Tests** (spec §13 29.6 row; real ephemeral git repos, invented names):
    - core: every §9.2 case (one side, both equal, both differ → conflict, body conflict, delete vs change, added), keyed arrays, sets, positional arrays, resolutions (main/branch/value/unknown); plan with translation files; graph validation failures (third parent, cycle, missing id, asymmetric relation, dangling ref, schema) and a pre-existing asymmetry that doesn't block; one single-parent commit with the decision lines and parts; `merged/` tag; branch deleted / kept; moved tip → 409; `git revert` of the merge commit; undo of one entity and of all, `changed_since_merge`; `update_branch_from_main` makes a two-parent commit on the branch and the next merge base is main; `listMerges`;
    - server: routes and tools (happy path, dry run, conflicts 409, invalid 422, pending proposals 409, permissions: merge needs approve, update on another agent's `ai/` branch 403), replay via `_request_id`, pins, instructions text;
    - web: merge dialog (dry run shown, reasoning required, conflicts named), update button, merges list with undo;
    - Playwright: merge a branch from History at 390 px (no sideways scroll) and the merges list shows it.
14. **Docs:** spec §9 "As built (29.6)" with every deviation; §6 rows updated (routes with names in the body, the new read route/tool); `docs/operating/running-natively.md` "Working on a branch" gains merging; epics and sprint-status updated.

## Tasks / Subtasks

- [x] **T1 Core merge engine** (AC1, AC2): `merge3`, keyed/set/positional array rules (reuse `diff.ts` rules: export `arrayRulesFor(type)`, `deepEqual`, `itemKey`), plan reader; tests.
- [x] **T2 Core graph validation** (AC4): refs, dangling refs (`git grep`), people graph (symmetry, parents, cycles), schema; tests.
- [x] **T3 Core mergeBranch + listMerges + parse** (AC3, AC5, AC6, AC9): locks, tip check, transaction, message/parts, tag, delete; tests (incl. `git revert` of the merge).
- [x] **T4 Core updateBranchFromMain** (AC7): two-parent commit; `countWorkSubjects` / `readBranchMeta` ignore `branch(update)`; tests.
- [x] **T5 Core undoMerge** (AC8): whole / one entity, `changed_since_merge`; tests.
- [x] **T6 Server routes + MCP tools** (AC10, AC11): `branch-merge.ts`, register tools, permissions, local-mode routes, pins, instructions; tests.
- [x] **T7 Web** (AC12): API client, merge dialog, update action, merges list + undo/revert dialogs; component tests; Playwright.
- [x] **T8 Docs** (AC14).
- [x] **T9 Full run:** `pnpm build`, `pnpm -s typecheck` (exit code), `pnpm lint`, `npx vitest --run --maxWorkers=4`, Playwright (port 3997, own server).

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor; triaged against the code): 35 patches, 2 deferred, 4 dismissed.

- [x] [Review][Patch] Set and album-item merge doubled a member both sides added (`ours + theirs - base`); object members keyed by key order [packages/core/src/git/merge-engine.ts:147] — per-member three-way count, order-free `canonicalMemberKey`; engine tests.
- [x] [Review][Patch] Re-merging a branch kept with `keep_branch` re-applied rejected and undone records and re-raised merged records as conflicts (merge base never moves past the fork) [packages/core/src/git/merge.ts:351] — decision (conservative, nothing silently re-applied): the plan leaves out records and translation files the branch hasn't changed since the tip the latest earlier merge recorded (`merged_from`); plan `merged_since`, trailer `merged_since`.
- [x] [Review][Patch] `tip` optional: `all: "approve"` could merge commits nobody reviewed [packages/core/src/git/merge.ts:575] — decision: `tip` required unless `dry_run` (`400 tip_required`), HTTP and MCP.
- [x] [Review][Patch] Main moving between the dry run and the merge was not checked [packages/server/src/routes/branch-merge.ts:81] — optional `main` (the web sends the dry run's); `409 main_moved` when main's new commits touch a record of the plan (decision: commits elsewhere on main don't refuse, else every busy main would).
- [x] [Review][Patch] The merge never checked that main's checkout is still at the plan's tip before writing [packages/core/src/git/merge.ts:617] — `409 main_moved` before the branch is closed or anything written.
- [x] [Review][Patch] The retry check ran outside the write lock, so concurrent identical calls both ran [packages/core/src/git/merge.ts:566] — read again under the locks (merge, update, undo); test with two calls at once.
- [x] [Review][Patch] Undo did no graph validation (one-sided relations, dangling references) [packages/core/src/git/merge.ts:923] — `validateMergeGraph` on the restored records, `422 merge_invalid`.
- [x] [Review][Patch] "Revert this merge" always failed after a one-record undo; a repeated undo answered a misleading 409 [packages/core/src/git/merge.ts:934] — records already undone are left out; `409 already_undone`.
- [x] [Review][Patch] Update from main skipped graph validation [packages/core/src/git/merge.ts:718] — validated on the branch's tree.
- [x] [Review][Patch] Translation-only items skipped validation: orphan translations written, and an attachment deleted under its translation [packages/core/src/git/merge.ts:276] — `missing_ref` / `dangling_ref` for translation files (`GraphFile`).
- [x] [Review][Patch] Choosing the readable branch version over an unreadable main file wrote nothing [packages/core/src/git/merge.ts:268] — writes when the incoming side is chosen; test.
- [x] [Review][Patch] `parseMergeMessage` regex was greedy: a title with `"): "` gave the wrong branch [packages/core/src/git/merge.ts:793] — branch from `merged_from`.
- [x] [Review][Patch] Graph validation blocked on problems already on main (old dangling reference, old cycle) [packages/core/src/git/merge-graph.ts:122] — skipped when main's version already had them; cycles only through people whose parents change.
- [x] [Review][Patch] `branch_deleted: false` when the clean-up after the delete threw [packages/core/src/git/merge.ts:640] — clean-up outside the delete's try.
- [x] [Review][Patch] Branch-lock fallback without a pool was undocumented [packages/core/src/git/merge.ts:571] — documented on `branchLockRoot` (no branch writers exist without a pool).
- [x] [Review][Patch] Undo reported records as undone that it could not restore (unparsable blob) [packages/core/src/git/merge.ts:969] — `422` naming them, nothing written.
- [x] [Review][Patch] A keyed-item `{value}` resolution could change the item's key (move or duplicate it) [packages/core/src/git/merge-engine.ts:126] — such a resolution settles nothing (`400 invalid_resolution`); test.
- [x] [Review][Patch] The 256 KB decisions threshold counted UTF-16 units [packages/core/src/git/merge.ts:460] — UTF-8 bytes; test.
- [x] [Review][Patch] `listMerges` read up to 2000 full commit bodies per view [packages/core/src/git/merge.ts:838] — subjects first, bodies only of the merges shown and the undo commits since.
- [x] [Review][Patch] Merges list: records past the 50th hidden; undo/merge left main's record views stale [packages/web/src/features/history/HistoryPage.tsx:955] — "Show all N records"; main's query cache and the branch list invalidated after merge and undo.
- [x] [Review][Patch] The merge dialog approved records the user never saw ("every record above") [packages/web/src/features/history/HistoryDialogs.tsx:229] — the records are listed (deletions first, 50 then "Show all"), names first with `IdCopy`.
- [x] [Review][Patch] Update from main ignored pending proposals and open batches [packages/server/src/routes/branch-merge.ts:129] — same preflight as merge (`409 branch_has_pending_proposals` / `branch_busy`); test.
- [x] [Review][Patch] "Undo this entity's merge" offered for approved records the merge didn't change [packages/web/src/features/history/HistoryPage.tsx:967] — decision lines mark them `"unchanged": true`; no undo, no revert when nothing was written.
- [x] [Review][Patch] The dialog kept a stale plan after `branch_moved` / `merge_conflicts` [packages/web/src/features/history/HistoryDialogs.tsx:184] — the plan is fetched again after those refusals; test.
- [x] [Review][Patch] Plan entries had no `merged` field (AC2) [packages/core/src/git/merge.ts:153] — added.
- [x] [Review][Patch] A conflicted record left undecided under `all` answered `409 merge_conflicts`, not `400 decisions_incomplete` (AC3) [packages/core/src/git/merge.ts:539] — `decisions_incomplete` with `ids` and `conflicts`; tests updated.
- [x] [Review][Patch] The all-rejected merge committed through plumbing outside `withTransaction` (AC5/AC6) [packages/core/src/git/merge.ts:626] — `withTransaction` `allowEmptyCommit` (core `gitCommitEmpty`: `commit-tree` + `update-ref` from HEAD).
- [x] [Review][Patch] `undoMerge` accepted any ancestor of main, not only first-parent merges (AC8) [packages/core/src/git/merge.ts:913] — first-parent line only; test.
- [x] [Review][Patch] Agent wording put back the "only when the researcher asks" gate (AC11, owner decision 2026-12-19) [packages/server/src/mcp-tools/register.ts:469] — descriptions and instructions say agents that may approve may merge.
- [x] [Review][Patch] No test pinned the MCP instructions text (AC13) [packages/server/src/mcp-text-format.ts:59] — pinned in `branch-merge.test.ts`.
- [x] [Review][Patch] No server test for an unknown resolution path; resolutions on a rejected record dropped silently (AC1, AC13) [packages/core/src/git/merge.ts:328] — server test; a rejected record with resolutions is `400 invalid_resolution`.
- [x] [Review][Patch] Bare IDs as the main text when no name is known (ui-rules §3.1/§3.3) [packages/web/src/features/history/HistoryPage.tsx:960] — `unknownLabel` ("Unknown person").
- [x] [Review][Patch] Merge record rows and the conflict list had no `IdCopy` (ui-rules §3.2) [packages/web/src/features/history/HistoryPage.tsx:954] — added.
- [x] [Review][Patch] Touch targets under 40 px (ui-rules §4.5) [packages/web/src/features/history/HistoryPage.tsx:968] — `minHeight: 40` on the undo, update and "Show all" buttons.
- [x] [Review][Patch] Raw font sizes in the Merges section (ui-rules §5) [packages/web/src/features/history/HistoryPage.tsx:921] — `--text-body-sm` / `--text-body` / `--text-label`.
- [x] [Review][Defer] The 29.3 diff keys set members by key order (`memberKey`) [packages/core/src/git/diff.ts:335] — deferred, pre-existing
- [x] [Review][Defer] The History change list falls back to the bare ID [packages/web/src/features/history/HistoryPage.tsx:612] — deferred, pre-existing

Dismissed: `update_branch_from_main` not bringing main's non-record files (staging, reports, inbox) into the branch — by design (D9; a branch must never get main's proposals), now written in spec §9; a failed merge commit leaving the branch's worktree closed — the ref is untouched and the pool re-opens the worktree on demand (spec §3); an undo commit can't itself be undone — outside AC8, and the single-parent undo commit reverts with `git revert`; no separate `merge-graph.test.ts` — a documented deviation (d), the cases are in `merge.test.ts`.

## Dev Notes

### Guardrails

- **Spec §9 is the contract; ADR-P6 decision 9: never a git merge commit on main.** Main gets exactly one single-parent commit per merge (and per undo). Only `update_branch_from_main` makes a two-parent commit, and only on the branch.
- **Nothing reaches main unreviewed:** every changed record needs a decision (explicit, or `all: 'approve'` for the conflict-free ones); every decision is in `merge_decisions_json`; `reasoning` is required.
- **Never move refs by force:** branch delete is `update-ref -d <ref> <expected tip>`; the update commit moves the branch with `update-ref <ref> <new> <old>`; tags are created, never moved.
- **Lock order** (spec §3): main's write lock, then the branch's (keyed by its worktree root, `pool.folderOf(ref)/tree`, whether or not it is open). `update_branch_from_main` takes only the branch's. `withRepoWriteLock` is re-entrant per root, so `withTransaction` inside main's lock is fine.
- **Single write path:** every file change goes through `withTransaction` (main for merge/undo; the branch's root and index with `skipGitCommit` for update). Git plumbing (`commit-tree`, `update-ref`, `tag`) in core only.
- **Privacy / NFR21:** logs carry the worktree key, never a branch name, title or record content. Tests use invented names.
- **No new dependencies.** No JSON-schema change. No new SQLite table (ADR-P6: "`git log` stays the audit trail. No SQLite table holds decisions").
- **Capabilities:** merge and undo `approve` (agents may approve, owner decision 2026-12-19); update `write` with the 29.5 `ai/` ownership rule; list `read`.

### What exists today (dev at 5d1d301)

| Area | Today | Where |
|---|---|---|
| Diff | `diffRefs`, `diffBranch`, `diffEntity`, `diffFrontmatter` (pure), schema-derived set/ordered rules, `readObjects` (cat-file batch), `rawChanges`, `entityTypeOfId`, `mergeBase`, `resolveBranchTip` | `core/src/git/diff.ts` |
| Branch refs | `createBranch`, `discardBranch` (tag + delete, `forget`), `countWorkSubjects`, `branchStatus` | `core/src/git/branches.ts` |
| Open/review commits | `openBranch`, `requestBranchReview`, `readBranchMeta`, `countBranchProposals` | `core/src/git/branch-open.ts` |
| Pool | `BranchPool.acquire/forget/pin/unpin/folderOf/isOpen` | `core/src/git/branch-context.ts` |
| Transactions | `withTransaction` (re-entrant lock, `skipGitCommit` + `writtenPaths` + `rollback`, `trailers`), `formatCommitMessage` | `core/src/transaction/with-transaction.ts`, `core/src/git/commit.ts` |
| Reciprocal kinds | `RECIPROCAL_KIND`, `reciprocalKindOf` | `core/src/relations/reciprocal.ts` |
| Revert | `gitRevert` (refuses merges with two parents; no index update, not used by a route) | `core/src/git/log.ts` |
| Server branch routes | list, open, review, discard; `assertNoPendingProposals(mainRoot, name)`, `assertMayChangeBranch`, `branchWriteRefusal`, `actingPrincipalName/Key`, `branchProblemDetails` | `server/src/routes/branches.ts` |
| MCP | 67 tools; `MAIN_ONLY_TOOLS`; `withToolLedger`; `branch` argument injected | `server/src/mcp-tools/register.ts` |
| Web | History: branch detail (view, changes, discard), snapshots | `web/src/features/history/HistoryPage.tsx`, `HistoryDialogs.tsx`, `web/src/api/branches.ts` |

### Design notes (decisions made for the unattended build; the owner checks them)

- **D1 Resolution paths:** the diff's JSON pointers (`/birth_date`, `/conclusions/CO-…/value`, `/relations/parent:P-…`), plus `body`, `entity` and `file:<repo path>`; values `main`, `branch` or `{ value }` (spec §9.2 "`resolutions[path] ∈ { main, branch, value }`").
- **D2 Arrays:** sets never conflict; positional arrays conflict as a whole (merging by position would pair unrelated items); keyed arrays merge per item.
- **D3 `updated`/`updated_by`:** the later side's, never a conflict (the diff ignores them too).
- **D4 Every changed record needs a decision** (or `all: 'approve'` for conflict-free ones): an undecided record would otherwise vanish silently when the branch is deleted.
- **D5 `dry_run`** on `merge_branch` and `update_branch_from_main` answers the plan (no new tool just for a preview; 29.7's review item uses it).
- **D6 Undo restores the version just before the merge (`<merge>^:<path>`)**, not `<merge_base>:<path>` (spec §9.7's letter): when main changed the record between the base and the merge, the base version would silently drop main's own edits; the parent is "its pre-merge version" (ADR-P6 decision 9's words) and what `git revert` restores. Refused when main changed it after the merge (`409 changed_since_merge`).
- **D7 Whole-merge revert is an entity-aware undo** (`undo_merge` without `id`), not `git revert`: `git revert` leaves the index stale and writes no provenance. `git revert <merge>` still works from the command line (tested).
- **D8 Routes take the name in the body** (29.5 D6), plus `GET /api/branches/merges` and `list_merges` (not in spec §6) so the web and agents can find a merge to undo.
- **D9 Non-entity files:** translation files travel with their attachment (they are listed on it); other non-entity paths a branch changed (staging, reports, exports, inbox) are not merged and counted as `ignored_paths`.
- **D10 Graph validation scope:** problems that involve the merge only (pre-existing issues on main never block): missing/dangling refs, asymmetric pairs that differ from main, birth-parent count only for changed parent sets, cycles containing a merged person.
- **D11 Update commits** (`branch(update): …`) are bookkeeping for `ahead` and the review request (like the open and review commits).
- **D12 Empty merges** (everything rejected) still commit on main: the decisions and reasoning are history.

### Previous story intelligence

- 29.5: routing rule, `assertNoPendingProposals(mainRoot, name)` ready; ownership by `opened_by_id`; `forgetBranchBatches` + `forgetBranchRequests` on discard (do the same on merge-delete); `withToolLedger` for main-only applied tools; Problem Details with `code`; `%x00` in `--format` (NUL in argv truncates); reviews asked for table tests from registries, permission tests, phone layouts, IdCopy instead of bare names.
- 29.4: pool leases and pins; `forget` refuses dirty/busy; names in bodies; logs by key.
- 29.3: pointer segments stable for 29.6; sets from schema `uniqueItems`; `readObjects` missing names are absent.
- 29.2: annotated tags with `-F <file>`; identity from `actingIdentity(ctx)`.

### References

- [Source: docs/design/git-refs-spec.md §3, §4, §6, §8 (as built), §9, §13]
- [Source: _bmad-output/planning-artifacts/architecture.md#ADR-P6 decision 9]
- [Source: _bmad-output/planning-artifacts/epics.md#Story 29.6]
- [Source: _bmad-output/project-context.md; docs/ui/ui-rules.md; docs/ui/patterns.md; CLAUDE.md]
- [Source: _bmad-output/implementation-artifacts/29-5-ai-works-on-a-branch.md, 29-4-branches.md, 29-3-entity-level-diff.md, 29-2-snapshots.md]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), unattended Epic 29 build.

### Debug Log References

- A `git/index.ts` re-export of `merge.ts` made an import cycle (`merge.ts` → `with-transaction.ts` → `git/index.ts`): `MergeError extends BranchError` was undefined at load. `merge.ts` is exported from `core/src/index.ts` instead (comment there).
- Server test: `update_person_metadata` on main stages (no direct route), so the test approves it; git pathspec globs are literal in `git()` (used the path).

### Completion Notes List

- 2027-01-01: Ultimate context engine analysis completed - comprehensive developer guide created.
- Mockup step skipped: owner authorised the unattended Epic 29 build (2026-12-31); UI follows docs/ui/patterns.md.
- Core: `merge-engine.ts` (pure `merge3`, `mergeFile`, `sameDoc`; 21 tests), `merge-graph.ts` (`validateMergeGraph`, exported for 10.4), `merge.ts` (`planMerge`, `mergeBranch`, `updateBranchFromMain`, `undoMerge`, `listMerges`, `parseMergeMessage`, `decisionTrailers`, `MergeError` with `details`). Graph validation is tested inside `merge.test.ts` (third parent, cycle, missing id, asymmetric relation, dangling ref, schema, a pre-existing asymmetry that doesn't block, a reference to a record the same merge rejects); 21 tests on real ephemeral repos.
- `diff.ts` helpers exported for reuse; `BranchError` gains 422; `branch(update): ` commits are bookkeeping (`countWorkSubjects`, `readBranchMeta`: no change, no withdrawn review); `BranchPool.isPinned(name)` added so a merge that keeps the branch also refuses an open batch (`409 branch_busy`).
- Merge order: main's lock, then the branch's worktree lock (`pool.folderOf(ref)/tree`), tip re-read, preflight (pending proposals, open batch), plan + decisions, graph validation, then (unless kept) the branch's context is closed via `pool.forget` before anything is written, then one `withTransaction` on main; an all-rejected/equal merge makes a `commit-tree` with main's tree and `update-ref main new old`. Then the annotated `merged/<branch>/<time>` tag and `update-ref -d` with the old value; a tag failure keeps the branch (never deleted without its tag).
- Retries: core keeps `{operation, fingerprint, result}` in main's ledger (the branch's for an update); the transaction's own row is understood too; a dry run uses none. HTTP fingerprints the body, MCP the arguments without `_provenance`/`_request_id` (same `requestFingerprint`).
- Server: `routes/branch-merge.ts` (4 routes, shared `execute*` for MCP), permissions, `local-mode-routes.txt`, MCP tools `merge_branch`, `update_branch_from_main` (name defaults to `branch`), `undo_merge`, `list_merges` (main-only; pins 67 → 71), instructions paragraph. 5 server tests (HTTP flow, conflicts, update, MCP permissions/replay/decided_by, refusals 409/409/422/403).
- Web: `MergeDialog` (dry run first; conflicts named and no merge while any; reasoning; keep branch), `ReasonDialog`, *Update from main* (⋯ menu and the "main has N newer changes" alert), **Merges** section on main's page with *Undo this entity's merge* and *Revert this merge*. 6 component tests; Playwright test at all four widths (merge from History, listed on main, no sideways scroll).
- Deviations / decisions for the owner: D1–D12 as written; additionally (a) the web merge dialog approves all or nothing (per-record decisions and conflict resolution stay for 29.7's review item, as AC12 says); (b) `merge_branch` takes `tip` (from the dry run) to refuse a moved branch; (c) a retried merge answers the first result even though the branch is gone; (d) no separate `merge-graph.test.ts` (graph cases are in `merge.test.ts`).
- Verification (final run): `pnpm build` 0, `pnpm -s typecheck` exit 0, `pnpm lint` 0 errors (4 pre-existing warnings), vitest and Playwright numbers in the Change Log.
- Code review 2027-01-01 (deviations introduced): `tip` is now required for a merge (`400 tip_required`; spec §6 said `tip?`); an optional `main` refuses a merge when main's new commits touch a record of the plan (`409 main_moved`); re-merging a kept branch leaves out what the earlier merge decided (`merged_since` in the plan and the commit); decision lines mark approved records main already had `"unchanged": true`; `withTransaction` gains `allowEmptyCommit` (core `gitCommitEmpty`); `validateMergeGraph` takes translation files (`GraphFile`, 5th parameter) and is run by undo and update too; undo answers `409 already_undone`. Spec §9 "As built (29.6 code review)" lists them. Review final run: build 0, typecheck exit 0, lint 0 errors (4 pre-existing warnings), vitest 452 files / 4127 tests passed (34 skipped), Playwright 173 passed / 3 skipped (port 3997, own server).

### File List

- `_bmad-output/implementation-artifacts/29-6-entity-level-merge-with-recorded-reasoning.md` (new)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)
- `_bmad-output/planning-artifacts/epics.md`
- `docs/design/git-refs-spec.md`
- `docs/operating/running-natively.md`
- `packages/core/src/git/merge-engine.ts` (new)
- `packages/core/src/git/merge-engine.test.ts` (new)
- `packages/core/src/git/merge-graph.ts` (new)
- `packages/core/src/git/merge.ts` (new)
- `packages/core/src/git/merge.test.ts` (new)
- `packages/core/src/git/diff.ts`
- `packages/core/src/git/branches.ts`
- `packages/core/src/git/branch-open.ts`
- `packages/core/src/git/branch-context.ts`
- `packages/core/src/git/index.ts`
- `packages/core/src/index.ts`
- `packages/server/src/routes/branch-merge.ts` (new)
- `packages/server/src/routes/branch-merge.test.ts` (new)
- `packages/server/src/routes/register.ts`
- `packages/server/src/auth/permissions.ts`
- `packages/server/src/auth/local-mode-routes.txt`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/mcp-text-format.ts`
- `packages/server/src/server.integration.test.ts`
- `packages/server/src/routes/blob-maintenance.test.ts`
- `packages/web/src/api/branches.ts`
- `packages/web/src/features/history/HistoryPage.tsx`
- `packages/web/src/features/history/HistoryDialogs.tsx`
- `packages/web/src/features/history/merge.test.tsx` (new)
- `packages/web/src/features/settings/branches.test.tsx`
- `packages/web/e2e/branches.spec.ts`
- `packages/core/src/git/commit.ts` (review: `gitCommitEmpty`)
- `packages/core/src/transaction/with-transaction.ts` (review: `allowEmptyCommit`)
- `packages/server/src/routes/branch-merge.test.ts` (review)
- `_bmad-output/implementation-artifacts/deferred-work.md` (review)

## Change Log

- 2027-01-01: Story created (ready-for-dev).
- 2027-01-01: Implemented (core merge engine, graph validation, merge/update/undo/list; routes and MCP tools; History merge dialog, update, merges list; docs). Final run: build 0, typecheck exit 0, lint 0 errors (4 pre-existing warnings), vitest 452 files / 4102 tests passed (34 skipped), Playwright 173 passed / 3 skipped (port 3997, own server). Status: review.
- 2027-01-01: Code review: 35 patches applied, 2 deferred, 4 dismissed. Status → done.
