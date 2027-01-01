# Story 29.10: Push branches and snapshots; GC keeps their blobs

Status: done

<!-- Created 2027-01-01 by bmad-create-story (unattended Epic 29 build authorised by the owner on 2026-12-31). Epic 29, seventh build story after 29.4 (80c1def), 29.3 (497e7d5), 29.2 (d0c3dff + 8157e08), 29.5 (1837c30 + 5d1d301), 29.6 (724d06c + 2ba6b91) and 29.7 (37eb7d4 + 5f31c7a). Contract: docs/design/git-refs-spec.md §10 (sync, push, export, blob GC), §2 (ref table: what is persistent and pushed), §3 (checkout stays on main; background work names main), §7 (snapshots), §9 as built (merged/ tags), §13 row 29.10; ADR-P6 decisions 10 and 11 (architecture.md). Surveyed on dev at 5f31c7a. Next in the build order: 29.8. -->

## Story

As the owner,
I want every branch and snapshot backed up to GitHub and their files kept in the blob store,
so that losing a disk never loses an agent's work or a snapshot.

## Scope

**In:**
- core `git/sync.ts` → after main's fetch / merge / push succeeds, a **refs step** (`git/sync-refs.ts`): push every persistent branch (`refs/heads/*` except main), the `snap/`, `discarded/` and `merged/` tags (new ones only), delete on the remote the branches deleted here since this copy pushed them, fetch snapshots from the remote that this copy has never had; a failure there is counted (`refs.failed`) and never blocks or changes main's outcome;
- server scheduler: reports `refs_failed` and backs the refs step off on its own (1, 2, 4 … 60 minutes) while main keeps its schedule; commits on any branch schedule a (debounced) run;
- `/api/sync` (local mode), `/api/sync/status`, `/api/server/sync`: the refs counts in the status; the web's sync panels say when branches or snapshots could not be sent;
- blob GC (core `attachments/audit.ts`): the referenced set includes attachment records (and staged attachment proposals) at the tip of every local branch and every `snap/` / `discarded/` / `merged/` tag, and on disk in every open branch worktree; the recent-history grace check reads all local branches; the server's "other branches exist" refusal (29.4 stop-gap) and its web banner are removed;
- docs: spec §10 "As built (29.10)" and §13 row, epics line, ADR-P6 note, backup guide (refs in an export), `running-natively.md`, `running-with-docker.md`, `unraid.md`, `blob-store.md`.

**Out:** fetching remote branches other than main (spec §10: not fetched); two copies writing the same remote branch (spec §1 out of scope); deleting tags on the remote (spec: tags are pushed "new only"); any new route or MCP tool; hypotheses (29.8) and workspaces (29.9).

## Acceptance Criteria

