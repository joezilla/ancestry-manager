# Story 35.6: Log and error redaction

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story on dev, authorised by the owner; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.6 ("No query strings in request logs, generic 500 bodies, a git error redactor, validated branch names in bodies"; #6, I-7, I-16); architecture-review-2027-01-01.md Top 10 #6, I-7, I-16. Surveyed on dev at f09d734. -->

## Story

As the owner of an archive that holds real family data,
I want server logs, 5xx error bodies and git error text to carry no names, record ids, data-repo paths, remote credentials or tokens,
so that logs that end up in Docker, Unraid and support pastes never leak family data or secrets, while operators still get stable codes, counts and hashes to diagnose problems.

## Scope

**In:** one redaction module in core (text, errors, log values), used by every pino logger the server builds (ctx.logger and Fastify's request logger) through a log hook and serializers; the request/response log; git error construction (`git`, `gitBytes`, cat-file batch, clone); a central 5xx sanitizer for HTTP (hook) and MCP (tool result formatter); branch-name shape validation for request bodies; git error summaries that reach 200 bodies (sync status, blob maintenance); the scripts' shared failure printer.

**Out:** changing what 4xx answers say about the caller's own input; changing which records a CLI prints on purpose (e.g. `blobs:audit` lists affected records: that output is the operator's tool); share redaction (`redactForShare`, unrelated); new routes, tools, settings or dependencies.

## Evidence (verified against the code at f09d734)

- **Query strings logged (confirmed).** `server/src/plugins/logging.ts:21,32` logs `url: request.url` on arrival and response: `/api/search?q=<name>`, `?branch=<name>`, ids in paths (`/api/people/P-…`). The response log already has `route` (template).
- **Raw error text in 500 bodies (confirmed, wider than the review).** `plugins/error-handler.ts:83` and `mcp-tools/register.ts:727` put `err.message` into `internalProblem`; so do `operations/execute.ts:221`, `routes/get-staged-write.ts:112,143`, `routes/update-staged-payload.ts:292`, `routes/upload-attachment.ts:456,667,722,752,849,871`, `operations/update-smart-group.ts:196`, `delete-smart-group.ts:91`, `batch-lifecycle.ts:189` (batch id + message), `deletes.ts:51`, `server-setup.ts:99`, `problem-details.ts:79` (attachment content), `blobMissingProblem` (attachment id in detail). About 25 call sites build 5xx bodies, so a per-site fix would be fragile: a central sanitizer on the way out is the fix.
- **Git errors embed argv (confirmed).** `core/src/git/exec.ts:109,135` build `git ${args.join(' ')} failed (exit N): ${e.message}${stderr}`. argv holds commit messages (batch summaries), `-c user.name=<person> -c user.email=<email>` identities, file paths (record ids), remote URLs (possibly with credentials), and Node's `e.message` repeats the whole command line plus stderr. Same shape in `staging/history.ts:211` (cat-file) and `git/prepare.ts:106` (clone). Callers match only on `(exit 1)` and stderr phrases (`already exists`, `cannot lock ref`, `couldn't find remote ref`, `CONFLICT`, network phrases in `classifyGitNetworkError`), never on argv — so argv can leave the message safely.
- **Logs carry git errors.** `ctx.logger.error({ err })` (pino's err serializer: message + stack) and `log.warn({ err: err.message })` in many places (index.ts, blob-maintenance.ts:189,210, register.ts, execute.ts, core blobs/cached.ts). A central log hook covers them all.
- **Git error text in 200 bodies.** `routes/data-sync.ts:74` (`check_error`) and `:126` (`last_sync.error`) return a raw git error message; `routes/blob-maintenance.ts:203` (`upstream.problem`).
- **Branch names in bodies (I-16 confirmed).** `routes/branches.ts` and `routes/branch-merge.ts` only trim names (`open` name/from, request review, discard, merge, update, undo); revision syntax (`main~1`, `a..b`, `@{1}`) reaches git. No injection (execFile, `check-ref-format`, `--end-of-options`, `assertSafeRef`), but some paths fail as 500 with git stderr. Core `validBranchName` needs a git call; no sync shape check exists.
- **35.1 local-origin guard log (verified fine).** `transport/local-origin-guard.ts:233` logs reason, method, clipped Host/Origin and the route template, never the URL. No change.
- **Secrets already redacted by key** (`context.ts` `LOG_REDACT_PATHS`, Story 28.3): passwords, tokens, auth headers, cookies. Values inside free text (a token in a message, credentials in a URL) are not.
- **Scripts.** `scripts/backup/cli.ts:85` `fail()` prints `err.stack` for unexpected errors (git argv, paths); it is the shared failure printer of the index/backup/blobs/staging/auth CLIs.
- **Project context conflict noted:** project-context lists `entity_id` as a standard log field ("log IDs and shape"). CLAUDE.md and this story say no record ids in logs. Resolution: ids in logs become a stable short hash with the type prefix (`P-#3f9a1c2b`, first 8 hex of sha256 of the id), so lines still correlate and an operator with repo access can find the record, but the id itself is not printed.

## Acceptance Criteria

1. **Request logs carry no URL.** The arrival and response logs carry `route` (the template, `<not_found>` when unmatched), method, status, duration and request id — never `request.url`, a query string or a path with ids. Fastify's `req` serializer (used by its own error logs) also drops the query string and redacts the path.
2. **One redactor for every log line.** Core exports `redactText`, `redactError`, `redactLogValue`, `registerRedactionRoot` (and `RECORD_ID_RE`). Every pino logger the server builds (ctx.logger in `context.ts`, Fastify's logger in `app.ts`) uses the same options: the existing key-based `redact`, plus a `hooks.logMethod` that runs every string argument and every value of the merge object (deep, cycle-safe) through the redactor, and error serialization through `redactError`. Redaction replaces: record ids (every entity prefix, incl. `AR-`/`A-`, fragment ids) → `<prefix>-#<8 hex>`; paths under a registered data-repo root (and the state dir) → `<data-repo>/<first folder>/…`; `scheme://user:pass@` → `scheme://[redacted]@`; app tokens `amt_…`, GitHub tokens, `Bearer …`/`Basic …` values → `[redacted]`.
3. **Git errors never carry argv.** `git()` / `gitBytes()` / the cat-file batch / clone throw `GitError` (core): message `git <subcommand> failed (exit N[, signal S])` + stderr (kept for the existing matchers), properties `subcommand`, `exitCode`, `signal`, non-enumerable `stderr`/`stdout`. `redactError` of a `GitError` gives `{ type: 'GitError', code: 'git_failed', subcommand, exit_code, stderr: <redacted, first 300 chars> }`. Core `safeErrorSummary(err)` gives a one-line, redacted summary for bodies.
4. **Generic 5xx bodies.** Every HTTP response with status ≥ 500 and a Problem body passes a central sanitizer (Fastify `preSerialization` hook registered with the error handler) and every MCP tool error does too (`formatToolError`): type `internal` → detail `Something went wrong on the server. The server log has the details under request <id>.` and extension members dropped (except `code`); other 5xx types (busy, blob_unavailable, blob_missing, blob_integrity, setup) keep their detail, redacted. The original detail is logged once at `error` (redacted) with request id, type and status. 4xx bodies are unchanged.
5. **Branch names in bodies are shape-checked.** Core `isBranchNameShape(name)` (pure, no git: 1–100 chars; no whitespace/control chars, `~ ^ : ? * [ \`, `..`, `@{`, `//`; not starting with `-`, `/` or `.`; no component starting with `.` or ending `.lock`; not ending `/` or `.`; not `@`). Branch names read from request bodies in `routes/branches.ts` and `routes/branch-merge.ts` (open `name`/`from`, review, discard, merge, update, undo …) answer `400 invalid_branch` when the shape fails; `main~1` never reaches git.
6. **Git text in 200 bodies is summarised.** `data-sync` `check_error` / `last_sync.error` and blob-maintenance `upstream.problem` use `safeErrorSummary`.
7. **Scripts.** `scripts/backup/cli.ts` `fail()` prints `redactText` of an unexpected error's stack (GitError: its safe summary). Deliberate CLI output is unchanged.
8. **Leak test.** A server test builds the app on a temp data repo with invented records (surname Reppot), captures every log line (both loggers) and drives: a search with the name in the query string, reads of records by id, a thrown git error whose argv/stderr carry an id, a path, a commit message with the name, a credential URL and a token, an unhandled throw on HTTP and over MCP. It fails if any log line or 5xx body contains the fixture name, a raw record id, the data-repo path, the credential URL's password or the token. Unit tests cover `redactText`, `redactError`, `GitError`, `isBranchNameShape`, the 5xx sanitizer.
9. **No new routes, tools, settings or dependencies**; `permissions.ts`, `local-mode-routes.txt` and the MCP pin unchanged.

## Tasks / Subtasks

- [x] T1 core `src/redact/`: `redactText`, `redactError`, `redactLogValue`, `registerRedactionRoot`, `safeErrorSummary`, `RECORD_ID_RE`; export; tests (AC 2, 3)
- [x] T2 core git: `GitError` in exec.ts (`git`, `gitBytes`), history.ts cat-file, prepare.ts clone; tests; keep matchers green (AC 3)
- [x] T3 core `isBranchNameShape` + tests (AC 5)
- [x] T4 server `log-redaction.ts`: shared pino options (redact paths, logMethod hook, serializers); use in context.ts and app.ts; register the data-repo root + state dir (AC 1, 2)
- [x] T5 logging plugin: `route` only, no URL (AC 1)
- [x] T6 5xx sanitizer: `safeServerProblem` in problem-details.ts; preSerialization hook; MCP `formatToolError`; log the original (AC 4)
- [x] T7 branch routes: shape check on body names (AC 5)
- [x] T8 data-sync, blob-maintenance summaries (AC 6)
- [x] T9 scripts `fail()` (AC 7)
- [x] T10 leak test + fix existing tests that asserted raw 500 details or `url` in logs (AC 8)
- [x] T11 docs: operating note on what logs contain; architecture as-built note (AC 2, 4)

### Review Findings

Code review 2027-01-01 (Blind Hunter 26, Edge Case Hunter 13, Acceptance Auditor 8 → 41 after dedup): 31 patch, 6 defer, 4 dismiss. Would-be decisions resolved by the review's priorities (never lock anyone out of an existing branch; close every leak path; keep operators able to act; bound cost): noted on the items.

- [x] [Review][Patch] Paths under a root stopped at the first space or apostrophe (`Anna Reppot 1890.pdf`, `O'Brien.md` leaked their tail) [core/src/redact/index.ts `applyRoot`] — a path now runs to its closing quote (when quoted) or the end of the line; the first folder is kept only when it ends there. Decision: over-redact the rest of an unquoted line (privacy first).
- [x] [Review][Patch] Repo-relative paths in git stderr (`CONFLICT … in people/…`, `pathspec '…'`, indented file lists) were printed in full, with no cap on the string form [core/src/redact/index.ts `redactGitStderr`] — cut after their first folder (URLs, `host:owner/repo`, `refs/…` kept), at most 20 lines × 500 chars; applied in `redactError`, `safeErrorSummary` and to any text holding a `git <x> failed (exit …)` message (errors logged as strings).
- [x] [Review][Patch] The `withSafeDetail` mark (WeakSet) was lost when a Problem was copied [server/src/problem-details.ts] — enumerable symbol marks, kept by spreads, never serialized.
- [x] [Review][Patch] Non-internal 5xx: a denylist of one type, and extension members hashed (ids clients act on) [problem-details.ts `safeServerProblem`] — allowlist (busy, blob_unavailable, blob_missing, blob_integrity, setup_required, server_setup_required) keeps a redacted detail/title and its extension members as set; any other 5xx type is generic like `internal`; fixed-text 500s keep only `code` among extensions (AC4).
- [x] [Review][Patch] MCP errors thrown before the dispatch `try` (opening the branch worktree, the write-policy check) escaped to the SDK with the raw message and no log [server/src/mcp-tools/register.ts] — logged (`unhandled MCP tool error`, redacted) and answered with the generic 500.
- [x] [Review][Patch] `GitError.message` carried URL credentials and tokens from stderr into 4xx bodies and wrapper errors [core/src/git/exec.ts] — stripped at construction (`redact/secrets.ts`, no import cycle); the matchers' phrases are untouched.
- [x] [Review][Patch] Crashes and console writes bypassed redaction: bootstrap failure printed the raw error, no uncaught-exception redaction, early startup had no roots, `upsertEntity` warned with the raw id and the bad value [server/src/index.ts, server/src/log-redaction.ts `crashLine`, core/src/index-db/upsert.ts] — redacted crash line, an `uncaughtException` handler (exit code 1 kept), `ANCESTRY_DATA_REPO_ROOT` registered before settings load, the upsert warning shows `S-#hash` and the value's length only.
- [x] [Review][Patch] Child-logger bindings skip `hooks.logMethod` [server/src/log-redaction.ts] — `createServerLogger` (ctx.logger) redacts `child()` bindings for every descendant; Fastify request loggers use `redactingChildLoggerFactory` (app.ts).
- [x] [Review][Patch] The operating doc promised "Logs hold no family data" [docs/operating/running-natively.md, architecture.md] — reworded: what is redacted, and that a name inside arbitrary error text can still reach a log (read before sharing).
- [x] [Review][Patch] CLIs: no roots registered, BackupError messages raw, YAML errors quoted the file [scripts/backup/cli.ts] — `fail()` registers `--repo`/`--data-repo`/`--to`/`ANCESTRY_DATA_REPO_ROOT`, redacts BackupError messages and prints unexpected errors as `redactError(...).stack`.
- [x] [Review][Patch] `.git/index.lock` and state-folder files became `…/…` (the most common manual git fix) [redact/index.ts `redactSegment`] — `.git` keeps its plain inner path; the state folder is its own root `<state>/<file>`.
- [x] [Review][Patch] A short root (`/data`) matched inside longer paths and URLs [redact/index.ts `compileRoot`] — left boundary.
- [x] [Review][Patch] The realpath root was registered only if the repo existed at startup; matching was case-sensitive [redact/index.ts `registerRedactionRoot`, server-setup/runtime.ts] — `registerRedactionRoot` adds the real path itself, `prepareServerSync` registers again after setup creates or clones the repo, case-insensitive on macOS/Windows.
- [x] [Review][Patch] Quadratic regexes (query strings, URL credentials) on long slash/alphanumeric runs [redact/index.ts, redact/secrets.ts] — token-wise query dropping, boundary lookbehinds, text cut at 64 KiB before redaction; timed test over hostile input.
- [x] [Review][Patch] A sort and a new RegExp per root on every string [redact/index.ts] — roots compiled once in `registerRedactionRoot`.
- [x] [Review][Patch] A throwing getter, revoked Proxy or failing `toJSON` made the log call throw [log-redaction.ts `safeRedactLogArgs`] — the hook never throws; falls back to `{ redaction_failed: true }` and the redacted message.
- [x] [Review][Patch] Key-based secret censoring stopped at four levels and missed `private_key`, `passphrase`, `x-api-key`, upper-case env names [redact/index.ts `isSecretKey`] — secret-named keys censored at any depth (case and `-`/`_` ignored).
- [x] [Review][Patch] The `token`/`Basic` pattern mangled prose ("token verification failed") [redact/secrets.ts] — after `Basic`/`token` the value must look like a secret (digit, symbol, mixed case or 20+ chars); `Bearer` values always redacted.
- [x] [Review][Patch] Query strings after a bare host, lower-case ids (slugs) and percent-encoded fragment ids were missed [redact/index.ts] — all three handled; the hash is of the upper-case id, so it matches the canonical one.
- [x] [Review][Patch] `GitError.subcommand` could be an argument the heuristic mistook for the verb (`--git-dir /path`) [git/exec.ts `gitErrorFrom`] — only a git verb, else `unknown`.
- [x] [Review][Patch] `isBranchNameShape` could lock people out of existing branches (100-char cap, refused Unicode spaces) and disagreed with the header/query/tool-argument rule (`parseBranchName`, 200 chars) [core/src/git/branches.ts, server/src/branch/acting-branch.ts] — now exactly `git check-ref-format --branch` plus `@`/`HEAD`, input cap 1024 (`BRANCH_NAME_INPUT_MAX`), and `parseBranchName` uses it. Table test over every name shape the app makes (`ai/`, `hypo/`, `work/<user>/`, plain, long, non-Latin, dotted, `snap/`, `discarded/`, `merged/`), names made with the git CLI (300 chars), and agreement with git on 28 candidates.
- [x] [Review][Patch] 5xx log noise: every setup 503 logged at error, busy logged twice, an unhandled throw logged twice; MCP 5xx from other paths (branch 503) had no uniform line [problem-details.ts `serverErrorLogLevel`, `markLogged`; error-handler.ts; register.ts `logServerError`] — one line per 5xx: `error` for faults, `warn` for busy/blob_unavailable, none for setup answers, none after a line that already carried the error.
- [x] [Review][Patch] The deploy-key 500 was titled "Invalid request" [routes/server-setup.ts] — "Deploy key not created".
- [x] [Review][Patch] YAML snippets survived when an error was logged as a string (`err: e.message`, ~30 call sites, and `detail`) [redact/index.ts `dropQuotedFileContent`] — js-yaml's `N | …` lines and `^` marker are dropped from any text.
- [x] [Review][Patch] JSON.parse errors quote the input (`"Anna Reppot" is not valid JSON`) [redact/index.ts] — the quoted snippet becomes `"…"`.
- [x] [Review][Patch] Class instances without `toJSON` were deep-copied (request → socket → server), and `req` lost its getters [redact/index.ts `redactLogValue`, log-redaction.ts `redactLogArgs`] — named only (`[Socket]`); top-level `req`/`res` left to their serializers; arrays and objects capped at 100 entries.
- [x] [Review][Patch] `safeErrorSummary` showed the first stderr line, often a warning or ssh host notice [redact/index.ts] — the first `fatal:`/`error:` line, else the first line.
- [x] [Review][Patch] `logger.error(err)` with no message lost its `msg` [log-redaction.ts] — the redacted message is added.
- [x] [Review][Patch] project-context's logging bullet still said "log IDs" beside the new rule, and its new rule forbade names in any error message (4xx echo the caller's input) [_bmad-output/project-context.md] — `entity_id` is hashed by the logger; the rule covers log lines and 5xx details.
- [x] [Review][Patch] The leak test had no invented records and never ran the real wiring [server/src/log-redaction.test.ts] — a record written and read by id over HTTP and MCP with clean logs; `buildServerContext` registers the repo, its real path and `<state>`.
- [x] [Review][Patch] Object keys were not redacted (`{ [personId]: n }`) [redact/index.ts] — keys redacted like values (plain identifiers skipped for cost).
- [x] [Review][Defer] CLAUDE.md still says "never print ids" while ids print hashed — owner to accept and edit CLAUDE.md (agents may not).
- [x] [Review][Defer] Unsalted 32-bit id hash (presence confirmable, collisions at ~100k records) — owner decision (a per-install key).
- [x] [Review][Defer] Remote URLs keep host and repo path (possibly a surname) — pre-existing; decide whether repo names are family data.
- [x] [Review][Defer] Pre-existing 100-char caps in core `validBranchName` (diff, snapshot `at`) and `sync-refs` `acceptedBranchName` — found while fixing the shape check.
- [x] [Review][Defer] `GET /api/search?branch=<unknown>` double send (Reply was already sent) — pre-existing.
- [x] [Review][Defer] Windows root forms (`C:/…`, drive-letter case) not matched — no Windows deployment.
- Dismissed (4): internal 500s drop extension members (that is AC4); MCP success path unsanitised (false positive: `formatToolResult` delegates to `formatToolError`); revision syntax via header/query/diff refs (false positive: `parseBranchName` and `assertSafeRef` already refused it; aligned anyway); startup logs lose the repo path (intended: the path may carry a surname).

## Dev Notes

- **Don't break matchers.** Keep stderr in `GitError.message`; callers test `(exit 1)`, `already exists|cannot lock ref`, `couldn't find remote ref`, `CONFLICT`, and `classifyGitNetworkError` phrases incl. `SIGTERM`/`timed out` (hence `signal S` in the message when git was killed by the timeout).
- **Keep stdout non-enumerable** on git errors (Review 29.10: push `--porcelain` reads it; pino must never log file contents).
- **Pino**: `hooks.logMethod(args, method)` runs before serialization for every call on the logger and its children (Fastify's `request.log` is a child). When the first argument is an `Error`, wrap it as `{ err: redactError(e) }` so pino keeps the `err` key. `redact` (fast-redact) still runs on the new object. Fastify 5 passes logger options through to pino (`serializers` merge with its defaults).
- **Record id regex** from `ID_PREFIXES` entity values + `ARTIFACT_ID_PREFIXES` (not `request`/`batch`): `\b(?:AR|A|P|S|PL|…)-[0-9A-HJKMNP-TV-Z]{26}\b`. Request ids (bare ULIDs) and batch ids stay, so operators can correlate.
- **Roots**: `registerRedactionRoot(ctx.dataRepoRoot)` and the state dir at context creation; also honour `ANCESTRY_DATA_REPO_ROOT` if set. Tests that inject their own logger still get redaction when they use the exported options.
- **Web**: the app shows `detail` of errors; a 500 now says "Something went wrong on the server …" with the request id. No UI change needed.
- **Tests**: temp dirs, invented names (Reppot approved). Never read the owner's data repo or logs.

### References

- `_bmad-output/planning-artifacts/epics.md` Story 35.6; `_bmad-output/implementation-artifacts/architecture-review-2027-01-01.md` Top 10 #6, I-7, I-16
- `packages/server/src/plugins/logging.ts`, `plugins/error-handler.ts`, `problem-details.ts`, `context.ts` (`LOG_REDACT_PATHS`), `app.ts`, `mcp-tools/register.ts`
- `packages/core/src/git/exec.ts`, `staging/history.ts`, `git/prepare.ts`, `git/sync.ts` (`classifyGitNetworkError`), `git/branches.ts` (`validBranchName`)
- CLAUDE.md (Privacy); project-context.md (NFR21, logging fields)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-dev-story, 2027-01-01

### Debug Log References

- The leak test found a leak the survey had missed: Fastify's own warning "Reply was already sent … in the \"/api/search?q=…&branch=…\" (GET) route" quotes `request.url`. `redactText` now drops query strings after any path or URL. (The warning itself comes from `GET /api/search?branch=<unknown branch>`: a route that sends a problem without returning the reply; pre-existing, not changed here, noted for review.)
- js-yaml (via gray-matter) quotes the offending line of the file in a YAMLException's message; `redactError`/`safeErrorSummary` keep only its reason and position.

### Completion Notes List

- **Core `packages/core/src/redact/`** (exported from core): `redactText` (record ids of every entity prefix → `P-#<8 hex of sha256>`; paths under registered roots → `<data-repo>/<folder>/…`; URL credentials; `amt_…`, GitHub and Bearer/Basic tokens; query strings after paths/URLs), `redactError` (plain object; message/stack/cause redacted; GitError → `{type, code: git_failed, subcommand, exit_code, signal?, stderr (redacted, ≤300 chars)}`; YAML errors → reason + position; other own fields dropped except `code`/`status`), `redactLogValue` (deep, cycle-safe; Buffers → length), `safeErrorSummary` (one redacted line), `registerRedactionRoot`, `idHash`, `RECORD_ID_RE`.
- **`GitError`** (core `git/exec.ts`): `git`, `gitBytes`, the cat-file batch and clone throw it. Message `git <subcommand> failed (exit N[, signal S])` + stderr; no argv, no repeated Node "Command failed: <argv>" text; `stderr`/`stdout` non-enumerable. Existing matchers (`(exit 1)`, `already exists|cannot lock ref`, `couldn't find remote ref`, `CONFLICT`, network phrases incl. `SIGTERM`) all still green.
- **Loggers**: `server/src/log-redaction.ts` `serverLoggerOptions(level)` (key-based `redact` moved here from context.ts and re-exported, `hooks.logMethod` redaction, `err`/`req` serializers) is used by ctx.logger (`context.ts`) and Fastify's logger (`app.ts`). `buildServerContext` registers the data repo, its realpath and the state folder as redaction roots. Request/response logs carry `route` only (logging plugin). The git-sync scheduler now logs the redacted error instead of just its name (more useful, still safe).
- **5xx bodies**: `safeServerProblem` (problem-details.ts) applied by a global `preSerialization` hook (every HTTP 5xx Problem body, whichever of the ~25 call sites built it) and by MCP `formatToolError`; type `internal` → "Something went wrong on the server. The server log has the details under request <id>." (extensions dropped except `code`), other 5xx → detail redacted. The original detail is logged once (`server_error_response`, redacted) with request id, type, status. `withSafeDetail(pd)` keeps fixed operator hints in a 500 (used for the deploy-key "is openssh-client installed?" and the "no blob store configured … Configure the blob store" answers).
- **Branch names (I-16)**: core `isBranchNameShape` (pure); body names in open (`name`, `from`), review, discard, merge and update answer `400 invalid_branch` ("name must be a branch name …", the input is not echoed) for revision syntax etc.
- **200 bodies**: data-sync `check_error` / `last_sync.error` and blob-maintenance `upstream.problem` use `safeErrorSummary`.
- **Scripts**: `scripts/backup/cli.ts` `fail()` (shared by index/backup/blobs/staging CLIs) prints a GitError as its safe summary and other unexpected stacks through `redactText`. Deliberate CLI output (e.g. `blobs:audit` listing affected records) unchanged.
- **Tests**: `core/src/redact/redact.test.ts` (40: redaction, GitError from a real git failure with a name/id/identity in argv, signal/spawn causes, YAML errors, branch shapes); `server/src/log-redaction.test.ts` (6: the leak test over the real app, HTTP and MCP, with a fixture name in query strings, ids in paths, an index throw carrying a data-repo path, ids, a credential URL and a token, a real git failure with family data in every argument, the 5xx sanitizer, branch-name 400s); `scripts/backup/cli.test.ts` (+1). `perf/instrumentation.test.ts` updated to the new git message format.
- **Verification**: `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 477 files passed / 2 skipped, 4457 tests passed / 34 skipped (an earlier full run hit only the known blob-maintenance gate flake); Playwright (own server, :3997) 189 passed / 3 skipped — its server log has 0 `url` fields, 0 raw record ids, 21 hashed ids.
- **Decisions (conservative, recorded)**: ids in logs are hashed, not removed (project-context's `entity_id` field conflicts with CLAUDE.md; a hash keeps correlation). Names in arbitrary exception text cannot be detected: they stay out of 5xx bodies (generic) but can still reach a log line if some code puts record content into an error message — the known sources (query strings, git argv, YAML snippets) are removed at the source. 4xx bodies unchanged (they may echo the caller's own input). No routes/tools/settings/deps; `permissions.ts`, `local-mode-routes.txt` and the MCP pin unchanged.
- **Code review (2027-01-01), deviations from the ACs as first written:** AC2's path form is now `<data-repo>/<first folder>/…` to the end of an unquoted line (file names hold spaces), with `.git/<plain path>` kept and the state folder printed as `<state>/<file>`; ids match in any letter case and when percent-encoded; object keys are redacted and secret-named keys censored at any depth; text over 64 KiB is cut first. AC4's "other 5xx types keep their detail" is an allowlist (busy, blob_*, setup types); any other 5xx type is generic; their extension members are not redacted. AC4's "logged once": `error` for faults, `warn` for busy/blob_unavailable, none for setup 503s and none after an unhandled-throw line. AC5: `isBranchNameShape` is git's `check-ref-format --branch` rule plus `@`/`HEAD`, capped at 1024 characters (was 100), and the header/query/tool-argument parser uses it too (was 200). Child-logger bindings, the bootstrap/uncaught crash line, the upsert console warning and every CLI `fail()` (roots from `--repo`/`--data-repo`/`--to`) are redacted.
- **Review verification:** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 478 files passed / 2 skipped, 4472 tests passed / 34 skipped; Playwright (own server, :3997) 189 passed / 3 skipped — its server log: 0 `url` fields, 0 raw record ids, 21 hashed ids, 0 `redaction_failed`.

### File List

- `_bmad-output/implementation-artifacts/35-6-log-and-error-redaction.md` (new)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)
- `_bmad-output/planning-artifacts/architecture.md`
- `_bmad-output/project-context.md`
- `docs/operating/running-natively.md`
- `packages/core/src/redact/index.ts` (new)
- `packages/core/src/redact/redact.test.ts` (new)
- `packages/core/src/index.ts`
- `packages/core/src/git/exec.ts`
- `packages/core/src/git/index.ts`
- `packages/core/src/git/branches.ts`
- `packages/core/src/git/prepare.ts`
- `packages/core/src/staging/history.ts`
- `packages/core/src/perf/instrumentation.test.ts`
- `packages/server/src/log-redaction.ts` (new)
- `packages/server/src/log-redaction.test.ts` (new)
- `packages/server/src/context.ts`
- `packages/server/src/app.ts`
- `packages/server/src/plugins/logging.ts`
- `packages/server/src/plugins/error-handler.ts`
- `packages/server/src/problem-details.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/git-sync/scheduler.ts`
- `packages/server/src/routes/branches.ts`
- `packages/server/src/routes/branch-merge.ts`
- `packages/server/src/routes/data-sync.ts`
- `packages/server/src/routes/blob-maintenance.ts`
- `packages/server/src/routes/server-setup.ts`
- `scripts/backup/cli.ts`
- `scripts/backup/cli.test.ts`
- `packages/core/src/redact/secrets.ts` (new, review)
- `packages/core/src/git/branch-name-shape.test.ts` (new, review)
- `packages/core/src/index-db/upsert.ts` (review)
- `packages/core/src/index-db/index.test.ts` (review)
- `packages/server/src/branch/acting-branch.ts` (review)
- `packages/server/src/index.ts` (review)
- `packages/server/src/server-setup/runtime.ts` (review)
- `_bmad-output/implementation-artifacts/deferred-work.md` (review)

### Change Log

- 2027-01-01: Story created (ready-for-dev) and implemented (review): one redactor for logs, 5xx bodies, git errors and CLI failures; GitError without argv; route-only request logs; branch-name shape checks.
- 2027-01-01: Code review: 31 patches applied, 6 deferred, 4 dismissed. Status → done.
