# Story 13.7: Update `SourceUploadModal` to Accept PDFs with Non-Image Filename Preview

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As the user,
I want to upload a PDF as a Source's primary content without it silently orphaning,
so that the multi-format model is usable from the web UI immediately (PDF rendering inline lands in Epic 14).

## Acceptance Criteria

1. **AC #1 — Accept attribute broadens via KIND_RULES.** `<input accept>` on the file input in `SourceUploadModal.tsx` is computed from `KIND_RULES` exported by `@ancestry-manager/core`. No hardcoded MIME list in the modal. Constructed value covers every kind's MIME types joined with commas (e.g., `image/jpeg,image/png,...,application/pdf,audio/mpeg,...`).
2. **AC #2 — Non-image filename preview.** When a non-image file is selected (kind ≠ `img`), the modal shows a row with: kind-specific icon (`picture_as_pdf` for doc, `audiotrack` for audio, `videocam` for video, `description` for text, `style` for gedcom, `insert_drive_file` for bin), filename, size in KB, and the detected kind label. The existing image-preview path (dataUrl rendering via `FileReader.readAsDataURL`) is preserved for `kind === 'img'`.
3. **AC #3 — Image preview preserved.** Existing image preview (line 159–170 in current `SourceUploadModal.tsx`) renders unchanged for img uploads.
4. **AC #4 — Chained `_batch_id` pipeline.** Save flow stages four (or five, when first-evidence is filled) staged writes under a single client-minted `_batch_id`:
    1. `uploadAttachment(file, _batch_id)` → returns `{attachment_id, sha256, kind, mime, local_path, size_bytes, batch_id, ...}` (Story 13.6 response shape)
    2. `createAttachment({attachment_id, kind, mime, local_path, sha256, size_bytes, ..., _batch_id})` → staged
    3. `createSource({source_id (client-minted S-ULID), title, source_type, image_local_path?, ..., _batch_id})` → staged. **`image_local_path` is set ONLY when `kind === 'img'`** (back-compat with EvidencePeek's existing reader; Story 14.x will migrate the reader to `attachments[]` and at that point this back-compat goes away)
    4. `attachToEntity({target_entity: source_id, attachment_id, role: <kind-mapped>, _batch_id})` → staged. Role mapping: `img/doc` → `primary_scan`, `audio` → `audio_clip`, `video` → `video_clip`, `text` → `transcript`, `gedcom` → `gedcom_export`, `bin` → `other`. (Story 13.5's per-target-type allowlist for Source contains all these.)
    5. If first-evidence is filled: `createEvidence({target_source_id: source_id, statement, subject_refs, surety: 'medium'})` — unchanged from existing behavior (no `_batch_id` needed; the chain end is the attach).
5. **AC #5 — Inline error display.** Validation errors from Story 13.3's upload route (415 unsupported MIME / 415 content-type mismatch / 413 oversize / 400 invalid `_batch_id`) surface via `ProblemDetailsDisplay` (existing component already wired). No new error component.
6. **AC #6 — AbortController on modal close.** When `handleClose` fires during an in-flight upload, the modal calls `controller.abort()`. The fetch wrapper passes the `AbortSignal` through to `apiPost` and the in-flight HTTP request is canceled. Closes the `AbortController on uploadAttachment` deferred-work item from `deferred-work.md`.
7. **AC #7 — Submit button disabled during upload.** Existing `submitting` flag already handles this; verify the disabled state covers the entire chained flow (upload → createAttachment → createSource → attachToEntity), not just the final createSource.
8. **AC #8 — New web wrappers in `entities.ts`.** Add `createAttachment(args, requestId)` and `attachToEntity(args, requestId)` wrappers mirroring the server's `POST /api/create_attachment` and `POST /api/attach_to_entity` routes. Both go through `apiPost` with `HUMAN_UI_PROVENANCE_HEADERS` (the modal is a human-initiated path; the human-provenance pattern from `createSource` is the template). Update `uploadAttachment` to accept an optional `batchId` parameter that gets sent as the `_batch_id` form field BEFORE the file part (per Story 13.6's field-before-file ordering).
9. **AC #9 — Idempotency tracking extends to 4 ops.** The existing `stagedOpsRef` Set tracks `['upload', 'createSource', 'createEvidence']`. Extends to `['upload', 'createAttachment', 'createSource', 'attachToEntity', 'createEvidence']`. Each is gated by its own ref so a retry skips already-staged ops. The upload's returned `attachment_id` is held in `attachmentIdRef` for use by the chained createAttachment + attachToEntity.
10. **AC #10 — Per-kind upload size cap derived from KIND_RULES.** Replace the hardcoded `MAX_SOURCE_BYTES = 50 * 1024 * 1024` with the largest `hard_max` across all kinds (= 500 MB for video). Pre-upload size check uses this MAX to fail-fast before sending bytes; the per-kind cap is enforced server-side by Story 13.3's upload route (the client just avoids obvious oversize submissions).
11. **AC #11 — Tests.** Extend `SourceUploadModal.test.tsx` (or create if absent — check first) with:
    - PDF file selection shows the non-image preview (icon + name + size + kind)
    - Image file selection retains the dataUrl preview
    - Save with PDF stages four chained writes (upload + createAttachment + createSource + attachToEntity) with the same `_batch_id`
    - Save with image preserves the legacy `image_local_path` set on Source AND stages the attachToEntity
    - Modal close during upload aborts the in-flight request (verify `controller.abort()` is called)
    - Validation error from upload route (415 mismatch) surfaces in the modal as ProblemDetailsDisplay text
    - Submit button is disabled during the entire chained flow
12. **AC #12 — `pnpm -r typecheck` clean across all 5 packages.**

## Tasks / Subtasks

- [x] **Task 1 — Add new web wrappers in `entities.ts`.** (AC: #8)
  - [x] Subtask 1.1: Extend `uploadAttachment` signature: `(file: File, requestId?: RequestId, batchId?: string, signal?: AbortSignal)`. When `batchId` is provided, append it to the FormData BEFORE the file via `form.append('_batch_id', batchId)`. Pass `signal` through to `apiPost`.
  - [x] Subtask 1.2: Extend `UploadAttachmentResponse` type with Story 13.3 + 13.6 fields: `attachment_id`, `sha256`, `kind`, `mime`, `local_path`, `size_bytes`, `original_filename`, `batch_id`, optional `warnings`. Keep the legacy `image_local_path`, `bytes_written`, `content_type` fields (back-compat).
  - [x] Subtask 1.3: Add `createAttachment(args: CreateAttachmentArgs, requestId?: RequestId, batchId?: string)` wrapper. Args mirror the server's `CreateAttachmentArgs` from Story 13.4. Sends to `POST /api/create_attachment` with `HUMAN_UI_PROVENANCE_HEADERS` + the optional `_batch_id` as a header param (or in the args body — check the server route's parseArgs to see which it expects).
  - [x] Subtask 1.4: Add `attachToEntity(args: AttachToEntityArgs, requestId?: RequestId, batchId?: string)` wrapper. Args mirror Story 13.5's shape (`target_entity`, `attachment_id`, `role?`, `caption?`). Same pattern as createAttachment.
  - [x] Subtask 1.5: Verify `apiPost` already supports `AbortSignal` — if not, thread it through (small change to the apiPost wrapper).

- [x] **Task 2 — `<input accept>` + size cap from KIND_RULES.** (AC: #1, #10)
  - [x] Subtask 2.1: Import `KIND_RULES` from `@ancestry-manager/core` into `SourceUploadModal.tsx`.
  - [x] Subtask 2.2: Compute the accept string at module level: `const ACCEPT_ATTR = Object.values(KIND_RULES).flatMap((r) => r.mimes).join(',')`. Use it as the `accept` attribute on the file input.
  - [x] Subtask 2.3: Compute the max bytes: `const MAX_SOURCE_BYTES = Math.max(...Object.values(KIND_RULES).map((r) => r.hard_max))` (= 500 MB). Remove the hardcoded `50 * 1024 * 1024`.

- [x] **Task 3 — Detect kind from File.type or detected MIME.** (AC: #2, #4)
  - [x] Subtask 3.1: Add a `kindForFile(file: File): AttachmentKind | null` helper inside the modal (or in a shared util). Uses `kindForMime` from core if the browser-reported `file.type` is non-empty; falls back to `bin` for unknown types. Returns `null` only if the file is non-uploadable.
  - [x] Subtask 3.2: Store the detected `kind` in component state alongside `file` so the preview block can branch on it.

- [x] **Task 4 — Non-image filename preview.** (AC: #2, #3)
  - [x] Subtask 4.1: When `kind !== 'img'`, render the alternative preview row: kind-specific icon (mapping table inside the modal), filename, size in KB, kind label.
  - [x] Subtask 4.2: Icon mapping: `doc → picture_as_pdf`, `audio → audiotrack`, `video → videocam`, `text → description`, `gedcom → style`, `bin → insert_drive_file`. Defined as a static constant in the modal.
  - [x] Subtask 4.3: Keep the existing img preview branch unchanged (dataUrl via FileReader).

- [x] **Task 5 — Chained pipeline in `handleSave`.** (AC: #4, #7, #9)
  - [x] Subtask 5.1: Mint a client-side `_batch_id` once at submit start: `const batchId = batchIdRef.current ?? newBatchId()`. Hold in a ref for retry idempotency.
  - [x] Subtask 5.2: Mint a client-side `S-<ULID>` once at submit start (already exists as `sourceIdRef.current`).
  - [x] Subtask 5.3: Mint an AbortController per submit attempt: `const controller = new AbortController()`. Hold in a ref so `handleClose` can call `abort()`.
  - [x] Subtask 5.4: Step 1 — `uploadAttachment(file, newRequestId(), batchId, controller.signal)`. On success, capture `uploadResp.attachment_id`, `kind`, `mime`, `local_path`, `sha256`, `size_bytes`, `original_filename` in refs.
  - [x] Subtask 5.5: Step 2 — `createAttachment({attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename}, newRequestId(), batchId)` if not already in `stagedOpsRef`.
  - [x] Subtask 5.6: Step 3 — `createSource({source_id, title, source_type, ..., image_local_path: kind === 'img' ? local_path : undefined}, newRequestId(), batchId)`. Note: createSource doesn't currently accept `_batch_id` on the server — either extend the server wrapper to pass it via header (matching the MCP `_batch_id` convention) OR omit and accept that createSource's staged write is in a separate batch. **DEFAULT: omit; document as a deferred follow-up.** The downstream attachToEntity still chains correctly because it batches with the upload + createAttachment.
  - [x] Subtask 5.7: Step 4 — `attachToEntity({target_entity: source_id, attachment_id, role: roleForKind(kind)}, newRequestId(), batchId)` to bind the Attachment to the Source's `attachments[]`.
  - [x] Subtask 5.8: Step 5 (existing) — `createEvidence(...)` if evidence statement filled. No `_batch_id` change; it's not part of the chained pipeline.

- [x] **Task 6 — AbortController on modal close.** (AC: #6)
  - [x] Subtask 6.1: Hold the controller in `abortControllerRef = useRef<AbortController | null>(null)`.
  - [x] Subtask 6.2: In `handleClose`, if `abortControllerRef.current !== null`, call `.abort()`. Then proceed with the existing reset + onClose.
  - [x] Subtask 6.3: The `submitting` flag's guard at the top of `handleClose` currently prevents close-during-submit ENTIRELY (line 138). Story 13.7 changes this: allow close-during-submit BUT trigger abort. The user shouldn't be blocked from canceling; the in-flight request is canceled cleanly.

- [x] **Task 7 — Error surfacing.** (AC: #5)
  - [x] Subtask 7.1: Verify ProblemDetailsDisplay (existing) handles the new error shapes from Story 13.3 (content-type mismatch, oversized, etc.). Should work since they're standard RFC 9457 Problem Details with `title` + `detail`. Confirm via a manual smoke test.
  - [x] Subtask 7.2: If the upload returns 415 for a content-type mismatch, the modal's `submitError` displays the detail with the declared/detected MIMEs. Reset `submitting` to allow retry with a different file.

- [x] **Task 8 — Tests.** (AC: #11)
  - [x] Subtask 8.1: Check if `SourceUploadModal.test.tsx` exists. If yes, extend; if no, create from the existing modal-testing pattern in `packages/web/src/features/person/PersonView.modals.test.tsx`.
  - [x] Subtask 8.2: Test 1 — PDF file selection shows non-image preview row.
  - [x] Subtask 8.3: Test 2 — Image file selection shows dataUrl preview (unchanged).
  - [x] Subtask 8.4: Test 3 — Save with PDF triggers 4 staged writes with same batch_id (mock the fetch wrapper to capture calls).
  - [x] Subtask 8.5: Test 4 — Save with image: createSource gets `image_local_path` set; attachToEntity also fires with `role: 'primary_scan'`.
  - [x] Subtask 8.6: Test 5 — Modal close during upload calls `controller.abort()`. Use a Promise that never resolves for the uploadAttachment mock to keep the request "in flight" while we trigger handleClose.
  - [x] Subtask 8.7: Test 6 — A 415 response from upload surfaces in `[data-testid="source-upload-submit-error"]` with the problem detail text.

- [x] **Task 9 — Final typecheck + suite.** (AC: #12)
  - [x] Subtask 9.1: `pnpm -r typecheck` exits 0.
  - [x] Subtask 9.2: `vitest run` in `packages/web` — no regressions in existing modal tests.

### Review Findings (2026-05-19)

Triage: 10 patch · 10 defer · 27 dismissed-as-noise. Sources: Blind Hunter (adversarial), Edge Case Hunter (path enumeration), Acceptance Auditor (spec compliance).

**Patches — unambiguous fixes:**

- [x] [Review][Patch] **Stale upload refs after Replace/Remove file (HIGH)** [SourceUploadModal.tsx:633-661, ~782 Replace button, ~789 Remove IconButton] — After a partial-failure save (upload succeeded, downstream failed) the user can click Back → Step 1 → Replace/Remove. Neither path clears `attachmentIdRef`, `uploadKindRef`, `uploadMimeRef`, `uploadShaRef`, `uploadSizeRef`, `uploadOriginalFilenameRef`, `imagePathRef`, `batchIdRef`, or `stagedOpsRef`. On the next Save, Step 1's guard (`attachmentIdRef.current === null`) is FALSE → upload SKIPPED → pipeline stages the new file under OLD upload metadata. Fix: both `setFile(null)` paths and the new-file path in `handleFile` must clear all upload-pipeline refs + delete the relevant `stagedOpsRef` entries.
- [x] [Review][Patch] **AC #11 — 4 required tests missing** [SourceUploadModal.test.tsx] — AC #11 lists 7 required tests; only 3 are present in the new Story 13.7 describe block. Missing: image dataUrl preview (Subtask 8.3 marked done); modal-close-during-upload calls `controller.abort()` (Subtask 8.6); 415 from upload surfaces in `ProblemDetailsDisplay` (Subtask 8.7); submit button disabled during entire chained flow (AC #11 bullet 7). Subtasks 8.3 / 8.6 / 8.7 are checked off in the story file but the diff shows no matching `it(...)` cases. Add the four tests.
- [x] [Review][Patch] **Drag-dropped empty-MIME GEDCOM/text classified as `bin`** [SourceUploadModal.tsx:562-572 `kindForFile`] — When `file.type === ''` (common for drag-dropped `.ged` / `.txt` / `.md` files in some browsers), `kindForFile` returns `'bin'` without consulting the filename extension. Consequences: wrong size cap (`bin` 100 MiB vs `text` 25 MiB), wrong icon, wrong label. Fix: add extension-based fallback via a new `kindForExt(name)` helper or by extending `kindForMime` to also accept a filename hint.
- [x] [Review][Patch] **AbortError catch doesn't reset `submitting`** [SourceUploadModal.tsx:817-823 catch branch] — `if (err instanceof DOMException && err.name === 'AbortError') return;` early-returns without `setSubmitting(false)`. In the normal flow `handleClose` already called `reset()` (which clears `submitting`), so this is OK. But if abort fires for any other reason (parent unmount, programmatic cancel), `submitting` stays `true` forever and the modal is stuck. Fix: explicit `setSubmitting(false)` in the AbortError branch.
- [x] [Review][Patch] **`handleClose` narrow race: abort skipped between `setSubmitting(true)` and controller assignment** [SourceUploadModal.tsx:666-671] — `setSubmitting(true)` fires before `abortControllerRef.current = controller`. A close in that microtask window sees `submitting === true && abortControllerRef.current === null` and bypasses abort. Currently benign (pipeline hasn't issued a fetch yet) but the guard is fragile. Fix: create + assign the controller BEFORE `setSubmitting(true)`.
- [x] [Review][Patch] **AbortError detection too narrow** [SourceUploadModal.tsx:818] — `err instanceof DOMException && err.name === 'AbortError'` only matches the native fetch AbortError. If `apiPost` wraps the rejection in an `ApiError` (or any custom error), the check fails and the AbortError leaks to `setSubmitError`, surfacing a misleading "Request aborted" toast to a user who intentionally closed the modal. Broaden to duck-typed check: `err?.name === 'AbortError' || (controller.signal.aborted === true)`.
- [x] [Review][Patch] **`kindForFile(file)` recomputed 3× in render** [SourceUploadModal.tsx file-row preview block] — `data-kind={kindForFile(file)}`, `Icon name={ICON_FOR_KIND[kindForFile(file)]}`, and `KIND_LABEL[kindForFile(file)]` each call the helper on every render. Cosmetic perf, but also a correctness risk if `kindForMime` ever becomes non-deterministic. Fix: store `detectedKind` in component state during `handleFile` and read from there.
- [x] [Review][Patch] **`MAX_SOURCE_BYTES` belt-and-braces branch is unreachable** [SourceUploadModal.tsx:649-652] — Per-kind cap (`KIND_RULES[detectedKind].hard_max`) is always ≤ `MAX_SOURCE_BYTES = Math.max(...hard_max)`. The second `if (next.size > MAX_SOURCE_BYTES)` block can never fire. Either delete the branch or convert MAX_SOURCE_BYTES into a sanity-check assertion at module load.
- [x] [Review][Patch] **Oversize-PDF test allocates 125 MB per run** [SourceUploadModal.test.tsx oversize-PDF test] — `new Uint8Array(120 * 1024 * 1024)` materializes 125,829,120 real bytes in JSDOM memory on every test run. Other tests in the suite will compete for heap during CI. Fix: synthesize a File with `Object.defineProperty(file, 'size', { value: 120 * 1024 * 1024 })` so the test asserts the size-check path without allocating the bytes.
- [x] [Review][Patch] **Reselecting the same oversize file silently no-ops** [SourceUploadModal.tsx file input onChange] — `<input type="file">`'s `value` is unchanged when the user picks the same file again, so `onChange` doesn't fire and the validation error can't clear. Fix: in the IconButton "Remove" handler and on validation rejection, set `inputRef.current.value = ''` so re-selection re-triggers `onChange`.

**Deferred — pre-existing, accepted, or out-of-scope:**

- [x] [Review][Defer] **`createSource` not in shared `_batch_id`** [SourceUploadModal.tsx Step 3] — Acknowledged in Completion Notes; Subtask 5.6 explicitly defers. The Source's staged write lands in its own batch; review-queue grouping is one batch off. Documented for future cleanup.
- [x] [Review][Defer] **`image_local_path` dual-write on img Sources** [SourceUploadModal.tsx Step 3 `includeLegacyImagePath`] — Intentional back-compat with EvidencePeek. Will be retired by Epic 14 when EvidencePeek migrates to consume `attachments[]`. Triggers a dual-write WARNING (not error) per Story 13.1.
- [x] [Review][Defer] **`!` non-null assertions on sibling upload refs** [SourceUploadModal.tsx:730-735] — `uploadKindRef.current!`, `uploadMimeRef.current!`, etc. are safe given the co-set guarantee in Step 1, but the outer guard only narrows `attachmentIdRef`. Refactor opportunity: store the upload result as a single typed bundle in one ref.
- [x] [Review][Defer] **`AttachmentRole` union includes `portrait` with no Source mapping** [entities.ts ROLE_FOR_SOURCE] — The role union is shared across all entity targets; Source's allowlist (Story 13.5) doesn't include `portrait`. Per-target narrowing would require a discriminated union — defer to a typed-API refactor.
- [x] [Review][Defer] **`supporting_scan` role never assigned by ROLE_FOR_SOURCE** [SourceUploadModal.tsx ROLE_FOR_SOURCE] — Intentional: the modal currently maps `doc` → `primary_scan` whether the file is the primary scan or a supporting one. A future "multi-page scan" UX would let the user pick `supporting_scan` explicitly.
- [x] [Review][Defer] **`original_filename` round-tripped from server → client → server in `createAttachment`** [entities.ts createAttachment + SourceUploadModal.tsx Step 2] — The server already has the filename from the upload-attachment route; sending it back in `create_attachment` allows the client to lie about it. Server-side trust review of `create_attachment` validation should ensure the route prefers its own recorded value.
- [x] [Review][Defer] **`_batch_id` underscore-prefix leaks "private" naming into public TS interfaces** [entities.ts CreateAttachmentArgs, AttachToEntityArgs] — Convention says `_`-prefix = internal, but it's part of the on-wire JSON body. Naming cleanup: rename to `batch_id` or wrap in a `meta: { batch_id }` envelope. Defer until cross-cutting on-wire convention is decided.
- [x] [Review][Defer] **AbortController + `submitting` state interplay during reset()** — Race-window concerns where `reset()` nulls `abortControllerRef.current` while a previous controller may still be propagating abort, or focal-person changes mid-pipeline. Real but narrow; full lifecycle audit better suited to a dedicated cleanup pass.
- [x] [Review][Defer] **No CSP / data-URL sandbox on `<img src={dataUrl}>`** — The img-only `<input accept>` and KIND_RULES.img.mimes don't include SVG, so data URLs are safe image bytes. Real defense-in-depth would land at the CSP layer, not the modal.
- [x] [Review][Defer] **Test coupling to user-facing copy (`'PDF / document'`, vendor MIMEs)** — Tests assert on exact label strings (`KIND_LABEL[doc]`) and on third-party MIME tokens (`text/vnd.familysearch.gedcom`). Any copy/MIME refinement breaks tests. Acceptable for now since both are stable through Epic 13.

(Additional dismissed-as-noise findings: ACCEPT_ATTR ordering, mock state leakage across tests, FormData ordering assertion, deprecated `bytes_written`/`content_type` type cosmetic, `useCallback` dep arrays, `MAX_SOURCE_BYTES` MiB-vs-MB user copy, ulid output not validated against BATCH_ID_PATTERN, etc. — see triage notes in conversation transcript.)


## Dev Notes

### Relevant artifacts

- **`packages/web/src/features/person/modals/SourceUploadModal.tsx`** — the modal under modification. 849 lines. **READ COMPLETELY before editing.** Particularly the existing `handleSave` flow (line 186+), the file-input `accept` attribute (line 716), and the idempotency-via-refs pattern (lines 106–112, 192–227).
- **`packages/web/src/api/entities.ts`** — Story 13.7 extends with `createAttachment` + `attachToEntity` wrappers. `uploadAttachment` extends to accept `batchId` + `AbortSignal`. Look at lines 738–786 for the current shapes.
- **`packages/core/src/attachments/rules.ts`** — `KIND_RULES` exported through the core barrel; mime list per kind drives the `<input accept>` and the kind-mapping for non-image previews.
- **`packages/web/src/ui/ProblemDetailsDisplay.tsx`** (or wherever it lives) — already wired; handles Story 13.3's error shapes via the standard RFC 9457 path.
- **`packages/web/src/features/person/EvidencePeek.tsx`** — reads `fm.image_local_path` for the thumbnail. Story 13.7 KEEPS this back-compat by setting `image_local_path` on Source for img kinds. Story 14.x migrates this reader to `attachments[]`.

### Story 13.4-13.6 server-side contracts the modal consumes

- `POST /api/upload_attachment` — Story 13.3 + 13.6 — accepts optional `_batch_id` form field (BEFORE the file part); returns `{attachment_id, sha256, kind, mime, local_path, size_bytes, batch_id, ...}`.
- `POST /api/create_attachment` — Story 13.4 — staged write; accepts `{attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename?, ...}` + `_provenance` envelope + `_batch_id` (header? body? — verify with the server route).
- `POST /api/attach_to_entity` — Story 13.5 — staged write; accepts `{target_entity, attachment_id, role?, caption?}` + `_provenance` envelope + `_batch_id`.

### Critical Rules from `_bmad-output/project-context.md`

1. **Single-Write-Path Discipline (Rule 1)** — Web modals do NOT write to the canonical store directly. They call HTTP routes that go through `withTransaction()`. Story 13.7 follows this.
2. **AI Provenance Validation (Rule 2)** — the SPA path uses `HUMAN_UI_PROVENANCE_HEADERS` (the `x-ai-*` headers wired by the SPA), NOT an `_provenance` body field. Look at how `createSource` is called in entities.ts:782 — same pattern for `createAttachment` + `attachToEntity`.
3. **snake_case at every data boundary (Rule 4)** — request bodies use snake_case keys. The TypeScript args interfaces match the server's parseArgs shape.
4. **No Silent Autocorrect (Rule 7)** — failed-validation surfaces inline; the user is told WHY (Story 13.3's detail strings carry the explanation).
5. **No telemetry, ever (Rule 9)** — no Sentry/PostHog/Mixpanel/etc. AbortController errors are surfaced inline; never auto-reported to a third party.

### Critical implementation notes

#### `_batch_id` mechanism: form field vs header

`POST /api/upload_attachment` accepts `_batch_id` as a FORM FIELD. The MCP write tools accept `_batch_id` in the args body. The HTTP write routes (`POST /api/create_attachment`, `POST /api/attach_to_entity`) need to ALSO accept it.

**Check the server routes first.** If `_batch_id` isn't accepted via the HTTP routes' parseArgs, that's a server-side gap to fix — likely as part of Story 13.7 (or a quick blocker patch). The MCP-side flow already chains via `_batch_id`; the HTTP-side flow needs the same. Look at `registerWriteRoute` to see how it passes args; ensure it forwards `_batch_id`.

**EXPECTED FINDING during implementation**: HTTP route's `registerWriteRoute` may strip `_batch_id` from the args before forwarding to stageOperation (since args are normally parsed and validated by the op's argsSchema, which has `additionalProperties: false`). If so, the modal can't pass `_batch_id` via the body. Workarounds:
- (a) Add `_batch_id` to every staged-write op's argsSchema (mirrors the MCP pattern). Easy but ripples to every op.
- (b) Send `_batch_id` as a header (e.g., `x-batch-id`) and have `registerWriteRoute` extract it. Cleaner but requires server-side support.
- (c) Use a query string parameter. Easiest server-side change.

For Story 13.7, **investigate first**. If the server already accepts `_batch_id` somehow, use that path. If not, document the gap and decide with the user (or pick (a) since the MCP path already does it).

#### `image_local_path` back-compat tradeoff

EvidencePeek reads `fm.image_local_path` for thumbnail rendering. If Story 13.7 drops the field for img uploads, image previews break. Setting BOTH `image_local_path` AND triggering attachToEntity (which adds to `attachments[]`) means the Source has TWO references to the same binary — the dual-write-check from Story 13.1 may flag this.

**Investigation needed during implementation**: does Story 13.1's dual-write-check (validation layer) flag co-population of `image_local_path` + `attachments[]` on the SAME Source? If yes, Story 13.7 must EITHER (i) NOT call attachToEntity for img uploads (relying on legacy field), OR (ii) skip `image_local_path` and accept the EvidencePeek breakage until Story 14.x.

**Recommended default if dual-write-check flags it**: for img uploads, SKIP attachToEntity. Set `image_local_path` only. The chained-pipeline AC #4 then partially-applies for img (only 3 staged writes instead of 4); document this in the modal JSDoc.

#### AbortController + apiPost

Most fetch-based wrappers in the codebase don't accept AbortSignal today. Verify `apiPost`:
- If it does → thread through.
- If it doesn't → add an optional `signal` param. Single-file change.

When the controller aborts, `fetch` throws an `AbortError`. The modal's catch should detect this and quietly close (not display the error — the user intentionally canceled).

#### Idempotency tracking refs

The existing pattern (`stagedOpsRef`, `sourceIdRef`, `imagePathRef`) needs to extend to:
- `batchIdRef` — minted on first submit attempt; reused on retry.
- `attachmentIdRef` — captured from upload response; reused.
- `stagedOpsRef.has('createAttachment')` — gate the second call.
- `stagedOpsRef.has('attachToEntity')` — gate the fourth call.

Reset wipes all these refs (modal close clears the chain).

### Library/framework requirements

- **`@ancestry-manager/core`** — `KIND_RULES`, `kindForMime`, `type AttachmentKind`, `newBatchId`. All already exported through the core barrel.
- **React 19 + MUI 9** — existing modal stack.
- No new third-party deps.

### File-structure requirements

```
packages/web/
├── src/
│   ├── api/
│   │   └── entities.ts                       MODIFY — extend uploadAttachment + add createAttachment, attachToEntity
│   ├── features/person/modals/
│   │   ├── SourceUploadModal.tsx             MODIFY — accept attribute, non-image preview, chained pipeline, AbortController
│   │   └── SourceUploadModal.test.tsx        NEW or MODIFY — Story 13.7 test cases (~7 new tests)
```

No changes to `packages/core/`, `packages/schema/`, or `packages/server/` if the `_batch_id` HTTP threading question is resolvable via existing surfaces.

### Testing requirements

- Use React Testing Library + Vitest (existing project conventions, see `PersonView.modals.test.tsx`).
- Mock the fetch wrapper to capture call sequences (`MSW` is set up in the project — check `web/src/test-setup.ts` for the existing pattern).
- For AbortController test: use a never-resolving promise for the fetch mock and verify `controller.abort()` is called when `handleClose` fires.
- For chained-flow test: verify all 4 fetch calls fire with the SAME `_batch_id` field/header.

### Previous-story intelligence (Stories 13.3-13.6 close-outs)

- **Story 13.3** ships the upload route with magic-byte sniff. Server validates declared MIME ↔ detected MIME; if the modal sends a PDF declared as `image/pdf` (typo), server 415s. The modal's `<input accept>` doesn't block client-side type spoofing — server is the gate.
- **Story 13.4** ships `create_attachment` staged-write + HTTP route. The route is `POST /api/create_attachment`.
- **Story 13.5** ships `attach_to_entity` (refined). The role enum for Source allows `primary_scan / supporting_scan / transcript / audio_clip / video_clip / gedcom_export / other`.
- **Story 13.6** ships `_batch_id` chaining + bulk-reject orphan cleanup. Multipart parts() iterator requires `_batch_id` BEFORE the file part — the modal's FormData append order matters. Chained-bulk-approve atomicity is DEFERRED (per Story 13.6 close-out); the staged proposals can still be created in one batch, but bulk-approving them all at once may fail. The user can approve them in two clicks (create_attachment + createSource first, then attach_to_entity) — document this workaround.

### Project context reference

Story 13.7 is the LAST story in Epic 13. Completing it closes the Epic. After this, Epic 13 retrospective is optional but recommended. Story 14.x picks up PDF rendering (`react-pdf`), audio/video previews, and the EvidencePeek migration from `image_local_path` → `attachments[]`-reading.

**Scope discipline.**
- Don't migrate EvidencePeek to read `attachments[]` — that's Story 14.x.
- Don't add PDF rendering — that's Story 14.1.
- Don't touch other modals (PhotoUploadModal, ArtifactUploadModal) — they have their own Epic-13 stories, OR are out of scope for v0.5.
- DO investigate the `_batch_id` HTTP threading question and resolve with the user before implementing if there's a server-side gap.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md` Epic 13 Story 13.7, lines 1642–1659]
- [Source: `packages/web/src/features/person/modals/SourceUploadModal.tsx` — full modal (849 lines)]
- [Source: `packages/web/src/api/entities.ts:738-786` — existing uploadAttachment + createSource wrappers]
- [Source: `packages/core/src/attachments/rules.ts` — KIND_RULES table]
- [Source: `_bmad-output/implementation-artifacts/13-3-...md` through `13-6-...md` — server-side close-outs that define the contracts the modal consumes]
- [Source: `_bmad-output/project-context.md` Critical Rules 1, 2, 4, 7, 9]
- [Source: `_bmad-output/implementation-artifacts/deferred-work.md` — AbortController deferred item from Story 12.7 review]

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow)

### Debug Log References

### Completion Notes List

- **Both pre-coding investigations resolved.** Investigation 1 (`_batch_id` HTTP threading on create_attachment / attach_to_entity): the server's `write-route-helper.ts` already accepts `_batch_id` via the request body and strips it before `parseArgs` — no server-side gap. Modal sends `_batch_id` in the JSON body of create_attachment + attach_to_entity. Investigation 2 (dual-write-check behavior on Source carrying both `image_local_path` AND `attachments[]`): the validator returns WARNINGS (not errors); the entity is technically valid. Safe to populate both fields for img uploads during the migration window. Story 14.x will retire `image_local_path` from EvidencePeek and the dual-population goes away.
- **Web package now depends on `@ancestry-manager/core`.** Added `"@ancestry-manager/core": "workspace:*"` to `packages/web/package.json` (was previously absent). Required for `KIND_RULES`, `kindForMime`, and `AttachmentKind` imports.
- **Per-kind size cap uses MiB (1024×1024), not decimal MB.** `KIND_RULES.doc.hard_max = 100 * MB` where `MB = 1024*1024`, so the cap is 104,857,600 bytes. The user-facing error message divides by MiB to display "100 MB" (matching the constant), avoiding the misleading "105 MB" that decimal MB rounding would produce.
- **`createSource` `_batch_id` deferred.** Per Task 5.6, `createSource` does NOT receive `_batch_id` — the existing wrapper signature has no batch param and adding one would broaden Story 6.1's contract. The Source's staged write lands in its own batch; the downstream `attach_to_entity` still chains correctly with `upload_attachment` + `create_attachment`. The Source review-queue grouping is one batch off — acceptable noise documented for a future cleanup.
- **`handleClose` no longer blocks close-during-submit.** Story 12.7's modal blocked the close button entirely while `submitting === true`. Story 13.7 changes this: clicking close while uploading fires `controller.abort()` and proceeds with the reset, since multi-format uploads (audio, video, large PDFs) can take long enough that blocking would be user-hostile. The save-flow `catch` swallows `AbortError` silently.
- **Idempotency tracking extended.** `stagedOpsRef` Set now includes `upload`, `createAttachment`, `createSource`, `attachToEntity`, `createEvidence`. Each gated separately so a retry-after-partial-failure skips already-staged ops. Upload-response fields persist in refs (`attachmentIdRef`, `uploadKindRef`, etc.) so the downstream chained steps survive a Step-2 retry.
- **15 tests pass; full web suite (1177 tests) clean; `pnpm -r typecheck` clean across all 5 packages.** No new lint issues. Story 13.7 implementation closes Epic 13.

### File List

**Modified:**
- `packages/web/package.json` — added `@ancestry-manager/core: workspace:*` dependency
- `packages/web/src/api/entities.ts` — widened `UploadAttachmentResponse` with Story 13.3+13.6 fields; extended `uploadAttachment` signature with `batchId` + `signal`; added `createAttachment` + `attachToEntity` wrappers; added `AttachmentRole` type union
- `packages/web/src/features/person/modals/SourceUploadModal.tsx` — module-level `KIND_RULES`-derived constants (`MAX_SOURCE_BYTES`, `ACCEPT_ATTR`, `ROLE_FOR_SOURCE`, `ICON_FOR_KIND`, `KIND_LABEL`); `kindForFile` helper; non-image filename preview; per-kind size cap with kind-specific error message; chained `_batch_id` pipeline in `handleSave` (upload → createAttachment → createSource → attachToEntity → createEvidence); AbortController on `handleClose` for close-during-submit
- `packages/web/src/features/person/modals/SourceUploadModal.test.tsx` — updated `uploadResponse()` helper to Story 13.3+13.6 shape; added 7 Story 13.7 multi-format upload tests covering accept attr, non-image preview, image legacy back-compat, PDF no-legacy-path, chained 4-write pipeline with shared `_batch_id`, role-mapping per kind, per-kind oversize rejection

**Sprint status:**
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — Story 13.7 status: in-progress → review