1. **Branches pushed.** After a successful main sync (`up-to-date`, `pushed`, `pulled` or `merged`), `syncWithRemote` pushes every local `refs/heads/<name>` other than main whose name passes the branch rules (reserved `snap/`, `discarded/`, `merged/` names are skipped) and whose tip differs from what this copy last pushed. A branch this copy has pushed before goes with `--force-with-lease=refs/heads/<name>:<sha this copy last pushed>` (it may move backwards: discard + reopen); a branch this copy has **never** pushed goes without force (a new ref, or a fast-forward of an existing remote branch; a remote branch with other history is refused and counted, never overwritten — D2). Branches are pushed by SHA (`<sha>:refs/heads/<name>`), so a write during the push can't send an unrecorded tip. **Main is never force-pushed.**
2. **Tags pushed.** Every `refs/tags/snap/*`, `refs/tags/discarded/*` and `refs/tags/merged/*` tag this copy has not pushed yet is pushed without force (an existing remote tag with the same name and another object is refused and counted; an identical one counts as pushed).
3. **Remote deletes.** A branch this copy pushed and that no longer exists locally (discarded or merged here) is deleted on the remote with `--force-with-lease=refs/heads/<name>:<sha this copy last pushed>`, **only if** that SHA is kept elsewhere on the remote: contained in a `discarded/` or `merged/` tag this copy has pushed (this run or earlier), or in `refs/remotes/origin/main` (D3). Otherwise the remote branch is kept and counted as `kept`. No remote ref is ever deleted that this copy did not push itself (D1); no tag is ever deleted on the remote.
4. **Ledger.** What this copy pushed is kept in `<state>/pushed-refs.json` (`{ version: 1, remotes: { <remote>: { <refname>: <sha> } } }`, written atomically, mode 0600) — the lease values and the "this copy pushed it" test. `refs/remotes/<remote>/<branch>` is updated after each successful branch push and removed after a remote delete (for people using git by hand; never read as a lease — D1).
5. **Fetch.** Main's fetch is unchanged (`+refs/heads/main:refs/remotes/origin/main --no-tags`). Snapshots: `git ls-remote --refs <remote> refs/tags/snap/*`, then a fetch (without `+`, never overwriting a local tag) of each slug-named snapshot that is missing here and that this copy never had (not in the ledger: a snapshot the owner deleted here is not brought back — D4). Fetched snapshots are recorded in the ledger. Other remote branches are not fetched.
6. **Failures never block main.** Main's push happens first and its outcome, `ahead`, `behind`, `pushed` and error are unchanged by the refs step. A refs push or fetch that fails counts in `refs.failed` (per ref; a network failure counts every ref it was to send) with a plain message (`refs.error`, never raw stderr or a URL). The refs step never throws. It is skipped when main's run did not succeed (offline, auth-failed, busy, conflict, blocked, no-remote) and when the caller passes `refs: false`. `pushOnly` (shutdown) pushes refs but fetches no snapshots.
7. **Result.** `SyncResult.refs?: { pushed, deleted, fetched, kept, failed, error? }` (absent when the step was skipped). `pushed` in `SyncResult` stays main's.
8. **Scheduler.** `GitSyncScheduler` passes `refs: false` while a refs back-off is running (1, 2, 4, 8, 16, 32, 60 minutes after consecutive refs failures; reset by a run with `failed: 0`); status gains `refs_failed` (from the last refs attempt, 0 initially) and `refs_retry_at` (ISO or null); persisted with the rest. Commits on any branch (not only main) schedule the debounced run, so a branch is backed up soon after it changes. Main's schedule, back-off and conflict handling are unchanged.
9. **Status and web.** `GET /api/sync/status` / `POST /api/sync` (`last_sync.refs`) and `GET|POST /api/server/sync` (`refs_failed`, `refs_retry_at`) carry the counts. Local mode's *GitHub sync* panel adds to its result "N branches and snapshots sent" / "… could not be sent; the next sync tries again"; Settings → Server's sync panel shows a warning line when `refs_failed > 0`. No ref names are shown or logged (NFR21; counts only).
10. **Blob GC keeps branch and tag files.** `auditBlobs` (and so `findUnreferencedBlobs`, `deleteUnreferencedBlobs`, the CLI and the MCP audit) treats as referenced every `sha256` of an attachment record or a staging file at the tip of every local branch other than main and every `snap/`, `discarded/`, `merged/` tag (one `git ls-tree -r` per ref over `attachment-records/` and `staging/`, one `cat-file --batch` for the distinct blobs), and of attachment records and staged proposals on disk in every registered worktree other than main's checkout (uncommitted records count, as on main). The recent-use grace check reads the history of all local branches (`git log --branches`). A ref that names no commit is skipped without failing the audit.
11. **Delete no longer refused for branches.** `POST /api/blobs/delete_unreferenced` no longer refuses while other branches exist; `GET /api/blobs/unreferenced` no longer sends `other_branches`; the maintenance screen's "N other branches exist" banner is removed. The off-main and upstream checks stay.
12. **No new route, tool or dependency**; permissions, `local-mode-routes.txt` and the MCP tool pins unchanged (71 tools).
13. **Tests** (spec §13 row 29.10; temp repos and local bare remotes only; invented names):
    - core sync: a branch and the three tag kinds are pushed; a second run pushes nothing; a branch moved backwards (discard + reopen) is force-pushed with the lease; a remote branch moved by someone else refuses the lease (counted, main still pushed); a never-pushed local branch whose name exists on the remote with other history is refused, not overwritten; a discarded branch is deleted remotely after its `discarded/` tag is pushed; a branch deleted by hand without a tag is kept remotely (`kept`); a remote branch this copy never pushed is never deleted; a remote that refuses refs (a hook) doesn't block main's push (`refs.failed > 0`, `outcome: pushed`); snapshots fetched from the remote, a locally deleted pushed snapshot not fetched back; `refs: false` skips; offline main skips the step;
    - scheduler: `refs_failed` and the separate back-off; a branch commit schedules a run;
    - GC: a blob referenced only on a branch tip, only in a `snap/` tag, only in an uncommitted record in an open worktree, only in a staged proposal on a branch tip — kept; an unreferenced one still deletable; the delete route works while a branch exists;
    - web: the local result text with refs; the server panel warning; the maintenance banner gone (test updated).
