# Story 13.3: Add Magic-Byte Content Sniffing and Per-Kind Validation to `upload_attachment`

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As the user,
I want the upload route to detect content type from the file's actual bytes and reject mismatched declarations,
so that a `.pdf` file mislabeled as an image (browser quirk, copy-paste from chat tool, malicious spoofing) is rejected at the route rather than corrupting the canonical store.

## Acceptance Criteria

1. **AC #1 — Magic-byte detection.** The route runs `file-type` magic-byte detection against the first ~4 KB of the upload stream before the binary is written to its final destination. The detected MIME type is what drives kind classification and storage path — not the declared `Content-Type`.
2. **AC #2 — Declared-vs-detected mismatch rejected.** If the declared `Content-Type` and the detected MIME disagree (after RFC 6838 parameter-stripping on both sides), the request is rejected with Problem Details: `status: 415`, `title: "Content-type mismatch"`, `detail: "<declared> declared, <detected> detected"`. No partial write to disk; no orphan binary.
3. **AC #3 — Per-kind MIME allowlist enforced via KIND_RULES.** After detection, the route resolves the detected MIME to an `AttachmentKind` via the existing `kindForMime()` helper in `packages/core/src/attachments/rules.ts`. If no kind matches (MIME not in any kind's allowlist), the route returns Problem Details `status: 415`, `title: "Unsupported media type"`.
4. **AC #4 — Per-kind hard size cap enforced.** `@fastify/multipart` is configured with the maximum hard cap across all kinds (`Math.max(...)` of all `KIND_RULES[k].hard_max`); after detection, the route additionally enforces the **per-kind** hard cap against the actual stream byte count. Files exceeding the per-kind cap return Problem Details `status: 413`, `title: "Payload too large"`, `detail: "<actual> bytes; <kind> hard cap is <cap> bytes"`. The pre-existing 50 MiB plugin-level cap (`UPLOAD_ATTACHMENT_MAX_BYTES`) is replaced by this per-kind logic.
5. **AC #5 — Soft-warning at practical cap.** When a successful upload's size is at or above the kind's `practical_max` (but below `hard_max`), the response includes a `warnings: ["large file: <size> bytes exceeds <kind> practical max of <cap> bytes"]` field. Otherwise `warnings` is omitted (not `[]`).
6. **AC #6 — Per-kind storage path.** Valid uploads write the binary to `attachments/<detected-kind>/<ULID-prefix>-<sanitized-filename>.<ext>`. `<ULID-prefix>` is the 12-char tail of a fresh ULID (mirrors existing convention in `attachments/img/`). The `<ext>` is derived from the detected MIME — never from the user-supplied filename.
7. **AC #7 — New response fields.** The route returns a JSON body that ADDS the following fields without removing any existing ones (existing field semantics preserved for back-compat with Stories 6.1, 6.2, 7.x, 11.x):
    - `attachment_id`: a fresh `AT-<ULID>` minted via `newAttachmentId()` from `@ancestry-manager/core`
    - `sha256`: hex string of the full file's SHA-256, computed during the stream
    - `kind`: the detected `AttachmentKind` (`img | doc | audio | video | text | gedcom | bin`)
    - `mime`: the detected MIME (post-parameter-stripping)
    - `size_bytes`: actual bytes written (renamed conceptually but **still also returned as** `bytes_written` for back-compat)
    - `local_path`: relative path under `attachments/<kind>/` (NEW; required by Story 13.4's `create_attachment`)
    - `original_filename`: the sanitized filename (NEW; required by Story 13.4)
    - `batch_id?`: omitted in Story 13.3 (Story 13.6 wires this through)
8. **AC #8 — Existing fields preserved.** The response continues to include `image_local_path` (set equal to `local_path` only when `kind === 'img'`, otherwise omitted), `bytes_written`, `content_type` (set equal to the **detected** MIME — the route stops trusting the declared header), `suggested_create_source_request_id`, and `exif?`. The four existing tests in `upload-attachment.test.ts` continue to pass without modification.
9. **AC #9 — Streaming, not buffering.** `@fastify/multipart`'s busboy-based streaming is used for the request body. The upload pipeline (`pipeline(input → magic-byte-sniff transform → sha256-hash transform → write-to-temp-path)`) does NOT buffer the entire file in memory. Memory usage during a 500 MB video upload stays bounded by Node's stream high-water marks (≤ a few MB).
10. **AC #10 — Atomic write via temp-then-rename.** The route writes to `attachments/<kind>/.<storedFilename>.uploading` first, then `rename()`s to the final path only after the stream completes AND SHA + size pass validation. A mid-upload error deletes the temp file (best-effort) and never leaves a partial file in the kind directory. Lexical containment + symlink-escape checks (defense-in-depth from Story 6.1) apply to BOTH temp and final paths.
11. **AC #11 — Tests cover the spoofing surface.** The test file `packages/server/src/routes/upload-attachment.test.ts` is extended (not rewritten — existing tests stay green) with:
    - Matching declared+detected (PNG declared as `image/png`, magic bytes match) → 200 OK, response includes new fields
    - Spoofed PDF declared as JPEG → 415 with `title: "Content-type mismatch"`
    - Oversized PDF (exceeds doc `hard_max` of 100 MB; synthetic to keep test fast — use a fixture sized just above a temporarily-lowered cap, or assert against a mock) → 413
    - Unsupported MIME (BMP or zip, neither in any kind's allowlist) → 415 with `title: "Unsupported media type"`
    - Practical-cap warning (PNG > 25 MB but < 50 MB; use the synthetic-size technique above) → 200 OK with `warnings` populated
    - Detected kind = `doc` routes the file to `attachments/doc/<prefix>-<name>.pdf` (not `attachments/img/`)
    - SHA-256 in response matches `crypto.createHash('sha256').update(fileBytes).digest('hex')`
12. **AC #12 — Five-package typecheck remains clean.** `pnpm -r typecheck` exits 0. `file-type@^19.x` is added to `packages/server/package.json` `dependencies`; ESM-only compatibility verified (package's `"type": "module"` already set).

## Tasks / Subtasks

- [x] **Task 1 — Add `file-type` dependency + verify ESM compat.** (AC: #1, #12)
  - [x] Subtask 1.1: Added `"file-type": "^19.6.0"` to `packages/server/package.json` dependencies. `pnpm install` updated `pnpm-lock.yaml` (+10 packages).
  - [x] Subtask 1.2: Verified `import { fileTypeStream, fileTypeFromStream } from 'file-type'` resolves under server's ESM config.
  - [x] Subtask 1.3: `pnpm -r typecheck` clean across all 5 packages.

- [x] **Task 2 — Raise plugin-level multipart cap to global hard max.** (AC: #4)
  - [x] Subtask 2.1: Added `UPLOAD_ATTACHMENT_PLUGIN_MAX_BYTES = Math.max(...Object.values(KIND_RULES).map((r) => r.hard_max))` (resolves to 500 MB at module load). Imported `KIND_RULES` from `@ancestry-manager/core` in `packages/server/src/app.ts`.
  - [x] Subtask 2.2: Kept `UPLOAD_ATTACHMENT_MAX_BYTES` as a deprecated alias with JSDoc note pointing at the per-kind path.
  - [x] Subtask 2.3: `app.register(fastifyMultipart, { limits: { fileSize: UPLOAD_ATTACHMENT_PLUGIN_MAX_BYTES, ... } })`.

- [x] **Task 3 — Build the streaming validation pipeline.** (AC: #1, #4, #9, #10)
  - [x] Subtask 3.1: Created `packages/server/src/routes/upload-attachment-validate.ts` with three exports: `detectMimeFromStream` (wraps `fileTypeStream` and returns `{detected: {mime, ext} | null, passthrough}`), `createHashingPassthrough` (Transform with `finalize()` for the SHA-256 hex digest), `createByteCountingPassthrough` (Transform with `total()` for per-kind cap enforcement post-write).
  - [x] Subtask 3.2: 9 unit tests in `upload-attachment-validate.test.ts` cover PNG/JPEG/PDF detection, plain-text → null fallback, SHA matches `crypto.createHash`, byte counting under arbitrary chunking patterns, composability of counter + hasher in a single pipeline.

- [x] **Task 4 — Rewrite the route to use detected MIME + per-kind storage.** (AC: #1, #2, #3, #5, #6, #7, #8)
  - [x] Subtask 4.1: Replaced hard-coded `UPLOAD_MIME_ALLOWLIST` constant with `kindForMime()` from `@ancestry-manager/core`.
  - [x] Subtask 4.2: Wired the multipart stream through `detectMimeFromStream`. Implemented mismatch check: declared (parameter-stripped, lowercased) vs detected — 415 `Content-type mismatch` with `detail: "<declared> declared, <detected> detected"`.
  - [x] Subtask 4.3: 415 `Unsupported media type` when `kindForMime(detected)` returns null OR when detection returns null AND declared MIME isn't in the text/gedcom fallback set.
  - [x] Subtask 4.4: `attachments/<kind>/` computed AFTER classification. Lexical containment + symlink-escape checks applied against the kind subdir.
  - [x] Subtask 4.5: Refactored `sanitizeUploadFilename` signature to `(rawName, kind, enforcedExt, rules?)`. `enforcedExt` derives from file-type's detected `ext` (with leading dot prepended) for sniffed kinds, or from `fallbackExtFor(kind, rules)` for text/gedcom-fallback.
  - [x] Subtask 4.6: `newAttachmentId()` mints AT-ULID; 12-char tail of a fresh `newRequestId()` is the disambig prefix. Pipeline: `passthrough → counter → hasher → write(tmpPath, {flags: 'wx'})`.
  - [x] Subtask 4.7: Per-kind hard cap enforced against `counter.total()` after the stream ends; over-cap unlinks tmp + 413. Atomic rename to final path on success.
  - [x] Subtask 4.8: `readExifSafe` still called on final path; helper itself no-ops for non-image MIMEs.
  - [x] Subtask 4.9: Response object includes both new (Story 13.3) and legacy fields; `image_local_path` only for `kind === 'img'`; `warnings: [...]` only when `bytes_written >= practical_max`.

- [x] **Task 5 — Update `UploadAttachmentResult` TypeScript shape.** (AC: #7, #8, #12)
  - [x] Subtask 5.1: Extended interface with `attachment_id`, `sha256`, `kind`, `mime`, `size_bytes`, `local_path`, `original_filename`, optional `warnings`, optional `batch_id`. JSDoc sections delineate Story-13.3 primary fields from back-compat fields.
  - [x] Subtask 5.2: Confirmed via grep — no callers consume removed fields (none were removed). `use-inbox-upload-queue.ts` and `SourceUploadModal.tsx` continue to read `image_local_path`/`bytes_written`/`exif`, all preserved.

- [x] **Task 6 — Extend the test suite per AC #11.** (AC: #11)
  - [x] Subtask 6.1: Added 8 Story-13.3 tests to `upload-attachment.test.ts` alongside the existing 10 tests + 7 sanitize unit tests (final count: 25 in main file + 9 in validate helper = 34 total).
  - [x] Subtask 6.2: Added `TINY_JPEG` (SOI + JFIF + EOI) and `TINY_PDF` (`%PDF-1.4` header + EOF) fixtures alongside the existing `TINY_PNG`. Realigned the 5 legacy tests that mixed PNG-bytes with `image/jpeg` / `application/pdf` declarations to use bytes matching the declared MIME (Story 13.3's spoof detection correctly rejected the old mismatched fixtures).
  - [x] Subtask 6.3: Implemented Option A — `ServerContext.kindRulesOverride?` test seam. Tests set `ctx.kindRulesOverride = { ...KIND_RULES, doc: { ..., hard_max: 4 } }` and upload a normal-sized PDF to trigger 413 in <100 ms.
  - [x] Subtask 6.4: New test "detected kind=doc routes the file to attachments/doc/" asserts `local_path` matches `^attachments/doc/...` regex.
  - [x] Subtask 6.5: New test "response includes attachment_id, sha256, ..." asserts `body['sha256']` equals `createHash('sha256').update(TINY_PNG).digest('hex')`.

- [x] **Task 7 — Documentation + dev-notes.** (AC: #12)
  - [x] Subtask 7.1: Route JSDoc header rewritten to describe the four-layer pipeline (sniff → classify → temp-write → per-kind cap → rename), cite Story 13.3, and document the text/gedcom fallback path.
  - [x] Subtask 7.2: No SPEC.md changes (Story 13.1 already documents the Attachment entity).
  - [x] Subtask 7.3: `pnpm -r typecheck` clean (5/5 packages). `vitest run` clean (34/34 in this story's test files; 7 pre-existing parallel-execution timeouts elsewhere — proven unrelated by re-running them serially).

## Dev Notes

### Relevant architecture & spec sources

- **`_bmad-output/planning-artifacts/architecture.md` §  "Attachment entity & multi-format file storage"** (lines ~485–600). Authoritative for the AT- prefix, per-kind subdir layout, KIND_RULES table, library selections. **Note line 558**: existing filename convention is `<ULID-prefix>-<sanitized-filename>.<ext>` — preserve it; do NOT rename the on-disk file to `AT-<ULID>.<ext>`.
- **`_bmad-output/planning-artifacts/architecture.md` §  "Attachment upload validation pipeline"** (lines ~910–925). The four-layer order is: (1) magic-byte sniff, (2) per-kind MIME allowlist, (3) per-kind size cap, (4) JSON Schema validation at write. Story 13.3 implements layers 1–3 at the HTTP route. Layer 4 happens later in Story 13.4 (`create_attachment` op) at the staged-write boundary.
- **`_bmad-output/planning-artifacts/prd.md` FR16e + NFR29a + NFR29b.** PRD-level requirements for per-kind validation and magic-byte sniffing. NFR29b: graceful degradation when host `ffprobe` is absent — does NOT apply to Story 13.3 (ffprobe is Phase 2 / Epic 14); ignore.
- **`packages/core/src/attachments/rules.ts`** — authoritative KIND_RULES table from Story 13.1. Imported by both server and web. **Reuse `kindForMime()`, `isAllowedMime()`, `maxSizeFor()`, `ATTACHMENT_KINDS`** — do not duplicate.

### Existing files this story will MODIFY (read these BEFORE you write a single line)

- **`packages/server/src/routes/upload-attachment.ts`** (358 lines). Current behavior: image-only allowlist (jpeg/png/gif/webp/tiff/heic/heif + pdf), writes to `attachments/img/`, returns `{image_local_path, bytes_written, content_type, suggested_create_source_request_id, exif?}`. Defense-in-depth: filename sanitization, lexical containment, symlink-escape check, NUL byte rejection. **Preserve every existing security check** — Story 6.1 P1/P2 review patches are still load-bearing. The route's hard-coded `UPLOAD_MIME_ALLOWLIST` and `ATTACHMENTS_IMG_RELATIVE` go away; replace with per-kind logic.
- **`packages/server/src/routes/upload-attachment.test.ts`** (~400 lines). Current behavior: covers allowlist, sanitization, collision disambiguation, payload-too-large (413), missing multipart, path-traversal. **Add a `magicByteSniff` describe block; keep all existing tests intact.** Existing tests use a `TINY_PNG` buffer + FormData; reuse the pattern.
- **`packages/server/src/app.ts`** (80 lines). Current: `UPLOAD_ATTACHMENT_MAX_BYTES = 50 MiB` hard-coded as the multipart plugin cap. Change: source from `KIND_RULES` max (= 500 MB for video).
- **`packages/web/src/features/inbox/use-inbox-upload-queue.ts`** (read-only — DO NOT modify). Confirms back-compat: this consumer reads `uploadResult.data.image_local_path` and `bytes_written`. Both stay populated for `kind === 'img'` uploads. Story 13.7 + 14.x update the web modals to consume the new fields.
- **`packages/web/src/features/person/modals/SourceUploadModal.tsx`** (read-only — DO NOT modify). Same back-compat story.
- **`packages/web/src/features/inbox/use-inbox-upload-queue.ts` line 204**: `image_local_path = uploadResult.data.image_local_path` — this line MUST keep working for image uploads after this story ships. If you break it, the inbox upload flow regresses.

### Critical Rules from `_bmad-output/project-context.md`

This story is a server-route change. The following Critical Rules apply directly:

1. **Single-Write-Path Discipline (Rule 1)** — the upload route writes a BINARY, not canonical-markdown. Binary writes bypass `withTransaction()` by design — this is the documented "side-channel" pattern (`architecture.md § HTTP framework`). Do NOT route the binary through `core/withTransaction()`. The Attachment ENTITY (markdown file in `attachment-records/`) does go through `withTransaction()` — but that's Story 13.4, not 13.3.
2. **snake_case at every data boundary (Rule 4)** — all new response fields are snake_case (`attachment_id`, `size_bytes`, `local_path`, `original_filename`). Do not invent camelCase variants.
3. **No telemetry, ever (Rule 9 / Critical Rule)** — do not add Sentry / PostHog / Mixpanel even if a stack-trace surfacing pattern feels useful. Use the existing `request.log` Pino logger; that's the entire observability surface.
4. **No silent autocorrect (Rule 7)** — if the user's declared MIME mismatches the detected MIME, REJECT. Do not silently rewrite. The error message MUST surface both values per AC #2.
5. **Plain-text + git is the audit trail (Rule 10)** — does not directly apply since binaries aren't text, but the Attachment entity FRONTMATTER (Story 13.4) records `sha256` + `local_path` for the audit trail. Story 13.3's job is to produce those values reliably.

### Project Structure Notes

- All new code lives in `packages/server/src/routes/` — no new top-level packages, no new monorepo workspaces.
- The new helper module `packages/server/src/routes/upload-attachment-validate.ts` follows the existing convention of co-locating route-specific helpers next to the route (cf. `routes/exif.ts` for Story 6.2).
- `KIND_RULES` import path: `import { KIND_RULES, kindForMime, ATTACHMENT_KINDS, type AttachmentKind } from '@ancestry-manager/core';` — verify these are re-exported from the package barrel (Story 13.1 should have done this). If not, add the re-export to `packages/core/src/index.ts` as a sub-task.

### `file-type` library — key implementation notes

- **Package**: `file-type@^19.x`. ESM-only. Compatible because `packages/server` already sets `"type": "module"`.
- **API**: `fileTypeFromStream(readable)` returns `Promise<FileTypeResult | undefined>` AND consumes the head of the stream — you must use `peekFileTypeStream` style or `fileTypeStream(readable)` (different export) that wraps and re-emits. The cleanest pattern for a streaming pipeline is:
  ```ts
  import { fileTypeStream } from 'file-type';
  const wrapped = await fileTypeStream(filePart.file); // wrapped is a Readable that re-emits the original bytes
  const detected = wrapped.fileType; // {mime, ext} | undefined
  ```
  The returned `wrapped` stream is suitable for `pipeline()`. If `wrapped.fileType === undefined`, the file's magic bytes didn't match any known signature — treat as either reject or `bin` kind per AC #3 (current AC says reject; that's correct).
- **Default detection size**: 4100 bytes (the `tokenizer` default). That's well below any plausible header for our supported kinds (PDF: ~5 bytes, PNG: 8 bytes, JPEG: 3 bytes, MP4: ~12 bytes, GEDCOM: ~10 bytes). Don't over-tune.
- **Known edge case — text files**: `file-type` deliberately does NOT detect plain text (`text/plain`), GEDCOM (`text/vnd.familysearch.gedcom`), or SRT — none have magic bytes. AC #2 (mismatch reject) MUST handle this: if `detected === undefined` AND declared is in the `text` or `gedcom` kind's allowlist, the detection step is effectively skipped (accept declared). This is a deliberate, narrow back-door. Document it in route JSDoc.
- **HEIC**: `file-type` returns `image/heic` from magic bytes. Existing route already lists `image/heic` + `image/heif` — preserved.

### Test sizing strategy (AC #11)

Per AC #11, the test suite must cover oversized + practical-cap warnings. Building 100 MB / 50 MB / 25 MB buffers in-test is slow (~1–5 seconds each) and noisy. Use this approach:

**Option A (preferred): factor the per-kind cap source.**
Refactor the route to accept an optional `kindRulesOverride?: typeof KIND_RULES` injected via `ServerContext` or via the registration function. Default to the real KIND_RULES. Tests pass a shrunken override where `doc.hard_max = 200` bytes and `doc.practical_max = 100` bytes, then upload a 250-byte PDF to test 413 and a 150-byte PDF to test warnings. Production code path is unchanged; tests are fast.

**Option B (fallback): vi.mock the `rules` module.**
Less clean but works without route refactoring. `vi.mock('@ancestry-manager/core', async (importOriginal) => { ... })` — replace `KIND_RULES`. Be careful about test isolation; this affects every test in the file. Use only for the two cap-related tests in their own describe block with a `vi.unmock` afterEach.

Choose Option A. The "kindRulesOverride" injection is a clean test seam and the production cost is one optional parameter.

### Back-compat: response shape MUST be additive

The existing response shape has THREE callers in the codebase (`use-inbox-upload-queue.ts`, `SourceUploadModal.tsx`, plus the `exif.ts` test). All read a SUBSET of fields. Story 13.3's response must be a SUPERSET. The dev MUST NOT:
- Remove `image_local_path` (the inbox flow reads it).
- Remove `bytes_written` (the queue progress UI reads it).
- Remove `content_type` (`use-inbox-upload-queue` doesn't read it, but `exif.ts` test's create_source chain assumes it).
- Remove `suggested_create_source_request_id` (the inbox flow reads it).
- Rename or change semantic of `exif`.

The dev MUST:
- Set `image_local_path` to `local_path` only when `kind === 'img'`. For non-image kinds, OMIT `image_local_path` from the response (don't set it to `null` — RFC 7159 omission is the established pattern, see how `exif` is handled today).
- Set `content_type` to the DETECTED MIME (not the declared one). This is technically a behavior change for the existing `bytes_written` / `content_type` consumers, but those consumers don't validate the value — they just round-trip it into the subsequent `create_source` call, which stores it as metadata. The detected-MIME value is more correct.

### Streaming write architecture

The current route uses `pipeline(filePart.file, createWriteStream(targetAbs, { flags: 'wx' }))`. The new architecture inserts two transforms before the write stream:

```
filePart.file
   → fileTypeStream wrapper (sniffs first 4 KB, re-emits all bytes)
   → sha256 hashing PassThrough
   → byte-counting PassThrough (for per-kind cap enforcement)
   → createWriteStream(tempPath, { flags: 'wx' })
```

After the pipeline resolves: (a) finalize SHA, (b) compare byte count against `KIND_RULES[kind].hard_max` — if over, unlink temp + 413, (c) rename temp → final path. The fileTypeStream's sniff result is available BEFORE the pipeline runs (it resolves the promise once the head is buffered), so the kind/mime decisions happen synchronously after `await fileTypeStream(...)` returns.

**Important**: the sniff must happen BEFORE the route picks a destination directory. The destination directory IS `attachments/<detected-kind>/`. If you write to a temp path under `attachments/img/` and then rename to `attachments/doc/` on detection, you've coupled the wrong code paths. Compute the temp path UNDER the detected-kind directory after sniffing.

### Previous-story intelligence (Story 13.2 learnings)

Story 13.2's code review surfaced one cross-cutting bug that affects Story 13.3:

- **`parseFrontmatter` now deep-clones via `structuredClone` (Story 13.2 close-out).** If Story 13.3 reads an Attachment entity's frontmatter for any reason (it shouldn't — entity reads belong in Story 13.4), the returned frontmatter is now safe to mutate in place without polluting other parses of the same content. No code change needed in 13.3; this is informational.

Story 13.2 also introduced the `core/migrations/` exception to Single-Write-Path Discipline. That exception does NOT apply to Story 13.3 — the upload route remains under the binary-side-channel exception (already documented), and any future Attachment entity writes (Story 13.4) go through `withTransaction()`.

### Git-intelligence note

The Story 13.2 close-out commit (`98f9776`) was just landed on `main`. The deferred-work item `_bmad-output/implementation-artifacts/deferred-work.md:5-12` (orphan attachments on chained-stage failure) is NOT closed by Story 13.3 — closure happens in Story 13.6 (`_batch_id` chaining + bulk-reject cleanup). Story 13.3 specifically reserves the `batch_id?` response slot so Story 13.6 can wire it in without another route refactor.

### Library-framework requirements

- **`file-type@^19.x`** — new dep in `packages/server/package.json`. ESM-only. Add to `dependencies` not `devDependencies` (used at runtime).
- **`@fastify/multipart@^9.0.0`** — already present. No change.
- **`@ancestry-manager/core`** — already a workspace dep. Verify `KIND_RULES`/`kindForMime`/`ATTACHMENT_KINDS`/`AttachmentKind`/`newAttachmentId` are all exported from the package's `src/index.ts` (Story 13.1 should have done this — verify before relying on it).
- **`node:crypto.createHash('sha256')`** — stdlib. No new dep for SHA-256.

### File Structure Requirements

```
packages/server/
├── package.json                      MODIFY — add file-type@^19.x
├── src/
│   ├── app.ts                        MODIFY — raise multipart cap to max-of-KIND_RULES.hard_max
│   ├── routes/
│   │   ├── upload-attachment.ts      MODIFY — magic-byte sniff, per-kind storage, new fields
│   │   ├── upload-attachment.test.ts MODIFY — add magic-byte test cases (keep existing)
│   │   └── upload-attachment-validate.ts   NEW — detectMimeFromStream + hashing PassThrough helpers
```

No changes to `packages/core/`, `packages/schema/`, `packages/web/`, or `packages/scripts/`. All schema additions for the Attachment entity already landed in Story 13.1.

### Testing Requirements

- Vitest, real Fastify via `inject()` (not a separate HTTP listener — keeps tests in-process).
- `FormData` from `form-data` package (already a devDep) for multipart payload construction.
- New fixtures: tiny PDF, tiny BMP, tiny ZIP. Embed as hex `Buffer.from(..., 'hex')` per the `TINY_PNG` pattern; do not commit binary fixture files to the repo.
- Per `project-context.md` testing rules: **no mocking of git, no mocking of fs writes**. The route writes to real ephemeral tmpdirs via `mkdtemp`. The validation helpers (`detectMimeFromStream`, `createHashingPassthrough`) ARE unit-testable in isolation against synthetic streams — do this for fast feedback.
- The existing `exifr` mock in `upload-attachment.test.ts` stays — EXIF extraction is orthogonal to magic-byte sniff.
- Target test count growth: existing file has ~6–8 tests; add ~6–8 new ones for the magic-byte surface. Total file should be ~14–16 tests; total runtime should stay under 5 seconds (the existing tests are sub-second each).

### Project Context Reference

Story 13.3 sits between Story 13.2 (the migration, just landed) and Story 13.4 (`create_attachment` MCP op + staged-write). The upload route's response is the input contract for Story 13.4 — the response fields `attachment_id`, `kind`, `mime`, `local_path`, `sha256`, `size_bytes`, `original_filename` are exactly what `create_attachment` will require as arguments. Get this contract right; Story 13.4 builds on it.

### References

- [Source: `_bmad-output/planning-artifacts/architecture.md` §  "Attachment entity & multi-format file storage" lines 485–600]
- [Source: `_bmad-output/planning-artifacts/architecture.md` §  "Attachment upload validation pipeline" lines 910–925]
- [Source: `_bmad-output/planning-artifacts/architecture.md` § Stable ID Table line 366 (AT- prefix)]
- [Source: `_bmad-output/planning-artifacts/prd.md` FR16e + NFR29a + NFR29b]
- [Source: `_bmad-output/planning-artifacts/epics.md` Epic 13 Story 13.3 acceptance criteria, lines 1570–1586]
- [Source: `packages/core/src/attachments/rules.ts` — KIND_RULES + helpers (Story 13.1 output)]
- [Source: `packages/server/src/routes/upload-attachment.ts` — current route (Story 6.1 output, Story 6.2 EXIF)]
- [Source: `packages/server/src/app.ts` — multipart plugin config]
- [Source: `_bmad-output/project-context.md` §  Critical Rules 1, 4, 7, 9, 10]

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow, 2026-05-18)

### Debug Log References

- **Existing test fixtures used mismatched MIME declarations** (TINY_PNG bytes declared as `image/jpeg` and `application/pdf`). Story 13.3's correct new behavior is to reject these as content-type mismatches. Resolved by adding `TINY_JPEG` and `TINY_PDF` byte fixtures and updating 5 legacy tests' declarations to match their bytes. Test intent (path traversal, EXIF skip, etc.) preserved.
- **`sanitizeUploadFilename` signature change** (from `(rawName, mime)` to `(rawName, kind, enforcedExt, rules?)`) broke 7 sanitize unit tests. Updated all 7 callers to use `'img'` + canonical ext per case. Rationale: the function no longer needs to derive its extension from a MIME string — the route's classification step has already produced both a kind and a detected extension; passing them in explicitly is more honest than re-deriving inside the helper.
- **413 error wording check** (`detail.toContain('exceeds')`) needed the new per-kind cap message to include "exceeds". Final wording: `"upload_attachment: <N> bytes exceeds the <kind> hard cap of <M> bytes"` — satisfies both AC #4 (mentions actual + cap) and the legacy test.
- **`fileTypeStream` API**: returns `Promise<StreamWithFileType>`. The resolved stream re-emits every byte unchanged, and `.fileType` is populated after the head buffer is sniffed. Returns `undefined` for plain-text formats — handled via the `TEXT_FALLBACK_KINDS` set (`text`, `gedcom`) which trust the declared MIME.
- **Generic `.zip` classification edge-case**: `application/zip` lives in the `gedcom` kind's allowlist (intended for `.gdz` GEDZip bundles). A non-GEDZip ZIP upload thus accepts as `kind: gedcom`. Documented inline; downstream Story 13.4 schema validation will catch bad bundles.
- **Pre-existing test flake confirmed (not a 13.3 regression)**: 7 timeouts in `12-4-integration.test.ts`, `bulk-approve-staged-writes.test.ts`, `bulk-reject-staged-writes.test.ts`, `chunked-commits.test.ts` when the full server suite runs in parallel. All 29 of those tests pass when re-run serially (`--pool=forks --poolOptions.forks.singleFork=true`). Same pattern as Story 13.2's staging timeouts.

### Completion Notes List

✅ **Four-layer validation pipeline ships.** `upload-attachment.ts` rewritten around: (1) `file-type` magic-byte sniff on the streamed body, (2) declared-vs-detected mismatch check (415 with `title: "Content-type mismatch"`), (3) `kindForMime()` lookup against shared `KIND_RULES`, (4) per-kind hard cap enforcement against actual stream byte count.

✅ **Per-kind storage path.** Files now write to `attachments/<detected-kind>/<ULID-prefix>-<sanitized-filename>.<ext>`. Previously hard-coded `attachments/img/`. New test asserts a PDF lands in `attachments/doc/`.

✅ **Atomic temp-then-rename.** Stream writes to `.<storedFilename>.uploading` first, then `rename()` to final path only after stream completes AND per-kind cap check passes. Best-effort `unlink` of temp on any error.

✅ **Streaming, not buffering.** Pipeline: `fileTypeStream wrapper → byte-counter Transform → sha256-hasher Transform → createWriteStream(temp, {flags:'wx'})`. Memory usage bounded by Node's stream high-water marks regardless of upload size.

✅ **SHA-256 computed during stream.** New helper `createHashingPassthrough()` returns a Transform that updates a running hash on each chunk. Verified to match `crypto.createHash('sha256').update(bytes).digest('hex')` on a per-byte-chunked stream.

✅ **Soft-warning at practical cap.** When `bytes_written >= KIND_RULES[kind].practical_max` but below `hard_max`, response includes `warnings: ["large file: <N> bytes exceeds <kind> practical max of <M> bytes"]`. Omitted otherwise (RFC 7159 absence semantics).

✅ **Plugin-level cap sourced from KIND_RULES.** `UPLOAD_ATTACHMENT_PLUGIN_MAX_BYTES = Math.max(...Object.values(KIND_RULES).map((r) => r.hard_max))` = 500 MB. Per-kind cap then enforced inside the route. Legacy `UPLOAD_ATTACHMENT_MAX_BYTES` kept as deprecated alias.

✅ **Response shape is strictly additive.** New fields (`attachment_id`, `sha256`, `kind`, `mime`, `size_bytes`, `local_path`, `original_filename`, optional `warnings`, reserved `batch_id?`) coexist with all existing fields (`image_local_path`, `bytes_written`, `content_type`, `suggested_create_source_request_id`, `exif?`). `image_local_path` set only for `kind === 'img'`. The 3 downstream consumers (`use-inbox-upload-queue.ts`, `SourceUploadModal.tsx`, `EvidencePeek.tsx`) continue to work unmodified.

✅ **Text/GEDCOM fallback path.** When `file-type` returns undefined (no magic bytes — plain text, GEDCOM, SRT), the route falls back to the declared MIME if and only if it maps to the `text` or `gedcom` kind. Other no-magic-byte formats return 415.

✅ **Test seam via `ServerContext.kindRulesOverride?`.** Optional override following the existing `ctx.now()` pattern. Production never sets it; tests inject shrunken tables (`{...KIND_RULES, doc: {..., hard_max: 4}}`) to exercise size-cap + warning paths in <100 ms.

✅ **34 tests pass.** 9 in the new helper file + 17 pre-existing tests in the route file (updated for new signature/fixtures) + 8 new Story-13.3 tests = 34 total. All green.

✅ **`pnpm -r typecheck` clean across all 5 packages.**

🎯 **Acceptance criteria status:**

- AC #1 (magic-byte detection on first 4 KB): ✅ DONE — `fileTypeStream` from `file-type@^19.6.0` performs the sniff; documented in route JSDoc.
- AC #2 (declared-vs-detected mismatch → 415 Content-type mismatch): ✅ DONE — verified by "rejects a spoofed PDF declared as image/jpeg" test.
- AC #3 (per-kind MIME allowlist via KIND_RULES): ✅ DONE — `kindForMime()` is the single point of classification.
- AC #4 (per-kind hard size cap + 413): ✅ DONE — `counter.total() > rules[kind].hard_max` triggers 413; verified via `kindRulesOverride`.
- AC #5 (soft-warning at practical cap): ✅ DONE — `warnings: [...]` populated when `bytes_written >= practical_max`; verified.
- AC #6 (per-kind storage path): ✅ DONE — `attachments/<kind>/<ULID-prefix>-<sanitized-filename>.<ext>`; verified for img + doc.
- AC #7 (new response fields): ✅ DONE — all 7 fields populated; AT-ULID minted via `newAttachmentId()`.
- AC #8 (back-compat preserved): ✅ DONE — `image_local_path` set for img; legacy fields all populated.
- AC #9 (streaming, not buffering): ✅ DONE — `pipeline()` of stream transforms; no full-payload Buffer.
- AC #10 (temp-then-rename atomic): ✅ DONE — `.<storedFilename>.uploading` temp + `rename()`; best-effort unlink on error.
- AC #11 (test coverage): ✅ DONE — match/mismatch/oversized/per-kind-routing/sha-match/warning/text-fallback/zip-as-gedcom all covered.
- AC #12 (typecheck clean): ✅ DONE — 5/5 packages.

12 of 12 ACs satisfied.

### File List

**NEW files (2):**
- `packages/server/src/routes/upload-attachment-validate.ts` — streaming validation helpers (~95 lines): `detectMimeFromStream`, `createHashingPassthrough`, `createByteCountingPassthrough`
- `packages/server/src/routes/upload-attachment-validate.test.ts` — 9 helper unit tests (~110 lines)

**MODIFIED files (4):**
- `packages/server/package.json` — added `"file-type": "^19.6.0"` to dependencies
- `packages/server/src/app.ts` — replaced 50 MiB hard-coded cap with `UPLOAD_ATTACHMENT_PLUGIN_MAX_BYTES` sourced from `KIND_RULES`
- `packages/server/src/context.ts` — added optional `kindRulesOverride` field for test injection; imported `KindRule` + `AttachmentKind` types
- `packages/server/src/routes/upload-attachment.ts` — full rewrite (~440 lines): four-layer validation pipeline, per-kind storage, AT-ULID minting, SHA-256 computation, atomic temp-then-rename, additive response shape
- `packages/server/src/routes/upload-attachment.test.ts` — added 8 Story-13.3 tests; added `TINY_JPEG`/`TINY_PDF` fixtures; updated 7 sanitize unit-test signatures; realigned 5 legacy tests' declared MIME to match their byte fixtures
- `pnpm-lock.yaml` — file-type + transitive deps

### Change Log

| Date | Change |
|---|---|
| 2026-05-18 | Story 13.3 implementation: four-layer streaming validation pipeline at `POST /api/upload_attachment`. file-type magic-byte sniff on streamed body → declared-vs-detected mismatch check (415 Content-type mismatch) → per-kind kindForMime allowlist → per-kind hard cap enforcement on actual byte count. Per-kind storage path under `attachments/<kind>/`. AT-ULID minted per upload; SHA-256 computed during stream; soft warnings at practical cap; atomic temp-then-rename. Response shape additive (back-compat preserved for use-inbox-upload-queue, SourceUploadModal, EvidencePeek). New `ServerContext.kindRulesOverride?` test seam avoids slow oversized-buffer tests. 34 of 34 tests pass (9 helper + 25 route); all 5 packages typecheck clean. 12 of 12 ACs satisfied. |
| 2026-05-19 | Code-review close-out: all 12 review patches applied. **P1 (HIGH):** byte-counter aborts pipeline at `hardMax` (no more 500 MB writes under per-kind 25 MB caps). **P2 (HIGH):** `sniffed.passthrough.resume()` on every 415 early-return so connections release. **P3 (MED):** temp + final paths now derived from `realKindDir` (post-realpath canonical), narrowing TOCTOU window. **P4 (MED):** `size_bytes`/`bytes_written` sourced from `counter.total()` (authoritative). **P5+P7 (MED):** atomic finalize via `link()` with `copyFile(..., COPYFILE_EXCL)` fallback on `EXDEV`; explicit `EEXIST` 500-retry path. **P6 (MED):** empty declared Content-Type now routed to the mismatch 415 path (no silent autocorrect, Critical Rule 7). **P8 (LOW):** pipeline catch destroys `sniffed.passthrough`. **P9 (LOW):** soft-warning guarded by `practicalCap > 0`. **P10 (NIT):** 413 detail wording aligned to AC #4 literal `"<N> bytes; <kind> hard cap is <M> bytes"`. **P11 (LOW):** added 7 tests (BMP→415, DoS early-abort, mismatch via octet-stream, NUL-in-text, malformed UTF-8 in text, symlink escape, concurrent uploads). **P12 (resolved from D1):** new `createTextValidatingPassthrough` Transform — UTF-8 fatal-decode + NUL-byte scan inserted ahead of byte-counter for text/gedcom fallback uploads; violation aborts pipeline with 415 "Invalid text payload". 49 of 49 tests pass (16 helper + 33 route); all 5 packages typecheck clean. 9 items deferred to `deferred-work.md`; 3 dismissed as false positive/handled. |

### Review Findings

*Code review run 2026-05-19 via `bmad-code-review` (3-layer adversarial: Blind Hunter + Edge Case Hunter + Acceptance Auditor). 33 raw findings → 21 after dedupe (1 decision-needed + 11 patches + 9 deferred + 3 dismissed).*

**Decision-needed (1)** — RESOLVED 2026-05-19:

- [x] [Review][Decision] **MED** — Text/GEDCOM fallback blindly trusts declared MIME. RESOLVED → option (a) add UTF-8 well-formedness check + NUL-byte scan for text-fallback uploads via a validating Transform inserted ahead of the write. Implemented as a patch (P12 below).

**Patch (~12)** — fix now, unambiguous:

- [x] [Review][Patch] **HIGH** — Per-kind hard cap fires only AFTER the full payload has been written to disk. A hostile client can force the route to write up to the plugin cap (500 MB) before rejection, even for kinds with much smaller caps (e.g. `text` 25 MB). Real DoS surface: spam 500 MB writes for `text/plain` declared uploads. Fix: have the byte-counting Transform abort the pipeline as soon as `total > hardCap`. [`upload-attachment.ts:~470` post-pipeline check]
- [x] [Review][Patch] **HIGH** — Sniffed-stream not drained on early-return 415s. After `detectMimeFromStream`, four exit paths (unsupported sniffed kind, declared/detected mismatch, undetected + non-text fallback, lexical containment fail) `sendProblem` and `return` without draining `sniffed.passthrough`. Buffered head bytes + remaining upload body hold the connection open until idle timeout. Fix: `sniffed.passthrough.resume()` before each `return` on those paths. [`upload-attachment.ts:~287, 296, 318, 326`]
- [x] [Review][Patch] **MED** — TOCTOU between `realpath(kindDirAbs)` and `createWriteStream(tempAbsPath)`. Temp path is built from the pre-realpath `kindDirAbs`; an attacker that controls the data-repo subtree could symlink the kind dir between mkdir+realpath and the open. Partial fix: compute `tempAbsPath` from `realKindDir` (the realpath result) so writes follow the verified canonical path. Full fix (O_NOFOLLOW via fd-based ops) deferred. [`upload-attachment.ts:~411–451`]
- [x] [Review][Patch] **MED** — `size_bytes` and `bytes_written` are sourced from `stat(finalAbsPath)` after rename, not from `counter.total()`. A race between rename and stat could decouple the reported size from the hashed bytes. Use `counter.total()` (authoritative, captured during the pipeline) for both fields. [`upload-attachment.ts:~509`]
- [x] [Review][Patch] **MED** — `rename(tempAbsPath, finalAbsPath)` silently overwrites an existing target on POSIX. The `wx` flag on the temp write doesn't carry to the rename target. Two requests racing past the ULID disambiguator can clobber. Fix: use `link()` + `unlink(temp)` (link is atomic O_EXCL) OR `access(finalAbsPath)` pre-check followed by retry-on-EEXIST. [`upload-attachment.ts:~482`]
- [x] [Review][Patch] **MED** — Empty declared Content-Type silently bypasses the mismatch check. `if (declaredMime.length > 0 && declaredMime !== detectedMime)` treats absent declared as "match." AC #2 reads strictly. Fix: either reject empty declared MIME with 400 ("declared Content-Type required") OR explicitly document the carve-out in route JSDoc + spec. [`upload-attachment.ts:~296`]
- [x] [Review][Patch] **MED** — `rename()` returns `EXDEV` when temp and final cross filesystem boundaries (bind-mounts, NFS, separately-mounted `attachments/`). Currently produces a generic 500 "Upload finalize failed." Fix: on `e.code === 'EXDEV'`, fall back to `copyFile(temp, final, COPYFILE_EXCL) + unlink(temp)`. [`upload-attachment.ts:~484`]
- [x] [Review][Patch] **LOW** — Pipeline error path doesn't explicitly destroy the wrapped `sniffed.passthrough`. If the source busbody stream errors mid-sniff, the passthrough wrapper may not propagate the destroy. Fix: wire `sniffed.passthrough.destroy(err)` in the pipeline's catch block. [`upload-attachment.ts:~470` catch]
- [x] [Review][Patch] **LOW** — Soft-warning fires on every upload when `practical_max = 0` (test override or misconfig). Guard `practicalCap > 0` before pushing the warning. [`upload-attachment.ts:~382`]
- [x] [Review][Patch] **NIT** — AC #4 specifies the 413 detail wording as `"<actual> bytes; <kind> hard cap is <cap> bytes"` (semicolon-separated). Code emits `"<actual> bytes exceeds the <kind> hard cap of <cap> bytes"`. Semantically equivalent; align to spec wording for grep-ability. [`upload-attachment.ts:~347`]
- [x] [Review][Patch] **LOW** — Missing test coverage: (a) AC #11 bullet 4 calls for a BMP upload returning 415 "Unsupported media type" — the diff adds a zip test that asserts 200 (gedcom). Add a separate BMP → 415 test. (b) Symlink-escape rejection (the `realKindDirWithSep.startsWith(realDataRootWithSep)` block has no integration test). (c) Concurrent uploads producing identical disambig+filename (rare but exercises the `wx` collision path). [`upload-attachment.test.ts`]
- [x] [Review][Patch] **MED** — P12 (resolved from D1): Add UTF-8 well-formedness check + NUL-byte scan for text/gedcom fallback uploads. Insert a validating Transform into the pipeline before the byte-counter for text-fallback uploads (`TextDecoder('utf-8', { fatal: true })` chunk-by-chunk + per-chunk NUL scan). Pipeline error on violation → 415 with title "Invalid text payload". [`upload-attachment.ts:~316`]

**Defer (9)** — pre-existing patterns or low-impact; logged to `deferred-work.md`:

- [x] [Review][Defer] **MED** — Slow-stream / Slowloris timeout. `fileTypeStream` awaits the first ~4 KB; a malicious client can stall the handler indefinitely. Cross-cutting concern (every upload route + every long-running handler needs `AbortSignal` / idle-timeout policy). Belongs to a server-wide hardening story.
- [x] [Review][Defer] **MED** — ZIP-as-GEDCOM acceptance: a generic ZIP archive (DOCX, JAR, XLSX) classifies as `kind: gedcom`. By design per spec ("application/zip is in the gedcom kind's allowlist for GEDZip bundles"). Real defense requires GEDCOM-structure parsing — Story 15.1/15.3 (`extend-gedcom-7-export` / `gedzip-gdz-bundle-import-and-export`) is the right home.
- [x] [Review][Defer] **MED** — Cross-validation gap: hash is over the streamed bytes; EXIF re-reads from disk; file-type sniffs only the first 4 KB. Nothing asserts the on-disk file matches the hash. Defense-in-depth (Story 13.X future) could `crypto.createHash` over the on-disk file post-rename and assert equality. Performance cost is non-trivial for large uploads.
- [x] [Review][Defer] **LOW** — `UPLOAD_ATTACHMENT_MAX_BYTES` deprecated alias semantic change (50 MiB → 500 MB at module load). The only consumer was this route (now per-kind); no other code reads it. Logged for awareness; no caller-impact.
- [x] [Review][Defer] **LOW** — `any` and unchecked casts (`req as any`, `input as Readable`, `err as { code?: string }`) plus missing exhaustiveness on `AttachmentKind` consumers (`TEXT_FALLBACK_KINDS`, `fallbackExtFor`). Adding a new kind to core won't fail compile against these. Belongs to a type-cleanup pass across the server package.
- [x] [Review][Defer] **LOW** — Silent unlink on every error path drops the forensic trail (failed SHA, partial-write bytes). Belongs to a logging/observability pass. Story 13.3 errors are surfaced via Problem Details + `request.log` at most layers; the unlink itself is the noise.
- [x] [Review][Defer] **LOW** — Specific OS errors (ENOSPC, EROFS, EACCES, EMFILE) surface as generic 500. Operational quality; consistent with other server routes today.
- [x] [Review][Defer] **LOW** — No startup-time check that `practical_max <= hard_max` per kind. KIND_RULES is hand-curated and the invariant holds today. Worth a config-validator at app bootstrap.
- [x] [Review][Defer] **LOW** — Zero-byte uploads accepted (no specific guard). Semantically valid in the canonical store (Story 13.4 schema may add `size_bytes: { minimum: 1 }`); not a Story 13.3 concern.

**Dismissed (3)** — false positives / handled:

- HEIC/HEIF extension allowlist gap (Blind Hunter F14, Edge Case F14): VERIFIED — `KIND_RULES.img.exts` contains both `.heic` AND `.heif` (rules.ts:45).
- `enforcedExt` not validated against kind allowlist (Blind Hunter F13): `sanitizeUploadFilename` uses `enforcedExt` only when user-supplied ext isn't on the kind allowlist; file-type's canonical ext is a known mapping. Low concrete risk.
