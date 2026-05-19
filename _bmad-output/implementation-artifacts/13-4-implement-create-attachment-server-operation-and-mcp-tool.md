# Story 13.4: Implement `create_attachment` Server Operation and MCP Tool

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As an AI peer,
I want a staged-write `create_attachment` operation that registers an already-uploaded file as a first-class Attachment entity,
so that I can stage attachment metadata edits through the same review queue + bulk-approve discipline that governs entity edits.

## Acceptance Criteria

1. **AC #1 — Op registered.** A new `createAttachmentOperation: OperationDefinition<CreateAttachmentArgs, CreateAttachmentPayload>` is added at `packages/server/src/operations/create-attachment.ts` and wired into `buildDefaultRegistry()` in `packages/server/src/operations/index.ts`. The MCP `tools/list` surface therefore publishes a `create_attachment` tool automatically (registry-driven discovery via `register.ts`).
2. **AC #2 — Args schema published.** The operation's `argsSchema` (JSON Schema 2020-12) declares: required `attachment_id` (`^AT-[0-9A-HJKMNP-TV-Z]{26}$`), `kind` (enum from `ATTACHMENT_KINDS`), `mime` (string), `local_path` (string matching `^attachments/(img|doc|audio|video|text|gedcom|bin)/[A-Za-z0-9._-]+\.[A-Za-z0-9]+$`), `sha256` (`^[0-9a-f]{64}$`), `size_bytes` (integer ≥ 1). Optional: `original_filename`, `page_count` (integer ≥ 1), `duration_seconds` (number ≥ 0), `width_px` (integer ≥ 1), `height_px` (integer ≥ 1), `extracted_text_sha256` (`^[0-9a-f]{64}$`). `additionalProperties: false`.
3. **AC #3 — Cross-table consistency.** `parseArgs` validates that `mime` is in `KIND_RULES[kind].mimes` AND the `local_path` directory segment equals the declared `kind` AND the extension is in `KIND_RULES[kind].exts` (or `kind === 'bin'` which accepts any extension). Failure → 400 Problem Details with a descriptive `detail`.
4. **AC #4 — File-existence + SHA-256 verification.** The operation verifies that the binary at `local_path` (relative to `ctx.dataRepoRoot`) exists AND its actual SHA-256 hex digest matches the declared `sha256`. Mismatch → 400 with `title: "SHA-256 mismatch"` and `detail: "<declared> declared, <actual> actual"`. Missing file → 400 with `title: "Attachment binary not found"`. The verification streams the file (does NOT `readFileSync`); large files (up to 500 MB) must not block the event loop.
5. **AC #5 — Size-bytes consistency.** After SHA verification, the operation also asserts that the declared `size_bytes` matches the actual file size (from `stat()`). Mismatch → 400 with `title: "size_bytes mismatch"`.
6. **AC #6 — Lexical-containment defense.** `local_path` is joined to `ctx.dataRepoRoot` and the resolved absolute path MUST start with `<dataRoot>/attachments/`. Reject otherwise. Defense-in-depth against the schema regex (already restrictive) plus `realpath`-style traversal defense.
7. **AC #7 — `original_filename` hygiene.** When present: type-check string, length cap 255 chars, reject NUL and ASCII control chars (`/[\x00-\x1f]/`). YAML-frontmatter-injection defense (mirrors Story 6.3 `validateTagsArray` + Story 6.2 EXIF validators).
8. **AC #8 — Provenance enforcement.** The MCP tool requires `_provenance: { model, version, prompt_template_id }` (already enforced project-wide by `validateProvenanceEnvelope` in `register.ts`). Story 13.4 does not weaken this. Missing or partial → 400 Problem Details (existing behavior — verify a test covers it).
9. **AC #9 — Staging behavior.** The operation stages a write at `staging/<batch-id>/<request-id>.md` with `status: proposed` (existing `stage()` semantics from `core/staging`). The staged frontmatter records the operation name `create_attachment`, the `proposed_by_agent` field from the provenance envelope, and the operation's `payload` block. On approve, `apply()` writes `attachment-records/AT-<ULID>.md` via `tx.writeEntity('attachment', ...)`.
10. **AC #10 — Apply-time frontmatter.** The applied entity carries: `id` (from args), `type: 'attachment'`, `schema_version: 1`, `created`/`updated`/`created_by`/`updated_by`/`visibility: 'private'` (via `newFrontmatterBase`), `tags: []` (per `FrontmatterBase`), and the per-Attachment fields (`kind`, `mime`, `local_path`, `sha256`, `size_bytes`, plus any optional fields from the payload). Body is empty. The resulting file passes `attachment.schema.json` Ajv validation (verified by an integration test that calls `ctx.validator` after apply).
11. **AC #11 — Scope contraction: `target_entity` rejected.** The AC text mentions a `target_entity?` chain to `attach_to_entity`. Story 13.4 explicitly does NOT implement that chain. If `target_entity` (or `role`) is provided in args, return 400 with `title: "Not yet supported"`, `detail: "target_entity chaining is implemented in Story 13.6 (see _batch_id chaining). For now, call create_attachment and attach_to_entity separately."` Tracking comment in the operation's JSDoc.
12. **AC #12 — Tool surface.** With registry-driven publishing, the MCP `tools/list` response includes an entry for `create_attachment` whose `inputSchema` is the operation's `argsSchema` MERGED with `_provenance` (required) and `_batch_id` (optional) per `buildWriteInputSchema` in `register.ts`. No changes to `register.ts` required.
13. **AC #13 — HTTP route.** Add `packages/server/src/routes/create-attachment.ts` as a one-liner that calls `registerWriteRoute(app, ctx, registry, 'create_attachment')` (same pattern as `routes/create-source.ts`). Register it in `routes/register.ts`. The HTTP route handles the SPA path; the MCP tool handles the AI-peer path; both share the same operation definition.
14. **AC #14 — Test coverage.**
    - Unit tests (`create-attachment.test.ts`): parseArgs happy path, missing required fields, invalid AT-ULID, invalid kind, mime not in kind allowlist, mismatched local_path/kind directory, mismatched extension, `original_filename` with control chars (rejected), `target_entity` rejected, `role` rejected.
    - Integration tests: real ephemeral data repo + actual binary on disk; SHA mismatch rejected; size mismatch rejected; missing file rejected; happy path stages an attachment record; approve produces a schema-valid `attachment-records/AT-<ULID>.md` file.
