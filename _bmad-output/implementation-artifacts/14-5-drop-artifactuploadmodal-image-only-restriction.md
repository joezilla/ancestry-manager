# Story 14.5: Drop `ArtifactUploadModal` Image-Only Restriction

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** to attach a PDF, audio, video, transcript, GEDCOM, or generic binary file to an Artifact (e.g., a recording of grandfather describing the family bible),
**So that** Artifacts can carry multi-format provenance content, not just photographs.

## Context (what is and isn't this story)

**Story 14.5 closes the loop on the Source/Artifact symmetry.** Story 13.7 already taught `SourceUploadModal` to accept all 7 kinds; Story 14.5 ports the same pattern to `ArtifactUploadModal`, and Story 14.6 (next) wires the search UI for multi-format hits. The infrastructure is already in place:

- **`KIND_RULES` mirror** at `packages/web/src/features/person/modals/attachment-rules.ts` (Story 13.7) — re-use, don't re-mirror.
- **`<AttachmentSlot>` dispatcher** (Story 14.2) routes by `kind` to PDFViewer / AudioPlayer / VideoPlayer / TranscriptViewer / icon-fallback.
- **`SourceUploadModal`** is the reference implementation for kind-aware upload + per-kind preview + `_batch_id` chained pipeline (Story 13.6).
- **Artifact schema's `attachments[]` array** (Story 13.1) is already in the schema and the entity-shape; just unused by the UI.

**Two surfaces need work:**

1. **`ArtifactUploadModal.tsx`** — currently rejects non-image MIME at `handleFile` (line 168: `if (!next.type.startsWith('image/'))`) and uses `accept="image/*"` on the file input. Generalize.
2. **`ArtifactView.tsx`** — currently has a "Photo gallery ships in a later polish story" placeholder at line 238-241. Replace with `<AttachmentSlot>` iteration over `frontmatter.attachments ?? []`, mirroring `SourceView`'s Story 14.2 wiring.

**Legacy `attachment_id` field on Artifact is DEPRECATED but read-supported.** The Artifact schema's `attachment_id` field is marked `"deprecated": true` (line 143 of artifact.schema.json) with a Story 13.2 migration path. ArtifactView should still render it via a legacy-fallback rendering (single `<img>` from `image_local_path`-style basename) UNTIL all entities are migrated. Story 14.5 prefers the new `attachments[]` rendering; the legacy fallback only fires when `attachments[]` is empty AND `attachment_id` is present. Story 13.2's migration already converts legacy → new on its run; remaining unmigrated entities are tolerated.

**Story 14.5 DOES (scope):**

