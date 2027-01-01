# Story 35.3: One branch-write policy

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story on dev, authorised by the owner; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.3; architecture-review-2027-01-01.md Top 10 #3, I-3, I-17, C-1; deferred-work.md "Deferred from: code review of 35-2" (items 2, 3, 4). Surveyed on dev at de99308. -->

## Story

As the owner of an archive that people, tokens and agents change on main and on branches,
I want one policy function to decide who may write, approve, merge, discard, update or delete on which ref,
so that the HTTP wrapper, the branch routes and the MCP dispatcher can no longer drift apart, and a rule added once holds everywhere.

## Scope

**In:** one module `packages/server/src/auth/branch-write-policy.ts` holding:
- the pure decision `decideBranchWrite(...)` (principal × target ref × action → allow / direct / stage / refuse);
- ownership (`ownsBranch` by `opened_by_id`, workspace by username), principal facts (owner, workspace, key, name);
- the write table (every route and MCP tool with a non-read capability: which ref it acts on and how it changes main), checked at registration like `assertRouteListed`;
- the transport glue: one call in the app.ts route wrapper (ref-scoped routes), one in the MCP dispatcher (ref-scoped tools), one helper for the branch executors that name a branch (discard, review, update, merge, undo).

`mcpToolGate` deny-by-default (I-17). The three deferred 35.2 items: HTTP and MCP agree for a workspace user's stageable writes on main; a token's staged and branch writes with the `human-ui` shim are recorded as the token; snapshots, branch opening and merge/update/undo commits by a token without AI headers are recorded as the token.

