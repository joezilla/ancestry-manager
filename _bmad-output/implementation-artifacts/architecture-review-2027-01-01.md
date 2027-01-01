# Architecture review: ancestry-manager (Rootline), dev @ c9c3327

Date: 2027-01-01. Reviewer: Winston (architect), with five read-only sub-reviews (core, server, web, tests, architecture drift) plus my own dependency and CI check. I re-read the code behind every finding in the Verdict, Top 10 and the HIGH/MEDIUM issues myself. Items still marked *(unverified)* come only from a sub-review. Paths are relative to the repo root unless noted. Nothing in the repo was changed apart from this file.

Raw sub-review notes (more detail, more line numbers): `/Users/mreppot/.claude/jobs/4c65cd23/tmp/winston/{core,server,web,tests,arch}.md`, and Vitest timings in `vitest.json`.

---

## Verdict

The foundations are sound and worth keeping:
- plain files in git as the source of truth
- one operations registry for writes
- a permission table that refuses to start the server when a route is missing from it
- provenance that fails closed
- careful git plumbing with no argument injection found

The Epic 29 work (branches, merge, sync, workspaces) is functionally rich and mostly correct, but it grew by accretion. Rules that should be enforced in one place are enforced in two or three, and the copies have drifted. The result is a handful of real authorization gaps, a few race windows where a ref or ledger is written at the wrong moment, and a lot of review-history comments and duplicated helpers. None of it is structural rot. The most urgent item is security, not complexity: in local mode (the native `./run.sh` setup) the REST API has no Host or Origin check, so a malicious web page can use DNS rebinding to read and change the archive. After that, a short, focused clean-up epic (about 2 to 3 weeks of stories) would pay off more than any new feature. The dependencies are healthy: there are 5 moderate/low advisories, none of them reachable.

---

## Top 10 actions (ranked by value over effort)

