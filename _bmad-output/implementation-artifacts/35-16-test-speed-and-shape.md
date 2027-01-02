# Story 35.16: Test speed and shape

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story, lane A worktree ~/src/am-lane-a on branch lane/a from dev 22a020f, where every Epic 35 story except 35.16 and 35.18 is merged; lane B builds 35.18 (docs, planning artifacts, comment clean-up in non-test source) in parallel, so this story changes tests, test infrastructure and fixtures, and production source only where the story needs a seam; conservative choices recorded instead of stopping to ask). Sources: epics.md Story 35.16; architecture-review-2027-01-01.md Tests 2–4 (and 7 for coverage); deferred-work.md items sent to 35.16 by the 35.15 review; CLAUDE.md; project-context.md; previous story 35-15-test-reliability.md. -->

## Story

As the owner (and every agent that runs the suites),
I want the slowest unit tests to stop repeating expensive git set-up, the web tests to share one way of rendering and stubbing the API, a few tests that hold the web clients and the server to the same response shapes, and direct tests for the safety code that guards blob deletion,
so that a full run is quicker, a renamed server field breaks a test, and the destructive clean-up's guards are pinned.

## Scope

**In:** template-repo fixtures (build a seeded repo or archive once per file, copy it per test); plumbing commits for branch fixtures; an injectable bulk chunk size; a shared web render helper and typed fetch handlers (with a few test files moved onto them); a few client/server contract tests that run the web API clients against `buildApp().inject`; direct tests for `core/src/git/upstream.ts`, `core/src/attachments/remote-tips.ts` and `gitEnv()` (`core/src/git/exec.ts`); measurements before and after.

**From deferred-work.md (35.15 review → 35.16):** per-spec seeding of the e2e archive (one server per project), more than one Playwright worker for the `@narrow` checks, a CI coverage step — assessed in Task 7; see "Deferred" in the completion notes for what was taken and why the rest waits.

