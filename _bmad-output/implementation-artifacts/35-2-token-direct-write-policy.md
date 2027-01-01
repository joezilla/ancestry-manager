# Story 35.2: Token direct-write policy

Status: review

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

### File List

- packages/server/src/auth/direct-write-policy.ts (new)
- packages/server/src/auth/acting.ts
- packages/server/src/routes/write-route-helper.ts
- packages/server/src/routes/create-person.ts
- packages/server/src/routes/attach-portrait-to-person.ts
- packages/server/src/operations/apply-on-branch.ts
- packages/server/src/operations/collections.ts
- packages/server/src/operations/photos.ts
- packages/server/src/auth/tokens.test.ts
- packages/server/src/routes/branch-work.test.ts
- packages/web/src/features/account/TokensPage.tsx
- packages/web/src/auth/auth-ui.test.tsx
- _bmad-output/planning-artifacts/architecture.md
- docs/design/identity-access-spec.md
- docs/design/git-refs-spec.md
- CLAUDE.md
- _bmad-output/implementation-artifacts/35-2-token-direct-write-policy.md
- _bmad-output/implementation-artifacts/sprint-status.yaml

### Change Log

- 2027-01-01: Story created (ready-for-dev).
- 2027-01-01: Implemented — token `approve` is the switch for `direct_execute`; write-only tokens' direct writes staged; every token write recorded as the token; branch writes' `updated_by` attribution; tokens screen line and marker; ADR-P4, IA §6.7, git-refs-spec, CLAUDE.md. Status → review.