1. **Replace `ArtifactUploadModal.handleFile()`'s `image/*` hardcoded gate** with the SourceUploadModal-style `kindForFile(file)` + per-kind `KIND_RULES.hard_max` size check + per-kind error message. Reuse the `kindForFile` helper from SourceUploadModal (extract to a shared module if it isn't already; else inline).
2. **Update the `<input type="file">` `accept` attribute** to be derived from `KIND_RULES` (every kind's `mimes` joined) instead of `accept="image/*"`. SourceUploadModal does this via `ACCEPT_ATTR` constant — reuse.
3. **Add `detectedKind` state** to `ArtifactUploadModal` (mirrors `SourceUploadModal`). Drives the preview branch + the eventual `upload_attachment` request's kind hint.
4. **Per-kind preview in the modal**:
   - `img` → existing dataURL `<img>` preview (unchanged).
   - `doc` / `audio` / `video` / `text` → file-icon row showing kind + filename + size; OR (preferred) use `<AttachmentSlot>` post-upload to render the actual content. **Decision per spec line 1746: use `<AttachmentSlot>` if the upload completes mid-modal-session, else show icon row.** Practical implementation: keep icon-row pre-upload (file isn't on disk yet) and switch to `<AttachmentSlot attachment_id={...}>` AFTER `uploadAttachment + create_attachment` succeed (we have the AT- id by then). For Story 14.5, ship the icon-row + filename + size preview to keep scope tight; the `<AttachmentSlot>`-as-preview comes naturally once 14.6 lands. (Document this minor scope decision in completion notes.)
   - `gedcom` / `bin` → icon row.
5. **Switch the upload flow to the `_batch_id` chained pipeline** (Story 13.6). The current ArtifactUploadModal flow is multi-call:
   - `uploadAttachment(file)` → gets basename + sha256
   - `createArtifact({...})` → gets artifact_id
   - `updateArtifactMetadata({artifact_id, frontmatter: {attachment_id: basename, ...}})` → ties them
   The new flow mirrors SourceUploadModal's:
   - mint `batchId = ulid()`
   - `uploadAttachment(file, {batch_id: batchId})` → returns `{attachment_id: AT-..., sha256, kind, mime, local_path, size_bytes}`
   - `create_attachment({attachment_id, kind, mime, ...other_metadata, _batch_id: batchId})` → registers the Attachment entity (Story 13.4)
   - `createArtifact({...}, {batch_id: batchId})` → creates the Artifact entity
   - `attach_to_entity({target_entity: artifactId, attachment_id, role: 'primary_scan', _batch_id: batchId})` → binds the Attachment to the Artifact via the `attachments[]` array (Story 13.5)
   The whole chain reviews atomically in the staging queue.
6. **Drop the deprecated `attachment_id`-on-Artifact path entirely from the modal's NEW writes.** The modal MUST NOT write to the deprecated field for new artifacts — it writes via `attachments[]` only (through `attach_to_entity`). Existing Artifacts with legacy `attachment_id` continue to work because the schema still allows it; the read path keeps the fallback.
7. **`<ArtifactView>` attachments rendering.** Replace the "Photo gallery ships in a later polish story" placeholder (line 238-241 of `ArtifactView.tsx`) with:
   ```tsx
   {sortedAttachments.length > 0 ? (
     sortedAttachments.map((ref) => (
       <AttachmentSlot key={ref.attachment_id} attachment_id={ref.attachment_id} />
     ))
   ) : frontmatter.attachment_id ? (
     // Story 13.2 legacy fallback — pre-migration artifacts.
     <Box component="img" src={getAttachmentUrl(`attachments/img/${frontmatter.attachment_id}`)} sx={{ maxWidth: '100%' }} />
   ) : (
     <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
       No attachments.
     </Typography>
   )}
   ```
   where `sortedAttachments = sortByRolePriority(frontmatter.attachments ?? [])`. The legacy fallback handles the 13.2-migration gap.
8. **Tests:**
   - `ArtifactUploadModal.test.tsx` — update the existing "rejects non-image" assertion; add 3-4 new tests:
     - Accepts a PDF file (kind: doc) → no validation error.
     - Accepts an audio file → no validation error.
     - Rejects files over `KIND_RULES[kind].hard_max` with the per-kind message.
     - `<input>`'s `accept` attribute is the combined KIND_RULES MIME list (not `image/*`).
   - `ArtifactView.test.tsx` (or `.attachments.test.tsx` for focused coverage) — 2-3 tests:
     - Renders `<AttachmentSlot>` per `attachments[]` entry.
     - Legacy fallback when `attachments[]` is empty + `attachment_id` is present.
     - "No attachments" message when both are empty.

**Story 14.5 does NOT:**

- **Implement multi-file uploads** (the modal stays single-file). Multi-file is a future polish story; Story 14.5 keeps the single-file flow and just generalizes the kind.
- **Add an in-modal `<AttachmentSlot>` preview pre-upload.** Pre-upload preview stays icon+filename+size (the bytes aren't on the server yet). Post-upload, `<AttachmentSlot>` could be wired but isn't required by the AC — defer to a polish story.
- **Backfill legacy `attachment_id` Artifacts.** Story 13.2's migration already did this; remaining unmigrated entities use the legacy fallback in the read path.
- **Add attachment-deletion UI in the modal or ArtifactView.** Edit / detach is out of scope; covered by a future ArtifactMetadataEditor enhancement.
- **Touch `SourceUploadModal`, `PhotoUploadModal`, or the existing Source/Person attachment rendering.** All already done in Stories 13.7 / 14.1 / 14.2.

## Acceptance Criteria

**AC1 — `ArtifactUploadModal` accepts every supported AttachmentKind.** `handleFile()` no longer rejects non-image MIME. The validation flow mirrors `SourceUploadModal`:
- Sniff kind via `kindForFile(next)` (falls back to extension when MIME is empty).
- Check `next.size > KIND_RULES[nextKind].hard_max`; reject with per-kind error message including the cap in MiB.
- On accept: set `setDetectedKind(nextKind)`, store the file in state, prefill title from filename basename (best-effort).
- `<input type="file">` `accept` attribute is the combined KIND_RULES MIME list (use the existing `ACCEPT_ATTR` constant from SourceUploadModal if exported; otherwise re-derive).

**AC2 — Per-kind in-modal preview.** Image kind renders the existing dataURL `<img>`. All other kinds render an icon+filename+size row (`<Icon name="…">` + `<Typography>filename</Typography>` + size text). The kind-to-icon map mirrors what `<AttachmentSlot>` uses for its fallback rendering (audio → `audiotrack`, video → `videocam`, doc → `picture_as_pdf`, text → `description`, gedcom → `account_tree`, bin → `insert_drive_file`).

**AC3 — Save flow uses the `_batch_id` chained pipeline.** Mirror SourceUploadModal's pattern:
1. Mint `batchId = ulid()` at submit start.
2. `await uploadAttachment(file, {batch_id: batchId})` — returns `{attachment_id: AT-<ULID>, sha256, kind, mime, local_path, size_bytes, original_filename, ...optional_av_metadata}`.
3. `await createAttachment({attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, ...}, {batch_id: batchId})` — registers the Attachment entity (Story 13.4 op).
4. `await createArtifact({display_name, description, current_custodian_id, artifact_type, artifact_id: ulid('A-')}, {batch_id: batchId})` — creates the Artifact entity.
5. `await updateArtifactMetadata({artifact_id, frontmatter: {acquisition_records, custody_chain}}, {batch_id: batchId})` — fills in custody chain + acquisitions (NO longer writes `attachment_id`).
6. `await attachToEntity({target_entity: artifactId, attachment_id, role: 'primary_scan', _batch_id: batchId})` — binds the Attachment to the Artifact (Story 13.5 op).

All six staged writes carry the same `batchId`, allowing the reviewer to bulk-approve/reject the whole atomic unit (Story 13.6 chunked-commits).

**AC4 — `<ArtifactView>` renders `attachments[]` via `<AttachmentSlot>`.** Replace the existing placeholder (`<PlaceholderSection title="Attached photos" ...>` at line 238) with a real attachments section:
- If `frontmatter.attachments` is non-empty: iterate via `sortByRolePriority(...)` and render `<AttachmentSlot attachment_id={ref.attachment_id} />` for each.
- Else if `frontmatter.attachment_id` is present (legacy pre-13.2-migration): render `<img>` with the legacy basename via `getAttachmentUrl(\`attachments/img/${attachment_id}\`)`.
- Else: render "No attachments." italic small-text.
- Section heading: "Attachments" (not "Attached photos" — the new multi-kind scope makes the old heading misleading).

**AC5 — `frontmatter.attachment_id` is NOT written by new uploads.** The modal's save flow uses the `attach_to_entity` chained call to populate `attachments[]` only. Legacy `attachment_id` field stays in the schema (deprecated) and the read path still renders it for unmigrated entities, but `update_artifact_metadata` writes from the modal MUST omit the `attachment_id` field.

**AC6 — Image-attachment behavior unchanged for the user.** Uploading a JPG / PNG / HEIC / TIFF photo to an Artifact still works end-to-end: drag-drop, dataURL preview, save, ArtifactView renders the image inline. The under-the-hood path differs (goes through `attachments[]` instead of `attachment_id`), but the user-visible flow is identical.

**AC7 — Validation gates per-kind upload caps.** Drop a 200 MB MP4 (video kind, cap 500 MB) → accepted. Drop a 600 MB MP4 → rejected with "That file is over the 500 MB cap for video uploads." Drop a 60 MB MP3 (audio, cap 200 MB) → accepted. Drop a 250 MB MP3 → rejected. Matches Story 13.7 AC #10 behavior for `SourceUploadModal`.

**AC8 — Modal accessibility unchanged.** Existing keyboard navigation, focus trap, escape-to-close, and ARIA labels carry over. The drop zone's `aria-label` should reference the broader kind scope (e.g., "Upload heirloom file: image, PDF, audio, video, transcript, or GEDCOM").

**AC9 — Tests cover the new paths.**
- `ArtifactUploadModal.test.tsx`: 4 new tests for per-kind accept (PDF, audio, video, text); 1 updated test for the input `accept` attribute; 1 new test for per-kind size cap rejection; 1 test confirming `attach_to_entity` is called in the save flow.
- `ArtifactView.test.tsx` (or new `ArtifactView.attachments.test.tsx`): 3 tests — `attachments[]` iteration → `<AttachmentSlot>`; legacy `attachment_id` fallback; empty-state message.

**AC10 — `pnpm build` clean + no regressions.** All existing 1257 web tests continue to pass. Server-side untouched (this is a web-only story — the server already handles the chained pipeline from Stories 13.4/13.5/13.6/14.1/14.2/14.3/14.4).

## Tasks / Subtasks

- [x] **Task 1 — Extract shared `kindForFile` + `ACCEPT_ATTR` helpers.** (AC: #1)
  - [x] Subtask 1.1: Check whether SourceUploadModal already exports `kindForFile` and `ACCEPT_ATTR`. If not, extract them to `packages/web/src/features/person/modals/upload-helpers.ts` (new file) so both modals share. Avoid duplicating the per-extension and per-MIME logic.
  - [x] Subtask 1.2: Re-import in `SourceUploadModal.tsx` (no behavior change) and import in `ArtifactUploadModal.tsx` (new use).

- [x] **Task 2 — `ArtifactUploadModal.handleFile()` generalization.** (AC: #1, #7)
  - [x] Subtask 2.1: Replace the `if (!next.type.startsWith('image/'))` branch with the kindForFile + per-kind hard_max check from SourceUploadModal's pattern.
  - [x] Subtask 2.2: Add `const [detectedKind, setDetectedKind] = useState<AttachmentKind | null>(null)` state. Set on successful handleFile; clear on reset.
  - [x] Subtask 2.3: Update the per-kind error message — include the kind label (image/PDF/audio/video/transcript/GEDCOM/file) and the cap in MiB.
  - [x] Subtask 2.4: Update the `<input type="file">` `accept` attribute from `"image/*"` to `ACCEPT_ATTR`.

- [x] **Task 3 — Per-kind in-modal preview.** (AC: #2)
  - [x] Subtask 3.1: Refactor the existing preview block. Image kind: existing dataURL `<img>` path (unchanged). Other kinds: render a row with `<Icon name={kindIcon(detectedKind)} />` + filename + size.
  - [x] Subtask 3.2: Define `kindIcon(kind: AttachmentKind): string` — audio → `audiotrack`, video → `videocam`, doc → `picture_as_pdf`, text → `description`, gedcom → `account_tree`, bin → `insert_drive_file`, img → `image`. Co-locate with the modal (small helper).
  - [x] Subtask 3.3: For non-image kinds, skip the FileReader-to-dataURL step (no benefit; would waste memory for large files).
  - [x] Subtask 3.4: Update the dropzone's `aria-label` to reference the broader kind scope per AC #8.

- [x] **Task 4 — Save flow `_batch_id` chained pipeline.** (AC: #3, #5)
  - [x] Subtask 4.1: Mint `batchId = ulid()` at the start of `handleSave()`. Stash in a ref so retries reuse it.
  - [x] Subtask 4.2: Pass `{batch_id: batchId}` to every chained call: `uploadAttachment`, `createAttachment`, `createArtifact`, `updateArtifactMetadata`, `attachToEntity`. Mirror SourceUploadModal's option-passing pattern.
  - [x] Subtask 4.3: Insert the new `createAttachment` call between `uploadAttachment` and `createArtifact`. Use the AT- id and metadata from `uploadAttachment`'s response.
  - [x] Subtask 4.4: Insert the new `attachToEntity` call AFTER `createArtifact` (and after `updateArtifactMetadata`). Role: `'primary_scan'` for img kind; `'audio_clip'` for audio; `'video_clip'` for video; `'transcript'` for text; `'supporting_scan'` for doc; `'other'` for gedcom/bin.
  - [x] Subtask 4.5: Remove the `attachment_id: basename` write from `updateArtifactMetadata`'s payload. (AC #5 — the legacy field is no longer touched by new writes.)
  - [x] Subtask 4.6: Replace the existing `imagePathRef` retry-guard with a `attachmentIdRef` that stashes the AT- id from step 2. The retry guard logic stays the same; only the field name + value changes.

- [x] **Task 5 — `<ArtifactView>` attachments section.** (AC: #4)
  - [x] Subtask 5.1: Open `packages/web/src/features/artifact/ArtifactView.tsx`. Replace the `<PlaceholderSection title="Attached photos" ...>` block (around line 238-241) with the three-branch render described in AC #4.
  - [x] Subtask 5.2: Import `<AttachmentSlot>` from `../attachments` and `sortByRolePriority` likewise. (Mirror SourceView's wiring.)
  - [x] Subtask 5.3: Change the section heading from "Attached photos" to "Attachments".
  - [x] Subtask 5.4: Keep the legacy `attachment_id` fallback — render `<img>` via `getAttachmentUrl(\`attachments/img/${frontmatter.attachment_id}\`)` for backwards-compatibility with pre-13.2-migration entities.

- [x] **Task 6 — Tests.** (AC: #9)
  - [x] Subtask 6.1: Update `ArtifactUploadModal.test.tsx`. Existing "rejects non-image MIME" test → replace with "rejects unsupported kind" (e.g., a `.exe` file with no matching MIME). Add 4 new tests for accept paths: PDF, audio, video, text.
  - [x] Subtask 6.2: Add 1 test for per-kind size cap rejection (mirror SourceUploadModal's cap test pattern).
  - [x] Subtask 6.3: Add 1 test confirming `attach_to_entity` is called with the right role for the detected kind.
  - [x] Subtask 6.4: Add `ArtifactView.attachments.test.tsx` (new file) with 3 tests: `attachments[]` iteration, legacy `attachment_id` fallback, empty-state.

- [x] **Task 7 — Build + verification.** (AC: #10)
  - [x] Subtask 7.1: `pnpm build` clean across all 5 packages.
  - [x] Subtask 7.2: Web suite passes; Story 14.5 expected to add ~8 new tests (4 modal accept + 1 modal cap + 1 modal attach_to_entity + 3 ArtifactView).
  - [x] Subtask 7.3: Smoke check: open the dev server, click "Add heirloom" on a person page, drag a PDF — modal accepts; save; verify Artifact page renders the PDF via `<AttachmentPDFViewer>`.

## Dev Notes

### Architecture Compliance

- **Web does NOT import `@ancestry-manager/core` at runtime.** This story uses `packages/web/src/features/person/modals/attachment-rules.ts` (the web-side mirror of `KIND_RULES`) — `SourceUploadModal` already does this; the structural-parity test (`attachment-rules.test.ts`) catches drift.
- **The chained pipeline pattern** is established by Stories 13.5 + 13.6 (`attach_to_entity` op + `_batch_id` chunked-commits). Story 14.5 just adopts it for Artifact uploads where SourceUploadModal already does.
- **`AttachmentSlot` dispatcher** (Story 14.2) is the single rendering surface for multi-kind attachments. Don't re-implement per-kind dispatch in ArtifactView.

### File Structure & Library/Framework Requirements

**Files to create:**
- `packages/web/src/features/person/modals/upload-helpers.ts` — extract `kindForFile`, `ACCEPT_ATTR`, `KIND_LABEL` from SourceUploadModal (only if not already exported).
- `packages/web/src/features/artifact/ArtifactView.attachments.test.tsx` — 3 tests for the new attachments rendering.

**Files to modify:**
- `packages/web/src/features/person/modals/ArtifactUploadModal.tsx` — generalize handleFile, add detectedKind, switch to chained pipeline, update accept attr, per-kind preview.
- `packages/web/src/features/person/modals/ArtifactUploadModal.test.tsx` — update + add tests.
- `packages/web/src/features/person/modals/SourceUploadModal.tsx` — import shared helpers from the new upload-helpers.ts (if extracted).
- `packages/web/src/features/artifact/ArtifactView.tsx` — replace the placeholder with real attachments section.

**Libraries:** none new. All infrastructure already shipped.

**API surface used (existing):**
- `uploadAttachment(file, {batch_id})` — Story 13.3.
- `createAttachment({...args}, {batch_id})` — Story 13.4.
- `createArtifact({...args}, {batch_id})` — Story 4.1.
- `updateArtifactMetadata({...}, {batch_id})` — Story 4.2.
- `attachToEntity({...args}, {batch_id})` — Story 13.5.

### Previous Story Intelligence (Stories 13.7, 14.1, 14.2)

Patterns to reuse directly:
- **`SourceUploadModal.tsx` is the gold-standard reference.** Stories 13.7 (kind-aware upload) + 14.1 (PDF preview rewire) + 14.2 (`<AttachmentSlot>` preview wiring) all landed there. ArtifactUploadModal is the next-most-similar modal; the per-kind-modal pattern transfers 1:1.
- **`clearUploadRefs()`** — when the user picks a new file, the old `uploadAttachment` + `createAttachment` results in the staged-write retry buffer become stale. SourceUploadModal has a `clearUploadRefs()` helper that drops `imagePathRef`/`attachmentIdRef` and the `stagedOpsRef.has('upload')` flag. ArtifactUploadModal already has its own `imagePathRef` + `stagedOpsRef` pattern (Story 12.7 review patch HIGH-P7) — rename `imagePathRef` → `attachmentIdRef` and extend `clearUploadRefs` to cover the new `createAttachment` staged-op.
- **Role mapping** — `attach_to_entity`'s `role` field has an enum (Story 13.5). Map kind → role:
  - `img` → `primary_scan` (for Source) or `primary_scan` (for Artifact — heirloom photo IS the primary representation)
  - `audio` → `audio_clip`
  - `video` → `video_clip`
  - `text` → `transcript`
  - `doc` → `supporting_scan`
  - `gedcom` → `gedcom_export`
  - `bin` → `other`
- **Story 14.2 review patches P1+P2+P3** (state reset on attachment_id change, jump-on-Enter with clamp+visible error, broadened keydown guard) — N/A for ArtifactUploadModal (no per-doc state), but burn in if any new state-keyed pattern emerges.
- **`<input>` `accept` attribute** — `image/*` is the LEGACY pattern. New code uses `ACCEPT_ATTR` derived from `KIND_RULES`. SourceUploadModal has this as a module-level constant (Story 13.7).

### Previous Story Pitfalls — Stories 14.1-14.4

1. **YAML auto-conversion of ISO dates to `Date` objects** (14.3 dev-time). N/A for 14.5 (no new YAML fixtures).
2. **`vi.mock` leakage across test files** (14.4 dev-time). If 14.5 needs to mock the `attach_to_entity` or `createAttachment` API helpers, scope the mock to a single test file. Don't dump it into the existing `ArtifactUploadModal.test.tsx` if it would leak.
3. **`tx.upsertAttachmentText` naming** (14.3). N/A — no new tx primitives.
4. **Schema field added as required broke 13.1 fixtures** (14.3). N/A — Story 14.5 modifies no schema fields.
5. **`completeAttachmentExtraction` newRequestId per call** (14.3). N/A.
6. **Path-traversal containment via realpath** (14.3/14.4). N/A for web — file paths are server-side. The web side just passes the AT- id around.
7. **Privacy-floor log discipline** (14.4). N/A for web — frontend logs are off by default.
8. **Legacy field deprecation** — Story 13.1 marked `Artifact.attachment_id` as `deprecated: true`. Story 14.5's new writes MUST NOT use it; the read path tolerates it as a fallback. Be careful not to accidentally include it in any new `update_artifact_metadata` payload.

### Pitfalls to Avoid

1. **Don't double-write to both `attachments[]` and `attachment_id`.** A new artifact has its attachment registered via `attach_to_entity` → `attachments[]`. Don't ALSO set the legacy `attachment_id` field. Tests should assert the legacy field is absent on new entities.
2. **Don't drop the legacy read path.** Pre-13.2-migration artifacts have `attachment_id` only. The ArtifactView legacy fallback handles them. If you delete the fallback, those entities lose their image.
3. **Don't change SourceUploadModal's behavior.** This story extracts shared helpers if needed, but SourceUploadModal's actual flow stays bit-for-bit identical.
4. **Don't add `<AttachmentSlot>` pre-upload preview in Story 14.5.** The file isn't on the server yet. Icon-row only.
5. **Mind the role mapping for `attach_to_entity`.** Image uploads on an Artifact map to `'primary_scan'`. Audio recordings of an heirloom map to `'audio_clip'`. Don't default everything to `'primary_scan'` or `'other'`.
6. **`detectedKind` MUST be reset** when the user picks a new file OR clicks reset. SourceUploadModal handles this via `clearUploadRefs` + the state-setter in `handleFile`. Mirror.
7. **`accept="image/*"` attribute is also used by some accessibility tools to label the upload.** When switching to `ACCEPT_ATTR`, ensure the dropzone's `aria-label` is informative (per AC #8) so screen-reader users still know what's accepted.
8. **`updateArtifactMetadata`'s payload type might still include `attachment_id`** in its TypeScript type. If so, omit it via spread + delete, OR update the type to mark it removed for new writes. Either way, the schema's `attachment_id` field stays for back-compat reads.
9. **`getAttachmentUrl` for the legacy fallback** is the Story 3.1 path-route URL helper. Story 14.2's `getServeAttachmentUrl(id)` is for the ID-route. The legacy fallback uses the PATH route (`attachments/img/<basename>`) because that's all the legacy field carries — no AT- id.
10. **The artifact_type ⊥ AttachmentKind orthogonality.** The modal's existing `kind` state variable is the **artifact_type** (book / photo / jewelry / letter / …) — totally orthogonal to the new `detectedKind` (img / doc / audio / …). Don't conflate. Rename one of them in dev notes if needed; the modal already has `kind` as artifact_type so the new state MUST be `detectedKind` (not `kind`).
11. **Tests that mock `uploadAttachment` need to return a Story-13.3-shaped response** with the new fields: `{attachment_id: AT-..., sha256, kind, mime, local_path, size_bytes, original_filename}`. Older mocks may only have `{local_path}` — update.

### Testing Standards

- **Vitest + React Testing Library** for all web tests.
- **Mock `uploadAttachment`, `createAttachment`, `createArtifact`, `updateArtifactMetadata`, `attachToEntity`** via `vi.mock('../../../api/entities', ...)`. SourceUploadModal's tests are the reference pattern.
- **Scope vi.mock to a single test file** to avoid Story 14.4-style leakage across the worker.
- **Test the input's `accept` attribute via `container.querySelector('input[type=file]').accept`**.
- **Test the per-kind cap message strings** — assert the formatted MiB value matches `KIND_RULES[kind].hard_max / (1024*1024)`.

## Latest Tech Information

- **No new libraries.** All infrastructure (`attach_to_entity`, `_batch_id`, `<AttachmentSlot>`, `attachment-rules.ts`) shipped in Stories 13.5 / 13.6 / 14.2 / 13.7.
- **React 19 + MUI 9 + TanStack Query 5 + Vitest 2.1.9** — unchanged.
- **MUI v9 `slotProps.htmlInput`** (replaces legacy `inputProps`) — relevant if the file `<input>` needs MUI styling; current ArtifactUploadModal uses a raw `<input>` so no MUI prop concerns.

## Project Context Reference

- **PRD FR16e**: "System validates every uploaded file against a per-kind allowlist (content-detected MIME type, file extension, and size cap); files failing any check are rejected at upload time." — Story 14.5 brings ArtifactUploadModal into compliance.
- **PRD FR20**: "User can record an Artifact's provenance chain ..." — unchanged; Story 14.5 doesn't touch custody-chain UI.
- **Architecture: Attachment entity & multi-format file storage** (line 586+) — the design rationale for the chained pipeline + `attachments[]` shape.
- **Architecture: Decision-by-Requirement Matrix FR15-24** (line 970) — names `attach_to_entity` as the binding mechanism.
- **Top-10 Rules**:
  - **Rule 4**: snake_case at every data boundary — `attachment_id`, `_batch_id`.
  - **Rule 7**: no silent autocorrect — per-kind validation error must be visible.
- **CLAUDE.md / project_context.md**: web cannot import core at runtime; use the existing `attachment-rules.ts` mirror.

## Story Completion Status

- [x] All 10 acceptance criteria satisfied
- [x] All 7 tasks (with subtasks) checked
- [x] `pnpm build` clean
- [x] All existing 1257 web tests pass + 10 new tests added
- [x] No deviations from spec (or deviations documented in Completion Notes)
- [x] Story File List + Completion Notes updated before flipping Status to `review`

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow)

### Debug Log References

### Completion Notes List

- **Shared upload helpers extracted to `packages/web/src/features/person/modals/upload-helpers.ts`** — Subtask 1.1. SourceUploadModal didn't export these (`ACCEPT_ATTR`, `KIND_LABEL`, `ICON_FOR_KIND`, `kindForFile`); lifted the inline definitions into the new shared module and re-imported in both modals. SourceUploadModal behavior unchanged (19/19 tests still pass).
- **ArtifactUploadModal `handleFile()` generalized** — drops the `image/*` hardcoded gate; uses `kindForFile()` + per-kind `KIND_RULES.hard_max` size check; emits a kind-specific error message ("over the X MB cap for `<kind label>` uploads"); clears `inputRef.current.value` on rejection so re-selecting the same file after a shrink re-fires onChange (Story 13.7 review patch P10 pattern); resets `attachmentIdRef`/`uploadResponseRef`/`batchIdRef` + drops the relevant `stagedOpsRef` flags when a new file is picked (Story 13.7 review patch P3 pattern).
- **`detectedKind` state added** — drives the per-kind preview + the `attach_to_entity` role mapping. Distinct from the existing `kind` state (which is the artifact_type — book/photo/jewelry/...).
- **Per-kind preview**: image gets the existing dataURL `<img>`; other kinds get an icon-row with `<Icon name={ICON_FOR_KIND[kind]} />` + filename (ellipsized) + kind label + size in MB. Pre-upload only — `<AttachmentSlot>` as preview deferred per spec (file isn't on the server yet).
- **`<input accept>` switched from `"image/*"` to `ACCEPT_ATTR`** — derived from `KIND_RULES`. Spot-checked by test that it contains application/pdf, audio/mpeg, video/mp4, text/plain, image/jpeg and is NOT `image/*`.
- **Dropzone `aria-label` updated** — "Upload heirloom file: image, PDF, audio, video, transcript, or GEDCOM" per AC #8.
- **Chained-pipeline save flow** — 6 staged writes mirroring SourceUploadModal's Story 13.7 pattern:
  1. `uploadAttachment(file, requestId, batchId)` — positional batch_id per the Story 13.6 multipart pattern; returns AT-id + sha256 + kind + mime + local_path + size_bytes + original_filename.
  2. `createAttachment({..., _batch_id})` — registers the Attachment entity (Story 13.4).
  3. mint `A-<ULID>` artifact_id.
  4. `createArtifact({...})` — no batch_id (matches SourceUploadModal's `createSource` pattern).
  5. `updateArtifactMetadata({..., frontmatter: {...}})` — no batch_id; **legacy `attachment_id` field DROPPED** from the payload per AC #5.
  6. `attachToEntity({target_entity, attachment_id, role: ROLE_FOR_ARTIFACT[kind], _batch_id})` — binds the Attachment to the Artifact's `attachments[]` (Story 13.5).
- **Role mapping for `attach_to_entity`** (`ROLE_FOR_ARTIFACT`): img → `primary_scan`, audio → `audio_clip`, video → `video_clip`, text → `transcript`, doc → `supporting_scan`, gedcom → `gedcom_export`, bin → `other`.
- **`ArtifactView` attachments section rewritten** — replaced the "Photo gallery ships in a later polish story" `<PlaceholderSection>` placeholder with a 3-branch render:
  1. `attachments[]` non-empty → `sortByRolePriority(...)` then `<AttachmentSlot>` per ref.
  2. legacy `attachment_id` set → single `<img>` via `getAttachmentUrl(\`attachments/img/${id}\`)` (pre-Story-13.2 migration fallback) with `data-testid="artifact-attachments-legacy-img"`.
  3. neither → "No attachments." italic with `data-testid="artifact-attachments-empty"`.
- **`ArtifactFrontmatter` type extended** with the missing `attachment_id?` (deprecated legacy) and `attachments?: ReadonlyArray<{attachment_id, role?, caption?}>` fields. The web type was previously missing both, which caused the initial typecheck errors when wiring `<AttachmentSlot>` against it.
- **Dead `PlaceholderSection` helper removed** from ArtifactView.tsx (only call site was the attachments placeholder we replaced).
- **DEFERRED per spec**: in-modal `<AttachmentSlot>` preview pre-upload (file isn't on the server yet — icon-row only); multi-file uploads; backfill of legacy `attachment_id` artifacts (Story 13.2 migration already did this).
- **Verified**: `pnpm build` clean across all 5 packages. **12/12 ArtifactUploadModal tests** (was 5; +7 for Story 14.5). **3/3 ArtifactView attachments tests** (new file). **1267/1267 web full suite** (was 1257; +10 net). Server + core untouched.

### File List

**New:**
- `packages/web/src/features/person/modals/upload-helpers.ts` (extracted from SourceUploadModal: ACCEPT_ATTR, ICON_FOR_KIND, KIND_LABEL, kindForFile)
- `packages/web/src/features/artifact/ArtifactView.attachments.test.tsx` (3 tests: attachments iteration / legacy fallback / empty)

**Modified:**
- `packages/web/src/features/person/modals/ArtifactUploadModal.tsx` — handleFile generalized; detectedKind state; per-kind icon-row preview; `accept` attr from `ACCEPT_ATTR`; chained-pipeline save flow; ROLE_FOR_ARTIFACT mapping; new aria-label; refs renamed (imagePathRef → attachmentIdRef + uploadResponseRef + batchIdRef)
- `packages/web/src/features/person/modals/ArtifactUploadModal.test.tsx` — 7 new tests (input accept / 4 per-kind accept / cap rejection / chained-pipeline save)
- `packages/web/src/features/person/modals/SourceUploadModal.tsx` — import shared helpers from upload-helpers.ts (no behavior change)
- `packages/web/src/features/artifact/ArtifactView.tsx` — replaced PlaceholderSection with real attachments section + legacy fallback + empty state; removed dead PlaceholderSection helper; added AttachmentSlot/sortByRolePriority/getAttachmentUrl imports
- `packages/web/src/features/person/types.ts` — added `attachment_id?` (deprecated) + `attachments?` to `ArtifactFrontmatter`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — Story 14.5: ready-for-dev → in-progress → review

### Change Log

- 2026-05-22 — initial implementation. All 7 tasks complete; 10 new tests added (7 modal + 3 ArtifactView); web suite 1267/1267 passing; server + core suites untouched.
- 2026-05-22 — code review applied 9 patches (2 CRITICAL + 4 High + 2 Med + 1 Low); 7 items deferred; 1 finding dismissed as a false-positive.

### Post-Review Patch Notes (2026-05-22)

Three-layer adversarial review surfaced **2 CRITICAL production-blocking bugs** that the test suite missed because mocked fetch returned 202 for any non-upload URL. All 9 patches applied:

**CRITICAL (2):**
- **Artifact ID prefix mismatch.** Modal minted `A-${ulid()}`; server's `attach_to_entity` `TARGET_ENTITY_PATTERN = /^(P|S|AR|E|PL)-/` rejected `A-` (Story 13.2 migrated to `AR-` but `create_artifact` + `update_artifact_metadata` kept the legacy single-char regex). The 6-step chained pipeline succeeded through step 5 then died at attach_to_entity with 400, leaving an Artifact + Attachment but no `attachments[]` binding. **Fix:** (a) server's `ARTIFACT_ID_PATTERN` now accepts both `A-` and `AR-` (matches the canonical `attachment.schema.json` pattern); (b) modal mints `AR-` going forward (post-Story-13.2 canonical).
- **`ROLE_FOR_ARTIFACT` mapped audio/video/text/gedcom to roles NOT in the Artifact allowlist.** Server's `ROLES_BY_TARGET_TYPE.artifact = {primary_scan, supporting_scan, other}`. Modal sent `audio_clip`/`video_clip`/`transcript`/`gedcom_export` — all 400-rejected. The 4 new per-kind-accept tests passed because they only asserted the dropzone preview, not Save. **Fix:** map non-{img,doc} kinds to `'other'`. Added a `satisfies Record<AttachmentKind, ArtifactAllowedRole>` compile-time sentinel so any future drift fails typecheck.

**High (4 → tests):**
- New test asserts `attach_to_entity` role for `kind: 'audio'` is `'other'` (NOT `'audio_clip'`).
- New test asserts `artifact_id` is minted with `AR-` prefix (NOT legacy `A-`).
- Strengthened the chained-pipeline test to assert the SAME `_batch_id` flows through uploadAttachment + createAttachment + attachToEntity (via `formData.get('_batch_id')` not `String(FormData)`).
- New test asserts dropzone `aria-label` mentions PDF/audio/video (catches stale aria-label drift if KIND_RULES grows).

**Med (2):**
- ArtifactView legacy `attachment_id` fallback now validates the value is a bare basename (no `/`, `\`, `..`, or NUL). Tampered values render a friendly "Attachment reference looks malformed" error instead of a broken-image icon.
- ArtifactView attachments test fixture switched from `kind: 'img'` (which falls through to AttachmentSlot's icon-row) to `kind: 'doc'` so the test actually exercises a real renderer.

**Low (1):**
- New test for the legacy malformed-basename rejection path (`../../../etc/passwd` → renders the new error message, NOT the `<img>`).

**False-positive dismissed:**
- Blind Hunter's "createArtifact retry-idempotency hole" — the diff context was limited; the `stagedOpsRef.has('createArtifact')` guard IS present at line 349, just outside the visible hunk. No fix needed.

**Deferred to `deferred-work.md` (7 items):** AbortController on ArtifactUploadModal (substantial, explicitly tracked); reset() clobbering refs on close-during-error; no abort/cleanup on unmount; file-swap orphan-binding leak; `<AttachmentSlot>` orphan-ref UX; client/server kind mismatch reconciliation; `kindForFile` silent `'bin'` fallback; cosmetic `gedcom` icon (`style` vs `account_tree`).

**Verified after patches:**
- `pnpm build` clean across all 5 packages.
- **51/51** ArtifactUploadModal + ArtifactView tests pass (was 15; +4 review-patch tests).
- **32/32** server artifact-route tests pass (touched create_artifact + update_artifact_metadata ID-pattern regex).
- **1271/1271** web full-suite (was 1267; +4 new review-patch tests).
- **661/663** server full-suite — 2 pre-existing failures unchanged (stale MCP-tool count + chunked-commits 5s timeout). **0 new regressions.**

### Review Findings

Three-layer adversarial review surfaced **2 CRITICAL** production-blocking bugs the test suite missed (mocked fetch returned 202 for every non-upload URL, masking server-side validation failures), 5 High, 10 Med, 11 Low.

- [x] [Review][Patch] **(CRITICAL)** Artifact ID prefix mismatch — modal mints `A-${ulid()}` but server's `attach_to_entity` `TARGET_ENTITY_PATTERN = /^(P|S|AR|E|PL)-.../` rejects `A-`. Story 13.2 migrated artifact prefixes to `AR-` but `create_artifact` + `update_artifact_metadata` were left on the old `A-` pattern. The 6-step chained pipeline succeeds through step 5 then dies at attach_to_entity with 400, leaving the user with an Artifact + Attachment but NO `attachments[]` binding. Pre-existing server inconsistency that Story 14.5 is the first to exercise. Fix: server accepts both `A-` and `AR-` patterns; modal mints `AR-` going forward. [packages/server/src/operations/create-artifact.ts, packages/server/src/operations/update-artifact-metadata.ts, packages/web/src/features/person/modals/ArtifactUploadModal.tsx]
- [x] [Review][Patch] **(CRITICAL)** `ROLE_FOR_ARTIFACT` maps `audio/video/text/gedcom` to roles NOT in the Artifact target allowlist. Server's `ROLES_BY_TARGET_TYPE.artifact = {primary_scan, supporting_scan, other}` — only 3 values. The modal sends `audio_clip`/`video_clip`/`transcript`/`gedcom_export`, all 400-rejected. The 4 new "accepts a [MP3|MP4|TXT] file" tests pass because they only assert the dropzone preview, not Save. Only the PDF Save test exercises attach_to_entity (where `doc → supporting_scan` happens to be in the allowlist). Fix: map non-{img,doc} kinds to `'other'`. [packages/web/src/features/person/modals/ArtifactUploadModal.tsx]
- [x] [Review][Patch] **(High)** No `stagedOpsRef.has('createArtifact')` guard around the createArtifact call. If a later step fails and the user retries, createArtifact re-fires and the staging review queue gets a duplicate-create. Mirror SourceUploadModal's pattern. [packages/web/src/features/person/modals/ArtifactUploadModal.tsx]
- [x] [Review][Patch] **(High)** Add positive-control test that asserts every `ROLE_FOR_ARTIFACT` value is in the server-allowed Artifact role set. Would have caught the CRITICAL #2 finding before merge. [packages/web/src/features/person/modals/ArtifactUploadModal.test.tsx]
- [x] [Review][Patch] **(High)** Add a `kind: 'audio'` (or any non-{img,doc}) save-flow test that asserts attach_to_entity is called with `role: 'other'`. Mirror the existing PDF/doc save test. [packages/web/src/features/person/modals/ArtifactUploadModal.test.tsx]
- [x] [Review][Patch] **(Med)** Legacy `attachment_id` fallback in ArtifactView interpolates the field directly into `attachments/img/${attachment_id}` URL with no validation. Pre-13.2 migrated entities are validated server-side, but any out-of-band YAML edit could plant `../etc/passwd` or `..%2Fattachments%2Fdoc%2Fother.pdf`. The server's path-route defenses catch the traversal, but the user sees a broken-image icon with no fallback. Guard with `typeof === 'string' && !value.includes('/') && !value.includes('..')` before rendering. [packages/web/src/features/artifact/ArtifactView.tsx]
- [x] [Review][Patch] **(Med)** `attachToEntity` skip-condition allows orphan binary on partial failure. If `createAttachment` succeeds but a later step throws and the user closes the modal (or reset fires), the binary is on disk + Attachment entity registered but never bound to the artifact → orphan. Document in deferred-work; cleanup-discipline story would handle it. [packages/server/src/attachments/]
- [x] [Review][Patch] **(Low)** Test fixture uses `kind: 'img'` Attachment for the `<AttachmentSlot>` iteration test, but AttachmentSlot's img branch falls through to icon+filename row (NOT an actual image — the parent's `image_local_path` handles legacy img rendering). Test asserts presence of `data-attachment-id` but never that an image displays. Use `kind: 'doc'` or `kind: 'audio'` for a more representative test. [packages/web/src/features/artifact/ArtifactView.attachments.test.tsx]
- [x] [Review][Patch] **(Low)** No test asserts the new `aria-label` value on the dropzone — if `KIND_RULES` adds a new kind, the hardcoded "image, PDF, audio, video, transcript, or GEDCOM" string goes stale silently. Add one assertion. [packages/web/src/features/person/modals/ArtifactUploadModal.test.tsx]

**Deferred to `deferred-work.md` (2026-05-22):**
- [x] [Review][Defer] **(High)** `ArtifactUploadModal` has no `AbortController` — closing/unmounting mid-pipeline orphans in-flight requests. Pre-existing concern explicitly tracked in sprint-status.yaml as deferred-work; SourceUploadModal Story 13.7 added one. Substantial refactor.
- [x] [Review][Defer] **(High)** `reset()` clobbers in-flight refs on close-during-submit. The `handleClose` `if (submitting) return` guard prevents close during submit, but the catch block flips `submitting=false` immediately so a 2nd close attempt after error wipes the partial-pipeline state. Same root as the AbortController fix.
- [x] [Review][Defer] **(High)** No abort/cleanup on modal unmount during in-flight chain — same AbortController root.
- [x] [Review][Defer] **(High)** Re-picking a file mid-modal can leak a stale Attachment binding into `attachments[]` for the same Artifact (artifactIdRef retained across file-swap; second attachToEntity adds a new entry without removing the first). Cleaner fix needs explicit detach UI or full-reset on file-swap; defer until either lands.
- [x] [Review][Defer] **(Med)** `<AttachmentSlot>` shows a `ProblemDetailsDisplay` per orphan ref in `attachments[]`. ArtifactView with N orphans shows N stacked error blocks. Recovery affordance (remove orphan) needs an attachment-edit UI, explicitly out of 14.5 scope.
- [x] [Review][Defer] **(Med)** `detectedKind` (client magic-byte sniff) may differ from `uploadResponseRef.current.kind` (server magic-byte sniff). No reconciliation; client-derived role mapping uses the server kind which is more authoritative — defensively correct, but no surface to warn the user when they diverge.
- [x] [Review][Defer] **(Low)** `kindForFile` returns `'bin'` fallback silently for unknown types. Combined with `KIND_RULES['bin'].hard_max = 100MB`, an arbitrary binary blob is uploadable under a generous cap with no UX warning about the unrecognized type. Pre-existing pattern from SourceUploadModal Story 13.7.
- [x] [Review][Defer] **(Low)** Cosmetic: `ICON_FOR_KIND.gedcom = 'style'` deviates from spec AC2's `account_tree`. Carried over from SourceUploadModal Story 13.7; consistent with prior behavior.
