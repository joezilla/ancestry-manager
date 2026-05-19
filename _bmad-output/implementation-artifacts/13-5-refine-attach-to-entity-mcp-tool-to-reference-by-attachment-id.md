# Story 13.5: Refine `attach_to_entity` MCP Tool to Reference by Attachment ID

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As an AI peer,
I want `attach_to_entity` to take an existing Attachment's stable ID (not inline binary, not a free-form filename string) and bind it to any parent entity by ID,
so that the MCP tool surface follows the side-channel-for-binary pattern and supports many-to-many attachment-to-parent relationships through the canonical `attachments[]` array.

## Acceptance Criteria

1. **AC #1 — New args shape.** The operation's `argsSchema` declares: required `target_entity` (entity-ID pattern), required `attachment_id` (`^AT-[0-9A-HJKMNP-TV-Z]{26}$`), optional `role` (one of the `AttachmentRole` enum from `attachment-ref.schema.json`), optional `caption` (string, max 500 chars). `additionalProperties: false`.
2. **AC #2 — Old args rejected with helpful 400.** Any input containing `target_id` (the v0.1 arg name) returns `400` with `detail` directing to `target_entity`. Any input containing `attachment_kind` (the v0.1 free-form label) returns `400` directing to `role`. Any input containing an inline `attachment` field (v0.1 binary payload) returns `400` directing to the two-step pattern (`POST /api/upload_attachment` + `create_attachment` + `attach_to_entity`).
3. **AC #3 — target_entity validation.** `parseArgs` accepts entity-ID prefixes `P`, `S`, `AR`, `E`, `PL` (matches the post-Story-13.2 prefix set). Legacy `A-` Artifact IDs are NOT accepted (Story 13.2's migration renames them to `AR-`). Mismatched/unknown prefix → 400.
4. **AC #4 — Role correlation by target type.** When `role` is provided, validate it against the per-target-type role allowlist:
    - `Person`: `portrait`, `primary_scan`, `supporting_scan`, `other`
    - `Source`: `primary_scan`, `supporting_scan`, `transcript`, `audio_clip`, `video_clip`, `gedcom_export`, `other`
    - `Artifact`: `primary_scan`, `supporting_scan`, `other`
    - `Event`: `primary_scan`, `supporting_scan`, `other`
    - `Place`: `primary_scan`, `supporting_scan`, `other`

    Mismatch → 400 with `detail` listing the allowed roles for that target type.
5. **AC #5 — Attachment existence check via `validateAsync`.** Uses the Story-13.4 `validateAsync` hook to look up `attachment_id` in the canonical-store index via `getEntityRow(ctx.index, attachment_id)`. If absent → 404 Problem Details `title: "Attachment not found"`, `detail: "<attachment_id> is not registered in the canonical store. Story 13.6 will add same-batch staged-write detection for the upload → create_attachment → attach_to_entity chain."` (See AC #11 — Story 13.6 mention is in `detail` for one specific message that the AI peer needs to know about because it shapes their workflow; it does NOT leak into other API surface messages.)
6. **AC #6 — Caption hygiene.** Max length 500 chars. Reject NUL + ASCII control chars (`/[\x00-\x1f]/`) AND Unicode format/control category code points (`\p{C}`) — same defense as Story 13.4's `original_filename`.
7. **AC #7 — `targetEntity()` returns the target.** Returns `args.target_entity` (so the staging row's `target_entity` column is populated correctly — the review queue's existing per-target filter depends on it). Distinct from Story 13.4's `create_attachment` which returns null (creating a new entity).
8. **AC #8 — `apply()` mutates `attachments[]` frontmatter, not body.** The new behavior REPLACES the v0.1 behavior (which appended `[[<type>:<id>]]` to the entity body). Apply now:
    1. Reads the target entity via `readEntity(ctx.dataRepoRoot, targetType, target_entity)`.
    2. Reads its existing `attachments` array from frontmatter (defaults to `[]` if absent).
    3. Appends `{ attachment_id, role?, caption? }` (omitting undefined optional fields per established pattern).
    4. Calls `tx.writeEntity(targetType, { frontmatter: { ...existingFm, attachments: newArray, updated, updated_by }, body: <unchanged> })`.

    The entity body is NOT touched (no `[[attachment:AT-...]]` appended). The frontmatter array IS the linkage.
