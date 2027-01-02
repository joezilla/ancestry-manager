# Story 35.15: Test reliability

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story, lane A worktree ~/src/am-lane-a on branch lane/a from dev 178cae3; lanes B (35.14, web bundle/router) and C (35.17, core index/sync) run in parallel, so this story changes tests and test infrastructure and production code only where a test cannot be made reliable otherwise; conservative choices recorded instead of stopping to ask). Sources: epics.md Story 35.15; architecture-review-2027-01-01.md Top 10 #9 and Tests 1 and 5 (with the tests sub-review F1, F3–F7, F9 it cites); deferred-work.md; known flakes from stories 35.9–35.13 (blob-maintenance "the delete waits for an upload holding the gate"; TreeExplorer "re-centring … Back returns"; e2e snapshots.spec "AC26: a snapshot picked in the switcher … Back returns to main"). -->

## Story

As the owner (and every agent that runs the suites),
I want the unit and browser tests to pass or fail for a reason, under load and on a retry,
so that a red run means a real bug, a green run can be trusted, and no run touches a real blob store or state folder.

## Scope

**In:** the blob-maintenance gate race and the other race-to-state sleeps (`vi.waitFor` or an explicit signal instead of a fixed sleep); "nothing happened after N ms" checks made meaningful (first wait for the positive signal that the event could have happened); fake timers for the review-queue filter debounce; the TreeExplorer Back flake; Vitest runs with a clean `ANCESTRY_*`/`GIT_*` environment; Playwright: run-unique names so a CI retry can pass, an isolated `serve.mjs` environment (temp config, state and blob folders, minimal env), no fixed `waitForTimeout`, route checks named by their path, a 360 px project, the unvisited routes, and the snapshots AC26 flake.

**Out (recorded):** slow fixtures, template repos, plumbing commits, injectable bulk chunk size, a shared web render helper and contract tests (Story 35.16); a CI coverage step and the Fastify `FSTDEP023` warning (35.16/35.18); per-spec seeding of the e2e archive (one server per project) — this story makes the shared archive order-independent where a test depended on it, but keeps one server (cost).

## Acceptance Criteria

