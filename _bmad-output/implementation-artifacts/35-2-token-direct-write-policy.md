# Story 35.2: Token direct-write policy

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story on dev, authorised by the owner; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.2 (owner decision 2027-01-01), architecture-review-2027-01-01.md Top 10 #2 and finding I-2. Surveyed on dev at 0f3daa0. -->

## Story

As the owner of an archive that agents and scripts reach with personal tokens,
I want a token's existing `approve` capability to decide whether it may change main directly,
so that a token that can only write is always reviewed, over HTTP exactly as over MCP, and every token write says it came from that token rather than from a person.

## Owner decision (binding, epics.md Story 35.2, 2027-01-01)

No new setting. A token's existing `approve` capability is the switch:
- token with `write` + `approve`: may write straight to main via `direct_execute`, as today;
- token with `write` but no `approve`: its direct writes are staged for review, exactly like its MCP writes;
- one rule for HTTP and MCP;
- every token write is attributed to the token (provenance `kind: 'agent'` + `user`, `Via-Token` trailer, committer line), never recorded as a person;
- the token screen says "Tokens that can approve may also change main directly";
- tokens affected by the change (write without approve) are marked once in the tokens list;
- documented in ADR-P4 (architecture.md), IA §6 (`docs/design/identity-access-spec.md`) and CLAUDE.md.

The web app under a person's session keeps applying edits at once. Branch writes (Epic 29: writes on a branch apply at once) are not changed beyond attribution.

## Scope

**In:** the three `direct_execute` code paths (`routes/write-route-helper.ts` for every `allowDirect` route, `routes/create-person.ts`, `routes/attach-portrait-to-person.ts`); the provenance of a token's applied writes on main and on branches (incl. the `updated_by` the operations' `apply` stamps); the tokens screen line and marker; the test that pinned the old behaviour; ADR-P4, IA §6, git-refs-spec §4 routing table note, CLAUDE.md.

**Out:** the always-direct routes that never had a staged form (todos, saved views, smart groups, record deletes `DELETE /api/{albums,collections,photos}/:id`, `upload_attachment`) — not `direct_execute` writes; recorded as a follow-up for 35.3/35.10. Approvals and rejections by a token (their commits already carry `decided_by` and the acting identity). Agent `x-ai-*` headers under a person's session (the review's alternative; not the owner's decision). No new routes, tools, scopes, settings, schema fields, auth.db columns or dependencies.

## Evidence (verified against the code at 0f3daa0)

- `packages/server/src/routes/write-route-helper.ts:96-134`: `options.allowDirect && body.direct_execute === true` applies at once for any principal with `write`, with `proposed_by` and commit `provenance` = `actingHumanProvenance()` → `{ kind: 'human', user }`. Confirmed (I-2).
- `routes/create-person.ts:63-138` and `routes/attach-portrait-to-person.ts:71-125`: the same, with `created_by` / `proposed_by` = human. Confirmed.
- `auth/tokens.test.ts:334-341` ("a token-authored direct write carries Via-Token…") pins a write-only token's direct `create_person` as applied. Confirmed; updated by this story.
- Commit identity: `auth/acting.ts` `actingIdentity` already gives the acting user as author and `viaToken` for token principals → `Via-Token:` trailer (core `git/identity.ts`). No change needed there.
- `operations/*.ts` `apply` functions stamp `updated_by: actingHumanProvenance()` (about 30 sites; e.g. `update-person-metadata.ts:260`, `collections.ts:82`, `photos.ts:145`). Correct for an approval by a person; wrong for a token's direct write or a branch write by an agent (recorded as the person).
- Review 29.5 `humanShim` (`operations/execute.ts:64-71`, `apply-on-branch.ts:56-63`): `human-ui` stands for the person only for a session over HTTP; tokens and MCP stay agents. Kept.
- MCP (`mcp/*` dispatcher → `stageOperation` without `humanShim`): a token's write on main is staged, on a branch applied with agent provenance. Unchanged.
- Permission check: `auth/permissions.ts` `allowed(principal, 'approve')` — for tokens: scope `approve` ∩ the user's current role. Reused as the switch.

## Acceptance Criteria