**Out (recorded):** migrating all ~150 web test files to the helpers (a few are moved to prove the helpers; the rest can move when touched); typechecking test files (they are excluded from every package's `tsc`, see Dev Notes); duplicated test suites and story-named test files (Tests #6); Fastify `FSTDEP023` (Story 35.18); comment clean-up in production source (lane B).

## Acceptance Criteria

1. **Measured.** The story records, before and after: full `CI=1 npx vitest --run --maxWorkers=2` wall time, the 20 slowest test files, and the full Playwright time on `E2E_PORT=3996`; with the machine load named, since other lanes run at the same time.
2. **Injectable bulk chunk size.** `bulkApprove` and `bulkReject` take an optional `chunkSize` (default `BULK_CHUNK_SIZE` = 50; a non-positive or non-integer value falls back to the default). The "120 items → 3 chunks" tests become "10 items, chunk size 4 → 3 chunks (4/4/2)", still asserting one commit per chunk with its size and index and that every item was decided; a separate check pins the default at 50. No production caller passes `chunkSize`.
3. **Template repos.** The slowest git-fixture files build their starting repo (or server archive) once per file in `beforeAll` and copy it per test: `core/src/git/sync-refs.test.ts` and `sync.test.ts` (bare remote + prepared server synced once + second clone; remote URLs re-pointed per copy; the template asserts the pushed-refs ledger is still empty, because it is keyed by the remote URL), `merge.test.ts` (main with two people and branch b1; each test indexes the copy and opens its own worktree), `backup/backup.test.ts` (both describes), and in the server `collections/collections.test.ts` and `mcp-tools/person-gallery.test.ts` through a harness template (`makeHarnessTemplate`: data repo folder + index image + clock; refuses a seed that leaves changed tracked files). Each test still starts from exactly the state it had before (the suites pass unchanged in their assertions).
4. **Plumbing commits.** Branch fixture commits in `sync-refs.test.ts` use `plumbingCommit` (private index file, `commit-tree`, compare-and-swap `update-ref`) instead of adding and removing a worktree per commit.
5. **Shared web render helper.** `packages/web/src/test-utils/render.tsx`: `renderWithProviders(ui, { route, path, routes, client })` (theme, fresh no-retry QueryClient, memory data router; returns `client` and `router`), `testQueryClient()`, `TestProviders`.
6. **Typed fetch handlers.** `packages/web/src/test-utils/fetch.ts`: `mockFetch({ 'GET /api/…': (call) => reply<T>(body) })` stubs `fetch` by method and path (query in `call.query`, parsed JSON body in `call.body`), records `calls` and `unhandled` (404 problem details), offers `callsTo`, `on`, `restore`, `problem()`, `jsonResponse()`. At least three test files move onto the helpers, one of them replacing a `vi.mock` of an `api/*` module so the real API client runs.
7. **Contract tests.** `packages/server/src/contract/web-client.contract.test.ts` bridges `fetch` to `app.inject` and runs the web's own API clients (health, MCP settings, create person direct and staged, people list, get entity, resolve names, staged-write list and detail, branches, a 404 as `ApiError`) against the real server, checking every field the web type declares (required present with the right kind, optional allowed to be absent).
8. **Safety-code tests.** `upstream.test.ts`: no remotes, level, ahead, behind (only after the fetch), ahead and behind, remote name with a slash, detached HEAD (with and without remotes), branch tracking nothing, branch tracking a local branch, not a repo, unreachable remote, hung fetch stopped at the bound, unreadable upstream ref, both refusal messages. `remote-tips.test.ts`: no upstream, tips already here, a branch and an annotated tag only on the remote brought in under `refs/rootline-gc/…` (no new branches or tags) and released, two callers' separate namespaces, unlistable remote, hung listing, failed fetch leaves no private refs, the unread message. `exec.test.ts`: the redirect list, `gitEnv()` drops every redirect and keeps the rest, `git()`/`gitBytes()` act on `cwd` with `GIT_DIR`/`GIT_WORK_TREE`/`GIT_INDEX_FILE` pointing elsewhere, literal pathspecs, a caller's explicit env still applies.
9. **Still guarding.** Every sped-up or rewritten test still fails when the behaviour it guards breaks: at least one deliberate break per changed file (production code restored each time), listed in the completion notes.
10. **No new dependencies.** Coverage only if `@vitest/coverage-v8` is already installed; otherwise deferred.
11. **Verification.** `pnpm -s build`, `pnpm -s typecheck` (exit 0), `pnpm lint` (0 errors), `CI=1 npx vitest --run --maxWorkers=2` twice (both green), the whole Playwright suite on `E2E_PORT=3996`.

## Tasks / Subtasks

- [x] T1 Baseline (AC1): full Vitest with the JSON reporter (wall, per-file and per-test durations), full Playwright on 3996.
- [x] T2 Injectable chunk size (AC2): `chunkSize` option in `bulk-approve.ts` and `bulk-reject.ts`; tests rewritten; core rebuilt.
- [x] T3 Fixture helpers in `core/src/git/test-repo.ts` (AC3, AC4): `plumbingCommit`, `copyTemplate`, `makeSyncTemplate`/`syncFixtureFrom`; `IndexDatabase.openInMemoryFrom`/`snapshot` (in-memory image for the harness template); helper tests (`test-repo.test.ts`).
- [x] T4 Apply templates (AC3, AC4): sync-refs, sync, merge, backup (core); `makeHarnessTemplate` in `server/src/mcp-tools/test-harness.ts`, collections, person-gallery (server). Each file timed old vs new, same conditions.
- [x] T5 Web helpers (AC5, AC6): `test-utils/render.tsx`, `test-utils/fetch.ts`; move PlacePill (drops its `vi.mock('../api/entities')`), McpSettingsPanel, EntityLink's lookup test.
- [x] T6 Contract tests (AC7) and safety-code tests (AC8).
- [x] T7 Deferred items assessed (coverage, Playwright workers, per-spec seeding).
- [x] T8 Prove failures (AC9); verification (AC11); after-measurements (AC1).

### Review Findings

Code review 2027-01-01 (Blind Hunter 20, Edge Case Hunter 9, Acceptance Auditor 7 → 26 after deduplication): 20 patch, 3 defer, 3 dismissed. Every patch applied.

- [x] [Review][Patch] `chunkSize` had no upper bound: capped at `BULK_CHUNK_SIZE` by a shared `resolveChunkSize` (invalid values still mean the default, as AC2 says); documented as never set from request arguments (the server operations build the options field by field) [packages/core/src/staging/bulk-approve.ts:53, bulk-reject.ts]
- [x] [Review][Patch] The default and fallback chunk paths were untested (only the constant was pinned): a `resolveChunkSize` table (default, cap, 0/−3/2.5/NaN/∞/2^53), `chunkSize: 0` → one chunk (approve), NaN and 500 → one chunk (reject); the unsupported "flushBatchCommits ceiling" wording dropped from the test names [packages/core/src/staging/bulk-approve.test.ts, bulk-reject.test.ts]
- [x] [Review][Patch] `openInMemoryFrom` skipped the schema and migrations and `snapshot()` accepted a WAL file index: the copy now runs schema + additive migrations like every open, `snapshot()` refuses a file-backed index, both marked tests-only [packages/core/src/index-db/database.ts:69,88]
- [x] [Review][Patch] Sync copies re-pointed only `origin`'s URL: `copyTemplate(template, prefix, fix)` re-points in `fix`, then refuses the copy (and removes it) if any config, worktree link, alternates entry, state file or symlink still names the template (`templatePathsIn`) [packages/core/src/git/test-repo.ts:121,161]
- [x] [Review][Patch] Nothing checked that tests leave the shared template alone: `buildTemplate` returns a handle whose `dispose()` compares a fingerprint of every file and fails the file's `afterAll` when a test wrote into it; the harness template checks its folder and index image the same way [packages/core/src/git/test-repo.ts:213, packages/server/src/mcp-tools/test-harness.ts]
- [x] [Review][Patch] `plumbingCommit` did not refuse a checked-out branch [packages/core/src/git/test-repo.ts:91]
- [x] [Review][Patch] The harness template passed a seed with an open batch (staging files are untracked): refuses pending batch entries and untracked `staging/` files; a template combined with a blob store is refused; doc names what is carried over (the state folder is inside the data repo; the request ledger is in the index image) [packages/server/src/mcp-tools/test-harness.ts:86,154]
- [x] [Review][Patch] Contract tables missed declared fields (`EntityRow.tags`, `BranchInfo.purpose/opened_by/review/pending_proposals`, `McpHttpStatus.auth_mode`) and let always-sent fields go missing: added; health's `build`, `branch`, `status`, `server_mode` required (optional in the web type, always sent); known values asserted (branch `main`, status `ready`, row name and `tags: []`, `total ≥ 1`, queue item operation and agent) [packages/server/src/contract/web-client.contract.test.ts:103,149,238]
- [x] [Review][Patch] `createPerson` was called through an `as` cast: removed (`CreatePersonArgs` declares `direct_execute`) [packages/server/src/contract/web-client.contract.test.ts]
- [x] [Review][Patch] The contract bridge dropped non-string bodies and cast the method: it throws on a `Request`, a non-string body or an unknown method, and answers null-body statuses (101/103/204/205/304) without a body [packages/server/src/contract/web-client.contract.test.ts:56]
- [x] [Review][Patch] The global fetch stub caught every fetch in the server process: only `/api/…` URLs reach `app.inject`, anything else throws [packages/server/src/contract/web-client.contract.test.ts:56]
- [x] [Review][Patch] `mockFetch` answered unhandled routes with a plausible 404 and most tests never looked: a test now fails at its end when any request had no handler (`onTestFinished`; `{ allowUnhandled: true }` to check it yourself); PlacePill's "cannot be loaded" test asserts its own route [packages/web/src/test-utils/fetch.ts:143, packages/web/src/ui/PlacePill.test.tsx:54]
- [x] [Review][Patch] `mockFetch` lost the body and headers of a `Request` input [packages/web/src/test-utils/fetch.ts:85]
- [x] [Review][Patch] `jsonResponse`/`reply` threw for 205/304 and `restore()` unstubbed every global: null body for 101/103/204/205/304; `restore()` puts back only `fetch` (and runs by itself when the test ends); helper tests added (`test-utils/fetch.test.ts`) [packages/web/src/test-utils/fetch.ts:66,136]
- [x] [Review][Patch] A failed template build leaked its folder and `afterAll` then threw a TypeError over the real error: `buildTemplate` removes a failed build, `afterAll` calls `template?.dispose()` (sync, sync-refs, merge, backup ×2, upstream, remote-tips) [packages/core/src/git/test-repo.ts:213]
- [x] [Review][Patch] The hang tests' stalled shell kept git's stderr pipe and later ran `git-upload-pack` against a deleted folder: `exec 2>/dev/null; sleep 5; :` (no pipe of ours held, nothing runs after the sleep) [packages/core/src/git/upstream.test.ts:152, packages/core/src/attachments/remote-tips.test.ts:123]
- [x] [Review][Patch] exec.test's literal-pathspec test changed the shared `target` repo: it uses a repo of its own [packages/core/src/git/exec.test.ts:78]
- [x] [Review][Patch] Template copies lost timestamps and kept absolute symlinks into the template: `preserveTimestamps` (core and harness copies); symlinks into the template make `copyTemplate` refuse the copy [packages/core/src/git/test-repo.ts:161]
- [x] [Review][Patch] AC9: no recorded break for sync.test, EntityLink.test and test-repo.test: proven (see Completion Notes, "Review") [packages/core/src/git/sync.test.ts, packages/web/src/ui/EntityLink.test.tsx, packages/core/src/git/test-repo.test.ts]
- [x] [Review][Patch] The story's deferrals were not in deferred-work.md: copied there (both sections) [_bmad-output/implementation-artifacts/deferred-work.md]
- [x] [Review][Defer] The full Vitest wall time did not go down; levers (happy-dom, `isolate: false`, fewer web files) need the owner's call — deferred
- [x] [Review][Defer] Contract tests cover local mode only (auth-mode shapes, session cookie, uploads) [packages/server/src/contract/web-client.contract.test.ts] — deferred
- [x] [Review][Defer] `reply<T>` typing not enforced without a route-typed handler map; contract tables hand-written (both wait for typechecked test files) [packages/web/src/test-utils/fetch.ts] — deferred

Dismissed (3): invalid `chunkSize` should throw (AC2 specifies the fallback; now capped and tested); plumbing commits are not app-shaped (AC4 asks for them, and sync-refs asserts refs and pushes, not commit content; the old helper also removed its worktree before syncing); the index snapshot may race post-commit work (approvals are awaited and the index is written inside the transaction; templates have no blob store or outbox).

## Dev Notes

### Evidence (verified against the code at 22a020f)

- `bulk-approve.ts:46` `BULK_CHUNK_SIZE = 50` was used directly in the chunk loop (`:284`); `bulk-reject.ts:174` the same. The two "120 eligible items → 3 chunks" tests took 4.7 s and 4.5 s of their files' 6.2 s / 5.6 s (120 `stage` commits each).
- `sync-refs.test.ts` `beforeEach`: bare init, `prepareDataRepo`, first `syncWithRemote` (push), clone — measured ≈ 250 ms (sync ≈ 180 ms) per test × 31 tests; `commitOn` added and removed a worktree per fixture commit (38 calls). `sync.test.ts` repeats the same `beforeEach` (18 tests).
- The pushed-refs ledger (`sync-refs.ts` `pushedRefsKey`) is keyed by a hash of the remote URL; after the template's first sync the ledger does not exist and the state folder holds only `index-head` and `.gitignore`, so a copy with re-pointed URLs is the same state.
- `collections.test.ts` `beforeEach` staged and approved 7 writes through MCP (14 commits) for each of 12 tests; `person-gallery.test.ts` `setup()` ran 3 uploads + 8 approvals in each of 5 tests.
- Test files are excluded from every package's `tsc` (`**/*.test.ts(x)` in each tsconfig's `exclude`), so types in test files are editor help only; the runtime contract tests are what catch shape drift.
- `packages/web/src/api/*` modules are node-safe (zustand store guarded by `typeof window`, `import.meta.env` provided by Vitest), so the server's Vitest project can import them by relative path.
- `@vitest/coverage-v8` is not installed (no `node_modules/@vitest/coverage-*`); `packages/core/vitest.config.ts` already names `provider: 'v8'` for a manual run.
- `server/src/auth/acting.ts` (named untested by the review) is covered since by `auth/attribution.test.ts` (gitSafeName/Email, actingIdentity, outsideRequest).

