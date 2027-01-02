# Git refs, branches and merge spec (ADR-P6, Epic 29)

Status: Accepted with ADR-P6 (2026-12-31, Story 29.1). This is the contract Stories 29.2–29.10 are built from. Where it and the code disagree, fix one of them on purpose and note it here.

## 1. Scope and terms

In scope: snapshots, branches other than main, an agent's work on a branch, the per-entity diff, merging into main, one review surface for proposals and branches, hypotheses, workspaces, and the push, export and GC rules for refs. Out of scope: remote branches written by two copies at once, and merging between two non-main branches.

Terms:
- **main:** `refs/heads/main`, the research. The data repo checkout (`dataRepoRoot`) is always on it.
- **branch:** any other `refs/heads/*` ref.
- **snapshot:** an annotated tag `refs/tags/snap/<slug>`.
- **branch context:** a `BranchContext` (`core/src/git/branch-context.ts`: `ref`, `name`, `root`, `mainRoot`, `stateFolder`, `index`, `readOnly`, `isMain`), which every request resolves (§3). For main, `root` is the checkout itself and `isMain` is true; `ctx.main` holds main's handles.
- **worktree:** a git worktree of one branch or snapshot under `stateDir/worktrees/<key>/tree`.
- **principal:** the acting user, or the token name for an agent (ADR-P4).
- **merge base:** `git merge-base main <branch>`.

## 2. Ref table