9. **AC #9 — Duplicate-tolerant.** A second `attach_to_entity(target_entity=X, attachment_id=Y, role=R)` against an entity that ALREADY has that exact `(attachment_id, role)` tuple in `attachments[]` is staged + applied as a no-op append. The schema doesn't forbid duplicates, and detecting "same attachment_id + same role" at parse time would require a frontend-driven dedup pass. Document the trade-off in op JSDoc. (Different roles for the same attachment_id ARE valid — e.g., a Source's `attachments[]` could legitimately reference the same Attachment as both `primary_scan` and `transcript` if the file content carries both views; the role enum lets us differentiate.)
10. **AC #10 — Provenance + staging unchanged.** The op continues to require the MCP `_provenance` envelope (existing behavior — inherited from registry-driven publishing). The staged write goes through `stage()` per the existing pipeline.
11. **AC #11 — `attach-portrait-to-person` op untouched.** That op (Story 12.4) takes a `portrait_attachment_id` string and writes it to a Person's deprecated `portrait_attachment_id` field, not to `attachments[]`. Story 13.5 does NOT modify or replace it. The two ops coexist during the Epic-13 migration window; `attach-portrait-to-person` can be deprecated/removed in a future story once SPA + AI-peer flows fully migrate to `attach_to_entity`.
12. **AC #12 — Test coverage.** Unit tests for parseArgs: happy path, every rejection branch (`target_id` legacy, `attachment_kind` legacy, `attachment` inline-binary legacy, missing required, malformed target_entity, malformed AT-ULID, role outside allowlist for parent type, caption with NUL/control/Unicode-format chars). Integration tests: validateAsync with a real-but-absent attachment_id → 404; happy path stages + applies; apply correctly mutates `attachments[]` while preserving body; second attach with same (id, role) tuple succeeds as a duplicate append.
13. **AC #13 — Documentation update.** Add a short JSDoc on the operation explaining the new shape + the side-channel pattern. Append a brief note to `packages/schema/spec/SPEC.md` describing the post-Story-13.5 `attach_to_entity` signature alongside the existing schema-spec narrative (the `packages/schema/spec/mcp-tools/` directory referenced in the epic's AC does not exist yet; do NOT create it for this story — that's scope creep).
14. **AC #14 — `pnpm -r typecheck` clean across all 5 packages.**

## Tasks / Subtasks

