# Story 26.4: Write path, record v2, audit and GC (core and server)

Status: done

<!-- Created 2026-12-24 by bmad-create-story. Epic 26. Contract: docs/design/blob-storage-spec.md §4 (and the §5 problem types), ADR-P1 c, d, e, h. Builds on 26.2 (drivers) and 26.3 (cache, outbox, ctx.blobStore). Absorbs 15-4 and 15-5. Proposed split: the web side (id-based URLs, inbox flow, per-attachment badge, maintenance UI) becomes Story 26.4b — see "Scope" and the owner question. -->

## Story

As the owner,
I want uploads to go to the blob store, every server reader to find binaries through one accessor, and an audit and clean-up for the store,
so that no record ever points at a missing file, identical files are stored once, and nothing in the server depends on binaries being in git.

## Context

- **What exists:** `ctx.blobStore` (local driver, or S3 behind the 26.3 cache and outbox) is built at startup when `[blob_store]` / `ANCESTRY_BLOB_*` is set. Nothing reads or writes through it yet.
- **Records already carry `sha256` and `size_bytes`** (`attachment.schema.json`), so a v2 record only adds `storage: 'blob' | 'git'` and drops `local_path` for blobs (ADR-P1 c). The blob key is derived from `sha256`.
- **Today's upload** (`routes/upload-attachment.ts` `storeUploadedFile`, shared by the MCP tool) validates in four layers while streaming, writes `attachments/<kind>/<ULID12>-<name>.<ext>` (temp `.uploading` then `link`), and returns `local_path` + `sha256` + `size_bytes` + a fresh `attachment_id`. `create_attachment` takes those back verbatim and re-hashes the file at `local_path` (validate, then again in `prepareApply`), runs ffprobe on the path and extracts PDF text.
- **The app never commits uploaded binaries to git itself**: no transaction lists them (only the 2026-05-18 migration ran `git add attachments`). The owner commits them by hand today. Moving uploads to the store removes that step.
- **Bulk reject unlinks** the uploaded file (`operations/bulk-reject.ts`, Story 13.6); single reject does not. ADR-P1 d: rejecting no longer deletes a blob (dedupe means another record may use it; GC removes unreferenced blobs).
- **No maintenance tools exist yet** (`core/src/attachments/index.ts` only plans `find-unreferenced.ts` / `find-duplicates.ts`).
- **No store configured = no change.** The owner's current setup has no `[blob_store]` until 26.7. Everything in this story must leave that mode byte-for-byte as today (v1 records, files in `attachments/`).

## Scope (what is in and out)

| In 26.4 (core + server) | 26.4b (web; proposed new story) | Later |
|---|---|---|
| Record v2 schema + types; v1 still valid | Web opens attachments by id (`/api/serve_attachment/:id`) instead of `?path=local_path` (≈15 call sites) | Signed-URL 302, Range/206, derived thumbnails → **26.5** |
| `attachmentContent` / `openAttachment` / `withAttachmentFile` accessor | Inbox upload creates an attachment record instead of `create_source({ image_local_path })` | Migration of existing records and files → **26.7** |
| Upload → store (non-text kinds) when a store is configured | Per-attachment "waiting to upload" badge (deferred from 26.3) | Path-based legacy references (`portrait_attachment_id`, artifact `attachment_id`, Source `image_local_path`) → **26.7** |
| `create_attachment` / approve / reject for blob records | Maintenance screen: audit, unreferenced blobs, confirm-and-delete modal (15-4/15-5 UI) | |
| Server readers move to the accessor (serve, thumbnail, extraction, ffprobe, exif) | | |
| `blobs:audit` (CLI + MCP `audit_blobs`), blob-aware `find_unreferenced_attachments` (MCP), human-gated deletion (CLI) | | |
| Problem types `blob_missing`, `blob_integrity`; `BlobUnavailableError` mapping inside `validateAsync` | | |
| A test that forbids `local_path` file access outside the allowlist | | |

**Until 26.4b ships, a configured blob store is for testing**: MCP and API uploads work end to end, and `serve_attachment/:id` serves them, but web screens that build `?path=` URLs can't show new blob attachments.

## Acceptance Criteria