### Guardrails

- Lane B owns docs, planning artifacts and comment clean-up in production source: no edits there. `deferred-work.md` is left alone for the same reason; deferrals are listed here.
- Production changes only as seams: `chunkSize` (bulk approve/reject), `IndexDatabase.openInMemoryFrom`/`snapshot`. No new dependencies. Invented names only (Reppot approved). Core change → `cd packages/core && npx tsc -b`.
- A template copy must be the same state a fresh `beforeEach` made; where a path is stored inside (remote URLs), the copy re-points it, and the template asserts the assumptions it relies on.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.16]
- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md — Tests 2, 3, 4, 7]
- [Source: _bmad-output/implementation-artifacts/deferred-work.md — "Deferred from: code review of 35-15-test-reliability"]
- [Source: _bmad-output/implementation-artifacts/35-15-test-reliability.md]
- [Source: CLAUDE.md — commands, privacy]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5

### Debug Log References

- Baseline and after reports: `/tmp/am35-16/before.json`, `after1.json` (Vitest JSON reporter), `pw-before.log`, `pw-after.log`.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- Sprint status: backlog → ready-for-dev → in-progress → review.

**Measurements (AC1).** Same machine, same command (`CI=1 npx vitest --run --maxWorkers=2`, JSON reporter), other lanes running; "before" re-run from a stash of this story's changes right before the "after" run so both saw similar load (the unchanged files took 6 % longer in the after run, load average 3.8 → 9.7).

