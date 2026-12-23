# Story 25.1: Measure first — instrumentation and load baseline

Status: done

<!-- Created 2026-12-23 by bmad-create-story. Epic 25 is fast-tracked (Sprint Change Proposal 2026-12-22 §4.1; sprint plan S1). -->

## Story

As the owner of the archive, working in the web app while an AI peer writes in bulk over MCP,
I want the server to measure where its time goes (event-loop delay, request and MCP-tool latency, every git step, every slow SQL statement, how often live events fire) and a repeatable load test that reproduces the slowdown against a throwaway copy of my data,
so that Stories 25.2–25.5 fix the actual cause of the hangs and timeouts, not a guessed one, and every later fix can be checked against a recorded baseline.

## Context: why this story exists and what it must decide

The user reports that while an agent writes in bulk over MCP, **pages hang for seconds, MCP calls time out, and tree and search are the worst affected** (planning session 2026-12-22). The Sprint Change Proposal listed suspects. Code analysis for this story **corrected one of them and added two new ones**. Treat all of them as hypotheses this story must confirm or refute with numbers:

| # | Hypothesis | Where it lives | What confirms it |
|---|---|---|---|
| H1 | Synchronous better-sqlite3 work blocks the single event loop (heavy tree, search, stats and quality queries; `index.transaction(...)` inside `withTransaction`) | `core/src/index-db/*`, `core/src/transaction/with-transaction.ts` (the "Update index in a SQLite transaction" block) | event-loop delay p99 spikes line up with slow `sql.*` spans and the `tx.index` span |
| H2 | git subprocess cost per write: `git add -- <paths>` + `git commit -m` + `git rev-parse HEAD` = **3 spawns per write** on a repo of about 50k tracked files and 13k commits. `git commit` refreshes index stats for every tracked file; `core.fsmonitor` and `core.untrackedCache` are both off on the data repo | `core/src/git/commit.ts`, `core/src/git/exec.ts` | `git.commit` p95 in the hundreds of ms or more |
| H3 | **No serialization across concurrent transactions.** Two writes at once (an MCP tool + a UI save, or two agents) run `git add`/`git commit` at the same time, so one can fail on `.git/index.lock`. The failure path calls `gitResetHard()`, which **also discards the other transaction's uncommitted files** | `with-transaction.ts` (three `gitResetHard` call sites), `staging/bulk-approve.ts`, `staging/bulk-reject.ts` | `git.lock_conflict` and `tx.rollback_reset` counters above zero in the two-agent scenario |
| H4 | Live-event fan-out: one `changed` event per committed write, so the web app refetches after each of 200 writes | `server/src/live-events.ts`, `core/src/transaction/commit-listeners.ts` | `live.changed_events` ≈ number of writes |
| H5 | Per-request MCP server construction: every `/mcp` HTTP call runs `buildMcpServer()` → `registerAllTools()` (builds every tool definition) | `server/src/transport/streamable-http.ts` (handler) | `mcp.build_server` span is a noticeable share of `mcp_http` duration |

**Correction to the Sprint Change Proposal:** a full-tree `git status` is **not** on the commit hot path. `gitStatus()` is called only from `server/src/recovery.ts`, at startup. Story 25.2's scope ("replace the full-tree git status on the commit path") must be revisited from this story's data. Report this explicitly.

**This story gates 25.3 and 25.4** (and refines 25.2 and 25.5). Its deliverable is numbers plus a written recommendation, **not fixes**. Do not fix anything you find here (beyond what the instrumentation itself needs). Record it in the report so the follow-up stories can be scoped correctly.

## Acceptance Criteria

1. **Perf mode is opt-in and free when off.** All new instrumentation turns on only when `ANCESTRY_PERF=1`. With it unset:
   - no statement wrappers are installed and no histograms are allocated;
   - per-span cost is a single boolean check;
   - existing log output is unchanged except for one additive field (AC 3);
   - the whole existing test suite passes unchanged.
2. **Event-loop delay is measured** with `perf_hooks.monitorEventLoopDelay({ resolution: 10 })` and `performance.eventLoopUtilization()`.
   - In perf mode, a `perf_loop` log line is written every `ANCESTRY_PERF_INTERVAL_MS` (default `10000`) with `loop_delay_ms: { p50, p95, p99, max }`, `elu` (0–1) and `interval_ms`, after which the histogram is reset.
   - The same numbers are available cumulatively through the stats endpoint (AC 6).
3. **Request and MCP timing is attributable.**
   - **HTTP:** the existing `response` log line (`server/src/plugins/logging.ts`) gains `route`: the route template (`request.routeOptions.url`, e.g. `/api/photos/:id`), falling back to the path without its query string. This is the one additive field allowed outside perf mode.
   - **MCP over HTTP:** the existing `mcp_http` log line (`transport/streamable-http.ts`) gains `build_ms` (time inside `buildMcpServer`) and `handle_ms` (connect + `handleRequest`). In perf mode both are also recorded as spans `mcp.build_server` and `mcp.handle`.
   - **Every MCP tool call, whatever the transport** (stdio included): the `CallToolRequestSchema` handler in `server/src/mcp-tools/register.ts` records a span `mcp.tool.<tool_name>` around `dispatchTool`. In perf mode it logs `mcp_tool` with `tool`, `request_id`, `duration_ms`, `ok`.