14. **Docs** as in Scope.

## Tasks / Subtasks

- [x] **T1 git exec** (AC6): a failed `git()` error carries `stdout` (additive property), so `push --porcelain` results can be read after a partial rejection.
- [x] **T2 Core refs step** (AC1–AC7): `git/sync-refs.ts` (`syncRefs`, ledger read/write, porcelain parser, snapshot fetch, delete rule); `syncWithRemote` calls it after a successful main run; `SyncOptions.refs?: boolean`; `SyncResult.refs`; exports from `git/index.ts`; tests in `git/sync-refs.test.ts`.
- [x] **T3 Scheduler** (AC8): status fields, back-off, branch commits schedule; tests.
- [x] **T4 Routes and web** (AC9): `data-sync.ts` (`last_sync.refs`), scheduler status through `/api/server/sync`; web types, `syncOutcomeText`, `SyncPanel`; tests.
- [x] **T5 Blob GC** (AC10, AC11): `audit.ts` refs + worktrees + `--branches`; route refusal and `other_branches` removed; web banner removed; tests.
- [x] **T6 Docs** (AC14).
- [x] **T7 Full run:** `pnpm build`, `pnpm -s typecheck` (exit code), `pnpm lint` (0 errors), `npx vitest --run --maxWorkers=4`, Playwright (own server on 3997).

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor; reviewed commit 94011be): 22 patch, 0 defer, 3 dismissed (ref tips scanning only `attachment-records/` and `staging/` — only attachment records carry a `sha256`, the "extra refs" are duplicate copies in that same folder; first-push timeout on long branch history — speculative, a branch's history is mostly main's, pushed just before; snapshots pushed by hand before 29.10 and deleted since coming back on the first sync — it restores data, never loses it). Would-be decisions were resolved with the conservative option (noted inline). Left open for the owner, unchanged: deleting a snapshot in the app does not delete it on GitHub.