| | before (22a020f) | after |
|---|---|---|
| Vitest wall | 282 s (first baseline 280 s) | 292 s (verification runs: 315 s, 298 s under heavier load) |
| Sum of file times | 337.6 s (502 files, 4,794 tests) | 325.1 s (507 files, 4,837 tests) |
| The 8 changed files | 78.6 s | 46.6 s (−41 %) |
| Playwright (full, 3996) | 3.6 min, 215.5 s wall (338 passed, 3 skipped) | 3.6 min, 215.4 s wall (338 passed, 3 skipped; no e2e change) |

Per file, before → after: sync-refs 20.2 → 13.7 s, merge 13.8 → 11.2, collections 10.0 → 3.2, backup 9.5 → 6.7, sync 8.5 → 6.5, bulk-approve 6.2 → 2.3, bulk-reject 5.6 → 1.7, person-gallery 4.8 → 1.2. The five new files add 4.1 s.

Slowest 20 before: sync-refs 20.2, merge 13.8, collections 10.0, backup 9.5, blob-migration 9.0, sync 8.5, branch-merge 6.6, branch-work 6.5, blob-audit 6.4, bulk-approve 6.2, archive-history 6.1, workspaces 5.7, bulk-reject 5.6, concurrency 5.6, branch-context 5.4, web router 4.8, diff 4.8, person-gallery 4.8, branches 4.6, branch-open 4.5.
Slowest 20 after: sync-refs 13.7, merge 11.2, blob-migration 9.4, branch-work 6.8, backup 6.7, blob-audit 6.7, branch-merge 6.6, sync 6.5, archive-history 6.2, workspaces 5.9, concurrency 5.7, branch-context 5.7, diff 5.0, branches 4.8, blob-maintenance 4.2, ref-blob-ids 4.2, migrate 4.1, tokens 4.0, branch-open 4.0, auth.integration 3.9.