1. **Write-only token, direct write on main → staged.** A token with `write` but no `approve` that sends `direct_execute: true` to any `allowDirect` route, `POST /api/create_person` or `POST /api/attach_portrait_to_person` gets exactly what the same call without `direct_execute` gets: `{ request_id, status: 'staged', … }` (or `unchanged` / `exists` / `already_proposed`), a pending staged write `proposed_by: { kind: 'agent', model, version, prompt_template_id, user }`, a commit whose author is the token's user with the `Via-Token:` trailer, and nothing changed on main until a reviewer approves. The response adds `detail: "staged for review: this token can't approve, so it can't change main directly"`.
2. **Token with `approve`, direct write → applied, attributed to the token.** Applied at once as today (same response shapes: `{status:'applied', …ids}`, `{person_id, status:'created'}`, `{status:'attached'}`), but the record's `created_by`/`updated_by`/`proposed_by` and the commit provenance are the agent provenance from the request's `x-ai-*` envelope plus `user`; the commit carries `Via-Token:`. Never `{ kind: 'human' }`.
3. **Session users unchanged.** A person's session (cookie) with `direct_execute: true` applies at once with `{ kind: 'human', user }` exactly as before; local mode (no principal / `local`) likewise `{ kind: 'human' }`.
4. **MCP unchanged.** A token's MCP write on main is staged; the tool list and permissions are unchanged.
5. **Branches: attribution only.** On a branch, writes keep applying at once for everyone; an agent's or token's applied write (non-`human-ui`-session) records agent provenance in the `updated_by`/`created_by` its `apply` stamps, not the person. A session's `human-ui` write on a branch stays the person.
6. **One rule:** the decision "may this principal change main directly" lives in one helper (`auth/direct-write-policy.ts`) used by all three routes.
7. **Token screen:** `/settings/tokens` shows the line "Tokens that can approve may also change main directly." under the intro, and each active token whose effective scopes include `write` but not `approve` is marked once in the list with a small chip "Writes go to review" (tooltip explaining why). No marker on read-only, approve-capable, revoked or expired tokens. Works at 360 px; tokens and theme only.
8. **Docs:** ADR-P4 gains a "Direct writes by tokens (Story 35.2)" decision; IA §6 gains §6.7; git-refs-spec §4 table and architecture.md ADR-P6 routing table note the token rule; CLAUDE.md's "Writes" bullet states the rule.
9. **Tests:** write-only token direct POST → staged, attributed to token (create_person, an `allowDirect` route, attach_portrait); approve token → applied, provenance agent + user, Via-Token; session user → applied, human; MCP token write → staged; branch token write → agent `updated_by`; web unit test for the line and marker; Playwright for the token screen line if the e2e server runs in auth mode (else unit test only, recorded).
10. No new routes, tools, dependencies, config or schema fields; `permissions.ts`, `local-mode-routes.txt` and the MCP pin untouched.

## Tasks / Subtasks

- [x] T1 `auth/direct-write-policy.ts`: `mayWriteMainDirectly(principal)`, `tokenDirectWriteProvenance(envelope)` / `directWriteProvenance(envelope)` (AC 1, 2, 6)
- [x] T2 `auth/acting.ts`: a write-provenance override (AsyncLocalStorage) so `actingHumanProvenance()` answers the token's agent provenance inside a token's direct write or an agent's branch write (AC 2, 5)
- [x] T3 `write-route-helper.ts`, `create-person.ts`, `attach-portrait-to-person.ts`: route write-only tokens to the staged path; approve tokens apply with agent provenance inside the override (AC 1-3)
- [x] T4 `apply-on-branch.ts`: wrap the non-human apply in the override (AC 5)
- [x] T5 Server tests (update `tokens.test.ts:334` pin; new cases) (AC 9)
- [x] T6 Web: TokensPage line + marker; unit test (AC 7)
- [x] T7 Docs (AC 8)
- [x] T8 Full verification: build, typecheck (exit code), lint, vitest, Playwright on 3997

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor on 3e6e98f): 11 patches applied, 7 deferred, 8 dismissed. Would-be decisions were resolved with the owner's rule ("approve is the only switch; one rule for HTTP and MCP; never recorded as a person"), applied to the routes with no staged form as MCP already does.