1. **Record v2** (`packages/schema/spec/json-schema/attachment.schema.json`, spec §4):
   - adds `storage: { enum: ['blob', 'git'] }`; `local_path` keeps its pattern but is no longer in `required`;
   - `allOf` rules: `schema_version: 1` requires `local_path` (v1 records never have `storage`; the schema doesn't need to forbid it); `schema_version: 2` requires `storage`; `storage: git` requires `local_path`; `storage: blob` forbids `local_path`;
   - existing v1 records (every record today) still validate unchanged; validator and `types/attachment.ts` updated together (`local_path?`, `storage?`), and `SPEC.md`'s Attachment section updated;
   - the project's "schema bump needs a migration" rule is met by 26.7 stage B (v1 stays valid; nothing is forced). State this in the schema description and the story notes.
2. **Accessor** (`packages/core/src/attachments/content.ts`), the only way to reach binary bytes:
   - `attachmentContent(fm)` → `{ kind: 'git'; relPath } | { kind: 'blob'; ref: { sha256, size } }` (v1 = git; v2 per `storage`); throws on an inconsistent record;
   - `openAttachment(ctx: { dataRepoRoot, blobStore? }, fm, range?)` → `Readable`: git → the existing containment-checked file read (reuse `routes/attachment.ts`'s checks, moved into core or shared); blob → `blobStore.get(sha256, range)`. A blob record with no store configured → a clear error (`BlobConfigError`-style 500, "this attachment is in the blob store but no store is configured");
   - `readAttachmentBuffer(ctx, fm, { maxBytes })` for whole-file consumers (PDF text, thumbnails), refusing above `maxBytes` before reading;
   - `withAttachmentFile(ctx, fm, fn)`: gives `fn` a local file path (git → the real path; blob → a verified temp copy under `.ancestry-manager-state/tmp/`, removed afterwards, even on error) for tools that need a path (ffprobe, exifr);
   - `BlobNotFoundError` from the store surfaces as is (mapped to `blob_missing`, AC 9).
3. **Upload write path** (`storeUploadedFile`, so both HTTP and MCP):
   - **No store configured, or kind `text`**: exactly today's behaviour (file under `attachments/<kind>/`, `local_path` returned). Text keeps its file in git (owner decision); with a store configured its record becomes v2 `storage: git` (AC 4).
   - **Store configured and kind ≠ `text`**: the same four validation layers stream into a temp file under `.ancestry-manager-state/upload-tmp/` (hashing and counting as today), EXIF is read from that temp file, then `ctx.blobStore.put({ sha256, size }, createReadStream(temp), { contentType: mime })` (verified again by the store), then the temp file is removed. **Nothing is written under `attachments/`.**
   - The response gains `storage: 'blob' | 'git'`; for `blob` it has no `local_path` / `image_local_path` (the back-compat `image_local_path` stays for git uploads only). `sha256`, `size_bytes`, `kind`, `mime`, `attachment_id`, `batch_id`, `original_filename`, `warnings`, `exif` unchanged.
   - Temp files are always removed (success, validation failure, store failure); leftovers older than 24 h are swept at startup.
   - A store failure (e.g. `BlobUnavailableError` from a local driver; the cached store queues instead) is a 503 `blob_unavailable` and leaves no temp file and no record.
4. **`create_attachment` for blob and git records** (`operations/create-attachment.ts`):
   - args: `local_path` becomes optional; `storage?: 'blob' | 'git'` added (defaults: `blob` when `local_path` is absent, else git). A blob request with `local_path`, or a git request without it, is a 400.
   - **validateAsync, blob:** a store must be configured (else 400 "no blob store configured"); `store.stat(sha256)` must exist with `size === size_bytes` (else 400 "upload not found in the blob store — did upload_attachment succeed?"). No re-hash (the store verified the bytes on put).
   - **validateAsync, git:** unchanged (containment, symlink, size, sha).
   - **computeApplyInputs, blob:** PDF text via `readAttachmentBuffer` (≤ 10 MiB inline, else enqueue as today); ffprobe via `withAttachmentFile`. `preparedKey` and `takePreparedInputs` use the sha256 for blob records (content is immutable, so no inode/mtime identity check).
   - **apply:** writes `schema_version: 2` + `storage: 'blob'` (no `local_path`) for blob records; for git records: `schema_version: 2` + `storage: 'git'` + `local_path` when a store is configured, else `schema_version: 1` exactly as today.
   - Staged proposals carry `sha256`, `size_bytes` and `storage` (and `local_path` only for git).
5. **Reject:**
   - Bulk reject never unlinks anything for a blob payload (`storage: blob`, or no `local_path`); `binary_unlinked` reports `'not_applicable'` for those. Git payloads keep today's unlink (no change without a store).
   - Single reject: unchanged (it never unlinked).
6. **Server readers use the accessor** (every reader from spec §4 and the research list):
   - `routes/serve-attachment.ts`: git → as today; blob → `openAttachment`, `ETag: "<sha256>"`, `If-None-Match` → 304, content type from the record (same `KIND_RULES` override and text charset rules), `X-Content-Type-Options: nosniff`. (No Range yet; 26.5.)
   - `routes/attachment-thumbnail.ts` + `attachments/render-pdf-thumbnail.ts`: render from a buffer (`readAttachmentBuffer`); the existing thumbs cache key uses `sha256` as the version for blob records. (Derived blobs come in 26.5.)
   - `attachments/extraction-queue.ts` + `extract-pdf-text.ts`: extract from a buffer; blob records no longer need a path.
   - `extract-av-metadata.ts` (ffprobe) and `routes/exif.ts` (exifr): via `withAttachmentFile` (or the upload temp file).
   - Display-only readers (`photos/read.ts`, `routes/person-gallery.ts`, `routes/tree-neighborhood.ts`): `local_path` becomes optional in their responses; each item also carries `attachment_id` and `storage` so the web (26.4b) can build id-based URLs. Tree portraits for blob records return the attachment id instead of a path (field documented).
   - Untouched (legacy, path-based, git-only until 26.7): `attach-portrait-to-person`, artifact `attachment_id`, Source `image_local_path` (`create-source`, `approve`, `quality/compute`), `dual-write-check`, `routes/attachment.ts` (`?path=` still serves git files).
7. **Guard test:** a test scans `packages/core/src` and `packages/server/src` (non-test files) and fails if `local_path` or `image_local_path` appears in a file outside an explicit allowlist (accessor, upload writer, create-attachment git path, bulk-reject git path, types/schema, migrations, the legacy files in AC 6, display-only readers). The allowlist has a one-line reason per file.
8. **Audit and GC** (core `attachments/audit.ts`, `attachments/find-unreferenced.ts`):
   - `auditBlobs(ctx, { verify? })` → `{ missing_blobs: [{ attachment_id, sha256 }], unreferenced_blobs: [{ sha256, size, modified? }], size_mismatches: [{ attachment_id, sha256, record_size, stored_size }], shared_blobs: [{ sha256, attachment_ids[] }], corrupt_blobs?: [...] }`.
     - References: every Attachment record at HEAD with a `sha256` (any storage: a v1 file's bytes may also exist in the store) ∪ open staged `create_attachment` proposals ∪ outbox entries (cached store).
     - `verify: true` re-hashes every stored blob (streamed) and reports `corrupt_blobs` (closes the 26.2/26.3 "size-only checks" deferrals). Default off.
     - Read-only; never changes anything.
   - `findUnreferencedBlobs(ctx, { graceDays = 7, now })`: unreferenced blobs whose `modified` is older than the grace period. Blobs with unknown age are listed with `age_unknown: true` and are not proposed for deletion.
   - `deleteUnreferencedBlobs(ctx, { sha256s, confirmed: true })`: re-checks each sha is still unreferenced and past the grace period at deletion time (skips and reports any that aren't), deletes via `store.delete` (derived files go too), and commits a report `reports/maintenance/<date>-blob-gc-<ulid>.md` through `withTransaction` with the message `maintenance: deleted N unreferenced blobs, reclaimed M MB`. `confirmed` must be literally `true`, else it refuses.
   - `list()` items gain optional `modified?: string` (ISO): local driver from the file mtime, S3 from `LastModified`, cached = remote's value (outbox entries: their queue time). Conformance suite updated to accept it.
9. **Surfaces:**
   - MCP (read-only, no provenance): `audit_blobs({ verify? })` and `find_unreferenced_attachments({ grace_days? })`. Deletion is **not** exposed over MCP (human-gated, FR60).
   - CLI (`scripts/blobs/`): `blobs:audit [--verify] [--json]` and `blobs:gc [--grace-days N] [--delete --yes]` (dry run by default), following the `scripts/backup/cli.ts` pattern (`parseFlags`, `UsageError`, stderr messages, exit codes). Both need a configured store and print no secrets or ancestor data beyond ids/sizes.
   - Problem types (spec §5): `blob_missing` (500, "the record exists but the store lacks the blob; run `blobs:audit`") for `BlobNotFoundError` on a record read; `blob_integrity` (500) for `BlobIntegrityError`; both in the HTTP error handler and the MCP wrapper. `BlobUnavailableError` thrown inside an operation's `validateAsync` maps to `blob_unavailable` (503) instead of a 500 (26.3 deferral).
10. **Crash safety test:** a failure injected between `store.put` and the record commit leaves only an orphan blob; `auditBlobs` reports it under `unreferenced_blobs` and no record points at a missing blob.
11. **Docs:** `docs/operating/blob-store.md` gains "Audit and clean-up" (what each report means, the 7-day grace, how deletion is confirmed, that git-mode files are untouched). Spec §4 updated with any deviation (e.g. `withAttachmentFile`, `readAttachmentBuffer`, `modified` on `list()`, MCP has no delete).
12. **No regressions:** with no store configured, every existing test passes unchanged and uploads still produce v1 records with files under `attachments/`. Full suite, typecheck and lint pass; the MinIO suite passes with `ANCESTRY_TEST_MINIO=1`.

## Tasks / Subtasks

- [x] **T1 — Schema v2 + types** (AC 1): schema `allOf`, `types/attachment.ts`, `SPEC.md`, validator tests (v1 valid, v2 blob valid without `local_path`, v2 blob with `local_path` invalid, v2 git without `local_path` invalid, v2 without `storage` invalid).
- [x] **T2 — Accessor** (AC 2): `attachments/content.ts` + tests on a real temp repo and a real local store (git, blob, missing store, missing blob, range, maxBytes, temp-file cleanup on error).
- [x] **T3 — `list()` `modified`** (AC 8): local, S3, cached; conformance update; MinIO run.
- [x] **T4 — Upload to the store** (AC 3): `storeUploadedFile` branch, temp folder + sweep, response `storage`; HTTP and MCP tests for both modes (store configured: nothing under `attachments/`, blob present, temp gone; no store: unchanged).
- [x] **T5 — create_attachment / approve / reject** (AC 4, 5): blob validation, apply inputs via the accessor, v2 records, staged payloads, bulk reject no-unlink for blobs; approve end to end with a real store.
- [x] **T6 — Readers** (AC 6): serve, thumbnail, extraction queue, ffprobe, exif, display-only readers' response fields.
- [x] **T7 — Problem types + validateAsync mapping** (AC 9).
- [x] **T8 — Guard test** (AC 7).
- [x] **T9 — Audit, find-unreferenced, delete** (AC 8, 10) in core + tests (references incl. staged proposals and outbox; grace; re-check at delete; report commit; crash test).
- [x] **T10 — MCP tools + CLIs** (AC 9): `audit_blobs`, `find_unreferenced_attachments`; `blobs:audit`, `blobs:gc`.
- [x] **T11 — Docs and spec** (AC 11).
- [x] **T12 — Verify** (AC 12): full suite (`--maxWorkers=4`), typecheck, lint, MinIO, mutation checks (accessor ignoring `storage`; delete without the re-check; audit missing staged references; reject unlinking a blob payload — each must fail a test). Real-boot check: with a local-driver store configured, upload via MCP, approve, `GET /api/serve_attachment/:id` returns the bytes, `blobs:audit` is clean.

### Review Findings

Code review 2026-12-24 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 2 decision-needed (resolved → patch), 24 patch, 5 deferred, 3 dismissed.

- [x] [Review][Patch] (Decision → owner chose 1) GC grace period: also treat as referenced the sha256s of records deleted or changed in the last grace window (git history of attachment-records/) and blobs uploaded in the last grace window (a local upload ledger every upload appends to, including deduplicated re-uploads) [packages/core/src/attachments/audit.ts; packages/server/src/routes/upload-attachment.ts]
- [x] [Review][Patch] (Decision → owner chose 1) Shared store: `blobs:gc --delete` refuses when the repo is behind or ahead of its upstream (or has uncommitted staging), prints that it only knows this clone's references; docs say to run it only where all work is pushed [scripts/blobs/gc.ts; docs/operating/blob-store.md]
- [x] [Review][Patch] Blob `create_attachment` trusts the caller's kind/MIME — sniff the stored blob's first bytes and require the detected MIME/kind to match [packages/server/src/operations/create-attachment.ts:271]
- [x] [Review][Patch] Approve never re-checks that a blob still exists — `store.stat` at apply for `storage: blob` [packages/server/src/operations/create-attachment.ts:307]
- [x] [Review][Patch] Audit swallows every `readdir` error (records, staging) as empty, and the CLI never checks `--repo` is a data repo — a wrong path makes every blob unreferenced [packages/core/src/attachments/audit.ts; scripts/blobs/store-cli.ts:12]
- [x] [Review][Patch] A record with a valid sha256 but a bad `size_bytes` is not counted as a reference; malformed blob records are not reported [packages/core/src/attachments/audit.ts]
- [x] [Review][Patch] `verify` aborts on the first damaged/missing blob on the cached store and fills the read cache; report per blob, read past the cache; MCP `audit_blobs` drops `verify` (CLI only — egress cost) [packages/core/src/attachments/audit.ts]
- [x] [Review][Patch] GC commit subject is `maintenance(blob-gc): …`; AC 8 asks for `maintenance: deleted N unreferenced blobs, reclaimed M MB` [packages/core/src/attachments/audit.ts]
- [x] [Review][Patch] With no store, staged `create_attachment` payloads now carry `storage: 'git'` — not byte-for-byte as before [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] Deletes before the report commit: a delete or commit failure part-way leaves no trace — stop on first error and still commit the report of what was deleted [packages/core/src/attachments/audit.ts]
- [x] [Review][Patch] GC checks "server stopped" once and holds nothing — hold `server.lock` for the run [scripts/blobs/gc.ts]
- [x] [Review][Patch] `deleteUnreferencedBlobs` does not validate `graceDays` (negative / NaN) [packages/core/src/attachments/audit.ts]
- [x] [Review][Patch] `readAttachmentBuffer` does not verify blob bytes (hash and size) [packages/core/src/attachments/content.ts:144]
- [x] [Review][Patch] Thumbnail: `AttachmentContentError('too_large')` → 500 instead of 422 TOO_LARGE; store outages / no store remembered as failures [packages/server/src/routes/attachment-thumbnail.ts]
- [x] [Review][Patch] `AttachmentContentError` (`no_store`, `too_large`) unmapped in the HTTP/MCP error handlers; `BlobIntegrityError` from the upload `put` is a generic 500; `blob_missing` text assumes a record [packages/server/src/error-handler.ts; mcp-tools/register.ts; routes/upload-attachment.ts]
- [x] [Review][Patch] Blob read failures at approve mark extraction `failed` for good; the queue leaves `too_large`/missing blobs `pending` forever — transient → pending (retried), permanent → failed [packages/server/src/operations/create-attachment.ts; attachments/extraction-queue.ts]
- [x] [Review][Patch] Bulk reject: a payload with no `local_path` (and no `storage`) should be `not_applicable`, not the unsafe-path warning (AC 5) [packages/server/src/operations/bulk-reject.ts]
- [x] [Review][Patch] Upload tool description still promises `local_path` under attachments/<kind>/; say `storage` [packages/server/src/mcp-tools/upload-attachment-tool.ts:30]
- [x] [Review][Patch] Empty (0-byte) upload on the blob branch is stored but can never be referenced (`size_bytes ≥ 1`) — refuse it [packages/server/src/routes/upload-attachment.ts]
- [x] [Review][Patch] `age_unknown` added to entries outside the declared type [packages/core/src/attachments/audit.ts]
- [x] [Review][Patch] One malformed record or stray staging `.md` aborts audit/GC with no file named — name the file [packages/core/src/attachments/audit.ts]
- [x] [Review][Patch] Blob CLI messages prefixed `[backup]` [scripts/blobs/*.ts]
- [x] [Review][Patch] Tests: real crash test (failure injected after `put`, before commit — no record points at a missing blob); integrity through a real read path instead of a fake route [packages/server/src/attachments/blob-audit.test.ts; routes/blob-attachments.test.ts]
- [x] [Review][Patch] Docs: schema `description` states the 26.7 stage B rule; spec §4 "as built" lists the deviations (accessor signature, stat+size, bulk reject still unlinks git payloads, readers that stay path-based, `no_store`, working tree not HEAD) [packages/schema/spec/json-schema/attachment.schema.json; docs/design/blob-storage-spec.md]
- [x] [Review][Defer] `serveBlob` has no Range and takes Content-Length from the record — deferred to 26.5 (serving: Range, signed URLs)
- [x] [Review][Defer] ffprobe on a blob copies the whole file to a temp folder (large videos) — deferred to 26.5 (range read of the header)
- [x] [Review][Defer] Git-path containment checks duplicated in core and `routes/attachment.ts` — deferred, documented deviation; merge when `routes/attachment.ts` moves to the accessor
- [x] [Review][Defer] Guard test matches the literal `local_path` per file; allowlisted files and direct `blobStore.get` for attachments are not checked — deferred
- [x] [Review][Defer] Stale `server.lock` whose PID was reused makes GC refuse — deferred, same rule as the server's own lock

## Dev Notes

### Guardrails

- **No store configured ⇒ no behaviour change.** Every new branch is gated on `ctx.blobStore` (and kind ≠ text). Existing tests must pass untouched; add new tests for store mode beside them.
- **Write order (ADR-P1 d):** validate while streaming → `store.put` (verified, atomic) → record (or staged proposal). Never write a record whose blob isn't stored. A crash in between leaves only an orphan blob.
- **Never delete a blob from a request path.** Only `deleteUnreferencedBlobs` (CLI, human-confirmed) deletes. Reject and failed creates leave blobs to GC.
- **The cached store's `put` returns `'stored'` while offline** (queued in the outbox). That is a successful upload: the record may be committed; the blob reaches R2 later.
- **Deletion re-checks references at deletion time** (a proposal may have been staged since the list was made), and never deletes outbox entries (they are references).
- **Project rules:** no `console.log` (server: Pino; CLI: the `say`/`fail` helpers); real git and real stores in tests, never mocks; synthetic data only; reports and CLI output contain no names or real ancestor data.
- **`exactOptionalPropertyTypes`** is on: optional fields that may be `undefined` need `?: T | undefined`.
- **`schema_version` lives in `frontmatter-base.schema.json`** (integer ≥ 1); the attachment schema adds the version-specific `allOf` rules. The `$id` URLs keep `v1` (the validator hard-codes it).

### Current state of the files this story touches (from a full read-only survey)

- **Upload:** `server/src/routes/upload-attachment.ts` `storeUploadedFile` (:421-769): sniff (:433) → kind (:460) → declared/detected match (:469) → text fallback (:483-496) → `attachments/<kind>` mkdir + realpath check (:529-559) → `pipeline(passthrough, [textValidator], counter, hasher, createWriteStream(temp, wx))` (:593-597) → hard-cap re-check (:652-663) → `link` / EXDEV copy (:670-729) → `readExifSafe(finalAbsPath)` (:735) → result (:747-767). MCP: `mcp-tools/upload-attachment-tool.ts:122-138` (base64 → `Readable.from`).
- **create_attachment:** `server/src/operations/create-attachment.ts` — `argsSchema` (:124-145, `local_path` required), `LOCAL_PATH_PATTERN` (:56-57), parseArgs checks (:493-524), `validateAsync` (:678-833, realpath/lstat/hash), `computeApplyInputs` (:253-409, re-hash, ffprobe at `extract-av-metadata.ts:110`, PDF text at :377), `takePreparedInputs` (:416-431, ino/size/mtime), `apply` (:887-959, `schemaVersion: 1`, `local_path`), `buildPayload` (:835-856).
- **Approve/reject:** `operations/approve.ts` (`prepareApply` :426-435, `apply` :452-454; single reject :493-549 never unlinks); `operations/bulk-reject.ts` (pre-scan :31-57, `SAFE_LOCAL_PATH_PATTERN` :28-29, unlink :268-337, `binary_unlinked`); `bulk-approve.ts` orders create before attach (:105-124).
- **Readers:** `routes/serve-attachment.ts` (:74-203, delegates to `executeAttachment` in `routes/attachment.ts` :98-227 for containment + stat + ETag `"mtime-size"`); `routes/attachment-thumbnail.ts` (:75-108) + `attachments/render-pdf-thumbnail.ts` (`readFile` :64, cache `.ancestry-manager-state/thumbs/<AT>-w320-<mtime-size>.png`); `attachments/extraction-queue.ts` (:103-145) + `extract-pdf-text.ts` (`stat` :97, `readFile` :108); `routes/exif.ts:147-170` (`exifr.parse(path)`); display-only: `photos/read.ts:40-50`, `routes/person-gallery.ts:59-75,156,171-175`, `routes/tree-neighborhood.ts:99-112` + `tree/derive.ts:109-112`.
- **Schema/types:** `packages/schema/spec/json-schema/attachment.schema.json` (required incl. `local_path`; `local_path` pattern `^attachments/(img|doc|audio|video|text|gedcom|bin)/[A-Za-z0-9._-]+\.[A-Za-z0-9]+$`); `frontmatter-base.schema.json:18-22` (`schema_version`); `core/src/types/attachment.ts` (hand-mirrored, also missing `codec`, `bitrate`, `extraction_status`, `transcription_language`, `translations` — add them while there).
- **MCP registration:** `server/src/mcp-tools/register.ts` — read tools in `READ_TOOL_DEFS` / dispatched in `dispatchTool` (:454-469); see `get_tree_quality` (`quality/mcp.ts`) for a self-contained read tool module.
- **CLI pattern:** `scripts/backup/cli.ts` (`parseFlags`, `UsageError`, `say`, `fail`, `APP_ROOT`), commands export `main(argv)`; `scripts/blobs/smoke.ts` already loads the store config.
- **Tests to extend (each defines its own seeding helper):** `routes/upload-attachment.test.ts`, `routes/serve-attachment.test.ts`, `routes/attachment-thumbnail.test.ts`, `attachments/extraction-queue.test.ts`, `operations/create-attachment.test.ts`, `operations/create-attachment.story-14-4.test.ts`, `operations/bulk-reject.13-6.test.ts`, `operations/bulk-approve.13-6.test.ts`; harness `mcp-tools/test-harness.ts` (add an option to give the ctx a local-driver `blobStore`). PDF fixtures: `attachments/test-pdf-fixture.ts`.

### Code to reuse

- `createLocalBlobStore` / `createCachedBlobStore` (tests: a real local store in a temp dir; cached over a local remote for the offline case).
- `hashingStream`, `verifyingStream`, `sha256File` (core `blobs/streams.ts`).
- The containment checks in `routes/attachment.ts` `executeAttachment` (move the pure part into the core accessor rather than duplicating).
- `withTransaction` for the GC report commit; `listStagedWrites` / staging readers for open proposals; `CachedBlobStore` outbox via `list()` (remote ∪ outbox) — outbox entries count as references.
- `blobUnavailableProblem` / `sendBusyIfBusy` pattern (26.3) for the new problem types.

### Testing standards

- Vitest, tests beside the code; real temp data repos (`initializeDataRepo` + `gitInit`) and real stores. MinIO via the 26.2 harness for the `list().modified` change.
- Synthetic files only (generated bytes, `buildMinimalPdf`).
- Run the full suite with `--maxWorkers=4` when the machine is loaded; report honestly.

### Previous story intelligence (26.2, 26.3)

- Reviews found the real bugs in error paths and races: classify errors precisely (`BlobUnavailableError` = retryable; `BlobNotFoundError` on a record = missing; `BlobIntegrityError` = corrupt; local fs errors are themselves), always clean temp files, destroy source streams on early exits, and re-check state at the moment of a destructive action.
- `sprint-status.yaml` is gitignored in this worktree: update it on disk, don't commit it.
- Pre-existing lint findings in `server/src/context.ts` (two `import()` types) and `index.ts` (unused disable) are not this story's.

### References

- `docs/design/blob-storage-spec.md` §4 (record v2, accessor, write path, audit, GC), §5 (problem types).
- `_bmad-output/planning-artifacts/architecture.md` ADR-P1 c, d, e, h.
- `_bmad-output/planning-artifacts/epics.md` Story 26.4, Stories 15.4 and 15.5 (absorbed).
- `_bmad-output/implementation-artifacts/deferred-work.md` (26.2/26.3 items aimed at 26.4).
- `_bmad-output/implementation-artifacts/26-3-local-read-through-cache.md`.

### Owner answers (2026-12-24): all three defaults accepted — 26.4b split off (added to epics.md and sprint status), deletion CLI-only (never MCP), no change without a store.

### Questions for the owner (as asked; defaults in bold)

1. **Split the web side into a new Story 26.4b** (id-based attachment URLs in ≈15 web places, the inbox upload flow, the per-attachment badge, the maintenance screen)? **Default: yes** — 26.4 stays core + server; until 26.4b a configured store is for testing only.
2. **Deletion surfaces:** blob deletion only from the CLI now (and the 26.4b screen later), **never over MCP** — even though agents may approve proposals. **Default: yes** (FR60, irreversible).
3. **Without a store configured, new uploads stay v1** (files under `attachments/`, exactly as today). **Default: yes**; v2 `storage: git` is written only when a store is configured (for text).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Owner answers (2026-12-24): 26.4b split off; deletion CLI-only; no change without a store.
- Deviation: the core accessor has its own git-path containment checks (`resolveGitAttachmentPath`); the server's `executeAttachment` keeps its existing checks unchanged (its tests pin the order of its error messages). Both stay; the guard test keeps new readers on the accessor.
- Design choice: open proposals are read from the staging files on disk (status `proposed`), not the index, so a stale index can't hide a reference from GC. `AuditContext` therefore needs no index (only deletion does, for the report commit).
- The CLI messages reuse the backup `say` helper; since the review they take a label and the blob commands print `[blobs]`.
- Pre-existing lint findings left as they were: `bulk-reject.ts:34`, `complete-attachment-extraction.ts:23`, `extract-av-metadata.test.ts:23`, `ffprobe-availability.test.ts:37`, `context.ts` (2), `index.ts` (1).

### Completion Notes List

- **Record v2** (AC 1): `storage` enum; `local_path` no longer required; `allOf` rules (v1 → local_path; v2 → storage; git → local_path; blob → no local_path). Types mirror updated (also added the fields the mirror lacked). SPEC.md updated. Validator tests cover each rule.
- **Accessor** (AC 2): `attachments/content.ts` — `attachmentContent`, `openAttachment` (range), `readAttachmentBuffer` (limit before reading), `withAttachmentFile` (verified temp copy, always removed), `resolveGitAttachmentPath`, `AttachmentContentError` codes; `sweepAttachmentTemp` at server start.
- **Upload** (AC 3): with a store and kind ≠ text, the same four layers stream into `.ancestry-manager-state/upload-tmp/`, EXIF from the temp file, `store.put` (verified again), temp removed on every path; response `storage: 'blob'`, no `local_path`. Text, or no store: unchanged (`storage: 'git'` added to the response).
- **create_attachment** (AC 4): `storage` arg (defaults blob when no `local_path`); blob validation = store configured + `stat` size match (no re-hash); apply inputs via the accessor (ffprobe via temp file, PDF text from a buffer); blob content immutable so prepared results are reused without inode checks; v2 records (blob, or git with a store), v1 without a store.
- **Reject** (AC 5): bulk reject reports `binary_unlinked: 'not_applicable'` and never deletes a blob.
- **Readers** (AC 6): serve (ETag = sha256, 304, nosniff, allowlisted MIME), thumbnail (renders from the store; cache version = sha256), extraction queue (buffer); display readers expose `storage` (gallery, photos) and `portrait_attachment_id` (tree).
- **Problems** (AC 9): `blob_missing`, `blob_integrity` (HTTP + MCP); `BlobUnavailableError` in `validateAsync` → 503.
- **Guard** (AC 7): `local-path-guard.test.ts` with a reasoned allowlist and a stale-entry check.
- **Audit/GC** (AC 8, 10): `auditBlobs` (+ `verify`), `findUnreferencedBlobs` (7-day grace; unknown age never deletable), `deleteUnreferencedBlobs` (literal `confirmed: true`, re-check now, report committed). References = records ∪ proposed staging files ∪ outbox (`CachedBlobStore.listQueued`). `list()` gains `modified` (local mtime, S3 LastModified). The put-then-crash orphan is reported as unreferenced (test).
- **Surfaces** (AC 9): MCP `audit_blobs`, `find_unreferenced_attachments` (no delete tool, asserted); CLI `blobs:audit` (exit 2 on problems), `blobs:gc` (dry run; `--delete --yes`; refuses while the server holds the repo lock).
- **Docs** (AC 11): operating guide sections; spec "as built" notes.
- **Verification** (AC 12):
  - full suite (`--maxWorkers=4`): 361 files passed / 2 skipped; 3020 tests passed / 33 skipped (after updating the pinned MCP tool list from 50 to 52);
  - MinIO blob tests 98/98; typecheck exit 0; ESLint clean on changed files apart from the pre-existing findings above;
  - mutation checks, each caught: accessor ignoring `storage`; delete without the re-check; audit ignoring staged references; bulk reject treating a blob payload as git; blob validation skipping the store check;
  - real boot (built server, local store): HTTP upload → `storage: blob`, nothing under `attachments/` → direct `create_attachment` → v2 record → `serve_attachment` returns identical bytes → `blobs:audit` clean → clean shutdown.

- **Review fixes (2026-12-24, commit a334185)** — owner decisions and what changed:
  - *Decision 1 (grace = recent use):* a blob is never deletable while it was referenced by a record in the last grace window (`git log --since -p -U0 -- attachment-records/`, `sha256:` lines) or uploaded in it (upload ledger `.ancestry-manager-state/blob-uploads.log`, one `<ISO> <sha256>` line per upload incl. deduplicated re-uploads; `core/attachments/upload-ledger.ts`; pruned by GC). `UnreferencedBlob.recently_used` marks them.
  - *Decision 2 (shared store):* `blobs:gc --delete` fetches the upstream and refuses unless the clone is level (0 ahead, 0 behind); no upstream → a warning that it assumes this is the only clone.
  - create_attachment (blob) sniffs the stored bytes with the upload's `detectMimeFromStream`; detected MIME and kind must equal the declared ones (undetected → only text/gedcom). Approve re-checks `store.stat` (also on a prepared result).
  - Audit: only ENOENT counts as an empty folder; other errors and parse failures throw naming the file. A valid sha256 alone is a reference; blob records without a usable sha/size are reported in `invalid_records` (exit 2). `verify`: CLI only, per blob (`corrupt_blobs[].problem` `hash_mismatch` | `unreadable`), reads via `CachedBlobStore.getUncached` (outbox or remote, no cache fill).
  - GC: holds `server.lock` (same pid protocol as the server), `assertDataRepo` on `--repo`, `graceDays` validated, stops at the first failed delete (`delete_failed` / `not_attempted`) and still commits the report; if the commit fails the report is written to `.ancestry-manager-state/blob-gc-<id>.md` and the error says so. Commit subject `maintenance: deleted N unreferenced blobs, reclaimed M MB` (no scope).
  - `readAttachmentBuffer` verifies blob size and sha256 (`BlobIntegrityError`). `attachmentContentProblem` maps `AttachmentContentError` in HTTP and MCP (`no_store` 500 "No blob store configured", `too_large` 413, `not_found` 404); thumbnail `too_large` → 422 TOO_LARGE; upload `put` integrity → `blob_integrity`; `blob_missing` without a record id has a generic text.
  - Extraction: `BlobUnavailableError` at approve → `pending` (queued); in the queue → retried up to 5× (30 s steps), then left pending for the next startup; other blob read errors → `failed`.
  - No store: staged payloads carry no `storage` key. Bulk reject: no `local_path` → `not_applicable`. Empty blob uploads → 400.
  - Docs: upload tool description, schema description (26.7 stage B), spec §4 deviations, operating guide (recent use, lock, shared store), SPEC.md, mcp-over-http.md, epics.md and architecture.md ADR-P1 as-built notes.
  - Tests added: sniff mismatch, approve after the blob vanished (fresh and prepared), crash between put and commit (injected validator failure), damaged blob via the thumbnail route, no-store problem, empty upload, no-store payload, recent-use history and ledger, verify per blob via `getUncached`, unreadable staging, bad size still referenced, malformed record named, graceDays, delete failing part-way, exact commit subject, MCP `verify` refused, CLI wrong repo / lock held / behind upstream, buffer integrity.
  - Verification: 3038 passed / 33 skipped; MinIO 98/98; typecheck clean; lint clean apart from the pre-existing `bulk-reject.ts:34`; mutations caught: no sniff, no presence check on the prepared path, ignore recent use, swallow staging errors, no buffer verify, no upstream check.

### File List

- `docs/design/blob-storage-spec.md`
- `docs/operating/blob-store.md`
- `packages/core/src/attachments/audit.ts`
- `packages/core/src/attachments/content.test.ts`
- `packages/core/src/attachments/content.ts`
- `packages/core/src/attachments/index.ts`
- `packages/core/src/attachments/upload-ledger.ts` (review)
- `packages/core/src/blobs/blob-store.conformance.ts`
- `packages/core/src/blobs/cached.ts`
- `packages/core/src/blobs/local.ts`
- `packages/core/src/blobs/s3.ts`
- `packages/core/src/blobs/types.ts`
- `packages/core/src/schema-validation/validator.test.ts`
- `packages/core/src/types/attachment.ts`
- `packages/schema/spec/json-schema/attachment.schema.json`
- `packages/schema/spec/SPEC.md`
- `packages/server/src/attachments/blob-audit.test.ts`
- `packages/server/src/attachments/blob-mcp.ts`
- `packages/server/src/attachments/extract-pdf-text.ts`
- `packages/server/src/attachments/extraction-queue.ts`
- `packages/server/src/attachments/local-path-guard.test.ts`
- `packages/server/src/attachments/render-pdf-thumbnail.ts`
- `packages/server/src/context.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/mcp-tools/test-harness.ts`
- `packages/server/src/mcp-tools/upload-attachment-tool.ts` (review)
- `packages/server/src/operations/bulk-reject.ts`
- `packages/server/src/operations/create-attachment.ts`
- `packages/server/src/operations/execute.ts`
- `packages/server/src/photos/read.ts`
- `packages/server/src/plugins/error-handler.ts`
- `packages/server/src/problem-details.ts`
- `packages/server/src/routes/attachment-thumbnail.ts`
- `packages/server/src/routes/blob-attachments.test.ts`
- `packages/server/src/routes/person-gallery.ts`
- `packages/server/src/routes/serve-attachment.ts`
- `packages/server/src/routes/tree-neighborhood.ts`
- `packages/server/src/routes/upload-attachment.ts`
- `packages/server/src/server.integration.test.ts`
- `packages/server/src/tree/derive.ts`
- `scripts/backup/cli.ts` (review)
- `scripts/blobs/audit.ts`
- `scripts/blobs/gc.ts`
- `scripts/blobs/maintenance.test.ts`
- `scripts/blobs/store-cli.ts`
- `scripts/package.json`
- `_bmad-output/implementation-artifacts/26-4-blob-write-path-dedup-and-orphan-gc.md`
- `_bmad-output/implementation-artifacts/deferred-work.md` (review)
- `_bmad-output/planning-artifacts/epics.md`, `_bmad-output/planning-artifacts/architecture.md`, `docs/operating/mcp-over-http.md` (review: as-built notes)

## Change Log

- 2026-12-24: Story created (ready-for-dev).
- 2026-12-24: Owner approved the split (26.4b) and the defaults.
- 2026-12-24: Implemented record v2, the content accessor, upload to the store, create_attachment/reject for blobs, readers, problem types, the guard test, audit/GC (core, MCP, CLI), docs. Status → review.
- 2026-12-24 — Code review (3 layers): 2 decisions (owner: grace protects recent use; GC refuses unless level with upstream) and 22 patches applied, 5 deferred (`deferred-work.md`), 3 dismissed. Fixes: blob kind/MIME sniffed at create_attachment; approve re-checks the blob; audit fails loudly on unreadable folders/files (named) and on a non-data-repo `--repo`; a sha alone is a reference, bad records reported (`invalid_records`); `verify` CLI-only, per blob, past the read cache (`getUncached`); GC holds the server lock, checks upstream, stops at the first failed delete and still commits the report (fallback file if the commit fails), subject `maintenance: …`; upload ledger + history keep recently used blobs; `readAttachmentBuffer` verifies blob bytes; `AttachmentContentError` mapped (no_store 500 with a clear title, too_large 413 / thumbnail 422 TOO_LARGE); upload `put` integrity → `blob_integrity`; extraction: store outage → pending/retry, unreadable blob → failed; no-store staging payload unchanged; bulk reject `not_applicable` without local_path; empty blob upload refused; upload tool description, schema description, spec §4 and operating docs updated; CLI messages `[blobs]`. Tests: 3038 passed / 33 skipped; MinIO 98/98; 6 mutations caught.
