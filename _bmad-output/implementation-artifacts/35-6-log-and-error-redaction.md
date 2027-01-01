# Story 35.6: Log and error redaction

Status: review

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

### Change Log

- 2027-01-01: Story created (ready-for-dev) and implemented (review): one redactor for logs, 5xx bodies, git errors and CLI failures; GitError without argv; route-only request logs; branch-name shape checks.