**Finding: the wall time did not move.** The saved ≈ 32 s of file time is real (and larger on 4 CI workers' critical path only if those files sit on it), but with two workers the wall is set by per-file start-up across ~500 files — Vitest's own breakdown of the after run: tests 65 %, import 19 %, jsdom environment 12 % — not by the git fixtures. The review's estimate (40–60 s of *file* time) holds for file time; it does not translate into wall time at `--maxWorkers=2`. Levers for the wall (not taken here, they change how every web test runs): a cheaper web environment per file (`happy-dom`, a new dependency), `isolate: false` for the web project (shared module state between files), or fewer, larger web test files.

**What changed.**
- `bulkApprove`/`bulkReject` take `chunkSize` (seam; default `BULK_CHUNK_SIZE`, invalid values fall back). Tests: 10 items at chunk size 4 → chunks 4/4/2, subjects and sizes checked, every item decided; the default pinned at 50.
- `core/src/git/test-repo.ts` (test helpers, not exported from core): `plumbingCommit` (private index, `commit-tree`, compare-and-swap `update-ref`), `copyTemplate`, `makeSyncTemplate`/`syncFixtureFrom` (asserts the first sync pushed, indexed nothing, and left the URL-keyed pushed-refs ledger empty). `IndexDatabase.openInMemoryFrom(image)` / `snapshot()` (better-sqlite3 `serialize`) so the server harness can copy a seeded index exactly (processed-request ledger included), instead of rebuilding it.
- Templates: sync-refs and sync (remote + server + mac, URLs re-pointed per copy), merge (main + b1; each copy re-indexed from its files and given its own worktree — worktree links are absolute, so they are not copied), backup (both describes), and in the server `makeHarnessTemplate` for collections and person-gallery (the seed runs through the real MCP tools once; uploaded files, which are untracked until committed, are copied too; a seed that leaves changed tracked files is refused).
- Web: `test-utils/render.tsx` and `test-utils/fetch.ts`; PlacePill (its `vi.mock('../api/entities')` is gone: the real client builds the URL, so a wrong query parameter now fails the test — proven below; before, the mock hid it), McpSettingsPanel (typed handlers per route; `unhandled` must stay empty), EntityLink's name-lookup test.
- Contract tests (server project, importing `packages/web/src/api/*` by relative path): health, MCP settings, direct and staged create person, people list rows, get entity, resolve names, staged-write list and detail, branches, a 404 as `ApiError` with problem details. The check is runtime (`expectShape`, a field table per web type), because test files are not typechecked.
- Safety-code tests: `upstream.test.ts` (17), `remote-tips.test.ts` (8), `exec.test.ts` (5); helper tests `test-repo.test.ts` (4).

**Tests proven to still fail (AC9; production code broken on purpose, restored each time, `git diff` checked):**
- bulk-approve chunk slice off by one → the 4/4/2 test fails; bulk-reject chunk loop ignoring `chunkSize` → its 4/4/2 test fails.
- upstream: a branch tracking `.` accepted → "tracks a local branch" fails; fetch without the timeout → "a fetch that hangs is stopped at the bound" fails.
- remote-tips: `release()` made a no-op → both release tests fail.
- exec: `gitEnv()` not deleting the redirects → 2 tests fail.
- contract: list-staged-writes dropping `file_path` → the review-queue contract fails; MCP settings renaming `network_exposed` → the settings contract fails.
- sync-refs (template + plumbing): `merged/` tags no longer pushed → 2 tests fail. merge (template): `merge_base` trailer written as the tip → fails. backup (template): `staging_count` off by one in repo facts → the round-trip fails; the restore's staging-count check disabled → "blobs are not written when the restore fails verification" fails. collections (harness template): `update_collection_items` answering `changed` instead of `unchanged` → 3 tests fail. person-gallery (harness template): the portrait demotion removed → its test fails.
- web: `getPlaceById` sending `entity=` instead of `id=` → PlacePill fails (passed with the old mock); `setMcpEnabled` sending the inverse → McpSettingsPanel fails.

**Deferred (with reasons; copied to deferred-work.md by the code review, "Deferred from: 35-16-test-speed-and-shape"):**
- CI coverage step: `@vitest/coverage-v8` is not installed and the story adds no dependencies. Adding it is a one-line devDependency plus `npx vitest --run --coverage` in ci.yml (core's vitest config already names the v8 provider).
- More Playwright workers for the `@narrow` checks: Playwright's `workers` is global; with two workers, the stateful serial flows (branches, snapshots, merges into main) of one project would run next to another project's route checks on the one shared archive, reintroducing the order dependence 35.15 removed. The suite takes 3.6 min, inside the 20-minute e2e step; not worth the risk now.
- Per-spec seeding, one server per project: five server starts and seeds instead of one (each adds a server start and seed; not measured) to remove a dependence 35.15 already removed by run-unique names. Revisit if a spec needs an archive state others would disturb.
- Moving the remaining web tests onto `renderWithProviders`/`mockFetch` (≈ 150 files build their own QueryClient, ≈ 110 stub fetch by hand, 60+ `vi.mock` the app's own `api/*`): mechanical, best done file by file when a test is touched; a lint rule could later forbid `vi.mock('…/api/…')`.
- Typechecking test files (they are excluded from every package's `tsc`; the 92 `as never` casts and hand-written shapes are never checked): a `tsconfig.test.json` per package would surface many errors at once; its own story.
- Templates for the next slowest files (blob-migration 9.4 s, branch-work, blob-audit, branch-merge, archive-history, workspaces): blob-audit keeps a blob store and outbox outside the repo, branch-work/branch-merge/workspaces open branch worktrees whose links are absolute; each needs its own copy rules. Duplicate suites and story-named test files (review Tests #6) — unchanged.
- The `acting.ts` attribution helpers the review listed as untested are covered by `server/src/auth/attribution.test.ts` (added after the review): nothing to add.

**Verification (after the last change):** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors, 4 warnings (the existing `no-console` ones in scripts); `CI=1 npx vitest --run --maxWorkers=2` three times, all green: 504 files passed, 3 skipped; 4,794 tests passed, 43 skipped, 0 failed (315 s, 298 s, 292 s). Full Playwright on `E2E_PORT=3996`: 338 passed, 3 skipped, 0 failed (3.6 min).

**Deviations:** two production seams beyond the chunk size: `IndexDatabase.openInMemoryFrom`/`snapshot` (test-only use; an exact in-memory copy is the only way to copy a seeded index without replaying writes). `makeHarness` gained `template` and `clock` (test harness). Contract tests live in the server project (the web project's jsdom cannot load better-sqlite3); they import web source by relative path, which no tsconfig checks. The story file was written after the implementation started (the create and dev steps ran in one pass; sprint status moved backlog → ready-for-dev → in-progress → review as separate edits).

**Review (2027-01-01).** 20 patches applied, 3 deferred, 3 dismissed (see Review Findings). Decisions taken by the review's priorities: `openInMemoryFrom`/`snapshot` stay on `IndexDatabase` (its constructor is private and the harness is in another package, so a test-only module would still need a public door), now safe to call: schema and migrations run on the copy, file-backed snapshots are refused, both marked tests-only. `chunkSize` is capped rather than rejected (AC2 keeps the fallback). `mockFetch` fails a test at its end instead of rejecting the request (components that swallow errors would hide a rejection). The hang tests keep `sleep 5`: a shorter stall would let a missing bound pass; the stalled shell now holds no pipe and runs nothing afterwards.
- New helpers: `buildTemplate`/`TemplateHandle` (failed builds removed; `dispose()` fails when a test changed the template), `copyTemplate(…, fix)` + `templatePathsIn` (a copy that still names the template is refused), `treeFingerprint`, `resolveChunkSize`; harness template guards (open batch, untracked staging files, changed folder or image, blob store refused); `test-utils/fetch.test.ts`.
- Tests proven to still fail after the review (production or helper code broken on purpose, restored each time, `git diff` checked): `resolveChunkSize` without the cap → the chunk-size table fails; bulk-reject without validation (`opts.chunkSize ?? 50`) → the NaN/500 test fails; sync merge trailer `Ancestry-Sync: pull` → sync.test "makes a merge commit" fails; `syncFixtureFrom` not re-pointing `mac` → every sync test fails with "the copy still names the template in mac/.git/config"; `plumbingCommit` without `-p parent` → both plumbingCommit tests fail; `openInMemoryFrom` without the schema → its test-repo test fails; resolve_names client posting to another route → EntityLink's lookup test fails ("mockFetch: no handler"); `getPlaceById` on another route → both PlacePill tests fail, including "cannot be loaded", which passed before the review; upstream fetch / remote-tips listing without the timeout → the hang tests fail; health sending `current_branch` → the health contract fails (passed before, `branch?` was optional); the harness template's pending-batch guard and, with it disabled, the untracked-staging guard each refuse a seed with an open batch (throwaway probe, deleted).
- Verification after the review: `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 existing `no-console` warnings); `CI=1 npx vitest --run --maxWorkers=2` twice, both green: 505 files passed, 3 skipped; 4,804 tests passed, 1 expected fail, 43 skipped (281.9 s and 282.3 s, load average about 5). Full Playwright on `E2E_PORT=3996`: 338 passed, 3 skipped, 0 failed (3.5 min).

### File List

- added: `packages/web/src/test-utils/fetch.test.ts` (review), `packages/core/src/git/upstream.test.ts`, `packages/core/src/git/exec.test.ts`, `packages/core/src/git/test-repo.test.ts`, `packages/core/src/attachments/remote-tips.test.ts`, `packages/server/src/contract/web-client.contract.test.ts`, `packages/web/src/test-utils/render.tsx`, `packages/web/src/test-utils/fetch.ts`, `_bmad-output/implementation-artifacts/35-16-test-speed-and-shape.md`
- modified (production seams): `packages/core/src/staging/bulk-approve.ts`, `packages/core/src/staging/bulk-reject.ts`, `packages/core/src/index-db/database.ts`
- modified (test infrastructure): `packages/core/src/git/test-repo.ts`, `packages/server/src/mcp-tools/test-harness.ts`
- modified (review): `packages/core/src/git/exec.test.ts`, `packages/core/src/git/test-repo.test.ts`, `packages/core/src/git/upstream.test.ts`, `packages/core/src/attachments/remote-tips.test.ts`, `packages/server/src/contract/web-client.contract.test.ts`, `packages/web/src/test-utils/fetch.ts`, `_bmad-output/implementation-artifacts/deferred-work.md` (plus the files above marked production seams and test infrastructure, and bulk-approve/bulk-reject/sync/sync-refs/merge/backup/PlacePill tests)
- modified (tests): `packages/core/src/staging/bulk-approve.test.ts`, `packages/core/src/staging/bulk-reject.test.ts`, `packages/core/src/git/sync-refs.test.ts`, `packages/core/src/git/sync.test.ts`, `packages/core/src/git/merge.test.ts`, `packages/core/src/backup/backup.test.ts`, `packages/server/src/collections/collections.test.ts`, `packages/server/src/mcp-tools/person-gallery.test.ts`, `packages/web/src/ui/PlacePill.test.tsx`, `packages/web/src/ui/EntityLink.test.tsx`, `packages/web/src/features/settings/McpSettingsPanel.test.tsx`

## Change Log

- 2027-01-01: Story created and implemented (Status → review).
- 2027-01-01: Code review: 20 patches applied, 3 deferred, 3 dismissed. Status → done.