- [x] [Review][Patch] Record deletes: a write-only token deleted albums, collections and photos on main over HTTP. Now 403 "This token can't approve, so it can't delete records…"; an approve token deletes, attributed to the token. Saved views and smart groups stay open to `write` [packages/server/src/auth/direct-write-policy.ts `tokenDeleteRefusal`, wired in app.ts] (blind+edge+auditor, High)
- [x] [Review][Patch] Always-direct routes (to-dos, quality to-dos, saved views, smart groups, deletes, uploads) recorded a token's write as `kind: human`. Every HTTP request a token makes now runs inside `runAsTokenWrite` (app.ts onRoute hook), so `actingHumanProvenance()` answers the token [app.ts, direct-write-policy.ts] (blind+edge+auditor, High)
- [x] [Review][Patch] A token's approvals and payload edits (HTTP and MCP) stamped `updated_by` as the person. MCP tool calls by a token also run inside `runAsTokenWrite` with the tool's `_provenance` [mcp-tools/register.ts, app.ts] (blind+edge+auditor, Medium)
- [x] [Review][Patch] AC2: an approve token's direct `create_attachment` / `attach_to_entity` wrote `created_by` without `user` (`ectx.provenance` was the bare envelope). The direct path's `ectx.provenance` is now `directExecutionProvenance` [routes/write-route-helper.ts] (blind+auditor, Medium)
- [x] [Review][Patch] One shared provenance object in `created_by` and `updated_by` was written as a YAML anchor/alias (`&ref_0` / `*ref_0`, seen in a token-created album). `actingHumanProvenance()` returns a copy, and the frontmatter serializer dumps with `noRefs` [packages/core/src/canonical-store/parse-frontmatter.ts, auth/acting.ts] (blind, Medium)
- [x] [Review][Patch] `mayWriteMainDirectly` allowed every non-token principal (share, missing, future kinds); now an allow-list: session and local only [direct-write-policy.ts] (blind, Medium)
- [x] [Review][Patch] A token sending the web app's `human-ui` shim on a direct write was recorded as `agent:human-ui`, which the activity feed shows as "you"; now recorded with the token's own provenance (`personal-token`) [direct-write-policy.ts `tokenWriteProvenance`] (edge, Medium)
- [x] [Review][Patch] `outsideRequest` left the write-provenance override in place, so work a token's request queued would be recorded as the token; it now exits both stores [auth/acting.ts] (blind, Low)
- [x] [Review][Patch] Docs contradicted the rule: ADR-P4's Provenance bullet still allowed `kind: 'human'` for tokens, IA §6 "Direct human changes" had no token qualifier, and §6.7 / CLAUDE.md over-claimed while the gaps existed; the uncovered routes' follow-up had no owner and the I-2 deferral was still open. Updated ADR-P4, IA §6 and §6.7, CLAUDE.md; I-2 deferral marked resolved [architecture.md, identity-access-spec.md, CLAUDE.md, deferred-work.md] (auditor, Medium/Low)
- [x] [Review][Patch] UI rule 4.5: the "Writes go to review" reason opened on hover only; the chip is focusable and the tooltip opens on tap (`enterTouchDelay={0}`) and focus [TokensPage.tsx] (auditor)
- [x] [Review][Patch] UI rule 4.1 and copy: the tokens table (widened by the chip) now scrolls in its own frame; the line and tooltip say "changes to main", that a write-only token can't delete records, and that its to-dos and uploads still apply at once [TokensPage.tsx] (auditor+edge, Low)
- [x] [Review][Defer] Direct-path replay answers fresh ids with no fingerprint check; a retry across an `approve` change crosses ledgers [write-route-helper.ts:150] — pre-existing (edge+blind)
- [x] [Review][Defer] Workspace user's write-only token refused `workspace_only` over HTTP where MCP stages [branch/workspace.ts:97] — pre-existing 29.9, for 35.3 (edge)
- [x] [Review][Defer] Staged and branch writes by a token with the `human-ui` shim still read "you" in the activity feed [quality/stats.ts:87] — Review 29.5 behaviour, for 35.3 (edge)
- [x] [Review][Defer] Snapshots / branch opening by a token without `x-ai-*` headers record `kind: human` in ref metadata [routes/snapshots.ts:49] — for 35.3 (found while verifying)
- [x] [Review][Defer] A session's direct `create_attachment` / `attach_to_entity` record `created_by` as the `human-ui` envelope without `user` [operations/create-attachment.ts:1008] — pre-existing (found while verifying P4)
- [x] [Review][Defer] Token state and chip go stale when a token expires while the page is open [TokensPage.tsx:65] — pre-existing (edge)
- [x] [Review][Defer] Tokens table is not a two-line row list below `sm` [TokensPage.tsx] — pre-existing layout (auditor)