4. **Core records timing spans without depending on pino.**
   - A new module `packages/core/src/perf/` exports `perfEnabled()`, `timeSpan(name, fn)` / `timeSpanSync(name, fn)`, `countEvent(name, n?)` and `onPerf(listener)`. It follows the listener pattern of `transaction/commit-listeners.ts`. Core stays logger-free; the server subscribes and does all logging and aggregation.
   - Spans emitted by core in perf mode:
     - `tx.total`, `tx.user_fn`, `tx.validate`, `tx.fs_write`, `tx.index` (the synchronous `index.transaction(...)` block), `tx.git` (add + commit + rev-parse), `tx.listeners` (commit-listener dispatch), all in `with-transaction.ts`;
     - `git.<subcommand>` (e.g. `git.add`, `git.commit`, `git.rev-parse`, `git.reset`, `git.status`) for every call through `core/src/git/exec.ts`, which covers transactions, bulk approve/reject, batch flushes and recovery;
     - `sql.statement` for every statement run through the index DB (AC 5).
   - Counters:
     - `git.lock_conflict` (git stderr mentions `index.lock` or "Another git process");
     - `tx.rollback_reset` (each `gitResetHard` call, with `reason`: `fs_write` | `index` | `git` | `bulk_approve` | `bulk_reject`);
     - `tx.replayed` (idempotent replay);
     - `live.changed_events` (server, in `live-events.ts`).
5. **Slow SQL is visible, with no data in the logs.**
   - In perf mode, `IndexDatabase` wraps statements created through `db.prepare(...)` so that `run` / `get` / `all` / `iterate` are timed.
   - Each execution feeds the `sql.statement` histogram under a **fingerprint**: the SQL text with whitespace collapsed, truncated to 80 characters. **Bound parameter values are never recorded.**
   - Executions taking `ANCESTRY_PERF_SLOW_SQL_MS` or longer (default `20`) are logged individually as `perf_slow_sql` with fingerprint, `duration_ms` and `rows` (count only, for `all`).
   - `db.transaction(...)` callers are covered through `tx.index` (AC 4). Wrapping must not change return values, errors or the synchronous semantics of better-sqlite3.
6. **Aggregated stats can be read and reset over HTTP, locally only.**
   - In perf mode the server registers `GET /api/perf_stats` and `POST /api/perf_reset`.
   - `perf_stats` returns JSON in snake_case: per span name and SQL fingerprint, `count`, `total_ms`, `p50_ms`, `p95_ms`, `p99_ms`, `max_ms`; all counters; cumulative loop delay and ELU; `since` (ISO time of the last reset).
   - Both routes answer **404 when perf mode is off** and **403 (Problem Details) to non-loopback clients**, using `isLoopbackIp` from `transport/http-exposure.ts`.
   - They are diagnostic routes and are **not** published as MCP tools.
   - Histograms use a bounded structure: an HDR-style log bucket or a fixed reservoir per name, with no unbounded arrays.