| # | Action | Evidence | Why it matters | Size |
|---|---|---|---|---|
| 1 | **Add one global Host/Origin guard in local mode** | `packages/server/src/app.ts:211-229`: the only guard runs when `exposure.networkExposed`, so on the default loopback bind nothing checks Host or Origin. Only `routes/settings-mcp.ts:37` and `routes/blob-maintenance.ts:78-84` check for themselves. | A DNS-rebinding page can read the whole archive (`/api/query`, `/api/serve_attachment/:id`) and approve, merge, discard or sync as the local owner. `POST /api/upload_attachment` is multipart, so even plain cross-site CSRF can store files (up to 500 MB). Fix: an `onRequest` hook that requires `hostAllowed(host, exposure.allowedHosts)` and refuses `sec-fetch-site: cross-site` or a foreign `Origin`, reusing the blob-maintenance guard. | S |
| 2 | **Decide what `direct_execute` means for tokens** | `packages/server/src/routes/write-route-helper.ts:96-113`: it honours `direct_execute: true` for any principal with `write` and records `proposed_by: actingHumanProvenance()`. The same holds in `routes/create-person.ts:63-138` and `routes/attach-portrait-to-person.ts:71-125`. It is pinned as intended by `auth/tokens.test.ts:334-341`. | A personal token with `write` but no `approve` can write straight to main over HTTP, where over MCP the same token would only stage, and the commit says a human did it. This contradicts CLAUDE.md ("agent writes are staged") and GR §4. Either refuse `direct_execute` for `principal.kind === 'token'` (and for agent `x-ai-*` headers), or write the decision into ADR-P4 and record agent provenance. | S |
| 3 | **Enforce branch ownership in one place** | `branchWriteRefusal` is called only from `operations/execute.ts:110` and `routes/write-route-helper.ts:89`, not from the app.ts wrapper next to `workspaceRefusal` (`app.ts:175`). Per-write ownership of an `ai/` branch uses the token *name* (`routes/branches.ts:148,217`). `assertMayChangeBranch` (`branches.ts:192-203`) lets any `approve` holder, including a workspace-only editor, discard, update or request review of someone else's branch. | Three overlapping checks have drifted. Direct routes (todos, saved views, deletes, approve, `update_staged_payload`, create-person) can write on another agent's `ai/` branch. Two users who each name a token "Claude" share a namespace. Fix: call `branchWriteRefusal` in the wrapper, compare `opened_by_id` with the acting principal key, and refuse workspace users in `assertMayChangeBranch`. | S–M |
| 4 | **Close three ref/ledger races in the Epic 29 git code** | (a) `packages/core/src/git/sync.ts:353-359`: after pushing outside the lock, `update-ref <remote>/main HEAD` records whatever HEAD is *now*. A commit that lands during the push makes the next run see a non-ancestor and return "GitHub's history was rewritten; re-clone" (`:303`), and the scheduler pauses. (b) `core/src/git/merge.ts:882-904` with `with-transaction.ts:612`: `update_branch_from_main` records an `ok` idempotency row before `commit-tree`/`update-ref`. If those fail, a retry gets a fake "updated" with no commit from `replayOf` (`merge.ts:439-446`). (c) `core/src/git/branches.ts:201-233`: discard reads `tip` *before* `opts.forget(name)`, which is the step that refuses while a write lease is live. A write that commits in that gap is not in the `discarded/` tag, and `branch -D` drops it (only the reflog keeps it). | (a) is a false alarm that tells the owner to re-clone, which would lose unpushed work. (b) is a silent wrong answer. (c) is silent data loss on a narrow window. Fixes: push and record a sha resolved inside the lock. Record the ledger row only after `update-ref`, or have `replayOf` require a commit. Call `forget` before reading `tip`. | S each (M total) |
| 5 | **Fix the artifact ID prefix: new artifacts still get `A-`** | `packages/core/src/ids/index.ts:72` has `artifact: 'A'`, and `newArtifactId()` (:141) is used by `server/src/operations/create-artifact.ts:219`. Story 13.2's migration renamed every file to `AR-` (`migrations/2026-05-18-attachments-as-entities.ts:201`), and CLAUDE.md lists `AR-`. `entityTypeFromPrefix` (:267) knows only `A`. `todo.schema.json:16` accepts `AR` but not `A`. | Artifacts created since the migration carry the old prefix, a to-do about one fails validation, and code that parses `AR-` ids (e.g. blob history) skips them. Fix: set the prefix to `AR`, map both prefixes, and widen the todo pattern. A migration for `A-` files created since 13.2 may be needed: check the data repo count yourself, locally. | S |
| 6 | **Keep family data and git internals out of logs and 500s** | `packages/server/src/plugins/logging.ts:21,32` logs `request.url` *with the query string* on every request (`/api/search?q=<name>`, `?branch=`, `get_entity?id=`). `plugins/error-handler.ts:80-82` and `mcp-tools/register.ts:717-718` return `err.message` to the client, and `core/src/git/exec.ts:105,130` builds that message from the full git argv plus stderr. | The branch code carefully logs only a `branch_key` (NFR21), but these paths undo that. The data repo holds real family data, and logs end up in Docker, Unraid and support pastes. Fix: log `routeOptions.url` without the query string, send a generic 500 detail with the request id, and put git errors through a redactor. | S |
| 7 | **Route `update_staged_payload` through a transaction** | `packages/server/src/routes/update-staged-payload.ts:282-284` rewrites a tracked `staging/…` file with `fs.writeFile` under the lock and never commits it (the comment at `:315` admits it bypasses `withTransaction`). | This breaks the "one write, one commit" rule (project-context Top-10 #1). Main's checkout is left dirty until some unrelated commit sweeps the file in, which blocks sync ("uncommitted changes to tracked files", `sync.ts:310`) and muddles history. | S |
| 8 | **Fix the History "update from main" stale cache, and the review-queue shortcuts** | `packages/web/src/features/history/HistoryPage.tsx:911` calls `dropQueryClient(b.name)`, which does `clear()` and removes the *active* client from the map (`api/query-client.ts:77-83`). The provider only swaps clients when the branch key changes (`main.tsx:45`), and live updates look the client up in the map (`live/LiveUpdatesProvider.tsx:132`), so the viewed branch shows stale data and gets no live updates. `ReviewQueueView.tsx:189-227`: `a`/`r`/`s` fire while a bulk dialog is open. | These are visible bugs on the two screens the owner uses most for Epic 29. Fix: drop the client only for branches that are *not* being viewed (invalidate otherwise), and ignore the shortcuts while any dialog is open. | S |
| 9 | **Make the flaky and retry-hostile tests deterministic** | `packages/server/src/routes/blob-maintenance.test.ts:221-223` sleeps 50 ms, then asserts `writersWaiting === 1`, but the route runs 3 git commands before it reaches the gate (`blob-maintenance.ts:248,254,277,288`). It failed in this review's run. Playwright retries once in CI (`packages/web/playwright.config.ts:20`), but the specs create fixed names and accept only 201 (`e2e/branches.spec.ts:45,113,137,208,309`), so a retry always fails. `e2e/serve.mjs:20-22` passes the developer's whole environment and starts in a folder with a local `.ancestry-manager.toml`. | The known flake is a test race, not a product bug; `vi.waitFor` fixes it. Retries currently hide nothing and mislead. A local e2e run can touch a real blob store or state folder. | S |
| 10 | **Remove the duplicated direct-write paths and the dead code** | `routes/create-person.ts:69-180` says it "mirrors registerWriteRoute's body verbatim", and `attach-portrait-to-person.ts:81-125` does the same. Both have drifted: no `validateAsync`, no `existing`, no `branchWriteRefusal`. About 1,340 lines of web code nothing imports (`FactsPanel.tsx`, `AttachmentEditor.tsx`, `SourceMetadataEditor.tsx`, `RegionList.tsx`, `routes/import`, `routes/backup`, …). Core has dead exports (`clearBatches`, `getAlbumRow`, `getPhotoRow`, `countOpenTodos`, `changesAhead`, `readLevel`; `gitRevert`/`gitResetHard` used only by tests). Server has `SERVER_VERSION='2.0.2'` unused at `index.ts:31`, `mintRequestId`, and `UPLOAD_ATTACHMENT_MAX_BYTES`. | Each copy is a place where the next security rule gets forgotten; item 3 is the proof. Dead code costs test time and reading time. | M |

Just outside the top 10: rebuilding the PDF text index (Issues, I-9), code-splitting the 2.27 MB web bundle (Complexity, C-6) and the documentation refresh (Architecture drift).

---

## Complexity

Where the weight sits. These are the largest non-test files:

| Lines | File |
|---:|---|
| 1403 | `packages/web/src/api/entities.ts` |
| 1253 | `packages/web/src/features/history/HistoryPage.tsx` (11 components) |
| 1201 | `packages/core/src/git/merge.ts` |
| 1188 | `packages/server/src/operations/create-attachment.ts` |
| 1085 | `packages/core/src/migrations/blob-migration.ts` |
| 1078 | `packages/server/src/mcp-tools/register.ts` |
| 1062 | `packages/web/src/features/person/modals/SourceUploadModal.tsx` |

Epic 29 added about 7,000 lines in `core/src/git` and the branch routes.

**C-1 Rules enforced in several places (the root cause of items 2, 3 and 10).**
- Direct-write logic exists three times (write-route-helper, create-person, attach-portrait).
- The read-capability set is defined three times (`server/src/app.ts:26`, `mcp-tools/register.ts:769`, `branch/workspace.ts:23`).
- The unexpected-property check is rewritten in four branch executors.
- Workspace, branch-ownership and read-only checks are split across the app.ts wrapper, the MCP pre-dispatch (`register.ts:619-676`) and the route bodies.

Recommendation: one "branch write policy" function, called from the HTTP wrapper and the MCP dispatcher, and nothing else.

**C-2 `mcp-tools/register.ts` does three jobs** in 1,078 lines:
- tool JSON schemas
- branch/lease policy
- a ~170-line `dispatchTool` if/switch chain, with error mapping that duplicates `plugins/error-handler.ts`

Split it into a tool table (`name → {schema, capability, run}`) plus one shared problem mapper. That would roughly halve the file and make item 3's check impossible to skip. *(Size estimate from the sub-review.)*

**C-3 Small duplicated helpers in core git:**
- the "commits ahead" count (3 copies)
- rev-parse wrappers (3)
- temp message-file writers (5)
- `oneLine` (3 copies with *different* rules)
- `isAncestor` / `aheadBehind` / `candidatePaths` repeated
- four parsers for indented `key: |` blocks
- slug and branch-name rules copied into `sync-refs.ts` to dodge an import cycle

One `git/refs-util.ts` module removes them. `merge.ts` (1,201 lines; `mergeBranch` about 190, `runTransaction` about 400 lines in with-transaction) should split into plan / apply / ledger.

**C-4 Comment archaeology.** "Review 29.x / Story 29.x" tags:
- 31 in `routes/branches.ts`
- 19 in `register.ts`
- up to 28 in a single core file
- about 1,211 story/review markers in web source

Most narrate review history rather than behaviour. Keep the *why*, drop the story numbers; git blame keeps the rest. This is cheap and makes the code noticeably easier to read.

**C-5 Web duplication.**
- Seven hand-written reason/confirm dialogs (`ReasoningDialog`, `ReasonDialog`, `ConfirmDeleteDialog` with its own field at `HistoryPage.tsx:1021`, Approve/Reject, Bulk approve/reject).
- The merge dialog exists twice (`HistoryDialogs.tsx:272`, `BranchReviewView.tsx:563`) with copy-pasted stale-plan handling.
- Five copies of `relativeTime`, although `ui/format-relative-time.ts` exists.
- Four copies of the panel-hidden localStorage toggle.
- `HistoryPage.tsx:46-48` imports `TitleBar`/`AddFab`/`PanelRow` from *other features' pages*; move them to `ui/`.
- Review-queue URL state uses a zustand store plus a three-way sync effect with disabled lint rules (`use-review-queue-url-sync.ts:58-103`), against ui-rules (URL state only through `useUrlState`).

**C-6 Bundle.** The whole app ships as one 2.27 MB chunk (655 KB gzipped):
- all 40 routes are imported eagerly (`packages/web/src/router.tsx`, no `lazy`)
- react-pdf/pdfjs loads at boot (`main.tsx:12`)
- production source maps are on (`vite.config.ts:47`)

Route-level `lazy()` plus a lazily loaded PDF viewer is a medium-sized, low-risk win for phones.

**C-7 Over-exporting.** About 90 server exports are used only in their own file or by tests. This is not dead code, but it widens the surface a refactor has to respect. Tidy it when touching those files.

---

## Issues

Severity is for this deployment: a single owner plus invited users, local or Docker, with real family data.

| ID | Sev | Issue | Evidence |
|---|---|---|---|
| I-1 | **HIGH** | Local mode has no Host/Origin check (DNS rebinding, CSRF via multipart upload). Top 10 #1. | `server/src/app.ts:211-229` |
| I-2 | **HIGH** (policy) | A token with `write` can write directly to main over HTTP, recorded as human. Top 10 #2. | `routes/write-route-helper.ts:96-113`; `auth/tokens.test.ts:334` |
| I-3 | MEDIUM | The `ai/` branch guard is missing on direct routes; ownership is decided by token name; workspace editors can discard, update or request review of others' branches. Top 10 #3. | `routes/branches.ts:148,192-217`; `app.ts:175` |
| I-4 | MEDIUM | A sync push race produces a false "history rewritten, re-clone" and pauses sync. Top 10 #4a. | `core/src/git/sync.ts:353-359`, `:303` |
| I-5 | MEDIUM | `update_branch_from_main` retry can report success with no commit. Top 10 #4b. | `core/src/git/merge.ts:882-904`, `:439-446`; `transaction/with-transaction.ts:612` |
| I-6 | MEDIUM | Discard can drop a write that lands mid-discard (recoverable only from the reflog). Top 10 #4c. | `core/src/git/branches.ts:201-233` |
| I-7 | MEDIUM | Query strings (names, ids, branch names) are logged; raw git errors are returned in 500s. Top 10 #6. | `plugins/logging.ts:21,32`; `plugins/error-handler.ts:80-82`; `core/src/git/exec.ts:105,130` |
| I-8 | MEDIUM | `update_staged_payload` writes a tracked file without committing. Top 10 #7. | `routes/update-staged-payload.ts:282-315` |
| I-9 | MEDIUM | PDF full-text search is not rebuildable. `attachment_text` is filled only by the extraction queue. Start-up resume re-queues only `pending` (`server/src/attachments/extraction-resume.ts:83`). A fresh clone, a deleted index.db or a backup import loses search text for every attachment already extracted. Branch worktree indexes also probably start without it *(unverified)*. The docs call the index fully derived. | `core/src/index-db/database.ts:140`; `transaction/with-transaction.ts:529-540` |
| I-10 | MEDIUM | New artifacts get `A-` ids; to-dos about them fail validation. Top 10 #5. | `core/src/ids/index.ts:72,141,267`; `todo.schema.json:16` |
| I-11 | MEDIUM | Index updated before the git commit: if the commit fails, the files roll back but the index keeps the new rows. The comment acknowledges this and points to a rebuild. | `core/src/transaction/with-transaction.ts:519` vs `:547-562` |
| I-12 | MEDIUM | A state-folder move can delete uncommitted worktree files: a failed `git status` is treated as clean, then `worktree remove --force` runs *(verified by sub-review, not by me)*. | `core/src/config/state-move.ts:128,182` |
| I-13 | MEDIUM (perf) | `index-head` does not advance on app commits, so every sync re-indexes everything the app committed since the last sync, inside the write lock, with a full rebuild past 2,000 paths. The comment at `sync.ts:121-126` links the full staging rebuild to the 2026-12-30 OOM crash loop *(the link to the crash is not confirmed at run time)*. | `core/src/git/branches.ts:134`; `core/src/git/sync.ts:300` |
| I-14 | MEDIUM (perf) | The branch list is an N+1: about 7 git spawns per branch, serial, with `log main..branch` run twice. The blob audit runs `ls-tree -r` per ref (one more per merge or discard tag) through a 100 MB buffer; blob GC lists the whole store twice (two full R2 sweeps). | `core/src/git/branch-open.ts:363-416`; `core/src/attachments/audit.ts:217-235,437,441` |
| I-15 | LOW–MED | Blob GC does not itself assert that main's write lock is held. Today's callers hold it, but a new caller could delete a blob a fresh record uses. | `core/src/attachments/audit.ts:276-280,436` |
| I-16 | LOW | Branch names in request bodies are only trimmed; revision syntax (`main~1`) reaches `revParse` and fails as a 500 with git stderr. I found no injection: calls use `execFile`, `check-ref-format`, `--end-of-options` and `assertSafeRef`. | `routes/branches.ts:363,390`; `routes/branch-merge.ts:72-76` |
| I-17 | LOW | `mcpToolGate` fails open for a tool missing from the table. Today's table is complete and pinned by test; deny by default anyway. | `mcp-tools/register.ts:1076` |
| I-18 | LOW | Any reader can trigger an unbounded merge-plan computation or open a worktree via `?branch=`. Authenticated DoS only. | `auth/permissions.ts:181`; `app.ts:163` |
| I-19 | LOW (a11y) | 14 places use `outline: 2px solid var(--ring)`, but `--ring` is a box-shadow value (`theme/dark.css:79`), so no focus ring renders. | e.g. `HistoryPage.tsx:590,742` |
| I-20 | LOW | `apiGetText` bypasses the auth-error handling, so an expired session there doesn't send the user to sign-in. About 30 dialogs don't go full screen below `sm`; `100vh` is used where ui-rules want `dvh`; dark mode has hard-coded colours (`person/edit/EditHeader.tsx:53`, `SaveBar.tsx:52`). *(Sub-review; spot-checked only.)* | `packages/web` |
| I-21 | **Owner to confirm** | A six-letter surname that matches the OS login name is the fixture family name in 92 test and fixture files (380 lines across 129 tracked files), sometimes with 18xx/19xx years. If it is your real family name with real relatives, it breaks the CLAUDE.md privacy rule in a **public** repo. If it is a deliberate stand-in, ignore this. I haven't printed it; `grep -ilw <surname>` reproduces the list. | tests throughout |

**Checked and sound:**
- **Permission registry:** `assertRouteListed` runs at startup; the 71 MCP tools are pinned.
- **Tokens:** never reach settings, users, self, maintenance or export.
- **Auth mode:** CSRF protection (same-origin plus `X-CSRF-Token`); httpOnly, lax, secure cookies; login throttles and locks; session ids stored hashed.
- **Attachments:** path-traversal guards on attachment serving (`routes/attachment.ts:111-200`).
- **`/mcp` in auth mode:** bearer-only.
- **Merges:** lock order main then branch is consistent, with no cycle found.
- **Refs:** never force-moved locally.
- **SQL:** parameterised everywhere.
- **Logging:** no `console.log` in core or server.
- **XSS:** markdown and search snippets are rendered safely.

---

## CVEs and dependencies

`pnpm audit --prod` and `pnpm audit` both report **5 advisories: 4 moderate, 1 low. None are reachable.**

| Package (version) | Advisory | Sev | Path | Reachable? | Action |
|---|---|---|---|---|---|
| minimatch 11.0.18 | GHSA-p9q2-3w37-w9wr (compile-time CPU DoS) | moderate | `@fastify/static@11.0.0 > glob@14.0.9`; also `typescript-eslint` (dev) | **No.** `@fastify/static` calls `glob` only when `wildcard: false`; `server/src/plugins/static-spa.ts:73` sets `wildcard: true`. On the dev side it only lints our own files. | Bump when `@fastify/static` updates; optional pnpm override `minimatch@^11.0.25` |
| minimatch 11.0.18 | GHSA-69rp-mmxg-f33g (DFA cache memory) | moderate | same | **No** (same reason) | same |
| @isaacs/nonrecursive-glob-match 1.1.9 | GHSA-69rp-mmxg-f33g | moderate | same, via minimatch | **No** | same |
| glob 14.0.9 | GHSA-ph72-6qx5-m2gq (ignore pattern from unescaped dir name) | moderate | `@fastify/static` | **No** (glob never called with `wildcard: true`) | override `glob@^15.0.14` or wait for `@fastify/static` |
| glob 14.0.9 | GHSA-w4g8-mp59-hhc3 (childrenIgnored bypass) | low | `@fastify/static` | **No** | same |

**Health** (`pnpm outdated -r`):
- **Deprecated: `fluent-ffmpeg` 2.1.3.** It is used only to pin the ffprobe path (`server/src/context.ts:491`), and the Docker image ships no ffmpeg. Replace it with a direct `execFile(ffprobe, ['-print_format','json',…])` and drop the dependency (S).
- **Major versions behind:**
  - react-router 7 → 8
  - TypeScript 5.9 → 7
  - eslint 9 → 10
  - pino 9 → 10
  - pdfjs-dist 4.8 → 6 and react-pdf 9 → 11
  - unpdf 1 → 3
  - ulid 2 → 3
  - @types/node is held at 24 on purpose (override), which is right for Node 24.

  Nothing is urgent. pdfjs-dist 4.8.69 is past the 2024 font-eval RCE fix (CVE-2024-4367, fixed in 4.2.67). Plan the react-router and pdfjs majors as their own stories.
- **Patch/minor drift:** the AWS SDK, vite, tsx, zustand, react-query and ajv are a few patches behind. Batch them.
- **Node:** `.nvmrc` = 24; local is 24.24.0; `engines >=24`. Good (active LTS).
- **Docker base:** `node:24-trixie-slim` (`docker/Dockerfile:7`), a floating tag. Good for picking up patches on rebuild, but builds are not reproducible, and apt packages (`git openssh-client tini ca-certificates libnss-wrapper`) are unpinned. Consider pinning the digest with Dependabot/Renovate bumping it. The image runs as the compose-supplied uid (99:100). Good.
- **GitHub Actions:** pinned to major tags (`actions/checkout@v4`, `pnpm/action-setup@v4`, `setup-node@v4`, `docker/*@v3/v5/v6`, `attest-build-provenance@v2`), not commit SHAs. The workflow-level `permissions: contents: read` and the per-job `packages/attestations/id-token: write` are well scoped, and provenance is attested. Pin the third-party actions (`pnpm/*`, `docker/*`) to SHAs. There is no Dependabot config (`.github/` has only `workflows/` and `readme`); add one for npm, the Docker image and Actions (S).

---

## Tests

The Vitest run (`--maxWorkers=4`) took **169 s** for 464 files and 4,334 tests: 4,299 passed, **1 failed** (the known flake) and 34 were skipped (all gated on environment). The web suite is fast (1,837 tests in 49 s). Server (188 s of file time) and core (146 s) are slow because they start real `git` processes.

The test suite is strong: there are no snapshot tests, no `.only`, and the shared helpers are small (the largest is 201 lines). It also pins the right invariants: the permission table, path guards, CSRF and branch-name validation. Its weaknesses:

1. **Flakes from fixed sleeps.**
   - The blob-maintenance flake is a test race (Top 10 #9).
   - The same file has a second latent race at `:330-343`.
   - About 60 real-time sleeps overall. Some are races (`core/src/staging/concurrency.test.ts:305`, `server/src/git-sync/scheduler.test.ts:94`). Many are "nothing happened after N ms" checks that pass trivially when the machine is slow (`UploadQueueChip.test.tsx:30`, `staged-writes-stream.test.ts:400`, the keyboard tests).
   - `ReviewQueueFilterBar.test.tsx:52` races a real 300 ms debounce; use fake timers.
2. **Slow fixtures.**
   - `sync-refs.test.ts` (21.8 s) and `merge.test.ts` (15.4 s) add a worktree, commit and remove it for every fixture commit.
   - The two "120 items → 3 chunks" bulk tests make 120 commits (5.5 s each), because `BULK_CHUNK_SIZE` can't be injected (`core/src/staging/bulk-approve.ts:44`).
   - Copying a template repo per test, plumbing commits and an injectable chunk size would likely cut 40 to 60 s of file time *(estimate)*.
3. **Over-mocked web tests.**
   - 155 files build their own QueryClient and 116 stub `fetch` by hand.
   - 62 `vi.mock` calls replace the app's own `api/*` modules, and 92 `as never` casts hide shape drift.
   - So nothing checks that the web API clients and the server agree on response shapes.
   - Fix: a shared `test-utils/render.tsx` plus typed fetch handlers, and a few contract tests that drive a web client against `buildApp().inject`.
4. **Gaps on safety code.**
   - `core/src/git/upstream.ts` (the guard that allows destructive blob deletion) has no direct test; ahead, detached, untracked and timeout cases are untested.
   - Also untested: `attachments/remote-tips.ts`; `gitEnv()` stripping `GIT_DIR` and friends (`core/src/git/exec.ts`); the attribution helpers in `server/src/auth/acting.ts`.
   - The fixes in Top 10 #1 to #4 each need a regression test. None exists today, because the bugs are untested windows.
5. **Playwright.**
   - Retries always fail (fixed names).
   - One archive is shared by 4 widths and 3 spec files, with order dependence (`snapshots.spec.ts:28-41,82-86`).
   - A fixed 500 to 600 ms sleep on every page open adds about 2 minutes per CI run.
   - Route checks are named "route 1…24".
   - The narrowest project is **390 px**, while ui-rules require **360 px**.
   - About 17 routes are never visited, including person edit, the photo viewer, places, timeline and settings sub-pages.
   - `serve.mjs` inherits the developer's environment (Top 10 #9).
6. **Duplication.**
   - The bulk approve/reject suites in core and server repeat test titles.
   - The Artifact and Place backlink tests differ by 65 lines.
   - Per-operation "rejects extra properties / missing id" cases could be one table-driven test over the registry.
   - Story-named test files (`12-4-integration.test.ts`, `bulk-approve.13-6.test.ts`, …) scatter one module's tests.
7. **No coverage step** in CI, and Fastify's `FSTDEP023` deprecation warning floods the test output.

---

## Architecture drift

Most drift is in the **docs**, which still describe v0.1 in places. Three items need **code** changes.

**Change the code:**
- **Artifact prefix `A` vs `AR`.** Top 10 #5.
- **`update_staged_payload` bypasses `withTransaction`** (project-context Top-10 #1). Top 10 #7.
- **`attachment_text` is not rebuildable,** although CLAUDE.md, running-natively.md and SD §2 call the index derived. Either make rebuild or startup backfill re-extract, or document the table as a non-rebuildable cache (I-9).
- **Direct-write paths bypass the registry pipeline** (CLAUDE.md "How changes are made"). Top 10 #10.

**Decide, then write it down:**
- **`direct_execute` for tokens** is an undocumented decision that contradicts A:1623 / GR:74 ("web user (`direct_execute`)"). Top 10 #2.

**Change the docs:**
1. **CLAUDE.md:7 and :45**
   - "Over MCP every write is staged" is no longer true. ADR-P6 applies branch writes at once; to-dos, uploads and `export_gedcom_7` are direct. Say so.
   - "No delete tools over MCP": `delete_conclusion` exists (staged, removes a fact, not a record).
2. **Branch context API.** GR:49,64-67, A:1593,1750 and project-context:169 name `openBranchContext` / `resolveBranchContext` and say "never use `ctx.dataRepoRoot` for branch work". As built, `BranchPool` (`core/src/git/branch-context.ts:111`) plus AsyncLocalStorage (`server/src/branch/acting-branch.ts`) make `ctx.dataRepoRoot` *be* the acting branch, so the rule now says the opposite of the real pattern. Add an "As built (29.4)" note and rewrite the rule.
3. **architecture.md**
   - The source tree (A:2140-2480) is v0.1. It lacks `operations/`, `auth/`, `branch/`, `git-sync/` and `blobs/`, and the write pipeline (registry → staged / direct / branch-apply, provenance, `existing`) is described nowhere.
   - ADR-P3 is cited three times but has no section (the write lock exists in `core/src/transaction/repo-write-lock.ts`).
   - Backup encryption (A:754-762, NFR row A:1843) reads as built, but no cipher code exists (Epic 10 is pending).
4. **project-context.md**
   - The stack pins are stale (better-sqlite3 11 → 13, argon2 → `@node-rs/argon2`, zod 3 → 4, react-hook-form / json-schema-to-zod not used, Node "LTS" → 24).
   - These paths don't exist: `core/src/access/share.ts` (share links deferred, but described in the present tense), `json-schema/mcp-tools/`, `vitest.workspace.ts`, `.eslintrc.cjs`, `docs/adrs/`.
   - "No CI in MVP" and "every endpoint is POST /api/<op>" are both outdated.
5. **Specs**
   - IA:125 `auth/hook.ts` should be `auth/plugin.ts`.
   - SD:61 `git-sync/status.ts` doesn't exist.
   - The SD:239/259 healthcheck (curl, 120 s) should match the Dockerfile's Node script with 180 s.
   - BS:16 should add the `cached` driver.
   - GR:33 cites stale line numbers; drop line numbers from specs.
   - `docs/design/rootline-app/PLAN.md` still says "nothing built yet"; mark it historical.
6. **Dead constant:** `BRANCH_OPERATION` (`core/src/git/branches.ts:23`) describes an event GR §5 retired. The server's `parseBranchName` allows 200 characters against the 100-character rule.

**Matches** (verified):
- every route and tool is in the permission table
- token scopes
- session, CSRF and argon2 parameters
- loopback by default and no CORS
- provenance fails closed
- AI evidence defaults to `surety: medium`
- the bounded idempotency ledger with a branch column
- `stateDir()` is the only source of state paths
- ULID format
- ADR-P6 ref layout (`refs/heads`, `refs/tags`; transient fetch refs cleaned up)
- the worktree pool (8, 30 min idle)
- single-parent merge commits with `merged_from` / `merge_base` / decisions
- lock order main then branch
- the sync ledger with force-with-lease and never a force-push of main
- the BlobStore interface and key layout
- the Docker image shape

---

## What is good and should be kept

- **Files in git as the truth, with SQLite as a derived index.** It is simple and inspectable, and the reason backups and branches were feasible at all.
- **The permission registry fails closed at startup** (`auth/permissions.ts:340`), and tests pin the full tool and route lists. This is the single best guard in the codebase. Extend the same idea to branch policy (C-1).
- **The operations registry pipeline** (`parseArgs → validateAsync → existing → buildPayload → apply`) with `unchanged` / `exists` / `already_proposed` answers and `_request_id` replay. It is well thought out for agent retries; make every write path use it.
- **Git hygiene:**
  - `execFile` everywhere and `check-ref-format` validation
  - `--end-of-options` / `assertSafeRef`
  - hashed worktree folder names (no traversal)
  - refs never force-moved locally
  - merges as single-parent commits with decision trailers
  - discards and merges tagged, so they are recoverable
- **Provenance fails closed,** and every commit carries trailers.
- **Privacy awareness in the branch code** (`branch_key` instead of names in logs). Apply it to the two leaky paths in I-7.
- **Auth mode is done properly:** CSRF, hashed session ids, throttles, a dummy verify for unknown users, and a per-user queue.
- **The test culture:** no snapshots, small helpers, invariants pinned, environment-gated skips only.
- **Dependencies and CI:** a lean, current stack; least-privilege workflow permissions; build provenance attestation.

---

## Suggested follow-up: a clean-up epic ("Epic 35: Harden and simplify")

Stories are in suggested order. Sizes: S < 1 day, M 1 to 3 days.

| Story | Title | Covers | Size |
|---|---|---|---|
| 35.1 | Local-mode Host/Origin guard, with tests for rebinding and a cross-site multipart upload | Top 10 #1, I-1 | S |
| 35.2 | Token direct-write policy: decide, implement, document in ADR-P4 / IA §6 / CLAUDE.md | #2, I-2 | S |
| 35.3 | One branch-write policy function (ai/ ownership by `opened_by_id`, workspace users, read-only refs) called by the HTTP wrapper and the MCP dispatcher; deny-by-default `mcpToolGate` | #3, I-3, I-17, C-1 | M |
| 35.4 | Git ref/ledger races: sync push sha, `update_branch_from_main` ledger order, discard `forget` first; each with a regression test | #4, I-4/5/6 | M |
| 35.5 | Artifact `AR-` prefix fix plus a migration check for `A-` files created since 13.2 | #5, I-10 | S |
| 35.6 | Log and error redaction: no query strings, generic 500s, a git error redactor, validated branch names in bodies | #6, I-7, I-16 | S |
| 35.7 | `update_staged_payload` through `withTransaction` | #7, I-8 | S |
| 35.8 | PDF text index: rebuild/backfill `attachment_text` from attachments | I-9 | M |
| 35.9 | Web Epic 29 fixes: History cache drop, review-queue shortcuts with dialogs open, focus ring token, `apiGetText` auth handling | #8, I-19, I-20 | S |
| 35.10 | Move create-person and attach-portrait onto `registerWriteRoute({allowDirect})`; delete dead code in core, server and web | #10 | M |
| 35.11 | Core git utilities module (ahead count, rev-parse, temp message files, `oneLine`, block parser); split `merge.ts`; strip "Review 29.x" comment archaeology repo-wide | C-3, C-4 | M |
| 35.12 | `mcp-tools/register.ts` → tool table plus a shared problem mapper | C-2 | M |
| 35.13 | Web shared dialogs (reason/confirm/merge), `relativeTime`, panel toggle; move cross-feature components to `ui/`; review-queue URL state through `useUrlState` | C-5 | M |
| 35.14 | Code-split routes, lazy PDF viewer, source maps off in the production image | C-6 | S–M |
| 35.15 | Test reliability: `vi.waitFor` for the blob-maintenance flake and the other races, fake timers for debounce, unique e2e names per retry, isolated `serve.mjs` env, a 360 px project, missing routes, no fixed waits | #9, Tests 1 and 5 | M |
| 35.16 | Test speed and shape: template-repo fixtures, plumbing commits, injectable bulk chunk size; shared web render helper plus typed fetch handlers and a few client/server contract tests; tests for `upstream.ts`, `remote-tips.ts`, `gitEnv` | Tests 2 to 4 | M |
| 35.17 | Sync/index performance: advance `index-head` on app commits; batch the branch-list git calls; bound the blob audit | I-13, I-14 | M |
| 35.18 | Documentation refresh: CLAUDE.md MCP staging wording, the branch-context "as built", architecture.md source tree plus write pipeline plus ADR-P3, project-context stack and paths, spec path fixes, PLAN.md marked historical | Architecture drift | M |
| 35.19 | Dependency hygiene: drop `fluent-ffmpeg`, glob/minimatch overrides, Dependabot (npm, Docker, Actions), SHA-pin third-party actions, optional base-image digest pin | CVEs and dependencies | S |
| 35.20 | (Owner) Confirm the fixture surname question; if real, replace it with an invented surname and decide on a history rewrite; add a lint check | I-21 | S |

Stories 35.1 to 35.7 are the "must" set (about a week). The rest can run alongside feature work.
