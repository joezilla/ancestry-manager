# Story 29.2: Snapshots — `create_snapshot`, `list_snapshots`, read-only viewing, compare

Status: done

<!-- Created 2026-12-31 by bmad-create-story. Epic 29, third build story (after 29.4, merged into dev at 80c1def, and 29.3, done at 497e7d5). Contract: docs/design/git-refs-spec.md §2 (row refs/tags/snap/<slug>), §3 (read-only contexts, pool), §6 (rows list_snapshots, create_snapshot, DELETE /api/snapshots/:slug), §7, §13 (29.2 row); ADR-P6 decision 7 (architecture.md ~l.1655); UX spec §11.10; PRD FR77. Surveyed on dev at 497e7d5. Next in the build order: 29.5 (AI works on a branch). -->

## Story

As the owner (or an agent working with me),
I want to name the state of my research ("before the DNA results") and browse the whole archive as it was then,
so that I can always see what I knew and when, and compare any record with that point.

## Scope

**In:**
- core: `createSnapshot`, `listSnapshots`, `deleteSnapshot` (`packages/core/src/git/snapshots.ts`, new) on annotated tags `refs/tags/snap/<slug>`;
- core: the branch pool opens a snapshot as a **read-only context** (detached worktree, its own index), closed first when room is needed;
- server: `GET /api/snapshots`, `POST /api/snapshots`, `DELETE /api/snapshots/:slug`; MCP `list_snapshots`, `create_snapshot` (no delete over MCP);
- server: viewing `snap/<slug>` through `X-Rootline-Branch` / the MCP `branch` argument; every write answers `409 read_only_ref` (the checks exist; this story makes them reachable and proves them with a table test);
- blob GC keeps files referenced at a snapshot's commit (one line next to 29.4's `discarded/`/`merged/` rule);
- web: a snapshot surface (mockup first, owner approves), viewing a snapshot from the branch switcher, the banner "Read only: snapshot …", write controls hidden on a snapshot, and "Compare with main" on a record page (29.3's `EntityDiff`).

**Out (later stories):**
- pushing `snap/*` tags to GitHub (29.10, spec §10);
- opening a branch *from* a snapshot (`open_branch { from }`, 29.5);
- comparing a whole snapshot (every changed record) on a screen: the engine exists (`diffRefs`), the review screen is 29.7's;
- moving a snapshot: never (spec §2).

## Acceptance Criteria

**Core: creating, listing, deleting**

1. **`createSnapshot(mainRoot, { title, reasoning, at?, by, provenance, identity?, now? })`** creates `refs/tags/snap/<slug>` as an **annotated** tag on the commit `at` resolves to (default `main`; also a branch name or a full/short commit SHA, resolved with 29.3's `resolveDiffRef`; `snap/…`, `discarded/…`, `merged/…` refused as `at`, `400 invalid_ref`). It runs under main's `refs` write lock. Returns `{ slug, name: 'snap/<slug>', title, commit, created_at, created_by, status: 'created' }`.
2. **Slug:** from the title: NFKD, diacritics stripped, `ß` → `ss`, lower case, every run of characters outside `[a-z0-9]` becomes one `-`, trimmed of `-`, at most 60 characters (cut at a `-` when possible). An empty slug answers `400 invalid_title` ("the title needs letters or digits"). The full ref must pass `git check-ref-format`.
3. **Validation:** `title` 1–200 characters after trimming, one line; `reasoning` 1–2,000 characters (required, as for discard); anything else `400`. No unexpected properties.
4. **Message** (the tag's contents, spec §7), exactly:
   ```
   <title>

   reasoning: |
     <each reasoning line, indented two spaces>
   provenance: human
   created_by: <principal>
   ```
   For an agent, `provenance:` is followed by indented `kind: agent`, `model:`, `version:`, `prompt_template_id:` lines (the `_provenance` envelope). `<principal>` is the acting username, the token name for an agent, or `owner` in local mode, whitespace collapsed. **Tagger:** the acting user's identity (`actingIdentity(ctx)`, 27.3), as `discardBranch` does (`identityConfigArgs`).
5. **Repeats:** `snap/<slug>` already on the **same commit with the same title** answers the existing snapshot with `status: 'exists'` (safe re-run, as the MCP instructions promise for creates). On another commit or with another title: `409 snapshot_exists`, nothing changed. A slug that clashes with an existing ref path (`snap/a` vs `snap/a/b` cannot happen with slugs, but git errors are mapped): `409 snapshot_exists`.
6. **Never moved:** no code path rewrites a `snap/` tag; `createSnapshot` never passes `-f`. A test tries to create the same slug on another commit and checks the tag object and its commit are unchanged.
7. **`listSnapshots(mainRoot)`** reads `git for-each-ref refs/tags/snap/ --sort=-taggerdate` (annotated only; a lightweight tag made by hand under `snap/` is listed with `title` = slug, `reasoning: null`, `created_by: null`, `created_at` = the commit date) and returns `{ slug, name, title, reasoning, created_by, provenance_kind: 'human' | 'agent' | null, created_at (ISO), commit }`, newest first. One `for-each-ref` call, no per-tag process. The reasoning block is read back from the message format of AC4 (unindented); unknown lines are ignored.
8. **`deleteSnapshot(mainRoot, slug, { forget })`** under main's `refs` lock: `404 snapshot_not_found` when missing; closes and removes the snapshot's worktree and index first through `forget` (refused `409 snapshot_busy` while a request holds it, nothing changed), then `git tag -d snap/<slug>`.
9. **Reserved names stay reserved:** `createBranch` already refuses `snap/…` (`branches.ts` RESERVED); add a test that `POST /api/branches {name: 'snap/x'}` is `400 invalid_branch`.

**Core: read-only snapshot contexts (spec §3)**

10. **`BranchPool.open('snap/<slug>')`** (and `acquire`) opens a snapshot: ref `refs/tags/snap/<slug>`; `404 snapshot_not_found` when the tag is missing; the worktree is `git worktree add --detach <folder>/tree <commit>`; the folder key is `branchKey('refs/tags/snap/<slug>')`; the index is seeded from main's and caught up to the snapshot's commit exactly as for a branch (`seedIndex`, `catchUpIndex`; the path diff from main's HEAD back to an older commit works the same way); the context has `readOnly: true`. An existing folder whose worktree HEAD is not the tag's commit answers `409 branch_folder_conflict`, as for a branch.
11. **No writes on a snapshot context:** the pool does not run `recover` or `opened` for a read-only context (they may write or resume jobs). Nothing in the pool writes into a snapshot worktree.
12. **Room:** `makeRoom` closes idle read-only contexts before idle branch contexts (spec §3: "a snapshot context is closed first"), then by least recent use. Leases and pins are honoured as today.
13. **`forget`, `close`, `folderOf`** work for snapshot names (`refOf(name)`: `snap/…` → `refs/tags/snap/…`, else `refs/heads/…`). A name starting with `snap/` always means the tag.

**Server**

14. **Routes** (`packages/server/src/routes/snapshots.ts`, new), all main-only (add `snapshots` to `MAIN_ONLY` in `app.ts`; they take `at`/slug explicitly):
    - `GET /api/snapshots` (`read`) → `{ snapshots: [...] }` (AC7) plus `open: boolean` per snapshot (`ctx.branches.isOpen`);
    - `POST /api/snapshots { title, reasoning, at? }` (`write`, `allowDirect` web write) → `201` with AC1's body, `200` with `status: 'exists'` (AC5);
    - `DELETE /api/snapshots/:slug` (`settings`, the owner) → `{ deleted: 'snap/<slug>' }`. The slug param must match `^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$`, else `400`.
    - Errors are Problem Details with `code`, through `branchProblem` / `branchErrorType` (no new mapper).
15. **MCP tools** `list_snapshots` (`read`) and `create_snapshot` (`write`; `_provenance` required and validated with `validateProvenanceEnvelope`, as `add_todo`; applied at once, not staged: a snapshot changes no record and is never moved, spec §6 lists it as a plain `write`). Both in `MAIN_ONLY_TOOLS` (the `branch` argument is ignored; `at` names the commit). No `delete_snapshot` tool (deletes are web-only). Tool descriptions say when to use them ("before a large import or a risky change, take a snapshot with your reasoning").
16. **Permissions and pins:** `auth/permissions.ts` gains the three routes and two tools; `auth/local-mode-routes.txt` and the MCP tool list in `server.integration.test.ts` (and the count in `routes/blob-maintenance.test.ts`, 62 → 64) are updated; `mcp-text-format.ts` mentions snapshots in one sentence (create before big changes; view with `branch: "snap/<slug>"`, read-only).
17. **Viewing:** a request with `X-Rootline-Branch: snap/<slug>` (or `?branch=snap/<slug>`, or MCP `branch: "snap/<slug>"`) reads the archive as it was: `get_entity`, `query`, `search`, the tree, `get_tree_quality`, lists and record pages answer from the snapshot's files and index. Unknown snapshot: `404 snapshot_not_found`.
18. **Read-only table test (spec §13):** for **every** MCP tool whose capability is not in `READ_CAPS`, a call with `branch: "snap/<slug>"` answers `read_only_ref` (409) and changes nothing (the tag's commit, main's HEAD and `git status` of the snapshot worktree are checked after the loop). The same for every HTTP route in the permission table whose capability is not in `READ_ONLY_CAPS` and that is not main-only, with the header. The tool and route lists come from the registries, not a hand-written list, so a new tool is covered automatically.
19. **Blob GC** (`core/src/attachments/audit.ts` `taggedReferences`): `refs/tags/snap/` is added next to `discarded/` and `merged/`, so a file used only in a snapshot is never deleted. Test: an attachment removed on main but present at a snapshot is kept by the GC.

**Web**

20. **Mockup first (ui-rules, Epic 32 practice):** a private Claude design artifact showing (a) where snapshots are listed and created, (b) the switcher menu with snapshots, (c) the banner on a snapshot, (d) "Compare with main" on a person page with the `EntityDiff` dialog, at 390 px and 1280 px. **The owner approves it before Task 6 starts.** Recommended layout (the mockup may change it with the owner's approval):
    - **Settings → "Branches and snapshots"** (the existing `BranchPanel` section, renamed): a Snapshots list (title, date, who, a "View" action, a "Delete" action for the owner) and a "Take a snapshot" button (dialog: title, reasoning; a preview of the slug). Settings is the one destination (ui-rules §1.2); the switcher only offers viewing.
    - **Switcher menu:** a "Snapshots" subheader listing the five newest (title and date) after the branches; picking one views it (`?branch=snap/<slug>`, push, `useGoToBranch`). The switcher is shown when there is more than main **or** at least one snapshot (29.4 hid it while main was the only branch).
21. **Viewing a snapshot:** `BranchBanner` on a `snap/` name reads "Read only: snapshot **<title>** of <date>" (title and date from `list_snapshots`, cached; the slug until loaded), with "Back to main". The switcher button shows the snapshot's title, not the raw name, with a `history` (Material Symbols) icon instead of `call_split`.
22. **No dead controls (UX §11.10, ui-rules §1.5):** `useCan` (`auth/use-can.ts`) answers false for `write` and `approve` while the viewed branch starts with `snap/`, **in local mode too** (today `canRole` returns true for everything when `mode !== 'auth'`, so the snapshot rule must come before that check; `canRole` itself stays pure for its callers), so every control already gated by it disappears. Controls that write but are **not** gated by `useCan` are found (grep for mutations / `direct_execute` callers) and gated; list them in the Completion Notes. Playwright on a snapshot: the person page, a source page, the review queue and the to-do list show no edit, add, delete, approve or reject control.
23. **Compare with main:** on a record page (person, source, place, artifact, album, photo, collection) viewed on a snapshot, the banner offers "Compare with main". It opens a dialog (not in the URL, ui-rules §2.2) that loads `getEntityDiff(id, 'snap/<slug>', 'main')` and renders `<EntityDiff labels={{ before: 'Snapshot', after: 'Main now' }} />`; `unchanged` reads "No change since this snapshot". Full screen below `sm` (ui-rules §4.4).
24. **Taking a snapshot** from the web sends `POST /api/snapshots` (`direct_execute` semantics: applied at once), invalidates the snapshots query, and shows a toast with the title (never the slug as the main text). `409 snapshot_exists` shows "A snapshot with this name already exists" under the title field.
25. **Deleting** (owner only, `useCan('settings')`): a confirm dialog naming the snapshot by title, with "This can't be undone here; the snapshot's files stay in git history only if it was pushed." Success invalidates the list; if the tab was viewing it, it goes back to main (push).
26. **URL state:** viewing a snapshot is the existing `branch` parameter (no new parameter). Back from a snapshot returns to main (Playwright Back test, ui-rules §2.7). Phones: every new surface works from 360 px; Playwright viewport checks at 390, 768, 1280 (ui-rules §4.8).

**Tests and docs**

27. **Core tests on real ephemeral git repos** (no mocks): slug rules (umlauts, `ß`, punctuation, 60-character cut, empty); message format and tagger; repeat `exists` vs `409`; move refused (AC6); list order, lightweight tag fallback, reasoning read back with blank lines; delete with and without an open context; a snapshot context is read-only, its index answers the snapshot's records (a person added on main after the snapshot is absent, a person deleted after it is present), `makeRoom` closes it first; `recover`/`opened` not called.
28. **Server tests:** routes and tools (happy path, errors, MCP/HTTP same body), viewing through header and MCP `branch`, the read-only table test (AC18), permissions (viewer cannot create; only the owner deletes; `share_read` cannot reach them), GC (AC19).
29. **Web tests:** banner, switcher with snapshots, `useCan` on a snapshot, the compare dialog, the create dialog's slug preview and `409`; Playwright as in AC22 and AC26.
30. **Docs:** spec §7 gains an "As built (29.2)" block (repeats answer `exists`; `invalid_title`, `snapshot_not_found`, `snapshot_busy`; `at` refuses tags; delete closes the context first; switcher rule change); §13 row marked "(built)"; `docs/operating/running-natively.md` gains "Snapshots" (take one, view one, compare, delete; not pushed until 29.10); `docs/ui/component-naming.md` gains `SnapshotList` (and `SnapshotCompareDialog` if built as a component); `docs/ui/ui-rules.md` §1.6 says the switcher also lists snapshots and shows when any exist.

## Tasks / Subtasks

- [x] **Task 1: Core snapshots** (AC 1–9, 27)
  - [x] `packages/core/src/git/snapshots.ts`: `snapshotSlug`, `createSnapshot`, `listSnapshots`, `deleteSnapshot`, `SNAPSHOT_PREFIX`; errors as `BranchError` with codes `invalid_title`, `invalid_ref`, `snapshot_exists`, `snapshot_not_found`, `snapshot_busy`.
  - [x] Export from `git/index.ts` and the package index.
  - [x] Tests `snapshots.test.ts`.
- [x] **Task 2: Read-only contexts in the pool** (AC 10–13, 27)
  - [x] `branch-context.ts`: `refOf(name)`, snapshot branch of `doOpen` (tag check, `--detach`, HEAD check for an existing folder), `readOnly: true`, skip `recover`/`opened`, `makeRoom` order, `forget`/`close` with `refOf`.
  - [x] Tests in `branch-context.test.ts`.
- [x] **Task 3: Server routes and tools** (AC 14–17)
  - [x] `routes/snapshots.ts` (+ `registerSnapshotRoutes` in `routes/register.ts`); `app.ts` `MAIN_ONLY` gains `snapshots`.
  - [x] MCP: tool definitions, `MAIN_ONLY_TOOLS`, dispatch with `_provenance`; `mcp-text-format.ts`.
  - [x] `permissions.ts`, `local-mode-routes.txt`, tool-list pins (62 → 64).
- [x] **Task 4: Read-only table test and GC** (AC 18, 19, 28)
  - [x] `routes/snapshots.test.ts` incl. the table test over the registries; GC test next to the `discarded/` tag case in `packages/server/src/attachments/blob-audit.test.ts`.
- [x] **Task 5: Mockup** (AC 20) — publish a private Claude design artifact; **HALT for the owner's approval**; record the approved layout (and any change to AC 20–25) in the Completion Notes.
- [x] **Task 6: Web** (AC 21–26, 29)
  - [x] `api/snapshots.ts` (types, `getSnapshots`, `createSnapshot`, `deleteSnapshot`, query key).
  - [x] Snapshot list + create/delete dialogs in the Settings section; switcher subheader and visibility rule; banner; `useCan` read-only rule; ungated write controls gated; compare dialog.
  - [x] Vitest + Playwright (viewport checks, Back, no write controls on a snapshot).
- [x] **Task 7: Docs** (AC 30)
- [x] **Task 8: Full verification** — `pnpm build`, `pnpm typecheck` (check the exit code), `pnpm lint`, `npx vitest --run --maxWorkers=4`, Playwright (`packages/web`, port 3997, never touch :3000).

### Review Findings

Code review 2026-12-31 (Blind Hunter, Edge Case Hunter, Acceptance Auditor + ui-rules check). Owner pre-approved "apply every patch"; choices resolved conservatively and noted.

- [x] [Review][Patch] `snap/` view names are not checked against the slug pattern, so `snap/x~1`, `snap/x@{1}`, `snap/x^2` open worktrees of arbitrary history and fill the disk (a reader can do it) — validate with `SNAPSHOT_SLUG_PATTERN` before `refOf`/`doOpen`; 400 `invalid_ref` [packages/core/src/git/branch-context.ts:350]
- [x] [Review][Patch] Delete of a snapshot that is being opened deadlocks until the 30 s lock timeout (delete holds `refs`, `forget` waits on an open that waits for `refs`) — wait for a pending open before taking the lock, or answer 409 `snapshot_busy` [packages/core/src/git/snapshots.ts:196]
- [x] [Review][Patch] HTTP `POST /api/snapshots` always records `provenance: human`, even for an agent token with `x-ai-model` headers — derive provenance like other routes [packages/server/src/routes/snapshots.ts]
- [x] [Review][Patch] `at` refuses tags by a prefix blacklist (`refs/tags/snap/x`, `tags/snap/x`, `snap/x^{}`, `v1` pass; no leading `-` check) — accept only main, an existing branch name, or a commit SHA [packages/core/src/git/snapshots.ts:734]
- [x] [Review][Patch] Control characters in title/reasoning break the NUL/SOH-separated list parsing and can forge list entries — refuse C0 controls (except newline/tab in reasoning) [packages/core/src/git/snapshots.ts:136]
- [x] [Review][Patch] Tags under `snap/` with a non-standard slug are listed but can't be viewed, diffed or deleted — skip them in `listSnapshots` [packages/core/src/git/snapshots.ts:187]
- [x] [Review][Patch] A stale read-only snapshot folder on another commit gives a permanent 409 that says "branch" — remove and recreate it (nothing in a read-only folder can be lost); deviates from AC10's 409 on purpose [packages/core/src/git/branch-context.ts:226]
- [x] [Review][Patch] One odd `snap/` tag (not a commit) breaks the whole blob audit — skip per tag [packages/core/src/attachments/audit.ts:191]
- [x] [Review][Patch] AC1 `now?` option missing in `createSnapshot` [packages/core/src/git/snapshots.ts]
- [x] [Review][Patch] Dev Notes: log the count of leftover `refs/heads/snap/*` branches at start (shadowed names) — not implemented
- [x] [Review][Patch] AC14: POST and `/api/snapshots/changes` use their own error mappers — go through `branchProblem` [packages/server/src/routes/snapshots.ts, routes/diff.ts]
- [x] [Review][Patch] MCP `create_snapshot` drops `branch` silently — use it as `at` when `at` is absent [packages/server/src/mcp-tools/register.ts:491]
- [x] [Review][Patch] MCP `_request_id` is accepted and ignored on `create_snapshot` (instructions promise replay / 409 `request_id_reused`) — use the existing processed-requests ledger for directly applied tools [packages/server/src/mcp-tools/register.ts:929]
- [x] [Review][Patch] AC28 permission tests missing (viewer 403 on create, non-owner refused on delete, share_read can't reach them) [packages/server/src/routes/snapshots.test.ts]
- [x] [Review][Patch] AC18 table test hand-copies the read-capability set — import it from the registries [packages/server/src/routes/snapshots.test.ts]
- [x] [Review][Patch] AC17 viewing tested only through `get_entity` — add `query` and `search` on a snapshot [packages/server/src/routes/snapshots.test.ts]
- [x] [Review][Patch] History shows a skeleton forever (or false empty states) when `GET /api/snapshots` fails — expose the error and show it [packages/web/src/features/history/HistoryPage.tsx:156]
- [x] [Review][Patch] ChangeList keeps "Show more" pages after the first page refetches or its key changes — reset them [packages/web/src/features/history/HistoryPage.tsx:504]
- [x] [Review][Patch] History hides create snapshot / new branch / discard / delete while a snapshot is viewed, though these main-only routes would work — check the role, not the viewed branch [packages/web/src/features/history/HistoryPage.tsx:68]
- [x] [Review][Patch] The create dialog always snapshots main; Dev Notes say it snapshots what the tab is viewing — on a branch, send `at` and title the dialog with the branch [packages/web/src/api/snapshots.ts, HistoryDialogs.tsx]
- [x] [Review][Patch] A tab viewing a snapshot deleted elsewhere is stuck on 404s — banner says it no longer exists and offers Back to main [packages/web/src/features/settings/BranchBanner.tsx]
- [x] [Review][Patch] Snapshot list cached 60 s; creates and deletes elsewhere (MCP, other tabs) stay invisible — shorter stale time and refetch on focus [packages/web/src/api/snapshots.ts:61]
- [x] [Review][Patch] Banner: `decodeURIComponent` throws on a malformed path; the first record id is compared (album, not the photo); ids outside AC23's types get Compare — try/catch, last id, AC23 types only [packages/web/src/features/settings/BranchBanner.tsx:14]
- [x] [Review][Patch] The tree screen shows no read-only banner on a snapshot (AC21) — render the banner on the tree too [packages/web/src/shell/RootlineShell.tsx]
- [x] [Review][Patch] Export GEDCOM is offered on a snapshot but the server refuses it (409 `read_only_ref`) — block `export` on `snap/` in the web [packages/web/src/auth/use-can.ts:28]
- [x] [Review][Patch] "by you" for tags with no `created_by`; an agent in local mode reads "by owner" [packages/web/src/features/history/HistoryPage.tsx:49]
- [x] [Review][Patch] Snapshot with no date: year heading "NaN" and empty date tile — group as "No date" [packages/web/src/features/history/HistoryPage.tsx]
- [x] [Review][Patch] Newer/Older stay enabled at the ends of the list [packages/web/src/features/history/HistoryPage.tsx:170]
- [x] [Review][Patch] "Copy name" does nothing over plain HTTP (no `navigator.clipboard`) and swallows the failure; toast main text is the slug [packages/web/src/features/history/HistoryPage.tsx:561]
- [x] [Review][Patch] Delete confirm text is misleading ("files stay in git history only if it was pushed") [packages/web/src/features/history/HistoryPage.tsx:601]
- [x] [Review][Patch] A repeat create answers `exists` and silently keeps the old reason — say so in the toast [packages/web/src/features/history/HistoryPage.tsx:240]
- [x] [Review][Patch] ui-rules §4.4: the new snapshot and new branch dialogs are not full screen on phones [packages/web/src/features/history/HistoryDialogs.tsx:21,88]
- [x] [Review][Patch] ui-rules §2.7: no Back test for the new `snapshot` and `branch_name` parameters [packages/web/src/features/settings/branches.test.tsx]
- [x] [Review][Patch] AC26: no e2e for picking a snapshot in the switcher and Back to main [packages/web/e2e/snapshots.spec.ts]
- [x] [Review][Patch] ui-rules §5: new code renders `material-symbols-rounded` spans instead of `<Icon>`; DateTile and compare chip use palette steps where patterns.md asks for semantic tokens [HistoryPage.tsx:470, BranchSwitcher.tsx, CompareDialog.tsx:52]
- [x] [Review][Patch] ui-rules §1.3/§1.6 not amended for the avatar-menu fallback ("Branches and snapshots" while the switcher is hidden) [docs/ui/ui-rules.md]
- [x] [Review][Patch] ui-rules §4.3 (sheet below `md`): History switches at `sm` like Albums and Sources — record the written reason in the story [story Completion Notes]
- [x] [Review][Defer] The shared `ConfirmDeleteDialog` is never full screen on phones (ui-rules §4.4) [packages/web/src/ui/ConfirmDeleteDialog.tsx] — deferred, pre-existing

## Dev Notes

### Guardrails

- **Work on `dev` in `~/src/ancestry_manager-dev`.** Never the main checkout; never push; never restart the owner's :3000 server or `run.sh` watchers (if `pnpm build` is blocked by a Vite watcher, build packages with `tsc -b`).
- **Node 24:** `export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use`. After changing core: `cd packages/core && npx tsc -b`.
- **Privacy:** invented names only in tests and fixtures (e.g. "Vor den DNA-Ergebnissen", "Brandt, Karl"). Logs carry the worktree `key`, never a snapshot title or slug (spec §2 privacy, NFR21).
- **No new dependencies.** The tag message is parsed by hand (AC4's fixed format); core has no direct YAML library and doesn't need one.
- **Snapshots are never moved.** No `git tag -f`, no `update-ref` on `refs/tags/snap/*` anywhere.
- **Every write refused on a snapshot.** The checks are already in `app.ts` (~l.169, `READ_ONLY_CAPS`) and `mcp-tools/register.ts` (~l.474, `READ_CAPS`); don't duplicate them, make them reachable and prove them (AC18).
- **UI:** `docs/ui/ui-rules.md` applies to every screen (names first, no bare slug as main text, `IdCopy` is for record ids and is not used for slugs; URL state through the existing `branch` param; 360 px; tokens and Material Symbols only; sentence case, no exclamation marks).
- **Words** (UX §11.10): "snapshot", "Take a snapshot", "Read only", "Back to main", "Compare with main". Not "tag".

### What exists today (dev at 497e7d5)

- **`packages/core/src/git/branch-context.ts`** (391 lines): `BranchPool` with `open`/`acquire`/`close`/`closeIdle`/`forget`/`closeAll`, `branchKey(ref)`, `folderOf(ref)`, `seedIndex` (VACUUM INTO from main, drops batches/replays/open-batch proposals, records main's HEAD as `index-head`), `makeRoom` (LRU among unpinned, unleased). `doOpen` hard-codes `refs/heads/${name}`, `git worktree add --quiet <tree> <name>`, checks `currentBranch(tree) !== name` for an existing folder, and always sets `readOnly: false`. `BranchContext.readOnly` exists but nothing sets it true. **Change:** a snapshot path in `doOpen`, `refOf`, `makeRoom` order, skip hooks. **Keep:** the lock order (main's `refs` lock for ref/worktree/room work, then the worktree's own lock), the `reserved` counter, lease/pin semantics, `forget`'s refusals.
- **`packages/core/src/git/branches.ts`**: `BranchError(message, status, code)` (status 400/404/409/503), `MAIN_BRANCH`, `validBranchName`, `createBranch` (refuses `snap/`, `discarded/`, `merged/` via `RESERVED`), `discardBranch` (the pattern to copy for an annotated tag: temp message file, `identityConfigArgs(opts.identity)`, `git tag -a <tag> -F <msg> <sha>`). **Keep** all of it.
- **`packages/core/src/git/diff.ts`** (29.3): `resolveDiffRef(mainRoot, ref)` accepts main, branches, `snap/` / `discarded/` / `merged/` tags and SHAs; use it for `at` after refusing tag prefixes. `diffEntity` already compares with `snap/<slug>`.
- **`packages/core/src/git/sync.ts`**: `catchUpIndex(index, root, { stateFolder })` diffs `index-head` → `HEAD` and refreshes paths (works for a detached HEAD on an older commit); `revParse`.
- **`packages/core/src/attachments/audit.ts` ~l.176–200**: `taggedReferences` lists `refs/tags/discarded/` and `refs/tags/merged/`; add `refs/tags/snap/`.
- **`packages/server/src/app.ts`**: `MAIN_ONLY` regex (l.33) — add `snapshots`; the onRoute wrapper acquires the branch from `requestedBranch(headers, query)` and refuses writes on `readOnly` contexts (l.169).
- **`packages/server/src/branch/acting-branch.ts`**: `parseBranchName` already accepts `snap/<slug>` (and decodes the header); `acquireBranch(pool, name)` → `pool.acquire(name)`. No change needed beyond the pool.
- **`packages/server/src/routes/branches.ts`**: `branchErrorType`, `branchProblem`, `objectBody` pattern, `actingIdentity(ctx)`, `actingUsername()`; `listBranches`. Copy the route style.
- **`packages/server/src/mcp-tools/register.ts`**: tool definitions (~l.380 for 29.3's), `MAIN_ONLY_TOOLS` (l.566), dispatch (`case 'diff_entity'` ~l.596), the read-only refusal (l.474), the `add_todo` provenance pattern (~l.641: `validateProvenanceEnvelope` → `envelopeToAgentProvenance`).
- **`packages/server/src/auth/permissions.ts`**: route table (~l.165 branches) and tool table (~l.212).
- **Web:** `branch/branch-store.ts` (`useViewedBranch`, `branchFromSearch`, `withBranchParam`; the API client sends `X-Rootline-Branch` percent-encoded); `branch/use-branch-navigation.ts` (`useGoToBranch`, push); `shell/BranchSwitcher.tsx` (hidden while main is the only branch; menu of branches; "New branch or discard…" → `/settings`); `features/settings/BranchBanner.tsx` (amber, "Back to main"); `features/settings/BranchPanel.tsx` (167 lines, in `routes/settings.tsx`); `auth/use-can.ts` (`useCan(cap)`, used in 27 files, 20 with `'write'`, 3 with `'approve'`); `api/diff.ts` `getEntityDiff`; `features/review-queue/EntityDiff.tsx`.

### Design notes for the dev

- **Snapshot names in the pool:** key the pool by the short name (`snap/<slug>`) as for branches; `refOf` is the only place that maps to a full ref. Branch names can't start with `snap/` (RESERVED), so there is no clash. A branch called `snap/x` left over from before 29.4 is shadowed: log a count at start if any exist (no names), don't rename.
- **Index for a snapshot:** seed from main and catch up (same code); the catch-up may be large for an old snapshot (over 2,000 paths → full rebuild, as today). That is acceptable for a read-only view; the index files stay after close, so the next open is instant.
- **Staged writes on a snapshot:** the snapshot's committed `staging/` files are indexed as they were; the review queue on a snapshot shows them, and every action is refused/hidden. Don't special-case them.
- **Read-only detection in the web:** `viewed.startsWith('snap/')` (a tiny `isSnapshotName` helper in `branch-store.ts`), not a server round trip.
- **Slug preview in the create dialog:** mirror the core rule in a small web helper with the same tests (the web cannot import core, as `is-person-id.ts` explains).
- **`at` in the web:** the create dialog always snapshots what the tab is viewing (main, or the viewed branch); no picker.

### Previous story intelligence (29.3, 29.4)

- 29.3 review found: cursor/ref confusion (accept only what the operation means: here `at` refuses tags), errors leaking git stderr as 500s (map git failures to `BranchError`s), a 40-hex string used unresolved (always resolve through `resolveDiffRef`), tests passing for the wrong reason (assert the `code`, not only the status), web ids not recognised (use names; slugs are not ids).
- 29.4 review decisions: anyone who can read may open branches (so: may view snapshots); blob GC counts tag tips (extend to `snap/`); the switcher stays hidden while main is the only branch (AC20 extends the rule: or a snapshot exists); the View button was removed from the branch panel (the switcher views; the Snapshots list's "View" is its only way in besides the switcher menu — check with the mockup that this isn't a second menu for one destination: viewing is an action, the destination is Settings).
- 29.4 test helpers: `makeHarness()` (`mcp-tools/test-harness.ts`), real repos in tmp dirs, a throwaway worktree to commit on a branch (see `routes/diff.test.ts` `commitOnBranch`).

### Git intelligence

- `497e7d5` (29.3): diff engine in `core/src/git/diff.ts`, routes in `server/src/routes/diff.ts`, `MAIN_ONLY_TOOLS`, tool count 60 → 62, `EntityDiff` in `web/src/features/review-queue/`.
- `80c1def` / `b2c580c` (29.4): the pool, the acting-branch accessors, the read-only checks, the switcher, `discardBranch` with annotated tags, GC of tagged tips.

### Latest technical facts

- `git tag -a <name> -F <file> <commit>` makes an annotated tag; `for-each-ref --format='%(refname:strip=3)%00%(objecttype)%00%(*objectname)%00%(objectname)%00%(taggerdate:iso-strict)%00%(creatordate:iso-strict)%00%(contents:subject)%00%(contents:body)%00'` in one call gives everything AC7 needs (`%(*objectname)` is the peeled commit for annotated tags; for a lightweight tag `%(objecttype)` is `commit` and `%(objectname)` is the commit). Split records on a trailing NUL record separator you choose (e.g. `%01`) because bodies contain newlines.
- `git worktree add --detach <path> <commit>` checks out a detached HEAD; `git worktree remove` works the same for detached worktrees.
- `git check-ref-format refs/tags/snap/<slug>` validates the full ref.

### Project Structure Notes

- New: `packages/core/src/git/snapshots.ts` (+ test), `packages/server/src/routes/snapshots.ts` (+ test), `packages/web/src/api/snapshots.ts`, web snapshot components under `packages/web/src/features/settings/` (list, dialogs) and the compare dialog next to `BranchBanner`.
- Changed: `core/src/git/branch-context.ts`, `core/src/git/index.ts`, `core/src/attachments/audit.ts`, `server/src/app.ts`, `server/src/routes/register.ts`, `server/src/mcp-tools/register.ts`, `server/src/mcp-text-format.ts`, `server/src/auth/permissions.ts`, `server/src/auth/local-mode-routes.txt`, `server/src/server.integration.test.ts`, `server/src/routes/blob-maintenance.test.ts`, `web/src/auth/use-can.ts`, `web/src/shell/BranchSwitcher.tsx`, `web/src/features/settings/BranchBanner.tsx`, `BranchPanel.tsx`, `web/src/branch/branch-store.ts`, docs.

### References

- `docs/design/git-refs-spec.md` §2, §3, §6, §7, §13 (29.2 row: "annotated tag content; move refused; delete owner-only; read-only context refuses every write tool (table test); compare an entity with a snapshot").
- `_bmad-output/planning-artifacts/architecture.md` ADR-P6 decision 7 (~l.1655) and the ref table (~l.1608).
- `_bmad-output/planning-artifacts/ux-design-specification.md` §11.10.
- `_bmad-output/planning-artifacts/prd.md` FR77.
- `docs/ui/ui-rules.md`; `docs/ui/voice-and-iconography.md`.
- Stories `29-4-*.md` and `29-3-entity-level-diff.md` (review findings).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- **Tasks 1–4** (core, pool, server, table test and GC): as in the task list; server suites green.
- **Task 5, mockup:** private design canvas "Rootline snapshots" (https://claude.ai/artifact/Y5XtGJKDfCG76zFEYpXXwH). The owner approved v1, then asked for (a) the real app header and (b) the Sources/Albums layout with the side column; the redesign was approved ("Excellent, love the new designs"). **Changes to AC 20–25 approved through it:**
  - Snapshots live on a new **History screen** (`/history`, "Branches and snapshots") in the Library layout: a hideable 280 px column (main, All snapshots, Branches +, Snapshots + with date tiles), a year-grouped list, and a reader-style detail (back, n of m, ⋯ menu with Copy name and Delete, "View this snapshot", "Changed on main since then" with Compare). Phones: the column is a bottom sheet from the title (`unfold_more`) and the main action is a FAB. It **replaces the Settings Branches card** (`BranchPanel` deleted; create and discard of branches moved here, discard keeps its required reason).
  - The switcher's last item is "Branches and snapshots…" (was "New branch or discard…" → Settings). It shows when there is more than one branch, any snapshot, or a branch other than main is viewed; on a snapshot it shows the title with the `history` icon. While it is hidden, the user menu (App group) lists "Branches and snapshots" so the screen always has exactly one way in (ui-rules §1.2); the pinned local-mode menu fixture and the shell test were updated for that on purpose.
  - Banner on a snapshot: lock icon, "Read only: snapshot <title> of <date>. Nothing here can be changed.", "Compare with main" on any record page (id taken from the path), "Back to main"; the buttons never wrap and drop under the text on phones (this also fixes the three-line "Back to main" on phones for branches).
  - New HTTP-only route `GET /api/snapshots/changes?slug=&types=&cursor=&limit=` (read; `404 snapshot_not_found`) for "Changed on main since then". No MCP tool, so the tool pin stays 64. List rows do not show per-snapshot change counts (a diff per row is too costly); the detail view shows them.
  - Create requires the reason (the server requires `reasoning`); the field reads "Why keep this point?", with a live `snap/<name>` preview (mirrors core `snapshotSlug`), `409 snapshot_exists` and `400 invalid_title` shown under the title. Page pill "New snapshot" (approved mockup); dialog submit "Take snapshot" (UX words).
  - "View this snapshot" and a new branch open on **People**, not the tree: the tree screen has no banner, and the read-only notice must be seen.
- **AC22, controls not gated by `useCan`:** `useCan` answers false for `write`/`approve` on `snap/` in local mode too (`canOnBranch`; the shell's own `can` uses it as well). A grep of every web component that calls a write API or a mutation hook (45 files) found **no ungated write control**: all sit behind `useCan`, `<Can cap>` or `RequireCap` (edit pages and the inbox by route), or are dialogs opened only from gated parents (upload and add-relative modals, review-queue dialogs, smart-group dialogs). Not branch-scoped, so left as they are: Storage maintenance (blob store, `maintenance` cap), Settings panels (GitHub sync, MCP, server). Playwright proves no edit/add/delete/approve/reject/upload/annotate button on the person page, a source page, the review queue and the to-dos while a snapshot is viewed.
- **Compare dialog** is `CompareDialog` (snapshot ↔ main now, or main ↔ branch), reusing `EntityDiff`; the History branch detail lists "What this branch changed" with the same rows.
- **Shared layout:** `TitleBar`, `AddFab` and `Head` exported from `CollectionsPage.tsx` (TitleBar gains an optional `titleTestId`); `PanelRow`, `LibIcon`, `SheetHandle` reused; `/history` added to `isFlushPath`.
- **Design system (Sally):** the Rootline Design System artifact gained 8 pattern cards (AppHeader, LibraryPanel, PageTitleRow, YearList, ReaderView, BranchMenu, OffMainBanner, DarkTheme) and `docs/ui/patterns.md` was written; its switcher and banner sections were updated here to what 29.2 built. Open design-vs-code differences for the owner are listed at the end of `patterns.md` (title sizes, icon button size, column width and tint, logo colour in dark, bell badge contrast in dark).
- **Verification:** `pnpm build` 0; `pnpm typecheck` exit 0; `pnpm lint` 0 errors (4 old `no-console` warnings in scripts); `npx vitest --run --maxWorkers=4` 445 files / 3967 tests passed; Playwright 153 passed, 3 skipped (the existing phone-drawer switcher skips) at 390/600/768/1280 on port 3997 with scratch data. Known flake not from this story: `blob-maintenance.test.ts` "the delete waits for an upload holding the gate".
- **Code review patches (2026-12-31, all 37 applied):** core refuses `snap/` view names that are not `snap/` + a slug (`assertSnapshotName`, in `refOf`, the pool and `parseBranchName`: 400 `invalid_ref`); `at` accepts only main, an existing local branch or a 7–40 hex SHA (tags, `refs/…`, `tags/…`, `~^@:`, leading `-` → 400 `invalid_ref`; an unknown name stays 404 `unknown_ref`); control characters refused in title and reasoning; non-slug `snap/` tags not listed; `createSnapshot` takes `now`; delete waits for an open in progress (`BranchPool.settled`), and `forget` answers 409 instead of deadlocking when its caller holds main's lock; the blob audit skips a `snap/` tag that names no commit; start-up logs the count of `refs/heads/snap/*`. Server: HTTP create reads agent provenance from `x-ai-*` (the web's `human-ui` stays human); POST and `/api/snapshots/changes` map errors through `branchProblemDetails` (shared with `branchProblem`); MCP `create_snapshot` takes `branch` as `at` and keeps its result in the existing `processed_requests` ledger (replay answers the stored result, other arguments 409 `request_id_reused`). Web: History shows a list error, resets "Show more" pages on refetch, keeps main-only actions on a snapshot (`useCanOnMain`), snapshots the viewed branch ("New snapshot of <branch>", `at`), names no one for a hand-made tag and "an agent" for an agent in local mode, groups undated snapshots as "No date", disables Newer/Older at the ends, copies the name over plain http (`copyText`) with a title toast, says a repeat kept the first reason, and corrects the delete text; dialogs are full screen on phones (the theme's phone margin no longer shrinks full-screen dialogs, which also fixes `CompareDialog` and `UnusedFileDialog`); the banner survives malformed paths, compares the last AC23 record id, says when the snapshot was deleted elsewhere, and shows (compact) on the tree; `export` is blocked on `snap/`; the snapshot list refetches on focus (10 s stale); `<Icon>` and semantic tokens in the new code; ui-rules §1.3/§1.6 describe the avatar-menu fallback.
- **Deviation from AC10 (review patch, on purpose):** a snapshot's folder whose worktree HEAD is not the tag's commit is removed and checked out again (a read-only folder holds nothing that can be lost) instead of answering `409 branch_folder_conflict`; branches keep the 409. Test: `branch-context.test.ts` "a stale snapshot folder on another commit is checked out again, not 409".
- **History switches at `sm`, not `md` (ui-rules §4.3, written reason):** the History screen uses the same breakpoint as Albums and Sources (Collections), so the three Library screens switch between the side column and the phone sheet together at the same width.
- **Review verification:** `pnpm build` 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 old `no-console` warnings in scripts); `npx vitest --run --maxWorkers=4` 446 files passed (2 skipped) / 4011 tests passed (34 skipped); Playwright 165 passed, 3 skipped (the existing phone-drawer switcher skips) on port 3997 with scratch data.

### File List

- `packages/core/src/git/snapshots.ts` (new), `packages/core/src/git/snapshots.test.ts` (new)
- `packages/core/src/git/branch-context.ts`, `packages/core/src/git/branch-context.test.ts`, `packages/core/src/git/index.ts`
- `packages/core/src/attachments/audit.ts`
- `packages/server/src/routes/snapshots.ts` (new), `packages/server/src/routes/snapshots.test.ts` (new)
- `packages/server/src/routes/diff.ts`, `packages/server/src/routes/register.ts`, `packages/server/src/app.ts`
- `packages/server/src/mcp-tools/register.ts`, `packages/server/src/mcp-text-format.ts`
- `packages/server/src/auth/permissions.ts`, `packages/server/src/auth/local-mode-routes.txt`
- `packages/server/src/server.integration.test.ts`, `packages/server/src/attachments/blob-audit.test.ts`, `packages/server/src/routes/blob-maintenance.test.ts`
- `packages/web/src/api/snapshots.ts` (new)
- `packages/web/src/features/history/HistoryPage.tsx`, `CompareDialog.tsx`, `HistoryDialogs.tsx` (new)
- `packages/web/src/features/settings/BranchPanel.tsx` (deleted), `packages/web/src/features/settings/BranchBanner.tsx`, `packages/web/src/features/settings/branches.test.tsx`
- `packages/web/src/shell/BranchSwitcher.tsx`, `packages/web/src/shell/RootlineShell.tsx`, `packages/web/src/shell/shell-app.css`, `packages/web/src/shell/RootlineShell.test.tsx`, `packages/web/src/shell/__fixtures__/local-mode-menu.json`
- `packages/web/src/auth/use-can.ts`, `packages/web/src/router.tsx`, `packages/web/src/routes/settings.tsx`
- `packages/web/src/features/collections/CollectionsPage.tsx`, `packages/web/src/features/maintenance/FreeUpSpace.tsx`
- `packages/web/e2e/snapshots.spec.ts` (new), `packages/web/e2e/branches.spec.ts`
- `docs/design/git-refs-spec.md`, `docs/operating/running-natively.md`, `docs/operating/unraid.md`, `docs/ui/component-naming.md`, `docs/ui/ui-rules.md`, `docs/ui/patterns.md` (new)

## Change Log

- 2026-12-31: Story created (bmad-create-story), ready-for-dev.
- 2026-12-31: Implemented (bmad-dev-story): core snapshots, read-only contexts, routes and MCP tools, snapshot changes route, History screen (replaces the Settings Branches card), switcher and banner for snapshots, read-only `useCan`, tests and docs; mockup redesign approved by the owner. Status → review.
- 2027-01-01: Code review (3 layers + ui-rules): 37 patches applied, 1 deferred (shared ConfirmDeleteDialog full screen, pre-existing), 3 dismissed. Status → done.