7. **There is a repeatable load test against a throwaway copy of the data.** It lives in `scripts/perf/` (package `@ancestry-manager/scripts`), with two commands:
   - `pnpm --filter @ancestry-manager/scripts perf:prepare --from <data repo> --to <sandbox dir> [--skip-attachments]`
     - Makes a local `git clone` (objects hardlinked) of the data repo.
     - `--skip-attachments` uses sparse checkout to leave out `attachments/`.
     - Writes a marker file `.ancestry-perf-sandbox` in the sandbox.
     - Builds the SQLite index (reuse core's existing rebuild; **time it and record the duration**).
   - `pnpm --filter @ancestry-manager/scripts perf:baseline --sandbox <dir> [--writes 200] [--readers 4] [--out <dir>]`
     - **Safety:** refuses (exit code 2, clear message) unless the marker exists, and refuses if the sandbox's realpath equals the realpath of `ANCESTRY_DATA_REPO_ROOT` or of `data_repo_root` in `.ancestry-manager.toml`. **It never writes to the real data repo.**
     - Starts the built server (`packages/server/dist/index.js`; it fails fast with a hint to run `pnpm build` if the build is missing) as a child process with `ANCESTRY_DATA_REPO_ROOT=<sandbox>`, a free `PORT`, `MCP_TRANSPORT=streamable-http`, a random 48-character `MCP_HTTP_TOKEN`, `ANCESTRY_PERF=1` and `LOG_LEVEL=info`.
     - **Amended 2026-12-23 (code review decision 1):** the full server stderr goes to `<sandbox>/.ancestry-manager-state/perf-server-<stamp>.log`, deleted with the sandbox, because its request lines carry URLs with search terms and IDs. A redacted extract goes to `<out>/25-1-baseline-<stamp>.server-extract.jsonl`: perf, MCP tool and MCP request lines plus errors, with whitelisted fields only (no URLs, no error messages).
     - Drives writes through the real MCP SDK client (`Client` + `StreamableHTTPClientTransport` from `@modelcontextprotocol/sdk`, the same major/minor as the server's `^1.32`).
8. **The scenarios reproduce the user's experience.** Each scenario resets the stats first (`perf_reset`) and snapshots them afterwards (`perf_stats`).
   - **S0 idle reads (60 s):** readers only.
   - **S1 one agent, bulk write:** `start_batch` → N writes (default 200), sent one at a time as an agent does, mixing `create_evidence`, `update_conclusion`, `create_note` and `update_person_metadata` against IDs sampled from the sandbox → `end_batch` → `bulk_approve_staged_writes` for the batch. Readers run concurrently the whole time.
   - **S2 two agents at once:** two batches of N/2 sent in parallel, approved in parallel, with readers running. This exposes H3.
   - **Readers** (concurrency `--readers`, default 4) loop over what the web app actually calls:
     - person page = `GET /api/get_entity` + `GET /api/get_backlinks` + `GET /api/person_gallery` for a random person;
     - tree = `POST /api/tree_neighborhood` for a random person;
     - search = `/api/search` with names sampled from the sandbox;
     - stats = `GET /api/stats` and `GET /api/quality`.
     Read each route's argument shape from its route file. Do not guess.
   - Every write carries valid `_provenance` (`model: "perf-load"`, `version: <date>`, `prompt_template_id: "perf-25-1"`) and a fresh `_request_id`.
   - The client timeout per MCP call is 60 s. Report the number of calls over 10 s and over 30 s, and any timeouts or errors, with their Problem Details `type`.
9. **The baseline report is written and compared with NFR30.**
   - `perf:baseline` writes `<out>/25-1-baseline-<timestamp>.json` (raw client latencies per endpoint and tool; the stats snapshot per scenario; environment: Node version, OS, CPU, data-repo counts of tracked files and commits, index rebuild time) and a Markdown summary `<out>/25-1-baseline-<timestamp>.md`.
   - The default `<out>` is `_bmad-output/implementation-artifacts/perf/`.
   - The Markdown summary includes:
     - (a) a table per scenario of p50 / p95 / p99 / max for person page, tree, search, stats and each MCP tool, marked pass/fail against **NFR30**: person page p95 < 300 ms, tree/search p95 < 1 s, zero MCP timeouts, event-loop delay p99 < 50 ms;
     - (b) the top 10 spans by `total_ms` and the top 10 by `p99_ms`;
     - (c) the top 10 SQL fingerprints by `total_ms`;
     - (d) the counters (`git.lock_conflict`, `tx.rollback_reset` by reason, `live.changed_events`, `tx.replayed`);
     - (e) a **Findings** section stating, for each hypothesis H1–H5, *confirmed / refuted / inconclusive*, with the numbers behind it;
     - (f) a **Recommendation** section: the concrete scope for 25.2–25.5 (including whether 25.3 and 25.4 are needed), whether the NFR30 targets stand, and anything new (for example, if H3 is confirmed, a write-serialization or lock fix that may need to come before 25.3/25.4).
10. **The real baseline is recorded.** The dev agent runs `perf:prepare` (with `--skip-attachments`) against the real data repo, into a sandbox under the session scratchpad or `/tmp` (never inside either repo), then runs `perf:baseline` with defaults. The resulting `.md` and `.json` are kept under `_bmad-output/implementation-artifacts/perf/`. The `.json` contains **no entity content**: only IDs, timings and counts. Its key findings are copied into this story's Completion Notes. The sandbox is deleted afterwards.
11. **Guardrails hold.**
    - All logs go to **stderr** (stdout carries MCP JSON-RPC under the stdio transport).
    - No request or response bodies, SQL parameter values or entity content appear in any log or report.
    - No `console.*` in committed code except the existing bootstrap line. Scripts use the `pino` logger to stderr, or `process.stdout.write` for the final CLI summary only.
    - **Amended 2026-12-23 (code review decision 2):** CLI progress lines may also use `process.stderr.write`.
    - TypeScript strict, no `any`, snake_case in every JSON/report field.
    - No new runtime dependencies in `core` or `server`. `scripts` may add `@modelcontextprotocol/sdk` (same version range as the server) as a dependency.

## Tasks / Subtasks

- [x] **T1 — Core perf module** (AC 1, 4)
  - [x] `packages/core/src/perf/index.ts` (+ `perf.test.ts`): `perfEnabled()` reads `process.env.ANCESTRY_PERF === '1'` **once, at first use, cached**, with a test-only override `setPerfEnabledForTests(boolean)`; `timeSpan` (async), `timeSpanSync`, `countEvent`, `onPerf(listener) → unsubscribe`. Listener errors are swallowed, as in commit-listeners. When disabled, `timeSpan(name, fn)` is just `fn()`.
  - [x] Export from `packages/core/src/index.ts`.
- [x] **T2 — Instrument core write paths** (AC 4)
  - [x] `with-transaction.ts`: wrap each phase (see AC 4 names); `countEvent('tx.replayed')` on the replay branch; `countEvent('tx.rollback_reset', { reason })` before each `gitResetHard`. **Do not reorder or change any logic.** The counter needs a `reason` label, so let `countEvent` accept an optional `labels` object that the server folds into the counter key (e.g. `tx.rollback_reset{reason=index}`).
  - [x] `git/exec.ts`: time each call as `git.<args[0]>`, skipping leading `-c key=value` pairs (as `gitCommit` passes); detect lock-conflict stderr → `countEvent('git.lock_conflict')`. Rethrow exactly as before.
  - [x] `staging/bulk-approve.ts`, `staging/bulk-reject.ts`: `countEvent('tx.rollback_reset', { reason: 'bulk_approve' | 'bulk_reject' })` before their `gitResetHard`.
- [x] **T3 — SQL statement timing** (AC 5)
  - [x] In `index-db/database.ts`, when `perfEnabled()`, wrap `db.prepare` so the returned `Statement`'s `run/get/all/iterate` are timed. `iterate` is timed from the call until the iterator finishes or is closed. Preserve `this` binding, return types and thrown errors. `pluck/raw/expand/bind` return the statement, so keep chaining working (wrap via a Proxy, or patch only the four execution methods on the instance).
  - [x] Fingerprint helper (collapse whitespace, cut at 80 characters), unit-tested; a test asserts parameter values never appear in emitted events.
- [x] **T4 — Server aggregation, logs and stats routes** (AC 2, 3, 5, 6)
  - [x] `packages/server/src/perf/aggregator.ts` (+ test): subscribes with `onPerf`; bounded percentile histograms per name; counters; the loop monitor (`monitorEventLoopDelay`, ELU deltas); the interval `perf_loop` log; `perf_slow_sql` logs; `snapshot()` / `reset()`. Clear the timer and unsubscribe on app close (`onClose` hook, like `detachLiveEvents` in `app.ts`).
  - [x] `packages/server/src/routes/perf-stats.ts` (+ test via `app.inject`, which can set `remoteAddress` for the 403 case): `GET /api/perf_stats`, `POST /api/perf_reset`; 404 when off; 403 for non-loopback clients, as Problem Details via `problem()` / `ERROR_TYPES` from `problem-details.ts`. Register it in `routes/register.ts` (or in `buildApp` when perf is on).
  - [x] `plugins/logging.ts`: add `route` to the `response` log (always on).
  - [x] `transport/streamable-http.ts`: measure `build_ms` / `handle_ms`; add them to `mcp_http`; spans in perf mode.
  - [x] `mcp-tools/register.ts`: span plus `mcp_tool` log around `dispatchTool` in the CallTool handler.
  - [x] `live-events.ts`: `countEvent('live.changed_events')` per published event.
- [x] **T5 — Load-test scripts** (AC 7, 8, 9)
  - [x] `scripts/perf/prepare.ts`, `scripts/perf/baseline.ts`, `scripts/perf/scenarios.ts`, `scripts/perf/report.ts`, `scripts/perf/safety.ts` (+ `safety.test.ts`, `report.test.ts` for the percentile and table maths). Add `"perf:prepare": "tsx perf/prepare.ts"` and `"perf:baseline": "tsx perf/baseline.ts"` to `scripts/package.json`; add the `@modelcontextprotocol/sdk` dependency.
  - [x] Sample IDs and search terms from the sandbox through the server's own read API (`/api/query`, `/api/search`) or the sandbox index. Do not parse markdown yourself.
  - [x] Build write payloads from each tool's `inputSchema` (`tools/list`) plus the operation arg schemas in `packages/schema/spec/json-schema/mcp-tools/`. Use the real shapes, and verify on a tiny run (`--writes 10`) that every write is accepted before running the full scenarios.
  - [x] Shut the child server down cleanly (SIGTERM; it drains batch buffers, see `index.ts` `shutdown`) and fail loudly if it exits early.
- [x] **T6 — Run the real baseline and write findings** (AC 9, 10)
  - [x] `perf:prepare --from ~/src/jto-ancestry-tree-data --to <scratch>/perf-sandbox --skip-attachments` (the dev server's repo is set in `run.sh` as `ANCESTRY_DATA_REPO_ROOT`; read it from there if the path differs).
  - [x] `perf:baseline` with defaults; keep the `.md` / `.json` under `_bmad-output/implementation-artifacts/perf/`; fill in Findings and Recommendation; copy the key numbers into Completion Notes; delete the sandbox.
- [x] **T7 — Verify** (AC 1, 11)
  - [x] `pnpm build && pnpm test` green; `pnpm -r typecheck` and lint clean.
  - [x] Start the server once **without** `ANCESTRY_PERF` and confirm: no `perf_*` logs, `/api/perf_stats` → 404, and `response` lines carry `route`.

### Review Findings

<!-- Code review 2026-12-23 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 2 decision-needed, 21 patch, 1 defer, 1 dismissed. -->

- [x] [Review][Decision] Server log location vs AC 7 — **resolved 2026-12-23: option (a).** Amend AC 7: the full log stays in the sandbox, and a redacted extract (perf_*, mcp_tool, mcp_http lines with `url` removed) goes to `<out>`. Becomes a patch below.
- [x] [Review][Patch] Write a redacted server-log extract to `<out>` and amend AC 7 accordingly [scripts/perf/baseline.ts, story AC 7]
- [x] [Review][Decision] Script progress output vs AC 11 — **resolved 2026-12-23: option (a).** Amend AC 11 to allow `process.stderr.write` for CLI progress. Becomes a patch below.
- [x] [Review][Patch] Amend AC 11: CLI progress may use `process.stderr.write` [story AC 11]
- [x] [Review][Patch] `stopServer` / `waitForServer` ignore a child killed by a signal (`signalCode`), so the script hangs or silently exits 0 with no report [scripts/perf/baseline.ts:74,88]
- [x] [Review][Patch] Event-loop delay includes the 10 ms sampling resolution (verified: idle min 10.04 ms). Subtract the resolution, clamped at 0, and regenerate the baseline [packages/server/src/perf/aggregator.ts:loopSummary]
- [x] [Review][Patch] Report corrections: the H1 text "no SQL reached 20 ms" contradicts the tables (20.14 / 29.54 ms); add the caveat that ELU ≈ 1 comes from closed-loop readers; always list the four required counters, including zeros (AC 9d) [scripts/perf/report.ts, perf/25-1-baseline-*.md]
- [x] [Review][Patch] The JSON holds summaries, not the raw client latencies AC 9 asks for; reader error types are dropped [scripts/perf/baseline.ts:toSummaries]
- [x] [Review][Patch] Failed transactions emit no total. Add a `tx.failed{stage}` span; record `mcp.handle` in a `finally`; add a `staging.flush` span around chunk flushes so flush-level git cost is visible [with-transaction.ts, streamable-http.ts, flush-batch-commits.ts]
- [x] [Review][Patch] `build_ms`/`handle_ms` are logged outside perf mode (AC 1 vs AC 3); `route` falls back to the raw path on 404s. Use the constant `<not_found>` [streamable-http.ts, plugins/logging.ts]
- [x] [Review][Patch] Reader `fetch` calls have no timeout; failed reads are counted as latency samples and can produce a false NFR30 PASS. Add a backoff after errors [scripts/perf/scenarios.ts:getJson/postJson/runReaders, report.ts:checkNfr30]
- [x] [Review][Patch] `McpAgent.call` counts a call twice, as a SyntaxError, when the tool result is not JSON [scripts/perf/scenarios.ts:call]
- [x] [Review][Patch] Safety guard hardening: resolve relative toml/run.sh paths against the app root; expand `$HOME`; make `export` optional; collect every match; check containment in both directions; compare `marker.source` with protected paths; invalid marker → SafetyError (exit 2) [scripts/perf/safety.ts]
- [x] [Review][Patch] Sandbox: remove the `origin` remote, which points at the real repo; check at runtime that the server opened the sandbox (pid in `server.lock`); `prepare` cleans up after a failure and creates `.git/info` [scripts/perf/prepare.ts, baseline.ts]
- [x] [Review][Patch] SQL fingerprint: replace literals with `?`; use a longer prefix plus a short hash of the full text so long shared prefixes don't merge [packages/core/src/perf/index.ts:sqlFingerprint]
- [x] [Review][Patch] The baseline runs the server with `LOG_LEVEL=debug`, which adds logging load to the run being measured. Use `info` [scripts/perf/baseline.ts:spawn]
- [x] [Review][Patch] Readers cycle through the first 300 people in a fixed order. Sample a shuffled set from a larger pool; document the tree request of 20 IDs [scripts/perf/scenarios.ts:collectSamples]
- [x] [Review][Patch] `POST /api/perf_reset` can be triggered by a cross-site request. Require `content-type: application/json` [packages/server/src/routes/perf-stats.ts]
- [x] [Review][Patch] Aggregator: it leaks if `buildApp` throws after `start()`; NaN or negative durations should be dropped and counted; clamp the env intervals [aggregator.ts, app.ts]
- [x] [Review][Patch] Any tool name a client sends adds a span key with no limit. Record unknown names as `mcp.tool.unknown` [packages/server/src/mcp-tools/register.ts]
- [x] [Review][Patch] `isLockConflict` should match stderr only and also catch "cannot lock ref"; `gitSubcommand` should skip leading global options [packages/core/src/git/exec.ts]
- [x] [Review][Patch] Harness robustness: entry-point check via `pathToFileURL`; `numArg` should allow 0; `waitForServer` should fail fast on an unexpected status and time out its fetch; add child/log error listeners and end the log on `close`; abort the scenario if `start_batch` fails [scripts/perf/baseline.ts, prepare.ts, scenarios.ts]
- [x] [Review][Patch] Statement-timing wrapper: document that `iterate()` measures wall time; add `throw()`; document that perf mode is decided at `open()` [packages/core/src/index-db/database.ts]
- [x] [Review][Patch] Server work from a timed-out call can carry over into the next scenario's stats. Add a settle wait before `perf_reset` and a caveat in the report [scripts/perf/baseline.ts:runScenario]
- [x] [Review][Patch] The Dev Agent Record says 27 new tests; the diff has 33 [25-1 story file, Dev Agent Record]
- [x] [Review][Defer] The loopback-only guard on perf routes can be bypassed by a local reverse proxy (all clients appear as 127.0.0.1) [packages/server/src/routes/perf-stats.ts] — deferred. Belongs with Epic 27 (identity and access), which replaces loopback trust with real auth.

## Dev Notes

### Files to UPDATE: current state and what must be preserved

- **`packages/core/src/transaction/with-transaction.ts`**. Phases in order: idempotency check (`getProcessedRequest`) → user fn inside `runWithPendingOverlay` → Ajv validation of entity writes and path validation of file writes → file writes (`writeEntityFile`, `rm`, `writeFile`) → `index.transaction(() => { upserts, deletes, staged-write rows, attachment_text FTS ops })` → unless `opts.skipGitCommit`: `gitAdd(relPaths)` + `gitCommit(meta, identity)` → processed_requests + commit listeners. `gitResetHard` is the rollback in three places.
  - **Preserve exactly:** phase order, return shapes (`{ ok:false, errors }`), the `skipGitCommit` behaviour (chunked commits, Story 7.2), the `onReplay` hook, AsyncLocalStorage overlay scoping (Story 20.3). Spans must wrap; they must not restructure.
- **`packages/core/src/git/exec.ts`**. `execFile('git', args, { cwd, maxBuffer: 100MB, env: {...process.env, GIT_TERMINAL_PROMPT:'0'} })`; on error it throws `Error("git <args> failed (exit N): …\n<stderr>")`. Keep the error message format; tests and callers match on it.
- **`packages/core/src/git/commit.ts`**. `gitAdd` = `git add -- <paths>`; `gitCommit` = `git [-c user.name=… -c user.email=…] commit -m <msg>` then `git rev-parse HEAD`; `gitResetHard` = `git reset --hard HEAD`; `gitStatus` = `git status --porcelain=v1 -z` (**startup recovery only**, `server/src/recovery.ts`). No change needed here if `exec.ts` does the timing.
- **`packages/core/src/index-db/database.ts`**. `IndexDatabase.open()` sets WAL, `synchronous = NORMAL`, `foreign_keys = ON`, applies schema and additive migrations. `openInMemory()` is used by tests. Install the statement wrapper in both, only when perf is on.
- **`packages/server/src/plugins/logging.ts`**. One `request` and one `response` log per request; never logs bodies (NFR21 privacy floor). Add only `route`.
- **`packages/server/src/transport/streamable-http.ts`**. Stateless Streamable HTTP: **a new `Server` per request** (`buildMcpServer` → `registerAllTools`), `enableJsonResponse: true`, `reply.hijack()`. It already logs `mcp_http` with `rpc_method`, `tool`, `status`, `duration_ms`. Add `build_ms` / `handle_ms` only. Do not change the stateless design here; H5 only measures it.
- **`packages/server/src/mcp-tools/register.ts`**. The CallTool handler validates `_request_id`, then `dispatchTool(ctx, registry, name, args, requestId)`; unhandled errors go to `internalProblem`. Wrap the dispatch call only.
- **`packages/server/src/live-events.ts`**. `onCommitted` → `ctx.eventHub.publish(toChangedEvent(...))`. Add the counter only.
- **`packages/server/src/app.ts`**. Plugin order: request-id → logging → error-handler → multipart → (network-exposed 403 hook) → routes → MCP HTTP → static SPA → live events. Start the aggregator next to `attachLiveEvents`, with matching `onClose` cleanup.
- **`scripts/package.json`**. Currently acceptance-gate tooling with `tsx` scripts and a dependency on `@ancestry-manager/core`. Add the perf scripts there; it is the established home for CLI tooling (`path-a-roundtrip.ts`, `acceptance-gate.ts`, `shared.ts`). Look at `shared.ts` for existing helpers before writing new ones.

### Existing things to reuse, not reinvent

- The listener pattern: `core/src/transaction/commit-listeners.ts` (`onCommitted`).
- Loopback check: `isLoopbackIp` in `server/src/transport/http-exposure.ts`.
- Problem Details: `problem()`, `ERROR_TYPES` in `server/src/problem-details.ts`.
- Request IDs: `newRequestId()` from core, the ULID pattern in `plugins/request-id.ts`.
- Batch lifecycle tools: `start_batch` / `end_batch` / `bulk_approve_staged_writes` (Epics 7 and 20). The batch commit buffer flushes every `ANCESTRY_BATCH_CHUNK_SIZE` (default 10) staged writes. Leave it at the default for the baseline (that is what the user runs) and record the value in the report.
- Index rebuild: the existing core rebuild (`core/src/index-db/rebuild.ts`), used for the sandbox in `perf:prepare`.
- Timing already in the code: `performance.now()` patterns in `transport/streamable-http.ts` and `attachments/extraction-queue.ts`.

### Architecture compliance

- Package graph is unchanged: `schema ← core ← server`; `scripts` depends on core (and now the MCP SDK). **Core gets no pino dependency.** Events flow out through `onPerf`.
- Every canonical write still goes through `withTransaction()`; this story adds no write path. The load test writes only through the real MCP tools, against a sandbox.
- Problem Details (RFC 9457) for the new routes' errors; `x-request-id` behaviour is unchanged.
- No telemetry: everything stays local in stderr logs and local files (NFR19). There are no outbound calls.
- Tests are co-located and use Vitest. Core tests that touch git use real temporary repos and **never mock git** (project-context rule). For the lock-conflict test, create `.git/index.lock` in a temporary repo, run `gitAdd`, and assert the counter increments and the error still throws.

### Testing standards

- Unit: perf module (enable/disable, listener isolation, sync/async spans, labels); fingerprint plus no-params guarantee; aggregator percentiles and bounded memory; safety guard (marker missing → exit 2; real-repo path → exit 2); report table maths.
- Integration (`app.inject`): `perf_stats` 404 when off, 200 when on, 403 for a non-loopback `remoteAddress`; `perf_reset` empties the counters; a write through a route produces `tx.*` and `git.*` spans.
- Regression: the full suite with perf off must pass unchanged (AC 1).
- The baseline run itself is a manual, recorded step (T6), not a CI test. It needs the real data repo.

### Library and version notes

- `perf_hooks.monitorEventLoopDelay` and `performance.eventLoopUtilization` are stable in Node 24 (the project's pinned LTS, `.nvmrc`). The histogram reports **nanoseconds**: convert to ms. Call `enable()` once, and `reset()` after each interval read.
- better-sqlite3 `^13.2` (core): statement methods are synchronous. `iterate()` returns an iterator; time it until exhausted or `return()` is called.
- `@modelcontextprotocol/sdk` `^1.32.3` (server). For the client use `@modelcontextprotocol/sdk/client/index.js` (`Client`) and `@modelcontextprotocol/sdk/client/streamableHttp.js` (`StreamableHTTPClientTransport`), passing `requestInit: { headers: { Authorization: 'Bearer <token>' } }`. The server is **stateless**, so no session ID is needed. Use the same version range in `scripts/package.json` so pnpm resolves a single copy.
- Fastify `^5.12`: `request.routeOptions.url` gives the route template (undefined for 404s; fall back to the path).

### Project Structure Notes

- New: `packages/core/src/perf/`, `packages/server/src/perf/`, `packages/server/src/routes/perf-stats.ts`, `scripts/perf/`, `_bmad-output/implementation-artifacts/perf/` (report output).
- File naming: `kebab-case.ts`; tests next to their source as `<name>.test.ts`; no `__tests__` folders.
- New routes follow `/api/<snake_case>`. They are diagnostic, so they are deliberately not MCP tools; say so in a comment.

### References

- [Source: _bmad-output/planning-artifacts/sprint-change-proposal-2026-12-22.md#4.1 NEW Epic 25]
- [Source: _bmad-output/planning-artifacts/epics.md#Epic 25: Performance & Concurrency Under MCP Load]
- [Source: _bmad-output/planning-artifacts/sprint-plan-v1.5-2026-12-23.md (S1)]
- [Source: _bmad-output/planning-artifacts/prd.md#NFR (NFR30 is added by the pending PRD edit, §4.7; the targets are as in this story)]
- [Source: _bmad-output/project-context.md: withTransaction rule, no console.log, Pino, stderr for stdio MCP, never mock git, snake_case]
- [Source: packages/core/src/transaction/with-transaction.ts; packages/core/src/git/exec.ts; packages/core/src/git/commit.ts; packages/core/src/index-db/database.ts]
- [Source: packages/server/src/app.ts; plugins/logging.ts; transport/streamable-http.ts; mcp-tools/register.ts; live-events.ts; recovery.ts]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), via bmad-dev-story, on the `dev` branch (worktree `~/src/ancestry_manager-dev`).

### Implementation Plan

- **Core** (`packages/core/src/perf/`): `perfEnabled()` (cached `ANCESTRY_PERF === '1'`, test override), `timeSpan` / `timeSpanSync` / `recordSpan`, `countEvent(name, labels?, n)`, `onPerf()`, `sqlFingerprint()`. Logger-free, using the commit-listeners pattern.
- **`withTransaction`:** a phase marker (`phase(name)` records the time since the previous mark), so the code keeps its exact structure and early returns. Spans: `tx.idempotency`, `tx.user_fn`, `tx.validate`, `tx.fs_write`, `tx.index`, `tx.git`, `tx.record`, `tx.listeners`, `tx.total`. Two more than the story listed (`tx.idempotency`, `tx.record`) so that the phases add up to `tx.total`. `tx.replayed` and `tx.rollback_reset{reason}` counters.
- **`git/exec.ts`:** `git.<subcommand>` span (skipping `-c k=v` pairs; `{outcome=error}` label on failure) and a `git.lock_conflict` counter. The error message format is unchanged.
- **`IndexDatabase`:** in perf mode only, `installStatementTiming()` wraps `db.prepare` and patches `run/get/all/iterate` on each statement instance (chaining keeps working). Emits `sql` events with the fingerprint and row count only.
- **Server:**
  - `PerfAggregator`: bounded log-bucket histograms (9 % resolution), counters keyed `name{label=value}`, `monitorEventLoopDelay` plus ELU, `perf_loop` interval log, `perf_slow_sql` log.
  - `/api/perf_stats` and `/api/perf_reset`: registered in `buildApp`, always present; 404 when perf mode is off, 403 for non-loopback clients.
  - Log fields: `route` on every `response` line; `build_ms`/`handle_ms` on `mcp_http`.
  - Spans and counters: `mcp.tool.<name>` span plus an `mcp_tool` log in the CallTool handler; `live.changed_events` counter.
- **Scripts** (`scripts/perf/`): `prepare.ts` (local clone, sparse checkout without `attachments/`, index + staging rebuild timed, git-excluded marker), `baseline.ts` (spawns the built server, S0/S1/S2, JSON + Markdown), `scenarios.ts` (readers plus an MCP SDK agent), `report.ts` (pure maths/Markdown), `safety.ts` (marker and protected-path guard covering env, `.ancestry-manager.toml` and `run.sh`).

### Debug Log References

- The first `perf-stats` integration test failed with `ctx.now is not a function`: the test context lacked `now`, a test setup gap, not a code issue. Fixed in the test.
- `IntervalHistogram` is not exported by the installed `@types/node`; used `ReturnType<typeof monitorEventLoopDelay>`.
- The smoke run (10 writes) found that one sampled surname produced FTS5 syntax errors (400). The sampler now uses letters-and-spaces terms only; the search bug is recorded as a side finding.
- Privacy fix during the run: the server log records request URLs (search terms, ids), so the baseline now writes it **inside the sandbox** (deleted with it) instead of the report folder. A check confirmed that none of the 50 sampled terms or 375 ids appear in the kept `.json` / `.md`.

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).
- All 11 ACs implemented and verified:
  - **Tests:** full suite **2825 passed / 3 skipped** (339 files) after the review fixes; 43 new tests across `perf.test.ts`, `instrumentation.test.ts`, `statement-timing.test.ts`, `aggregator.test.ts`, `perf-stats.test.ts`, `safety.test.ts`, `report.test.ts`, `redact.test.ts`. (The first version of this record said 27; the correct count before the review fixes was 33.)
  - **Static checks:** `pnpm -r typecheck` exit 0; ESLint clean on every touched file.
  - **Perf mode off (manual check):** `/api/perf_stats` → 404, zero `perf_*` log lines, and `response` lines carry `route` (e.g. `/api/photos/:id`).
- **Real baseline** (T6; re-run after the code review fixes, replacing the first run): `_bmad-output/implementation-artifacts/perf/25-1-baseline-2026-12-23T20-45-11-263Z.{md,json,server-extract.jsonl}`, against a sandbox clone of `jto-ancestry-tree-data` (53,072 files, 13,098 commits, 14,138 entities; index rebuild 8.2 s). The sandbox was deleted afterwards. Key findings:
  - **H3 confirmed, severe:** two agents at once → 40 git lock conflicts, failed adds/commits, a bulk-approve rollback, `end_batch` 500, and **a `bulk_approve_staged_writes` call that never returned (60 s client timeout); the redacted extract shows no completion line for it**. Reproduced in three runs. This is the strongest match for "MCP calls time out".
  - **H1 refuted** as the main cause on this hardware: net loop delay p99 17/47/21 ms (S0/S1/S2), within the 50 ms target. Reads stayed within NFR30 in all scenarios. ELU ≈ 1 comes from the closed-loop readers.
  - **H2 confirmed but contained:** `staging.flush` p50 159 ms per chunk of 10 (`git add` p50 57 ms, `git commit` p50 80 ms).
  - **H4 confirmed:** 204 live events for 200 writes. Browser impact not measured.
  - **H5 refuted:** MCP server build is 0.27 % of `/mcp` time.
  - **New H6:** `/api/stats` re-runs `git log` over the full history after every commit (p95 301 ms during writes vs 17 ms idle).
  - **New H7:** bulk approval of 200 items takes 9.3 s (~46 ms per item).
- **Recommendation** (in the report): first, serialize every git-touching write (promote and rescope 25.4: a mutex, not a worker), commit only the transaction's own paths, and fix the hung approval. Rescope 25.2 to an incremental `/api/stats`, fsmonitor/untrackedCache, and bulk-approval speed. Raise 25.5's priority and add a browser measurement. Defer 25.3 until the baseline is re-run on the VPS/Docker target. NFR30 stands; add a bulk-approval target.
- Not done here, by design (the story says measure, don't fix): none of the findings above were fixed.
- **Code review 2026-12-23:** 2 decisions (resolved as amendments to AC 7 and AC 11), 23 patches applied, 1 deferred (proxy bypass of the loopback guard, belongs with Epic 27), 1 dismissed (Findings/Recommendation are written by hand by design, T6).
  - **Fixes:** loop delay net of the 10 ms resolution; signal-aware server stop; the server must hold the sandbox's lock before any write; `origin` removed from sandboxes; hardened safety guard (relative and `$HOME` paths, nesting, invalid markers → exit 2); fetch timeouts; failed reads kept out of latency and failing NFR30; raw latencies in the JSON; required counters always shown; `tx.failed{stage}` and `staging.flush` spans; `mcp.handle` timed on failure; perf-only MCP log fields; `<not_found>` route; literal-normalized and hashed SQL fingerprints; `perf_reset` requires JSON; unknown tool names → `mcp.tool.unknown`; settle wait between scenarios; redacted log extract.
  - **Not applied as suggested:** comparing `marker.source` with the protected paths. The source *is* the real repo by design, so the guard instead requires the sandbox to be separate from its source.
  - **Pre-existing lint findings, out of scope:** `core/src/index-db/upsert.ts:110` (unused disable directive) and `core/src/staging/bulk-approve.test.ts:98` (`import()` type annotation). Neither file is touched by this story.

### File List

New:
- `packages/core/src/perf/index.ts`
- `packages/core/src/perf/perf.test.ts`
- `packages/core/src/perf/instrumentation.test.ts`
- `packages/core/src/index-db/statement-timing.test.ts`
- `packages/server/src/perf/aggregator.ts`
- `packages/server/src/perf/aggregator.test.ts`
- `packages/server/src/routes/perf-stats.ts`
- `packages/server/src/routes/perf-stats.test.ts`
- `scripts/perf/prepare.ts`
- `scripts/perf/baseline.ts`
- `scripts/perf/scenarios.ts`
- `scripts/perf/report.ts`
- `scripts/perf/report.test.ts`
- `scripts/perf/safety.ts`
- `scripts/perf/safety.test.ts`
- `scripts/perf/redact.test.ts`
- `_bmad-output/implementation-artifacts/perf/25-1-baseline-2026-12-23T20-45-11-263Z.md`
- `_bmad-output/implementation-artifacts/perf/25-1-baseline-2026-12-23T20-45-11-263Z.json`
- `_bmad-output/implementation-artifacts/perf/25-1-baseline-2026-12-23T20-45-11-263Z.server-extract.jsonl`

Modified:
- `packages/core/src/index.ts`
- `packages/core/src/git/exec.ts`
- `packages/core/src/index-db/database.ts`
- `packages/core/src/transaction/with-transaction.ts`
- `packages/core/src/staging/bulk-approve.ts`
- `packages/core/src/staging/bulk-reject.ts`
- `packages/core/src/staging/flush-batch-commits.ts`
- `packages/server/src/app.ts`
- `packages/server/src/live-events.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/plugins/logging.ts`
- `packages/server/src/transport/streamable-http.ts`
- `scripts/package.json`
- `pnpm-lock.yaml`
- `_bmad-output/implementation-artifacts/25-1-measure-first-instrumentation-and-load-baseline.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)
- `_bmad-output/implementation-artifacts/deferred-work.md`

Deleted:
- `_bmad-output/implementation-artifacts/perf/25-1-baseline-2026-12-23T20-11-41-349Z.{md,json}` (first run, replaced)

## Change Log

- 2026-12-23: Story 25.1 implemented. Opt-in perf instrumentation (`ANCESTRY_PERF=1`) in core and server, `/api/perf_stats` and `/api/perf_reset`, the `perf:prepare` / `perf:baseline` load test, and the first real baseline with findings and recommendation. Status → review.
- 2026-12-23: Code review: 23 patches applied, ACs 7 and 11 amended by decision, 1 item deferred to Epic 27. Baseline re-run with the corrected instrumentation. Status → done.