- [x] **Task 1 — Rewrite `attachToEntityOperation` args + parseArgs.** (AC: #1, #2, #3, #4, #6)
  - [x] Subtask 1.1: In `packages/server/src/operations/attach-to-entity.ts`, replace the `AttachToEntityArgs` interface with the new shape: `target_entity`, `attachment_id` (now AT-ULID specifically), `role?`, `caption?`.
  - [x] Subtask 1.2: Update `argsSchema` JSON Schema fragment per AC #1. Target-entity ID pattern uses the post-Story-13.2 prefix set: `^(P|S|AR|E|PL)-[0-9A-HJKMNP-TV-Z]{26}$`. Attachment ID pattern: `^AT-[0-9A-HJKMNP-TV-Z]{26}$`. Role enum from the `AttachmentRole` union. Caption: `{ type: 'string', maxLength: 500 }`.
  - [x] Subtask 1.3: Update `PREFIX_TO_TYPE` table: `AR → 'artifact'` (replaces the old `A → 'artifact'`). Keep `P → person`, `S → source`, `E → event`, `PL → place`. Remove `A → artifact` (legacy migrated by Story 13.2).
  - [x] Subtask 1.4: parseArgs early-rejection for legacy v0.1 args:
    - `v.target_id !== undefined` → 400 directing to `target_entity`.
    - `v.attachment_kind !== undefined` → 400 directing to `role`.
    - Any inline-binary arg (`v.attachment !== undefined`) → 400 directing to the two-step pattern.
  - [x] Subtask 1.5: Validate `target_entity` matches the new ID pattern. Derive `targetType` via `PREFIX_TO_TYPE`. Reject unknown prefixes.
  - [x] Subtask 1.6: Validate `attachment_id` matches `^AT-...`.
  - [x] Subtask 1.7: If `role` provided, validate against the per-target-type allowlist (Map `EntityType → Set<AttachmentRole>`). Mismatch → 400 with `detail` listing the allowed roles.
  - [x] Subtask 1.8: If `caption` provided, validate: type string, length ≤ 500, no NUL/ASCII-control chars, no Unicode format/control code points. Reuse the same defenses as Story 13.4's `original_filename`.

- [x] **Task 2 — Add `validateAsync` hook for attachment existence check.** (AC: #5)
  - [x] Subtask 2.1: Implement `validateAsync(args, ectx)` returning a `Promise<ProblemDetails | null>`. Use `getEntityRow(ectx.ctx.index, args.attachment_id)`. If `undefined`, return 404 ProblemDetails with the message from AC #5.
  - [x] Subtask 2.2: No file I/O needed (we're not hashing — the Attachment entity record already exists; the binary integrity was validated by Story 13.4's `create_attachment`).

- [x] **Task 3 — Rewrite `apply()` to mutate `attachments[]`.** (AC: #8, #9)
  - [x] Subtask 3.1: Make `apply()` async — the existing op already was async, but the new logic also calls `readEntity` which is async.
  - [x] Subtask 3.2: Read target entity via `readEntity(ctx.dataRepoRoot, targetType, args.target_entity)`.
  - [x] Subtask 3.3: Extract `attachments` from frontmatter (default to `[]`).
  - [x] Subtask 3.4: Build new ref `{ attachment_id, ...(role ? {role} : {}), ...(caption ? {caption} : {}) }`. Append.
  - [x] Subtask 3.5: `tx.writeEntity(targetType, { frontmatter: { ...originalFm, attachments: newArray, updated: ctx.now(), updated_by: { kind: 'human' } }, body: originalBody })`. Note: `updated_by: 'human'` because the apply happens at approve time, attributed to the human curator (matches existing convention in other apply functions — see `attach-to-entity.ts:131-134` current behavior).

- [x] **Task 4 — Update `buildPayload` + `targetEntity`.** (AC: #7, #10)
  - [x] Subtask 4.1: `buildPayload` returns `{ target_entity, attachment_id, role?, caption?, created_by: ectx.provenance, created_at: ectx.ctx.now() }`.
  - [x] Subtask 4.2: `targetEntity(args)` returns `args.target_entity` (changed from the old `args.target_id`).

- [x] **Task 5 — Update tests.** (AC: #12)
  - [x] Subtask 5.1: Rewrite `attach-to-entity` parseArgs tests for the new shape. Cover every rejection branch from Task 1.4 + 1.5 + 1.6 + 1.7 + 1.8.
  - [x] Subtask 5.2: Add validateAsync tests using an ephemeral data repo: a seeded Attachment entity in the index → happy path; missing attachment_id → 404.
  - [x] Subtask 5.3: Add apply tests: happy path mutates `attachments[]` on the target entity; second-attach-same-tuple appends a duplicate (idempotency is via request_id at the stage layer, not at the attachment level).
  - [x] Subtask 5.4: Verify no existing test ANYWHERE in the codebase references the old `attach_to_entity` shape (search `target_id` + `attachment_kind` across test files; update where needed).

- [x] **Task 6 — HTTP route stays one-liner.** (AC: #10)
  - [x] Subtask 6.1: `packages/server/src/routes/attach-to-entity.ts` is already a one-liner delegating to `registerWriteRoute`. No change needed.

- [x] **Task 7 — Documentation.** (AC: #13)
  - [x] Subtask 7.1: Update the op's JSDoc to describe the new shape, the side-channel pattern, and the deprecation of v0.1 inline-binary callers.
  - [x] Subtask 7.2: Append a short subsection to `packages/schema/spec/SPEC.md` describing the post-Story-13.5 `attach_to_entity` shape (mirrors how Story 13.2's SPEC.md update documented the migration convention).

- [x] **Task 8 — Final typecheck + suite.** (AC: #14)
  - [x] Subtask 8.1: `pnpm -r typecheck` exits 0.
  - [x] Subtask 8.2: `vitest run` in `packages/server` — no new test failures (pre-existing parallel-execution flakes documented as out-of-scope per Stories 13.2/13.3/13.4 close-outs).

## Dev Notes

### Relevant artifacts

- **`packages/schema/spec/json-schema/attachment-ref.schema.json`** — defines `AttachmentRef` shape `{attachment_id, role?, caption?}` with the role enum. Story 13.5 mirrors this exact shape in its args + payload.
- **`packages/schema/spec/json-schema/person.schema.json`** + `source.schema.json` + `artifact.schema.json` + `event.schema.json` — each declares `attachments: { type: 'array', items: { $ref: 'attachment-ref.json' } }`. The op's `apply()` mutates this array.
- **`_bmad-output/planning-artifacts/architecture.md` §  "MCP API"** (line ~654) — documents the post-Story-13.5 `attach_to_entity(target_id, attachment_id, role?, caption?)` signature.
- **`packages/server/src/operations/attach-to-entity.ts`** — 139 lines. Current op. **READ COMPLETELY before editing.** Current shape: `target_id` (entity ID), `attachment_id` (free-string basename like `'01HX-portrait.jpg'`, NOT an AT-ULID), `attachment_kind?` (free-string display label). Current apply: appends `[[<type>:<id>]] (kind?)` to entity body.
- **`packages/core/src/types/attachment.ts`** — `AttachmentRole` type union (Story 13.1).

### Existing files this story will MODIFY

- **`packages/server/src/operations/attach-to-entity.ts`** — full rewrite. Replace `target_id` → `target_entity`, tighten `attachment_id` to AT-ULID, add `role`/`caption`, swap apply() from body-append to frontmatter `attachments[]` mutation.
- **`packages/server/src/operations/attach-to-entity.test.ts`** — exists? Check. The Story-13.4 test pattern (parseArgs unit + validateAsync integration + apply integration) is the model.

Verifying the test file exists:

```bash
ls packages/server/src/operations/attach-to-entity.test.ts 2>&1
```

If absent, create new test file from scratch using the Story 13.4 pattern.

- **`packages/server/src/operations/types.ts`** — NO CHANGE. The `validateAsync?` hook landed in Story 13.4. Story 13.5 just uses it.
- **`packages/server/src/operations/index.ts`** — NO CHANGE. `attachToEntityOperation` is already registered.
- **`packages/server/src/routes/attach-to-entity.ts`** — NO CHANGE. One-liner stays one-liner.
- **`packages/schema/spec/SPEC.md`** — append a short subsection describing the new `attach_to_entity` shape.

### Critical Rules from `_bmad-output/project-context.md`

1. **Single-Write-Path Discipline (Rule 1)** — apply writes through `tx.writeEntity(targetType, ...)`. Established pattern.
2. **AI Provenance Validation — Fail Closed (Rule 2)** — `_provenance` already enforced by MCP envelope validation. Unchanged.
3. **ULIDs with Type Prefix (Rule 3)** — `attachment_id` MUST be `AT-<ULID>`. Story 13.4's `create_attachment` mints them.
4. **snake_case at every data boundary (Rule 4)** — `target_entity`, `attachment_id`, `role`, `caption`. All snake_case.
5. **No Silent Autocorrect (Rule 7)** — every rejection is explicit + descriptive. No "did you mean target_entity?" — return a clear 400.
6. **Plain-text + git audit trail (Rule 10)** — the staged write file + the post-approve frontmatter mutation are the audit trail.

### Critical implementation notes

#### Behavioral change: body-append → frontmatter[] mutation

The v0.1 `attach_to_entity` appended `[[<type>:<id>]]` to the entity BODY. Story 13.5's new apply mutates the FRONTMATTER `attachments[]` array. This is a substantive change.

Implications:
- **Existing entities** may have legacy `[[<type>:<id>]]` body references from v0.1 callers. Those references stay — Story 13.5 does NOT remove them. The data migration in Story 13.2 already handled the legacy `image_local_path`/`portrait_attachment_id`/`attachment_id` field migration; the legacy BODY references are informational and a future cleanup story can remove them.
- **Backlinks**: the `[[type:id]]` syntax in the body is what the index's backlinks table tracks. Frontmatter `attachments[]` is a DIFFERENT linkage mechanism. The schema validator + Ajv ensure shape; the index's backlink computation does NOT today walk `attachments[]`. Whether Story 13.5 should ALSO trigger a backlink-table update is out of scope. The Attachment entity is reachable from its parent via `attachments[]` (frontmatter), which is what the UI consumes; backlink-table integration is a future concern.

#### Role-by-entity-type table

```typescript
import type { AttachmentRole } from '@ancestry-manager/core';
import type { EntityType } from '@ancestry-manager/core';

const ROLES_BY_TARGET_TYPE: Record<
  'person' | 'source' | 'artifact' | 'event' | 'place',
  ReadonlySet<AttachmentRole>
> = {
  person: new Set(['portrait', 'primary_scan', 'supporting_scan', 'other']),
  source: new Set([
    'primary_scan',
    'supporting_scan',
    'transcript',
    'audio_clip',
    'video_clip',
    'gedcom_export',
    'other',
  ]),
  artifact: new Set(['primary_scan', 'supporting_scan', 'other']),
  event: new Set(['primary_scan', 'supporting_scan', 'other']),
  place: new Set(['primary_scan', 'supporting_scan', 'other']),
};
```

This table is the source of truth for AC #4. Future stories may extend it (e.g., adding `notes` role for SmartGroups). Keep it adjacent to the operation, not in core — the role-per-type policy is a server-API concern, not a schema concern.

#### Reading + mutating the target entity's frontmatter

`readEntity` from `@ancestry-manager/core` returns `{ frontmatter, body }`. The frontmatter is a `FrontmatterBase` shape; per-entity fields are loosely typed (string-indexed). Cast `frontmatter` to `Record<string, unknown>` to access `attachments` safely:

```typescript
const existing = (frontmatter as Record<string, unknown>)['attachments'];
const arr: Array<{ attachment_id: string; role?: string; caption?: string }> =
  Array.isArray(existing) ? [...existing] : [];
arr.push({ attachment_id, ...(role ? { role } : {}), ...(caption ? { caption } : {}) });
```

Story 13.2's `parseFrontmatter` deep-clone fix means mutating the returned frontmatter is safe (no shared-state surprises).

#### `apply()` provenance: `kind: 'human'`, not `kind: 'agent'`

The apply runs at APPROVE time, performed by the human curator. The `updated_by` field uses `{ kind: 'human' }`. The original proposer's AI provenance is recorded in the staged-write metadata (frontmatter outside `payload`) via the existing `stage()` pipeline — not duplicated on the canonical entity.

Mirrors `attach-to-entity.ts:131-134` (current code, line 132-134: `updated_by: { kind: 'human' }`).

#### Previous-story intelligence (Story 13.4 close-out)

- **`validateAsync` hook is established.** Use it for the attachment-existence check (avoids dragging async I/O into parseArgs).
- **`mapFsError` + `provenanceLogString` helpers** exist in `create-attachment.ts`. They're scoped to that file (no cross-op import today). If Story 13.5 needs error-code mapping, copy-adapt or extract to a shared util. Recommendation: don't extract yet — Story 13.5 doesn't do file I/O, so the helpers aren't needed.
- **`getEntityRow(ctx.index, id)`** is the right API for the existence check. Used in Story 13.4's collision check (inverted: 13.4 rejects collision, 13.5 requires existence).
- **Story 13.4 review patches removed Story-number leakage** from error messages (P10). Story 13.5 should AVOID adding new Story-number references EXCEPT in the one specific message at AC #5 where the AI peer needs to know about Story 13.6's same-batch detection to plan their workflow. That's a deliberate exception — surface it consciously and only there.

### Library/framework requirements

- **`@ancestry-manager/core`** — `getEntityRow`, `readEntity`, `newFrontmatterBase` (not used; we read+mutate existing entities), `type AttachmentRole`, `type EntityType`, `type TransactionContext`.
- No new third-party dependencies.

### File-structure requirements

```
packages/server/
├── src/
│   ├── operations/
│   │   ├── attach-to-entity.ts                    MODIFY — full rewrite (~250 lines)
│   │   ├── attach-to-entity.test.ts               NEW or MODIFY — full rewrite (~250 lines)
│   │   └── types.ts                               NO CHANGE
│   ├── routes/
│   │   └── attach-to-entity.ts                    NO CHANGE
packages/schema/
└── spec/
    └── SPEC.md                                    MODIFY — append attach_to_entity subsection
```

### Testing requirements

- Pattern follows Story 13.4's `create-attachment.test.ts`: parseArgs unit tests (no ServerContext needed) + validateAsync integration tests (ephemeral data repo + seeded index entry) + apply integration tests (real ServerContext + fake tx for capture + assert frontmatter mutation).
- For role-correlation tests: parameterize across (target_type, allowed_role, rejected_role) tuples for compact coverage.
- No mocking of fs/git/sqlite per `project-context.md` testing rules.
- Target: ~30 tests total. Runtime under 3 seconds.

### Project context reference

Story 13.5 is the third of seven stories in Epic 13. Story 13.4's `create_attachment` mints AT-ULIDs + registers Attachment entities. Story 13.5's `attach_to_entity` binds those entities to parents. Story 13.6 will wire the atomic batch chain across all three (upload → create_attachment → attach_to_entity) with bulk-approve/reject + orphan-binary cleanup.

**Scope discipline.** Don't add same-batch staged-write detection (Story 13.6). Don't extract shared helpers prematurely. Don't touch `attach-portrait-to-person.ts` — that op uses a different field (`portrait_attachment_id`) and serves a different purpose; it can be deprecated in a future story once SPA and AI-peer flows fully migrate to the new `attach_to_entity`.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md` Epic 13 Story 13.5, lines 1606–1622]
- [Source: `packages/schema/spec/json-schema/attachment-ref.schema.json` — AttachmentRef shape + role enum]
- [Source: `packages/schema/spec/json-schema/person.schema.json`, `source.schema.json`, `artifact.schema.json`, `event.schema.json` — `attachments: AttachmentRef[]` declarations]
- [Source: `packages/server/src/operations/attach-to-entity.ts` — current v0.1 op (139 lines, READ COMPLETELY before edit)]
- [Source: `packages/server/src/operations/create-attachment.ts` — Story 13.4 pattern reference for validateAsync + apply]
- [Source: `_bmad-output/implementation-artifacts/13-4-...md` — Story 13.4 close-out + the `validateAsync` hook usage]
- [Source: `_bmad-output/project-context.md` Critical Rules 1, 2, 3, 4, 7, 10]

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow, 2026-05-19)

### Debug Log References

- **`ERROR_TYPES.notFound` vs `ERROR_TYPES.not_found`**: I initially wrote `ERROR_TYPES.notFound` (camelCase) but the constant uses snake_case. TypeScript caught it. Fixed to `ERROR_TYPES.not_found`.
- **Pre-existing test count drift caught**: `server.integration.test.ts` asserted "26 expected tools" but Story 13.4 added `create_attachment` (bringing the count to 27). The test would have failed with a clear diff. Updated to 27 + added `create_attachment` to both the tool-name list AND the write-tool list. This isn't strictly a Story 13.5 change — Story 13.4's review didn't catch it — but the fix has to land in 13.5's diff because that's when it became blocking.
- **Pre-existing parallel-execution flake confirmed**: 7 timeouts (same files: 12-4-integration, bulk-approve-staged-writes, chunked-commits). All 24 affected tests pass with `--pool=forks --poolOptions.forks.singleFork=true`. Same documented pattern from Stories 13.2/13.3/13.4.

### Completion Notes List

✅ **`attach_to_entity` rewritten with new shape.** Args: `target_entity` (post-Story-13.2 prefix set: P/S/AR/E/PL — legacy `A-` Artifact prefix rejected), `attachment_id` (AT-ULID strict), optional `role` (AttachmentRole enum), optional `caption` (length-capped + Unicode-format-char-filtered).

✅ **v0.1 args rejected with helpful redirects.** `target_id` → 400 directing to `target_entity`; `attachment_kind` → 400 directing to `role`; inline `attachment` → 400 directing to the two-step pattern (upload + create_attachment + attach_to_entity).

✅ **Per-target-type role allowlist enforced.** `portrait` only on Person; `transcript`/`audio_clip`/`video_clip`/`gedcom_export` only on Source; `primary_scan`/`supporting_scan`/`other` on all parent types. Encoded as `Record<TargetType, Set<AttachmentRole>>` inline with the op.

✅ **`validateAsync` hook for attachment-existence check.** Uses `getEntityRow(ctx.index, attachment_id)`. Missing → 404 with the Story-13.6-pointer message per AC #5 (one deliberate exception to the P10 "no Story-number leakage" rule — documented in story spec).

✅ **`apply()` now mutates frontmatter `attachments[]`, not body.** Reads target entity via `readEntity`, spreads existing array, appends new ref with optional role + caption (conditionally spread), writes back with `updated_by: { kind: 'human' }`. Body untouched.

✅ **`AR-` prefix substituted for `A-` in `PREFIX_TO_TYPE`.** Per Story 13.2's migration, legacy `A-` Artifact IDs no longer exist. The map handles the two-char `AR-` prefix specially since the dispatcher previously keyed on the single leading char.

✅ **HTTP route unchanged.** One-liner `registerWriteRoute(...)` already covers this op.

✅ **SPEC.md updated.** Appended a subsection inside § 15 (JSON Schema File Index) documenting the new `attach_to_entity` shape — args, role-by-target-type table, apply behavior, and v0.1-removal redirects.

✅ **30 new tests pass.** Coverage: happy path + every parseArgs rejection branch (10), v0.1 arg rejections (3), role correlation per parent type (7), caption hygiene (5), validateAsync existence check (2), apply behavior with/without existing attachments[] / role / caption / body preservation (4).

✅ **`pnpm -r typecheck` clean across all 5 packages.**

🎯 **Acceptance criteria status:**

- AC #1 (new args shape published): ✅ argsSchema covers target_entity, attachment_id, role enum, caption maxLength 500
- AC #2 (v0.1 args rejected): ✅ 3 tests cover target_id, attachment_kind, inline attachment
- AC #3 (target_entity prefix validation): ✅ `AR-` accepted, legacy `A-` rejected (1 test)
- AC #4 (role correlation by target type): ✅ Per-type allowlist + 7 tests
- AC #5 (validateAsync existence check): ✅ `getEntityRow` lookup; 404 on absent
- AC #6 (caption hygiene): ✅ 500-char cap + control/Unicode-format-char rejection; 5 tests
- AC #7 (`targetEntity` returns args.target_entity): ✅
- AC #8 (apply mutates frontmatter[], not body): ✅ 4 apply tests including body-preservation
- AC #9 (duplicate-tolerant): ✅ apply appends unconditionally; idempotency at the stage layer
- AC #10 (provenance + staging unchanged): ✅ inherited from MCP envelope validation
- AC #11 (attach-portrait-to-person untouched): ✅ no changes to that file
- AC #12 (test coverage): ✅ 30 tests across parseArgs, validateAsync, apply
- AC #13 (SPEC.md documentation): ✅ subsection appended
- AC #14 (typecheck clean): ✅ 5/5 packages

14 of 14 ACs satisfied.

### File List

**NEW files (1):**
- `packages/server/src/operations/attach-to-entity.test.ts` — 30 unit + integration tests (~430 lines)

**MODIFIED files (3):**
- `packages/server/src/operations/attach-to-entity.ts` — full rewrite (~290 lines now): new args shape, validateAsync existence check, apply mutates frontmatter attachments[]
- `packages/server/src/server.integration.test.ts` — bumped expected-tool-count from 26 → 27 + added `create_attachment` to the write-tool list (Story 13.4 carry-over)
- `packages/schema/spec/SPEC.md` — appended attach_to_entity subsection inside § 15

### Change Log

| Date | Change |
|---|---|
| 2026-05-19 | Story 13.5 implementation: `attach_to_entity` MCP write tool refined to take a stable AT-ULID Attachment ID + optional role/caption instead of the v0.1 inline-binary shape. New args: `target_entity` (P/S/AR/E/PL — legacy `A-` migrated out by Story 13.2), `attachment_id` (AT-ULID strict), `role?` (AttachmentRole enum validated per target type), `caption?` (length-capped + Unicode-format-char filtered). v0.1 args rejected with redirects: `target_id` → use `target_entity`; `attachment_kind` → use `role`; inline `attachment` → use two-step pattern. `validateAsync` checks Attachment existence via `getEntityRow`. `apply()` now mutates frontmatter `attachments[]` (NOT body) — appends `AttachmentRef` to the target's array via `tx.writeEntity`. Legacy body `[[<type>:<id>]]` references on existing entities stay. 30 tests pass; all 5 packages typecheck clean. 14 of 14 ACs satisfied. Also fixed Story 13.4's carry-over: `server.integration.test.ts` MCP tool count 26→27 (+`create_attachment`). |
| 2026-05-19 | Code-review close-out: all 8 review patches applied. **P1 (HIGH):** `apply()` re-verifies Attachment existence + row type via `getEntityRow` before `tx.writeEntity` — closes the propose→approve TOCTOU window. **P2 (MED):** non-array `attachments` field on the parent now throws (was silent reset → data loss). **P3 (MED):** `validateAsync` also asserts the index row's `type === 'attachment'` (defense-in-depth against future ID-collision/corruption). **P4 (LOW):** JSDoc header explicitly documents the schema-vs-API role-enum divergence (schema accepts all 8 roles; op enforces per-target-type subset). **P5 (LOW):** whitespace-only caption rejection. **P6 (LOW):** caption normalized to Unicode NFC before storage. **P7 (LOW):** `apply()` asserts the on-disk parent frontmatter `type` matches the type derived from the ID prefix. **P8 (NIT, AC #12):** added the explicitly-required same-tuple duplicate-append integration test. 37 of 37 tests pass (was 30); all 5 packages typecheck clean. 8 items deferred to `deferred-work.md`; 6 dismissed as false positives. |

### Review Findings

*Code review run 2026-05-19 via `bmad-code-review` (3-layer adversarial: Blind Hunter + Edge Case Hunter + Acceptance Auditor). 31 raw findings → 16 after dedupe (0 decision-needed + 8 patches + 8 deferred + 6 dismissed).*

**Patch (~8)** — fix now, unambiguous:

- [x] [Review][Patch] **HIGH** — TOCTOU between `validateAsync` (existence check at propose time) and `apply()` (mutation at approve time). Between the two, the Attachment can be deleted by another staged write OR by direct on-disk removal. The committed `attachments[]` entry then points to a vanished entity — a dangling ref. Fix: in `apply()`, re-check `getEntityRow(ctx.index, payload.attachment_id)` before `tx.writeEntity` and throw on absent (parallels Story 13.4 review D1's same-pattern fix for `create_attachment`). [`attach-to-entity.ts:243–258` validateAsync vs `:267–283` apply]
- [x] [Review][Patch] **MED** — Existing `attachments` frontmatter field with a non-array value (string, object, number from a manual edit, malformed migration, or future schema-drift) is silently overwritten by `[]` in apply. `Array.isArray(existing) ? [...existing] : []` resets the field — data loss without an error. Fix: throw if `existing !== undefined && !Array.isArray(existing)` with a descriptive message including the offending type. [`attach-to-entity.ts:273–276`]
- [x] [Review][Patch] **MED** — Attachment row found by `getEntityRow` may not actually be of `type === 'attachment'`. `getEntityRow` looks up by ID alone; an ID collision (impossible today given ULID + prefix disjointness, but a defense-in-depth invariant) or a corrupted index could return a Person/Source row. Fix: assert `row.type === 'attachment'` in `validateAsync`; reject 400 if not. [`attach-to-entity.ts:251–258`]
- [x] [Review][Patch] **LOW** — Schema vs API divergence on `role` enum. The published `argsSchema` accepts ANY `AttachmentRole` for ANY target type (ALL_ROLES enum), but the operation enforces a per-target-type allowlist. External readers of the schema (e.g., MCP client UIs generating forms) will offer all 8 roles. Fix: document the divergence prominently in the op's JSDoc + the SPEC.md subsection (the table is there, but the enum-vs-policy gap isn't called out). [`attach-to-entity.ts:104–112` argsSchema, JSDoc header lines 1–30]
- [x] [Review][Patch] **LOW** — Whitespace-only `caption` passes validation. The op rejects empty string but `"   "` (3 spaces) slips through — visually empty, defeats the "non-empty" intent. Fix: add `v.caption.trim().length === 0` check after the empty-string check. [`attach-to-entity.ts:213–217`]
- [x] [Review][Patch] **LOW** — Caption stored without Unicode NFC normalization. Two visually-identical captions (one NFD-encoded, one NFC-encoded) round-trip as distinct strings, breaking equality / dedup / search. Fix: `out.caption = v.caption.normalize('NFC')` before storing. Cheap and uncontroversial. [`attach-to-entity.ts:228–230`]
- [x] [Review][Patch] **LOW** — `apply()` does not verify the on-disk parent entity's `frontmatter.type` matches the type derived from the ID prefix. If the canonical store is corrupted (e.g., a Person ID's file actually contains a Source frontmatter), apply silently writes `attachments[]` to the mistyped entity. Fix: assert `entity.frontmatter.type === targetType` post-read; throw if mismatch. [`attach-to-entity.ts:267–271`]
- [x] [Review][Patch] **NIT** — AC #12 explicitly requires a test for "second attach with same `(attachment_id, role)` tuple succeeds as a duplicate append". The "appends to a Person that already has attachments[]" test uses a DIFFERENT `attachment_id` for the second attach, so the same-tuple case is uncovered. Fix: add one `it(...)` block. The behavior is already correct in apply (unconditional push). [`attach-to-entity.test.ts:330–375`]

**Defer (8)** — pre-existing patterns, project-wide hardening, or not Story-13.5-specific:

- [x] [Review][Defer] **HIGH** — Concurrent staged-write race against the same target: read → modify → write inside apply lacks an optimistic-concurrency check. Established project-wide pattern across every read-modify-write op (create-conclusion, update-conclusion, update-source-metadata, attach-portrait-to-person, etc.). Mitigated in practice by `withTransaction`'s SQLite-write-lock serialization at the canonical store and by bulk-approve's sequential apply. Real concern but not a Story 13.5 regression.
- [x] [Review][Defer] **MED** — Parent entity missing on disk → `readEntity` throws raw ENOENT → surfaces as 500 instead of typed 404. Project-wide pattern; every apply that calls `readEntity` has this. Belongs to a server-wide error-mapping hardening pass.
- [x] [Review][Defer] **MED** — `targetTypeFromId` fragility: hardcoded `AR-` two-char branch with single-char fallback. If a future entity gains a two-char prefix starting with `P`/`S`/`E`, the dispatcher would mis-route. Defensive concern with no current bug; revisit when adding any new two-char prefix.
- [x] [Review][Defer] **LOW** — `tx.writeEntity` throwing a schema-validator error inside apply surfaces as a raw 500. Project-wide pattern; the schema validator IS the canary.
- [x] [Review][Defer] **LOW** — `as any` / `as unknown as Record<string, unknown>` casts in apply + tests. Project-wide pattern across every op's apply that touches the loosely-typed per-entity frontmatter slots. Belongs to the same type-cleanup pass logged in Story 13.4's defers.
- [x] [Review][Defer] **LOW** — `additionalProperties: false` is in the schema declaration but not in `parseArgs`. Test explicitly documents the contract: `parseArgs` is lenient; the MCP layer's Ajv path filters unknown keys. HTTP-route consumers also go through `registerWriteRoute` which validates the schema. Established pattern.
- [x] [Review][Defer] **LOW** — Tool-count assertion in `server.integration.test.ts` is a brittle global that requires touching whenever a tool is added. Project-wide test-hygiene cleanup; not Story 13.5 specific.
- [x] [Review][Defer] **NIT** — SPEC.md uses the word "redirects" to describe the 400-with-pointer-text. Not HTTP-protocol-level redirects (no 3xx, no Location header). Acceptable usage; could be sharpened in a future SPEC.md polish pass.

**Dismissed (6)** — false positives / by-design:

- `updated_by: { kind: 'human' }` "lies for agent-driven binds" (Blind F9) — INTENTIONAL per the staging model. The apply runs at APPROVE time, attributed to the human curator. The AI peer's provenance is preserved at the staging-frontmatter layer via `proposed_by_agent`. Matches every other create/update operation in the project.
- `target_entity === attachment_id` self-reference defensive check removed (Blind F13) — patterns are now disjoint (`TARGET_ENTITY_PATTERN` excludes `AT-`; `ATTACHMENT_ID_PATTERN` requires it). The v0.1 guard predated this regex tightening and is no longer needed.
- Caption uses `\p{C}` instead of dual `\x00-\x1f` + `\p{C}` regex (Auditor F2) — `\p{C}` is a mathematical superset including the ASCII control range. Functionally equivalent; tests cover both.
- `additionalProperties` not enforced in parseArgs (Blind F11 / Auditor F3 / Edge E12) — duplicate of the deferred item above; documented as the established project boundary.
- Zero-width-joiner / bidi-mark caption attacks (Edge E8) — already covered by `\p{C}` (Unicode `Cf` Format category includes U+200B-U+200D ZWSP/ZWNJ/ZWJ, U+200E-U+200F bidi marks, U+202A-U+202E embeddings + overrides, U+2066-U+2069 isolates, U+FEFF BOM). Verified by manual reading of the Unicode `C` category definition + the existing RTL-override test that already passes.
- `AT-` as `target_entity` (Edge E15) — `TARGET_ENTITY_PATTERN` does not match `AT-`. The defensive check is implicitly enforced by the pattern. Tests can be added later if a future story relaxes the pattern.