**Out:** the MCP tool table split (35.12), dead direct-write paths (35.10), ledger races (35.4), web rule changes beyond what mirrors the server already (the web's `useCanOnMain('approve')` already hides approve-overrides for workspace users). No new routes, tools, capabilities, settings, schema fields or dependencies.

## Evidence (verified against the code at de99308)

- **#3 / I-3 confirmed.** `branchWriteRefusal` (`routes/branches.ts:212`) is called only from `operations/execute.ts:110` (stageOperation) and `routes/write-route-helper.ts:93`. The app.ts wrapper (`app.ts:170-196`) runs `workspaceRefusal` and `tokenDeleteRefusal` but not the `ai/` rule, so direct routes (to-dos, saved views, smart groups, deletes, approvals, `update_staged_payload`, export) write on another agent's `ai/` branch. The `ai/` rule decides by the token *name* prefix (`agentBranchPrefix(actingPrincipalName())`), so two tokens named "Claude" (two users, or one user) write each other's branches. `assertMayChangeBranch` (`branches.ts:192-203`) lets any `approve` holder — a workspace editor included — discard, update or request review of someone else's branch.
- **I-17 confirmed.** `mcpToolGate` (`mcp-tools/register.ts:1075`) returns `null` for a name not in `MCP_PERMISSIONS`; the dispatcher then answers "unknown MCP tool". `permissions.test.ts:130` pins the fail-open.
- **C-1 confirmed.** Read-capability set defined three times (`app.ts:27` `READ_ONLY_CAPS`, `register.ts:771` `READ_CAPS`, `branch/workspace.ts:23`). Workspace/ownership/read-only checks split over app.ts wrapper, MCP pre-dispatch (`register.ts:664-676`), `branchWriteRefusal`, `assertMayChangeBranch`, and inline checks in `branch-merge.ts:93-101,183`.
- **Deferred 35.2 #2 confirmed.** `workspaceRefusal` (`branch/workspace.ts:97`) refuses every HTTP `write` on main for a workspace user (`workspace_only`), while over MCP `write` tools on main stage. So a workspace user's write-only token is refused over HTTP where its MCP call is staged — and the same for any stageable HTTP call without `direct_execute`.
- **Deferred 35.2 #3 confirmed.** `stageOperation` (`execute.ts:100`) records `envelopeToAgentProvenance(provenance)` + user; a token sending `x-ai-model: human-ui` becomes `agent:human-ui`, which `quality/stats.ts:87` labels "you". Same on a branch via `applyOnBranch`'s `agentProvenance`.
- **Deferred 35.2 #4 confirmed.** `snapshotProvenanceFromHeaders` (`routes/snapshots.ts:49`) returns `{ kind: 'human' }` for no headers or `human-ui`, used by snapshots, `POST /api/branches` and the merge/update/undo routes, whatever the principal. MCP passes `{ kind: 'agent', ...envelope }`, so a token's `human-ui` `_provenance` is recorded as model `human-ui`.

## Acceptance Criteria

1. **One policy.** `decideBranchWrite({ principal, target: { name, readOnly?, meta? }, action, main?, wantsDirect?, capability?, requestId, title? })` in `auth/branch-write-policy.ts` is the only place that decides ref rules. Actions: `write`, `approve`, `delete` (a record delete), `merge`, `discard`, `update` (from main), `review` (request review). Outcomes: `allow`, `direct` (apply a `direct_execute` call at once), `stage` (with a `detail`: the call asked for direct but is staged), `refuse` (Problem Details).
2. **Rules (unchanged unless marked NEW):**
   - capability first (`allowed(principal, capability ?? base(action))`), else 403;
   - a read-only ref (`snap/…`, `discarded/…`, `merged/…` contexts): every change `409 read_only_ref`;
   - **main:** lifecycle actions (merge/discard/update/review) on main → `400 invalid_branch`; a workspace user: approvals, deletes and writes that change main directly → `403 workspace_only`; writes with a staged form → staged (NEW over HTTP: was 403; MCP unchanged); a session workspace user's `direct_execute` → `403 workspace_only` (unchanged; the web re-reads the session on it); a workspace user's token's `direct_execute` → staged (NEW, deferred #2); a write-only token's `direct_execute` → staged (35.2); record delete by a write-only token → 403 (35.2);
   - **`work/<u>/…`:** `<u>` (session or own token) and an owner change it; anyone else `403 not_your_branch`; merge: a workspace user `403 workspace_only`, a non-owner `403 not_your_branch`;
   - **`ai/…`:** writes, approvals, deletes, discard, update, review need ownership (`opened_by_id` = the principal's key `token:<id>` / `user:<id>` / `owner`; without it `opened_by` name; without an open commit the `ai/<principal>/` prefix) or the override `approve` and no workspace (NEW: by id, not name; the override no longer holds for a workspace user);
   - **`hypo/…`, plain:** writes, approvals, deletes with the capability; discard, update, review: owner of the branch or the override (NEW: not for a workspace user's approve);
   - merge of any non-workspace branch: `approve`, a workspace user `403 workspace_only`.
3. **Every write goes through it.** app.ts route wrapper: every ref-scoped route with a non-read capability (incl. the direct routes: to-dos, saved views, smart groups, deletes, approvals, `update_staged_payload`, export) calls the policy once, before the handler; `write-route-helper.ts`, `create-person.ts`, `attach-portrait-to-person.ts` read the decision (`request.writeDecision`) for direct vs staged instead of deciding. MCP dispatcher: every ref-scoped non-read tool calls the policy once. Branch executors (discard, review, update, merge, undo) call one helper. `branchWriteRefusal`, `assertMayChangeBranch`, `workspaceRefusal`, `tokenDeleteRefusal`, the inline merge/undo workspace checks and the three read-cap copies are deleted.
4. **Write table, deny by default.** Every route and MCP tool with a non-read capability has an entry (`ref` with action and main effect `stage`/`direct`/`support`, `named` with action, or `app`); app.ts `onRoute` throws for a route without one (as `assertRouteListed`), the MCP server throws at start for a listed tool without one; tests pin completeness and that `ref` routes are exactly the non-main-only ones.
5. **`mcpToolGate` deny-by-default:** a tool name with no capability answers `not allowed: unknown tool` (and is not listed).
6. **Attribution (deferred #3, #4):** a token's staged proposal or branch write with the `human-ui` shim (or no envelope) records `personal-token` provenance + user, never `human-ui`; snapshots, branch opening, merge/update/undo by a token without AI headers (HTTP) or with the `human-ui` shim (MCP) record `kind: 'agent'` `personal-token` in the ref metadata, never `kind: 'human'`.
7. **Table-driven test** of the pure policy: principals (session owner / editor / viewer, workspace user, token write-only, token with approve, MCP agent (local), share link, local mode) × targets (main, own `ai/`, other's `ai/`, own `work/`, other's `work/`, `hypo/`, plain, `snap/`) × actions (write, approve, merge, discard, update-from-main, delete), with the expected outcome per cell.
8. **Route/tool coverage test:** every ref-scoped route and tool reaches the policy (integration: another principal's `ai/` branch refuses every direct route, not only registry writes; `assertWritePolicyListed` on a bare Fastify throws for an unlisted write route).
9. **Docs:** git-refs-spec §4/§6 as-built notes (35.3), IA §6.7 line on workspace users' tokens, architecture.md ADR-P6 line naming the module; deferred-work items marked resolved.
10. No new routes, tools, capabilities, settings or dependencies; `permissions.ts` entries, `local-mode-routes.txt` and the MCP tool pin unchanged.

## Tasks / Subtasks

- [x] T1 `auth/branch-write-policy.ts`: principal facts, `ownsBranch`, `decideBranchWrite`, problems, write tables, `assertWritePolicyListed`, meta cache per branch context (AC 1, 2, 4)
- [x] T2 app.ts wrapper: one policy call for ref-scoped routes; `request.writeDecision`; route `config.allowDirect` from the three direct-capable registrations (AC 3)
- [x] T3 write-route-helper / create-person / attach-portrait read the decision (AC 3)
- [x] T4 MCP dispatcher: one policy call; `mcpToolGate` deny-by-default; startup assertion (AC 3, 4, 5)
- [x] T5 Branch executors (branches.ts, branch-merge.ts) through `branchActionRefusal` (AC 3)
- [x] T6 Delete the old copies: `branchWriteRefusal`, `assertMayChangeBranch`, `workspaceRefusal`, `tokenDeleteRefusal`, read-cap sets (AC 3)
- [x] T7 Attribution: stageOperation token provenance; `snapshotProvenanceFromHeaders` and MCP ref tools map a token's human/`human-ui` to `personal-token` (AC 6)
- [x] T8 Tests: policy matrix, table completeness, ai/ ownership by id through every direct route, workspace HTTP/MCP agreement, attribution (AC 7, 8); update pins that change (permissions.test unknown tool; workspaces.test HTTP write on main)
- [x] T9 Docs + deferred-work (AC 9)
- [x] T10 Full verification: build, typecheck (exit code), lint, vitest, Playwright on 3997

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor; 25 raw findings → 23 after dedup): 10 patch, 8 defer, 5 dismissed (pool contexts are never reused after a discard or merge, which refuses while leases are held; every `stageOperation` caller sits behind a `ref` entry, now enforced at startup, and a batch refuses another branch; `open_branch` and the workspace route keep their own opening rules; MCP writes never apply direct, so `allow` and `direct` are the same there; export on someone else's `ai/` branch was a recorded decision, export commits its file on the ref).

- [x] [Review][Patch] A failed read of an `ai/` branch's open commit fell back to the `ai/<principal>/` name prefix (fail open) and the failure was cached for the context's life — now owns nothing (override still applies) and is not cached [packages/server/src/auth/branch-write-policy.ts `metaOf`, `ownsBranch`] (blind+edge+auditor)
- [x] [Review][Patch] The route's capability replaced the action's own instead of adding to it (an `approve` entry on a `write` route would check `write` only) — non-write actions now need both [packages/server/src/auth/branch-write-policy.ts `decideBranchWrite`]
- [x] [Review][Patch] Record-delete protection was no longer automatic for new `DELETE` routes (the old `tokenDeleteRefusal` caught every `DELETE` + `write` outside an allowlist) — startup now refuses a `DELETE` + `write` route not listed as `del` unless it is in `LIST_DELETE_ROUTES` [packages/server/src/auth/branch-write-policy.ts `checkWriteEntry`] (blind+edge)
- [x] [Review][Patch] The wrapper read the capability and policy entry of the first method only — `routeWritePolicy` requires every method of a route to agree, else startup stops [packages/server/src/app.ts onRoute]
- [x] [Review][Patch] A wrong scope in the table (`named`/`app` for a route on the request's ref) silently skipped every branch check; only a unit test compared scopes — startup now checks the scope against `isMainOnlyRoute` / `MAIN_ONLY_TOOLS` [packages/server/src/auth/branch-write-policy.ts `checkWriteEntry`; app.ts; mcp-tools/register.ts]
- [x] [Review][Patch] Workspace users could now upload and start/end batches on main over HTTP (refused by 29.9's allowlist before; no spec allowed it) — HTTP entries are `direct` again (refused for them on main), MCP unchanged [packages/server/src/auth/branch-write-policy.ts HTTP_WRITE_POLICY]
- [x] [Review][Patch] AC8 coverage: only four routes were shown to refuse someone else's `ai/` branch — a test now loops every HTTP `ref` route and every MCP `ref` tool (a workspace user's approve token, same token name) [packages/server/src/routes/workspaces.test.ts]
- [x] [Review][Patch] The web still offered write controls on someone else's `ai/` branch that the server refuses — `canOnBranch` asks the same rule (`mayChangeAgentBranch`: opener by the server's `yours`, or approve without a workspace), fed by the branch list [packages/web/src/auth/use-can.ts; branch/branch-store.ts; api/branches.ts]
- [x] [Review][Patch] Deferred 35.2 item #2 was marked resolved although its tokens-screen half was not done — split: server half resolved, web copy left open [_bmad-output/implementation-artifacts/deferred-work.md] (auditor)
- [x] [Review][Patch] AC9: git-refs-spec §6 had no 35.3 as-built note — added (and the §4 note updated for this review's changes) [docs/design/git-refs-spec.md] (auditor)
- [x] [Review][Defer] Ownership still falls back to `opened_by` / the name prefix for open commits without `opened_by_id` [packages/server/src/auth/branch-write-policy.ts `ownsBranch`] — deferred, pre-existing (29.5 rule kept by AC2)
- [x] [Review][Defer] No principal in auth mode is decided as the local owner [packages/server/src/auth/branch-write-policy.ts; app.ts] — deferred, pre-existing mapping (the auth plugin refuses first today)
- [x] [Review][Defer] A retry whose decision flips staged → direct answers `applied` with fresh ids [packages/server/src/routes/write-route-helper.ts] — deferred, pre-existing (35.2 deferral; Story 35.4)
- [x] [Review][Defer] A person's session and their own token are different owners of a branch [packages/server/src/auth/branch-write-policy.ts `principalKey`] — deferred, by design of AC2; spec question
- [x] [Review][Defer] Branch-kind checks are letter-case sensitive (`AI/…`) while `work/` is not [core `kindOfName`] — deferred, pre-existing
- [x] [Review][Defer] An approver's batch on someone else's `ai/` branch can't be ended by them once their workspace is turned on [packages/server/src/auth/branch-write-policy.ts] — deferred, rare; the owner or opener ends it
- [x] [Review][Defer] Discard of main answers 409 `branch_conflict`, update/review of main 400 `invalid_branch` [packages/server/src/routes/branches.ts] — deferred, pre-existing codes
- [x] [Review][Defer] A token's ref changes record `personal-token` without `user` [packages/server/src/auth/direct-write-policy.ts `refProvenance`] — deferred, `SnapshotProvenance` has no `user` field (core change)

## Dev Notes

### Decisions (recorded, conservative)

- **Module placement:** `auth/branch-write-policy.ts` beside 35.2's `auth/direct-write-policy.ts` (attribution + the "may change main directly" switch, which the new policy calls). Keeping attribution apart keeps the decision module pure and testable without AsyncLocalStorage.
- **ai/ ownership per write by `opened_by_id`** costs one `readBranchMeta` per branch context, cached on the context object (WeakMap; a discard or merge closes the context, so a re-opened name gets a fresh read). A meta read failure fails closed (not owned; the override still applies).
- **Workspace user's approve is not an override** for others' `ai/` writes or for discard/update/review of others' branches (review I-3); they keep writing plain and `hypo/` branches (29.9 D3) and approving leftover proposals on non-`ai/` branches.
- **Workspace user on main over HTTP:** calls with a staged form (registry write routes, `create_person`, `attach_portrait_to_person`) without `direct_execute` stage, as over MCP; `upload_attachment`, `start_batch`, `end_batch` and export (main effect `support`: no record changes on main by themselves / export allowed by 29.9's allowlist) stay allowed, as over MCP; a session's `direct_execute` stays `403 workspace_only` (the web relies on it to re-read the session); a token's `direct_execute` stages (deferred #2).
- **Export and maintenance** are ref writes (export commits its file; both were refused on read-only refs) with main effect `support`.
- **`mcpToolGate` unknown tool:** `not allowed: unknown tool` (403), pin updated.

### What must be preserved

All 29.5/29.9/35.2 refusal codes and statuses (`not_your_branch` 403, `workspace_only` 403, `read_only_ref` 409, 35.2's delete 403 text), the merge messages for workspaces, `branch_not_found` for an approver naming a missing branch (meta read only when the override doesn't decide), session direct writes, MCP staging on main, branch writes applying at once.

### Files

`packages/server/src/auth/branch-write-policy.ts` (new) + test; `app.ts`; `routes/write-route-helper.ts`, `routes/create-person.ts`, `routes/attach-portrait-to-person.ts`, `routes/branches.ts`, `routes/branch-merge.ts`, `routes/snapshots.ts`; `operations/execute.ts`; `mcp-tools/register.ts`; `branch/workspace.ts` (kept: problems, `countWorkspaceBranches`); `auth/direct-write-policy.ts` (`tokenDeleteRefusal` folded into the policy, `refProvenance`); tests `auth/permissions.test.ts`, `routes/workspaces.test.ts`, `routes/snapshots.test.ts`, `auth/direct-write-policy.test.ts`; docs.

### Testing

Pure matrix with invented principals (no app). Integration through the existing harnesses: `routes/workspaces.test.ts` (auth mode, sessions + MCP tokens; invented names Olive, Anna, Eddie, Vera), `auth/tokens.test.ts` (token direct writes), `routes/branch-work.test.ts` (ai/ branches). Invented names only.

### References

- epics.md Story 35.3; architecture-review-2027-01-01.md Top 10 #3, I-3, I-17, C-1
- git-refs-spec §2, §4 (as built 29.5), §6, §11 (as built 29.8, 29.9); identity-access-spec §6.7; architecture.md ADR-P4, ADR-P6
- Stories 29.5 (R1, R2: ownership by `opened_by_id`), 29.9 (D3, D4, review: owner-only workspace merge, allowlist on main), 35.2 (policy module, `runAsTokenWrite`)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-create-story + bmad-dev-story, 2027-01-01.

### Debug Log References

- Red first: the three 35.3 integration cases in `routes/workspaces.test.ts` failed on the pre-story code (workspace user's stageable HTTP call 403; a look-alike "Claude" token wrote another user's `ai/` branch and its to-dos; a token's `human-ui` proposal recorded `human-ui`, its header-less snapshot `provenance_kind: human`).
- The policy matrix (`auth/branch-write-policy.test.ts`) was written from hand-derived expectations before running and passed as written.
- Existing pins changed on purpose: `permissions.test.ts` (unknown tool now refused by the gate), `direct-write-policy.test.ts` (`tokenDeleteRefusal` case moved to the matrix), `snapshots.test.ts` (read-capability set imported from the policy).

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created
- **Policy (T1):** `packages/server/src/auth/branch-write-policy.ts` — `decideBranchWrite` (pure), ownership (`ownsBranch` by `opened_by_id`, workspaces by username), principal facts, problems, `HTTP_WRITE_POLICY` / `MCP_WRITE_POLICY` (every non-read route and tool: `ref` with action and main effect, `named`, `app`), `assertWritePolicyListed` / `assertToolWritePolicyListed`, `decideRefWrite` (transports; `ai/` open-commit facts cached per branch context), `branchActionRefusal` (executors), `writeModeOf` (write routes).
- **Transports (T2-T5):** app.ts wrapper calls the policy once for every `ref` route with a non-read capability and puts the decision on `request.writeDecision`; `onRoute` refuses to start for an unlisted write route or an `allowDirect` route without a staged form. `registerWriteRoute`, `create_person` and `attach_portrait_to_person` declare `config.allowDirect` and read the decision. The MCP dispatcher calls the policy once per `ref` tool and asserts its table at start; `mcpToolGate` denies unknown names. Discard, review, update, merge and undo call `branchActionRefusal`.
- **Deleted (T6):** `branchWriteRefusal`, `assertMayChangeBranch`, `ownsBranch` (routes copy), `workspaceRefusal`, `mayChangeWorkspaceBranch`, workspace problems in `branch/workspace.ts` (now only `countWorkspaceBranches`), `tokenDeleteRefusal`, the inline merge/undo workspace checks, the `branchWriteRefusal` calls in `stageOperation` and `write-route-helper`, and the read-capability copies (`app.ts READ_ONLY_CAPS`, `register.ts READ_CAPS`, `workspace.ts READ_CAPS`).
- **Attribution (T7):** `stageOperation` records a token's proposal/branch write with `tokenWriteProvenance` (shim → `personal-token`); `refProvenance` maps a token's human/`human-ui` ref provenance to `personal-token` in `snapshotProvenanceFromHeaders` (snapshots, open branch, merge/update/undo over HTTP) and in the MCP branch/snapshot tools.
- **Behaviour changes:**
  - *Can no longer:* a token (or session acting as an agent) whose name merely matches another opener's (`ai/<same slug>/…`) write, approve or delete on that `ai/` branch, or discard/update/review it, without `approve` — ownership is the opener's id; a second token of the same user with the same name is a different opener. Direct routes (to-dos, saved views, smart groups, record deletes, approvals, `update_staged_payload`, export, uploads, batches) on someone else's `ai/` branch now need ownership or `approve` (they skipped the check). A workspace user's `approve` no longer overrides ownership: they can't discard, update, request review of someone else's branch, or write/approve on someone else's `ai/` branch. An unknown MCP tool name is refused by the gate (403 `not allowed: unknown tool`) instead of the dispatcher's 400.
  - *Can now:* a workspace user's calls with a staged form on main over HTTP (session without `direct_execute`, or any of their tokens, with or without `direct_execute`) are staged as over MCP, instead of `403 workspace_only`.
  - *Recorded differently:* a token's staged proposals and branch writes with the `human-ui` shim (HTTP and MCP) are `personal-token` + user (were `agent:human-ui`, shown as "you"); snapshots, branch opening and merge/update/undo by a token with no AI headers or the shim are `kind: agent` `personal-token` (were `kind: human`).
  - Unchanged: session direct writes, 35.2 token rules, MCP staging on main, branch writes applying, all refusal codes/statuses/titles, owner-only workspace merge, `branch_not_found` for an approver naming a missing branch.
- **Decisions / deviations:** one new module beside `direct-write-policy.ts` (attribution stays there) rather than a merged file; export and the read-only maintenance tools are ref writes with main effect `support` (kept open for workspace users on main as 29.9's allowlist did; export now also needs ownership on someone else's `ai/` branch); uploads and batches `support` (HTTP now agrees with MCP for workspace users); a session workspace user's `direct_execute` stays 403 (the web re-reads the session on it) while their token's is staged; a read of an `ai/` branch's open commit that fails counts as not owned (override still applies). No web change: `useCanOnMain('approve')` already hides approve-overrides for workspace users; the web does not yet hide writes on someone else's `ai/` branch (server refuses).
- **Verification:** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); vitest 466 files passed / 2 skipped, 4356 tests passed / 34 skipped (the known blob-maintenance flake did not fail); Playwright (own server on 3997) 189 passed / 3 skipped.
- **Code review (2027-01-01), deviations from the notes above:** a failed read of an `ai/` branch's open commit now really fails closed (it fell back to the name prefix and was cached; it is no longer cached); over HTTP a workspace user's `upload_attachment`, `start_batch` and `end_batch` on main stay `403 workspace_only` as 29.9's allowlist had them (the build had opened them as `support`; MCP keeps them open, as before), so "HTTP agrees with MCP" holds for calls with a staged form only; non-write actions need their own capability as well as the route's; startup also checks each entry's scope, that a `DELETE` + `write` route is a record delete unless listed in `LIST_DELETE_ROUTES`, and that a multi-method route has one entry; the web hides write, approve and export on someone else's `ai/` branch from the branch list's `yours` (`mayChangeAgentBranch`), so "No web change" no longer holds. Review verification: `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); vitest 468 files passed / 2 skipped, 4367 tests passed / 34 skipped; Playwright (own server on 3997) 189 passed / 3 skipped.
- **Docs (T9):** git-refs-spec "As built (35.3)" after §4; IA §6.7 workspace tokens and ref metadata lines, delete rule pointer; architecture.md ADR-P4 pointer and ADR-P6 "One branch-write policy" bullet; CLAUDE.md routes bullet; deferred-work items marked resolved.

### File List

- packages/server/src/auth/branch-write-policy.ts (new)
- packages/server/src/auth/branch-write-policy.test.ts (new)
- packages/server/src/auth/branch-write-policy.meta.test.ts (new, code review)
- packages/server/src/app.ts
- packages/server/src/auth/direct-write-policy.ts
- packages/server/src/auth/direct-write-policy.test.ts
- packages/server/src/auth/permissions.test.ts
- packages/server/src/branch/workspace.ts
- packages/server/src/mcp-tools/register.ts
- packages/server/src/operations/execute.ts
- packages/server/src/routes/attach-portrait-to-person.ts
- packages/server/src/routes/branch-merge.ts
- packages/server/src/routes/branches.ts
- packages/server/src/routes/create-person.ts
- packages/server/src/routes/snapshots.ts
- packages/server/src/routes/snapshots.test.ts
- packages/server/src/routes/workspaces.test.ts
- packages/server/src/routes/write-route-helper.ts
- packages/web/src/auth/use-can.ts (code review)
- packages/web/src/branch/branch-store.ts (code review)
- packages/web/src/api/branches.ts (code review)
- packages/web/src/api/branches.test.ts (new, code review)
- packages/web/src/features/settings/branches.test.tsx (code review)
- docs/design/git-refs-spec.md
- docs/design/identity-access-spec.md
- _bmad-output/planning-artifacts/architecture.md
- CLAUDE.md
- _bmad-output/implementation-artifacts/deferred-work.md
- _bmad-output/implementation-artifacts/35-3-one-branch-write-policy.md
- _bmad-output/implementation-artifacts/sprint-status.yaml (gitignored)

### Change Log

- 2027-01-01: Story 35.3 built: one branch-write policy module used by the HTTP wrapper, the write routes, the MCP dispatcher and the branch executors; write tables deny by default; `mcpToolGate` deny-by-default; the three deferred 35.2 items. Status → review.
- 2027-01-01: Code review: 10 patches applied, 8 deferred, 5 dismissed. Status → done.
