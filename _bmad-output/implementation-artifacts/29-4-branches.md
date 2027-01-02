# Story 29.4: Branch model — worktrees, branch context, the switcher rebuilt

Status: done

<!-- Created 2026-12-31 by bmad-create-story. Epic 29, first build story after ADR-P6 (Accepted 2026-12-31, all owner recommendations). Contract: docs/design/git-refs-spec.md §2, §3, §5, §6 (branch selection, list/create/discard only), §12, §13 (29.4 row). Surveyed on dev at 61a474e. Order after this: 29.3 → 29.2 → 29.5 → 29.6 → 29.7 → 29.10 → 29.8 → 29.9. -->

## Story

As the owner (and every family member and agent working with me),
I want to open any branch of the archive beside main and work on several at once, on the Mac and on the Unraid server,
so that an import, an experiment or a hypothesis never disturbs the research on main or anyone else's view, and nobody has to "switch" the whole app.

## Scope

**In:** the branch context (core and server), worktrees under the state folder and their pool, per-branch index seeded from main's, branch selection on every HTTP route (`X-Rootline-Branch`) and MCP tool (`branch`), live events with `branch`, the start-up rules (HEAD on main, `refs/discarded/*` → tags), list/create/discard routes plus `list_branches` over MCP, the 31.2 switcher rebuilt (viewed branch in the URL, per-branch query cache, links keep the branch, server mode too), docs.

**Out (later stories):** writes on a branch applying directly instead of staging, `open_branch` and the open commit with title and purpose, `request_branch_review`, `processed_requests` gaining `branch` (all 29.5); diff (29.3); snapshots and read-only contexts in use (29.2 — but the `readOnly` flag and its refusal are built here); merge (29.6); push of branches and GC across refs (29.10). Until 29.5, an MCP write with `branch` is **staged on that branch**, exactly as 31.2 does today.

## Acceptance Criteria

