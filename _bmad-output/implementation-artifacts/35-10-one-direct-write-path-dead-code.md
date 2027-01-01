# Story 35.10: One direct-write path, dead code out

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story, authorised by the owner; conservative choices recorded instead of stopping to ask). Built in the lane worktree ~/src/am-lane-a (branch lane/a from dev at 42247f4) while lanes B (35.13, web), C (35.11, core git) and 35.19 (deps) run in parallel. Source: epics.md Story 35.10; architecture-review-2027-01-01.md Top 10 #10 (and #2/#3 context), "Direct-write logic exists three times", C-7; deferred-work.md; stories 35.2–35.9. Surveyed at 42247f4. -->

## Story

As the maintainer of the write pipeline,
I want every direct write (`direct_execute: true` from the web app) to go through the one `registerWriteRoute` path, and the code nothing uses to be gone,
so that the next security rule is written once and reaches every write, and nobody reads or tests code that never runs.

## Scope

**In:** `POST /api/create_person` and `POST /api/attach_portrait_to_person` move onto `registerWriteRoute({ allowDirect: true })`, with a small per-route "direct shape" option that keeps their answers, payload provenance field and commit summary exactly as today; dead code that the review named and that is still dead at 42247f4 — core: `clearBatches`, `getAlbumRow`, `getPhotoRow`, `countOpenTodos`, `readLevel`; server: `SERVER_VERSION`, `mintRequestId`, `UPLOAD_ATTACHMENT_MAX_BYTES`; web: files nothing in the app imports (`FactsPanel.tsx`, `AttachmentEditor.tsx`, `SourceMetadataEditor.tsx`, `RegionList.tsx`, `use-update-source-metadata.ts`, `use-create-evidence.ts`, `PersonDisambiguationLink.tsx`, `resolve-place-name-at.ts`, the `routes/import.tsx` / `routes/backup.tsx` / `routes/import-reports-detail.tsx` placeholders) with their tests, plus whatever becomes unreferenced once they are gone (second pass).