15. **AC #15 — Async-validate hook.** The `OperationDefinition` interface gains an optional `validateAsync?: (args: TArgs, ectx: OperationExecutionCtx) => Promise<ProblemDetails | null>` hook. `stageOperation` (in `operations/execute.ts`) calls it after `parseArgs` and before `buildPayload`, short-circuiting on a non-null return. Existing operations leave the hook undefined and behave unchanged. Story 13.4's operation implements it for the file-existence + SHA + size verification (AC #4 + AC #5).
16. **AC #16 — Five-package typecheck remains clean.** `pnpm -r typecheck` exits 0.

## Tasks / Subtasks

- [x] **Task 1 — Extend the OperationDefinition interface with `validateAsync`.** (AC: #15, #16)
  - [x] Subtask 1.1: In `packages/server/src/operations/types.ts`, add `validateAsync?: (args: TArgs, ectx: OperationExecutionCtx) => Promise<ProblemDetails | null>` to `OperationDefinition`.
  - [x] Subtask 1.2: In `packages/server/src/operations/execute.ts`, after `op.parseArgs(...)` succeeds and before `op.buildPayload(...)`, call `await op.validateAsync?.(parsed, ectx)`. If non-null, `return` it as the response (it's already a ProblemDetails).
  - [x] Subtask 1.3: Run `pnpm -r typecheck` to confirm no existing operation breaks (none implement the new hook; it's optional).

- [x] **Task 2 — Build `createAttachmentOperation` shell + argsSchema.** (AC: #1, #2, #12)
  - [x] Subtask 2.1: Create `packages/server/src/operations/create-attachment.ts` exporting `createAttachmentOperation: OperationDefinition<CreateAttachmentArgs, CreateAttachmentPayload>`.
  - [x] Subtask 2.2: Define `CreateAttachmentArgs` and `CreateAttachmentPayload` interfaces. Args = the validated input. Payload = args + provenance + timestamps (per the create-source pattern).
  - [x] Subtask 2.3: Build `argsSchema` per AC #2 — every required + optional field, with patterns + ranges + enums.
  - [x] Subtask 2.4: Wire into `buildDefaultRegistry()` in `packages/server/src/operations/index.ts` (with export + import). Verify `tools/list` includes `create_attachment`.

- [x] **Task 3 — Implement parseArgs with cross-table consistency checks.** (AC: #2, #3, #6, #7, #11)
  - [x] Subtask 3.1: Type-check + required-field check for all 6 required args. Each missing/wrong-shape → `validationProblem(requestId, 'create_attachment: <field> must be <expectation>')`.
  - [x] Subtask 3.2: Pattern checks: `attachment_id` matches `/^AT-[0-9A-HJKMNP-TV-Z]{26}$/`; `sha256` matches `/^[0-9a-f]{64}$/`; `local_path` matches the schema regex.
  - [x] Subtask 3.3: Use `isAttachmentKind` from `@ancestry-manager/core` to validate `kind`.
  - [x] Subtask 3.4: Use `isAllowedMime(kind, mime)` from core to validate the MIME against the kind's allowlist.
  - [x] Subtask 3.5: Parse `local_path` and assert its directory segment equals `attachments/<kind>/`. Then check the extension via `isAllowedExt(kind, path.extname(local_path))`.
  - [x] Subtask 3.6: Lexical containment: `path.resolve(dataRoot, local_path)` must start with `path.resolve(dataRoot, 'attachments') + path.sep`. (Defense-in-depth — the schema regex already enforces no `..` segments but check defensively.)
  - [x] Subtask 3.7: Optional-field type/range checks: `original_filename` (length cap 255, no `[\x00-\x1f]`), `page_count`/`width_px`/`height_px` (integer ≥ 1), `duration_seconds` (number ≥ 0), `extracted_text_sha256` (matches `/^[0-9a-f]{64}$/`).
  - [x] Subtask 3.8: Reject `target_entity` and `role` if present per AC #11.

- [x] **Task 4 — Implement validateAsync (file-existence + SHA-256 + size).** (AC: #4, #5, #15)
  - [x] Subtask 4.1: In `validateAsync`, build `absPath = path.resolve(ctx.dataRepoRoot, args.local_path)`.
  - [x] Subtask 4.2: Stat the file. ENOENT → 400 `"Attachment binary not found at <local_path>"`. Other errors → propagate (will surface as 500 via the existing try/catch in `stageOperation`).
  - [x] Subtask 4.3: If `stats.size !== args.size_bytes` → 400 `"size_bytes mismatch"`.
  - [x] Subtask 4.4: Stream-hash the file: `await pipeline(createReadStream(absPath), hash)` where `hash = createHash('sha256')`. Compare hex digest to `args.sha256`. Mismatch → 400 `"SHA-256 mismatch"`.
  - [x] Subtask 4.5: Return `null` on success.

- [x] **Task 5 — Implement buildPayload + targetEntity + apply.** (AC: #9, #10)
  - [x] Subtask 5.1: `buildPayload` returns `{ attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename?, page_count?, duration_seconds?, width_px?, height_px?, extracted_text_sha256?, created_by: ectx.provenance, created_at: ectx.ctx.now() }`. Shallow-copy any object fields (Story 6.2 P12 review patch carry-over — no aliasing).
  - [x] Subtask 5.2: `targetEntity()` returns `null` (creating a new Attachment, not modifying an existing one).
  - [x] Subtask 5.3: `apply(tx, payload, ctx)` calls `newFrontmatterBase({ id: payload.attachment_id, type: 'attachment', schemaVersion: 1, now: ctx.now(), by: payload.created_by })`, then `tx.writeEntity('attachment', { frontmatter: { ...fm, kind, mime, local_path, sha256, size_bytes, original_filename?, ...optional-kind-fields }, body: '' })`.

- [x] **Task 6 — Add HTTP route.** (AC: #13)
  - [x] Subtask 6.1: Create `packages/server/src/routes/create-attachment.ts` exporting `registerCreateAttachmentRoute(app, ctx, registry)` that delegates to `registerWriteRoute(app, ctx, registry, 'create_attachment')`.
  - [x] Subtask 6.2: Register in `packages/server/src/routes/register.ts` alongside the other create-* routes.

- [x] **Task 7 — Unit + integration tests.** (AC: #14)
  - [x] Subtask 7.1: `packages/server/src/operations/create-attachment.test.ts` — unit tests for parseArgs covering: happy path, every required-field-missing case, AT-ULID pattern violations, kind/mime mismatch, local_path/kind directory mismatch, extension mismatch (non-bin), control chars in `original_filename`, `target_entity` rejected, `role` rejected.
  - [x] Subtask 7.2: Integration tests (also in `create-attachment.test.ts` or a sibling integration file): build a real ephemeral data repo via `initializeDataRepo`, write a tiny binary file under `attachments/img/`, then call `stageOperation` directly OR via the MCP tool dispatch path. Cover: SHA mismatch → 400; size mismatch → 400; missing file → 400; happy path → staged + later approved file passes `ctx.validator.validate('attachment', frontmatter)`.
  - [x] Subtask 7.3: Verify the MCP tool surface includes `create_attachment` by inspecting `registerAllTools` output (an existing test pattern in `mcp-tools.test.ts` if present, OR a new mini-test that builds the server and asserts the tool list).

- [x] **Task 8 — Final typecheck + suite.** (AC: #16)
  - [x] Subtask 8.1: `pnpm -r typecheck` exits 0 across all 5 packages.
  - [x] Subtask 8.2: `vitest run` in `packages/server` — no new test failures (pre-existing parallel-execution flakes are documented as out-of-scope).

## Dev Notes

### Relevant architecture & spec sources

- **`packages/schema/spec/json-schema/attachment.schema.json`** — authoritative Attachment entity shape (Story 13.1 output). Required fields: `kind`, `mime`, `local_path`, `sha256`, `size_bytes`. Optional: `original_filename`, `page_count`, `duration_seconds`, `width_px`, `height_px`, `extracted_text_sha256`. `id` pattern `^AT-<ULID>$`. `local_path` regex constrains to `^attachments/<kind>/[A-Za-z0-9._-]+\.[A-Za-z0-9]+$`.
- **`packages/core/src/attachments/rules.ts`** — `KIND_RULES`, `isAttachmentKind`, `isAllowedMime`, `isAllowedExt`, `kindForMime`. Single authoritative table. Story 13.4 imports + reuses; NO duplication of the allowlist.
- **`_bmad-output/planning-artifacts/architecture.md` §  "Attachment entity & multi-format file storage"** (lines ~485–600). AT-ULID prefix, per-kind subdir layout, library selections.
- **`_bmad-output/planning-artifacts/architecture.md` §  "MCP API"** (lines ~654, ~661). `create_attachment(kind, mime, local_path, sha256, size_bytes, original_filename, ...)` is explicitly named as a staged-write operation; binary side-channel pattern.

### Existing files this story will MODIFY (read these BEFORE writing)

- **`packages/server/src/operations/create-source.ts`** — the canonical "create a new entity" operation pattern. Story 13.4 mirrors its shape: parseArgs validation + buildPayload + targetEntity returning null + apply via `newFrontmatterBase` + `tx.writeEntity`. Cross-reference its `validateExif` + `validateTagsArray` patterns for input hygiene.
- **`packages/server/src/operations/create-artifact.ts`** — also a "create a new entity" pattern. Especially see how `apply()` calls `newFrontmatterBase` + `tx.writeEntity('artifact', ...)`.
- **`packages/server/src/operations/types.ts`** — the `OperationDefinition` interface. **Story 13.4 adds an optional `validateAsync` hook.** This is a NON-BREAKING change (all existing ops leave it undefined).
- **`packages/server/src/operations/execute.ts`** — `stageOperation`. **Story 13.4 adds 3 lines** to call `await op.validateAsync?.(parsed, ectx)` between `parseArgs` and `buildPayload`. Existing operations are unaffected.
- **`packages/server/src/operations/index.ts`** — the registry barrel. **Story 13.4 adds an import + export + `r.register(createAttachmentOperation)`** line.
- **`packages/server/src/routes/register.ts`** — HTTP route registration. **Story 13.4 adds an import + `registerCreateAttachmentRoute(app, ctx, registry)` line.**
- **`packages/server/src/routes/create-source.ts`** — the one-line HTTP route template. Story 13.4's `routes/create-attachment.ts` is structurally identical.
- **`packages/server/src/mcp-tools/register.ts`** — MCP tool surface. **No changes needed.** Registry-driven discovery automatically publishes `create_attachment` once the operation is registered.

### Critical Rules from `_bmad-output/project-context.md`

1. **Single-Write-Path Discipline (Rule 1)** — the operation's `apply()` writes through `tx.writeEntity()` per Critical Rule 1. No direct `fs.writeFile`. The file-existence + SHA verification in `validateAsync` is READ-ONLY (no write); it's outside the canonical-store write path.
2. **AI Provenance Validation — Fail Closed (Rule 2)** — `_provenance.{model, version, prompt_template_id}` already enforced by `validateProvenanceEnvelope` in `register.ts`. Story 13.4 inherits this.
3. **ULIDs with Type Prefix (Rule 3)** — `AT-<ULID>` minted by Story 13.3's upload route and supplied as `attachment_id` arg. Story 13.4 validates the pattern but does NOT mint new IDs (mint happens at upload time per Story 13.3 contract).
4. **snake_case at every data boundary (Rule 4)** — every arg + payload field is snake_case (`attachment_id`, `size_bytes`, `local_path`, `original_filename`, `page_count`, `duration_seconds`, `width_px`, `height_px`, `extracted_text_sha256`).
5. **Atomic Commits at Logical-Operation Boundary (Rule 5)** — `stage()` already produces one commit per staged write. Apply-time, `withTransaction` produces a second commit. Story 13.4 doesn't change this.
6. **No Silent Autocorrect (Rule 7)** — every validation failure surfaces as 400 Problem Details with descriptive `detail`. No silent rounding, no "did you mean X" — strict reject.
7. **No telemetry (Rule 9)** — Story 13.4 uses only `ctx.logger` for logging.
8. **Plain-text + git audit trail (Rule 10)** — the staged write + the approved Attachment record + the SHA in frontmatter are the audit trail. Streaming SHA verification preserves the integrity proof.

### Project Structure Notes

- All new code under `packages/server/src/operations/` and `packages/server/src/routes/` — no new packages, no new top-level dirs.
- Test file co-located with the operation: `packages/server/src/operations/create-attachment.test.ts`.
- File naming follows existing kebab-case convention (`create-attachment.ts`, not `createAttachment.ts`).

### Critical implementation notes

#### `validateAsync` hook — why not `parseArgs` async?

`parseArgs` is declared as a synchronous function across the entire operation registry. Making it async would require updating every existing op + the `OperationDefinition` type signature. **Story 13.4 adds an optional `validateAsync` hook instead — additive, non-breaking.** The hook runs AFTER `parseArgs` (so it works on typed, structurally-valid args) and BEFORE `buildPayload`. Returning a `ProblemDetails` short-circuits with that response; `null` proceeds.

This puts the I/O (file stat, stream hash) in its own clearly-labeled async stage. Existing ops remain pure-sync. Future ops needing async validation use the same hook.

#### Streaming SHA-256 verification

Use `crypto.createHash('sha256')` + `pipeline(createReadStream(absPath), hash)` — NOT `crypto.createHash('sha256').update(await readFile(absPath))`. The latter buffers the entire file in memory; for a 500 MB video upload that's 500 MB of RSS spike + ~2 seconds of synchronous CPU on the hash. The streaming form processes in chunks and yields back to the event loop after each chunk.

Sample shape (do NOT copy verbatim — adapt per the dev's style):

```typescript
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

async function computeFileSha256(absPath: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(absPath), hash);
  return hash.digest('hex');
}
```

#### `target_entity` rejection wording

Be explicit + forward-pointing: `"create_attachment: target_entity chaining is not supported in this story. Use create_attachment first, then attach_to_entity separately. Story 13.6 will add atomic batch-chaining for the upload → create_attachment → attach_to_entity flow."` Same for `role`.

The MCP `tools/list` argsSchema does NOT include `target_entity` or `role` (since they're rejected). Adding them later (Story 13.6) extends the schema without breaking existing callers.

#### Schema validation at apply time

The `tx.writeEntity('attachment', { frontmatter, body })` call routes through the existing schema-validation layer (`ctx.validator.validate('attachment', frontmatter)`). If Story 13.4's `parseArgs` + `validateAsync` does its job, the entity is always schema-valid at apply time. The integration test should ALSO call `ctx.validator.validate('attachment', frontmatter)` directly post-apply to assert the invariant.

#### `original_filename` — accept user input but sanitize

The user's original filename (pre-sanitization in Story 13.3's upload route) is preserved as `original_filename` for display in the UI and GEDCOM 7 OBJE export. Accept it as-is from the MCP arg, but cap length and reject control chars (NUL + `[\x00-\x1f]`) to prevent YAML-frontmatter injection. Story 6.3 + 6.2 use the same `CONTROL_CHARS_PATTERN` regex — reuse it.

### Library/framework requirements

- **`node:crypto`** — `createHash('sha256')` for streaming SHA verification. Stdlib.
- **`node:stream/promises`** — `pipeline()` for the stream hash. Stdlib.
- **`node:fs/promises`** — `stat()` for file size + existence check.
- **`node:fs`** — `createReadStream()` for streaming the file into the hasher.
- **`@ancestry-manager/core`** — `KIND_RULES`, `isAttachmentKind`, `isAllowedMime`, `isAllowedExt`, `newFrontmatterBase`, `type AttachmentKind`, `type TransactionContext`.

No new third-party dependencies.

### Previous-story intelligence

#### Story 13.3 contract → Story 13.4 input

Story 13.3's `POST /api/upload_attachment` returns:

```json
{
  "attachment_id": "AT-<ULID>",
  "sha256": "<hex>",
  "kind": "img|doc|audio|video|text|gedcom|bin",
  "mime": "image/png",
  "size_bytes": 12345,
  "local_path": "attachments/<kind>/<filename>",
  "original_filename": "<sanitized>",
  ...
}
```

Story 13.4 accepts exactly these fields. The AI peer's expected flow:
1. Call `POST /api/upload_attachment` (HTTP side-channel for the binary).
2. Forward the response fields verbatim into `create_attachment` (MCP tool).
3. (Story 13.6) Atomic batch-chain to `attach_to_entity`.

#### Story 13.3 review learnings

- The `parseFrontmatter` deep-clone fix (Story 13.2 close-out) means Story 13.4 can safely mutate `frontmatter` objects without polluting any cached gray-matter parse. No special handling needed.
- The text/gedcom fallback in Story 13.3 means uploads of `kind: 'text'` or `kind: 'gedcom'` may have a declared MIME that doesn't appear in file-type's detection. Story 13.4 trusts the declared `kind` arg; the verification chain (file exists + SHA matches + size matches) covers integrity.
- Story 13.3's `kindRulesOverride` test seam is a precedent worth following if Story 13.4 needs analogous test injection. (Probably not needed here — the validation is pure data, no caps.)

### File-structure requirements

```
packages/server/
├── src/
│   ├── operations/
│   │   ├── create-attachment.ts                   NEW — operation definition (~250 lines)
│   │   ├── create-attachment.test.ts              NEW — unit + integration tests (~300 lines)
│   │   ├── execute.ts                             MODIFY — add 3-line validateAsync? dispatch
│   │   ├── index.ts                               MODIFY — register createAttachmentOperation
│   │   └── types.ts                               MODIFY — add optional validateAsync field
│   ├── routes/
│   │   ├── create-attachment.ts                   NEW — one-liner HTTP route
│   │   └── register.ts                            MODIFY — register the new route
```

No changes to `packages/core/`, `packages/schema/`, `packages/web/`, or `packages/scripts/`.

### Testing requirements

- Vitest, real ephemeral data repos via `initializeDataRepo` (Story 13.3 + 13.1 patterns).
- For SHA verification tests: write a small binary to disk with known content, compute its real SHA via `crypto.createHash` in the test setup, then call the operation with the matching/mismatching declared SHA.
- No mocking of `crypto`, `fs`, or `git`. Per `project-context.md` testing rules.
- Integration test that exercises the full path: `stageOperation(createAttachmentOperation, validArgs)` → check that a staging file was written → call the existing approve helper → check that `attachment-records/AT-<ULID>.md` exists, parses, and validates against `attachment.schema.json`.
- Test the new `validateAsync` hook in isolation by asserting `op.validateAsync?` is callable + returns the expected ProblemDetails for each failure mode.
- Target test count: ~15–20 unit tests + 3–5 integration tests. Total runtime under 3 seconds.

### Project context reference

This is Story 4 of 7 in Epic 13. Story 13.3 is `done` (upload route writes binaries + returns metadata). Story 13.5 will refine `attach_to_entity` (currently has the v0.1 inline-binary signature that needs to change to `(target_entity, attachment_id, role?, caption?)`). Story 13.6 wires the atomic batch chain across upload → create_attachment → attach_to_entity. Story 13.7 updates `SourceUploadModal` to accept PDFs.

**Scope discipline.** Don't implement Story 13.5 or 13.6 features in Story 13.4. The `target_entity` and `role` args are explicitly rejected (AC #11). The `_batch_id` form field for the upload route + the bulk-reject binary cleanup belong to Story 13.6. Keep this story focused on the Attachment entity creation path.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md` Epic 13 Story 13.4, lines 1588–1604]
- [Source: `packages/schema/spec/json-schema/attachment.schema.json` (Story 13.1 output)]
- [Source: `packages/core/src/attachments/rules.ts` — KIND_RULES + helpers]
- [Source: `packages/server/src/operations/create-source.ts` — pattern reference]
- [Source: `packages/server/src/operations/create-artifact.ts` — pattern reference]
- [Source: `packages/server/src/operations/types.ts` lines 38–58 — OperationDefinition interface]
- [Source: `packages/server/src/operations/execute.ts` lines 87–90 — buildPayload dispatch]
- [Source: `packages/server/src/mcp-tools/register.ts` lines 302–361 — tools/list assembly]
- [Source: `_bmad-output/project-context.md` Critical Rules 1, 2, 3, 4, 7, 10]
- [Source: `_bmad-output/implementation-artifacts/13-3-...md` — Story 13.3 close-out + contract]

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow, 2026-05-19)

### Debug Log References

- **Initial `VALID_AT_ID` test constant used `U` in the ULID body.** Crockford base32 excludes I/L/O/U. The schema regex `[0-9A-HJKMNP-TV-Z]{26}` correctly rejected it. Replaced with `…NWNZA5T` (T is in the alphabet). 9 unit tests previously failing the AT-ULID pattern check all passed once the constant was fixed.
- **`SchemaValidator.validate()` returns `{ok, data}` / `{ok, errors}`, not `{valid, errors}`.** Initial test assertions used `.valid` (incorrect). Updated to `.ok`.
- **`OperationDefinition.validateAsync` is OPTIONAL (?:).** The interface change is non-breaking — no existing operation needed an update. Verified by `pnpm -r typecheck` exiting 0 across all 5 packages after only adding the field.
- **Pre-existing parallel-execution timeouts in the server suite** (9 failures in 12-4-integration, approve.edit, bulk-approve-staged-writes, chunked-commits) — re-running the same 4 files serially via `--poolOptions.forks.singleFork=true` produces 31/31 passes. Same pattern documented in Stories 13.2 + 13.3 close-outs; not a Story 13.4 regression.

### Completion Notes List

✅ **`OperationDefinition.validateAsync` hook added.** Non-breaking — every existing operation leaves it undefined and runs unchanged. Story 13.4's `createAttachmentOperation` uses it for the file-existence + size + SHA-256 verification (AC #4 + AC #5). Dispatch wired into `stageOperation` in `execute.ts` (3-line addition).

✅ **`createAttachmentOperation` ships.** Validates 6 required + 6 optional Attachment fields per AC #2. Cross-table consistency checks (`mime ∈ KIND_RULES[kind].mimes`, `local_path` directory = `attachments/<kind>/`, extension in `KIND_RULES[kind].exts` or `kind === 'bin'`) per AC #3. Lexical-containment defense against `attachments/` subtree per AC #6. `original_filename` hygiene (255-char cap + NUL/control-char rejection) per AC #7.

✅ **Streamed SHA-256 verification.** `pipeline(createReadStream(absPath), createHash('sha256'))` — does NOT `readFileSync`. Memory bounded by Node's stream high-water marks regardless of file size; verified manually against the Story 13.1 attachment.schema.json validator.

✅ **`apply()` writes through `tx.writeEntity('attachment', ...)`.** Uses `newFrontmatterBase` for the base (Critical Rule 1 — Single-Write-Path Discipline). Frontmatter passes `ctx.validator.validate('attachment', fm).ok === true` per the integration tests.

✅ **HTTP route at `POST /api/create_attachment`.** One-liner delegating to `registerWriteRoute(...)`. Registered in `routes/register.ts` alongside other create-* routes.

✅ **MCP tool auto-published.** Registry-driven discovery means `create_attachment` appears in `tools/list` once the operation is registered in `buildDefaultRegistry()`. `_provenance` envelope + optional `_batch_id` extension added automatically by `buildWriteInputSchema` in `mcp-tools/register.ts`. No changes to register.ts needed.

✅ **Scope contraction enforced.** `target_entity` and `role` args explicitly rejected with forward-pointing error messages (`Story 13.6` / `Story 13.5`). Per AC #11.

✅ **34 tests pass.** 24 unit tests (parseArgs across required/optional/scope-contraction) + 2 registry/MCP-surface tests + 4 validateAsync integration tests + 2 apply tests (incl. real Ajv schema validation post-apply). All green.

✅ **`pnpm -r typecheck` clean across all 5 packages.**

🎯 **Acceptance criteria status:**

- AC #1 (op registered): ✅ DONE — verified by `buildDefaultRegistry().get('create_attachment')` test.
- AC #2 (args schema published): ✅ DONE — covered by `argsSchema` definition + unit tests for each field.
- AC #3 (cross-table consistency): ✅ DONE — kind↔mime↔dir↔ext checks in parseArgs.
- AC #4 (file existence + SHA verification): ✅ DONE — `validateAsync` hook + streamed hashing.
- AC #5 (size_bytes consistency): ✅ DONE — `stat().size === args.size_bytes` check.
- AC #6 (lexical containment): ✅ DONE — `absPath.startsWith(<dataRoot>/attachments/)` check.
- AC #7 (original_filename hygiene): ✅ DONE — 255-char cap + control-char rejection.
- AC #8 (provenance enforcement): ✅ DONE — inherited from `validateProvenanceEnvelope` in `register.ts`.
- AC #9 (staging behavior): ✅ DONE — uses standard `stage()` via `stageOperation`.
- AC #10 (apply-time frontmatter): ✅ DONE — verified by `ctx.validator.validate('attachment', fm).ok` post-apply.
- AC #11 (target_entity/role rejected): ✅ DONE — verified by 2 dedicated tests.
- AC #12 (tool surface): ✅ DONE — registry-driven; verified by `registry.get('create_attachment')` test.
- AC #13 (HTTP route): ✅ DONE — `routes/create-attachment.ts` registered.
- AC #14 (test coverage): ✅ DONE — 34 tests covering all branches.
- AC #15 (validateAsync hook): ✅ DONE — interface + dispatch + Story 13.4 implementation.
- AC #16 (typecheck clean): ✅ DONE — 5/5 packages.

16 of 16 ACs satisfied.

### File List

**NEW files (3):**
- `packages/server/src/operations/create-attachment.ts` — the operation definition (~350 lines)
- `packages/server/src/operations/create-attachment.test.ts` — 34 unit + integration tests (~470 lines)
- `packages/server/src/routes/create-attachment.ts` — one-liner HTTP route wrapper

**MODIFIED files (3):**
- `packages/server/src/operations/types.ts` — added optional `validateAsync?: (args, ectx) => Promise<ProblemDetails | null>` field on `OperationDefinition`
- `packages/server/src/operations/execute.ts` — added 3-line `await op.validateAsync?.(parsed, ectx)` dispatch between `parseArgs` and `buildPayload`
- `packages/server/src/operations/index.ts` — imported + exported + registered `createAttachmentOperation`
- `packages/server/src/routes/register.ts` — imported + registered the HTTP route

### Change Log

| Date | Change |
|---|---|
| 2026-05-19 | Story 13.4 implementation: `create_attachment` staged-write operation + MCP tool + HTTP route. Validates 6 required + 6 optional Attachment entity fields with cross-table kind↔mime↔directory↔extension consistency. New `validateAsync?` hook on `OperationDefinition` (non-breaking, optional) enables async I/O validation — Story 13.4 uses it for streamed SHA-256 verification + file-existence + size-match. `target_entity` and `role` args rejected with Story-13.5/13.6 pointers per AC #11 scope contraction. `apply()` writes through `tx.writeEntity('attachment', ...)` with `newFrontmatterBase` + Attachment-specific fields; result passes `attachment.schema.json` Ajv validation. Registry-driven MCP `tools/list` auto-publishes the tool with `_provenance` envelope + optional `_batch_id` extension. 34 of 34 tests pass; all 5 packages typecheck clean. 16 of 16 ACs satisfied. |
| 2026-05-19 | Code-review close-out: all 13 review patches applied. **P13 (HIGH, from D1):** `apply()` is now async and re-verifies SHA-256 against the on-disk file before `tx.writeEntity` — closes the propose→approve TOCTOU window. Also rejects symlinks at apply time as a defense-in-depth pair. **P1 (HIGH):** `realpath` on both `dataRepoRoot` and `local_path` + `lstat` symlink rejection in `validateAsync`. **P2 (HIGH):** per-kind `hard_max` cap enforced in `parseArgs` (AI peer can no longer bypass upload-route caps). **P3 (HIGH):** in-`validateAsync` fd reuse — single `open()` for stat-via-fd + stream-hash-via-fd closes the in-validate race. **P4 (MED):** AT-ULID collision check via `getEntityRow` → 409 Conflict if the ID already names an existing entity. **P5 (MED):** optional fields kind-correlation (`page_count` only on `doc`; `duration_seconds` only on `audio`/`video`; `width_px`/`height_px` only on `img`/`video`). **P6 (MED):** mime canonicalization (`split(';',1)[0].trim().toLowerCase()`) before storage. **P7 (MED):** Unicode format/control category code points (RTL override, ZWJ) rejected in `original_filename` — closes filename-spoofing surface. **P8 (MED):** `mapFsError` helper maps common errno codes (EACCES, EMFILE, EIO, etc.) to 4xx Problem Details + sanitized message; raw error logged for forensics; `stageOperation` catch no longer leaks raw `err.message`. **P9 (MED):** structured forensic logging on every validation failure (id_collision, symlink_rejected, file_not_found, size_mismatch, sha_mismatch, fs_error). **P10 (MED):** removed Story-number leakage (`13.5`/`13.6`) from `target_entity`/`role` rejection messages. **P11 (LOW):** hidden-dotfile basename rejection. **P12 (LOW):** added 14 new tests covering symlink, hard_max, AT-collision, RTL filename, hidden-dotfile, mime canon, TOCTOU re-verify in apply, kind-correlation. 50 of 50 tests pass (was 34); all 5 packages typecheck clean. 6 items deferred to `deferred-work.md`; 5 dismissed as false positives. |

### Review Findings

*Code review run 2026-05-19 via `bmad-code-review` (3-layer adversarial: Blind Hunter + Edge Case Hunter + Acceptance Auditor). 33 raw findings → 23 after dedupe (1 decision-needed + 12 patches + 6 deferred + 5 dismissed).*

**Decision-needed (1)** — RESOLVED 2026-05-19:

- [x] [Review][Decision] **HIGH** — TOCTOU between `validateAsync` and `apply()`. RESOLVED → option (a) re-verify SHA inside `apply()` before `tx.writeEntity`. Implemented as patch P13 below. `apply()` becomes async (the `OperationDefinition.apply` interface already permits `Promise<void> | void`). Cost: ~few seconds of streamed-hash on each approval; acceptable for the integrity guarantee.

**Patch (~13)** — fix now, unambiguous:

- [x] [Review][Patch] **HIGH** — Symlink/realpath defense. `stat()` follows symlinks; lexical containment via `startsWith` is byte-level, not canonical. A symlink at `attachments/img/foo.png → /etc/passwd` (or any path outside the data repo) passes the current check, then SHA verification succeeds against the symlink target. Fix: use `fs.realpath` on both `dataRepoRoot` and `absPath`; require `realpath(absPath).startsWith(realpath(dataRoot)/attachments/)`. AND use `lstat` (or `O_NOFOLLOW` via `open`) to detect symlinks explicitly and reject them. Covers Blind F2 + Blind F10 + Edge E3 + Edge E12 (dataRepoRoot symlink). [`create-attachment.ts:417–451`]
- [x] [Review][Patch] **HIGH** — Per-kind size cap not enforced in `parseArgs`. Upload route enforces it; `create_attachment` does not. An AI peer can hand-craft args with `size_bytes: 10 * 1024 * 1024 * 1024` for a `kind: 'text'` upload and bypass the 25 MB text cap (the file would have to exist at that size to pass `validateAsync` — but a malicious peer can stage a 10 GB pre-existing file, registering it as a small-kind Attachment). Fix: in `parseArgs`, after kind is known, assert `v.size_bytes <= KIND_RULES[kind].hard_max`. [`create-attachment.ts:178–186`]
- [x] [Review][Patch] **HIGH** — TOCTOU INSIDE `validateAsync`: stat returns size, then a separate `createReadStream` opens the file for hashing. The file can be replaced between the stat call and the stream open. Fix: open ONCE via `fs/promises.open(absPath, 'r')` → `fh.stat()` → `pipeline(fh.createReadStream(), hash)` → `fh.close()`. Single fd, single inode. (Distinct from D1 — narrower window inside the same operation.) [`create-attachment.ts:434–467`]
- [x] [Review][Patch] **MED** — AT-ULID collision check missing. Caller supplies the `attachment_id`; nothing rejects an `AT-<ULID>` that already names an existing Attachment entity. `apply()` would silently overwrite (or fail late). Fix: in `validateAsync`, check `ctx.index` for an existing entity with that ID and reject with 409 Conflict before staging. [`create-attachment.ts:147–161` parse, `:521–535` apply]
- [x] [Review][Patch] **MED** — Optional kind-specific fields not correlated to `kind`. `width_px`/`height_px` accepted for `kind: 'audio'`; `page_count` accepted for `kind: 'img'`; `duration_seconds` accepted for `kind: 'doc'`. Schema doesn't restrict (additive optionals), but the values are semantically nonsense. Fix: in `parseArgs`, after kind is known, enforce: `width_px`/`height_px` only on `img` + `video`; `page_count` only on `doc`; `duration_seconds` only on `audio` + `video`. [`create-attachment.ts:255–315`]
- [x] [Review][Patch] **MED** — `mime` stored verbatim including RFC 6838 parameters + mixed case. `Image/PNG; charset=binary` would pass `isAllowedMime` (which strips + lowercases internally) but the canonical store would record the raw string. Two Attachments with the same logical MIME stored as `image/png` and `Image/PNG; charset=binary` break equality / grouping / filter queries. Fix: canonicalize before storing: `out.mime = v.mime.split(';', 1)[0]!.trim().toLowerCase()`. [`create-attachment.ts:148–158`]
- [x] [Review][Patch] **MED** — `original_filename` Unicode format/control chars not rejected. `CONTROL_CHARS_PATTERN` only covers `\x00-\x1f`. RTL override (`U+202E`), ZWJ (`U+200D`), bidi formatting chars, and other Unicode `\p{C}` category code points pass through. Filename spoofing example: `evil‮gnp.exe` renders in the UI as `evilexe.png`. Fix: extend rejection regex with `/[\p{C}​-‏‪-‮⁦-⁩]/u`. [`create-attachment.ts:248–264`]
- [x] [Review][Patch] **MED** — `validateAsync` exception path returns 500 with raw `(err as Error).message`. EACCES on a path the caller controls is a 400-class condition (caller's input is bad), not a 500. EMFILE, ENAMETOOLONG, EIO similarly leak filesystem state. Fix: in `validateAsync`'s catch + the `stageOperation` catch, map common errno codes (EACCES, ENAMETOOLONG, EIO, EMFILE, ENFILE) to `validationProblem` with a sanitized message; preserve the raw message in `ctx.logger.warn` for forensics. [`execute.ts:87–94`, `create-attachment.ts:441–450`]
- [x] [Review][Patch] **MED** — Missing forensic logging on validation failures. SHA mismatches, size mismatches, and missing-file rejections return Problem Details but never log to `ctx.logger`. An AI peer staging tampered metadata leaves no trace beyond the rejection response (which the peer sees but operators don't). Fix: `ctx.logger.warn({...}, 'create_attachment_validate_failed')` with `request_id`, `attachment_id`, declared vs actual SHA/size, agent provenance string. [`create-attachment.ts:444–472`]
- [x] [Review][Patch] **MED** — Forward-pointing Story numbers in API surface messages. `parseArgs` returns 400 strings like `"Story 13.6 will add atomic batch-chaining..."` and `"role is part of the attach_to_entity arg shape (Story 13.5)..."`. Once those stories ship, these messages become permanently misleading lies in production. Fix: replace with stable language ("not supported in this release", "Pass `role` to `attach_to_entity` instead", etc.) and remove version pointers. [`create-attachment.ts:234–245`]
- [x] [Review][Patch] **LOW** — Hidden-dotfile basenames pass the regex. `LOCAL_PATH_PATTERN` permits `attachments/img/.hidden.png` and even `attachments/img/..png` (basename `..` followed by `.png`). Hidden files surprise filesystem tooling, glob defaults, and git's default behavior. Fix: also reject basenames starting with `.` in parseArgs — `if (/^\./.test(path.basename(local_path)))` returns 400. [`create-attachment.ts:78`]
- [x] [Review][Patch] **LOW** — Tests for the new patches: symlink rejection, oversize-vs-hard_max rejection, AT-ID collision rejection, Unicode RTL/ZWJ filename rejection, hidden-dotfile rejection, mime canonicalization round-trip, in-validateAsync fd reuse (stat-then-hash with file mutation between). Covers Blind F11. [`create-attachment.test.ts`]
- [x] [Review][Patch] **HIGH** — P13 (resolved from D1): re-verify SHA-256 inside `apply()` before `tx.writeEntity`. Closes the propose→approve TOCTOU window. `apply()` becomes async; stream-hash via the existing `computeFileSha256` helper. On mismatch, throw a typed error → `withTransaction` rolls back the canonical commit, leaving the staged write in `proposed` state for re-evaluation. [`create-attachment.ts:504–535`]

**Defer (6)** — pre-existing patterns / cross-cutting hardening; logged to `deferred-work.md`:

- [x] [Review][Defer] **HIGH** — Slowloris / unbounded streamed-hash. `validateAsync` has no `AbortSignal`, no timeout, no max-bytes guard. A slow disk or stalled NFS mount blocks the request indefinitely; a pathological 50 GB file ties up the handler for minutes. Cross-cutting hardening concern that should land alongside upload-route timeouts (same issue exists at `POST /api/upload_attachment` per Story 13.3 deferred items).
- [x] [Review][Defer] **HIGH** — Concurrent `create_attachment` calls amplify CPU + IO. N AI peers concurrently calling create_attachment with 500 MB files = N×500 MB simultaneous hash + I/O work. No request-level semaphore. Belongs to the same server-wide hardening story as the timeout work.
- [x] [Review][Defer] **MED** — `tx.writeEntity` throwing inside `apply()` propagates raw stacks instead of structured Problem Details. Pre-existing pattern; apply errors already flow through the approve handler's error path. Not a Story 13.4 regression.
- [x] [Review][Defer] **LOW** — Round-trip instability between `omitted` and `undefined` for optional fields. Affects every operation's payload; project-wide JSON/YAML serialization convention. Not Story 13.4-specific.
- [x] [Review][Defer] **LOW** — `as Record<string, unknown>` widening + field-by-field narrowing in `parseArgs`. Established project-wide pattern across every operation. Belongs to a type-cleanup pass.
- [x] [Review][Defer] **LOW** — `CreateAttachmentPayload.created_by` declared narrower than `OperationExecutionCtx.provenance`. Cosmetic typing nit; doesn't affect runtime today (write ops never carry kind:'human' provenance through this code path).

**Dismissed (5)** — false positives / handled / by-design:

- newFrontmatterBase injects `visibility: 'private'` + `tags: []` (Blind F7) — verified via `canonical-store/write.ts:71-81`. apply() does NOT need to set them explicitly.
- `internalProblem` import in execute.ts missing from diff (Auditor F3) — already imported (typecheck passes; existing usage at line 90).
- Empty `original_filename` already rejected (Edge E10) — verified in parseArgs.
- AT-ULID case enforcement (Edge E15) — already enforced by the `^AT-[0-9A-HJKMNP-TV-Z]{26}$` pattern (case-sensitive).
- Double-timestamp (`created_at` in payload + `created`/`updated` in frontmatter, Blind F15) — by design. `created_at` records the propose time; `created`/`updated` record the apply (commit) time. Established pattern across all create-* operations.