Dismissed (8): a token can't bypass the branch override with the shim (`humanShim` is false for tokens, write-route-helper.ts:170); the branch override already carries `user` (execute.ts:101); a replayed staged response keeps its `detail` (no early return; the replay answers `staged`); no caller narrows `actingHumanProvenance()` on `kind === 'human'`; the chip and the server use the same effective scopes (`allowed` = scope ∩ role); local mode's shared token is the person by design (no tokens in local mode); a session's real `x-ai-*` headers on main are out of scope by the owner's decision; the MCP token staging test (27.4 case) already asserts `proposed_by.user` and `Via-Token`.

## Dev Notes

### Decisions (recorded, conservative)

- **Attribution = agent provenance + user, no schema change.** A token write records `{ kind: 'agent', model, version, prompt_template_id, user }` from the `x-ai-*` headers the routes already require (fail-closed, no invented defaults), plus the existing author line and `Via-Token:` trailer that names the token. No `token` field in `provenance.schema.json` (it is `additionalProperties: false`; the trailer already names the token without widening every file's schema).
- **A token sending `x-ai-model: human-ui`** is recorded as an agent with model `human-ui` (Review 29.5 rule), not as the person.
- **Write-only token + `direct_execute` is not an error:** it falls through to the staged path so existing scripts keep working (they get `status: 'staged'` instead of `applied`), with a `detail` saying why.
- **"Marked once"** read as: one marker per affected token in the list (not repeated per scope, no per-request warnings), shown while the token is active. It stays true after the change, so it is not dismissible.
- **The switch is `allowed(principal, 'approve')`** (scope ∩ current role), so an editor demoted to viewer loses direct writes with the approve capability.
- **Always-direct routes** (todos, saved views, smart groups, record deletes) are out of scope — follow-up recorded.

### What must be preserved

- The web app's own direct writes (session) and their `{ kind: 'human', user }` provenance; local mode `{ kind: 'human' }`.
- Approvals by a person stamp `updated_by` human (the override is only set inside token direct writes and agent branch writes).
- Response shapes of the applied paths; idempotent replays (`x-replayed`), `existing` answers.
- `Via-Token` trailer and author line (27.3/27.4).
- Review 29.5 branch-write refusal before the direct path.

### Files

- `packages/server/src/auth/direct-write-policy.ts` (new), `auth/acting.ts`, `routes/write-route-helper.ts`, `routes/create-person.ts`, `routes/attach-portrait-to-person.ts`, `operations/apply-on-branch.ts`
- tests: `auth/tokens.test.ts`, new `auth/direct-write-policy.test.ts` (integration through the tokens harness)
- `packages/web/src/features/account/TokensPage.tsx`, `packages/web/src/auth/auth-ui.test.tsx`
- docs: `_bmad-output/planning-artifacts/architecture.md` (ADR-P4, ADR-P6 §4 table), `docs/design/identity-access-spec.md` §6.7, `docs/design/git-refs-spec.md` §4, `CLAUDE.md`

### Testing

Vitest with the `tokens.test.ts` harness (auth mode, temp data repo, `issueToken`, `bearer()` adds the `AGENT` provenance headers). Read staged rows via `/api/list_staged_writes` or the index; read the commit with `git log -1 --format=%B`. Invented names only (Eddie Editor, Olive Owner fixtures exist).

### References

- epics.md Story 35.2; architecture-review-2027-01-01.md Top 10 #2, I-2, line 236
- architecture.md ADR-P4 (1087ff), ADR-P6 decision 4 (1619ff); identity-access-spec §6; git-refs-spec §4
- Story 35.1 (same epic; process: red tests first, conservative decisions, Playwright on 3997 against the watcher's dist)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-create-story + bmad-dev-story, 2027-01-01.

### Debug Log References

- Red first: the two new token cases in `auth/tokens.test.ts` failed on the old code (write-only direct write applied; approve token's person recorded `kind: human`); the branch case in `routes/branch-work.test.ts` failed (`updated_by: kind: human` after an MCP agent's `update_person_metadata` on a branch).
- Widening `actingHumanProvenance()`'s return type broke two `Rec`-typed helpers (`operations/collections.ts:82`, `operations/photos.ts:145`); fixed with a spread, no behaviour change.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created
- **Policy (T1):** `packages/server/src/auth/direct-write-policy.ts` — `mayWriteMainDirectly(principal)` (session/local: yes; token: `allowed(principal, 'approve')`), `tokenWriteProvenance(envelope)` (agent envelope + `user`), `directWriteProvenance(principal, envelope)`, `TOKEN_DIRECT_STAGED_DETAIL`.
- **Override (T2):** `auth/acting.ts` `runWithWriteProvenance(agentProv, fn)` (AsyncLocalStorage); `actingHumanProvenance()` answers the override inside it, so the ~30 `apply` sites that stamp `updated_by` record the token/agent without touching each operation. Approvals by a person never set it.
- **Routes (T3):** `write-route-helper.ts`, `create-person.ts`, `attach-portrait-to-person.ts`: a write-only token's `direct_execute` falls through to the staged path (`stageOperation`, `humanShim` false for tokens in the helper) and answers `{request_id, status:'staged', detail}`; an approve token applies with agent provenance inside the override; a session is unchanged.
- **Branches (T4):** `apply-on-branch.ts` wraps a non-`human-ui`-session apply in the override (attribution only; routing unchanged).
- **Tests (T5):** the 27.4 pin ("a token-authored direct write carries Via-Token…") replaced by three 35.2 cases (write-only → staged on create_person, create_album, attach_portrait, plus human-ui shim from a token stays agent; approve → applied, `created_by` and `updated_by` = agent + user, Via-Token, author line; session → human). MCP token staging stays covered by the existing 27.4 MCP case. Branch case added to `branch-work.test.ts`.
- **Web (T6):** `/settings/tokens` line "Tokens that can approve may also change main directly. A token that can only write proposes its changes for review." and one outlined warning chip "Writes go to review" (tooltip) per active token with effective `write` and no `approve`; unit test in `auth-ui.test.tsx`. Playwright: not added — the e2e server (`e2e/serve.mjs`) runs local mode, where the tokens screen doesn't exist; the full Playwright suite was run for regressions.
- **Docs (T7):** ADR-P4 decision 6 "Direct writes by tokens (Story 35.2)" and ADR-P6 §4 routing table row; IA spec §6.7; git-refs-spec §4 table row; CLAUDE.md "Writes" bullet.
- **Recorded decisions / deviations:** no schema field for the token (the `Via-Token` trailer names it; `provenance.schema.json` stays closed); "marked once" read as one chip per affected token, not dismissible; always-direct routes (to-dos, saved views, smart groups, record deletes `DELETE /api/{albums,collections,photos}/:id`, `upload_attachment`) are not `direct_execute` writes and stay as they are — a write-only token can still delete albums/collections/photos over HTTP and those deletes are still recorded `kind: human`: follow-up for 35.3/35.10. `create_person` and `attach_portrait_to_person` staged paths still don't pass `humanShim` for sessions on a branch (pre-existing, not changed).
- **Code review (2027-01-01), routes with no staged form** — resolved with the owner's rule as MCP already applies it: record deletes (`DELETE /api/{albums,collections,photos}/:id`, and any later `DELETE` with the `write` capability) need `approve` for a token (403 with a plain reason otherwise; deleting is web-only by design); to-dos, saved views and smart groups (deletes included) and `upload_attachment` stay direct for tokens, as for agents over MCP, but are recorded as the token. This supersedes the "out of scope / follow-up" line above. Recorded in ADR-P4 and IA §6.7.
- **Code review: one wiring point per transport** — instead of per-route wraps, every HTTP request (app.ts onRoute hook) and MCP tool call (mcp-tools/register.ts) by a token runs inside `runAsTokenWrite`; the decision stays in `auth/direct-write-policy.ts` for 35.3. This also records a token's approvals and payload edits as the token (the story had scoped approvals out; the owner's "never recorded as a person" wins).
- **Code review: the token's own provenance** — a token call with no AI envelope (to-dos, deletes, approvals; MCP approvals carry none) or with the `human-ui` shim records `{ kind: 'agent', model: 'personal-token', version: '1', prompt_template_id: 'personal-token-v1', user }` (`TOKEN_PROVENANCE`), so such calls keep working with no new required header. No schema change.
- **Code review: YAML aliases** — the frontmatter serializer now dumps with `noRefs` (core), so a shared provenance object is never written as `&ref_0` / `*ref_0`; files that had aliases read the same and are written out plainly on their next write.
- **What changes for existing tokens and scripts (with the review):** write-only tokens' `DELETE` of albums, collections or photos now answers 403; tokens' to-dos, approvals and other direct-only writes are recorded `kind: agent` (+ `user`) instead of `kind: human`; an approve token's direct `create_attachment` / `attach_to_entity` record `created_by.user`.
- **Code review verification:** build ok; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); vitest 465 files / 4339 tests passed (34 skipped); Playwright 189 passed, 3 skipped (port 3997). The four new token cases failed on the pre-review code.
- 2027-01-01: Code review: 11 patches applied, 7 deferred, 8 dismissed. Status → done.
