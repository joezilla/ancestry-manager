# Story 27.3: Role enforcement

Status: ready-for-dev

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

- [ ] T1. `core/src/access/principal.ts` (+ index export); `request.principal` decorator (local default) and the auth-mode hook setting `user` (AC 1).
- [ ] T2. `server/src/auth/permissions.ts`: generate the route/tool list (throwaway script or test in the scratchpad, not committed), classify, `allowed()`, `capabilityFor()` (AC 2).
- [ ] T3. `onRoute` refusal in `buildApp` (AC 3); hook switch to the table; delete `interim-roles.ts` (AC 4).
- [ ] T4. MCP `CallTool` check with principal from auth info (AC 5).
- [ ] T5. `identityFor()` and every write call site; batch buffer identity per entry (AC 7).
- [ ] T6. Provenance `user` in schema, types, staging, decision trailer, rebuild (AC 8).
- [ ] T7. Tests: completeness, matrix, encoded paths, local regression, git author, batch identity, provenance/rebuild (AC 6–8).
- [ ] T8. Gates + mutation spot-checks (AC 9); docs (AC 10); story record; commit on `dev`; after review, fast-forward `main` **and** run `pnpm install --frozen-lockfile` + `cd packages/core && npx tsc -b --force` in `~/src/ancestry_manager`, then check `curl localhost:3000/api/health`.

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
pnpm -s typecheck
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

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed: comprehensive developer guide created (2026-12-25).

### File List

## Change Log

- 2026-12-25: Story created (bmad-create-story). Status ready-for-dev.