| Ref | Purpose | Create | Move | Delete | Pushed (§10) | Export | Lifetime |
|---|---|---|---|---|---|---|---|
| `refs/heads/main` | research | — | every write | never | yes, as today | yes | permanent |
| `refs/heads/ai/<principal>/<slug>` | an agent's branch | `open_branch` (`write`); an agent only under its own principal | writes, `update_branch_from_main` | discard or merge | yes, force-with-lease | yes | until merged or discarded |
| `refs/heads/hypo/<slug>` | hypothesis (§11) | `write`, a person only (29.8: agents work on it but don't open one, §11 as built) | as above | discard, or merge with "keep open" off | yes | yes | until promoted or abandoned |
| `refs/heads/work/<user>/<slug>` | workspace (§11) | that user, or the owner (29.9: `kind: work`, people in server mode only; the default one by `POST /api/branches/workspace`) | that user only (owner may) | owner, or that user | yes | yes | while in use (29.9: the default one is opened again from main after a merge closed it) |
| `refs/heads/<name>` | user-named branch (31.2) | `write` | writes | discard or merge | yes | yes | until merged or discarded |
| `refs/tags/snap/<slug>` | snapshot | `create_snapshot` (`write`) | **never** | owner only | yes | yes | permanent |
| `refs/tags/discarded/<branch>/<time>` | discarded tip | the app, on discard | never | owner only (Settings, later) | yes | yes | permanent |
| `refs/tags/merged/<branch>/<time>` | merged tip | the app, on merge | never | owner only (later) | yes | yes | permanent |
| `refs/ancestry-setup/probe-*` | 28.5 write test | setup check | — | same operation | pushed and deleted at once | no | seconds |

Rules:
- **Names:** `git check-ref-format --branch` plus `validBranchName` (`core/src/git/branches.ts`, rules in `core/src/git/ref-names.ts`): at most 100 characters in total for a new name, no leading `-`, no whitespace. (Specs name files and functions, not line numbers.)
  - `<slug>` is lower case `[a-z0-9-]`, 1–60 characters, made from the title.
  - `<principal>` is the token name or username, slugged the same way.
  - `<time>` is ISO UTC with `:` and `.` replaced by `-` (as 31.2 does).
- **Clashes:** git can't hold `a/b` and `a/b/c` at once. A new name that clashes with an existing ref answers `409 branch_exists`.
- **Reserved:** `main`, and any name starting with `snap/`, `discarded/` or `merged/`, is refused as a branch name. Tags under `snap/` are created only through `create_snapshot`.
- **Privacy:** ref names are free text. Logs carry the worktree `<key>`, never the name (NFR21).
- **Migration (29.4):** at start, every `refs/discarded/<b>/<t>` is moved to `refs/tags/discarded/<b>/<t>` (a lightweight tag on the same commit), then the old ref is deleted. Logged as a count.

## 3. Branch model

- **The checkout:** `dataRepoRoot` stays on main.
  - **Upgrade from 31.2:** at start, if HEAD is not `refs/heads/main`:
    - a clean tree is checked out to main, and the log says the old branch can be opened from the switcher;
    - otherwise the start refuses, with 31.2's "uncommitted changes" message;
    - a detached HEAD is refused the same way.
- **Opening a branch or snapshot** (as built: `BranchPool.open(name)` / `acquire(name)` in `core/src/git/branch-context.ts`, which the server calls through `acquireBranch` in `branch/acting-branch.ts`; the plan called it `openBranchContext(ref)`):
  1. `key` = the first 12 hex characters of sha256(ref name). Folder `stateDir/worktrees/<key>/`.
  2. If the worktree folder is missing: `git worktree add <folder>/tree <branch>`, or `--detach <tag>` for a snapshot. `git worktree prune` runs first.
  3. If `<folder>/index.db` is missing, seed it:
     - `VACUUM INTO` from main's `index.db` while holding main's write lock for the copy only;
     - write main's `index-head` as the worktree's `index-head`.
  4. Catch up: `refreshIndexForPaths(changedPaths(index-head → worktree HEAD))` and `writeIndexHead`. More than 2,000 paths means a full rebuild, as today.
  5. Register the context in the pool. Return it.
- **Pool:** `max_open_branches` (setting, default 8, range 1–32) and `branch_idle_minutes` (default 30).
  - **What it tracks:** open contexts, each with its last-use time, open batches and a running merge.
  - **At the limit:** opening one more closes the least recently used idle context. If none is idle: `503 branch_pool_full`.
  - **Closing:** `git worktree remove --force` after checking the worktree is clean. A dirty worktree is never removed; it is logged and kept. The index files stay.
  - A snapshot context is closed first when space is needed.
- **Write lock:** `withRepoWriteLock(root, …)` keyed by the worktree root, as now. A merge takes main's lock, then the branch's lock (fixed order). `update_branch_from_main` takes the branch's lock only, and reads main through git objects.
- **Read-only contexts (snapshots):** every write answers `409 read_only_ref`.
- **Server resolver:** the request's branch comes from `X-Rootline-Branch` or `?branch=` (HTTP, `requestedBranch`) or the `branch` argument (MCP). Omitted or empty means main.
  - **Errors:** an unknown ref answers `404 branch_not_found`; a name that fails the rules answers `400 invalid_branch`.
  - **Permissions:** §6 (decided by `server/src/auth/branch-write-policy.ts`).
  - **As built (29.4):** there is no `resolveBranchContext`. The app.ts wrapper (and the MCP dispatcher) acquire the branch from the pool (`acquireBranch`) and run the handler inside it with AsyncLocalStorage (`server/src/branch/acting-branch.ts`: `runInBranch`, `actingBranch`, `actingBranchOf`). `ctx.dataRepoRoot` and `ctx.index` are accessors (`installBranchAccessors`) that return the **acting** branch's worktree and index, so handlers keep using them and act on the request's branch.
  - Background work (sync, GC, backfills, catch-up at start) runs on main explicitly: `runInMain(...)` or `ctx.main` (`MainHandles`: main's root, index and state folder).

## 4. Routing rule

| Caller | Context | Operation | Result |
|---|---|---|---|
| web (`direct_execute: true`) | main or a branch the user may write | any `allowDirect` write | applied at once |
| personal token (`direct_execute: true`, Story 35.2) | main | any `allowDirect` write | applied at once only with `approve`; with `write` alone **staged**; recorded as the token (IA spec §6.7) |
| MCP | main | any write tool | **staged**, as today |
| MCP | a branch the principal may write | any write tool | **applied at once**; the response says `status: "applied"` and names the branch |
| any | snapshot | any write | `409 read_only_ref` |
| any | a branch | `approve_staged_write` / `reject_staged_write` for a proposal already on that branch (from 31.2) | allowed |
| any | a branch | a new staged proposal | not possible: writes there apply |
| any | a branch with pending proposals | `merge_branch` | `409 branch_has_pending_proposals` |

- **Provenance** on applied branch writes is the same envelope as staged ones (`model`, `version`, `prompt_template_id`; fail closed).
- `start_batch { branch? }`: a batch on a branch commits on flush (Story 7.2's buffer) and pins the context open until `end_batch`.
- **`processed_requests`:** one table, in main's index, gains `branch TEXT NOT NULL DEFAULT 'main'`. A replay with the same `request_id` on another branch answers `409 request_id_reused`.
- **MCP instructions** (`server/src/mcp-text-format.ts`) gain: "For bulk or coherent work (an import, a family line, more than about 20 writes), open a branch first (`open_branch`), pass `branch` on every call, and call `request_branch_review` when done."

**As built (29.5):**

- **Routing:** on a branch every write applies at once, over MCP and over HTTP alike (an agent token's call, or the web's `human-ui` shim without `direct_execute`, which is recorded as the person). The response is `{ request_id, status: "applied", branch, target_entity?, <new ids> }`. The `existing` check runs as for a direct write (`unchanged` / `exists`, never `already_proposed`). On main nothing changed: MCP writes are staged.
  - *Review 29.5:* `human-ui` stands for the person only on the web app's HTTP calls with a session; an MCP caller or a token sending it is recorded as the agent. A retry whose `request_id` is already in the ledger answers from it before `existing` (the first result, or 409). "A branch the principal may write": another principal's `ai/…` branch needs `approve` (`403 not_your_branch`, decided by the `ai/<principal>/` prefix), for MCP, HTTP and direct writes; other branches stay writable with `write` (`work/` follows in 29.9). A batch whose row is in main's index takes no writes on a branch (`409`).
- **Batches (deviation from "commits on flush"):** an applied write in a batch commits at once, one commit per write with its own provenance and `batch_id:` line; the batch still pins the branch open until `end_batch` and counts its writes. Buffering applied writes until flush would leave changed files uncommitted in the worktree after a crash (and a dirty worktree is never removed), and would merge several provenance envelopes into one commit.
- **Retry ledger:** `processed_requests.branch` (additive migration on start). A branch context's ledger calls go to main's index (`useLedger` when the context opens), so there is one ledger. A `request_id` used on another branch, or on main, answers `409 request_id_reused` (HTTP and MCP); the same id and arguments on the same branch answer the first result.
  - *As built (35.4):* a direct write on main (`direct_execute`) records `{ mode: 'direct', operation, fingerprint, answer }`; a retry answers that first answer (the first call's ids) before `existing` runs. A retry whose write mode changed since the first call (a token gained or lost `approve`, a workspace was turned on or off) is `409 request_mode_changed`: first staged → nothing was applied (see the Review queue); first direct → the change is made, the retry would only be a proposal. Other arguments, another operation, or a row without the direct marker (another kind of write, or a direct write from before 35.4) → `409 request_id_reused`.
    - *Review 35.4:* the row names its principal (the account: a user and its tokens are one); another principal's id is `409 request_id_reused` without naming the first operation, and nothing is replayed to them. A staged first call is recognised by its ledger row too (it keeps answering `request_mode_changed` after the proposal was approved or rejected), and only for the same operation and arguments (else `request_id_reused`). Direct calls with one id run one after the other in the process, so a retry sent during the first call answers its result instead of `existing`'s `unchanged`. On a branch, direct and staged-form calls are one family (both apply): a retry that switches between them answers the first call's ids. The staged path checks the mode before `validateAsync`.
  - *Review 29.5:* a request id is claimed per branch while its transaction runs (two branches can't apply one id at once), a row is never overwritten by another branch, a branch's own rows from before 29.5 still answer retries there, and a discarded branch's rows are deleted (a new branch may reuse the name).
- **Names:** an agent's branch is `ai/<principal>/<slug(title)>`, where `<principal>` is the slug of the token's name, the user's name, or `owner` in local mode (`agent` if that slug is empty). An agent is any MCP caller, or an HTTP call with a personal token or with agent `x-ai-*` headers (review 29.5: the headers count in local mode too); it can't give a `name` or another `kind` (`403 not_your_branch`). People open `kind: plain` or, since 29.8, `kind: hypo` (`work` comes with 29.9: `400 invalid_kind`), with a `name` or a slug of the title; `ai/…` names are refused for plain branches, and since 29.8 `hypo/…` names too, in any letter case, and the bare names `ai` and `hypo` (`400 invalid_branch`; see §11 as built 29.8). `from` is main or `snap/<slug>`.
- **Repeats:** `open_branch` with a title whose branch exists and was opened by the same principal with the same title answers `200 status: exists`; otherwise `409 branch_exists`. *Review 29.5:* "the same principal" compares `opened_by_id`; a repeat that asks for another starting snapshot is `409 branch_exists`. A title the slug can't spell (Cyrillic, CJK) gets `branch-<8 hex>`; a title with no letters or digits is `400 invalid_title` for every kind, also with a `name`. `open_branch` refuses a `branch` argument naming another branch (`400 invalid_branch`: use `from`).
- **Routes (deviation):** the routes take the name in the body, as 29.4's discard did: `POST /api/branches/review { name, summary }`, `POST /api/branches/discard { name, reasoning }`. `request_branch_review` over MCP takes `name`, or the `branch` it is called on. `open_branch`, `request_branch_review`, `discard_branch` and `list_branches` are main-only tools (they name refs themselves).
- **Discard and review:** `write` on your own branch, `approve` for anyone's; otherwise `403 not_your_branch`. Local mode may do both. *Review 29.5:* "your own" is decided by the open commit's `opened_by_id` (`token:<id>`, `user:<id>` or `owner`, a line after `opened_by`), so look-alike names never share ownership; an open commit without it compares `opened_by`; a branch with no open commit is yours under your `ai/<principal>/`. `list_branches` gives `yours` per branch, and the web offers Discard from it. A token's open and review commits carry its `Via-Token:` trailer. A repeated review request with the same summary while nothing changed adds no second commit.
- **Every HTTP branch creation** makes the open commit, also when only a `name` is given (the title is then the name).
- **`ahead`** counts commits after main leaving out the open and review commits (by subject; review 29.5), so a new branch shows no changes of its own. `list_branches` also gives `title`, `purpose`, `kind`, `opened_by` (from the open commit; null for older branches, whose kind comes from the name), `review { requested, summary, by, at }` (the latest review commit; `requested` is false once a write followed it) and `pending_proposals`.
- **Pending proposals** on a branch (from 29.4) are counted from git (staging files added since the merge base), so a closed branch needs no index; they stay decidable there, and `assertNoPendingProposals` (`409 branch_has_pending_proposals`) is ready for `merge_branch` (29.6).
- **Web:** History shows a branch by its title (the name behind a copy button only, not as text: UI rule 3.7), "Claude's branch" for an agent's (from `opened_by`), the purpose as its lead paragraph, a "Review requested" note with the summary, and how many proposals still wait. Discard is offered with approve, or with write on your own branch.

**As built (35.3, one branch-write policy):**

- **One function decides** (`decideBranchWrite`, `server/src/auth/branch-write-policy.ts`): the app.ts route wrapper asks it once for every route that changes something on the request's ref (registry writes, to-dos, saved views, smart groups, record deletes, approvals, payload edits, uploads, batches, export), the MCP dispatcher once for every such tool, and the branch routes and tools that name a branch (discard, review, update, merge, undo) through `branchActionRefusal`. The write routes read its answer (`request.writeDecision`) to apply a `direct_execute` call at once or stage it. Its table lists every route and tool that isn't a read (`ref`, `named` or `app`); the server refuses to start with one missing, and `mcpToolGate` refuses unknown tool names (`not allowed: unknown tool`).
- **`ai/` ownership by id, for every route:** a write, approval or delete on an `ai/…` branch needs its opener (`opened_by_id`; `opened_by` only for an open commit without it; the `ai/<principal>/` prefix only without an open commit) or `approve` without a workspace; before 35.3 the direct routes skipped the check and the registry writes compared the token's *name* prefix, so two tokens called "Claude" shared branches.
- **A workspace user's `approve` is no override:** discard, update and review of someone else's branch, and writes on someone else's `ai/` branch, answer `403 not_your_branch` for them (they still write plain and `hypo/` branches, 29.9 D3).
- **Main for a workspace user, HTTP as MCP:** calls with a staged form are staged over HTTP too (they were `403 workspace_only`); export stays open; uploads and batches stay open over MCP and stay `403 workspace_only` over HTTP, as 29.9's allowlist had them (code review 35.3); a session's `direct_execute` stays `403 workspace_only`; a token's `direct_execute` is staged.
- **Fail closed (code review 35.3):** an `ai/` branch whose open commit can't be read is nobody's (the override still applies; the failed read is not kept); a route's entry must have the right kind at startup (`ref` exactly for routes on the request's ref, a `DELETE` with `write` is a record delete unless it deletes a list), a route with several methods must agree on one entry, and an action needs its own capability as well as the route's. The web hides changes on someone else's `ai/` branch from the branch list's `yours`.
- **Attribution:** a token's proposals, branch writes and ref changes (snapshots, open, merge, update, undo) with no AI envelope or the `human-ui` shim record its `personal-token` provenance (IA spec §6.7).

## 5. Index, live events and caches

- Each context's `index.db` uses the same `schema.sql`. `batches` rows are per context.
- **Live events:** every `notifyCommitted` event and SSE message gains `branch` (the ref's short name).
  - The web keys its queries by branch and refetches only matching ones.
  - A `branch-switch` event is retired; the web changes keys locally.
- **Shared across contexts:** the blob cache, the outbox, thumbnails (content-addressed), auth, settings and share links.
- **Per context:** the index, batches, staging rows (main, plus any existing branch proposals) and `index-head`.

## 6. API and MCP

All errors are Problem Details. Capabilities refer to `server/src/auth/permissions.ts`.

| Operation (HTTP / MCP) | Arguments | Capability | Notes |
|---|---|---|---|
| `GET /api/branches` / `list_branches` | `review_requested?` (29.7: `true` lists the branches waiting for review) | `read` | name, kind (`ai`, `hypo`, `work`, `plain`), title and purpose (§11), opened_by, ahead/behind main, review requested, open now |
| `POST /api/branches` / `open_branch` | `title`, `purpose?`, `kind?`, `from?` (main or a snapshot) | `write` | creates the ref and the open commit (§11); agents get `ai/<principal>/<slug>` |
| `POST /api/branches/:name/discard` / `discard_branch` | `reasoning` | `write` on your own branch, `approve` otherwise | tags the tip `discarded/…`, deletes the branch, closes the context |
| `POST /api/branches/:name/review` / `request_branch_review` | `summary` | `write` | adds a `review_requested:` commit line (an empty commit) |
| `GET /api/branches/changes?name=` / `get_branch_changes` | `name` (a branch, not main, a tag or a SHA), `types?` (comma list; an array over MCP), `cursor?`, `limit?` (≤ 200) | `read` | §8 summary and page against the merge base |
| `GET /api/diff` / `diff_entity` | `id`, `from`, `to` (refs or SHAs) | `read` | §8 for one entity |
| `GET /api/branches/merge-plan?name=` (review 29.7) | `name` | `read` | the dry run's plan, for the review item read only |
| `POST /api/branches/merge` / `merge_branch` | `name`, `decisions[] { id, decision, reasoning?, resolutions? }` or `all: approve`, `reasoning`, `keep_branch?`, `dry_run?`, `tip` (required unless `dry_run`), `main?` | `approve` | §9 (as built 29.6: name in the body, `dry_run` answers the plan, `tip` refuses a moved branch with `409 branch_moved` and is required (`400 tip_required`), `main` refuses a main whose new commits touch a record of the plan with `409 main_moved`) |
| `POST /api/branches/update` / `update_branch_from_main` | `name`, `resolutions?` (id → path → side), `dry_run?`, `tip?`, `main?` (review 35.9: the dry run's tips; a moved branch or main is `409 branch_moved` / `main_moved`) | `write` on your own branch, `approve` otherwise | §9 |
| `POST /api/branches/undo-merge` / `undo_merge` | `commit`, `id?`, `reasoning` | `approve` | §9.7 (added in 29.6) |
| `GET /api/branches/merges?limit=` / `list_merges` | `limit?` (≤ 50) | `read` | merges on main's first-parent line, with names and undone ids (added in 29.6) |
| `GET /api/snapshots` / `list_snapshots` | — | `read` | |
| `POST /api/snapshots` / `create_snapshot` | `title`, `reasoning`, `at?` (ref, default main) | `write` | §7 |
| `DELETE /api/snapshots/:slug` | — | `settings` (owner) | web only (no deletes over MCP) |
| `GET /api/branches/discarded?kind=&limit=&tag=` (29.8) | `kind?` (`ai`, `hypo`, `work`, `plain`), `limit?` (1–200, default 50), `tag?` (one `discarded/…` tag; review 29.8) | `read` | HTTP only: discarded tips (`discarded/…` tags), newest first, with branch, title, kind, reasoning, who and when, and `promoted_before` (review 29.8) |

- **Branch selection:** every existing route accepts `X-Rootline-Branch`, and every existing MCP tool gains an optional `branch` string.
- **31.2's routes:** `POST /api/branches/switch` is removed. `POST /api/branches/reset` becomes `discard`.
| `POST /api/branches/workspace` (29.9) | — | `write` | HTTP only, people only (a token, or an agent over a session with `x-ai-*` headers, gets 403): opens the caller's workspace `work/<username>/main` if it is missing (201 `opened`, 200 `exists`); 404 `no_workspace` when the owner hasn't turned one on |

- **Writing to another user's `work/` branch:** `403 not_your_branch` unless owner.
- **A workspace user on main (29.9):** direct writes and approvals on main, to-dos over MCP, `merge_branch` and `undo_merge` answer `403 workspace_only`; their MCP writes on main still stage.
- **As built (35.3):** every rule in this section (and in §4, §11) is decided by one function, `decideBranchWrite` in `server/src/auth/branch-write-policy.ts`, for HTTP and MCP alike; see the as-built notes after §4. Changes to this table: discard, update and review of someone else's branch need `approve` *and no workspace* (a workspace user's `approve` is no override); writes, approvals and deletes on someone else's `ai/` branch likewise, on every route; a workspace user's HTTP calls with a staged form on main are staged, as over MCP (their `direct_execute` as a session stays `403 workspace_only`, as a token it is staged).
- **Test pins:** the MCP tool list (`server.integration.test.ts`) and `auth/local-mode-routes.txt` are updated in each story that adds an entry.

## 7. Snapshots

- **Creating:** `git tag -a snap/<slug> -F <msg> <commit>`.
  - **Message:** the title line, a blank line, `reasoning: |` (indented), `provenance: …`, `created_by: <principal>`.
  - **Tagger:** the acting user's identity (27.3).
  - An existing slug answers `409 snapshot_exists`.
- **Listing:** `git for-each-ref refs/tags/snap/ --format=…` with `taggerdate`, subject and commit.
- **Viewing:** `X-Rootline-Branch: snap/<slug>` (or the MCP `branch`) opens a read-only context (§3).
- **Comparing:** `diff_entity { id, from: snap/<slug>, to: main }`.

**As built (29.2):**

- **Repeats:** a title whose slug already names a snapshot of the *same* commit answers `200` with `status: exists` (no second tag); on another commit it answers `409 snapshot_exists`. A title with no letters or digits answers `400 invalid_title`; an unknown slug `404 snapshot_not_found`.
- **`at`:** an optional commit or branch to snapshot (default main's tip). Only `main`, an existing local branch (`refs/heads/<name>`) or a 7–40 hex commit SHA is accepted; a tag, a `refs/…` or `tags/…` path, a revision expression (`~ ^ @ :`) or a leading `-` answers `400 invalid_ref`, and a name that is none of them `404 unknown_ref` (a tag's name is never resolved as the tag). Over MCP, `create_snapshot` takes the `branch` it is called on as `at` when `at` is absent.
- **Delete** (`DELETE /api/snapshots/:slug`, owner only, web only) closes the snapshot's read-only context first; while a request is using it the delete answers `409 snapshot_busy`. Blob clean-up keeps what snapshots use.
- **Review (29.2):** a view name `snap/<x>` whose `<x>` is not a slug (`SNAPSHOT_SLUG_PATTERN`) answers `400 invalid_ref` before git sees it (header, query, MCP `branch`, the pool). A snapshot's folder whose worktree is on another commit is removed and checked out again (nothing in a read-only folder can be lost), instead of the branch's `409 branch_folder_conflict`. Titles and reasons refuse control characters (the reason keeps newlines and tabs); hand-made `snap/` tags whose name is not a slug are not listed, and one that names no commit never breaks the blob audit. HTTP creates record an agent from the `x-ai-*` headers; MCP `create_snapshot` keeps its result in the retry ledger (`processed_requests`), so a replay with the same `_request_id` answers it again and other arguments answer `409 request_id_reused`. Deleting a snapshot while it is being opened waits for the open (no lock deadlock). Start-up logs how many local branches are named `snap/…` (shadowed; count only).
- **What changed since:** `GET /api/snapshots/changes?slug=` (HTTP only, read) pages `diffRefs(snap/<slug>, main)` like `get_branch_changes`; the History screen shows it.
- **Web:** the switcher shows when there is more than one branch, **or any snapshot exists**, or a branch other than main is viewed; it lists the five newest snapshots (and the viewed one) under *Snapshot*, and ends with *Branches and snapshots…*, the History screen (`/history`: main, all snapshots, branches, snapshots; create, view, compare, delete, discard). The Settings *Branches* card moved there. On a snapshot `useCan` answers false for `write`, `approve` and `export` (local mode too; the History screen's main-only actions follow the role, not the viewed branch), the banner reads "Read only: snapshot <title> of <date>" with *Compare with main* on record pages.

## 8. Entity diff

`diffRefs(repo, from, to, { types?, ids?, cursor?, limit })` in `core/src/git/diff.ts`:

1. **Summary.** Run `git diff --name-status -z --no-renames <from> <to> -- <entity folders>`.
   - Map each path to `{ type, id }` by folder and file name (`isEntityRelPath`), which works in both layouts. A delete and an add of the same id is `modified`, or `moved` if the content is equal.
   - Return counts per type and change, plus the sorted id list. No parsing.
2. **Page.** For the requested ids, read `<from>:<path>` and `<to>:<path>` with one `git cat-file --batch` process.
   - Parse with the store's frontmatter parser.
   - Diff the frontmatter as JSON pointers:
     - objects: by key;
     - arrays of objects with `id`: matched by `id`;
     - other arrays: as the schema marks them (sets, e.g. `sources[]`) or by position.
   - Diff the body as lines (unified hunks).
3. **Attachments:** attachment records compare `sha256` and metadata; bytes are never read.
4. **Names:** each change carries `name` (the display name at `to`, or at `from` if deleted). Referenced ids inside values get a `names` map (ui-rules §3.5).

Output:

```ts
type EntityChange = {
  id: string; type: string; name: string | null;
  change: 'added' | 'deleted' | 'modified' | 'moved';
  fields: { path: string; before: unknown; after: unknown }[];
  body?: { hunks: string[] };
};
```

- **Web:** `ProposedDiff` is generalised into `EntityDiff` (the same two-column field view), used by the staged-write detail, branch review and snapshot compare.
- **Budget:** the summary for 2,000 changed entities in under 1 s; a page of 50 in under 500 ms on the owner's Mac.

*As built (29.3):*
- **Summary:** `git diff --raw -z --no-renames`, not `--name-status`. Its blob SHAs tell `moved` (same content) from `modified` without reading files. Only files the store reads count: ID-shaped, in their own type's folder, not misplaced in a bucket. A change to the file mode alone is not a change.
- **Pointer segments:** an array item matched by `id` uses the id as its segment (`/conclusions/CO-…/value`). Relations, which have no id, use `kind:other_id` (`/relations/parent:P-…/surety`). These segments stay stable across reorders; 29.6 resolves conflicts by them.
- **Sets:** arrays of scalars marked `uniqueItems` in the schemas (following `$ref`s, cycles stopped), read at start-up. Members are typed (`1` is not `"1"`) and counted. Album `items` is ordered: besides membership entries it reports one `{change: 'reordered'}` entry. Other arrays, `tags` included, compare by position.
- **Values:** a field that is `null` on one side and missing on the other is no change. YAML dates compare by value.
- **Ignored fields:** `updated` and `updated_by` are left out of `fields`, so a change that touches only them has `fields: []`.
- **Extra fields on a change:** `from_path`/`to_path` (both, when the file moved); `parse_error: 'from' | 'to' | 'both'` for a side that doesn't parse (no raw text returned); `item_labels` (a conclusion's `fact`, else an item's `title`, by item id) so the UI can say *conclusion “born” › value*; `body: { too_large: true }` past 5,000 lines, or when two bodies share so little that the line diff would need too much memory. A final-newline change is one `\ No newline at end of file (before|after)` line after the hunks.
- **`diff_entity`** also answers `change: 'unchanged'`.
- **Responses:** a page is `{from_sha, to_sha, summary?, changes, names, next_cursor}`; `summary` (`{total, counts, ids}`) comes on the first page only. `get_branch_changes` adds `branch`. `diff_entity` answers `{from_sha, to_sha, change, names}`.
- **Errors** (problem details with a `code`): 400 `invalid_ref`, `invalid_id`, `invalid_cursor`, `invalid_limit`; 404 `unknown_ref`, `not_found`; 409 `no_merge_base` (only when git finds none).
- **Paging:** `limit` runs 1–200 (default 50). The cursor carries both commits and a key of the request (the branch name and the filters), so later pages compare the same commits even if the branch moves, and a cursor sent with another branch or filter is `invalid_cursor`. The branch name is still checked on every page; a cursor whose commits no longer exist is `invalid_cursor`.
- **Routes:** the HTTP route is `GET /api/branches/changes?name=…`: the name goes in the query string because branch names contain slashes. Both routes and both tools are main-only: they read git in main's root and never open a worktree.
- **Speed:** the summary for 2,000 changes takes about 12 ms on the owner's Mac.
- **UI:** `<EntityDiff>` heads a change with the record's name, its IdCopy and the kind (*added*, *deleted*, *modified*, *moved*). “Modified”, not “changed”, because each row's chip already says *changed*.

## 9. Merge

`mergeBranch(main, branch, decisions)` in `core/src/git/merge.ts`:

1. **Base:** `base = git merge-base main <branch>`. Changed ids come from `diffRefs(base, branch)`.
2. **Three-way merge per entity** (base, main, branch):
   - a field changed on one side only: take that side;
   - equal on both: take it;
   - different on both: a **conflict**, which needs `resolutions[path] ∈ { main, branch, value }`;
   - body changed on both sides: a conflict as a whole (pick a side or give text);
   - deleted on one side and changed on the other: a conflict;
   - added on the branch: taken as is.
3. **Decisions:** each changed entity is `approve` or `reject` (with `reasoning`); `all: approve` approves every entity without a conflict. Unresolved conflicts answer `409 merge_conflicts`, listing ids and paths.
4. **Graph validation** of the merged result (core, on the would-be tree). It checks that:
   - every referenced id exists on main or in the merge;
   - relations are symmetric;
   - nobody has more than 2 parents;
   - there are no cycles in ancestry;
   - every file passes schema validation.

   A failure answers `422 merge_invalid`, listing the problems. Story 10.4 reuses this check.
5. **Commit:** one `withTransaction` on main's context, under main's lock and then the branch's.
   - **Content:** writes the approved, merged entities.
   - **Message:**

     ```
     merge(<branch>): <title>

     request_id: <ulid>
     provenance: <principal's provenance>
     merged_from: refs/heads/<branch>@<sha>
     merge_base: <sha>
     merge_decisions_json: [{"id":"P-…","decision":"approve","reasoning":"…","resolutions":{…}}, …]
     decided_by: <user>
     reasoning: |
       <overall reasoning>
     ```
   - **Size:** decisions above 256 KB of JSON are written as `merge_decisions_json_parts: N` across several lines (as 26.9 does with large payloads).
6. **After the commit:**
   - create `refs/tags/merged/<branch>/<time>` at the branch tip;
   - unless `keep_branch`, delete the branch and close its context;
   - announce on main and on the branch.
7. **Reverting:** `git revert <merge commit>` works (one parent). Undoing one entity is a direct write restoring `<merge_base>:<path>`, offered by 29.6 as "Undo this entity's merge".
8. **`update_branch_from_main`:**
   - runs the same three-way merge in the other direction (base, branch, main) for entities main changed;
   - conflicts need `resolutions`;
   - writes the result in the branch's worktree;
   - commits with **two parents**, the branch tip and main (`git commit-tree -p <branch> -p <main>`, then `update-ref`), with `merged_from: refs/heads/main@<sha>`;
   - the next merge base is therefore main's tip;
   - only ever on a branch, never on main.

**As built (29.6):**

- Core: `git/merge-engine.ts` (pure three-way merge: objects by key, keyed arrays per item (`id` or `kind:other_id`), schema sets as multisets (never a conflict), album `items` ordered (a different reorder on both sides conflicts), other arrays as a whole, `updated`/`updated_by` from the later side; conflict paths are JSON pointers, `body`, `entity` (deleted on one side, changed on the other) and `file:translations/<AT>/<lang>.md`); `git/merge-graph.ts` (`validateMergeGraph`, codes `missing_ref`, `dangling_ref`, `asymmetric_relation`, `too_many_parents`, `ancestry_cycle`, `schema`; checks only what the merge changes, so a problem already on main never blocks a merge); `git/merge.ts` (`planMerge`, `mergeBranch`, `updateBranchFromMain`, `undoMerge`, `listMerges`, `parseMergeMessage`).
- Translation files travel with their attachment's decision. Other non-record paths the branch changed are counted (`ignored_paths`) and not merged.
- Every decision is required: without `all: "approve"` a record left undecided answers `400 decisions_incomplete`; an unknown id `400 invalid_decision`; a resolution that settles no conflict `400 invalid_resolution`.
- An all-rejected (or already-equal) merge still makes its single-parent commit on main (same tree), so the decisions are history.
- Decisions above 256 KB: `merge_decisions_json_parts: N`, then N `merge_decisions_json_part:` lines (ASCII-escaped JSON, 64 KB each), read back by `parseMergeMessage`.
- The `merged/<branch>/<time>` tag is annotated (`branch(merge): <branch>` with `merge_commit` and `decided_by`); the branch ref is deleted with its old value checked (never forced), after its context is closed (`409 branch_dirty` / `branch_busy` refuse before anything is written).
- *Review 35.9:* `update_branch_from_main` takes the dry run's `tip` and `main` (optional, like merge's `main`): any move of either since the preview is refused (`409 branch_moved` / `main_moved`, nothing changed), because an update brings in everything main changed and a resolution settles one value the caller saw. The web's *Update from main* dialog always sends both, with one request id per plan and choices, so a retry after a lost answer replays the first result.
- `update_branch_from_main` commits `branch(update): main@<short>` with `merged_from: refs/heads/main@<sha>` and `merge_base`; the commit neither counts as a change of the branch nor withdraws a review request.
- Undo: `undoMerge` restores `<merge>^:<path>` (the version just before the merge) for the whole merge or one record, as one direct write `undo(merge[:<id>]): <branch>` with `undoes_merge` and `undone_ids_json`; a record changed on main since the merge is refused (`409 changed_since_merge`, nothing written).
- Retries: the request id answers the first result again (main's ledger; the branch's for an update); a dry run uses none. The ledger is read again under the locks, so a retry that waited for the first call answers its result.
  - *As built (35.4):* an update's only ledger row is written after `update-ref` moved the branch (`withTransaction` `recordRequest: false`); a retry after a failed `commit-tree`/`update-ref` runs the update again instead of answering a result that never reached git. A commit-less update row left by earlier code is dropped and the update runs.
    - *Review 35.4:* the row (with its commit) is written just before `update-ref`, and answers a retry only once that commit is on the branch; a row whose commit never got there is dropped and the update runs (so no moment exists where the branch moved and no row says so). A failed `update-ref` drops the row. The request id stays claimed for the branch for the whole update.

**As built (29.6 code review):**

- `tip` is required for a merge (`400 tip_required`): nothing reaches main that the caller did not review in a dry run. `main` (optional; the web sends the dry run's) refuses a merge when main's new commits touched a record of the plan (`409 main_moved`, with `ids`); commits elsewhere on main don't matter. The checkout must be main at the plan's tip, else `409 main_moved`.
- `all: "approve"` covers only records without conflicts; a conflicted record left undecided is `400 decisions_incomplete` (with `ids` and `conflicts`), as AC3; `409 merge_conflicts` is for approved records with open conflicts. A rejected record takes no resolutions (`400 invalid_resolution`).
- Re-merging a branch kept with `keep_branch`: main's merge commits are single-parent, so `git merge-base` still names the fork. The plan leaves out records and translation files the branch has not changed since the tip the latest earlier merge recorded (`merged_from`), so a rejection or an undo stays and records main edited since don't come back as conflicts; the plan answers `merged_since` and the commit carries `merged_since: <sha>`. A record changed again on the branch comes back for a decision.
- Sets merge per member three ways (a member both sides added is kept once); object members are keyed regardless of key order. A `{ value }` resolution may not change a keyed item's `id` / `kind:other_id` (it settles nothing: `400 invalid_resolution`).
- Plan entries carry `merged` (the record as it would be written). Approved records main already had are marked `"unchanged": true` in `merge_decisions_json` (nothing to undo for them). Decisions go to parts above 256 KB of UTF-8.
- Graph validation: a reference main's version already had to a missing record, and a cycle through people whose parents the merge doesn't change, are problems already on main and never block. Translation files: one for an attachment that won't exist is `missing_ref`; deleting an attachment whose translation stays on main is `dangling_ref`. `update_branch_from_main` runs the same validation on the branch's tree, and refuses like a merge while the branch has pending proposals or an open batch.
- The all-rejected merge commit goes through `withTransaction` (`allowEmptyCommit`: `commit-tree` with HEAD's tree, `update-ref` from HEAD), so the ledger and the live event see it.
- Undo: only merge commits on main's first-parent line; records already undone one by one are left out of a later revert (`409 already_undone` when nothing is left, or for the same record again); a pre-merge version that doesn't parse refuses (`422`); the result is graph-validated (an undo that would leave a one-sided relation or a dangling reference is `422 merge_invalid`).
- `parseMergeMessage` takes the branch from `merged_from` (a title may contain `"): "`). `listMerges` reads subjects first and the full messages only of the merges shown and the undo commits since.
- Non-record files main changed (staging, reports, inbox…) are not brought into a branch by `update_branch_from_main`, as they are not merged into main (D9): a branch never gets main's proposals.

## 10. Sync, push, export, blob GC

- **Main's push (35.4):** the sha to push is main's tip resolved inside the `git-sync` lock; the push sends `<sha>:refs/heads/main` and `refs/remotes/<remote>/main` records that sha. A write committing during the push stays local (reported as `ahead`) and goes with the next run; before, the remote-tracking ref recorded HEAD after the push, so the next run saw a non-ancestor and answered "history was rewritten; re-clone". *Review 35.4:* the remote-tracking ref is moved only from the value read in the lock (a newer tip recorded meanwhile is kept), and `ahead` counts commits beyond the pushed sha.
- **`syncWithRemote` (29.10):** after main's existing fetch, merge and push, it pushes:
  - `refs/heads/*` except main with `--force-with-lease=<ref>:<last pushed sha>`;
  - `refs/tags/snap/*`, `refs/tags/discarded/*` and `refs/tags/merged/*` (new tags only).

  Branches deleted locally since the last push are deleted on the remote. The last pushed SHAs are kept as `refs/remotes/origin/*` by git itself.
  - **Fetch:** `+refs/heads/main:refs/remotes/origin/main` plus `refs/tags/snap/*`. Other remote branches are not fetched.
  - **Failures:** a non-main push failure is reported in sync status (`refs_failed: n`) and backs off separately. It never blocks main's push.
- **Server scheduler:** the same function; nothing else changes.
- **Export (26.8):** bundles already carry `refs/heads/*` and `refs/tags/*`. The backup guide's "refs left out" line is corrected.
- **Blob GC (29.10):** the "referenced" set is the union of `sha256` values of attachment records at the tip of every persistent ref in §2.
  - It is read with `git ls-tree -r <ref> -- attachments-records-folder` plus one `cat-file --batch`.
  - GC still deletes only on main's copy (`notOnMainReason` keeps its meaning: the data repo checkout must be on main, which §3 now guarantees).

**As built (29.10):**

- **Where:** `core/src/git/sync-refs.ts` `syncRefs`, called by `syncWithRemote` after main's run when its outcome is `up-to-date`, `pushed`, `pulled` or `merged` (an offline, conflicted, blocked or busy main skips it). `SyncOptions.refs: false` skips it; `pushOnly` (shutdown) pushes but fetches nothing. It never throws; the result is `SyncResult.refs { pushed, deleted, fetched, kept, failed, error? }` (counts only, NFR21), and main's outcome, `pushed`, `ahead` and `behind` are unchanged.
- **Ledger instead of `refs/remotes/*` (deviation):** what this copy pushed is kept in `<state>/pushed-refs.json` (`{ version: 1, remotes: { <remote>: { <ref>: <sha> } } }`, 0600). A hand-run `git fetch` with the default refspec fills `refs/remotes/origin/*` with every remote branch, so those refs can't tell "this copy pushed it" from "someone made it on GitHub"; as a lease they would let the app overwrite or delete branches it never owned. The ledger is the lease and the "ours" test; `refs/remotes/origin/<branch>` is still updated after a push and removed after a delete, for people using git.
- **Branches:** every `refs/heads/*` but main and the reserved `snap/`, `discarded/`, `merged/` names, pushed by SHA (`<sha>:refs/heads/<b>`, so a write during the push can't send an unrecorded tip) when its tip differs from the ledger. One in the ledger goes with `--force-with-lease=refs/heads/<b>:<ledger sha>`; one this copy **never pushed goes without force** (deviation: it creates the branch or fast-forwards it; a remote branch of the same name with other history is refused and counted, never overwritten).
- **Tags:** `snap/`, `discarded/`, `merged/` tags not in the ledger (or whose object differs from it) are pushed without force; an identical remote tag counts as pushed. Tags are never deleted on the remote.
- **Remote deletes:** a ledger branch that no longer exists here is deleted with `--force-with-lease=<ref>:<ledger sha>` only when that SHA is contained in a `discarded/` or `merged/` tag this copy has pushed, or in `refs/remotes/origin/main`; otherwise it stays on the remote (`kept`: e.g. a branch deleted by hand with `git branch -D`). A remote ref this copy did not push is never deleted. A delete whose ref is already gone there drops the ledger entry.
- **Fetch (deviation):** main's fetch is unchanged. Snapshots: `git ls-remote --refs <remote> refs/tags/snap/*`, then a fetch (no `+`) of each slug-named snapshot missing here and not in the ledger — a plain tag refspec would bring back a snapshot the owner deleted here, and a clobbering tag fails git's whole fetch. A snapshot deleted here keeps its copy on the remote.
- **Failures:** per ref (`git push --porcelain`, read also when git exits non-zero; a network failure counts every ref of that push). `failed` with a plain `error`; the next run tries again.
- **Scheduler:** `refs_failed` and `refs_retry_at` in the status (`GET /api/server/sync`, persisted in `git-sync.json`); after a refs failure the step is skipped (`refs: false`) for 1, 2, 4 … 60 minutes while main keeps its schedule; a clean step resets it. Commits on any branch now schedule the debounced run. Local mode's `POST /api/sync` answers `last_sync.refs`; the web's sync panels say how many were sent, fetched, removed or could not be sent.
- **Blob GC:** the referenced set adds attachment records **and staging files** at the tip of every local branch other than main and every `snap/`, `discarded/`, `merged/` tag (one `ls-tree -r` per distinct tip over `attachment-records/` and `staging/`, one `cat-file --batch`), and attachment records and staged proposals on disk in every registered worktree other than main's checkout (a dirty worktree after a crash). The recent-use check reads `git log --branches`. The server's "Other branches exist" refusal (29.4) and `other_branches` in `GET /api/blobs/unreferenced` are gone, as is the maintenance screen's banner.

**Code review (29.10), as built:**

- **Against the remote as it is now:** each refs run starts with one `ls-remote` of the remote's branches and the three tag kinds, and decides from that: a ledger entry the remote no longer has is dropped (a branch deleted on GitHub by hand, or a new repository, gets everything again); a push the remote took but the ledger missed is recorded; a branch missing there is created with `--force-with-lease=<ref>:` (must not exist); a ledger branch someone else moved there is left alone. An identical remote branch this copy never pushed is not claimed (so never forced or deleted later); an identical tag counts as pushed.
- **Ledger key** is `<remote>@<fingerprint of the URL>` (credentials, a trailing `/` and `.git` left out): a remote pointed at another repository starts a fresh record. Entries under the bare name (before the review) are adopted only where the remote has that very SHA. The ledger is saved after each push chunk, merged into the file as it is then; one refs run per data repo at a time. An unreadable ledger is renamed `pushed-refs.json.unreadable-<ms>` and reported once.
- **`conflicted`** (new count, `refs_conflicted` in the scheduler status): a remote branch or tag of the same name with other history, a `[rejected]` non-fast-forward / stale lease / already exists, or a branch name outside the app's rule (≤ 100 characters, no leading `-`, no spaces). Never overwritten, not retried with back-off (only `failed` backs off), shown with a remedy in Settings → Server and the local sync text. `refs_kept` shows branches deleted here that stay on GitHub. "Sync now" runs the refs step even during its back-off; the back-off step survives a restart.
- **Remote deletes** need the keeping tag on the remote now (same object as here, from the `ls-remote`) or the tip in the remote's main; a delete whose lease fails is `kept`.
- **Snapshot fetch** goes through `refs/rootline-fetch/*` (forced there), then `update-ref <tag> <sha> ''` (create only), in chunks of 100: one clash is one `conflicted`, the rest still come in. Creating a snapshot whose name this copy pushed and deleted (still on GitHub) is refused (409 `snapshot_exists`).
- **Offline:** after a network failure the remaining chunks are not tried; a failed `ls-remote` counts only the refs that were to be sent; at shutdown (`pushOnly`) a run with nothing new here touches no network. `SyncOptions.branch` is the ref the step never treats as a branch.
- **Scheduled soon:** branch create, open, discard, review request and snapshot creation call `notifyRefsChanged` (core), which the scheduler hears like a commit.
- **Blob GC and the remote:** before a delete (route and `blobs:gc`), every branch and tag tip on the upstream's remote is listed; tips missing here are fetched into `refs/rootline-gc/*` (removed after the delete) and read like local branches (`extraTips`; one that can't be read fails the audit); if any stays unreadable the delete is refused. Remote-tracking refs (`refs/remotes/*`) count as well. The delete holds the write lock of every open branch worktree (after main's) from the re-check to the last delete.
- `git()` errors carry `stdout` as a non-enumerable property (never in a logged error object).

## 11. Review surface, hypotheses, workspaces

- **Open commit:** every `open_branch` makes an empty commit on the new branch:

  ```
  branch(open): <title>

  branch_title: <title>
  branch_kind: ai|hypo|work|plain
  branch_purpose: |
    <purpose>
  opened_by: <principal>
  provenance: …
  ```

  `list_branches` reads it with `git log --format=%B -1 <merge base>..<branch> --grep='^branch(open)'` (first match from the base).
- **Review requested:** an empty commit `branch(review): <summary>` with `review_requested_by:`. The review queue (29.7) lists branches whose latest such commit is newer than their latest write.
- **Review item:** the branch title, who opened it, counts by type (§8 summary), and per-entity approve or reject with conflicts inline. Approve-all is one keystroke with a reasoning dialog. j/k and a/r as for proposals. Agents may call `merge_branch`.
- **Hypotheses:** `kind: hypo`.
  - *Promote:* `merge_branch` with `keep_branch: false` and reasoning.
  - *Abandon:* `discard_branch` with reasoning, which goes in the tag's message.
  - *Compare a person:* `diff_entity { id, from: main, to: hypo/<slug> }` side by side.
- **Workspaces:** a per-user setting `default_branch` (owner-managed, off by default). When set, that user's web writes go to `work/<user>/main` unless they pick another branch. The owner reviews it as any branch.

**As built (29.7):**

- **Where branch items are:** a section *Branches waiting for review* at the top of `/review-queue`, above the proposals (not rows of the paged proposals table: its selection, bulk bar and filters are about staged writes, and a branch is reviewed as a whole). An item is a branch whose `review.requested` is true in `list_branches` (the latest `branch(review)` commit is newer than its latest write). It shows the title ("Claude's branch: <title>" for an agent's), who asked and when, the summary, how many records it changed by type (`get_branch_changes` summary) and the proposals still waiting on it; the name only behind `IdCopy`. Hidden while the queue shows one batch. The header bell counts these branches with the proposals.
- **The review item:** `/review-queue/branch?name=<branch>[&record=<id>]` (a route, UI rule 2.2; `record` is the focused record, push on click, replace on j/k). It runs `merge_branch { dry_run: true }`, then shows the summary by type, the records (conflicts first, then deleted, changed, added), the focused record's field diff (`diff_entity` from the plan's `merge_base` to its `tip`) and its conflicts inline (`MergeConflictField`: *Keep main's*, *Take the branch's*, *Edit*).
- **Edited values** are offered for notes (`body`), translation files and text fields only; the whole record (`entity`), objects, lists and numbers take main or the branch (the API would take any `{ value }`, but typing JSON on a phone is error-prone). An emptied text field is `{ value: null }` (the field is removed); emptied notes stay empty.
- **Decisions** are local until the merge (unsaved input, not URL state). `a` / `r` (or the buttons) open the queue's reasoning dialog (`ReasoningDialog`: optional to approve, required to reject, full screen on phones) and then move the focus to the next undecided record. A record with an open conflict can't be approved (the page asks for a choice first); a decided record takes no key until *Change decision* (a quick key after a decision must not overwrite it). The proposals' own Approve/Reject dialogs were not refactored.
- **Approve all** (`Shift+A` or the button) and *Merge into main…* open one merge dialog: the counts, the records that still block (undecided with conflicts, or approved with an open conflict), *Why merge?* (required), *Keep the branch open*. The request is `decisions` (explicit, resolutions on approved records only) plus `all: "approve"` when conflict-free records are still undecided, with the dry run's `tip` and `main`. After it the page goes to the queue (push) with a toast.
- **Refusals:** `branch_moved` / `main_moved` clear every decision and load the plan again ("review it again"); `merge_invalid`, `merge_conflicts`, `decisions_incomplete` and `invalid_resolution` are listed by record name in the dialog. Pending proposals on the branch disable the merge with a link to them (the queue viewed on that branch).
- **Who may decide:** `approve` on main's role (`useCanOnMain`, as History's main-only actions): a snapshot viewed in the tab does not hide the merge, a viewer sees the page read only.
- **MCP / HTTP:** `list_branches { review_requested }` and `GET /api/branches?review_requested=true|false` filter the list (no new tool or route; 71 tools); the instructions say branch reviews appear in the queue beside proposals. History's merge dialog links records with conflicts to the review item.

**As built (29.7 code review):**

- **The plan for every reader:** `GET /api/branches/merge-plan?name=` (`read`) answers what a dry run answers, so a viewer opens the review item read only (`POST /api/branches/merge` stays `approve`, dry run included; one new route, no new tool). The web reads the plan there, History's merge dialog too.
- **The plan stays put:** it never reloads by itself (window focus, reconnect); a plan with another `tip` or `main` clears every decision. A failed reload hides the old plan. The view is keyed by the branch, so another branch never inherits decisions; leaving the page with decisions asks first (the app's navigation guard, also on reload).
- **Nothing merges unseen:** the merge dialog lists by name the records *approve all* approves (deletions first); deleting records that were not decided one by one needs its own tick. A decided record's conflict choices are locked until *Change decision*, which keeps the earlier note as the dialog's seed.
- **Refusals:** `409 branch_has_pending_proposals` closes the dialog and brings up the page's pending alert (the branch list is read again); any other refusal shows `ProblemDetailsDisplay` with the records it names (lists cut at 20 end with "and N more"). The merge itself answers `409 main_moved` (not `400 invalid_decision`) when a decided record left the plan because main's newer commits made the same change.
- **After a merge** the queue opens on main (the merged branch may be closed), and the toast shows once (it leaves the history entry).
- **Filter:** a filtered `list_branches` / `GET /api/branches?review_requested=` leaves main out (true or false); over MCP a value that is not a boolean is refused (`400`), as over HTTP.
- **Words and keys:** an untitled branch is "Untitled branch" (never its name as text); a branch without a review request gets a warning; a branch that changed no records links to History to close it. Radio buttons and checkboxes are not typing targets for list keys (letters pass, space is theirs); list keys are inert in menus, listboxes and popovers, and on this page inside any dialog. *Edit* is not offered for values that are record ids; a blank edit removes the field or translation file (the field says so).

**As built (29.8):**

- **Opening:** `POST /api/branches { title, purpose?, kind: "hypo", from? }` by a person makes `hypo/<slug(title)>` with `branch_kind: hypo` in the open commit (201; the same title by the same opener 200 `exists`). A `name` with `kind: hypo` must start with `hypo/`; a plain branch can't be named `hypo/…` (`400 invalid_branch`: it would list as a hypothesis by name but be plain by its open commit). `kind: work` stays `400 invalid_kind` until 29.9.
- **Agents (deviation from §2's "create: `write`"):** agents still open only `ai/<principal>/…` (29.5, `403 not_your_branch` for `kind: hypo`; `open_branch` has no `kind`). A hypothesis is the researcher's statement; an agent asked to test one writes on it (`write`, as any non-`ai/` branch), compares with `diff_entity`, and with `approve` promotes (`merge_branch`) or abandons (`discard_branch`) it. The MCP instructions say so (71 tools, unchanged).
- **Promote** is the 29.6 merge unchanged (dry run, `tip`, decisions or `all: approve`, reasoning), offered as *Promote into main…* on the hypothesis page (the merge dialog in hypothesis words; *Keep the hypothesis open* off by default) or through the review item. No shortcut route.
- **Abandon** is the discard unchanged (reason required), offered as *Abandon hypothesis…*. The discard tag's message gains `branch_title:` and `branch_kind:` lines for every branch whose open commit has them (additive), so the statement survives the branch in a listing.
- **Discarded list:** `GET /api/branches/discarded` (`read`, HTTP only, main-only route) reads every `refs/tags/discarded/*` with one `for-each-ref` (annotated: reasoning, `discarded_by`, title, kind; lightweight 31.2 tags: reasoning null, kind from the name); the time comes from the tag's name (the discard time), else git's date. No MCP tool (a candidate for later, so agents see what was ruled out).
- **Compare a person:** `diff_entity` / `GET /api/diff` from main to `hypo/<slug>` (or, after an abandon, to its `discarded/…` tag) in the existing two-column compare dialog (columns *Main* / *Hypothesis*), opened from the hypothesis page (a person picker, searching the viewed branch's index, and the changed-records list), from an abandoned hypothesis's page, and from the banner on any branch's record page (*Compare with main*, no longer snapshots only).
- **Web:** History's panel has a *Hypotheses* group (open ones, then the 20 newest abandoned) below Branches, which no longer lists them; `?abandoned=<tag>` (push) opens an abandoned hypothesis (why, when, who, compare). The banner names a branch by its title ("Viewing the hypothesis …"); the review queue titles an item "Hypothesis: <title>"; the switcher pill shows `lightbulb` for a hypothesis.
- **29.10 holds:** a `hypo/` branch is pushed like any branch and removed from the remote once its `discarded/hypo/…` tag is there; GC keeps blobs used only on a hypothesis or its abandoned tag (tests).
- *Review 29.8:*
  - **Discard order (35.4):** writes are blocked first (`forget`: refused while a request holds the branch, a batch pins it or its folder is dirty; it closes the worktree, and reopening needs main's `refs` lock, which the discard holds), and only then are the tip, the open commit and the promoted tag read; so a write that committed up to that moment is in the `discarded/` tag, never only in the reflog. *Review 35.4:* what can fail is tried first (the open commit is read, the tag name is free, the message file is made), so those failures still stop the discard with nothing changed; the open commit is read again for the final tip after `forget`.
  - **Discard tag:** the reasoning may not hold control characters (`400 invalid_reasoning`; tab and newline are fine); the branch's open commit is read before anything changes (since 35.4 once more after writes are blocked, for the final tip), and a failure stops the discard (the tag is never written without the title and kind). A branch promoted earlier with *Keep open* gets `promoted_before: <merged/… tag>` (the newest `merged/<branch>/…` tag its tip contains), and the abandoned page says part of it reached main.
  - **Discarded list:** fields are read only from a message the app wrote (subject `branch(discard): `), and only from the `key: value` lines after the reasoning block; a hand-made tag's text is not taken for a title or a discarder. Records end with NUL, SOH, NUL, so a stray control character can't split them. `discarded_at` comes from the tag's name first (AC7 said the tagger date: for tags the app makes they agree, and for migrated 31.2 tags the name holds the discard time). `?tag=` reads one tag, so a deep link to an abandoned hypothesis older than the newest 200 opens (the panel lists 20 and offers *Show all*, up to 200).
  - **Changes of an abandoned hypothesis:** `GET /api/branches/changes?name=discarded/…` (HTTP only; `get_branch_changes` over MCP is unchanged) lists what the tag changed since it left main, so its page has *What this hypothesis changed* with compare, and a person only the hypothesis had can be compared. The compare there is labelled *Main now* (main moves on after the abandon).
  - **Names:** plain branch names are refused under `ai/` and `hypo/` in any letter case (a case-insensitive file system shares the folder), and the bare `ai` and `hypo` (git can't keep `hypo` beside `hypo/x`). `work/` is left to 29.9.
  - **Web:** the banner never shows a branch name as text: an untitled branch says "Untitled branch" / "Untitled hypothesis", the name is behind `IdCopy`, and a branch gone from the loaded list says so (promoted/abandoned, merged/discarded) without *Compare with main*. The review item promotes a hypothesis in the promote words. The panel shows loading and errors of the abandoned list instead of "No hypotheses yet".

**As built (29.9):**

- **The setting:** `users.default_branch` in `auth.db` (migration 3, additive, nullable). It is `null` or `work/<username>/main`; only editors can have one (an owner's changes aren't reviewed, a viewer changes nothing) and it acts only while the user is an editor. The owner sets it on *Users and activity* (a *Workspace* switch per editor) or with `PATCH /api/users/:id { default_branch }`; audited `user.workspace_on` / `user.workspace_off`; sessions stay signed in. The session's user carries the effective value.
- **Routing in the browser (D2):** the web opens the workspace after sign-in (`POST /api/branches/workspace`) and views it when the URL names no branch; main is then `?branch=main`. The server still treats "no branch" as main (a silent reroute would break per-branch query keys and live events). A workspace gone from the list (merged) is opened afresh from main.
- **Main is closed to a workspace user's direct changes (D3, server-enforced):** they write their workspace and any branch they may write; direct writes, approvals, to-dos, merges and undos on main answer `403 workspace_only`; MCP writes on main still stage. Without this an editor, who holds `approve`, could bypass the review the owner asked for.
- **Ownership by name (D4):** `work/<username>/…` belongs to that account (session or its own tokens), in any letter case and with or without `refs/heads/` (review 29.9: a case-insensitive file system resolves `Work/anna/main` to anna's ref). Others get `403 not_your_branch` for writes, discard and update; the owner (role owner, or local mode) may do all of it. Review 29.9: a workspace is merged by an owner only (the merge deletes the branch, and §11 says the owner reviews it); another approver gets `403 not_your_branch`, dry runs are open to all.
- **Opening (D5):** `kind: work` for people in server mode; a user under their own prefix, the owner under any valid username; local mode answers `400 invalid_kind`; agents don't open workspaces. Plain branch names under `work/`, and the bare `work`, are refused in any letter case.
- **Who opens the default one (D6):** its user (the web after sign-in), so `opened_by` is the user; its title is "<display name>’s workspace".
- **Usernames (D7):** a username git can't use as a path part (`..`, ending `.lock` or `.`) can't get a workspace (`400`).
- **Usernames of deleted accounts (D8, review 29.9):** `POST /api/users` answers `409 workspace_exists` while `work/<username>/…` branches are still there, so a new account never inherits a deleted person's workspace: discard or merge them first.
- **Main for a workspace user (review 29.9):** an allowlist: reading, their own account (`self`), export and the /mcp endpoint; every other capability on main is `403 workspace_only` (over MCP, `write` tools stage instead, except the to-dos). A role change that makes a kept workspace act again (or stop) is audited `user.workspace_on` / `user.workspace_off` with `by: role`. The web turns the workspace into the default only once the server says it is there; a failure keeps main (read only) with the reason and *Try again*; a `403 workspace_only` or `404 no_workspace` re-reads the session.
- **Web:** the switcher calls it *Your workspace* (`person` icon, "where your changes go"; main "read only for you"); the banner says "Viewing your workspace…" and on main "Main is read only for you…" with *Go to your workspace*; History has a *Workspaces* group (only when one exists); the review queue titles it by its title. `useCan` mirrors the server rules.
- **MCP:** no new tool (71); the instructions say what `work/<user>/…` is and what `workspace_only` means. 29.10: workspaces are pushed and GC keeps their blobs (tests).

## 12. Migration from 31.2 (29.4)

*Built in Story 29.4 (2026-12-31). Deviations, on purpose: discard is `POST /api/branches/discard {name, reasoning}` (branch names contain slashes); `stateDir()` maps an open worktree to main's state folder (so app state can never land in a worktree); routes about the app or repo as a whole (auth, settings, sync, blobs, health, branches, the live stream) always run on main; the MCP HTTP endpoint takes the branch from the `branch` argument only; blob clean-up refuses while other branches exist (until 29.10) and always keeps files used by `discarded/*` and `merged/*` tag tips. Review of 29.4: at the limit the pool closes the least recently used context that no request holds and no batch pins (requests hold a lease), rather than only contexts idle for `branch_idle_minutes`, so a busy owner gets a 503 only when every slot is in use; a new branch index is recorded at main's HEAD, not main's `index-head` (the app updates main's index on every write without moving `index-head`, so HEAD is what the copy matches); the pool limits are read from `ANCESTRY_MAX_OPEN_BRANCHES` / `ANCESTRY_BRANCH_IDLE_MINUTES` or the toml, not from the app-written settings file; the switcher is hidden while main is the only branch.*

| Today | After 29.4 |
|---|---|
| Switcher moves HEAD (local mode only) | Switcher sets the viewed branch (`branch` URL state and `X-Rootline-Branch`); server mode too |
| Switch refused with uncommitted changes or an open batch | No guard; each branch has its own worktree |
| `POST /api/branches/switch` | removed |
| `POST /api/branches/reset` (reset to main) | `POST /api/branches/:name/discard` (tag the tip, delete the branch); "start over from main" = discard + open |
| `refs/discarded/*` | `refs/tags/discarded/*` (moved at start) |
| HEAD on another branch at start | checked out to main if clean; else refuse to start |
| `branch-switch` live event (drop all queries) | events carry `branch`; queries keyed by branch |
| `docs/operating/running-natively.md` "Working on a branch" | rewritten in 29.4 |

## 13. Test plan per story

All core tests use real ephemeral git repos (never mocks), with a worktree fixture helper.

| Story | Tests |
|---|---|
| 29.4 Branch model | open, seed, catch up and close a context; pool limit, LRU and idle close; a dirty worktree is never removed; parallel writes on two branches (no lock wait); a merge-lock order test; resolver (header, argument, default main, 404 and 400); every existing route and tool accepts a branch (a table test over `permissions.ts`); start-up with HEAD off main (clean → main; dirty → refuse); `refs/discarded` migration; SSE `branch` field; web query keys per branch; Playwright Back for the `branch` param |
| 29.3 Entity diff (built) | both layouts (a flat-to-bucket move is `moved`); arrays by id and as sets; body hunks; attachment by sha256; 2,000-entity summary within budget; names map; `EntityDiff` component tests |
| 29.2 Snapshots (built) | annotated tag content; move refused; delete owner-only; read-only context refuses every write tool (table test); compare an entity with a snapshot |
| 29.5 AI on a branch (built) | `open_branch` names (`ai/<principal>/…`; an agent can't create elsewhere); writes apply with provenance; `start_batch { branch }`; `processed_requests` branch rule; MCP instructions text; pending-proposal guard on merge |
| 29.6 Merge | each three-way case in §9.2; conflicts need resolutions; graph validation failures (third parent, cycle, missing id, asymmetric relation); one single-parent commit with the decision lines; `merged/` tag; revert of the merge commit; undo of one entity; `update_branch_from_main` makes a two-parent commit on the branch and the next merge base is main |
| 29.7 Review surface (built) | branches listed after `request_branch_review`; per-entity and approve-all; keyboard flow; agent approval via `merge_branch` |
| 29.10 Push and GC (built) | against a temp bare remote: branches pushed with lease; a discarded branch deleted remotely; tags pushed; a non-main push failure doesn't block main; GC keeps a blob referenced only on a branch or a tag |
| 29.8 Hypotheses (built) | open with `hypo`, promote, abandon (tag message holds the reasoning), side-by-side compare; the discarded list; push and GC of `hypo/` |
| 29.9 Workspaces (built) | `default_branch` routes a user's web writes; `not_your_branch`; `workspace_only`; owner review |
