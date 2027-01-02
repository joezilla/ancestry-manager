# Story 29.8: Hypothesis trees — try an alternative on its own branch, compare a person, promote or abandon with reasoning

Status: done

<!-- Created 2027-01-01 by bmad-create-story (unattended Epic 29 build authorised by the owner on 2026-12-31). Epic 29, eighth build story after 29.4 (80c1def), 29.3 (497e7d5), 29.2 (d0c3dff + 8157e08), 29.5 (1837c30 + 5d1d301), 29.6 (724d06c + 2ba6b91), 29.7 (37eb7d4 + 5f31c7a) and 29.10 (94011be + 7ddf6e7). Contract: docs/design/git-refs-spec.md §11 (hypotheses: kind hypo; promote = merge_branch keep_branch false with reasoning; abandon = discard_branch with the reasoning in the tag's message; compare a person = diff_entity { id, from: main, to: hypo/<slug> } side by side), §2 (ref table row `refs/heads/hypo/<slug>`: create `write`, delete by discard or merge with keep open off, pushed), §3/§4 (branch context and routing: writes on a branch apply at once), §8 (entity diff), §9 as built (merge), §10 as built (29.10 pushes every non-reserved branch; GC reads every branch tip), §13 row 29.8; ADR-P6 decisions 3, 13, 14 (architecture.md); UX spec §11.10. Surveyed on dev at 7ddf6e7. Next in the build order: 29.9. -->

## Story

As a researcher,
I want to try a hypothesis ("Anna's father is the Bremen Hartmut") on its own branch, compare a person side by side and then promote or abandon it with my reasoning,
so that alternatives never pollute main.

## Scope

**In:**
- core / server: `kind: "hypo"` on `POST /api/branches` for people (29.5 reserved it with `400 invalid_kind`): the branch is `hypo/<slug(title)>`, its open commit says `branch_kind: hypo`; names under `hypo/` are for hypotheses only;
- abandon = the existing discard (29.4/29.5), its tag message gains the branch's title and kind (additive lines) beside the reasoning already there; a read-only list of discarded branches (`GET /api/branches/discarded`, HTTP only) so abandoned hypotheses and why they were ruled out stay visible;
- promote = the existing merge (29.6) with the branch closed afterwards (keep open off by default), through History's merge dialog or the 29.7 review item;
- compare a person side by side: the existing `diff_entity` / `GET /api/diff` (main → `hypo/<slug>`) in the existing `CompareDialog`, opened from the hypothesis page (a person picker and the changed-records list), from the banner on a record page while viewing any branch, and for an abandoned hypothesis (main → its `discarded/…` tag);
- web: History gets a **Hypotheses** group (open ones and abandoned ones), *New hypothesis* dialog, the hypothesis page (statement, what it changed, *Compare a person*, *Promote into main…*, *Abandon hypothesis…*), an abandoned hypothesis page (why, who, when, compare a person); words in the banner, the review queue and the switcher;
- MCP instructions: one sentence on hypotheses (no new tool);
- 29.10 check: a `hypo/` branch is pushed (and deleted remotely after its abandon tag is pushed) and GC keeps a blob referenced only on it (tests);
- docs: spec §11 "As built (29.8)", §6 row, §13 row; epics "Built" line; UX §11.10; `running-natively.md` "Working on a branch".

**Out:** agents opening `hypo/` branches (D1); `work/` branches (29.9); deleting discarded tags (owner, later); an MCP tool for discarded branches (D4); comparing two hypotheses with each other (spec §1: merging between non-main branches is out of scope; diff between them works through `diff_entity` already).

## Acceptance Criteria

1. **Open a hypothesis.** `POST /api/branches { title, purpose?, kind: "hypo", from? }` by a person (web session, or local mode without agent headers) creates `refs/heads/hypo/<slug(title)>` with the open commit (`branch(open): <title>`, `branch_kind: hypo`, `branch_purpose`, `opened_by`, `opened_by_id`, provenance) → `201 { name, title, purpose, kind: "hypo", opened_by, commit, status: "opened" }`. The same title again by the same principal → `200 status: "exists"`; taken otherwise → `409 branch_exists`. A `name` given with `kind: "hypo"` must start with `hypo/` (else `400 invalid_branch`); a `plain` branch (no kind, or `kind: "plain"`) whose name starts with `hypo/` → `400 invalid_branch` (names under `hypo/` are for hypotheses). `from` is main or `snap/<slug>`, as for every branch. `kind: "work"` stays `400 invalid_kind` (29.9); `kind: "ai"` from a person stays `400 invalid_kind`.
2. **Agents don't open hypotheses** (D1): an agent (MCP, token, agent headers) asking `kind: "hypo"` over HTTP → `403 not_your_branch` (29.5's rule, unchanged); the MCP `open_branch` tool has no `kind` (unchanged). An agent may **work on** a person's hypothesis with `write` (writes apply at once, status `applied`, as any non-`ai/` branch), promote it with `merge_branch` (`approve`) and abandon it with `discard_branch` (`approve`, it is not its own).
3. **Listing.** `GET /api/branches` / `list_branches` answer `kind: "hypo"` for hypotheses (from the open commit; from the name for a hand-made `hypo/…` branch without one), with title, purpose, opened_by, yours, review, pending_proposals as for every branch.
4. **Writing on a hypothesis** is unchanged from 29.5: the web's direct writes and MCP writes on `hypo/<slug>` apply at once with provenance; main is untouched.
5. **Promote = merge.** `POST /api/branches/merge` / `merge_branch` on a hypothesis works as for any branch (29.6: decisions or `all: "approve"`, `reasoning` required, `tip` required, `main` optional); with `keep_branch` false (the default) the branch is deleted after `refs/tags/merged/hypo/<slug>/<time>` is made at its tip; main gets one single-parent commit whose message holds `merged_from: refs/heads/hypo/<slug>@<sha>`, the decisions and the reasoning. Nothing reaches main without that merge (no shortcut).
6. **Abandon = discard with reasoning.** `POST /api/branches/discard { name, reasoning }` / `discard_branch` on a hypothesis (your own with `write`, anyone's with `approve`) tags the tip `refs/tags/discarded/hypo/<slug>/<time>` (annotated) whose message is `branch(discard): hypo/<slug>`, `reasoning: |` (the reasoning, indented), `discarded_by:` and — additive, for every branch whose open commit has them — `branch_title: <title>` and `branch_kind: <kind>`; then the branch is deleted and its context closed (unchanged). `reasoning` stays required (`400`), ≤ 2000 characters.
7. **Discarded list** (D4): `GET /api/branches/discarded?kind=&limit=` (capability `read`; main-only route; HTTP only) → `{ discarded: [{ tag, branch, title, kind, reasoning, discarded_by, discarded_at, tip }] }`, newest first, from `git for-each-ref refs/tags/discarded/` (annotated tags: message and tagger date; a lightweight tag — 31.2 migrated refs — gives `reasoning: null`, `discarded_at` from the commit, `title` null, kind from the name). `kind` (`ai|hypo|work|plain`) filters (else `400`); `limit` 1–200 (default 50, else `400`). Titles/reasons are data; logs carry counts only (NFR21). Listed in `permissions.ts` (`read`) and `auth/local-mode-routes.txt` (regenerated).
8. **History: Hypotheses group.** The History panel has a **Hypotheses** group (heading, a 40 px `add` button *New hypothesis* for writers) below Branches: each open hypothesis as a `PanelRow` (tile `lightbulb`, the title, sub: "Review requested" · whose · "N changes of its own"/"No changes of its own") opening `?branch_name=hypo/<slug>` (push, as other branches); then each abandoned hypothesis (from AC7 `kind=hypo`, the newest 20) as a row (tile `lightbulb` in `--fg-3` on `--surface-variant`, the title or "Untitled hypothesis", sub "Abandoned · <date>") opening `?abandoned=<tag>` (push). "No hypotheses yet." when there are none. The Branches group no longer lists hypotheses. A new URL parameter `abandoned` (ui-rules §2.7: a Back test).
9. **New hypothesis dialog** (`NewHypothesisDialog`, full screen below `sm`): *What do you want to try?* (title, required, ≤ 200, helper shows the name it gets, `hypo/<slug>`, as the snapshot dialog previews `snap/<slug>`), *What would show it?* (purpose, optional, ≤ 2000), a note ("Changes on a hypothesis stay on it; main, your research, is not touched. Promote it into main when it holds, or abandon it with your reasons."), *Start hypothesis*. On success the tab views the hypothesis on its History page (`goTo(name, '/history?branch_name=<name>')`); `branch_exists` → under the title "A hypothesis with this name already exists"; `invalid_title` → "Use letters or numbers in the title".
10. **Hypothesis page** (History `BranchDetail` for `kind === 'hypo'`): the heading is the title; meta line "Hypothesis · opened by you · N changes of its own" with `IdCopy` for the name; the purpose as the lead paragraph (else a hypothesis explainer); buttons *View this hypothesis* (when not viewing), *Promote into main…* (with `approve`, no pending proposals) and *Abandon hypothesis…* (outlined, when `mayDiscardBranch`); the ⋯ menu keeps *Update from main*. **Compare a person**: a section with `PersonPicker` (searches the viewed branch's index); choosing a person opens `CompareDialog` (from main to the hypothesis; chips "main" → the title; columns "Main" / "Hypothesis"); the picker clears when the dialog closes. **What this hypothesis changed**: the existing `ChangeList` with the same compare columns.
11. **Promote dialog** — the existing `MergeDialog` with hypothesis words when `kind === 'hypo'`: title "Promote “<title>” into main", *Why does it hold?* (required), *Keep the hypothesis open* (off by default), the note "Every record listed is approved and main gets one change that records your reason. The hypothesis is then closed; its last state is kept as a tag.", submit *Promote*; conflicts link to the review item as today. After a promote: the toast "“<title>” promoted into main", then as after a merge (AC of 29.6/29.7).
12. **Abandon dialog** — the existing discard confirm with hypothesis words: "Abandon the hypothesis “<title>”?", "Its changes disappear from the app; main is not touched. Its last state and your reasons are kept, listed under Hypotheses as abandoned.", *Why abandon it?* (required), confirm *Abandon hypothesis*. After it: the toast "Hypothesis “<title>” abandoned", then the abandoned page (`?abandoned=<tag>`, push; off the branch if this tab viewed it).
13. **Abandoned hypothesis page** (`?abandoned=<tag>`): back link ("All snapshots", as the other History pages), the title (or "Untitled hypothesis"), meta "Abandoned · <date> · by <who>" with `IdCopy` for the tag, the reasoning as the lead paragraph, and *Compare a person* (picker → `CompareDialog` from main to the tag; columns "Main" / "Hypothesis"). An unknown tag → "Hypothesis not found".
14. **Words elsewhere.** The banner while viewing a branch shows its title (not its name) in bold ("Viewing the hypothesis **<title>**. Changes here stay on it." for a hypothesis; "Viewing branch **<title>**. …" otherwise, the name when no title is known) and, on a record page, *Compare with main* for any branch (not only snapshots): `CompareDialog` from main to the branch (columns "Main" / "Hypothesis" or "Branch"). The review queue titles a hypothesis item "Hypothesis: <title>" (`reviewItemTitle`). The switcher shows a hypothesis with the `lightbulb` icon where it shows `call_split` for branches (menu rows only if they carry icons today; no new menu entries).
15. **MCP instructions** (`mcp-text-format.ts`, Branches paragraph) gain: "A hypothesis branch (hypo/<slug>, opened by the researcher to try one alternative) takes writes like any branch when you are asked to work on it; compare a person with diff_entity from main to it; it is promoted with merge_branch or abandoned with discard_branch and the reasons." Pinned in `mcp-text-format.test.ts`. Tool count unchanged (71); MCP tool pins unchanged.
16. **29.10 holds for hypotheses** (tests, no code change expected): `syncRefs` pushes `refs/heads/hypo/<slug>` (non-reserved), and after an abandon pushes `discarded/hypo/<slug>/<time>` and deletes the remote branch; blob GC keeps a blob referenced only by an attachment record at a `hypo/` tip and only in a `discarded/hypo/…` tag.
17. **ui-rules:** names first with IDs behind `IdCopy` (§3; the banner stops showing the branch name as text); URL state only through `useUrlParams`/`useUrlState` (`abandoned`, push; Back test); 360 px without sideways scroll; dialogs full screen below `sm`; touch targets ≥ 40 px; tokens and `<Icon>` only; dark mode by tokens; sentence case, no exclamation marks.
18. **Tests** (spec §13 row 29.8; invented names; temp repos only):
    - core: `openBranch` with `kind: 'hypo'` (name, open commit lines, repeat → exists, `hypo/` name rules); discard tag message holds reasoning + title + kind; `listDiscardedBranches` (annotated and lightweight tags, order, kind filter);
    - server: open with `kind: hypo` over HTTP (201, list kind), plain under `hypo/` refused, agent refused (403), `work` still `invalid_kind`; write on the hypothesis applies; promote via `POST /api/branches/merge` (branch deleted, `merged/hypo/…` tag, main commit lines); abandon via discard (tag message), `GET /api/branches/discarded?kind=hypo` lists it with the reasoning, `400` on bad `kind`/`limit`; side-by-side: `GET /api/diff?id=<person>&from=main&to=hypo/<slug>` answers the person's changed fields, and `to=discarded/hypo/…` after abandon; MCP: an agent works on the hypothesis and `diff_entity` compares; instructions pin;
    - core sync / audit: AC16;
    - web (Vitest + Testing Library): History lists hypotheses in their own group and abandoned ones; *New hypothesis* sends `kind: 'hypo'` and the title/purpose, previews the name, and opens the hypothesis; the hypothesis page offers Promote/Abandon with the right words, abandon requires a reason and lands on the abandoned page; the promote dialog's words and request (`keep_branch: false` by default); compare a person opens the dialog with main → hypothesis; the abandoned page shows the reasoning and compares against the tag; Back from `?abandoned=`; the banner shows the title and *Compare with main* on a branch record page; `reviewItemTitle` for a hypothesis;
    - Playwright (`e2e/branches.spec.ts`): start a hypothesis on History, change a person on it, compare the person side by side, abandon it with a reason (listed as abandoned with the reason); another hypothesis promoted into main; no sideways scroll at every width; Back from the abandoned page.
19. **Docs:** spec §11 "As built (29.8)" with the decisions below, §6 row for `GET /api/branches/discarded`, §13 row marked built; epics Story 29.8 "Built" line; UX §11.10 hypotheses bullet; `docs/operating/running-natively.md` "Working on a branch" (hypotheses paragraph).

## Tasks / Subtasks

- [x] **T1 Core** (AC1, AC6, AC7): `openBranch` accepts `kind: 'hypo'` (`OpenBranchOptions.kind: 'ai' | 'hypo' | 'plain'`; name `hypo/<slug>` or a given `hypo/…` name; plain refuses `hypo/`); `discardBranch` reads the open commit (`readBranchMeta`, best effort) and adds `branch_title` / `branch_kind`; `listDiscardedBranches(mainRoot, { kind?, limit? })` in `git/branches.ts` (or `branch-open.ts`), exported from `git/index.ts`; tests; `npx tsc -b`.
- [x] **T2 Server** (AC1, AC2, AC5–AC7, AC15): `executeOpenBranch` passes `kind: 'hypo'` for people; `GET /api/branches/discarded` in `routes/branches.ts` (validation, main-only by prefix), `permissions.ts`, regenerate `local-mode-routes.txt`; MCP instructions sentence + pin; tests in `routes/branches.test.ts` (or a new `routes/hypotheses.test.ts`).
- [x] **T3 29.10 check** (AC16): tests in `core/src/git/sync-refs.test.ts` and `core/src/attachments/audit.test.ts` (or where 29.10's branch GC tests live).
- [x] **T4 Web API + words** (AC3, AC14): `api/branches.ts` `openHypothesis(title, purpose?)`, `getDiscardedBranches({ kind, limit })`, `DiscardedBranch` type, `discardedKey`; `branch-words.ts` (`reviewItemTitle` hypothesis, `isHypothesis`, `UNTITLED_HYPOTHESIS`); `BranchBanner` title + compare on branches; switcher icon.
- [x] **T5 History** (AC8–AC13): Hypotheses group, `NewHypothesisDialog`, hypothesis words in `BranchDetail` (Promote/Abandon, Compare a person), `MergeDialog` words prop, abandoned page; tests.
- [x] **T6 Playwright** (AC18): scenario in `e2e/branches.spec.ts`; screenshots at 390 and 1280 checked by hand (temporary, deleted).
- [x] **T7 Docs** (AC19).
- [x] **T8 Full run:** `pnpm build`, `pnpm -s typecheck` (exit code), `pnpm lint` (0 errors), `npx vitest --run --maxWorkers=4`, Playwright (own server on 3997).

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor on 001b6bd): 21 patches, 1 deferred, 2 dismissed (the agent refusal is 403: `branchProblemDetails` maps `not_your_branch`; the compare dialog stays out of the URL, ui-rules §2.2).

- [x] [Review][Patch] Abandoned page compares main's moving tip with the tag: columns and chip say *Main now* (decision: keep spec §11 `from: main` for the side-by-side; only the label) [packages/web/src/features/history/HistoryPage.tsx:AbandonedDetail]
- [x] [Review][Patch] A person only the hypothesis had can't be compared: the abandoned page lists what the tag changed (`GET /api/branches/changes?name=discarded/…`, HTTP only, core `diffDiscarded`) with compare; the hypothesis page's picker says where added people are [packages/server/src/routes/diff.ts:95, packages/core/src/git/diff.ts:diffDiscarded]
- [x] [Review][Patch] Deep links to abandoned hypotheses older than the newest 200 said "not found"; the panel showed 20 with no way to the rest: `GET /api/branches/discarded?tag=` reads one tag, the page falls back to it, the panel offers *Show all N abandoned* (decision: the list stays capped at 200, AC7; beyond that deep links work) [packages/server/src/routes/branches.ts:349, packages/web/src/features/history/HistoryPage.tsx:141]
- [x] [Review][Patch] A control character in the discard reasoning could split the discarded list's records: refused (`400 invalid_reasoning`, tab and newline allowed), title and discarder written on one clean line, records end with NUL SOH NUL [packages/core/src/git/branches.ts:193]
- [x] [Review][Patch] Tag fields were read from any line: only from a message the app wrote (`branch(discard): ` subject), only the `key: value` lines after the reasoning block [packages/core/src/git/branches.ts:readDiscardMessage]
- [x] [Review][Patch] Banner showed the branch name as text (untitled, loading) and offered Compare for a branch gone elsewhere: "Untitled branch/hypothesis", name behind `IdCopy`, a neutral line while loading, a "no longer exists" state without Compare [packages/web/src/features/settings/BranchBanner.tsx:39]
- [x] [Review][Patch] Opening a hypothesis refreshed only the current query client: main's branch list too [packages/web/src/features/history/HistoryPage.tsx:onSubmit]
- [x] [Review][Patch] Panel said "No hypotheses yet" while the abandoned list loaded or after it failed: skeleton, error with *Try again*, the empty text only after success [packages/web/src/features/history/HistoryPage.tsx:225]
- [x] [Review][Patch] `useGoToBranch('')` went to an empty path and a `#hash` landed in the pathname/query: empty means this page, the hash is kept [packages/web/src/branch/use-branch-navigation.ts:18]
- [x] [Review][Patch] A failed meta read silently wrote the discard tag without title and kind (can't be amended): read before anything changes; a failure stops the discard [packages/core/src/git/branches.ts:207]
- [x] [Review][Patch] A plain branch `hypo` (or `Hypo/x`, `ai`, `AI/x`) blocked hypotheses by a git D/F or case clash: refused for plain branches in any letter case (`work/` left to 29.9) [packages/core/src/git/branch-open.ts:194]
- [x] [Review][Patch] A hypothesis promoted with *Keep open* and then abandoned was described as "never reached main": the tag records `promoted_before: <merged/… tag>` and the page says part of it was promoted (decision: the abandon confirm keeps AC12's words; the abandon itself doesn't touch main) [packages/core/src/git/branches.ts:211, packages/web/src/features/history/HistoryPage.tsx:AbandonedDetail]
- [x] [Review][Patch] The same title again silently dropped the new purpose: toast "… is already open; its first purpose was kept" (the snapshot pattern) [packages/web/src/features/history/HistoryPage.tsx:onSubmit]
- [x] [Review][Patch] Title preview showed no name for a title the slug can't spell: "Name: hypo/branch-… (made from the title)" [packages/web/src/features/history/HistoryDialogs.tsx:196]
- [x] [Review][Patch] A refused title full of letters (a pasted tab) was told to use letters: says one line without tabs or special characters [packages/web/src/features/history/HistoryDialogs.tsx:179]
- [x] [Review][Patch] Abandon reason over 2000 characters refused only after submit: `maxLength` 2000 and a counter [packages/web/src/features/history/HistoryPage.tsx:discard dialog]
- [x] [Review][Patch] Abandoned page meta read "Abandoned hypothesis · …" where AC13 says "Abandoned · <date> · by <who>" [packages/web/src/features/history/HistoryPage.tsx:AbandonedDetail]
- [x] [Review][Patch] `discarded_at` comes from the tag's name first, not the tagger date as AC7 says (decision: kept, the name holds the discard time, also for migrated 31.2 tags; recorded in spec §11 and Completion Notes) [packages/core/src/git/branches.ts:listDiscardedBranches]
- [x] [Review][Patch] The review item promoted a hypothesis in merge words: *Promote into main…*, "Promote “<title>” into main", *Why does it hold?*, *Keep the hypothesis open*, *Promote*, its note and success line [packages/web/src/features/review-queue/BranchReviewView.tsx:412]
- [x] [Review][Patch] Spec §4 still said people open `plain` only; §2's row said create `write` without D1 [docs/design/git-refs-spec.md:24, :94]
- [x] [Review][Patch] New *Compare a person* heading used a literal font size: `var(--text-body-sm)` (the 17 px lead paragraph matches the existing reader lead paragraphs) [packages/web/src/features/history/HistoryPage.tsx:ComparePerson]
- [x] [Review][Defer] The switcher shows a branch by its name as text ("Branch hypo/…") [packages/web/src/shell/BranchSwitcher.tsx:101] — deferred, pre-existing

## Dev Notes

### Guardrails

- **Nothing reaches main unreviewed:** promoting is exactly 29.6's merge (dry-run plan, `tip`, per-record decisions or `all: "approve"`, reasoning). No "promote" shortcut route.
- **Never run git against the owner's data repo or a real remote.** Tests use temp repos and local bare remotes (`git/test-repo.ts`, `makeHarness`, `sync-refs.test.ts` helpers).
- **Privacy (NFR21):** branch names, titles and reasons are free text: never logged (counts and worktree keys only). Test fixtures use invented names (Anna Keller, Hartmut, Bremen).
- **No schema change, no new dependency, no new MCP tool** (71 tools). One new HTTP route (`GET /api/branches/discarded`) → `permissions.ts`, `local-mode-routes.txt`. `_bmad/` untouched.
- **Node 24**; rebuild core after changes (`cd packages/core && npx tsc -b`) before server tests. `pnpm -s typecheck` is silent: judge by exit code.
- **Don't touch port 3000** or the owner's `run.sh` watchers; Playwright runs its own server on 3997 after `npx vite build` in `packages/web`.

### What exists today (dev at 7ddf6e7)

- `core/src/git/branch-open.ts`: `BranchKind = 'ai' | 'hypo' | 'work' | 'plain'`; `openBranch(mainRoot, { title, purpose?, kind: 'ai' | 'plain', name?, principal?, from?, by, byId?, provenance, identity? })` — name `ai/<principal>/<slug>` or the given name / slug; refuses `ai/` names for plain; reserved `main`, `snap/`, `discarded/`, `merged/`; open commit via `commit-tree` + `update-ref … ''`; `readBranchMeta` (kind from `branch_kind:` else `kindOfName`), `kindOfName` already maps `hypo/` → `hypo`.
- `server/src/routes/branches.ts`: `executeOpenBranch` — agents: no name, kind only `ai` (else 403 `not_your_branch`); people: kind `plain` only (else 400 `invalid_kind`, "not available yet"). `executeDiscardBranch` → core `discardBranch` (reasoning required ≤ 2000, tag message `branch(discard): <name>` + `reasoning: |` + `discarded_by:`). `listBranches` (meta per branch, `review_requested` filter). Routes are main-only by the `/api/branches` prefix (`app.ts` `MAIN_ONLY`).
- Merge (29.6): `POST /api/branches/merge`, `GET /api/branches/merge-plan` (29.7), `merged/<branch>/<time>` annotated tag, branch deleted unless `keep_branch`.
- Diff (29.3): `GET /api/diff?id=&from=&to=` accepts main, a branch, `snap/`/`discarded/`/`merged/` tags, a SHA (`resolveDiffRef`).
- Web: `features/history/HistoryPage.tsx` (panel with main, All snapshots, Branches, Snapshots; `BranchDetail` with View, Merge into main…, ⋯ Update/Discard, `ChangeList`, `CompareDialog`; discard via `ConfirmDeleteDialog` + reason field), `HistoryDialogs.tsx` (`NewSnapshotDialog`, `NewBranchDialog`, `MergeDialog`, `ReasonDialog`), `CompareDialog.tsx` (dialog around `EntityDiff`; columns labels), `features/settings/BranchBanner.tsx` (compare only on snapshots; branch name as text), `branch/branch-words.ts`, `api/branches.ts` (`createBranch(name)`), `ui/PersonPicker.tsx`, `api/snapshots.ts` (`previewSnapshotSlug`, `comparableIdOfPath`).
- 29.10: `syncRefs` pushes every `refs/heads/*` but main and the reserved names; GC `refReferences` reads every local branch tip and the three tag kinds. `hypo/` is neither reserved nor special — expected to work; AC16 pins it.

### Design decisions (for the unattended build; the owner checks them)

- **D1 — Agents don't open hypotheses.** Spec §2's row says `hypo/` is created with `write`, but 29.5 (ADR-P6 decision 3) made agents open only `ai/<principal>/…` and refuse other kinds with `403 not_your_branch`. Kept: a hypothesis is the researcher's statement; an agent asked to test one works on it (it is writable with `write`) or opens its own `ai/` branch. Lifting this later is one line in `executeOpenBranch` plus the tool schema.
- **D2 — `hypo/` names belong to hypotheses.** A plain branch can no longer be named `hypo/…` (it would list as a hypothesis by name but be `plain` by its open commit). `kind: "hypo"` with a `name` must use the `hypo/` prefix. Existing hand-made `hypo/…` branches keep working (kind from the name).
- **D3 — Promote keeps 29.6's merge as is.** "Promote" is the merge dialog (or the review item) with hypothesis words; *Keep the hypothesis open* is offered, off by default (spec §2: "merge with keep open off" closes it).
- **D4 — Abandoned hypotheses stay visible:** `GET /api/branches/discarded` (HTTP, `read`) lists every `discarded/` tag with its reasoning, and History shows the abandoned hypotheses. An MCP tool for it is not added (spec §6 has none; tool pins stay at 71) — a candidate for later so agents don't re-propose a ruled-out line.
- **D5 — The discard tag records the title and kind** (additive lines `branch_title:` / `branch_kind:`), so an abandoned hypothesis keeps its statement after the branch (and its open commit's ref) is gone. The open commit stays reachable from the tag, so this is a convenience for listing, not the only copy.
- **D6 — Compare with main on every branch's record pages** (the banner), not only on snapshots: the person page is where "compare a person side by side" is wanted while working on a hypothesis.

### Previous story intelligence

- 29.5: people open `kind: plain` only until 29.8 (`400 invalid_kind`); agents only `ai/`; `ownsBranch` by `opened_by_id`; `actingIsAgent` = token or `x-ai-*` agent headers (the web's `human-ui` is a person). Discard and review: `write` on your own branch, `approve` otherwise.
- 29.6: merge requires `tip` (dry run first) — the web's `MergeDialog` does the dry run via `GET /api/branches/merge-plan`; `merged/` tag annotated; an all-rejected merge still commits. `STALE_PLAN` codes refetch.
- 29.7: review item `/review-queue/branch?name=`; words from `branch/branch-words.ts` (one source); untitled branches say so (never the name as text); `useCanOnMain` for main-only actions.
- 29.10: pushes non-reserved branches and the three tag kinds; remote delete only when the tip is in a pushed `discarded/`/`merged/` tag; GC across refs. Known flake: `blob-maintenance.test.ts` "the delete waits for an upload holding the gate".
- Each story's verification: `pnpm build`, `pnpm -s typecheck` exit code, `pnpm lint` 0 errors (4 pre-existing warnings in scripts), full vitest (456 files / ~4220 tests at 29.10), Playwright 181 passed / 3 skipped.

### Project Structure Notes

- Changed: `packages/core/src/git/branch-open.ts`, `git/branches.ts`, `git/index.ts` (+ tests `branch-open.test.ts`, `branches.test.ts`, `sync-refs.test.ts`, `attachments/audit.test.ts`); `packages/server/src/routes/branches.ts`, `auth/permissions.ts`, `auth/local-mode-routes.txt`, `mcp-text-format.ts` (+ tests); web `api/branches.ts`, `branch/branch-words.ts`, `features/history/HistoryPage.tsx`, `HistoryDialogs.tsx`, `features/settings/BranchBanner.tsx`, `shell/BranchSwitcher.tsx` (+ tests), `e2e/branches.spec.ts`; docs.

### References

- docs/design/git-refs-spec.md §2, §3, §4 as built, §6, §8 as built, §9 as built, §10 as built, §11 (+ as built 29.7), §13.
- _bmad-output/planning-artifacts/architecture.md ADR-P6 decisions 3, 9, 13, 14.
- _bmad-output/planning-artifacts/ux-design-specification.md §11.10; docs/ui/ui-rules.md; docs/ui/patterns.md §2, §3, §5, §7.
- _bmad-output/project-context.md (refs, routing rule, privacy).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

### Completion Notes List

- 2027-01-01: Ultimate context engine analysis completed - comprehensive developer guide created.
- Mockup step skipped: owner authorised the unattended Epic 29 build (2026-12-31); UI follows docs/ui/patterns.md (library side column, title row, reader view, banner) and the existing History screen. Screenshots at 390 and 1280 (hypothesis page, abandoned page, phone sheet, new-hypothesis dialog) checked by hand, then deleted; they led to one fix (the picker's label, see below).
- Core: `openBranch` takes `kind: 'hypo'` (`hypo/<slug>` or a given `hypo/…` name; plain branches refuse `hypo/` names; `HYPOTHESIS_PREFIX` exported); `discardBranch` adds `branch_title` / `branch_kind` to the tag message when the open commit has them (best effort, read before the tag); `listDiscardedBranches` (one `for-each-ref` with `%00`/`%01` separators; time from the tag's name, else git's date; kind filter; limit). Tests: 1 in `branch-open.test.ts`, 1 in `branches.test.ts`.
- Server: people may open `kind: hypo` (`work` still `invalid_kind`, agents still `403 not_your_branch`); `GET /api/branches/discarded?kind=&limit=` (`read`, main-only by prefix, unknown parameters / bad kind / limit outside 1–200 → 400); `permissions.ts`; `local-mode-routes.txt` regenerated (one line); MCP instructions sentence on hypotheses, pinned in `mcp-text-format.test.ts` and `hypotheses.test.ts`. No new MCP tool (71). Tests: new `routes/hypotheses.test.ts` (4: open + name/kind rules + agent refused; writes, agent applied write, `GET /api/diff` and `diff_entity` main → hypothesis, promote via merge-plan + merge with `merged/hypo/…` tag and single-parent commit lines; abandon tag message, the discarded list and its 400s, diff against the abandoned tag; permission + instructions); `branches.test.ts`'s `invalid_kind` case now uses `work`.
- 29.10 check (no code change needed): `sync-refs.test.ts` — a hypothesis opened with `openBranch` is pushed, and after `discardBranch` its `discarded/hypo/…` tag is pushed and the remote branch deleted; `blob-audit.test.ts` — a blob used only on a `hypo/` branch, then only in its `discarded/hypo/…` tag, is never deletable.
- Web: `api/branches.ts` (`openHypothesis`, `getDiscardedBranches`, `discardedKey` under `branchesKey`, types); `branch-words.ts` (`isHypothesis`, `UNTITLED_HYPOTHESIS`, `reviewItemTitle` "Hypothesis: …"); History: *Hypotheses* group (open, then the 20 newest abandoned), `NewHypothesisDialog`, hypothesis page (meta "Hypothesis · …", *Promote into main…*, *Abandon hypothesis…*, *Compare a person*, "What this hypothesis changed"), `MergeDialog` `hypothesis` words, abandoned page `?abandoned=<tag>`; `CompareDialog` `unchangedText`; `BranchBanner` names a branch by title ("Viewing the hypothesis …") and offers *Compare with main* on every branch's record page; switcher pill `lightbulb` for a hypothesis; `PersonPicker` gains an optional `label` (default unchanged). Tests: new `features/history/hypotheses.test.tsx` (11). Playwright: 2 new scenarios in `e2e/branches.spec.ts` at all four widths (start on History, compare a person side by side, abandon with a reason, main unchanged, Back from the abandoned page; promote into main).
- Fixes found on the way: (1) `useGoToBranch(branch, path)` now keeps a query string given in `path` (History already passed `/history?branch_name=main`; the pathname used to swallow it); (2) after a discard the History screen also refreshes main's query cache (the tab leaves the branch's cache when it was viewing it), which left the discarded branch listed and the abandoned page "not found"; the abandoned page waits while its list refetches.
- Decisions / deviations for the owner: D1 (agents don't open hypotheses; spec §2 says create with `write` — kept 29.5's agent rule, recorded in spec §11 as built), D2 (`hypo/` names only for `kind: hypo`), D3 (promote = the 29.6 merge unchanged, keep-open off by default), D4 (`GET /api/branches/discarded`, HTTP only, one new route; no MCP tool — candidate for later so agents see ruled-out lines), D5 (discard tag records title and kind), D6 (banner *Compare with main* on every branch, and titles instead of names in the banner). Open points: the switcher still shows branch names as text (pre-existing, UI rule 3.7); the person picker on a hypothesis searches the viewed branch's index (on History without viewing the hypothesis it searches main, so a person added only on the hypothesis is found through "What this hypothesis changed" instead); discarded tags can't be deleted in the app yet (owner, later, spec §2).
- Verification (final run): `pnpm build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); `npx vitest --run --maxWorkers=4` 458 files passed / 2 skipped, 4240 tests passed / 34 skipped, exit 0; Playwright (own server, port 3997, after `npx vite build`) 189 passed / 3 skipped.

- Code review 2027-01-01: 21 patches applied, 1 deferred, 2 dismissed (see Review Findings). Deviations introduced by the review: (R1) a plain branch may no longer be named `hypo`/`ai` or `Hypo/…`/`AI/…` in any letter case (`400 invalid_branch`; a 29.2 test that used a plain branch `hypo` now uses `zweig`; `work/` is left to 29.9); (R2) a discard whose reasoning holds control characters is `400 invalid_reasoning`, and a discard whose branch meta can't be read fails before anything changes (was best effort); (R3) the discard tag may carry `promoted_before:` (additive) and `GET /api/branches/discarded` answers `promoted_before` and takes `?tag=` (the unused `branch` parameter is refused now); (R4) `GET /api/branches/changes` accepts a `discarded/…` tag over HTTP only (MCP `get_branch_changes` unchanged, 71 tools); (R5) the abandoned page's compare columns read *Main now* / *Hypothesis* (AC13 said *Main*), its meta reads "Abandoned · …" as AC13 says; (R6) `discarded_at` stays name-first, not the tagger date of AC7 (they agree for the app's tags; the name holds the discard time for migrated ones); (R7) the banner shows "Viewing a branch/hypothesis" while the list loads, "Untitled branch/hypothesis" without a title, and a "no longer exists" state for a branch missing from the loaded list.
- Review verification: `pnpm build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); `npx vitest --run --maxWorkers=4` 459 files passed / 2 skipped, 4254 tests passed / 34 skipped, exit 0; Playwright (own server, port 3997, after `npx vite build`) 189 passed / 3 skipped.

### File List

- packages/core/src/git/branch-open.ts
- packages/core/src/git/branch-open.test.ts
- packages/core/src/git/branches.ts
- packages/core/src/git/branches.test.ts
- packages/core/src/git/index.ts
- packages/core/src/git/sync-refs.test.ts
- packages/server/src/routes/branches.ts
- packages/server/src/routes/branches.test.ts
- packages/server/src/routes/hypotheses.test.ts (new)
- packages/server/src/auth/permissions.ts
- packages/server/src/auth/local-mode-routes.txt
- packages/server/src/mcp-text-format.ts
- packages/server/src/mcp-text-format.test.ts
- packages/server/src/attachments/blob-audit.test.ts
- packages/web/src/api/branches.ts
- packages/web/src/branch/branch-words.ts
- packages/web/src/branch/use-branch-navigation.ts
- packages/web/src/features/history/HistoryPage.tsx
- packages/web/src/features/history/HistoryDialogs.tsx
- packages/web/src/features/history/CompareDialog.tsx
- packages/web/src/features/history/hypotheses.test.tsx (new)
- packages/web/src/features/settings/BranchBanner.tsx
- packages/web/src/shell/BranchSwitcher.tsx
- packages/web/src/ui/PersonPicker.tsx
- packages/web/src/features/review-queue/BranchReviewView.tsx (review)
- packages/web/src/features/review-queue/BranchReview.test.tsx (review)
- packages/web/src/features/settings/branches.test.tsx (review)
- packages/web/src/branch/use-branch-navigation.test.tsx (new, review)
- packages/server/src/routes/snapshots.test.ts (review)
- packages/core/src/git/diff.ts (review)
- packages/server/src/routes/diff.ts (review)
- _bmad-output/implementation-artifacts/deferred-work.md (review)
- packages/web/e2e/branches.spec.ts
- docs/design/git-refs-spec.md
- docs/operating/running-natively.md
- _bmad-output/planning-artifacts/epics.md
- _bmad-output/planning-artifacts/ux-design-specification.md
- _bmad-output/implementation-artifacts/29-8-hypothesis-trees.md (new)
- _bmad-output/implementation-artifacts/sprint-status.yaml (gitignored)

## Change Log

- 2027-01-01: Story created (ready-for-dev).
- 2027-01-01: Implemented (hypotheses: open, compare a person, promote, abandon, discarded list; docs); status review.
- 2027-01-01: Code review: 21 patches applied, 1 deferred, 2 dismissed. Status → done.