1. **Core branch context** (`packages/core/src/git/branch-context.ts`, new):
   - `BranchContext = { ref: string; name: string; root: string; mainRoot: string; stateFolder: string; index: IndexDatabase; readOnly: boolean; isMain: boolean }`. For main: `{ ref: 'refs/heads/main', name: 'main', root: mainRoot, stateFolder: stateDir(mainRoot), index: <main index>, readOnly: false, isMain: true }`.
   - `BranchPool` (one per server) with `open(name): Promise<BranchContext>`, `get(name)`, `list()`, `close(name)`, `closeIdle(now)`, `pin(name, reason)` / `unpin`, `closeAll()` (shutdown). Spec §3 steps 1–5:
     - `key` = first 12 hex of sha256(full ref name); folder `<stateDir(mainRoot)>/worktrees/<key>/` holding `tree/` (the worktree), `index.db`, `index-head`, and a small `ref` file with the full ref name (so start-up and `state:move` can map folders back without logging names).
     - Missing worktree: `git worktree prune`, then `git worktree add <folder>/tree <branch>` (run in `mainRoot`, under **main's** write lock, label `refs`). Ensure `STATE_DIR_GITIGNORE` exists in the state folder first (tests that never wrote `index-head` have none; without it main's `git status --untracked-files=all` shows the state folder).
     - Missing `index.db`: under main's write lock, read main's `index-head`, then `VACUUM INTO` main's `index.db` to `<folder>/index.db` (pattern: `config/state-move.ts:134`, then `PRAGMA integrity_check`); write that SHA as the folder's `index-head`. In the copy, `DELETE FROM batches` and `DELETE FROM processed_requests` (main's open batches and replays must not leak; 29.5 makes `processed_requests` global).
     - Catch up: `refreshIndexForPaths(index, root, changedPaths(root, indexHead, HEAD))` with the range `{from, to}` when `from` resolves (so staging uses `refreshStagedWritesForRange`, not a full `rebuildStaging`), else a full `rebuildIndex` + `rebuildStaging`; then write the folder's `index-head`. >2,000 paths → full rebuild, as today.
     - Single-flight per key: concurrent `open(name)` calls share one promise.
     - Pool limits from settings `max_open_branches` (default 8, 1–32) and `branch_idle_minutes` (default 30): opening past the limit closes the least recently used **idle** context; none idle → `BranchError('branch_pool_full', 503)`. Idle = no request for `branch_idle_minutes`, no pin (open batch). Close = `git worktree remove` only if `git status --porcelain` in the worktree is empty (else log a warning with the key and keep it); the index files stay. A closed context reopens by catch-up.
     - `closeAll()` closes index handles (does not remove worktrees).
   - **Explicit state folder everywhere:** `readIndexHead`, `writeIndexHead`, `clearIndexHead` (`git/sync.ts:189,198,358`) and `catchUpIndex`/`catchUpLocalIndex` gain an optional `{ stateFolder }` (default `stateDir(root)`, unchanged for main). Never call `stateDir(worktreeRoot)`: with `ANCESTRY_STATE_DIR` set it **throws** (`config/paths.ts:115` owner check), without it it points inside the worktree.
   - **Ref operations under main's lock:** creating a branch (`git branch <name> main`), deleting it, tagging a discarded tip, `worktree add/remove/prune` all run with `withRepoWriteLock(mainRoot, 'refs')`. Writes inside a worktree use the worktree's own lock (keyed by its realpath, `repo-write-lock.ts:67`), so two branches write in parallel. Lock order when both are needed: main, then branch.
   - **Commit listeners:** `CommitInfo` (`transaction/commit-listeners.ts:30`) gains `branch?: string` (absent = main). `WithTransactionOptions` gains `branch?: string` and `notifyRoot?: string`; `withTransaction` notifies under `notifyRoot ?? dataRepoRoot` with `branch` set. Branch contexts pass `notifyRoot: mainRoot`, so the server's single subscription (`live-events.ts:11`) sees every branch. `flushBatchCommits` and `branches.ts` notifications do the same.
2. **Discard and create** (`packages/core/src/git/branches.ts`, reworked):
   - `createBranch(mainRoot, name, { from = 'main' })`: name rules (`validBranchName` plus: not `main`; not starting with `snap/`, `discarded/`, `merged/`; a D/F clash with an existing ref → `BranchError('branch_exists', 409)`); `git branch <name> refs/heads/main`. No checkout of `mainRoot`.
   - `discardBranch(pool, mainRoot, name, { reasoning, now })`: refuses `main`; pins nothing open; closes the context (removing a clean worktree; a dirty one → `409 branch_dirty`, nothing changed); `git tag -a discarded/<name>/<time> -m <message> refs/heads/<name>` (message: `branch(discard): <name>`, blank line, `reasoning: |` block, `discarded_by:`); `git branch -D <name>`; deletes the folder's `index.db`/`index-head`. Returns `{ discarded_tag }`.
   - `switchBranch` and `resetBranchToMain` are **removed** with their routes. `currentBranch`, `branchStatus` (now also returning `open: boolean` per branch from the pool), `validBranchName`, `notOnMainReason` stay.
   - **Start-up check** `ensureMainCheckout(mainRoot)`: HEAD `refs/heads/main` → ok; another branch and a clean tree (same rule as `workingTreeProblem`, `branches.ts:89`) → `git checkout --quiet main`, log `{ previous_branch_key }` (sha256 key, not the name) and "open it from the branch switcher"; detached HEAD or a dirty tree → refuse to start with 31.2's message. Then `git worktree prune`.
   - **Migration** `migrateDiscardedRefs(mainRoot)`: every `refs/discarded/<b>/<t>` → lightweight tag `refs/tags/discarded/<b>/<t>` on the same commit, then delete the old ref; log the count. Idempotent.
   - `catchUpLocalIndex` stays for main (now always on main after `ensureMainCheckout`).
3. **Server branch context**:
   - `ServerContext` gains `main: { root: string; index: IndexDatabase; stateFolder: string }` and `branches: BranchPool`. **`ctx.dataRepoRoot` and `ctx.index` become accessors** (defined in `buildServerContext` with `Object.defineProperty`) that return the current request's branch context root/index from an AsyncLocalStorage (`server/src/branch/acting-branch.ts`, new: `runInBranch(bc, fn)`, `actingBranch()`), and main's when none is set. Background work (sync scheduler, blob drainer and GC, backfills, extraction queue, shutdown) therefore defaults to main. Test literals that build a plain `ServerContext` keep working unchanged.
   - **App-scoped state uses `ctx.main.root`, never the accessor.** Audit and switch every request-time use of a root for state files: `attachments/render-pdf-thumbnail.ts:121`, `routes/upload-attachment.ts:865` (upload ledger), core `attachments/content.ts:59,71,201` callers (`uploadTmpDir`, `sweepAttachmentTemp`, `withAttachmentFile`), `attachments/audit.ts:381` callers, `routes/server-setup.ts:332`, `routes/blob-maintenance.ts` (GC runs on main only: lock `ctx.main.root`), the PID lock and auth/MCP settings (start-up, already main). Add a guard test (pattern of `config/state-path-guard.test.ts`) that fails when `stateDir(`, `statePath(`, `repoStateDir(`, `indexDatabasePath(` or the upload-ledger helpers are passed `ctx.dataRepoRoot` in `packages/server/src` (allow `ctx.main.root`).
   - Audit for captured roots: no code may read `ctx.dataRepoRoot`/`ctx.index` once at registration and keep it (grep `const { dataRepoRoot` / `= ctx.index` at module or `register*` scope); such captures read main forever.
   - **HTTP resolution:** extend the `onRoute` wrapper (`app.ts:116-126`) so every handler runs inside `runInBranch(await ctx.branches.resolve(request))` in both modes (today it wraps with `runAs` only in auth mode; keep that). `resolve` reads `X-Rootline-Branch`, else the `branch` query parameter (needed for URLs the browser loads directly: attachments, thumbnails, serve-attachment, the SSE stream), else main. Errors as Problem Details: unknown → `404 branch_not_found`; bad name → `400 invalid_branch`; pool full → `503 branch_pool_full`. A read-only context with a write capability (`capabilityFor` not in `read`/`public`/`share_read`/`review`) → `409 read_only_ref` (built now, used from 29.2).
   - **MCP:** at `ListTools` (`mcp-tools/register.ts:373`) inject an optional `branch` string (with a one-line description) into every tool's `inputSchema.properties` (all schemas use `additionalProperties: false`). In the `CallTool` handler (`:380-413`), take `branch` out of `args` before `dispatchTool` (read tools pass args raw to `execute*`, so stripping in `omitMcpExtensions` is not enough), resolve it, and run `dispatchTool` inside `runInBranch`. Errors map to MCP tool errors with the same codes.
   - **Batch buffer per branch:** a batch belongs to the branch it was started on. `BatchCommitBuffer` entries (or the batch row) record the branch; `flushBatch` / `flushBatchesOf` / the shutdown drain (`index.ts:275-300`) flush each batch in its own branch context (open it if closed). The pool pins a context while it has an open batch (unpinned on `end_batch` or flush). A batch started on main cannot receive writes for another branch (`409 batch_branch_mismatch`).
   - **Extraction queue** (`attachments/extraction-queue.ts`): a job records the branch it was queued on and runs inside `runInBranch(open(branch))`; a job whose branch is gone is dropped with a warning.
   - **Git sync scheduler** (`git-sync/scheduler.ts:94`): ignores commit events whose `branch` is set and not `main` (push of branches is 29.10).
   - **Shutdown:** flush batches (per branch), `whenRepoIdle` for main and every open context, `branches.closeAll()`, then main's index close and lock release.
4. **Routes, tools, permissions**:
   - `GET /api/branches` (`read`): `{ branches: [{ name, ahead, behind, open }] }`, main first; no `current` (the checkout is always main). Works in server mode (the `localOnly` 409 at `routes/branches.ts:18-25` goes).
   - `POST /api/branches` (`write`): `{ name }` → creates from main (AC2) → `201 { name }`.
   - `POST /api/branches/:name/discard` (`approve`; refine to "your own branch with `write`" in 29.5 when `opened_by` exists): `{ reasoning }` (required, non-empty) → `{ discarded_tag }`. Web only for now (no MCP tool until 29.5).
   - Removed: `POST /api/branches/switch`, `POST /api/branches/reset`.
   - MCP: `list_branches` (`read`), same output as the GET.
   - `permissions.ts` entries; `auth/local-mode-routes.txt` updated; the pinned MCP tool list (`server.integration.test.ts:109-182`, "exactly the 59 expected tools") gains `list_branches`.
   - `GET /api/health`: `branch` stays (the checkout's branch, now always `main`); add `open_branches: number`. `data-sync.ts` keeps working (checkout is main).
   - MCP instructions (`mcp-text-format.ts:50-52`) replaced: "Branches: the archive has a main branch (the research) and may have others for experiments and imports. Every tool takes an optional `branch`; without it you work on main. `list_branches` lists them. Until review of whole branches exists, your writes on a branch are staged on that branch."
5. **Web: viewed branch** (`packages/web`):
   - **Store:** `src/branch/branch-store.ts` (zustand, like `auth/session-store.ts`): `viewedBranch` (default `main`). The API client reads it: `mergeHeaders` (`api/client.ts:40-55`) adds `X-Rootline-Branch` when not main; `apiHeadContentType` (`:310`) too. The six direct-URL builders (`api/entities.ts:80,85,118,129`, `api/photos.ts:29`; not `blob-maintenance.ts:113`, blobs are content-addressed) append `branch=<name>` when not main; the SSE URL (`live/LiveUpdatesProvider.tsx:123`) does not carry a branch (one stream, filtered below).
   - **URL is the source:** `branch` is URL state (ui-rules §2.1): `useViewedBranch()` reads it with `useUrlState('branch', { defaultValue: 'main' })` and writes the store synchronously during render of the shell (before any query runs for that location). Picking a branch in the switcher navigates with **push** to the same path with `?branch=` (ui-rules §2.3), main removes the param.
   - **Links keep the branch:** new `src/ui/Link.tsx` (`Link`, `NavLink`) and `src/ui/useAppNavigate.ts` (and `Navigate`) that carry the current `branch` param onto every internal `to` unless the target sets one; replace every `react-router` `Link`/`NavLink`/`useNavigate`/`Navigate` import outside `src/ui/` (about 57 links, 41 `navigate(` calls, 15 `<Navigate>`; `EntityLink` included). ESLint (`eslint.config.js`) forbids importing those four from `react-router` outside `src/ui/` (error). Plain hrefs get `hrefWithBranch()`: `ui/Markdown.tsx:109` internal links, `features/artifact/CustodyChainTimeline.tsx:54`, `features/person/ReviewQueueTab.tsx:245` (`window.open`), `features/server/ServerSetupPage.tsx:45` stays main. `useUrlParams().setAll` (`ui/useUrlState.ts`) preserves `branch` (used by `review-queue/use-review-queue-url-sync.ts:100`).
   - **Per-branch query cache:** one `QueryClient` per viewed branch (`api/query-client.ts`: a `Map<string, QueryClient>`, `getQueryClient(branch)`), with the provider in `main.tsx` keyed by branch, so every existing key, prefix invalidation and the 17 `setQueryData`/`getQueryData` sites keep working unchanged. `qc.clear()` on logout clears all clients. `api/names.ts` batching uses the active client. Clients for branches not viewed for 30 minutes are dropped.
   - **Live events:** `ChangedEvent` (`api/sse.ts:28-65`) gains `branch?: string`; `LiveUpdatesProvider` `onEvent` (`:124`) routes an event to the client of its branch (absent = main) and only notifies listeners (`LiveChangeNotice`, `isOwnWrite`) for the viewed branch. The server's `/api/events` payload carries `branch` from `CommitInfo`.
   - **Switcher** (`shell/BranchSwitcher.tsx`): lists branches (GET), marks the viewed one, picking navigates (push) — no POST, no `resetQueries`. Shown in local mode and in auth/server mode for anyone with `read`; hidden only when the list fails. "New branch or discard…" → Settings. Amber tint off main stays (`RootlineShell.tsx:150-151,192-194`, now from the viewed branch).
   - **Settings** (`features/settings/BranchPanel.tsx`, shown with `useCan('write')`): list with open/ahead/behind; "New branch from main" (name field → POST → navigate to it); "Discard branch" (only for a non-main branch, `useCan('approve')`) with a reasoning field in the existing `ConfirmDeleteDialog` pattern → navigates to main afterwards. Move `branchesKey` to `api/branches.ts`.
   - **Banner** (`features/settings/BranchBanner.tsx`): driven by the viewed branch, not `health.branch`: "Viewing branch <name>. Changes here stay on this branch." with "Back to main" (navigates, push).
   - Words per ADR-P6 decision 14 and `docs/ui/voice-and-iconography.md`; no emoji; Material Symbols via `<Icon>`; tokens only; works from 360 px.
6. **Tests** (spec §13, 29.4 row; core on real ephemeral repos, never mocked git):
   - Core: open/seed/catch-up/close; seed drops `batches` and `processed_requests`; pool limit, LRU, idle close, pin; a dirty worktree is never removed; single-flight open; two branches commit in parallel without waiting on each other's lock; ref operations serialize on main's lock; `ANCESTRY_STATE_DIR` set → worktree context works and `stateDir` is never called with a worktree root (spy or a set env pointing elsewhere that would throw); `CommitInfo.branch` reaches a listener registered on main's root; `createBranch` name rules and D/F clash; `discardBranch` tag content and branch deletion; `ensureMainCheckout` (clean → main, dirty → refuse, detached → refuse); `migrateDiscardedRefs` idempotent; state folder `.gitignore` present so main's status stays clean with a worktree inside.
   - Server: resolver (header, query, default main, 404, 400, 503); a table test over `HTTP_PERMISSIONS` that one read route and one write route per area honour the header (writes land in the branch's files and index, main untouched); every MCP tool's schema has `branch` and a read and a write tool honour it; read-only refusal (`409 read_only_ref`) via a context flagged read-only in the test; batches flushed in their branch context (including the shutdown drain); extraction job runs on its branch; live event `branch` field; scheduler ignores branch events; branch routes in server mode (no 409); start-up refuses a dirty non-main checkout; the state-folder guard test; updated pins (tool list, local-mode routes).
   - Web: client adds the header and URL builders the param; switcher navigates with push and no POST; per-branch clients (data cached on main survives a trip to a branch and back); live event for another branch doesn't invalidate the viewed one; links keep `branch` (EntityLink, Link wrapper, `hrefWithBranch`); ESLint rule fires on a direct `react-router` Link import; BranchPanel create/discard; banner.
   - Playwright (`packages/web/e2e`, scratch repo, invented names): create a branch in Settings, view it, edit an invented person on it, switch to main (unchanged), back to the branch (changed); Back returns to the previous branch (ui-rules §2.7); no sideways overflow at 390/768/1280 with the banner shown.
   - Full suite, `pnpm typecheck` (check the exit code), `pnpm lint` green.
7. **Docs:** `docs/operating/running-natively.md` "Working on a branch" rewritten for the new model (no switching, open beside main, discard keeps a `discarded/` tag, branches still not pushed until 29.10, server mode too); `docs/operating/unraid.md` one paragraph (branches on the server; disk per open branch about 125 MB); `docs/ui/ui-rules.md` §1.6 → "The branch switcher sits after the logo (local and server mode; anyone who can read)."; spec §12 table marked "as built" with any deviation; `component-naming.md` if a component is renamed; the "Working branch" line in About/Settings text if present.
8. **Upgrade safety:** after deploying, the owner's checkout on a 31.2 branch (`test` today, clean) starts on main and the old branch is listed in the switcher with its changes; nothing in the data repo changes except `refs/discarded/*` → tags (none exist today) and the HEAD checkout. `state:move` (`config/state-move.ts`) skips `worktrees/*/tree` (copies the folder's `index.db`, `index-head`, `ref`), runs `git worktree prune` afterwards, and documents that worktrees are recreated on next open.

## Tasks / Subtasks

- [x] **T1 Core: state folder parameters** (AC1): `{ stateFolder }` on index-head helpers and catch-up; tests that main behaviour is unchanged.
- [x] **T2 Core: branch context and pool** (AC1): `branch-context.ts` (open, seed, catch up, single-flight, pool, pin, idle close, close, closeAll); `.gitignore` guard; tests with a worktree fixture helper (add `packages/core/src/git/test-repo.ts` for tests only: init `-b main`, commit invented entities, in-memory or file index).
- [x] **T3 Core: listeners and transaction options** (AC1): `CommitInfo.branch`, `notifyRoot`/`branch` on `withTransaction`, `flushBatchCommits`; tests.
- [x] **T4 Core: create, discard, start-up, migration** (AC2): rework `branches.ts`; remove `switchBranch`/`resetBranchToMain` and their tests; new tests.
- [x] **T5 Server: context accessors and ALS** (AC3): `acting-branch.ts`, `ctx.main`, `ctx.branches`, accessors in `buildServerContext`; audit state-file uses to `ctx.main.root`; captured-root audit; guard test.
- [x] **T6 Server: resolution** (AC3): `onRoute` wrapper in both modes; `resolve(request)`; read-only refusal; MCP schema injection and stripping; tests.
- [x] **T7 Server: batches, extraction, scheduler, shutdown** (AC3): per-branch batch flush and pin; extraction jobs with branch; scheduler filter; shutdown order; tests.
- [x] **T8 Server: routes, tool, permissions, health, MCP text** (AC4): new routes, removed routes, `list_branches`, pins, `local-mode-routes.txt`, health `open_branches`, instructions; tests.
- [x] **T9 Web: store, client, URL builders, query clients, live events** (AC5); tests.
- [x] **T10 Web: Link wrappers, ESLint rule, codemod of link/navigate sites, `hrefWithBranch`, `setAll`** (AC5); tests; `pnpm lint` clean.
- [x] **T11 Web: switcher, Settings panel, banner** (AC5); tests; Playwright scenario and Back test (AC6).
- [x] **T12 Upgrade safety and state:move** (AC8); tests (start on a clean non-main checkout; `state:move` with an open worktree).
- [x] **T13 Docs** (AC7).
- [x] **T14 Full run:** `pnpm build`, `pnpm typecheck` (exit code), `pnpm lint`, `npx vitest --run --maxWorkers=4`, Playwright; then the owner's acceptance on the Mac (start on the `test` branch checkout, open it beside main) before the release. *(Full run done 2026-12-31; owner acceptance still open, see Completion Notes.)*

### Review Findings

Code review 2026-12-31 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 4 decision-needed, 26 patch, 0 defer, 6 dismissed.

- [x] [Review][Decision] Anyone who can read opens branches — every `?branch=` of a closed branch runs `git worktree add` + `VACUUM INTO` under main's refs lock; a viewer or a buggy client can fill the pool and the disk. Keep (family server, AC5 "anyone with read") or require `write` to *open* a closed branch (readers view only open ones). **Decided: keep** (read opens); the lease patch makes a full pool safe (503, nothing closed under a request).
- [x] [Review][Decision] Blob clean-up after a discard deletes blobs only the `discarded/*` tag still uses, so "bring it back with git" restores records without their files. Count tag tips as references, or document it. **Decided: count them** (done: `taggedReferences` in core attachments/audit.ts).
- [x] [Review][Decision] Switcher hidden when only main exists (AC5 says shown for anyone with read) — keep hidden and document, or show always. **Decided: keep hidden** (documented in spec §12).
- [x] [Review][Decision] "View" button per row in Settings → Branches is a second way to change the viewed branch (ui-rules §1.2) — remove, or keep with a written reason. **Decided: removed.**
- [x] [Review][Patch] Contexts closed under running requests: no lease for in-flight requests; `makeRoom` evicts any unpinned context instead of only idle ones (AC1), then 503 [packages/core/src/git/branch-context.ts makeRoom/close/closeIdle; server app.ts, register.ts, extraction-queue.ts]
- [x] [Review][Patch] Pool ignores `max_open_branches` / `branch_idle_minutes` settings (AC1) [packages/server/src/context.ts enableBranches; index.ts sweep]
- [x] [Review][Patch] Concurrent opens of different branches exceed `maxOpen` (makeRoom outside lock, before set) [branch-context.ts doOpen]
- [x] [Review][Patch] Discard races open: ref checked before the refs lock; `forget` closes and removes under separate locks; stray folder, resurrected branch via DWIM [branch-context.ts doOpen/forget; branches.ts discardBranch]
- [x] [Review][Patch] Discard does not refuse a branch pinned by an open batch (AC2 "pins nothing open") [branch-context.ts forget]
- [x] [Review][Patch] Half-finished seed reused: seed into a temp file, clean up, integrity check, then rename [branch-context.ts seedIndex]
- [x] [Review][Patch] Seed writes main's HEAD as `index-head` instead of main's `index-head` (AC1); a lagging main index would be claimed current [branch-context.ts seedIndex] — **no change: the finding is reversed on checking.** The app updates main's index on every write without moving `index-head`, so under main's lock the index matches HEAD; recording `index-head` would keep main's newer rows. Reason written in the code and spec §12.
- [x] [Review][Patch] Branch names: double `decodeURIComponent`; non-Latin-1 names break `fetch` headers — encode the header in the client, decode the header only [packages/web/src/api/client.ts; packages/server/src/branch/acting-branch.ts parseBranchName]
- [x] [Review][Patch] `/mcp` ignores `X-Rootline-Branch` though the comment and AC3 say it applies [packages/server/src/app.ts; register.ts]
- [x] [Review][Patch] Batch→branch only in memory: lost on restart (writes then split across branches); pins leak when a batch closes other than by end_batch [packages/server/src/operations/flush-batch.ts]
- [x] [Review][Patch] Extraction jobs on a branch dropped on 503 and not resumed after restart [packages/server/src/attachments/extraction-queue.ts; context.ts]
- [x] [Review][Patch] No staging recovery in branch worktrees: orphan staging files keep a worktree dirty forever (pool 503, discard refused) [branch-context.ts doOpen]
- [x] [Review][Patch] `createBranch` maps every git failure to 409 branch_exists; no `{ from }` option (AC2) [packages/core/src/git/branches.ts]
- [x] [Review][Patch] `migrateDiscardedRefs` deletes the old ref when a same-named tag points elsewhere [branches.ts]
- [x] [Review][Patch] Shutdown: idle sweep interval never cleared; open roots captured once [packages/server/src/index.ts]
- [x] [Review][Patch] `state:move` with a failed rename leaves worktrees registered at the old path; remove clean worktrees before the move [packages/core/src/config/state-move.ts]
- [x] [Review][Patch] `staged`, `batch_started`, `batch_finished` events carry no `branch`; web filters only `changed` (AC5, spec §5) [core staged-writes-hub.ts; server execute.ts, batch-lifecycle.ts; web LiveUpdatesProvider.tsx]
- [x] [Review][Patch] Web does not normalise `refs/heads/` in `?branch=` [packages/web/src/branch/branch-store.ts]
- [x] [Review][Patch] Discard keeps the branch's QueryClient; a recreated same-name branch shows old data [packages/web/src/api/query-client.ts; BranchPanel.tsx]
- [x] [Review][Patch] Start-up log lacks `previous_branch_key` (AC2) [branches.ts ensureMainCheckout; server context.ts]
- [x] [Review][Patch] MCP maps 503 branch_pool_full to a conflict error (AC3 "same codes") [packages/server/src/mcp-tools/register.ts]
- [x] [Review][Patch] Viewed branch bypasses `useUrlState` (ui-rules §2.6): the store must be readable outside React (API client); write the reason in the story and keep it [packages/web/src/branch/*]
- [x] [Review][Patch] Blob UI still shows 31.2 "working branch" messages and ignores `other_branches`; delete control stays enabled (§1.5) [packages/web FreeUpSpace.tsx, GitHubSyncPanel.tsx]
- [x] [Review][Patch] AC6 tests missing: Playwright Back test and overflow with banner at 390/768/1280; resolver 503; permissions table per area; extraction on its branch; scheduler ignores branch commits; client header; URL builders; main cache survives a trip; other-branch event leaves viewed cache; ESLint rule fires; ref ops serialize on main's lock
- [x] [Review][Patch] Docs: ~125 MB per open branch (unraid.md); `state:move` skips worktrees, recreated on next open (running-natively.md)
- [x] [Review][Patch] Nits: dead `busy` in BranchSwitcher.tsx; branch-store comment names App.tsx; `testPlaceId`/`commitTestPlace` write people

Dismissed: `review` capability on read-only refs (it is read-only; approve needs `approve`); `?branch=` stripped by Fastify (no querystring schemas; tested); web writes to the wrong branch during a switch (blur precedes the click, mutations never retry, debounced saves are cleared on unmount); `methods[0]` capability (GET/HEAD share one); SSE gap on remount (queries refetch on mount); the capture-root guard replacement (covered by the registration mapping plus the lease patch).

## Dev Notes

### Guardrails

- **ADR-P6 and the spec are the contract.** `docs/design/git-refs-spec.md` §3, §5, §12; deviations go into the spec's "as built" notes and the completion notes, never silently.
- **Never `stateDir(worktreeRoot)`.** The biggest trap: `stateDir` validates `ANCESTRY_STATE_DIR` against one repo (`config/paths.ts:91,115`) and throws for any other path; without the variable it silently points inside the worktree. Everything that is app state (index of main, upload ledger, temp uploads, thumbnails, blob cache and outbox, auth, settings, PID lock) uses main's root or the context's explicit `stateFolder`.
- **The accessor approach keeps ~350 call sites unchanged** (`ctx.dataRepoRoot` 202, `ctx.index` 149 non-test lines in `packages/server/src`), but only works if nothing captured them at registration and if app-state uses move to `ctx.main.root`. Both audits are tasks, with a guard test.
- **Single-write-path discipline** (project-context §1): every write still goes through `withTransaction` (now with the branch context's root and index). Ref operations (`branch`, `tag`, `worktree`) are git plumbing in core under main's lock — no git CLI outside core.
- **Real git in tests**, never mocks (project-context testing rules). Use invented names only (privacy; the data repo holds real family data).
- **No rebase, no force, nothing pushed** in this story (push of branches is 29.10). The sync scheduler must not react to branch commits.
- **Local mode stays simple:** someone who never opens a branch sees the same app as today, minus the 31.2 "switch" semantics.
- **UI rules** (`docs/ui/ui-rules.md`, persistent fact): one menu per destination (the switcher, plus Settings for create/discard — no third way), URL state through `useUrlState` with push for a branch change, Back test for the new param, names first, 360 px, tokens and Material Symbols only. §1.6 changes in this story (AC7).

### What exists today (dev at 61a474e)

| Area | Today | Where |
|---|---|---|
| 31.2 core | `switchBranch` (checkout + `realign`), `resetBranchToMain` (`refs/discarded/<b>/<t>` + reset), `workingTreeProblem` guard, `catchUpLocalIndex`, `notOnMainReason`, `branchStatus`, `validBranchName` | `packages/core/src/git/branches.ts` (185 lines), tests `branches.test.ts` |
| Index head | `readIndexHead`/`writeIndexHead`/`clearIndexHead` all use `stateDir(root)`; `writeIndexHead` also writes the state-folder `.gitignore` | `core/src/git/sync.ts:186-206,358` |
| Catch-up | `refreshIndexForPaths(index, root, paths, range?)`, >2,000 → full; no range + any `staging/` path → full `rebuildStaging` (slow) | `sync.ts:119-182` |
| VACUUM INTO | only in `state:move` | `core/src/config/state-move.ts:134` (walk at :114 would recurse into worktrees) |
| Write lock | per realpath of root, re-entrant (ALS) | `core/src/transaction/repo-write-lock.ts:60-67,138` |
| Commit listeners | keyed by `path.resolve(root)` (no realpath); server subscribes with main's root | `core/src/transaction/commit-listeners.ts:30,42,47`; `server/src/live-events.ts:10-16` |
| Batch buffer | `Map<batchId, entries>`, entries hold only `relPath`; one per server | `core/src/staging/batch-commit-buffer.ts:29,51-58`; `server/src/context.ts:309` |
| processed_requests | per index db (`request_id` PK) | `core/src/index-db/schema.sql:113`; `transaction/idempotency.ts` |
| Server ctx | `dataRepoRoot` :103, `index` :104, captured at registration by `registerAllRoutes` and `registerAllTools` | `server/src/context.ts:90-178,209-428`; `routes/register.ts:64`; `mcp.ts:28` |
| Request wrapper | `onRoute` hook wraps handlers with `runAs(principal)` (auth mode only) | `server/src/app.ts:116-126`; `auth/acting.ts:20-35` (ALS pattern to copy) |
| MCP dispatch | `CallTool` → `runAs(principal, () => dispatchTool(ctx, …))`; schemas `additionalProperties: false`; `omitMcpExtensions` strips write extras | `server/src/mcp-tools/register.ts:334-413,471-488,640-647` |
| Branch routes | GET/switch/reset, `settings`, 409 in server mode | `server/src/routes/branches.ts:17-74`; `auth/permissions.ts:164-167` |
| Health / sync / GC | `branch: currentBranch()`; `on_main`; GC refuses off main | `routes/health.ts:35`; `routes/data-sync.ts:60-62,86`; `routes/blob-maintenance.ts:203-229` |
| Pins | MCP tools (59); local-mode route tree | `server/src/server.integration.test.ts:109-182`; `server/src/auth/local-mode-routes.txt:8-10`, compared in `auth/auth.integration.test.ts:106` |
| Test contexts | `makeHarness()` (22 files), local `makeCtx()` (31), `buildServerContext({useInMemoryIndex})` (11) | `server/src/mcp-tools/test-harness.ts:40-60` |
| Web branch UI | switcher POSTs switch then `qc.resetQueries()`; panel create/discard; banner from `health.branch`; hidden on 409/403 | `web/src/shell/BranchSwitcher.tsx`, `features/settings/BranchPanel.tsx`, `BranchBanner.tsx`, `api/branches.ts`; tests `features/settings/branches.test.tsx` |
| Web client | all calls through `api/client.ts` (`mergeHeaders` :40-55); guard `api/no-direct-fetch.test.ts` | |
| Direct URLs | `getAttachmentUrl`, `getAttachmentThumbnailUrl`, `getServeAttachmentUrl`, `attachmentFileUrl` (`api/entities.ts:80-129`), `imageRefUrl` (`api/photos.ts:29`), `blobContentUrl` (`api/blob-maintenance.ts:113`), SSE `/api/events` | |
| Query cache | singleton client, ad-hoc keys (~208 literals, ~98 queries), 17 `setQueryData`/`getQueryData` | `web/src/api/query-client.ts:27` |
| Links | raw react-router `Link`/`NavLink` (~57), `navigate(` (41), `<Navigate>` (15), plain hrefs (Markdown, CustodyChainTimeline, `window.open`, `location.assign`) | ESLint `eslint.config.js:11` already bans `useSearchParams` outside `useUrlState` |
| e2e | real server on a scratch `git init -b main` repo with invented seed | `web/e2e/serve.mjs`, `global-setup.ts`, `screens.spec.ts` |

### Design notes for the dev

- **Why accessors plus ALS:** handlers close over `ctx` at registration; re-threading a per-request ctx through ~350 sites and every `execute*` function is a large, risky diff. `auth/acting.ts` already uses ALS for the principal; the branch follows the same pattern. Keep the accessor tiny: `get dataRepoRoot() { return actingBranch()?.root ?? main.root }`.
- **Why one `QueryClient` per branch:** prefix invalidation and exact-key `setQueryData` keep working with no key changes; a key-hash prefix would make prefix invalidation hit every branch.
- **Why link wrappers and an ESLint ban:** a "re-add the param after navigation" effect renders and fetches main for a frame (wrong data, wrong writes risk). Wrappers carry the param before navigation; the lint rule keeps it that way (the project already guards `useSearchParams` and `fetch` the same way).
- **Seeding cost:** `VACUUM INTO` of a 52 MB index takes about a second; worktree add ~1.1 s and 72 MB (measured in 29.1); catch-up is a path diff. A first open of a branch should be ~2–3 s on the owner's data; show the normal loading state.
- **Staging on a branch until 29.5:** an MCP write with `branch` stages inside the branch context (staging files in the branch's worktree, rows in its index), approvals with the same `branch` apply there. This is 31.2's behaviour, kept until 29.5 changes the routing.
- **`processed_requests` until 29.5:** per branch index (seed clears it). Request ids are ULIDs; a cross-branch replay of the same id is not guarded until 29.5.

### Previous story intelligence

- **29.1 (ADR-P6):** measurements (14,214 files, 28.6 MB tracked; `index.db` 52 MB; worktree add 1.1 s / 72 MB; remove 0.7 s; parallel worktree commits fine; a branch can't be checked out in two worktrees). The owner accepted all recommendations, including server mode getting branches and the switcher becoming "which branch this browser views".
- **31.2 (working branch):** the owner tested it on 2026-12-30; the data repo checkout is on a non-main branch today (`test`, 2 local branches in total), so AC8's start-up path will run on the owner's first start. No `refs/discarded/*` exist yet.
- **32.x:** ui-rules and lint guards are errors; Playwright runs in CI at 390/600/768/1280 (`playwright.config.ts`); `useUrlState` is the only URL-state API.
- **28.2:** `ANCESTRY_STATE_DIR` and the owner check — the reason for explicit `stateFolder`.

### Git intelligence

- Recent commits are planning docs (29.1, close-out). The last code touching branches: 31.2 (PR #1 into dev, 83c5038) and 32.8 (GitHub sync, `routes/data-sync.ts`). Release 2.1.0 is the base.

### Latest technical facts

- git 2.98 on the Mac, git 2.47 in `node:24-trixie-slim` (Dockerfile `NODE_IMAGE`): both support `git worktree add/remove/prune`, `worktree remove` refuses a dirty tree without `--force` (use that refusal, never `--force` on a dirty tree), and a branch checked out in one worktree is refused in another.
- `better-sqlite3` 13 (N-API): `VACUUM INTO ?` works on a live WAL database and gives a consistent snapshot.
- React Router 7 (`createBrowserRouter`, `src/router.tsx:115`): `Link`, `NavLink`, `useNavigate`, `Navigate` are the four imports to wrap.
- No new dependencies are needed.

### Project Structure Notes

- New: `packages/core/src/git/branch-context.ts`, `packages/core/src/git/test-repo.ts` (test helper), `packages/server/src/branch/acting-branch.ts` (and a `resolve` module if it grows), `packages/web/src/branch/branch-store.ts`, `packages/web/src/ui/Link.tsx`, `packages/web/src/ui/useAppNavigate.ts`.
- Changed (main ones): core `git/branches.ts`, `git/sync.ts`, `transaction/with-transaction.ts`, `transaction/commit-listeners.ts`, `staging/batch-commit-buffer.ts`, `staging/flush-batch-commits.ts`, `config/state-move.ts`, `index.ts` exports; server `context.ts`, `app.ts`, `index.ts`, `live-events.ts`, `mcp-tools/register.ts`, `routes/branches.ts`, `routes/health.ts`, `routes/upload-attachment.ts`, `routes/blob-maintenance.ts`, `attachments/render-pdf-thumbnail.ts`, `attachments/extraction-queue.ts`, `operations/flush-batch.ts`, `git-sync/scheduler.ts`, `mcp-text-format.ts`, `auth/permissions.ts`, `auth/local-mode-routes.txt`, `server.integration.test.ts`; web `api/client.ts`, `api/entities.ts`, `api/photos.ts`, `api/branches.ts`, `api/sse.ts`, `api/query-client.ts`, `main.tsx`, `live/LiveUpdatesProvider.tsx`, `ui/useUrlState.ts`, `ui/EntityLink.tsx`, `ui/Markdown.tsx`, `shell/BranchSwitcher.tsx`, `shell/RootlineShell.tsx`, `features/settings/BranchPanel.tsx`, `BranchBanner.tsx`, every file importing the four router components, `eslint.config.js`, `e2e/*`.
- Docs: `docs/operating/running-natively.md`, `docs/operating/unraid.md`, `docs/ui/ui-rules.md`, `docs/design/git-refs-spec.md` (§12 as built).

### References

- [Source: _bmad-output/planning-artifacts/architecture.md#ADR-P6 (decisions 1, 2, 5, 6, 14; owner's answers 2026-12-31)]
- [Source: docs/design/git-refs-spec.md §2, §3, §5, §6, §12, §13]
- [Source: _bmad-output/planning-artifacts/epics.md#Epic 29, Story 29.4]
- [Source: _bmad-output/planning-artifacts/prd.md FR78, NFR28]
- [Source: _bmad-output/planning-artifacts/ux-design-specification.md §11.4 (switcher), §11.10]
- [Source: _bmad-output/implementation-artifacts/29-1-git-refs-adr-and-routing-rule.md (measurements), 31-2-working-branch.md]
- [Source: _bmad-output/project-context.md (refs and routing rule, single write path, testing rules); docs/ui/ui-rules.md]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-dev-story.

### Debug Log References

### Completion Notes List

- 2026-12-31: Ultimate context engine analysis completed - comprehensive developer guide created.
- 2026-12-31: Built on `feature/29-4-branches` in a separate app worktree (`~/src/ancestry_manager-29-4`), so the dev server on :3000 never ran half-done code and `ensureMainCheckout` has not yet touched the real data repo.
- **Core:** `BranchPool`/`BranchContext` (`git/branch-context.ts`): worktree per branch at `<state>/worktrees/<sha256(ref)[:12]>/tree`, own `index.db` seeded by `VACUUM INTO` under main's `refs` lock (main's open batches, batch rows and replays dropped), caught up by path diff; single-flight open, LRU at 8, 30 min idle close, pins, dirty worktrees never removed, `forget` for discard. `createBranch`, `discardBranch` (annotated tag `discarded/<name>/<time>` with `reasoning:` block), `ensureMainCheckout`, `migrateDiscardedRefs`; `switchBranch`/`resetBranchToMain` removed. Index-head helpers and `catchUpIndex` take `{ stateFolder }`.
- **Deviation: worktree roots are registered** (`config/branch-roots.ts`). `stateDir()` maps an open worktree root to main's, and `notifyCommitted` re-keys a worktree's commit to main's listeners with `branch` set. Every commit path (transactions, batch flushes, payload edits) is covered without new `withTransaction` options, and no app state can land in a worktree. That replaces the per-call `notifyRoot`/`branch` options and the guard on `stateDir(ctx.dataRepoRoot)` from the story; a guard test bans destructuring `dataRepoRoot`/`index` out of the context instead.
- **Server:** `ctx.dataRepoRoot`/`ctx.index` are accessors over an AsyncLocalStorage (`branch/acting-branch.ts`); `ctx.main`, `ctx.branches` (`enableBranches`, also in the test harness). The onRoute wrapper resolves `X-Rootline-Branch`, then `?branch=`, then main (404 `branch_not_found`, 400 `invalid_branch`, 503 `branch_pool_full`, 409 `read_only_ref` for write capabilities on a read-only context). **Deviation:** routes about the app or repo as a whole (auth, users, tokens, settings, server, sync, blobs, health, branches, events/stream, audit, perf) always run on main, and `/mcp` takes the branch only from the tool's `branch` argument. Every MCP tool schema gets an optional `branch` (copied schemas); it is stripped before dispatch. Batches remember their branch, pin it, flush in it from any trigger (shutdown included), and refuse writes from another branch (409 `batch_branch_mismatch`). Extraction jobs run on their branch. The sync scheduler ignores branch commits. Shutdown waits for every open root, then `closeAll`. The idle sweep runs every 60 s. Quality and stats caches are kept per branch index (`branch/per-branch-state.ts`). Live `changed` events carry `branch`.
- **Routes/tools:** `GET /api/branches` (read, `open` flag, both modes), `POST /api/branches` (write, 201), `POST /api/branches/discard {name, reasoning}` (approve). **Deviation:** the name is in the body, not the path, because branch names contain slashes. `list_branches` (read): the tool count goes from 59 to 60. Health has `open_branches`. MCP instructions rewritten.
- **Blob clean-up:** delete refuses while any branch other than main exists (otherwise files used only there would be deleted). The report has `other_branches`. 29.10 lifts this.
- **Web:** `branch/branch-store.ts` (zustand, synced from the router on every navigation); the client sends `X-Rootline-Branch`; direct URL builders add `?branch=`; one QueryClient per branch, with the provider keyed by branch (the app remounts on switch); logout clears every client; events for branches not viewed only mark that branch's cache stale. `ui/Link.tsx` (`Link`, `NavLink`, `Navigate`) and `ui/useAppNavigate.ts` keep `?branch=` on absolute and relative paths. Codemod over 58 files; the ESLint `no-restricted-imports` rule is an error outside `src/ui/` and tests. `hrefWithBranch` covers Markdown, custody chain and the review-queue `window.open`; `setAll` keeps the branch. Switcher navigates (push, no POST); Settings → Branches lists, creates (then opens) and discards with a required reason; banner says "Viewing branch X. Changes here stay on this branch." with Back to main.
- **Upgrade:** start-up moves a clean non-main checkout to main and refuses a dirty or detached one; `refs/discarded/*` become tags. `state:move` skips clean worktree checkouts, refuses dirty ones, then runs `git worktree prune`.
- **Tests:** core branch-context (10), branches (10), state folder (2), listeners (1), state:move (1); server branch routes and resolution (9) and the guard (1); web Link (4) and branch UI (9); Playwright `e2e/branches.spec.ts` (5 passed, 3 skipped where the switcher sits in the drawer). Full run: build ok, typecheck exit 0, lint 0 errors, Vitest 437 files, 3856 passed and 38 skipped (baseline 3830), Playwright 117 passed and 3 skipped.
- **Open: owner acceptance on the Mac.** The real data repo is on branch `test` today. On the first start with this build, if `test` has no uncommitted changes the checkout moves to main (log: "the data repo was on another branch and is now on main"), and `test` then opens from the switcher. If it has uncommitted changes the server refuses to start until they are committed or undone. Blob clean-up stays refused while `test` exists.
- 2026-12-31 code review fixes (all 26 patches, 4 decisions):
  - **Leases:** `BranchPool.acquire` holds a context for a request (route wrapper, MCP call, batch flush, extraction job); leased or pinned contexts are never closed (checked again synchronously before closing). At the limit the least recently used free context closes, else 503. Ref check, room check and worktree add run under one `refs` lock with a reservation count (no overshoot, no open racing a discard); `forget` waits for a pending open and refuses open batches or running requests (409 `branch_busy`).
  - **Seed** goes to `index.db.seed`, is cleaned and checked, `index-head` written, then renamed into place (a crash never leaves a half index). **Recovery** of orphaned staging files runs when a worktree opens; pending extractions of that branch are queued again; extraction retries on 503.
  - **Pool settings** `ANCESTRY_MAX_OPEN_BRANCHES` / `max_open_branches`, `ANCESTRY_BRANCH_IDLE_MINUTES` / `branch_idle_minutes` (env or toml; `resolveBranchPoolSettings`).
  - **Names:** the web client percent-encodes `X-Rootline-Branch`; the server decodes the header only (query and tool arguments are not decoded twice); web strips `refs/heads/`.
  - **MCP over HTTP** takes the header's branch as each call's default (`extra.requestInfo`); 503 maps to the busy type on HTTP and MCP.
  - **Batches:** batch→branch saved in `batch-branches.json` (main's state folder), forgotten on discard.
  - **Events:** every hub event published on a branch carries `branch`; the web ignores events of branches not viewed (shared and private streams).
  - **Blob clean-up** keeps blobs used by `discarded/*` and `merged/*` tag tips; the web shows "N other branches exist" and offers no delete while they do; 31.2 "working branch" wording replaced.
  - createBranch `{ from }` and real errors; `migrateDiscardedRefs` keeps both tips on a name clash; start-up logs `previous_branch_key`; shutdown stops the idle sweep and waits for every open root (asked again after each wait); `state:move` unregisters clean worktrees before renaming.
  - Web: "View" removed from Settings → Branches; discarding drops that branch's cache; `useUrlState` exception written in branch-store.ts (the API client reads the branch outside React; only navigation writes it).
  - **Tests added:** core pool (leases, parallel opens, forget busy, open-vs-delete 404, stale seed, recover hook, refs lock order), branches (from, migrate clash); server (503 busy HTTP/MCP, GET table over the permission list, one write per area, encoded names, discard with open batch, batch branch after restart, extraction on its branch holding it, proposal/batch events, MCP over HTTP header, start-up refusal/move, scheduler ignores branch commits, tagged blobs kept); web (encoded header, URL builders, refs/heads, caches per branch and drop, other-branch events, ESLint rule, blob screen with other branches); Playwright (branch made in Settings, person edit on branch only, Back to main and Back, links keep the branch, no sideways scroll with banner at 390/600/768/1280).
  - Full run: core+server build ok, web `tsc -b` ok (the web `vite build` was held by the owner's `run.sh` watcher in this worktree, which keeps `dist` current), typecheck exit 0, lint 0 errors, Vitest 441 files 3885 passed 38 skipped, Playwright 129 passed 3 skipped.

### File List

- `_bmad-output/implementation-artifacts/29-4-branches.md`
- `docs/design/git-refs-spec.md`
- `docs/operating/running-natively.md`
- `docs/operating/unraid.md`
- `docs/ui/ui-rules.md`
- `eslint.config.js`
- `packages/core/src/attachments/audit.ts`
- `packages/core/src/canonical-store/path-guard.test.ts`
- `packages/core/src/config/index.ts`
- `packages/core/src/config/paths.ts`
- `packages/core/src/config/settings.ts`
- `packages/core/src/config/state-move.test.ts`
- `packages/core/src/config/state-move.ts`
- `packages/core/src/events/staged-writes-hub.ts`
- `packages/core/src/git/branches.test.ts`
- `packages/core/src/git/branches.ts`
- `packages/core/src/git/index.ts`
- `packages/core/src/git/sync.ts`
- `packages/core/src/transaction/commit-listeners.test.ts`
- `packages/core/src/transaction/commit-listeners.ts`
- `packages/core/src/transaction/index.ts`
- `packages/server/src/app.ts`
- `packages/server/src/attachments/blob-audit.test.ts`
- `packages/server/src/attachments/extraction-queue.ts`
- `packages/server/src/auth/local-mode-routes.txt`
- `packages/server/src/auth/permissions.ts`
- `packages/server/src/context.ts`
- `packages/server/src/git-sync/scheduler.test.ts`
- `packages/server/src/git-sync/scheduler.ts`
- `packages/server/src/index.ts`
- `packages/server/src/live-events.ts`
- `packages/server/src/mcp-text-format.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/mcp-tools/test-harness.ts`
- `packages/server/src/operations/batch-lifecycle.ts`
- `packages/server/src/operations/execute.ts`
- `packages/server/src/operations/flush-batch.ts`
- `packages/server/src/quality/compute.ts`
- `packages/server/src/quality/stats.ts`
- `packages/server/src/routes/blob-maintenance.test.ts`
- `packages/server/src/routes/blob-maintenance.ts`
- `packages/server/src/routes/branches.test.ts`
- `packages/server/src/routes/branches.ts`
- `packages/server/src/routes/health.ts`
- `packages/server/src/server.integration.test.ts`
- `packages/web/src/api/blob-maintenance.ts`
- `packages/web/src/api/branches.ts`
- `packages/web/src/api/client.ts`
- `packages/web/src/api/entities.ts`
- `packages/web/src/api/query-client.ts`
- `packages/web/src/api/sse.ts`
- `packages/web/src/auth/AuthGate.tsx`
- `packages/web/src/auth/AuthScreens.tsx`
- `packages/web/src/features/account/UsersPage.tsx`
- `packages/web/src/features/albums/AlbumsPage.tsx`
- `packages/web/src/features/albums/AlbumsPanel.tsx`
- `packages/web/src/features/albums/PhotoWall.tsx`
- `packages/web/src/features/artifact/ArtifactsListView.tsx`
- `packages/web/src/features/artifact/CustodyChainTimeline.tsx`
- `packages/web/src/features/categories/CategoriesIndexView.tsx`
- `packages/web/src/features/categories/CategoryBrowseView.tsx`
- `packages/web/src/features/categories/CategoryChip.tsx`
- `packages/web/src/features/categories/CategorySidebar.tsx`
- `packages/web/src/features/collections/CollectionsPage.tsx`
- `packages/web/src/features/collections/SourceReader.tsx`
- `packages/web/src/features/disambiguation/PersonDisambiguationLink.tsx`
- `packages/web/src/features/maintenance/FreeUpSpace.tsx`
- `packages/web/src/features/maintenance/MaintenancePage.test.tsx`
- `packages/web/src/features/maintenance/NeedsAttention.tsx`
- `packages/web/src/features/person/CitationPill.tsx`
- `packages/web/src/features/person/EnrichedIdentityHeader.tsx`
- `packages/web/src/features/person/EvidencePeek.tsx`
- `packages/web/src/features/person/FamilyTab.tsx`
- `packages/web/src/features/person/GalleryTab.tsx`
- `packages/web/src/features/person/HeirloomsTab.tsx`
- `packages/web/src/features/person/PersonView.tsx`
- `packages/web/src/features/person/ReviewQueueTab.tsx`
- `packages/web/src/features/person/edit/EditCoreProfilePage.tsx`
- `packages/web/src/features/person/edit/EditHeader.tsx`
- `packages/web/src/features/person/edit/EditRelationshipsPage.tsx`
- `packages/web/src/features/photos/PersonPhotos.tsx`
- `packages/web/src/features/photos/PhotoDetailsPanel.tsx`
- `packages/web/src/features/photos/PhotoViewerPage.tsx`
- `packages/web/src/features/quality/IssueTable.tsx`
- `packages/web/src/features/quality/PeopleScores.tsx`
- `packages/web/src/features/quality/PersonQualityCard.tsx`
- `packages/web/src/features/review-queue/ApproveDialog.tsx`
- `packages/web/src/features/review-queue/EditApproveDialog.tsx`
- `packages/web/src/features/review-queue/RejectDialog.tsx`
- `packages/web/src/features/review-queue/ReviewQueueTable.tsx`
- `packages/web/src/features/review-queue/StagedWriteDetailView.tsx`
- `packages/web/src/features/review-queue/StagedWriteProvenancePanel.tsx`
- `packages/web/src/features/review-queue/use-staged-writes-stream.ts`
- `packages/web/src/features/search/AttachmentSearchResultItem.tsx`
- `packages/web/src/features/search/GlobalSearchBar.tsx`
- `packages/web/src/features/search/SearchResultItem.tsx`
- `packages/web/src/features/server/ServerSetupPage.tsx`
- `packages/web/src/features/server/SyncBanner.tsx`
- `packages/web/src/features/settings/BranchBanner.tsx`
- `packages/web/src/features/settings/BranchPanel.tsx`
- `packages/web/src/features/settings/GitHubSyncPanel.test.tsx`
- `packages/web/src/features/settings/GitHubSyncPanel.tsx`
- `packages/web/src/features/settings/McpSettingsPanel.tsx`
- `packages/web/src/features/settings/branches.test.tsx`
- `packages/web/src/features/smart-groups/SaveSmartGroupDialog.tsx`
- `packages/web/src/features/smart-groups/SmartGroupSidebar.tsx`
- `packages/web/src/features/smart-groups/SmartGroupView.tsx`
- `packages/web/src/features/smart-groups/SmartGroupsList.tsx`
- `packages/web/src/features/source/SourcePeoplePanel.tsx`
- `packages/web/src/features/tree/TreeExplorer.tsx`
- `packages/web/src/features/tree/parts.tsx`
- `packages/web/src/live/LiveUpdatesProvider.tsx`
- `packages/web/src/main.tsx`
- `packages/web/src/router.tsx`
- `packages/web/src/routes/settings.tsx`
- `packages/web/src/shell/BranchSwitcher.tsx`
- `packages/web/src/shell/NavDrawer.tsx`
- `packages/web/src/shell/RootlineShell.tsx`
- `packages/web/src/shell/ShellSearch.tsx`
- `packages/web/src/ui/EntityLink.tsx`
- `packages/web/src/ui/Markdown.tsx`
- `packages/web/src/ui/useUrlState.ts`
- `packages/core/src/config/branch-roots.ts` (new)
- `packages/core/src/git/branch-context.test.ts` (new)
- `packages/core/src/git/branch-context.ts` (new)
- `packages/core/src/git/sync-state-folder.test.ts` (new)
- `packages/core/src/git/test-repo.ts` (new)
- `packages/server/src/branch/acting-branch.ts` (new)
- `packages/server/src/branch/branch-guard.test.ts` (new)
- `packages/server/src/branch/per-branch-state.ts` (new)
- `packages/server/src/branch/startup-checkout.test.ts` (new)
- `packages/web/e2e/branches.spec.ts` (new)
- `packages/web/src/branch/branch-scope.test.tsx` (new)
- `packages/web/src/branch/branch-store.ts` (new)
- `packages/web/src/branch/use-branch-navigation.ts` (new)
- `packages/web/src/ui/Link.test.tsx` (new)
- `packages/web/src/ui/Link.tsx` (new)
- `packages/web/src/ui/useAppNavigate.ts` (new)

## Change Log

- 2026-12-31: Story created (bmad-create-story).
- 2026-12-31: Implemented (bmad-dev-story): branches beside main (worktree pool), per-request branch context over HTTP and MCP, create/discard routes and `list_branches`, viewed branch in the web app (URL state, per-branch caches, branch-keeping links), upgrade safety, docs. Status → review; owner acceptance on the Mac open.
- 2026-12-31: Code review (bmad-code-review): 4 decisions (read opens; count tag tips in blob GC; switcher hidden with only main; View removed), 26 patches applied (one reversed with reason), tests added. Status → done.