- [x] [Review][Patch] Blob GC deleted files used only by refs on the remote (another copy's branches and `discarded/`/`merged/` tags, branches deleted here but kept on GitHub); the removed 29.4 guard made it reachable — decision: before a delete (route and `blobs:gc`) list every branch and tag on the upstream's remote, fetch missing tips into `refs/rootline-gc/*` (removed after), read them as references (unreadable → fatal), refuse when any stays unreadable; remote-tracking refs count too [packages/core/src/attachments/audit.ts:186, packages/server/src/routes/blob-maintenance.ts:231]
- [x] [Review][Patch] Ledger keyed by remote name only: a repointed remote (or a branch deleted on GitHub by hand) never got unchanged refs again, and leases ran against the wrong remote — decision: key `<remote>@<URL fingerprint>` plus one `ls-remote` per run that drops entries the remote no longer has; pre-review entries adopted only where the remote has that very SHA [packages/core/src/git/sync-refs.ts:165]
- [x] [Review][Patch] Ledger written once at the end: a crash after a push lost ownership; a push the remote took but the ledger missed made the next lease stale forever [packages/core/src/git/sync-refs.ts:268]
- [x] [Review][Patch] Concurrent refs runs clobbered the ledger (read, network, whole-file write) [packages/core/src/git/sync-refs.ts:164]
- [x] [Review][Patch] Permanent refusals (same name with other history, moved by someone else, tag clash) retried forever on the back-off, holding up every other ref, with no remedy shown — decision: a separate `conflicted` count (never overwritten, not on the back-off), `refs_conflicted` in the status, a remedy line in Settings → Server and the local sync text [packages/core/src/git/sync-refs.ts:205, packages/server/src/git-sync/scheduler.ts:274, packages/web/src/features/server/ServerForms.tsx:337]
- [x] [Review][Patch] An identical remote branch this copy never pushed (porcelain `=`) was claimed as "ours", so it could later be forced or deleted — decision: not claimed [packages/core/src/git/sync-refs.ts:103]
- [x] [Review][Patch] `git()` errors attached `stdout` as an enumerable property: a logged error object could carry file contents (NFR21) [packages/core/src/git/exec.ts:108]
- [x] [Review][Patch] Remote deletes trusted the ledger and the local `refs/remotes/origin/main`, not what the remote has now — now the keeping tag must be on the remote (same object) or the tip in the remote's main per the run's `ls-remote` [packages/core/src/git/sync-refs.ts:229]
- [x] [Review][Patch] Snapshot fetch was one all-or-nothing, unchunked fetch (one clash or race failed every snapshot, every run) — now via `refs/rootline-fetch/*`, create-only `update-ref`, chunks of 100 [packages/core/src/git/sync-refs.ts:192]
- [x] [Review][Patch] Refs back-off step not persisted (restart → 1 minute again); a past retry time shown as "Trying again after <past>"; `kept` never shown [packages/server/src/git-sync/scheduler.ts:59, packages/web/src/api/data-sync.ts:45]
- [x] [Review][Patch] "Sync now" could not retry the refs step during its back-off (up to 60 minutes after the owner fixed the cause) [packages/server/src/git-sync/scheduler.ts:208]
- [x] [Review][Patch] Branch backups pause while main is in conflict or blocked, and nothing said so — decision: keep D5 (refs only after a successful main run), say it in the paused panel [packages/web/src/features/server/ServerForms.tsx:322]
- [x] [Review][Patch] A branch write in an open worktree was not serialised with the GC delete (main's lock only) — the delete now holds every open worktree's write lock, after main's, from the re-check to the last delete [packages/core/src/attachments/audit.ts:403]
- [x] [Review][Patch] A snapshot name deleted here but kept on GitHub could be reused and then never pushed — decision: refuse creating it (409 `snapshot_exists`, "still on GitHub"); deleting on GitHub stays the owner's call [packages/core/src/git/snapshots.ts:211]
- [x] [Review][Patch] An unreadable ledger was silently treated as empty and overwritten — now renamed `pushed-refs.json.unreadable-<ms>` and reported once (nothing is deleted on the remote that run) [packages/core/src/git/sync-refs.ts:77]
- [x] [Review][Patch] Offline partway: every chunk and every failed delete waited out the network timeout (one `ls-remote` per delete) — the rest is skipped after a network failure, deletes use the run's single listing [packages/core/src/git/sync-refs.ts:124]
- [x] [Review][Patch] `SyncOptions.branch` other than main was ignored by the refs step (main pushed as an ordinary branch) [packages/core/src/git/sync-refs.ts:58]
- [x] [Review][Patch] Branch name rule not applied before pushing (AC1) — decision: names outside the rule are not sent and counted as `conflicted` with a "rename it" message (visible, not silent) [packages/core/src/git/sync-refs.ts:154]
- [x] [Review][Patch] Failures over-counted when the remote was unreachable (a failed `ls-remote` counted 1 even with nothing to send) [packages/core/src/git/sync-refs.ts:176]
- [x] [Review][Patch] Branch open/create/discard, review requests and snapshot creation (no transaction commit) did not schedule a backup — `notifyRefsChanged` / `onRefsChanged` in core, heard by the scheduler [packages/core/src/git/branch-open.ts:267]
- [x] [Review][Patch] "Removed … (their last state is kept as a tag)" was wrong when main keeps the tip — "kept on GitHub" [packages/web/src/api/data-sync.ts:51]
- [x] [Review][Patch] No test for a remote tag with the same name and another object, nor for an identical remote tag counting as pushed (AC2) [packages/core/src/git/sync-refs.test.ts]

## Dev Notes

### Guardrails

- **Never run git against the owner's data repo or its remote.** Tests create temp repos (`mkdtemp`) with local bare remotes (`git init --bare`), as `sync.test.ts` does.
- **Main's behaviour must not change.** Every existing `sync.test.ts` case stays green untouched; the refs step runs after main's run returns and only adds `refs` to the result.
- **Deletion safety (hard rule):** the app deletes a remote ref only when (a) this copy pushed it (ledger), (b) it is gone locally, (c) the lease matches what this copy pushed, and (d) its tip is preserved on the remote (a pushed `discarded/`/`merged/` tag or origin/main contains it). Tags are never deleted remotely. Main is never force-pushed or deleted.
- **Privacy:** ref names are free text (NFR21). Logs and status carry counts only; the ledger lives in the state folder (gitignored / outside the repo).
- **Background work names main** (spec §3): the refs step runs in main's repo (`dataRepoRoot`); worktrees share the ref store, so every branch is visible from there.
- **No new dependency, no schema change, no new route/tool.** New status fields are additive.

### What exists today (dev at 5f31c7a)

- `core/src/git/sync.ts` `syncWithRemote(opts)`: fetch main outside the lock → under `withRepoWriteLock(repo, 'git-sync')` ff / merge / index refresh → push `HEAD:refs/heads/main` outside the lock (one retry on a rejection). Outcomes `up-to-date | pushed | pulled | merged | conflict | blocked | offline | auth-failed | no-remote | busy`. `classifyGitNetworkError` gives plain messages. Used by the scheduler (server mode) and `routes/data-sync.ts` (local mode, `POST /api/sync`).
- `server/src/git-sync/scheduler.ts` `GitSyncScheduler`: interval + debounce after commits (skips commits whose `info.branch` is not main: "29.10"), back-off list `[1,2,4,8,16,32,60]`, status persisted in `<state>/git-sync.json`, `finalPush` at shutdown with `pushOnly`.
- `core/src/attachments/audit.ts`: references = attachment records on disk (main's checkout) ∪ staged `create_attachment` proposals on disk ∪ outbox ∪ `taggedReferences` (tips of `discarded/`, `merged/`, `snap/` tags via `ls-tree` + `cat-file --batch`); grace: `recentlyReferenced` (`git log` of HEAD over `attachment-records/`) and the upload ledger. `routes/blob-maintenance.ts` refuses deletes off main, while other branches exist (29.4 stop-gap: "until 29.10"), and unless level with the upstream.
- Branch worktrees: `stateDir/worktrees/<key>/tree` (29.4), registered with `git worktree add`; a branch write commits at once (29.5), but a crash can leave a dirty worktree (never removed).
- Tags: `discarded/<branch>/<time>` (29.4 discard), `merged/<branch>/<time>` (29.6, annotated), `snap/<slug>` (29.2, annotated, never moved; owner delete, web only).
- Owner's data repo (architecture survey 2026-12-31, counts only): 2 local branches, 1 tag.

### Design decisions (for the unattended build; the owner checks them)

- **D1 — Ledger instead of `refs/remotes/origin/*` as the lease source.** The spec says git keeps the last pushed SHAs as remote-tracking refs. A clone's default fetch refspec (`+refs/heads/*:refs/remotes/origin/*`) fills those refs with every remote branch whenever someone runs `git fetch` by hand, so they can't tell "this copy pushed it" from "someone else made it on GitHub": used as a lease they would let the app overwrite or delete branches it never owned. The app keeps its own ledger (`<state>/pushed-refs.json`) and still updates `refs/remotes/origin/<branch>` for people using git.
- **D2 — First push of a branch is not forced.** A branch this copy never pushed may exist on GitHub with other history (made on the Mac, or by hand). The first push is a plain push: it creates the branch or fast-forwards it; anything else is refused and reported (`refs.failed`), and nothing on GitHub is overwritten. From then on the lease is what this copy pushed.
- **D3 — A remote branch is deleted only when its tip is safe elsewhere on the remote** (a pushed `discarded/`/`merged/` tag, or origin/main). A branch deleted by hand with `git branch -D` (no tag) stays on GitHub, counted as `kept`, so GitHub keeps the only copy.
- **D4 — Snapshots: pushed, never deleted remotely, not fetched back after a local delete.** The spec fetches `refs/tags/snap/*`; a plain tag fetch would bring back a snapshot the owner deleted here, and a clobbering tag breaks git's fetch. So: `ls-remote`, then fetch only the slug-named snapshots missing here that the ledger doesn't know. Deleting a snapshot here leaves its copy on GitHub (delete it there by hand if wanted).
- **D5 — The refs step runs only after a successful main run**, and after main's push. An offline or conflicted main skips it (the same remote would fail anyway, and a conflict wants the owner's attention first).
- **D6 — Commits on branches schedule a sync** (the scheduler filtered them out until 29.10), so an agent's branch is backed up within the debounce.

### Previous story intelligence

- 29.4–29.7: routes about the repo as a whole (sync, blobs, branches) run on main; names never logged (worktree `<key>` only); tests use real temp repos (`git/test-repo.ts`, `branch-context.test.ts`); branch writes commit at once; discard tags the tip then deletes the branch with its old value checked; merge tags `merged/…` annotated; blob clean-up "always keeps files used by `discarded/*` and `merged/*` tag tips" and snapshots (29.2). Known flake: `blob-maintenance.test.ts` "the delete waits for an upload holding the gate".
- `pnpm -s typecheck` is silent on failure: judge by exit code. Rebuild core (`cd packages/core && npx tsc -b`) before server tests.

### Project Structure Notes

- New: `packages/core/src/git/sync-refs.ts`, `sync-refs.test.ts`. Changed: `git/exec.ts`, `git/sync.ts`, `git/index.ts`, `attachments/audit.ts` (+ test), `server/src/git-sync/scheduler.ts` (+ test), `server/src/routes/data-sync.ts`, `server/src/routes/blob-maintenance.ts` (+ test), web `api/data-sync.ts`, `api/server-setup.ts`, `api/blob-maintenance.ts`, `features/server/ServerForms.tsx`, `features/maintenance/FreeUpSpace.tsx` (+ tests), docs.

### References

- docs/design/git-refs-spec.md §2, §3, §7, §9 as built, §10, §13.
- _bmad-output/planning-artifacts/architecture.md ADR-P6 decisions 10, 11; ADR-P5 decision 7 (sync, never a rebase).
- docs/operating/backup-restore-procedure.md (refs in an export), blob-store.md, running-with-docker.md "Keeping GitHub in sync", unraid.md, running-natively.md.
- _bmad-output/project-context.md; docs/ui/ui-rules.md (counts, no names; tokens).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

### Completion Notes List

- 2027-01-01: Ultimate context engine analysis completed - comprehensive developer guide created.
- No UI mockup task in this story (two status lines and one removed banner); the wording follows the existing sync panels.
- Core: `git/sync-refs.ts` `syncRefs` (ledger `<state>/pushed-refs.json`, `push --porcelain` parsing in chunks of 100, snapshot fetch by name, delete rule), called by `syncWithRemote` after a successful main run; `SyncOptions.refs`, `SyncResult.refs`. `git()` errors now carry `stdout` (additive). 11 tests in `sync-refs.test.ts` against temp bare remotes (push once, lease after discard+reopen, lease refused when the remote moved while main still pushes, a never-pushed branch not forced over other history even in the same push as a leased one, remote delete after the discarded tag, kept without a tag, ff-merged branch deleted, a branch this copy never pushed never deleted even when `git fetch` tracks it, a pre-receive hook refusing refs doesn't block main and the error carries no names, snapshot fetch and no resurrection, `refs: false` / `pushOnly` / offline) plus the porcelain parser. All existing `sync.test.ts` cases unchanged and green.
- Server: scheduler `refs_failed` / `refs_retry_at`, separate back-off (1…60 min) passing `refs: false` while it runs, branch commits schedule a run (the 29.4 test inverted); `POST /api/sync` returns `last_sync.refs` and logs counts only. Blob GC: `refReferences` (every local branch but main + three tag kinds, `attachment-records/` and `staging/`), `worktreeReferences` (records and proposals on disk in every worktree but main's), `git log --branches` for recent use; delete route no longer refuses for other branches, `other_branches` dropped. Tests: scheduler (2), data-sync route (1), blob audit (3: branch tip, uncommitted record in a worktree, proposal at a branch tip), blob-maintenance route (1).
- Web: `refsSyncText` in `syncOutcomeText` (warning severity when some failed), Settings → Server warning line `sync-refs-failed`, the maintenance "other branches exist" banner removed. Tests: 2 new in `GitHubSyncPanel.test.tsx`, the 29.4 maintenance test inverted.
- No new route, tool, dependency or schema field; permissions, `local-mode-routes.txt` and MCP pins unchanged (71 tools). MCP instructions untouched (nothing agent-facing changed).
- Decisions / deviations for the owner: D1 (ledger, not `refs/remotes/*`, as the lease and "ours" test), D2 (first push of a branch not forced), D3 (remote delete only when the tip is on the remote in a pushed `discarded/`/`merged/` tag or main; else `kept`), D4 (snapshots fetched by name via `ls-remote`, not re-fetched after a local delete, never deleted remotely), D5 (refs step only after a successful main run), D6 (branch commits schedule a sync). Also: GC reads staging files at branch tips and open worktrees on disk (beyond the spec's "attachment records at the tip"), the conservative direction.
- First start after the upgrade on a copy with a remote: the first successful sync pushes every local non-main branch (non-force) and every `snap/`, `discarded/`, `merged/` tag (non-force). Nothing is deleted on the remote on that run (the ledger is empty, so no remote ref counts as the app's). A same-named remote branch with other history is refused and reported as `refs_failed` (retries with back-off), never overwritten.
- Verification (final run): `pnpm build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); `npx vitest --run --maxWorkers=4` 456 files passed / 2 skipped, 4196 tests passed / 34 skipped, exit 0; Playwright (own server, port 3997, after `npx vite build`) 181 passed / 3 skipped.

- Review verification: `pnpm build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); `npx vitest --run --maxWorkers=4` 456 files passed / 2 skipped, 4220 tests passed / 34 skipped, exit 0; Playwright (own server, port 3997, after `npx vite build`) 181 passed / 3 skipped.
- Code review 2027-01-01 (22 patches applied, 0 deferred, 3 dismissed). Deviations introduced by the review: (1) `RefsSyncResult.conflicted` (new count; same name with other history, or a branch name outside the rule: never overwritten, not on the back-off) and the scheduler status fields `refs_conflicted` / `refs_kept` (additive; web types optional); (2) each refs run starts with one `ls-remote` of the remote's branches and the three tag kinds and decides against it (creates with `--force-with-lease=<ref>:`, drops ledger entries the remote no longer has, records pushes the remote took, never claims an identical branch it didn't push, deletes only while the keeping tag is on the remote now or the tip is in the remote's main); (3) ledger key `<remote>@<URL fingerprint>` instead of the bare remote name (AC4's shape otherwise), saved per push chunk and merged into the file as it is then; pre-review entries adopted only where the remote has that very SHA; an unreadable ledger renamed `pushed-refs.json.unreadable-<ms>`; one refs run per repo at a time; (4) private ref namespaces `refs/rootline-fetch/*` (snapshot fetch) and `refs/rootline-gc/*` (GC, removed after the delete); (5) blob GC delete (route and `blobs:gc`) lists the upstream remote's branches and tags, fetches missing tips and counts them (`extraTips`), refuses when any stays unreadable; `refs/remotes/*` count; the delete holds every open worktree's write lock; (6) `GitSyncScheduler.runNow({ manual })` — "Sync now" (server and local routes) runs the refs step during its back-off; the back-off step is persisted in `git-sync.json` (`refs_failures`, not in the API status); (7) core `onRefsChanged` / `notifyRefsChanged` (branch create/open/discard, review request, snapshot creation) schedule a run; (8) creating a snapshot whose name this copy pushed and deleted (still on GitHub) is refused with 409 `snapshot_exists`; (9) `git()` error `stdout` is non-enumerable; (10) `SyncOptions.branch` passed to the refs step as `mainBranch`. D5 kept (refs only after a successful main run); the paused panel now says branches wait too. Owner decision left open, unchanged: deleting a snapshot in the app does not delete it on GitHub. No new route, tool, dependency or schema field; permissions, `local-mode-routes.txt` and MCP pins unchanged.
- First sync after the upgrade, as reviewed: one extra `ls-remote` per sync; every local non-main branch missing on GitHub is created (create-only lease), a tag missing there is pushed; an identical branch is left alone (not claimed), an identical tag recorded; a branch or tag of the same name with other history is reported as `conflicted` and never overwritten; a remote branch is deleted only if this copy's ledger (or an adopted pre-review entry whose SHA the remote still has) says this copy pushed it, it is gone here, and its tip is in a tag on the remote or in the remote's main; snapshots on GitHub missing here are fetched unless the ledger knows them. A blob clean-up now lists the remote and may fetch objects of branch/tag tips it lacks (temporary `refs/rootline-gc/*`).

### File List

- `_bmad-output/implementation-artifacts/29-10-push-branches-and-snapshots-gc.md` (new)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)
- `_bmad-output/planning-artifacts/architecture.md`
- `_bmad-output/planning-artifacts/epics.md`
- `docs/design/git-refs-spec.md`
- `docs/operating/backup-restore-procedure.md`
- `docs/operating/blob-store.md`
- `docs/operating/running-natively.md`
- `docs/operating/running-with-docker.md`
- `docs/operating/unraid.md`
- `packages/core/src/attachments/audit.ts`
- `packages/core/src/attachments/index.ts` (review)
- `packages/core/src/attachments/remote-tips.ts` (new, review)
- `packages/core/src/git/branch-open.ts` (review)
- `packages/core/src/git/branches.ts` (review)
- `packages/core/src/git/branches.test.ts` (review)
- `packages/core/src/git/snapshots.ts` (review)
- `packages/core/src/git/snapshots.test.ts` (review)
- `packages/core/src/transaction/commit-listeners.ts` (review)
- `packages/core/src/transaction/index.ts` (review)
- `packages/core/src/git/exec.ts`
- `packages/core/src/git/index.ts`
- `packages/core/src/git/sync.ts`
- `packages/core/src/git/sync-refs.ts` (new)
- `packages/core/src/git/sync-refs.test.ts` (new)
- `packages/server/src/attachments/blob-audit.test.ts`
- `packages/server/src/git-sync/scheduler.ts`
- `packages/server/src/git-sync/scheduler.test.ts`
- `packages/server/src/routes/blob-maintenance.ts`
- `packages/server/src/routes/blob-maintenance.test.ts`
- `packages/server/src/routes/data-sync.ts`
- `packages/server/src/routes/data-sync.test.ts`
- `packages/server/src/routes/server-sync.ts` (review)
- `scripts/blobs/gc.ts` (review)
- `scripts/blobs/store-cli.ts` (review)
- `packages/web/src/api/blob-maintenance.ts`
- `packages/web/src/api/data-sync.ts`
- `packages/web/src/api/server-setup.ts`
- `packages/web/src/features/maintenance/FreeUpSpace.tsx`
- `packages/web/src/features/maintenance/MaintenancePage.test.tsx`
- `packages/web/src/features/server/ServerForms.tsx`
- `packages/web/src/features/settings/GitHubSyncPanel.test.tsx`

## Change Log

- 2027-01-01: Story created (ready-for-dev).
- 2027-01-01: Implemented — branches and tags pushed after main with a per-copy ledger, remote deletes only for the app's own preserved branches, snapshot fetch, scheduler refs back-off and status, blob GC over every branch/tag tip and open worktree; docs updated. Status → review.
- 2027-01-01: Code review: 22 patches applied, 0 deferred, 3 dismissed. Status → done.
