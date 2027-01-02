# Story 29.9: Per-person workspaces — a family member's edits go to their own branch by default

Status: done

<!-- Created 2027-01-01 by bmad-create-story (unattended Epic 29 build authorised by the owner on 2026-12-31). Epic 29, the last build story, after 29.4 (80c1def), 29.3, 29.2, 29.5, 29.6, 29.7, 29.10 and 29.8 (001b6bd + 175e47a). Contract: docs/design/git-refs-spec.md §11 (workspaces: a per-user setting `default_branch`, owner-managed, off by default; when set, that user's web writes go to `work/<user>/main` unless they pick another branch; the owner reviews it as any branch), §2 (ref table row `refs/heads/work/<user>/<slug>`: create that user or the owner; move that user only, owner may; delete owner or that user; pushed; exported), §6 ("Writing to another user's work/ branch: 403 not_your_branch unless owner"), §3/§4 (branch context, routing: writes on a branch apply at once), §9 as built (merge), §10 as built (29.10 pushes every non-reserved branch; GC reads every branch tip), §13 row 29.9; ADR-P6 decisions 3, 6 ("Writing to someone else's work/<user>/… branch is refused unless the caller is the owner"), 13 ("in server mode, the owner can set a user to work in work/<user>/main by default; the default is off"), 14; UX spec §11.10. Surveyed on dev at 175e47a. -->

## Story

As the owner,
I want a family member's edits to go to their own branch by default,
so that I review their work before it reaches main.

## Scope

**In:**
- auth store: a per-user `default_branch` (additive migration, nullable, no default; off for everyone); `PATCH /api/users/:id { default_branch }` (owner, `users` capability) turns a user's workspace on (`work/<username>/main`) or off (`null`);
- server: `kind: "work"` on `POST /api/branches` for people in server mode (29.5/29.8 reserved it with `400 invalid_kind`); `work/<user>/…` writable, discardable, reviewable and updatable only by that user (session or their own tokens) and the owner (`403 not_your_branch`); a workspace user cannot change main directly (server-enforced); `POST /api/branches/workspace` opens the caller's workspace when it is missing;
- web: a *Workspace* switch per editor on Users and activity; a signed-in user with a workspace views it by default (the URL names no branch), picks main or another branch in the switcher; words in the banner, the switcher, History and the review queue; what the role may do follows the workspace (no dead controls on main);
- MCP instructions: one sentence on workspaces (no new tool);
- 29.10 check: a `work/` branch is pushed and counted by blob GC (tests);
- docs: spec §11 "As built (29.9)", §2/§6 rows, §13 row; epics "Built" line; UX §11.10; `docs/operating/running-natively.md` and the multi-user guide if it lists roles.

**Out:** per-user default branches other than `work/<user>/main` (the field is named `default_branch` but only that value is accepted for now); workspaces in local mode (no accounts); an MCP tool to manage workspaces; a user choosing their own workspace (owner-managed); merging between workspaces (spec §1).

## Acceptance Criteria

1. **Setting.** `auth.db` migration 3 adds `users.default_branch TEXT` (nullable, no default). `PublicUser.default_branch: string | null` in `GET /api/users` and `PATCH` answers. `PATCH /api/users/:id { default_branch: "work/<username>/main" | null }` (owner) turns it on/off; any other string → `400`; on for a user whose role is not `editor` → `400` ("workspaces are for editors: an owner's changes are not reviewed, a viewer changes nothing"); a username that git can't use as a path part (`..`, ends `.lock`) → `400`. Audited as `user.workspace_on` / `user.workspace_off`. Sessions are **not** ended (the next request already reads the new value). A role change keeps the stored value; it has no effect unless the role is `editor`.
2. **Session.** `GET /api/auth/session` user gains `default_branch` — the effective workspace (`work/<username>/main` when set and the role is editor, else `null`). Principals (session and the user's tokens) carry the effective workspace (`Principal.workspace`, optional, core type additive).
3. **Opening the workspace.** `POST /api/branches/workspace` (capability `write`, main-only route, body `{}`): for a session user with a workspace, creates `work/<username>/main` from main's tip when missing (open commit: title "<display name>’s workspace", `branch_kind: work`, `opened_by` the user, `opened_by_id user:<id>`, provenance human) → `201 { name, status: "opened", … }`, or `200 { name, status: "exists" }` when it is there. Without a workspace → `404 no_workspace`; a token or agent → `403 not_your_branch`; local mode → `404 no_workspace`. Listed in `permissions.ts` and `auth/local-mode-routes.txt`.
4. **`kind: "work"` for people.** `POST /api/branches { title, purpose?, kind: "work", name?, from? }` in server mode: without a name → `work/<own username>/<slug(title)>`; a `name` must be under `work/<own username>/` (the owner: under `work/<any valid username>/`) else `400 invalid_branch` (another user's prefix by a non-owner → `403 not_your_branch`); the open commit says `branch_kind: work`. Agents → `403 not_your_branch` (unchanged rule). Local mode (no accounts) → `400 invalid_kind`. A plain branch named `work/…` or `work`, in any letter case → `400 invalid_branch` (as `ai/`, `hypo/`).
5. **Who writes on `work/<u>/…`** (spec §6, ADR-P6 decision 6): every write there — HTTP routes that change anything (capability other than read/review), MCP write and approve tools, direct and staged — is allowed only for user `<u>` (session or their own token) and an owner (role owner, session or token; local mode). Anyone else, editors with `approve` included → `403 not_your_branch`, nothing written. Enforced server-side in the branch-aware request wrapper (`app.ts`), the MCP tool wrapper (`mcp-tools/register.ts`) and `branchWriteRefusal` (operations).
6. **Discard, review request, update from main** of a `work/<u>/…` branch: user `<u>` or an owner only (`403 not_your_branch`; `approve` is not enough). `yours` in `list_branches` is true for your own `work/<you>/…` branches.
7. **Merge = review** (spec §11: "The owner reviews it as any branch"): `merge_branch` / `POST /api/branches/merge` on a `work/` branch works as for any branch (`approve`, dry run, `tip`, decisions, reasoning); user `<u>` can't merge their own workspace unless they are an owner (`403 not_your_branch`, dry runs allowed). After a merge that closed it, the next `POST /api/branches/workspace` starts a fresh `work/<u>/main` from main.
8. **Nothing reaches main unreviewed.** A workspace user (effective workspace set) cannot change main directly: on main, HTTP routes with capability `write` or `approve` → `403 workspace_only` ("Your changes go to your workspace … the owner reviews them"); MCP `approve` tools and the to-do tools (written directly) on main → `403 workspace_only`; `merge_branch` (not a dry run) and `undo_merge` → `403 workspace_only`. MCP write tools on main still **stage** proposals (reviewed) as today. Main-only branch routes (open a branch, request review, discard own branch, snapshots) are unaffected. The owner and users without a workspace are unaffected.
9. **Listing.** `GET /api/branches` / `list_branches` answer `kind: "work"` for workspaces (open commit, else the `work/` name), `yours` per AC6.
10. **Web: Users and activity.** A *Workspace* column: for editors a `Switch` ("Workspace for <username>", on = `work/<username>/main`); for owners and viewers a dash with a tooltip-free text "—". Changing it PATCHes and refreshes. Words: helper under the table "With a workspace, an editor's changes go to their own branch; you review and merge them into main." Works at 360 px (the table scrolls inside its frame, as today).
11. **Web: default view.** After the session loads, a user with `default_branch` views it whenever the URL names no branch (branch store default); the web calls `POST /api/branches/workspace` first (once per session, and again when the default workspace is gone from the branch list). Choosing *main* in the switcher navigates with `?branch=main` (push); choosing the workspace removes the parameter. In-app links keep an explicit `branch=main`. Back works (Back test). Users without a workspace: nothing changes (absent means main).
12. **Web: capabilities.** `useCan('write' | 'approve')` is false on main for a workspace user, and `write`/`approve` are false on another user's `work/` branch unless the viewer is an owner; `useCanOnMain('approve')` is false for a workspace user (History's and the review item's merge controls hidden). No dead controls.
13. **Web: words.** Banner on your workspace: "Viewing **your workspace**. Your changes stay here until they are reviewed and merged into main." with *Compare with main* on record pages (as 29.8); on someone else's: "Viewing **<title>**, a workspace. …". On main, a workspace user sees an info line "Main is read only for you; your changes go to your workspace." with *Go to your workspace*. Switcher: the workspace row reads "Your workspace" with meta "where your changes go"; a workspace pill shows `person` (icon). History lists workspaces in a *Workspaces* group (shown only when there is one; `person` tiles, title, "Workspace of <who>" · review · changes) — not under Branches. Review queue item title: the workspace title ("Untitled workspace" when none). Sentence case, no exclamation marks, names first with the branch name behind `IdCopy`.
14. **MCP instructions** (`mcp-text-format.ts`, Branches paragraph) gain: "A branch named work/<user>/… is that person's workspace: only they (and their own tokens) and the owner write on it (anyone else gets 403 not_your_branch); it is reviewed and merged into main like any branch. A person with a workspace can't change main directly: their writes there stay proposals, and approving, merging and to-dos on main are refused (403 workspace_only)." Pinned in `mcp-text-format.test.ts`. 71 tools, MCP pins unchanged.
15. **29.10 holds for workspaces** (tests, no code change expected): `syncRefs` pushes `refs/heads/work/<u>/main`; after a discard its `discarded/work/…` tag goes up and the remote branch is deleted; blob GC keeps a blob referenced only on a `work/` tip.
16. **ui-rules:** names first, IDs and branch names behind `IdCopy` (§3); URL state via navigation (push for choosing a branch, §2.3; the branch param as documented in `branch-store.ts`); 360 px; dialogs full screen below `sm`; touch ≥ 40 px; tokens and `<Icon>` only; dark mode by tokens.
17. **Tests** (spec §13 row 29.9; invented names; temp repos only):
    - core: auth store migration 3 and `default_branch` patch/validation; `openBranch` `kind: 'work'` (name, open commit, plain `work/` refused any case);
    - server: PATCH default_branch (on/off, 400s, audit), session `default_branch`; `POST /api/branches/workspace` (opened, exists, 404, 403 token, fresh after merge); `kind: work` open rules; `not_your_branch` for another editor's direct write, MCP write and discard on `work/<u>/…`, owner allowed, the user's own token allowed; workspace user refused on main (HTTP direct write, approve, merge, undo, MCP approve, MCP to-do) and MCP write on main still staged; owner reviews: merge a workspace via the merge route; list kind/yours; instructions pin;
    - core sync / audit: AC15;
    - web (Vitest + Testing Library): Users switch sends `default_branch`; branch store default + `useGoToBranch('main')` writes `branch=main`; `canOnBranch` workspace rules; banner words; switcher "Your workspace"; History Workspaces group; `reviewItemTitle` for a workspace;
    - Playwright: auth-mode e2e is not set up for sessions today (check `e2e/`); if not, the web scenario is covered by component tests and a local-mode no-regression run; record it.
18. **Docs:** spec §11 "As built (29.9)" with the decisions below, §2 row, §6 rows (`POST /api/branches/workspace`, `workspace_only`), §13 row built; epics Story 29.9 "Built" line; UX §11.10 workspaces bullet; `docs/operating/running-natively.md` / users guide paragraph.

## Tasks / Subtasks

- [x] **T1 Core** (AC1, AC2, AC4): auth store migration 3 + `UserRow`/`PublicUser`/`UserPatch` `default_branch` + validation; `Principal` `workspace?`; `openBranch` `kind: 'work'` (`WORK_PREFIX`, name rules, plain refuses `work/`); tests; `npx tsc -b`.
- [x] **T2 Server auth** (AC1, AC2): PATCH `default_branch` (role check, audit), session `default_branch`, principals carry `workspace` (session in `auth/plugin.ts`, tokens in `auth/tokens.ts`); tests.
- [x] **T3 Server branches** (AC3–AC9, AC14): `branch/workspace.ts` (helpers + refusals); `executeOpenBranch` `kind: work`; `ownsBranch`/`assertMayChangeBranch` for `work/`; `branchWriteRefusal`; guards in `app.ts` and `mcp-tools/register.ts`; merge/undo checks in `branch-merge.ts`; `POST /api/branches/workspace`; `permissions.ts`; regenerate `local-mode-routes.txt`; MCP instructions + pin; tests (new `routes/workspaces.test.ts`).
- [x] **T4 29.10 check** (AC15): `sync-refs.test.ts`, `blob-audit.test.ts`.
- [x] **T5 Web** (AC10–AC13): `api/auth.ts`, `api/branches.ts`, session → branch store default, `use-branch-navigation.ts`, `hrefWithBranch`, `use-can.ts`, `UsersPage.tsx`, `BranchBanner.tsx`, `BranchSwitcher.tsx`, `branch-words.ts`, History Workspaces group; tests.
- [x] **T6 Playwright / screenshots** (AC17): run the suite; screenshots at 390 and 1280 of the changed screens checked by hand, then deleted.
- [x] **T7 Docs** (AC18).
- [x] **T8 Full run:** `pnpm build`, `pnpm -s typecheck` (exit code), `pnpm lint` (0 errors), `npx vitest --run --maxWorkers=4`, Playwright (own server on 3997).

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor; reviewed b878627). 20 patch, 1 defer, 7 dismissed. Decisions resolved with the conservative option (owner pre-approved "apply every patch"):

- [x] [Review][Patch] The main guard for a workspace user was a denylist of `write`/`approve`; now an allowlist (read, review, `self`, export, the /mcp endpoint), so any other or later capability is refused; over MCP `write` tools still stage (except the to-dos) [packages/server/src/branch/workspace.ts:100]
- [x] [Review][Patch] Another approver could merge (and so delete) someone's workspace — decision: only the owner merges a workspace (spec §2 "delete: owner or that user", §11 "the owner reviews it"); others `403 not_your_branch`, dry runs open to all; History hides the merge [packages/server/src/routes/branch-merge.ts:97]
- [x] [Review][Patch] `Work/anna/main`, `WORK/Anna/main`, `refs/heads/work/anna/main` slipped past ownership (a case-insensitive file system resolves them to anna's ref) — `workspaceUserOf` matches any case and `refs/heads/` and lower-cases; `kind: work` names must be lower case (server and web) [packages/core/src/git/branch-open.ts:50]
- [x] [Review][Patch] A new account with a deleted person's username inherited their workspace (D8) — decision: `POST /api/users` answers `409 workspace_exists` while `work/<username>/…` branches remain [packages/server/src/auth/routes.ts:280]
- [x] [Review][Patch] A kept workspace came back silently after a role round trip, with no audit row — decision: keep the stored value (AC1; keeping is the conservative side for review) and audit `user.workspace_on`/`off` with `by: role` when a role change makes it act or stop [packages/server/src/auth/routes.ts:361]
- [x] [Review][Patch] `POST /api/branches/workspace` accepted an agent calling over a session (`x-ai-*` headers) — refused `403 not_your_branch` as tokens are (AC3) [packages/server/src/routes/branches.ts:327]
- [x] [Review][Patch] Server tests AC17 listed but missing: token 403, local mode 404 `no_workspace` and `400 invalid_kind`, `.lock` username at the route, MCP `discard_branch` of another's workspace; plus reject on main, MCP merge by another approver, the spellings, the role audit and username reuse [packages/server/src/routes/workspaces.test.ts:268]
- [x] [Review][Patch] Signing in inside the SPA (login, temporary password, setup) dropped `default_branch`, so main looked writable until a reload — `toSessionUser` carries it (editors only) [packages/web/src/auth/AuthScreens.tsx:29]
- [x] [Review][Patch] The web made the workspace the default even when opening it failed (errors swallowed, banner stuck on "a fresh one is being opened", no retry) — default only on `opened`/`exists`; otherwise main stays, the banner says why with *Try again* [packages/web/src/branch/workspace-default.ts:46]
- [x] [Review][Patch] The banner said "Your workspace was reviewed and closed" on the first open (stale list) and after a discard — the branch lists are refetched before the switch, no "gone" while opening, words "merged or discarded" [packages/web/src/features/settings/BranchBanner.tsx:43]
- [x] [Review][Patch] The owner toggling a workspace while the tab was open was never seen by the client — a `403 workspace_only` answer or `404 no_workspace` from opening re-reads the session [packages/web/src/api/client.ts:232]
- [x] [Review][Patch] `Link`/`NavLink`/`Navigate` read the default branch outside React, so hrefs went stale when it changed — they subscribe to `useDefaultBranch` [packages/web/src/ui/Link.tsx:17]
- [x] [Review][Patch] Choosing main while the workspace was still being opened was undone when it became the default (also covers the first-screen window) — main is written out (`branch=main`) while opening [packages/web/src/branch/use-branch-navigation.ts:28]
- [x] [Review][Patch] Queries that failed while the workspace was missing stayed failed after it was reopened — a reopen invalidates every query [packages/web/src/branch/workspace-default.ts:64]
- [x] [Review][Patch] The review queue offered the merge of a `work/` branch to people the server refuses — `mayMergeBranch` (owner only for workspaces) with "Only the owner reviews and merges a workspace." [packages/web/src/features/review-queue/BranchReviewView.tsx:66]
- [x] [Review][Patch] No Back test for the default-branch URL meaning (AC11, ui-rules §2.7) — Vitest: choose main, Back returns to the workspace [packages/web/src/features/history/workspaces-review.test.tsx:160]
- [x] [Review][Patch] Users helper text differed from AC10 — now the AC's words [packages/web/src/features/account/UsersPage.tsx:224]
- [x] [Review][Patch] The Workspace `Switch` hit area was 38 px (ui-rules §4.5) — 40 × 40 px, track unchanged [packages/web/src/features/account/UsersPage.tsx:193]
- [x] [Review][Patch] Someone else's workspace showed its raw branch name in the switcher (AC13) — pill and menu row use its title ("Untitled workspace" when none) [packages/web/src/shell/BranchSwitcher.tsx:97]
- [x] [Review][Patch] `auth.db` migration 3 is one-way: an older build refuses the newer schema — rollback note in the operating guide [packages/core/src/auth/store.ts:200]
- [x] [Review][Defer] The Users table stays a wide table below `sm` (ui-rules §4.4), now one column wider [packages/web/src/features/account/UsersPage.tsx:141] — deferred, pre-existing
- Dismissed: main-only routes skipping the wrapper (checked: no revert route; snapshots are tags; every branch route checks in its executor); MCP reject on main (capability `approve`, refused; now tested); `usernameFitsRef` and a leading `.` (`USERNAME_RE` starts with `[a-z0-9]`, one path part); MCP principal captured at connect (resolved per HTTP request); a URL without `branch` means the workspace for its user (AC11/D2 as specified — left for the owner); pre-29.9 plain `work/…` branches change owner by name (fails closed, the owner keeps every right); "Workspace of <username>" (AC13's words; the title carries the display name).

## Dev Notes

### Guardrails

- **Nothing reaches main unreviewed:** a workspace → main goes only through the 29.6 merge (dry run, `tip`, decisions, reasoning) by someone else or the owner. Server-side enforcement, never only hidden buttons.
- **Permissions on workspaces are enforced server-side** in all three write paths: the HTTP branch wrapper (`app.ts`, where `read_only_ref` is decided), the MCP tool wrapper (`mcp-tools/register.ts`), and `branchWriteRefusal` (operations registry: `operations/execute.ts`, `routes/write-route-helper.ts`).
- **Never run git against the owner's data repo or a real remote.** Temp repos (`git/test-repo.ts`, the server test harnesses in `routes/hypotheses.test.ts`, `routes/branch-work.test.ts`).
- **Privacy (NFR21):** branch names, titles and usernames in branch names are free text: log counts and worktree keys only. Invented names (Anna Keller, Hartmut).
- **auth.db change additive** (numbered migration 3, never edit 1–2), no `default` on the new column. No new dependency. No new MCP tool (71). `_bmad/` untouched.
- **Node 24**; `cd packages/core && npx tsc -b` after core changes; `pnpm -s typecheck` judged by exit code. **Don't touch port 3000** or the owner's watchers; Playwright on 3997 after `npx vite build`.

### What exists today (dev at 175e47a)

- `core/src/auth/store.ts`: `users` table (migration 1), `login_failures` (2); `UserRow`, `PublicUser`, `UserPatch`, `updateUser` (transaction, last-owner guard), `toPublic`.
- `core/src/access/principal.ts`: `Principal` (`local`, `user`, `token` with `UserIdentityFields`, `share`). Built per request in `server/src/auth/plugin.ts` (session) and `server/src/auth/tokens.ts` `tokenPrincipal` (also used by `/mcp`).
- `server/src/auth/routes.ts`: `GET /api/auth/session` (user id, username, display_name, role, must_change_password), `PATCH /api/users/:id` (display_name, role, email, commit_email, status; audit; sessions ended on role/status change).
- `server/src/auth/permissions.ts`: editors hold `write` **and `approve`** — so without AC8 a workspace editor could approve proposals or merge their own branch into main.
- `core/src/git/branch-open.ts`: `openBranch` kinds `ai | hypo | plain`; `kindOfName` already maps `work/` → `work`; plain names refuse `ai/`, `hypo/` (any case).
- `server/src/routes/branches.ts`: `executeOpenBranch` (people: plain/hypo; `work` → `400 invalid_kind`), `ownsBranch` (by `opened_by_id`), `assertMayChangeBranch` (own or `approve`), `branchWriteRefusal` (only `ai/`), `listBranches` (`yours`).
- `server/src/app.ts`: branch-aware wrapper acquires the branch, refuses non-read caps on read-only refs; main-only routes by `MAIN_ONLY` regex (`/api/branches…`, auth, users, settings, snapshots …) skip it.
- `server/src/mcp-tools/register.ts`: the tool wrapper with the same read-only check; `MAIN_ONLY_TOOLS`.
- `server/src/routes/branch-merge.ts`: `executeMergeBranch`, `executeUpdateBranch` (`assertMayChangeBranch`), `executeUndoMerge`.
- 29.10: `syncRefs` pushes every non-reserved `refs/heads/*`; GC reads every branch tip. `work/` is neither reserved nor special.
- Web: `branch/branch-store.ts` (viewed branch from the URL, absent = main; `withBranchParam` for server URLs, `hrefWithBranch` for in-app links), `branch/use-branch-navigation.ts` (`useGoToBranch`: main deletes the param), `auth/session-store.ts`, `auth/use-can.ts` (`canOnBranch`, `useCanOnMain`), `features/account/UsersPage.tsx` (users table), `shell/BranchSwitcher.tsx`, `features/settings/BranchBanner.tsx`, `branch/branch-words.ts`, `features/history/HistoryPage.tsx` (Branches, Hypotheses groups).

### Design decisions (for the unattended build; the owner checks them)

- **D1 — Stored in `auth.db`, value fixed.** `users.default_branch` is `null` or `work/<username>/main` (spec §11's only case). Only editors get one: an owner's changes aren't reviewed, a viewer changes nothing. The value survives role changes but only acts for editors.
- **D2 — Routing in the browser, not a silent server reroute.** The web views the workspace when the URL names no branch; the server still treats "no branch" as main. A silent server reroute would make the web show "main" while reading the workspace and break per-branch query keys and live events.
- **D3 — Main is closed to a workspace user's direct changes (server-enforced).** Spec: "goes to work/<user>/main unless they pick another branch". Taken as: they may pick and write any branch they may write (their workspace, a hypothesis or plain branch they open), but nothing of theirs reaches main except through someone else's review: direct writes, approvals, to-dos, merges and undos on main answer `403 workspace_only`. MCP writes on main still stage (proposals are reviewed). Without this an editor (who holds `approve`) could bypass the review the owner asked for.
- **D4 — `work/` ownership by username in the name**, as `ai/<principal>/` is decided by name (cheap, per write): `work/<username>/…` belongs to that account (session or its own tokens). The owner (role owner, or local mode) may write, discard, review and update it; `approve` alone isn't enough (spec §6). Merge stays `approve` ("reviewed like any branch"), but not by the workspace's own user unless they are an owner.
- **D5 — Opening.** `kind: work` for people in server mode: own prefix; the owner may open under any valid username. Agents don't open workspaces (29.5 rule). Plain names under `work/` are refused in any letter case (as 29.8 did for `hypo/`).
- **D6 — The default workspace is opened by its user** (`POST /api/branches/workspace`, called by the web after sign-in), so `opened_by` is the user and the owner sees it in History once the user has signed in. After a merge that closed it, the next call starts a fresh one from main (instead of keeping and updating the old one).
- **D7 — Usernames git can't use as a path part** (`..`, ending `.lock`) can't get a workspace (`400`); usernames are otherwise used verbatim (they are already lower case `[a-z0-9._-]`), so two users never share a prefix.
- **Known limit (D8):** a deleted account's `work/<username>/…` branches would belong to a new account given the same username. The owner should discard or merge a deleted user's workspaces first (recorded in the docs).

### Previous story intelligence

- 29.5: `actingIsAgent` (token or `x-ai-*` headers); agents open only `ai/`; `branchProblemDetails` maps `not_your_branch` to 403 (BranchError status 409 is ignored for that code); ownership by `opened_by_id`; discard/review = own with `write`, else `approve`.
- 29.6: merge requires a dry run's `tip`; `keep_branch` false deletes the branch after a `merged/` tag.
- 29.7: review item `/review-queue/branch?name=`; `reviewItemTitle` is the one source of item words; `useCanOnMain` for merge controls.
- 29.8: plain names refuse `ai/`/`hypo/` in any case and the bare names (git D/F clash); History has a Hypotheses group; banner names branches by title, IDs behind `IdCopy`; a branch gone from the list says so.
- 29.10: every non-reserved branch is pushed; GC reads every branch tip. Known flake: `blob-maintenance.test.ts` "the delete waits for an upload holding the gate".
- Verification at 29.8 review: vitest 459 files / 4254 tests passed; Playwright 189 passed / 3 skipped; lint 4 pre-existing warnings.

### Project Structure Notes

- New: `packages/server/src/branch/workspace.ts`, `packages/server/src/routes/workspaces.test.ts`.
- Changed: core `auth/store.ts`, `access/principal.ts`, `git/branch-open.ts` (+ tests); server `auth/routes.ts`, `auth/plugin.ts`, `auth/tokens.ts`, `routes/branches.ts`, `routes/branch-merge.ts`, `app.ts`, `mcp-tools/register.ts`, `auth/permissions.ts`, `auth/local-mode-routes.txt`, `mcp-text-format.ts` (+ tests); web `api/auth.ts`, `api/branches.ts`, `auth/session-store.ts`, `auth/use-can.ts`, `branch/branch-store.ts`, `branch/use-branch-navigation.ts`, `branch/branch-words.ts`, `features/account/UsersPage.tsx`, `features/settings/BranchBanner.tsx`, `shell/BranchSwitcher.tsx`, `features/history/HistoryPage.tsx` (+ tests); docs.

### References

- docs/design/git-refs-spec.md §2, §3, §4 as built, §6, §9 as built, §10 as built, §11 (+ as built 29.7, 29.8), §13.
- _bmad-output/planning-artifacts/architecture.md ADR-P6 decisions 3, 6, 13, 14; epics.md Story 29.9.
- _bmad-output/planning-artifacts/ux-design-specification.md §11.10; docs/ui/ui-rules.md; docs/ui/patterns.md §2, §6, §7.
- _bmad-output/project-context.md (refs, routing rule, privacy).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

### Completion Notes List

- 2027-01-01: Ultimate context engine analysis completed - comprehensive developer guide created.
- Mockup step skipped: owner authorised the unattended Epic 29 build (2026-12-31); UI follows docs/ui/patterns.md.
- Built D1–D8 as written. Core: auth.db migration 3 (`users.default_branch`, nullable, no default), store validation (value must be `work/<username>/main`, editors only, username must fit a ref), `effectiveWorkspace`, `workspaceBranchName`, `usernameFitsRef`; `openBranch` `kind: 'work'`, `WORK_PREFIX`/`workspaceUserOf`; plain names under `work/` and the bare `work` refused in any case.
- Server: principals (session and tokens) carry `workspace`; PATCH `/api/users/:id` takes `default_branch` (audited `user.workspace_on`/`off`, sessions kept); session user has `default_branch`. `branch/workspace.ts` holds the refusals, called from the route wrapper (`app.ts`), the MCP tool wrapper (`register.ts`), `branchWriteRefusal`, and merge/undo (`branch-merge.ts`). `POST /api/branches/workspace` (write, people only, 201/200/404 `no_workspace`). `permissions.ts`, `local-mode-routes.txt` regenerated (one line added); no new MCP tool (71, pins unchanged); MCP instructions gained one paragraph (pinned).
- Web: the branch store has a default branch (`setDefault`); `workspace-default.ts` follows the session (opens the workspace, then makes it the default; back to main on sign-out; reopens after a merge closes it). Links and `goTo` drop `branch` for the default and write `branch=main` explicitly when a workspace is the default. `canOnBranch`/`useCanOnMain` mirror the server rules. Users table: *Workspace* switch for editors (table scrolls in its frame on phones). Banner, switcher, History *Workspaces* group, branch page (no merge for its own user; discard by its user or the owner), review title, whose-line.
- Decision while building: a workspace user may still create snapshots and plain branches/hypotheses (snapshot routes are main-only routes outside the workspace guard; snapshots are tags and change no data on main). Recorded for the owner.
- Decision while building: the test-only plain branch titled "Work" in `branch-open.test.ts` was renamed "Arbeit" (the name `work` is now reserved).
- Screenshots at 390 and 1280 (own auth-mode server on 3997 with a scratch repo and invented users): Users, your workspace (banner, pill), main as a workspace user, History, the owner on a workspace page. No page-level horizontal scroll. Screenshots, scratch repo and script deleted.
- Verification: `pnpm build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 461 files passed, 2 skipped / 4275 tests passed, 34 skipped; Playwright 189 passed, 3 skipped.
- Code review 2027-01-01 (deviations): a workspace is merged by an owner only (D4 said `approve`; AC7 "works as for any branch" narrowed); MCP instructions now say "only the owner reviews and merges it into main" instead of AC14's "it is reviewed and merged into main like any branch" (pin updated); `POST /api/users` refuses a username with leftover workspaces (`409 workspace_exists`, replaces the D8 known limit); a role change that makes a kept workspace act or stop is audited; a workspace user on main is refused every capability except read, review, `self`, export and the /mcp endpoint (AC8 named write and approve); `kind: work` names must be lower case; the web keeps main as the default until the workspace is open, shows why it couldn't be opened with *Try again*, and the banner says "merged or discarded" instead of "reviewed and closed"; workspace ownership matches any letter case.
- Code review verification: `pnpm build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 462 files passed, 2 skipped / 4296 tests passed, 34 skipped; Playwright 189 passed, 3 skipped.

### File List

- `_bmad-output/implementation-artifacts/29-9-per-person-workspaces.md` (new)
- `_bmad-output/implementation-artifacts/sprint-status.yaml`
- `_bmad-output/planning-artifacts/epics.md`
- `_bmad-output/planning-artifacts/ux-design-specification.md`
- `docs/design/git-refs-spec.md`
- `docs/operating/running-natively.md`
- `packages/core/src/access/principal.ts`
- `packages/core/src/auth/store.ts`
- `packages/core/src/auth/auth.test.ts`
- `packages/core/src/git/branch-open.ts`
- `packages/core/src/git/branch-open.test.ts`
- `packages/core/src/git/index.ts`
- `packages/core/src/git/sync-refs.test.ts`
- `packages/server/src/app.ts`
- `packages/server/src/attachments/blob-audit.test.ts`
- `packages/server/src/auth/local-mode-routes.txt`
- `packages/server/src/auth/permissions.ts`
- `packages/server/src/auth/plugin.ts`
- `packages/server/src/auth/routes.ts`
- `packages/server/src/auth/tokens.ts`
- `packages/server/src/branch/workspace.ts` (new)
- `packages/server/src/mcp-text-format.ts`
- `packages/server/src/mcp-text-format.test.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/routes/branch-merge.ts`
- `packages/server/src/routes/branches.ts`
- `packages/server/src/routes/hypotheses.test.ts`
- `packages/server/src/routes/workspaces.test.ts` (new)
- `packages/web/src/api/auth.ts`
- `packages/web/src/api/branches.ts`
- `packages/web/src/auth/use-can.ts`
- `packages/web/src/branch/branch-store.ts`
- `packages/web/src/branch/branch-words.ts`
- `packages/web/src/branch/use-branch-navigation.ts`
- `packages/web/src/branch/workspace-default.ts` (new)
- `packages/web/src/features/account/UsersPage.tsx`
- `packages/web/src/features/history/HistoryPage.tsx`
- `packages/web/src/features/history/workspaces.test.tsx` (new)
- `packages/web/src/features/settings/BranchBanner.tsx`
- `packages/web/src/main.tsx`
- `packages/web/src/shell/BranchSwitcher.tsx`
- `packages/web/src/ui/Link.tsx`
- `packages/web/src/api/client.ts` (review)
- `packages/web/src/auth/AuthScreens.tsx` (review)
- `packages/web/src/features/review-queue/BranchReviewView.tsx` (review)
- `packages/web/src/features/history/workspaces-review.test.tsx` (new, review)
- `_bmad-output/implementation-artifacts/deferred-work.md` (review)

## Change Log

- 2027-01-01: Story 29.9 built (unattended): per-user `default_branch`, `work/<user>/…` ownership, `workspace_only` on main, `POST /api/branches/workspace`, web default view and words, docs. Status → review.
- 2027-01-01: Code review: 20 patches applied, 1 deferred, 7 dismissed. Status → done.