1. **Blob-maintenance races.** `packages/server/src/routes/blob-maintenance.test.ts`: "the delete waits for an upload holding the gate" waits with `vi.waitFor` until the delete is queued at the gate (`writersWaiting === 1`) instead of sleeping 50 ms; "a staged write waits behind a running delete" and "the delete holds the repo write lock" wait for an explicit signal (the delete reached `store.delete`; a writer is queued at the repo write lock) instead of 100 / 50 ms sleeps; the other "not done yet" checks in the file first wait for the positive precondition. The file passes 20× in a row while other suites load the machine.
2. **Other race sleeps.** `core/src/staging/concurrency.test.ts` ("a flush waits for the write lock"), `server/src/git-sync/scheduler.test.ts:94` and the other race-to-state sleeps found by the grep in Task 7 wait on a signal (promise, `vi.waitFor`, lock waiter count) instead of a fixed delay. If a test needs to observe the repo write-lock queue, core exposes one read-only diagnostic (`repoWriteLockWaiters(dataRepoRoot)`) — the only production change this story makes in core, outside `index-db/` and `git/sync*`.
3. **Negative checks mean something.** Each "nothing happened after N ms" check either waits first for the positive signal (the query resolved, the request was made, the lock was requested) and then asserts absence, or is rewritten with fake timers; listed in the completion notes.
4. **Debounce with fake timers.** `ReviewQueueFilterBar.test.tsx` drives its 300 ms debounce with `vi.useFakeTimers()`/`advanceTimersByTime` (no `sleep(350)`); other debounce tests with real clocks found in Task 7 likewise.
5. **TreeExplorer Back flake.** "re-centring on someone else pushes: Back returns to the previous person" passes 20× in a row under load; the cause is named in the completion notes.
6. **Clean Vitest environment.** Core, server and scripts tests start with no inherited `ANCESTRY_*` variable (except `ANCESTRY_TEST_*` gates) and no `GIT_DIR`/`GIT_WORK_TREE`/`GIT_INDEX_FILE`, so a developer shell (or `run.sh`'s `.env`) cannot point a test at a real blob store or state folder.
7. **Playwright retries can pass.** Every record, branch, hypothesis or snapshot a spec creates carries a run-unique suffix (project plus retry, or a short random id), and every create accepts only success; a `beforeAll` that depended on another project's run (snapshots: "another width's run took it already") no longer does — each project makes its own snapshot and its own after-snapshot change.
8. **Isolated `serve.mjs`.** The e2e server starts with a minimal environment (`PATH`, `HOME`, temp-related and locale variables only) plus `ANCESTRY_DATA_REPO_ROOT`, `ANCESTRY_CONFIG_DIR`, `ANCESTRY_STATE_DIR`, `ANCESTRY_BLOB_DRIVER=local` and `ANCESTRY_BLOB_DIR`, all in one temp folder removed on exit; it never reads a `.ancestry-manager.toml` from a start folder.
9. **No fixed waits.** No `page.waitForTimeout` in `packages/web/e2e/`; `open()` waits on what the test asserts (the shell and the page's own content); the grep over unit tests leaves only listed, justified real-time delays (e.g. lock tests that order timers against timers, simulated slow I/O, `setTimeout(r, 0)` yields).
10. **Route checks name their path.** "no page scrolls sideways" tests are titled by route path (with placeholders), not "route 1…24".
11. **360 px.** A `phone-360` project (360 × 800, touch) runs the sideways-scroll route checks, the menu check and the specs tagged `@narrow` (a subset); the added Playwright time is recorded (before/after) and stays reasonable.
12. **Unvisited routes.** The route list also covers `people/:id/edit`, `people/:id/edit-relationships`, `places`, `places/:id`, `artifacts/:id`, `photos/:photoId`, `albums/:id/photos/:photoId`, `categories/:tag`, `smart-groups/:id` (or its not-found state when no group exists), `timeline`, `collaborators`, `settings/server`, `settings/tokens`, `settings/users`, `account/password`, `history`, `tree/views/:viewId` where seedable; routes that need a mode the e2e server does not run in (e.g. `login`/`setup` in local mode) are named as skipped with the reason. Any overflow found is fixed minimally or recorded.
13. **Snapshots AC26 flake.** "a snapshot picked in the switcher opens read only; Back returns to main" passes 20× in a row (repeat-each) with the fix named.
14. **Verification.** `pnpm -s build`, `pnpm -s typecheck` (exit 0), `pnpm lint` (0 errors), `CI=1 npx vitest --run --maxWorkers=2` twice (both green), the fixed flaky tests 20× under load, full Playwright on `E2E_PORT=3996` after the last change.

## Tasks / Subtasks

- [x] T1 Baseline: full Playwright time on 3996 (before); run the known flaky unit tests in a loop under load to see them fail (AC1, AC5, AC13).
- [x] T2 Blob-maintenance races (AC1, AC2): `vi.waitFor` on gate state; `store.delete` entry signal; `repoWriteLockWaiters` diagnostic in core (`transaction/repo-write-lock.ts` + export), rebuild core.
- [x] T3 Other race sleeps (AC2): concurrency flush test, scheduler test, the others from the grep.
- [x] T4 Negative checks and debounces (AC3, AC4): ReviewQueueFilterBar fake timers; UploadQueueChip, UploadPendingBadge, keyboard tests, GitHubSyncPanel, staged-writes-stream, branch-context, cached.test.
- [x] T5 TreeExplorer flake (AC5).
- [x] T6 Vitest env setup files for core, server, scripts (AC6).
- [x] T7 Grep for remaining fixed sleeps; list the justified ones (AC9).
- [x] T8 Playwright (AC7–AC13): `serve.mjs` isolation; a shared e2e helper (`e2e/helpers.ts`: `open`, `uniq`, headers); unique names; snapshots per project; route titles; 360 project and `@narrow` tags; new seed records (place, artifact, photo, smart group) and routes; AC26 fix.
- [x] T9 Verification and repeat-run evidence (AC14).

### Review Findings

Code review 2027-01-01 (Blind Hunter 22, Edge Case Hunter 9, Acceptance Auditor 8 = 39 raw; deduplicated to 30): 23 patches, 4 deferred, 3 dismissed. Reviewed commit 1bf896c; patches applied after merging dev (195341d) into lane/a.

- [x] [Review][Patch] Bulk-approval busy test could attach its holder to chunk 1 instead of chunk 0 (polling `isRepoWriteLocked` sees any chunk) [packages/core/src/staging/concurrency.test.ts] — ordered by the lock queue: a first holder keeps the lock while chunk 0 queues with a long limit, a second holder queues behind chunk 0, then the limit drops to 100 ms. Proven: fails when bulk-approve rethrows busy errors.
- [x] [Review][Patch] "Nothing lands after return" resolved at once via `whenRepoIdle` (weaker than the old sleep) [concurrency.test.ts] — idle, then a 50 ms window for a stray fs write; listed as a justified delay.
- [x] [Review][Patch] Big-blob background fill: one `setImmediate` was no proof the fill had decided [packages/core/src/blobs/cached.test.ts] — a probe store's `close()` waits for every fill. Proven: fails when the size check is removed.
- [x] [Review][Patch] `stop()` test: fixed 250 ms sleep without a positive precondition (AC3) [cached.test.ts] — waits until the in-flight upload finished, then the window, and asserts no put started. Proven: fails when the drainer ignores stop.
- [x] [Review][Patch] Fake timers never shown to reach the scheduler [packages/server/src/git-sync/scheduler.test.ts] — `vi.getTimerCount()` before/after commits and conflict. Proven: fails when a conflict keeps its timers.
- [x] [Review][Patch] `whenQueriesSettle` could report settled between a parent query and the dependent query it enables [packages/web/src/test-utils/queries.ts] — loops until a yield adds no query and starts no fetch.
- [x] [Review][Patch] UploadPendingBadge "nothing can poll" checked in zero time [UploadPendingBadge.test.tsx] — fake clock (real time still flows) advanced 12 s past the 5 s interval. Proven: fails when the queue keeps polling.
- [x] [Review][Patch] serving-range: end of the reader's stream is not the cache entry [packages/server/src/routes/serving-range.test.ts] — waits for `localPath`.
- [x] [Review][Patch] staged-writes-stream barrier waited for `staged` only [staged-writes-stream.test.ts] — waits for the barrier's `changed` too.
- [x] [Review][Patch] clean-env missed git identity/config variables; schema and web projects lacked it [test-support/clean-env.ts, packages/schema/vitest.config.ts (new), packages/web/vitest.config.ts] — also `GIT_AUTHOR_*`/`GIT_COMMITTER_*`, `GIT_CONFIG_PARAMETERS`/`COUNT`/`KEY_n`/`VALUE_n`, `GIT_CEILING_DIRECTORIES`, `GIT_QUARANTINE_PATH`; every test project loads it. Decision: `GIT_CONFIG_GLOBAL`/`SYSTEM` kept (CI's identity); the comment says gated suites must use `ANCESTRY_TEST_*`.
- [x] [Review][Patch] serve.mjs leaked its temp folder (no cleanup on a failed seed step; removal under a running server; Playwright SIGKILLs the web server) [packages/web/e2e/serve.mjs, playwright.config.ts] — try/catch around setup, remove after the server exited (SIGKILL after 5 s), `gracefulShutdown: SIGTERM`. 129 leftover `rootline-e2e-*` folders from earlier runs were seen in TMPDIR.
- [x] [Review][Patch] serve.mjs env dropped NODE_OPTIONS / NODE_EXTRA_CA_CERTS, and the extra variables it sets were not in Deviations (AC8) [serve.mjs] — both kept; CI and NODE_ENV stay out on purpose; Deviations updated.
- [x] [Review][Patch] Keyboard negative checks assumed every dialog opens synchronously [StagedWriteDetailView.keyboard.test.tsx] — the a, r and e positive tests now assert synchronously.
- [x] [Review][Patch] BranchReview focus test checked every query, not the plan [BranchReview.test.tsx] — settle first, assert the plan key only, settle again. Proven: fails with `refetchOnWindowFocus: 'always'`.
- [x] [Review][Patch] `gate.shared` monkeypatch never restored [blob-maintenance.test.ts] — try/finally.
- [x] [Review][Patch] QualityPage kept two columns below sm and broke "Inconsistencies" mid-word, against ui-rules §4.4 with no written reason [packages/web/src/features/quality/QualityPage.tsx] — cards stack below sm (two from sm, four from md); `overflowWrap: 'anywhere'` removed.
- [x] [Review][Patch] PlaceEditor debounce waited on the real clock with a 1 s limit (AC4) [packages/web/src/ui/PlaceEditor.test.tsx] — fake timers, 299 ms / 300 ms. Proven: fails with a 100 ms debounce.
- [x] [Review][Patch] Route checks passed on not-found, redirect and empty screens; seed IDs unchecked; `letters` never seeded (AC12) [e2e/screens.spec.ts, helpers.ts, global-setup.ts] — `expectScreenRendered` (same path, no not-found/error state or error alert, a seeded marker where there is one); global-setup validates every seed ID's prefix; the source is tagged `category:letters` and the route uses the real tag. It found: the artifact was never created (`create_artifact` has no direct route, so `direct_execute` only staged it and the check visited `/artifacts/undefined`; now staged and approved); `/account/password` redirects in local mode (moved to the skipped list); `/places` shows its empty state (the place file is not in the index; recorded).
- [x] [Review][Patch] settings/server, tokens and users render only the local-mode placeholder [screens.spec.ts] — said in the comment and checked by the placeholder's text.
- [x] [Review][Patch] `settled()` waited forever on a determinate progress bar [e2e/helpers.ts] — only indeterminate bars (no `aria-valuenow`) count as loading.
- [x] [Review][Patch] `settled()` excluded the live-update stream only by resource type [helpers.ts] — also by URL (`…/stream`).
- [x] [Review][Patch] CI job limit 30 min with the added e2e load; ci.yml comments still said three widths [.github/workflows/ci.yml] — job 40 min, e2e step 20 min, comments name the 360 px project.
- [x] [Review][Patch] TreeExplorer flake cause stated as confirmed though never reproduced (AC5) [story] — Completion Notes call it probable.
- [x] [Review][Defer] ETag depends on mtime resolution and size [packages/server/src/routes/attachment.ts] — deferred, pre-existing production behaviour.
- [x] [Review][Defer] docs/operating/ci-cd.md still describes three widths — deferred to 35.18 (lane B works in docs/operating).
- [x] [Review][Defer] Per-spec seeding (one server per project) and more workers for @narrow checks — deferred to 35.16.
- [x] [Review][Defer] CI coverage step and `FSTDEP023` unassigned — deferred to 35.16 (coverage) and 35.18 (`FSTDEP023`).
- [x] [Review][Dismiss] Snapshot race across parallel projects — `workers: 1`, `fullyParallel: false`: projects run one after another and a serial group's beforeAll and tests run together; at most one other snapshot is taken between a project's beforeAll and AC26.
- [x] [Review][Dismiss] Strict 201 breaks reruns against a reused server — `reuseExistingServer: false` and every run starts a fresh temp archive; create answers 200 only for the same title on the same commit, and titles carry `runTag`.
- [x] [Review][Dismiss] clean-env turns off gated suites that read `ANCESTRY_S3_*` — every gated suite reads `ANCESTRY_TEST_*` (checked); tests that need `ANCESTRY_PERF` and the like set it themselves.

## Dev Notes

### Evidence (verified against the code at 178cae3)

- `blob-maintenance.test.ts:206-230` sleeps 50 ms then asserts `writersWaiting === 1`; the route runs `notOnMainReason` → `upstreamStatus` → `remoteTipsForGc` (git processes) before `blobGcGate(ctx).exclusive` (`routes/blob-maintenance.ts:248-288`). `:232-245` (write lock, 50 ms), `:157-180` (branch worktree lock, 100 ms), `:310-321` (gate held, upload waits, 100 ms), `:323-346` (delete holds lock, two 100 ms sleeps, the first is a real race: if the delete has not reached the lock, the write takes it first).
- `BlobGcGate.state` exposes `{ readers, writer, writersWaiting }` (`attachments/blob-gc-gate.ts`). The repo write lock (`core/src/transaction/repo-write-lock.ts`) keeps `waiters` per repo but exposes only `isRepoWriteLocked`/`whenRepoIdle`; a read-only waiter count is the minimal addition.
- `acquire()` takes a free lock synchronously inside the `withRepoWriteLock` call, so a holder started first holds the lock before the next statement runs.
- `concurrency.test.ts:305-317`: holder sleeps 80 ms; if the flush reaches the lock after 80 ms the test passes without testing waiting.
- `ReviewQueueFilterBar.test.tsx:69,82,151`: `sleep(350/400)` against a 300 ms debounce.
- `TreeExplorer.test.tsx:255-266`: `findByRole` (1 s default) after a search and after `router.navigate(-1)`; the pathname is asserted synchronously right after `navigate(-1)`.
- `packages/web/e2e/serve.mjs:20-22` passes `{ ...process.env }` and `cwd: packages/server`; settings read the toml from `ANCESTRY_CONFIG_DIR`, else the start folder (`core/src/config/settings.ts:36-68`).
- `playwright.config.ts`: `retries: CI ? 1 : 0`, one server, 4 projects (390, 600, 768, 1280), `workers: 1`. Specs: `screens.spec.ts` (24 routes "route N", `waitForTimeout(600)`), `branches.spec.ts` and `snapshots.spec.ts` (`mode: 'serial'`, `waitForTimeout(500)`, fixed names such as `e2e/try-out`, `e2e/merge-${project}`, snapshot slug `e2e-vor-dem-nachtrag` shared by every project).

### Guardrails

- Lanes: never touch `packages/web/src/app`, router/route definitions, `vite.config.*` (lane B) or `packages/core/src/index-db`, `git/sync*` (lane C). Production changes only where a test cannot be made reliable otherwise, minimal, recorded.
- No new dependencies. Invented names only (Brandt, Keller, Reppot approved). Never read `.env`, auth.db or a data repo.
- Core change → `cd packages/core && npx tsc -b` before server tests.
- Playwright only on `E2E_PORT=3996`; never port 3000.
- `vi.waitFor` default timeout is 1 s; pass `{ timeout: 5000 }` for git-backed waits.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.15]
- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md — Top 10 #9; Tests 1, 5]
- [Source: docs/ui/ui-rules.md — works from 360 px]
- [Source: CLAUDE.md — commands, privacy]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- Sprint status: backlog → in-progress (set directly when dev started; the create step's ready-for-dev was skipped as one edit) → review.

**Flakes: cause and fix**
- **blob-maintenance "the delete waits for an upload holding the gate"** (reproduced: 1 failure in 6 runs before the fix). Cause: a 50 ms sleep, then `writersWaiting === 1`; the route runs three git steps (main check, upstream, remote tips) before it reaches the gate, often longer than 50 ms under load. Fix: `vi.waitFor` until the delete is queued at the gate. The file's other sleeps: "waits for a write in an open branch worktree" and "holds the repo write lock" now wait until the delete is queued at that lock (`repoWriteLockWaiters`); "a staged write waits behind a running delete" waits until the delete reached `store.delete` (a real race before: if the delete had not reached the lock after 100 ms, the write took it first) and then until the write is queued; "a real upload_attachment waits while a delete holds the gate" waits until the upload reached `gate.shared`.
- **TreeExplorer "re-centring … Back returns"** (not reproduced in 15 runs under load here, so the cause is probable, not confirmed; the 20/20 green run cannot tell "fixed" from "was not failing here"). Probable cause: `act(() => void router.navigate(-1))` is a sync act around an async navigation, and the pathname was read at once; plus 1 s `findBy` budgets under load. Fix: wait for the push, `await act(async () => { await router.navigate(-1) })`, `waitFor` the path; web test setup raises Testing Library's `asyncUtilTimeout` to 5 s (costs nothing when green).
- **e2e snapshots "AC26: a snapshot picked in the switcher … Back returns to main"** (reproduced: failed on desktop in the baseline full run). Cause: order dependence. One snapshot was shared by all widths (later widths accepted 200/409 "another width's run took it already"), and every width also took an "E2E Punkt" snapshot; by the last width the shared one was the sixth newest, and the switcher lists only the five newest, so the click timed out. Fix: each project and try takes its own snapshot (title with `runTag`) and makes its own after-snapshot change; create must answer 201.

**Other races and vacuous checks made deterministic**
- core `concurrency.test.ts`: "a flush waits for the write lock" holds the lock until the flush is queued (was an 80 ms hold the flush could miss); "a busy error part-way through a bulk approval" queues its holder once chunk 0 holds the lock and keeps it until the approval returns (was a 600 ms hold); the "nothing still landing" check waits on `whenRepoIdle`.
- core `branch-context.test.ts` (open waits for a ref change) waits until the open is queued. core `cached.test.ts` (background fill skipped for a big blob) waits for the fill's stat and its continuation instead of 50 ms.
- server `scheduler.test.ts` (commit debounce; "a conflict clears pending timers") on fake timers. `write-lock.test.ts`: the busy tests hold the lock until the request answered (were 400 ms holds a slow request could outlast: a 200 instead of 503); the recovery and staged-payload tests wait until the writer is queued. `blob-gc-gate.test.ts` waits on `writersWaiting`. `text-restore.test.ts` waits until the first restore job runs. `staged-writes-stream.test.ts` (replay emits nothing) uses a barrier write instead of a 200 ms sleep. `attachment.test.ts` sets the mtime instead of sleeping 10 ms. `serving-range.test.ts` reads the stream to the end instead of `resume()` + 50 ms.
- web `ReviewQueueFilterBar.test.tsx`: fake timers, checked at 299 ms (not yet) and 300 ms (applied). "Nothing shown / nothing fetched" checks wait for their queries to settle first (`src/test-utils/queries.ts` `whenQueriesSettle`): `UploadQueueChip`, `UploadPendingBadge` (×3), `GitHubSyncPanel`, `ReviewQueueView`. `StagedWriteDetailView.keyboard` (×4): an act flush instead of 30 ms, and the "already open" test now pins that a shortcut opens its dialog synchronously, which makes the negative checks meaningful. `BranchReview` (no reload on focus): asserts no query is fetching right after the focus event. `use-person-detail` (disabled queries): asserts the queries are idle and pending.

**Remaining real-time delays in tests (justified)**: `repo-write-lock.test.ts` (timers ordered against timers, deterministic), `map-limit.test.ts`, `thumbnails.test.ts:214`, `cached.test.ts:59` and `LiveUpdatesProvider.coalescing` (simulated slow work, any duration works), `attribution.test.ts:259` (async work after leaving the request context), poll intervals inside wait helpers (`cached.test.ts:548`, `staged-writes-stream.test.ts:163`, `extract-av-metadata.child.test.ts:38,54`), zero-delay yields (`BulkApproveDialog.test.tsx:398-399`, `test-utils/queries.ts`), and `cached.test.ts:479` ("stop() starts no new uploads": after `stop()` resolved, 250 ms = 2.5× the simulated put; can only pass vacuously, never fail spuriously). No `waitForTimeout` in `packages/web/e2e/`.

**Environment isolation**: `test-support/clean-env.ts` (setup file of the core, server and scripts Vitest projects) deletes inherited `ANCESTRY_*` (except `ANCESTRY_TEST_*`) and GIT_DIR-style variables. `e2e/serve.mjs` passes a minimal env (PATH, temp, locale) plus a scratch HOME, `ANCESTRY_CONFIG_DIR`/`STATE_DIR`/`BLOB_DIR` (driver local) and a git identity, all in one temp folder removed on exit.

**Playwright**: `e2e/helpers.ts` (`open` waits for the shell, no API request in flight over two frames, fonts loaded and no spinner/skeleton/busy region; `runTag` = project + retry + repeat index; shared headers). Every branch, hypothesis, person and snapshot a spec creates carries `runTag`; creates must answer 201. Route checks are titled by path (`/people/:person/edit`, …). Routes added: `tree/views/:view`, person edit and edit-relationships, `places`, `places/:place` (an invented place written by serve.mjs: no HTTP route creates places, and the index lists only what the app wrote), `artifacts/:artifact`, the photo viewer both ways, `history`, `timeline`, `collaborators`, `settings/server|tokens|users` (the local-mode placeholder), `smart-groups/:id`, `categories/category:letters` (24 → 40 routes after review); not listed: `login`, `setup`, `account/password` (local mode only redirects; the review's redirect check found `account/password`), `setup/server`, `disambiguation/:slug`, `review-queue/branch` (covered by branches.spec). New seed records: artifact, a photo in the album (multipart upload), a smart group, a saved tree view.
- `phone-360` project (360 × 800, touch, `grep: /@narrow/`): all route checks, the menu check, the person header, the branch banner and snapshot checks, the full-screen snapshot dialog (47 tests). It found one real overflow: Quality's area cards widened a plain `1fr` column at 360 px ("Inconsistencies"); fixed in `QualityPage.tsx` (`minmax(0, 1fr)`, tighter gap/padding below sm). Four other "overflows" it first reported were the Material Symbols font not yet loaded (ligature names such as `chevron_right` are wide); `settled()` now waits for `document.fonts.ready`, which also makes the existing sideways checks honest.
- Time: before 4 min 21 s (200 tests: 194 passed, 3 skipped, 2 did not run, 1 failed — AC26 on desktop, 30 s timeout). After: 311 tests (3 skipped) in 4 min 03 s on a quieter machine and 5 min 45 s with the other lanes' builds and tests running; the 360 project adds 47 tests (about 35 s).

**Repeat-run evidence (under load: the full Vitest suite and the other lanes running)**: blob-maintenance + TreeExplorer + write-lock + scheduler + ReviewQueueFilterBar, 20 runs: 20/20 green (78 tests each). concurrency + branch-context + cached + staged-writes-stream + text-restore + blob-gc-gate, 20 runs: 20/20 green (101 tests each). Playwright AC26, `--repeat-each=20` on desktop and phone: 40/40 passed.

**Verification (after the last change)**: `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors, 4 warnings (the existing `no-console` ones); `CI=1 npx vitest --run --maxWorkers=2` twice: 491 files passed, 2 skipped; 4708 tests passed, 39 skipped, 0 failed (5 min 20 s and 4 min 42 s). An earlier pair of runs failed only core's comment-marker guard (Story 35.11), which my "(Story 35.15)" in a core comment tripped; removed. Full Playwright on `E2E_PORT=3996`: 311 passed, 3 skipped, 0 failed (5 min 45 s with the other lanes running).

**Deviations**: one production change in core outside the story's test scope: `repoWriteLockWaiters()` (read-only diagnostic, exported). One production UI fix (QualityPage area cards at 360 px; after review they stack below sm as ui-rules §4.4 asks). `serve.mjs` passes more than AC8 lists, all stricter in spirit: a scratch `HOME`/`USERPROFILE` (no global git or npm config), `GIT_CONFIG_NOSYSTEM`, an npm cache in the scratch home, `ANCESTRY_GIT_NAME`/`ANCESTRY_GIT_EMAIL` (the scratch home has no git identity), `NODE_OPTIONS` and `NODE_EXTRA_CA_CERTS` (how node runs, never what the app reads) and the Windows essentials `SystemRoot`, `COMSPEC`, `PATHEXT`; `CI` and `NODE_ENV` stay out on purpose. The 360 project runs a tagged subset, not the stateful flows. One e2e server and archive kept (per-spec seeding left for 35.16); each spec now makes what it depends on.

**Code review (2027-01-01)**: dev (195341d: 35.13, 35.14, 35.17) merged into lane/a first, with no conflicts; then 23 patches (see Review Findings). Nine tests proven to fail when the behaviour they guard is broken on purpose (bulk-approval busy partial result, blob-maintenance gate and repo-lock waits, big-blob fill skip, stop() starts no uploads, scheduler conflict clears timers, UploadPendingBadge stops polling, BranchReview plan not refetched on focus, PlaceEditor debounce), production code restored each time. Verification after the merge and the patches: `pnpm install --frozen-lockfile`, `pnpm -s build` exit 0, `pnpm -s typecheck` exit 0, `pnpm lint` 0 errors (4 existing `no-console` warnings), `CI=1 npx vitest --run --maxWorkers=2` twice: 499 files passed, 3 skipped; 4751 tests passed, 43 skipped, 0 failed (280 s each); the nine touched unit files 10/10 green while Playwright ran; full Playwright on `E2E_PORT=3996`: 338 passed, 3 skipped, 0 failed in 3.7 min (under that load), and no `rootline-e2e-*` folder left behind.

### File List

- added: `packages/web/e2e/helpers.ts`, `packages/web/src/test-utils/queries.ts`, `test-support/clean-env.ts`, `_bmad-output/implementation-artifacts/35-15-test-reliability.md`, `packages/schema/vitest.config.ts` (review)
- modified (review): `.github/workflows/ci.yml`, `packages/web/vitest.config.ts`, `packages/web/src/ui/PlaceEditor.test.tsx`, `packages/server/src/routes/blob-maintenance.test.ts`, `_bmad-output/implementation-artifacts/deferred-work.md`, and again several files listed below (concurrency, cached, scheduler, serving-range, staged-writes-stream, UploadPendingBadge, BranchReview, keyboard, QualityPage, e2e helpers/screens/global-setup/serve.mjs, playwright.config.ts, clean-env, queries)
- modified (production): `packages/core/src/transaction/repo-write-lock.ts`, `packages/core/src/transaction/index.ts`, `packages/web/src/features/quality/QualityPage.tsx`
- modified (test config): `packages/core/vitest.config.ts`, `packages/server/vitest.config.ts`, `scripts/vitest.config.ts`, `packages/web/src/test-setup.ts`, `packages/web/playwright.config.ts`, `packages/web/e2e/serve.mjs`, `packages/web/e2e/global-setup.ts`
- modified (e2e): `packages/web/e2e/screens.spec.ts`, `packages/web/e2e/branches.spec.ts`, `packages/web/e2e/snapshots.spec.ts`
- modified (unit tests): `packages/core/src/transaction/repo-write-lock.test.ts`, `packages/core/src/staging/concurrency.test.ts`, `packages/core/src/git/branch-context.test.ts`, `packages/core/src/blobs/cached.test.ts`, `packages/server/src/routes/blob-maintenance.test.ts`, `packages/server/src/write-lock.test.ts`, `packages/server/src/git-sync/scheduler.test.ts`, `packages/server/src/attachments/blob-gc-gate.test.ts`, `packages/server/src/attachments/text-restore.test.ts`, `packages/server/src/routes/staged-writes-stream.test.ts`, `packages/server/src/routes/attachment.test.ts`, `packages/server/src/routes/serving-range.test.ts`, `packages/web/src/features/review-queue/ReviewQueueFilterBar.test.tsx`, `packages/web/src/features/review-queue/ReviewQueueView.test.tsx`, `packages/web/src/features/review-queue/BranchReview.test.tsx`, `packages/web/src/features/review-queue/StagedWriteDetailView.keyboard.test.tsx`, `packages/web/src/features/tree/TreeExplorer.test.tsx`, `packages/web/src/features/person/use-person-detail.test.tsx`, `packages/web/src/features/settings/GitHubSyncPanel.test.tsx`, `packages/web/src/features/attachments/UploadPendingBadge.test.tsx`, `packages/web/src/shell/UploadQueueChip.test.tsx`

## Change Log

- 2027-01-01: Story created, implemented (Status → review).
- 2027-01-01: Code review: 23 patches applied, 4 deferred, 3 dismissed. Status → done.
