# Story 27.3: Role enforcement

Status: done

<!-- Created 2026-12-25 by bmad-create-story. Epic 27 (v1.5 Platform, phase B). Contract: ADR-P4 (Accepted, with the owner's correction and the 27.2 review decisions) and docs/design/identity-access-spec.md §3, §4, §6.6. Follows 27.2 (done, d61919e). -->

## Story

As the owner,
I want every HTTP route and MCP tool checked against one permission table, and every change in git attributed to the person who made it,
so that no screen or tool can do more than the caller's role allows, today or after new features land, and `git log` shows who did what.

## Context

- **Rules that stand:** everyone with an account sees everything (owner's correction 2026-12-25); roles limit what they can **change**. Local mode (auth off, the default) runs no auth code per request and behaves exactly as today. 27.2's exact local-mode route fixture (`packages/server/src/auth/local-mode-routes.txt`) must still pass.
- **What 27.3 replaces:** 27.2's `server/src/auth/interim-roles.ts` (owner-only path regexes, GET = read, a `READ_POSTS` set) is replaced by the permission table of spec §4. The 27.2 hook already decides on the **matched route pattern** (`decisionPath()` in `plugin.ts`, the review fix for percent-encoded paths). The table is keyed by `METHOD pattern` from that same function.
- **Scope split:**

  | Item | 27.3 | Later |
  |---|---|---|
  | `Principal` type in core; `request.principal` (`local` with auth off, `user` in auth mode) | ✓ | `token` principals: 27.4; `share`: 27.6 |
  | `HTTP_PERMISSIONS`, `MCP_PERMISSIONS`, capability check, startup refusal for unlisted routes, completeness test, matrix test | ✓ | |
  | MCP `CallTool` checks the table with the caller's principal | ✓ (every MCP caller is `local` until 27.4: stdio, and `/mcp` with the 11.4 shared token) | token principals and scopes: 27.4 |
  | Git author = acting user; `proposed_by.user`; decision `decided_by` | ✓ | `Via-Token` trailer: 27.4 (no tokens yet) |
- **What exists today** (read on `dev` at d61919e):

  | Area | Today | This story |
  |---|---|---|
  | `server/src/auth/plugin.ts` | onRequest hook: `/mcp` passes (loopback-only without a token on a network bind), setup phase 503, session → `request.authUser`, same-origin check, login required, must-change-password, **`interimAllowed(role, method, path)`**, CSRF, renewal. | Build `request.principal` from `authUser`. Replace `interimAllowed` with `allowed(principal, capabilityFor(method, pattern))`. Keep every other step and its order. |
  | `server/src/auth/interim-roles.ts` + its cases in `mode.test.ts` | the interim rule | **Delete**, after moving its cases into the matrix test. |
  | `server/src/app.ts` | Registers auth only when `auth` is given; otherwise the 11.4 network hook. | Add an `onRoute` hook in **both modes** (registration time only, no per-request cost) that throws at startup for a route with no entry in `HTTP_PERMISSIONS`. In local mode no per-request hook is added (the route fixture test proves the route list is unchanged). |
  | MCP | `mcp-tools/register.ts` `registerAllTools(server, ctx, registry)`: one `CallTool` handler dispatching 52 tools (11 hand-registered read/staging/blob/photo/todo/quality/export tools plus the 28 registry operations). `/mcp` via `transport/streamable-http.ts` with the 11.4 token; stdio via `transport/stdio.ts`. | Before dispatch, look up `MCP_PERMISSIONS[name]`: a missing entry is denied with an MCP error and logged, and a capability the principal lacks is denied. The principal comes from the transport (`local` for stdio and for the 11.4 `/mcp` token). Make the handler take it from the request's auth info so 27.4 only has to fill it in. |
  | Commit identity | `ServerContext.identity` (`readIdentityFromConfig()`: `git_identity_name/email` in the toml) is passed as `identity` (or `-c user.name/-c user.email`) at about 20 call sites: `operations/{execute,approve,bulk-approve,bulk-reject,batch-lifecycle,todos,saved-views,create-/update-/delete-smart-group,export-gedcom-7,create-attachment}.ts`, `routes/{write-route-helper,create-person,attach-portrait-to-person,blob-maintenance}.ts`, `attachments/complete-attachment-extraction.ts`, `index.ts` (shutdown flush), `recovery.ts`. Core accepts `identity` in `withTransaction`, `approve`, `bulkApprove`, `bulkReject`, `flushBatchCommits`, `decide-helpers`, `archive`. | One helper `identityFor(principal, ctx)`: `local` → `ctx.identity` (unchanged); `user`/`token` → `{ name: displayName, email: commitEmail }`. Every call site uses the **acting** principal's identity. Startup, recovery and shutdown flushes stay on `ctx.identity` (no user acts there). |
  | Batched staging commits | `BatchCommitBuffer.appendPending(batchId, …)`; `flushBatchCommits` commits several staged files in one commit, flushed by whichever request fills the buffer, by `end_batch`, or at shutdown. | Record the identity with each pending entry. A flush commits with the identity of the batch's entries when they all share one (the usual case: one user or agent per batch); with mixed identities, flush one commit per identity, in order. Shutdown/recovery flushes use the recorded identity too. |
  | Staged-write provenance | `StagedWriteFrontmatter.proposed_by: AgentProvenance`; `updated_by: Provenance`. Decisions (26.9) delete the staged file in the decision commit and record `staged_decision`, `staged_request_id(s)`, `decided_at`, `edited_payload` as commit trailers; the index keeps decided rows and a rebuild recovers them from history. `provenance.schema.json` has `additionalProperties: false` on both the human and agent variants. | Add an optional `user` (username) to both provenance variants in `provenance.schema.json` and the `Provenance` types. In auth mode, `proposed_by.user` is set on staged writes, and decision commits carry a `decided_by: <username>` trailer (also recovered by rebuild into the index row's `updated_by.user`). In local mode nothing changes: no `user` field, no new trailer. |
- **Read-only POSTs:** these use POST only to carry a body and are `read`: `search`, `query`, `get_entity`, `get_backlinks`, `tree_neighborhood`, `list_staged_writes`, `list_batches`, `get_staged_write` (the last three are `review`), `quality/scores` (`review`). The 27.2 `READ_POSTS` set holds the same list.

## Acceptance Criteria

1. **Principal** (`packages/core/src/access/principal.ts`, exported from core) exactly as spec §3 (`local`, `user`, `token`, `share`; `ShareScope` may be a placeholder type until 27.6), plus `readLevel()`.
   - The server sets `request.principal` on every request: `{ kind: 'local' }` when auth is off (a decorator default, **no per-request hook** in local mode), and in auth mode the hook sets `{ kind: 'user', … }` from the session (`commitEmail`, `displayName` from the user row), or leaves it unset (unauthenticated).
   - `OperationExecutionCtx` gains `principal`; every route and MCP path that builds an `OperationExecutionCtx` passes it.
2. **Permission table** (`packages/server/src/auth/permissions.ts`).
   - `Capability` = the 13 of spec §4. `HTTP_PERMISSIONS` keyed by `"METHOD pattern"` (HEAD follows GET and isn't listed); `MCP_PERMISSIONS` keyed by tool name.
   - **Generated, then classified:** build the app in auth mode **with** MCP settings (so `/api/auth/*`, `/api/users*`, `/api/audit`, `/api/settings/mcp*` and `/mcp` exist) and list routes with `app.printRoutes({ commonPrefix: false })`; list tools with `tools/list`. Start from spec §4.1/§4.2 and add the 27.2 routes per spec §12. Classifications follow spec §4, including:
     - auth routes: `GET /api/auth/session`, `POST /api/auth/login`, `GET|POST /api/auth/setup` → `public`; `POST /api/auth/{logout,logout_all,password}` → `self`; `/api/users*`, `GET /api/audit` → `users`; `/api/settings/mcp*` → `settings`; `/mcp` → `token`;
     - read-only POSTs → `read`/`review` as listed in Context;
     - `GET /api/health` and the SPA wildcard → `public`.
   - `allowed(principal, capability)` implements the spec §4 matrix exactly (`local` holds every capability except `self` and `share_read`; tokens follow scopes, wired in 27.4: write the branch now from `principal.scopes`).
3. **Startup refusal:** an `onRoute` hook registered first in `buildApp`, in **both modes**, throws `Error('route <METHOD> <url> has no entry in HTTP_PERMISSIONS (server/src/auth/permissions.ts)')` for any route without an entry (HEAD follows GET). A test registers a throwaway route on a test app and expects the error.
4. **The hook uses the table** (auth mode): after login and must-change-password, `allowed(request.principal, capabilityFor(method, pattern))`; refused → 403 `forbidden` with the role named, and `access.denied` audited (the 27.2 rate limit stays).
   - A matched route always has an entry (AC 3).
   - **No matched route** (404): a logged-in user passes through to the 404; an unauthenticated request to an `/api` path is 401 (as today).
   - `interim-roles.ts` is deleted; its test cases move into the matrix test (AC 6) with the same expectations, except where spec §4 differs (state any difference in the Dev Agent Record).
5. **MCP check:** the `CallTool` handler resolves the principal from the request's auth info (`extra.authInfo` or the transport's equivalent; `local` when absent) and refuses a tool missing from `MCP_PERMISSIONS` (logged with the tool name) or a capability the principal lacks, with an MCP error (`isError: true`, "not allowed: <capability>"). Until 27.4 every caller is `local`, so behaviour is unchanged; a unit test calls the check with `user`/`token` principals to prove the refusals.
6. **Tests**
   - **Completeness** (`permissions.test.ts`): `Object.keys(HTTP_PERMISSIONS)` equals the set of `METHOD pattern` pairs from the full app (auth + MCP settings; HEAD dropped), and `Object.keys(MCP_PERMISSIONS)` equals `tools/list`. It fails, naming the difference, on any addition or removal. Also: every `Capability` value used is one of the 13.
   - **Matrix:** for every capability one representative route, called as owner, editor and viewer (sessions) and unauthenticated, checks 200/2xx-or-4xx-but-not-401/403 vs 401/403 against spec §4. Includes read-only POSTs as viewer, `HEAD`, owner-only (`users`, `settings`, `maintenance`) as editor and viewer, and `export` as viewer (403).
   - **Encoded paths** still refused (27.2 tests keep passing).
   - **Local-mode regression:** the route fixture equals today's; a write in local mode commits with `ctx.identity` exactly as before, staged files carry no `user`, decision commits carry no `decided_by` trailer.
7. **Git author = acting user** (spec §6.6).
   - `identityFor(principal, ctx)` as in Context; used at every write call site listed in Context (a grep-based test or review checklist proves none still passes `ctx.identity` directly, except startup, recovery and shutdown, each with a comment).
   - Integration test (auth mode, temp repo): an editor's direct write (e.g. a todo or saved view) and an approval each produce a commit whose author is `Display Name <commit_email>` (read with `git log -1 --format=%an <%ae>`); the AI provenance of an agent-proposed write is unchanged.
   - Batched commits as in Context: a test stages two writes in one batch as one user (one commit, that author) and a mixed batch (one commit per identity, order preserved).
8. **Provenance `user`**
   - `provenance.schema.json`: optional `user` (string matching the username rule `^[a-z0-9][a-z0-9._-]{1,31}$`) on both variants; types updated; `SPEC.md` note. Existing files stay valid (optional).
   - Auth mode: new staged writes have `proposed_by.user`; decision commits add a `decided_by: <username>` trailer; rebuild recovers it into the decided row (`updated_by.user`). Tests for stage → approve → index delete → rebuild.
   - Local mode: no `user`, no trailer (regression test).
9. **Quality gates:** typecheck, lint (no new warnings), full suite; mutation spot-checks (at least 5): drop the onRoute refusal, make `allowed` return true for viewers on `write`, use `ctx.identity` instead of the principal's at one call site, skip the MCP check, drop `decided_by` from the trailer list. Each must fail a test.
10. **Docs:** spec §4 regenerated tables (the full list with the auth routes) and an "as built" note; `docs/operating/auth-mode.md` updated (roles table unchanged; "git log shows who changed what"); README unchanged unless a setting changes.

## Tasks / Subtasks

- [x] T1. `core/src/access/principal.ts` (+ index export); `request.principal` decorator (local default) and the auth-mode hook setting `user` (AC 1).
- [x] T2. `server/src/auth/permissions.ts`: generate the route/tool list (throwaway script or test in the scratchpad, not committed), classify, `allowed()`, `capabilityFor()` (AC 2).
- [x] T3. `onRoute` refusal in `buildApp` (AC 3); hook switch to the table; delete `interim-roles.ts` (AC 4).
- [x] T4. MCP `CallTool` check with principal from auth info (AC 5).
- [x] T5. `identityFor()` and every write call site; batch buffer identity per entry (AC 7).
- [x] T6. Provenance `user` in schema, types, staging, decision trailer, rebuild (AC 8).
- [x] T7. Tests: completeness, matrix, encoded paths, local regression, git author, batch identity, provenance/rebuild (AC 6–8).
- [x] T8. Gates + mutation spot-checks (AC 9); docs (AC 10); story record; commit on `dev`; after review, fast-forward `main` **and** run `pnpm install --frozen-lockfile` + `cd packages/core && npx tsc -b --force` in `~/src/ancestry_manager`, then check `curl localhost:3000/api/health`.

### Review Findings

*Code review 2026-12-25 (Blind Hunter, Edge Case Hunter, Acceptance Auditor) of commit 29cc1d2.*

- [x] [Review][Decision] Direct human changes in auth mode don't record `user` in the entity's provenance — **owner chose (2026-12-25): record it** — `created_by`/`updated_by` carry `user` for direct changes in auth mode; becomes a patch below. Original: only the git author shows who made them; proposals (`proposed_by.user`) and decisions (`decided_by`) do record it. SPEC.md's new note says both provenance shapes may carry `user`. Options: record `user` in `created_by`/`updated_by` of entities, todos, saved views and smart groups changed directly in auth mode; or keep the git author as the record and correct the spec text.
- [x] [Review][Patch] Direct human changes record `user` in `created_by`/`updated_by` in auth mode (from the decision): withTransaction meta provenance `{ kind: 'human', user }` wherever a human write builds it (write-route-helper direct execute, create-person direct, attach-portrait, todos, saved views, smart groups, update-staged-payload's provenance, photos/albums) [server operations/routes]
- [x] [Review][Patch] Gate: a matched route with no table entry passes — refuse it, and look up by `request.routeOptions.url` directly [packages/server/src/auth/plugin.ts:hook step 5]
- [x] [Review][Patch] Extraction queue commits as whoever enqueued it (the ALS context leaks into `.then`/timers), while a resumed job uses the configured identity — run queued background work outside the request context; fix the acting.ts comment [server/src/attachments/extraction-queue.ts; auth/acting.ts]
- [x] [Review][Patch] Deciding on a proposal still in an unflushed batch commits it as the decider — flush that batch (each entry as its proposer) before the decision [operations/approve.ts, bulk-approve.ts, bulk-reject.ts]
- [x] [Review][Patch] Batch entries without an identity take the flusher's identity — the flush fallback is the configured identity, never the caller's [operations/execute.ts, batch-lifecycle.ts, index.ts flush calls]
- [x] [Review][Patch] Interleaved authors (A,B,A,B) make one commit per entry — group a flush by author (first-seen order), not by leading run [core/staging/flush-batch-commits.ts]
- [x] [Review][Patch] Multi-commit flush: only the last commit is returned/logged; "no progress" check confused by concurrent appends; silent guard — report every commit via onFlush, count drained entries for progress, log the guard [flush-batch-commits.ts; callers]
- [x] [Review][Patch] Git ident hygiene: display names made only of characters git rejects (`'`, `,`, `;`, …) fail every commit; commit emails with `<`, `>` or control characters are passed through — strip git's rejected characters with a username fallback; clean the email with a fallback; tighten `EMAIL_RE` [auth/acting.ts; auth/routes.ts]
- [x] [Review][Patch] The username pattern is copy-pasted in five places — use core's `USERNAME_RE` [core/staging/{approve,reject,bulk-approve,history}.ts]
- [x] [Review][Patch] Prove `decided_by` can't be forged through reasoning text (approve with reasoning containing `\ndecided_by: someone`) [test: attribution.test.ts]
- [x] [Review][Patch] `allowed()` for tokens ignores the role — intersect scopes with the role's capabilities as a second line of defence; fix the comment (tokens never get `export` either) [auth/permissions.ts]
- [x] [Review][Patch] Unknown MCP tool in local mode now gets 403 instead of the old "unknown MCP tool" error — an unlisted name falls through to the dispatcher's unknown-tool error; log names truncated [mcp-tools/register.ts]
- [x] [Review][Patch] `constructor`/`__proto__` tool names or route keys hit Object.prototype — own-property lookups [auth/permissions.ts; register.ts]
- [x] [Review][Patch] A malformed principal in MCP auth info throws, and an invalid one would fall back to `local` — validate it; invalid → refused [register.ts principalFromAuthInfo]
- [x] [Review][Patch] MCP dispatch for `local` runs without its own context — always `runAs(principal, …)` [register.ts]
- [x] [Review][Patch] Unauthenticated `GET /api/<unknown>` matches the SPA wildcard `/*` and passes as public (404 instead of 401) — a decoded `/api` path is never an SPA path [auth/plugin.ts isSpaPath]
- [x] [Review][Patch] `OperationExecutionCtx` has no `principal` (AC 1) — add it and pass it from stage/route/MCP paths [operations/types.ts, execute.ts, write-route-helper.ts]
- [x] [Review][Patch] Public routes are decided by 27.2's `PUBLIC_EXACT` list, not the table — use the table's `public` capability for matched routes [auth/plugin.ts]
- [x] [Review][Patch] No test proves `buildApp` itself refuses an unlisted route (both modes) — register a route on the built app before `ready()` [auth/permissions.test.ts]
- [x] [Review][Patch] AC 7 checklist: a test that greps server sources for direct `ctx.identity` use outside the allowed places; comment the shutdown flush exception [index.ts; new test]
- [x] [Review][Patch] Missing tests: a direct write's author in auth mode (todo), a single-author batch through real staging (start_batch → stages → end_batch), stage → approve → index delete → rebuild → `get_staged_write` shows the decider [attribution.test.ts]
- [x] [Review][Patch] `request.principal` has no setter in local mode (assignment would throw) — add a no-op setter [app.ts]
- [x] [Review][Patch] Five one-line blocks `{ const actingId = …; if (actingId) txOpts.identity = actingId; }` — use `Object.assign(txOpts, actingIdentityOpt(ctx))` [operations/*smart-group*.ts, saved-views.ts, export-gedcom-7.ts]
- [x] [Review][Patch] Record gaps: `tokenName` in the token principal; no `identityFor` (ALS instead, recorded); test expectation changes (settings case moved to the matrix, patterns instead of URLs); spec §6.6 as-built (`proposed_by.user` + `decided_by` trailer); per-author grouping [story Dev Agent Record; docs/design/identity-access-spec.md §3, §6.6]
- [x] [Review][Defer] The Story 11.4 shared `/mcp` token acts as `local` (full rights, configured author) in auth mode [register.ts] — deferred to 27.4 (personal tokens; MCP_HTTP_TOKEN refused in auth mode; Settings token imported as an owner token)
- [x] [Review][Defer] `tools/list` isn't filtered by permission (a read token sees write tools it can't call) [register.ts] — deferred to 27.4 (tokens)
- [x] [Review][Defer] `update_staged_payload` records no editor until the decision commit (which carries `edited_payload` and `decided_by`) [routes/update-staged-payload.ts] — deferred, pre-existing design: edits are recorded at decision time

## Dev Notes

### Guardrails

- **Local mode is sacred:** no per-request hook, no new commit trailer, no new provenance field, the same commit author. The route fixture test and the local regression tests prove it. `onRoute` is registration-time only.
- **Everyone sees everything:** `read` and `review` are held by every role. Don't add read filtering.
- **Decide on the matched route pattern**, never the raw URL (27.2 review). Use `decisionPath()` from `plugin.ts`.
- **Deny by default:** an unlisted route refuses to start; an unlisted MCP tool is refused.
- **No new dependencies.**
- **Mutation runs:** back up each file to `<file>.mutbak` and restore from it (never `git checkout` on uncommitted work), and rebuild core with `npx tsc -b --force` after restoring (an old mtime makes incremental builds skip it). This went wrong once in 27.2.
- **Commit messages and trailers never contain secrets.** Usernames and display names are fine.
- **Branch rules:** work in `~/src/ancestry_manager-dev` on `dev`; commit only on `dev`, never push. Never touch the owner's data repo; tests use temp repos. Never stop the owner's server.

### Build and test commands

```bash
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use
cd packages/core && npx tsc -b            # server and scripts tests use core's dist (--force after mutations)
pnpm exec vitest run <paths>
pnpm exec vitest run --maxWorkers=4
pnpm typecheck > /tmp/tc.log 2>&1; echo exit=$?   # -s hides failures: check the exit code
(git diff --name-only; git ls-files --others --exclude-standard) | grep '\.ts$' | xargs pnpm exec eslint
```

### Edge cases

- A user demoted while their request is in flight: the hook read the role at request start; that request completes. Acceptable (sessions are ended on role change by 27.2).
- `end_batch` by a different user than the one who staged the batch: the flush uses each entry's recorded identity, not the caller's.
- A display name with characters git dislikes (`<`, `>`, newline): sanitise for `user.name` (strip `<>` and control characters); the username fallback when the result is empty.
- Approvals by an agent (MCP, `local` until 27.4): the author stays `ctx.identity`, as today.
- Rebuild of history from before 27.3: no `decided_by` trailer → no `user`, no error.

### References

- `docs/design/identity-access-spec.md` §3, §4 (+ §4.1/§4.2 tables), §6.6, §12
- `_bmad-output/planning-artifacts/architecture.md` ADR-P4 (decisions 3, 4, 10; owner's correction; 27.2 review decisions)
- `_bmad-output/planning-artifacts/epics.md` Story 27.3
- Code: `packages/server/src/auth/{plugin,interim-roles,routes}.ts`, `app.ts`, `operations/{types,execute,approve,bulk-approve,bulk-reject,batch-lifecycle}.ts`, `mcp-tools/register.ts`, `transport/streamable-http.ts`, `routes/write-route-helper.ts`, `packages/core/src/staging/{types,stage,approve,decide-helpers,flush-batch-commits,batch-commit-buffer,rebuild,history}.ts`, `packages/core/src/transaction/with-transaction.ts`, `packages/schema/spec/json-schema/provenance.schema.json`
- Previous story: `_bmad-output/implementation-artifacts/27-2-users-and-login.md` (review findings and fixes)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- **Typecheck finding (affects 27.2):** `pnpm -s typecheck` prints nothing even when it fails. Checked with the exit code, the 27.2 review commit `d61919e` (on main) had 5 TS errors in `server/src/index.ts` (untyped `let exposure` / `let mcpSettings` used in the `/mcp` loopback closure). The original 27.2 commit `41948d5` was clean (both checked in throwaway worktrees). Runtime was unaffected (tsx doesn't typecheck). Fixed here with explicit types. Typecheck in this story is gated on the exit code.
- The SPA wildcard reports itself as `/*` in `onRoute` (printRoutes shows `*`): the table key is `GET /*`.
- `health.test.ts` added a throwaway route to the built app; the new startup rule refused it (as designed), so that test now drives the production error handler on a bare Fastify instance.
- A script bug inserted `import { , actingIdentity }` in 5 files (caught by the test transform; fixed).
- Mutation script: zsh doesn't word-split `$T`, so the first run passed one bogus path and printed nothing; rerun with an array. All files restored (no `.mutbak` left), core rebuilt with `--force`.

### Completion Notes List

- Ultimate context engine analysis completed: comprehensive developer guide created (2026-12-25).
- **Built:**
  - core `access/principal.ts` (`Principal`, `LOCAL_PRINCIPAL`, `readLevel`, `principalUsername`).
  - server `auth/permissions.ts`: 13 capabilities; 113 HTTP and 52 MCP entries, generated from `printRoutes` and `tools/list` and classified; `allowed()`, `capabilityFor()`, `assertRouteListed()`.
  - `app.ts`: `request.principal` (a getter returning `local` with auth off; null then the user in auth mode); an `onRoute` hook in both modes refusing unlisted routes, and in auth mode wrapping each handler in `runAs(principal)`.
  - `auth/acting.ts`: AsyncLocalStorage, `actingIdentity`, `actingIdentityOpt`, `actingUsername`, `decidedByOpt`, `gitSafeName`.
  - The hook uses the table instead of the interim rule; `interim-roles.ts` deleted, its cases moved to `mode.test.ts` against the table.
  - The MCP `CallTool` gate (`mcpToolGate`, `principalFromAuthInfo` from `extra.authInfo.extra.principal`, `local` default); token principals run their dispatch inside `runAs`.
  - Every write call site uses `actingIdentity(ctx)` (16 files). Startup, recovery and shutdown keep `ctx.identity`.
  - `BatchCommitBuffer` entries carry `identity`; `flushBatchCommits` commits each leading run of one author separately (loop under one write lock).
  - Provenance `user` (schema, types, SPEC.md); `proposed_by.user`; `decided_by` trailer on approve, reject and bulk; `parseDecisionTrailers` → `decidedBy`; history `decide()` → `updated_by.user`.
- **Choices recorded:**
  - **Acting identity through AsyncLocalStorage**, set by wrapping each route handler at registration (auth mode only), instead of threading a parameter through about 20 call sites. In local mode nothing is wrapped and `actingIdentity` returns `ctx.identity`.
  - **No matched route** (404) for a logged-in user passes the gate and 404s.
  - **`GET /api/blob_queue` is `read`**, not `write` as in the first spec table: it is a status view, and everyone sees everything.
  - **The index's staged_writes row has no decider column:** `decided_by` lives in the decision commit and comes back through `decidedFromHistory` (what `get_staged_write` reads for decided rows).
  - **`Via-Token` trailer:** waits for 27.4 (no tokens yet).
- **Tests:** `permissions.test.ts` (completeness ×3, startup refusal, MCP gate ×2, matrix 13 routes × 4 callers = 52), `attribution.test.ts` (5: proposer and approver authors, `proposed_by.user`, `decided_by` + rebuild from history, rejection, per-author batch commits, local-mode regression), `mode.test.ts` (25 table cases + principal kinds). Full suite 3,468 passed / 33 skipped (393 files). Typecheck exit 0.
- **Lint:** no new errors. The touched files `complete-attachment-extraction.ts`, `bulk-reject.ts`, `create-smart-group.ts` and `update-smart-group.ts` already had 6 errors at HEAD (now 5; checked by linting the committed versions), plus the old `index.ts` warning.
- **Mutations: 7 of 7 caught:** the startup refusal, a viewer holding `write`, `ctx.identity` at an approval call site, skipping the MCP check, dropping the `decided_by` trailer, a batch flush ignoring authors, dropping `proposed_by.user`.

### File List

- *(review fixes)* `packages/server/src/operations/flush-batch.ts` (new); `auth/{acting,plugin,permissions,routes,attribution.test,permissions.test}.ts`, `mcp-tools/register.ts`, `attachments/extraction-queue.ts`, `app.ts`, `index.ts`, `operations/{types,execute,approve,bulk-approve,bulk-reject,batch-lifecycle,…}.ts` (about 25 operation and route files now use `actingHumanProvenance()`), `packages/core/src/staging/{flush-batch-commits,approve,reject,bulk-approve,history}.ts`, `docs/design/identity-access-spec.md` §3, §6.6, `_bmad-output/implementation-artifacts/deferred-work.md` (modified)

- `packages/core/src/access/{principal,index}.ts` (new); `packages/core/src/index.ts`, `types/frontmatter.ts`, `staging/{approve,reject,bulk-approve,bulk-reject,batch-commit-buffer,flush-batch-commits,history}.ts` (modified)
- `packages/schema/spec/json-schema/provenance.schema.json`, `packages/schema/spec/SPEC.md` (modified)
- `packages/server/src/auth/{permissions,acting}.ts`, `permissions.test.ts`, `attribution.test.ts` (new); `auth/interim-roles.ts` (deleted); `auth/{plugin,mode.test,auth.integration.test}.ts` (modified)
- `packages/server/src/{app,index}.ts`, `mcp-tools/register.ts`, `operations/{execute,approve,bulk-approve,bulk-reject,batch-lifecycle,todos,saved-views,create-smart-group,update-smart-group,delete-smart-group,export-gedcom-7}.ts`, `routes/{write-route-helper,create-person,attach-portrait-to-person,blob-maintenance,health.test}.ts`, `attachments/complete-attachment-extraction.ts` (modified)
- `docs/design/identity-access-spec.md` (§4 regenerated), `docs/operating/auth-mode.md` (modified)
- `_bmad-output/implementation-artifacts/27-3-role-enforcement.md` (this file)

## Change Log

- 2026-12-25: Story created (bmad-create-story). Status ready-for-dev.
- 2026-12-25: Implemented (dev-story). Status review.
- 2026-12-25: Code review (3 layers): 1 decision (owner: record `user` in the provenance of direct human changes), 24 patches applied, 3 deferred to 27.4/pre-existing, 4 dismissed.
  - **Main fixes:**
    - the gate refuses a matched route without an entry and takes `public` from the table;
    - unknown `/api` paths under the SPA wildcard need a login;
    - the MCP gate validates principals (a malformed one is refused, not `local`), sends unknown tools to the dispatcher's error, and always runs the call in its own context;
    - tokens are capped by role;
    - own-property lookups;
    - queued extraction work runs outside the request (configured author);
    - decisions flush the proposal's waiting batch first (proposer authors it);
    - flushes group by author (first-seen order), fall back to the configured identity, report every commit and count drained entries;
    - git name and email hygiene with fallbacks, and a tighter `EMAIL_RE`;
    - `USERNAME_RE` shared;
    - `OperationExecutionCtx.principal`;
    - a local-mode setter for `request.principal`;
    - `actingHumanProvenance()` for every direct human change;
    - the shutdown-flush exception commented.
  - **Tests added:**
    - `buildApp` refusal in both modes;
    - unknown-path 401;
    - prototype keys;
    - the token role cap;
    - invalid principals;
    - direct-change author + `created_by.user`;
    - a display name git rejects;
    - a single-author batch through real staging;
    - pre-decision flush authorship;
    - reasoning can't forge `decided_by`, and `get_staged_write` shows the decider from history;
    - ident hygiene;
    - `outsideRequest`;
    - the `ctx.identity` checklist grep.
  - **Recorded:**
    - `tokenName` on the token principal (for 27.4's `Via-Token`);
    - ALS instead of an `identityFor(principal, ctx)` helper;
    - the 27.2 test expectations moved to the matrix (settings cases run in `permissions.test.ts`, where MCP settings exist; table cases use route patterns such as `/api/users/:id` instead of URLs);
    - per-author grouping (one commit per author, not per run).
  - Full suite 3,480 passed / 33 skipped. Typecheck exit 0. Lint 8 errors now = 8 at HEAD in the touched files (none new). Mutations 7/7 caught. The request-time "matched route without an entry" refusal can't be triggered while the startup rule holds; it is a second line of defence, with no test. Status done.