**Out (recorded, not done here):** everything under `packages/core/src/git/` — `changesAhead`, `gitRevert` / `gitResetHard` (test-only users), `BRANCH_OPERATION` — belongs to Story 35.11 (core git utilities, lane C works there now; deleting here would collide); the `POST /api/get_staged_write` handler (deferred D1) — a read route, not a write path; removing it changes the route surface and the pins for no gain in this story, so it stays (candidate for 35.12's table work); `extractionStart` in `create_attachment` (deferred) — verified *not* dead (read by the succeeded/failed log lines); C-7 over-exporting (not dead; tidy when touched); the MCP tool table (35.12); web shared building blocks (35.13). No new route, tool, capability, setting, schema field, auth.db column or dependency.

## Evidence (verified against the code at 42247f4)

- **Three copies of the direct path (confirmed).** `routes/write-route-helper.ts` (234 lines) is the registry path: envelope → `_batch_id` check → `writeModeOf(request.writeDecision, wantsDirect)` → direct: `oneDirectCallAtATime` → `parseArgs` → ledger replay (`directReplay`) → `validateAsync` → `existing` → `buildPayload` + `proposed_by: directWriteProvenance(...)` → `withTransaction` (ledger data `directLedgerData`) → `runWithWriteProvenance` for tokens → replay-after-lock; staged: `stageOperation({ humanShim: principal.kind !== 'token' })`. `routes/create-person.ts` (211 lines) and `routes/attach-portrait-to-person.ts` (206 lines) repeat the same steps by hand ("mirrors registerWriteRoute's body verbatim").
- **Drift that still exists after 35.2–35.4 (confirmed).** The two copies: (a) skip `validateAsync` and `existing` — neither operation defines them today, so no answer changes, but a future check would be missed; (b) pass no `humanShim` to `stageOperation`, so a person's *staged* create-person / attach-portrait on a branch (apply-on-branch) records the web's `human-ui` shim as an agent instead of the person — the 35.2 story recorded this as "pre-existing, not changed"; (c) ignore a malformed `_batch_id` on the direct path (the helper refuses it with 400 before choosing the path). `branchWriteRefusal` is **no longer** a difference: since 35.3 the app.ts wrapper decides the branch-write policy for every route with `config.allowDirect` (both copies set it).
- **What the copies do differently on purpose (must be kept).**
  - create-person direct answer: `{ person_id, status: 'created' }` (web `CreatedPersonResponse`, `AddRelativeModal`); attach-portrait direct answer: `{ status: 'attached' }` (web `AttachedPortraitResponse`, `PhotoUploadModal`, `GalleryUploadModal`). The helper answers `{ status: 'applied', ...ids }`.
  - create-person stamps the direct write's provenance on **`created_by`** (the person for a session, the token for a token; `apply` builds the frontmatter from `created_by`). The helper builds the payload with `directExecutionProvenance` (the envelope, e.g. the `human-ui` shim) and adds `proposed_by` — through the helper unchanged, a session's new person would be created by "agent human-ui". attach-portrait stamps `proposed_by` (as the helper does).
  - Commit summary: create-person `display_name`; attach-portrait the attachment id; the helper `op.targetEntity(parsed) ?? opName` (create_person → null → "create_person"; attach → person id).
- **Dead code (grep over `packages/*/src`, `scripts`, `docker`, e2e; web via an import scan).** Core: `clearBatches` (index-db/batches.ts:171), `getAlbumRow` / `getPhotoRow` (index-db/photos.ts:37,51), `countOpenTodos` (index-db/todos.ts:60) — exported through `index-db/index.ts`, no caller, no test; `readLevel` (access/principal.ts:43) — not even re-exported. Server: `SERVER_VERSION` (index.ts:32), `mintRequestId` (write-route-helper.ts:223), `UPLOAD_ATTACHMENT_MAX_BYTES` (app.ts:67, `@deprecated` alias) — no user. Web (1,336 lines, nothing in the app imports them; only their own tests): listed in Scope.

## Acceptance Criteria

1. **One direct-write path (#10).** `POST /api/create_person` and `POST /api/attach_portrait_to_person` are registered through `registerWriteRoute(app, ctx, registry, name, { allowDirect: true, direct: … })`; no route file outside `write-route-helper.ts` calls `withTransaction`, `directReplay`, `oneDirectCallAtATime` or `stageOperation` for a registry operation's write. The hand-written copies are deleted.
2. **Same answers (behaviour kept).** create-person direct: `{ person_id, status: 'created' }`, the person's `created_by` is the person (session/local) or the token's agent provenance + user (token with `approve`), never the `human-ui` shim; attach-portrait direct: `{ status: 'attached' }`, `updated_by` unchanged; commit summaries as today. Staged answers, `x-replayed`, `detail` for a staged token/workspace call (35.2/35.3), the 35.4 ledger (replay of the first answer incl. the original `person_id`, `request_id_reused`, `request_mode_changed`, another principal) and 35.6 redaction unchanged. Proven by the existing route, token, workspace, ledger and redaction tests, unchanged.
3. **The recorded drift is closed.** Both routes now run `validateAsync` / `existing` when the operation defines them, refuse a malformed `_batch_id` like every other write route, and pass `humanShim` for a session's staged call (a person's create-person on a branch is recorded as the person). New tests for the branch `humanShim` case on create-person and for a bad `_batch_id` on a direct call.
4. **Dead code out.** The core, server and web items in Scope are deleted with their tests; nothing else references them (TypeScript build + grep incl. scripts and tests); a second import scan of `packages/web/src` finds no newly orphaned files (or they are deleted too). `packages/core/src/git` untouched.
5. **No surface change.** `permissions.ts`, `auth/local-mode-routes.txt`, the MCP tool pins and the 35.3 policy tables (`HTTP_WRITE_POLICY`, `MCP_WRITE_POLICY`) unchanged; the routes keep `config.allowDirect: true`.
6. **Verification.** `pnpm -s build`, `pnpm -s typecheck` (exit 0), `pnpm lint` (0 errors), full Vitest, full Playwright on `E2E_PORT=3996`.

## Tasks / Subtasks

- [x] T1 `WriteRouteOptions.direct` (AC1, AC2): optional `{ provenanceField?: 'proposed_by' | 'created_by'; summary?(payload); answer?(payload) }`, defaults = today's helper behaviour (`proposed_by`, `targetEntity ?? opName`, `{ status: 'applied', ...ids }`). The answer is computed once and stored in the ledger as today.
- [x] T2 `routes/create-person.ts` and `routes/attach-portrait-to-person.ts` become thin `registerWriteRoute` calls (keep the register function names and the doc comment on why the route is direct); `register.ts` unchanged or simplified.
- [x] T3 Tests (AC3): branch staged create-person by a session → `human` provenance; direct call with a malformed `_batch_id` → 400; keep every existing test green untouched.
- [x] T4 Core dead exports (AC4): remove `clearBatches`, `getAlbumRow`, `getPhotoRow`, `countOpenTodos`, `readLevel` and their re-exports; rebuild core.
- [x] T5 Server dead code (AC4): `SERVER_VERSION`, `mintRequestId` (+ `newRequestId` import if unused), `UPLOAD_ATTACHMENT_MAX_BYTES`.
- [x] T6 Web dead files (AC4): delete the listed files and tests; trim `placeholders.test.tsx` to the two re-export checks; second import scan; delete newly orphaned files (and `api/` functions only they used).
- [x] T7 Verify (AC5, AC6).

### Review Findings

Code review 2027-01-01 (Blind Hunter 11, Edge Case Hunter 4, Acceptance Auditor 4; 19 raw findings, deduplicated to 16): 5 patches applied, 4 deferred, 7 dismissed. Would-be decisions resolved by the binding priorities (no change for existing clients): the branch `created_by` fix is limited to create_person (its AC3) instead of every `created_by` operation; web code comments are left to 35.13/35.18 (lane B works there).

- [x] [Review][Patch] A session's staged create_person on a branch still wrote `created_by`/`updated_by: agent human-ui` into the person file; only the commit trailer said human (AC3) [packages/server/src/operations/apply-on-branch.ts, execute.ts, routes/write-route-helper.ts] — `DirectWriteShape.provenanceField` now also reaches `applyOnBranch` (`humanProvenanceField`), so create_person stamps the person on `created_by` there too (no `proposed_by`); the 35.10 branch test reads both files (person: human, agent: claude-test). Red without the fix.
- [x] [Review][Patch] The routes' `summary`/`answer` read payload fields by string key (`String(payload['portrait_attachment_id'])`), unchecked by the compiler, and the portrait route's direct shape had no test [routes/create-person.ts, routes/attach-portrait-to-person.ts] — typed through `CreatePersonPayload` / `AttachPortraitToPersonPayload`; new portrait test pins exactly `{status:'attached'}`, the commit summary (attachment id, `provenance: human`), `updated_by: human`, and the ledger replay (`x-replayed`, same answer).
- [x] [Review][Patch] The portrait route comment said GalleryUploadModal uses the direct path; it sends no `direct_execute` (staged) [routes/attach-portrait-to-person.ts] — comment names PhotoUploadModal only. Comment-only.
- [x] [Review][Patch] Server comments still described the deleted hand-written direct route (`CreatePersonPayload.created_by`, `AttachPortraitToPersonPayload.proposed_by`) [operations/create-person.ts, operations/attach-portrait-to-person.ts] — reworded for the one path; `DirectWriteShape` docs note the branch use and the `existing` caveat. Comment-only.
- [x] [Review][Patch] Docs named removed code: identity-access-spec §6.7 listed the two routes beside `registerWriteRoute`, §3 sketched `readLevel`; component-naming.md had rows for EvidenceClaim/FactsPanel/ReasoningEditor [docs/design/identity-access-spec.md, docs/ui/component-naming.md] — updated. Docs-only.
- [x] [Review][Defer] `existing` short-circuit on a direct call bypasses `direct.answer` and the ledger (latent: neither operation defines `existing`/`validateAsync`) — deferred-work.
- [x] [Review][Defer] A valid `_batch_id` on a direct call is checked, then ignored (not counted, no batch in the commit) — pre-existing for every `allowDirect` route; deferred-work.
- [x] [Review][Defer] Other `created_by` operations (create_source, create_note, …) by a session on a branch still record `created_by: agent human-ui` — pre-existing since 29.5; changing them alters existing branch writes; deferred-work.
- [x] [Review][Defer] Web code comments and `PLAN.md` still name deleted components — comment-only, lane B reshapes `packages/web`; deferred-work (35.13/35.18).
- Dismissed (7): branch-forced direct call answers `{status:'applied', branch}` (identical before: same `writeModeOf`, same `applyOnBranch`); replay of a direct create_person returning a new `person_id` (the helper's `result.replayed` branch answers the ledger's stored answer; existing H7 test green); fingerprint drift across the upgrade (same stripped keys `_batch_id`, `_provenance`, `direct_execute`); `buildPayload` extras on the person (it sets only `created_by`/`created_at`, same as the old hand-built payload); `clearBatches` used by rebuild (no caller before the change, rebuild never cleared batches through it); `SERVER_VERSION` / `UPLOAD_ATTACHMENT_MAX_BYTES` read by scripts (grep over packages, scripts, docker, `.github`, docs: none); deleted web routes referenced lazily (grep: none; Vite build green).

## Dev Notes

### Shape of the change

```ts
// write-route-helper.ts
export interface DirectWriteShape {
  /** The payload field the direct write's provenance is stamped on (default proposed_by). */
  provenanceField?: 'proposed_by' | 'created_by';
  /** The commit summary (default: the operation's target entity, else its name). */
  summary?: (payload: Record<string, unknown>) => string;
  /** The answer (default `{ status: 'applied', ...ids }`). */
  answer?: (payload: Record<string, unknown>) => Record<string, unknown>;
}
```

create-person: `{ provenanceField: 'created_by', summary: p => p.display_name, answer: p => ({ person_id: p.person_id, status: 'created' }) }`.
attach-portrait: `{ summary: p => p.portrait_attachment_id, answer: () => ({ status: 'attached' }) }`.

The payload for create-person stays identical: `buildPayload` mints `person_id` (`newPersonId()`), copies the optional fields, `created_at: ctx.now()`; only `created_by` is replaced by `directWriteProvenance(principal, envelope)`, and no `proposed_by` is added (the old route added none). The mint runs inside the one-call-at-a-time lock and after the ledger check, so a retry still answers the first `person_id` (review H7 / 35.4).

### Must be preserved

- `config: { allowDirect: true }` on both routes (the app.ts wrapper's branch-write policy keys on it; 35.3 tables list both routes).
- `ledgerPrincipalOf(request.principal)` vs the helper's `ledgerPrincipalOf(principal ?? LOCAL_PRINCIPAL)`: both give `'local'` for no principal — same key. `directWriteProvenance(undefined)` = `actingHumanProvenance()` either way.
- Error detail wording: a failed direct transaction answered `create_person.direct_execute: …` / `attach_portrait_to_person.direct_execute: …`; the helper answers `<op>: …`. No test or client reads the prefix (grep); recorded as the only wording change.

### Lanes

Lane B (35.13) works in `packages/web` (shared dialogs, `relativeTime`, moving components to `ui/`). The web deletions here are whole files nothing imports; a modify/delete conflict on merge resolves as "delete". Lane C (35.11) owns `packages/core/src/git`; nothing there changes.

### Testing

Route tests: `routes/create-person.test.ts`, `routes/attach-portrait-to-person.test.ts`, `auth/tokens.test.ts` (35.2 token rule incl. portrait), `routes/workspaces.test.ts` (35.3), `routes/branch-work.test.ts`, ledger tests from 35.4, `log-redaction.test.ts` (35.6), `server.integration.test.ts` (MCP pins), `auth/permissions.test.ts`, `auth/local-mode-routes.txt`. Web: `AddRelativeModal.test.tsx`, `PhotoUploadModal.test.tsx`, `api/entities.test.ts`.

### References

- `_bmad-output/planning-artifacts/epics.md` — Story 35.10
- `_bmad-output/implementation-artifacts/architecture-review-2027-01-01.md` — Top 10 #10, #2, #3; "Direct-write logic exists three times"
- `_bmad-output/implementation-artifacts/35-2-token-direct-write-policy.md` (humanShim deferral), `35-3-one-branch-write-policy.md`, `35-4-git-ref-and-ledger-races.md` (deviation c), `35-6-log-and-error-redaction.md`
- CLAUDE.md "How changes are made" (writes go through the operations registry)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-dev-story, lane worktree ~/src/am-lane-a.

### Debug Log References

- Red check: with the old `create-person.ts` / `write-route-helper.ts` restored (git stash), the two new tests fail (bad `_batch_id` on a direct call answered 200; a session's create_person on a branch recorded `provenance: agent:human-ui`); green after the change.
- Web orphan scan: an import graph from `src/main.tsx` built with `ts.preProcessFile` (throwaway script outside the repo); after the first deletions it found `EvidenceClaim`, `ReasoningEditor`, `use-update-conclusion` (only `FactsPanel` used them) and `GlobalSearchBar` + the `features/search/index.ts` barrel (unreachable already at 42247f4); after the second pass it finds none. `updateSourceMetadata` / `UpdateSourceMetadataArgs` / `SourceMetadataPatch` in `api/entities.ts` lost their only user and went too.

### Completion Notes List

- **Unified (AC1, AC2).** `WriteRouteOptions.direct` (`DirectWriteShape`: `provenanceField`, `summary`, `answer`) is the only addition to `registerWriteRoute`; defaults keep every other route byte-for-byte. `routes/create-person.ts` (211 → 32 lines) and `routes/attach-portrait-to-person.ts` (206 → 28 lines) are now `registerWriteRoute(..., { allowDirect: true, direct })` calls. create-person: `created_by` = `directWriteProvenance` (person / token), no `proposed_by`, summary = display name, answer `{ person_id, status: 'created' }`; attach-portrait: `proposed_by` (default), summary = attachment id, answer `{ status: 'attached' }`. The answer is what the 35.4 ledger stores and replays, so a retry still gets the first `person_id`.
- **Behaviour changes (intended, the recorded drift, AC3):** (1) a person's *staged* create-person / attach-portrait on a branch now passes `humanShim`, so the web's write there is recorded as the person (was "agent human-ui"; 35.2 deferral); (2) a malformed `_batch_id` on a direct call is refused with 400 like every other write route (was ignored; the web never sends one); (3) `validateAsync` / `existing` now run on these routes — neither operation defines them, so nothing answers differently today; (4) the 400 detail of a failed direct transaction reads `create_person: …` instead of `create_person.direct_execute: …` (no test or client reads the prefix). Nothing else: 35.2 token rule, 35.3 policy (`config.allowDirect` kept, tables untouched), 35.4 ledger/replay and 35.6 redaction tests pass unchanged.
- **Deleted.** Core: `clearBatches`, `getAlbumRow`, `getPhotoRow`, `countOpenTodos`, `readLevel`. Server: `SERVER_VERSION`, `mintRequestId`, `UPLOAD_ATTACHMENT_MAX_BYTES`. Web: 26 files (13 modules + 10 tests of them + 3 placeholder routes; see File List), `updateSourceMetadata` api fn; `placeholders.test.tsx` keeps its two re-export checks.
- **Not done, recorded:** `packages/core/src/git` dead items (`changesAhead`, `gitRevert`/`gitResetHard` test-only, `BRANCH_OPERATION`) left for 35.11 (lane C owns that folder); `POST /api/get_staged_write` (deferred D1) kept — a read route, removing it would change the route surface and pins; `extractionStart` verified not dead; stale mentions of the deleted components in `docs/ui/component-naming.md`, `docs/design/identity-access-spec.md` (`readLevel` sketch), `docs/design/rootline-app/PLAN.md` and a few historical code comments (`PersonView.tsx`, `ConflictPair.tsx`, `PendingReviewChip.tsx`, `format-precise-date.ts`, `ArtifactMetadataEditor.tsx`) left for 35.18 (docs) / 35.11 (comment archaeology).
- **Lanes:** `packages/web` touched only by whole-file deletions plus one block in `api/entities.ts` and `routes/placeholders.test.tsx` (story scope says "dead code in web"); a modify/delete conflict with lane B resolves as delete. `packages/core/src/git` untouched.
- **Surface:** `permissions.ts`, `auth/local-mode-routes.txt`, MCP pins, `HTTP_WRITE_POLICY` / `MCP_WRITE_POLICY` unchanged. No new dependency.
- **Verification (worktree, Node 24):** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors, 4 warnings (pre-existing `no-console` in `scripts/`); `npx vitest --run --maxWorkers=2` 480 files passed / 2 skipped, 4,510 tests passed / 38 skipped; Playwright `E2E_PORT=3996` 193 passed, 3 skipped, 0 failed (no flakes this run).
- **Code review 2027-01-01:** 5 patches (see Review Findings): create_person's `created_by` is the person on a branch too (`humanProvenanceField` threaded from `DirectWriteShape.provenanceField` through `stageOperation` to `applyOnBranch`; only create_person, other `created_by` operations deferred); typed `summary`/`answer` accessors + a portrait direct-shape test (answer, summary, `updated_by`, replay); stale route/operation comments; identity-access-spec §3/§6.7 and component-naming.md. Re-verification (worktree, Node 24): `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors, 4 warnings (pre-existing `no-console` in `scripts/`); `npx vitest --run --maxWorkers=2` 479 files passed / 2 skipped, 4,510 tests passed / 38 skipped, 1 failed = the known blob-maintenance timing flake ("the delete waits for an upload holding the gate"), which passes alone (18/18); Playwright `E2E_PORT=3996` 193 passed, 3 skipped, 0 failed.
- Sprint status went backlog → in-progress directly (the story file recorded ready-for-dev in between), then review.

### File List

Modified:
- packages/server/src/routes/write-route-helper.ts
- packages/server/src/routes/create-person.ts
- packages/server/src/routes/attach-portrait-to-person.ts
- packages/server/src/routes/register.ts
- packages/server/src/routes/create-person.test.ts
- packages/server/src/routes/branch-work.test.ts
- packages/server/src/app.ts
- packages/server/src/index.ts
- packages/core/src/access/principal.ts
- packages/core/src/index-db/batches.ts
- packages/core/src/index-db/index.ts
- packages/core/src/index-db/photos.ts
- packages/core/src/index-db/todos.ts
- packages/web/src/api/entities.ts
- packages/web/src/routes/placeholders.test.tsx
- packages/server/src/operations/apply-on-branch.ts (code review)
- packages/server/src/operations/execute.ts (code review)
- packages/server/src/operations/create-person.ts (code review, comment)
- packages/server/src/operations/attach-portrait-to-person.ts (code review, comment)
- packages/server/src/routes/attach-portrait-to-person.test.ts (code review)
- docs/design/identity-access-spec.md (code review)
- docs/ui/component-naming.md (code review)
- _bmad-output/implementation-artifacts/deferred-work.md (code review)

Deleted:
- packages/web/src/features/disambiguation/PersonDisambiguationLink.tsx
- packages/web/src/features/person/EvidenceClaim.tsx, EvidenceClaim.test.tsx
- packages/web/src/features/person/FactsPanel.tsx, FactsPanel.test.tsx
- packages/web/src/features/person/ReasoningEditor.tsx, ReasoningEditor.test.tsx
- packages/web/src/features/person/use-update-conclusion.ts, use-update-conclusion.test.tsx
- packages/web/src/features/place/resolve-place-name-at.ts, resolve-place-name-at.test.ts
- packages/web/src/features/search/GlobalSearchBar.tsx, GlobalSearchBar.test.tsx, index.ts
- packages/web/src/features/source/AttachmentEditor.tsx, AttachmentEditor.test.tsx
- packages/web/src/features/source/RegionList.tsx
- packages/web/src/features/source/SourceMetadataEditor.tsx, SourceMetadataEditor.test.tsx
- packages/web/src/features/source/use-create-evidence.ts, use-create-evidence.test.tsx
- packages/web/src/features/source/use-update-source-metadata.ts, use-update-source-metadata.test.tsx
- packages/web/src/routes/backup.tsx, import.tsx, import-reports-detail.tsx

Added:
- _bmad-output/implementation-artifacts/35-10-one-direct-write-path-dead-code.md

## Change Log

- 2027-01-01: story created (ready-for-dev).
- 2027-01-01: status review.
- 2027-01-01: implemented — create_person and attach_portrait_to_person on `registerWriteRoute` (`direct` shape option); dead code deleted in core (5 exports), server (3) and web (26 files); 2 new server tests. Diff: server +96/−409, core +1/−27, web +3/−3,253.
- 2027-01-01: Code review: 5 patches applied, 4 deferred, 7 dismissed. Status → done.
