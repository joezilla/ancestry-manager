# Story 26.5: Serving — signed URLs, Range and derived thumbnails

Status: ready-for-dev

<!-- Created 2026-12-24 by bmad-create-story. Epic 26. Contract: docs/design/blob-storage-spec.md §5; ADR-P1 (architecture.md); picks up Story 21-8 (PDF thumbnails) and the serving items deferred from 14-2, 26-2, 26-3 and 26-4 (deferred-work.md). Builds on 26.2 (drivers, signedUrl, derived files), 26.3 (cache/outbox), 26.4/26.4b (record v2, serve_attachment for blob records, id-based web URLs). Survey of the serving code, drivers, thumbnails and web consumers done read-only before writing. -->

## Story

As a reader in the browser,
I want attachments to open fast and media to seek, without the API carrying the bytes when they live in R2,
so that hosted serving is cheap and local serving is correct.

## Context

- **Serving today** (`server/src/routes/serve-attachment.ts`, `routes/attachment.ts`):
  - git records: `executeAttachment` path checks, then the whole file is streamed. ETag is `"mtime-size"`, with 304 on an exact `If-None-Match` and `Cache-Control: private, max-age=300, must-revalidate`. There is no Content-Length, and the `Content-Disposition` sanitizer only strips `"`/CR/LF.
  - blob records (`serveBlob`): ETag is `"<sha256>"` with 304. The whole stream comes from `openAttachment`, and Content-Length is taken from the record (`size_bytes`), not from the store.
  - Neither route has **Range** support, so `<video>`/`<audio>` can't seek and pdf.js downloads whole files.
- **Drivers** (`core/src/blobs`):
  - `get(sha, {start,end?})` supports ranges in all three drivers. However, local doesn't reject an `end` past EOF, and S3 turns a 416 into a `RangeError` that is unmapped today (so it becomes a 500).
  - The cached store's ranged `get` on a cache miss **downloads the whole blob first** (`cached.ts:588`).
  - `signedUrl(sha, {expiresSeconds, contentType, filename})`:
    - S3: presigned GET with an inline disposition (`inlineDisposition`, RFC 6266/5987), but no MIME allowlist.
    - local: `null`.
    - cached: `null` while the blob is still in the outbox.
  - `getDerived/putDerived(sha, variant)` exist and pass conformance, but nothing uses them yet.
  - `ANCESTRY_SIGNED_URL_SECONDS` / `signed_url_seconds` is parsed (default 900) but never reaches the server context.
- **Thumbnails today:**
  - Only PDFs have them (Story 21-8). `PdfThumbnailCache` stores 320 px PNGs of page 1 under `.ancestry-manager-state/thumbs/`, keyed by attachment id + mtime (git) or sha (blob), with failures remembered in memory.
  - **Image tiles load the full image** everywhere: gallery, fact media, attachment slot, albums, tree, header. With R2 that means a full download per tile.
- **ffprobe on blob audio/video** copies the whole blob into `.ancestry-manager-state/tmp/` first (`withAttachmentFile`), which can be gigabytes.
- **Web consumers and a cross-origin 302 to R2:**
  - `<img>`, `<video>`/`<audio>` and links follow it without CORS; media send Range requests to R2 directly.
  - **react-pdf/pdf.js fetches with CORS**, so the R2 bucket needs a CORS policy: the app origins (including the dev origin `localhost:5173`), GET/HEAD, the `Range` request header, and exposed `Accept-Ranges`, `Content-Range` and `Content-Length`.
  - No canvas reads image pixels, so nothing is tainted.
  - Text attachments always stay in git, so `apiGetText` never follows a redirect.
- **Read permission:** no per-record check exists. Epic 27 hooks in after the record is loaded (spec §5 step 1); signed URLs are bearer links (architecture ADR-P1).

## Scope

In scope:
- 302 to a presigned URL for S3 blobs.
- Range (206/416) and Content-Length for every streamed response (git, local blob, outbox/cached blob, path route), plus HEAD without a body.
- A shared serving policy: MIME allowlist, disposition, cache headers.
- A read-permission hook point.
- Derived thumbnails in the store: PDFs and, owner question 1, images. The `thumbs/` folder stays only when no store is configured.
- Ranged reads on the cached store that don't fill first.
- ffprobe without a full copy.
- Mapping mid-stream read errors.
- R2 CORS docs.
- The deferred serving items listed under References.

Out of scope:
- Real permissions (Epic 27).
- Rate limiting (deferred W1).
- Merging the path route's containment checks into core (26.4 deferred; its tests pin its messages).
- Variants other than the two thumbnails.
- Web changes beyond using thumbnail URLs.

## Acceptance Criteria

1. **One serving policy** (`server/src/attachments/serving-policy.ts`, used by both routes and the thumbnail route):
   - The content type is the record's MIME when it is in its kind's `KIND_RULES` allowlist, else the extension type for git or `application/octet-stream` for blob. `text/*` gets `; charset=utf-8`.
   - HTML, SVG and anything outside the allowlists is never served inline: `Content-Disposition: attachment` with octet-stream.
   - Always send `X-Content-Type-Options: nosniff`.
   - `Content-Disposition` uses the RFC 6266/5987 form from `inlineDisposition`. Export it from core, and keep the S3 driver on the same function.
   - **Read-permission hook:** a `canReadAttachment(ctx, record, request)` function that always allows now, documented as the Epic 27 hook. It is called after the record loads, before any bytes or redirect, in `serve_attachment` and `attachment_thumbnail`.
2. **S3 blobs redirect:**
   - `serve_attachment` for `storage: blob` with an S3-backed store answers **302** to `signedUrl(sha256, { expiresSeconds: ctx.signedUrlSeconds, contentType: <policy type>, filename: original_filename })`, with `Cache-Control: private, no-store` and no body.
   - `ctx.signedUrlSeconds` comes from the parsed config (default 900).
   - The allowlist applies before signing (AC 1).
   - With the cached store, a blob still in the outbox (`signedUrl` → null) or an unreachable store when signing falls back to streaming per AC 3. If the blob is neither local nor reachable, answer 503 `blob_unavailable`.
   - Owner question 2: a setting `ANCESTRY_BLOB_REDIRECT` / `[blob_store] redirect` (`on` by default, `off` to always stream through the server, for setups without R2 CORS).
3. **Range for everything streamed:**
   - Applies to `serve_attachment` (git, local driver blob, outbox/cached blob, redirect off) and the path route `/api/attachment`.
   - Every response sends `Accept-Ranges: bytes` and `Content-Length` from the actual size (`stat` for git, `store.stat` for blob, so the record's `size_bytes` is never trusted for headers).
   - A single `Range: bytes=a-b`, `a-` or `-n` → **206** with `Content-Range: bytes a-b/size` and the exact length.
   - An unsatisfiable range (start ≥ size, or an empty file) → **416** with `Content-Range: bytes */size`.
   - Multi-range or malformed headers are ignored (200 with the full body).
   - `If-Range` with a matching ETag allows the range; a non-matching one sends the full 200.
   - 304 on `If-None-Match` stays and is now tested for both branches (deferred 14-2 :52), including a list and weak `W/` comparison.
   - **HEAD** answers the same headers with no body and opens no stream.
   - The drivers' `RangeError` maps to 416 and is never a 500.
4. **Bytes are checked:**
   - A full (non-range) stream of a blob passes through `verifyingStream`. On a mismatch the response is destroyed (headers already sent), a `blob_integrity` error is logged, and never more than `size` bytes are sent.
   - Errors that happen while streaming (S3 ECONNRESET, local ENOENT, integrity) destroy the response and are logged with the attachment id, kind and size, never as an unhandled error (deferred 26-2 :576).
   - Errors before headers keep the existing problem types (`blob_unavailable` 503 with Retry-After, `blob_missing` 500, `blob_integrity` 500).
5. **Cached store ranged reads don't block on a full download:**
   - On a cache miss, a ranged `get` reads the range straight from the remote and starts a background fill. The fill is deduplicated, bounded and never awaited by the caller.
   - An outbox copy serves ranges locally (as today).
   - Covered by `cached.test.ts`.
6. **Derived thumbnails (spec §5):**
   - `attachment_thumbnail` reads `getDerived(sha256, variant)`. PDFs use `pdf-p1-320.png`; images use `thumb-320.webp` (owner question 1; png if webp encoding is unavailable). The variant names carry the width.
   - On a miss it renders from the accessor (`readAttachmentBuffer` with the existing caps), then calls `putDerived`, and serves the result.
   - This works for every record with a `sha256`, including git/v1 records, whenever a store is configured.
   - No store configured: the existing `.ancestry-manager-state/thumbs/` cache keeps working unchanged.
   - With a store, `thumbs/` is no longer read or written. The README/docs say it can be deleted, and a startup sweep removes it once.
   - The ETag is `"<sha256>-<variant>"`. On S3 the derived file is also served by 302 to a signed URL (`image/png` or `image/webp`) unless redirect is off.
   - Failures stay remembered per sha + variant in memory; timeouts are retried.
   - Unsupported images (HEIC/TIFF if the decoder can't read them) → 415 `THUMBNAIL_UNSUPPORTED`, and the web falls back to the full image.
   - `cached.ts`: derived files are kept in the local cache even when the source blob is not cached (git records never are). They are bounded by the same cache cap.
7. **Web uses image thumbnails:**
   - Gallery image tiles, album/photo tiles, person photos, fact media and attachment-slot thumbnails load `getAttachmentThumbnailUrl(id)`.
   - `onError` falls back to the full image, then to the icon (the existing fallback).
   - Viewers (media viewer, photo stage, region annotator, source scan stage, "Full size") keep the full image.
   - No store configured: image thumbnails come from the `thumbs/` cache too.
8. **ffprobe without a full copy** (deferred 26-4 :592):
   - For blob audio/video, the accessor offers `withAttachmentSource(ctx, fm, fn)`, which gives `fn` a **local file path** when one exists: the local driver's blob file, the cached store's outbox or cache copy, or the git file.
   - Otherwise it gives a **presigned URL** (S3) that ffprobe reads with Range. In that case `extractAvMetadata` is called with `-protocol_whitelist file,http,https,tcp,tls` and the existing timeout.
   - It falls back to today's verified temp copy only when neither is possible.
   - The local driver exposes a read-only `localPath(sha)` (optional on `BlobStore`; the cached store answers for its outbox or cache copies). It is never used to write.
9. **R2 CORS documented** (`docs/operating/blob-store.md`): the exact CORS JSON, with the app origins including `http://localhost:5173` and `http://localhost:3000`, plus why it is needed (pdf.js), how to check it, and that `redirect = off` avoids it. `smoke.ts`, the 26.2 R2 smoke script, gains an optional CORS probe that reports and never fails the run.
10. **Logs:** every serve logs one info line with request id, attachment id, kind, size_bytes, status (200, 206, 304, 302 or 416), range and duration (deferred 14-2 :55). Never a signed URL, a token or a path outside the repo.
11. **Tests (spec §5 "video seek test on both drivers"):**
    - **Route tests (Fastify inject, real temp repo):**
      - local-driver blob and git record: 206 with exact bytes for `a-b`, `a-` and `-n`; 416; HEAD; 304 (list and weak); `If-Range`.
      - a "video seek": an mp4-sized synthetic file, three seeks, bytes compared.
      - the cached store with a remote-only blob: a range served without waiting for the fill.
      - the outbox blob streams.
      - redirect on: 302 with no-store and a `Location` that serves the bytes (MinIO, `ANCESTRY_TEST_MINIO=1`), including a Range request on the signed URL (206) and expiry honoured.
      - redirect off: streams.
      - HTML/SVG MIME → attachment octet-stream.
      - the integrity mismatch destroys the response.
    - **Thumbnails:** a PDF and a PNG/JPEG thumbnail rendered once then served from `getDerived` (render called once); a git record's thumbnail stored in the store; no store → `thumbs/`.
    - **ffprobe:** the local driver path is used (no temp dir created); an S3 URL is used (MinIO); fallback copy.
    - **Web:** tiles use thumbnail URLs with fallbacks.
12. **No regressions:** the full suite passes, typecheck, lint on changed files; MinIO blob tests; a real boot with a local store (video seek with curl Range, thumbnail served twice and rendered once) and with no store (`thumbs/` unchanged).

## Tasks / Subtasks

- [ ] T1 Serving policy + permission hook (AC 1): `serving-policy.ts`; export `inlineDisposition` from core; use it in both routes and the thumbnail route; tests for the MIME/disposition matrix.
- [ ] T2 Range/HEAD/Content-Length (AC 3): a shared `sendRanged(reply, request, { size, etag, open(range?) })` helper; git branch, path route and blob streaming use it; `RangeError` → 416; route tests.
- [ ] T3 Redirect (AC 2): `ctx.signedUrlSeconds` and `ctx.blobRedirect` threaded from config (`ConfiguredBlobStore` gains `signedUrlSeconds` and `redirect`); 302 branch with fallbacks; MinIO test.
- [ ] T4 Integrity and stream errors (AC 4): verifying full streams; response destruction and logging on mid-stream errors; tests with a damaged local blob and a stream that errors.
- [ ] T5 Cached ranged reads (AC 5): remote range on a miss and a background fill; `cached.test.ts` cases (range returns before the fill completes; the fill still lands; concurrent fill deduplicated).
- [ ] T6 Derived thumbnails (AC 6): generalize `PdfThumbnailCache` into a `ThumbnailService` (store-backed when a store exists, `thumbs/` otherwise); image rendering with `@napi-rs/canvas` (no new dependency); `cached.ts` derived caching rule; `thumbs/` startup sweep when a store exists; tests.
- [ ] T7 Web thumbnails (AC 7): tiles use thumbnail URLs with the fallback chain; tests.
- [ ] T8 ffprobe source (AC 8): `localPath` on local/cached; `withAttachmentSource`; `extractAvMetadata` URL support; create-attachment uses it; tests.
- [ ] T9 Logs (AC 10) and docs (AC 9): operating guide (redirect, CORS, thumbnails, `thumbs/` retirement), spec §5 as built, deferred-work entries closed; smoke CORS probe.
- [ ] T10 Verification (AC 12): full suite, MinIO, real boots, mutation checks (range arithmetic, 416, If-Range, allowlist before signing, no-store on 302, render-once, ffprobe path choice).

## Dev Notes

### Guardrails

- Never put a signed URL, credential or absolute path in logs, problems or responses other than the 302 `Location`.
- The permission hook runs before any byte or URL leaves the server; signed URLs are bearer links, so keep the default 900 s.
- No store configured ⇒ serving and thumbnails behave as today (byte-identical responses except the new `Accept-Ranges`, `Content-Length` and the improved disposition; call these out in the docs).
- Range arithmetic: `end` is inclusive in the drivers; clamp `end` to `size - 1`; `-n` with n > size means the whole file; `n = 0` is unsatisfiable.
- No new runtime dependency (`@napi-rs/canvas` and `unpdf` are already there; check webp encode support, else png).
- `exactOptionalPropertyTypes`; no `console.log`; synthetic test data only; real stores in tests (MinIO for S3).

### Current state (from the survey)

- `serve-attachment.ts`: id check :37/:59; record load :77; blob branch :108; git branch via `executeAttachment` :129; 304 :136; MIME :152–186; headers :188; stream :212; `allowedMime` :218; `serveBlob` :228–276 (Content-Length from the record :270).
- `attachment.ts`: `executeAttachment` checks :98–227 (order pinned by tests); handler :229–268; `CONTENT_TYPE_BY_EXTENSION` :50–73 (includes gif; `KIND_RULES` img lacks gif).
- `s3.ts`: `signedUrl` :336 (expiry 1–604800), `get` range :257 (416 → RangeError), `getDerived` :353, `putDerived` :364, `inlineDisposition` :107 (not re-exported).
- `local.ts`: `checkRange` :66; `get` :141; `signedUrl` null :211; derived :216–223 (ignores contentType).
- `cached.ts`: `get` :579 (full `fill` on a miss :293–313); `signedUrl` :689 (null in the outbox); derived :696–718 (cached only if the source is in the index).
- `config.ts`: `signedUrlSeconds` :18/:26/:36/:123; `ConfiguredBlobStore` :187 lacks it; `context.ts` :97–99 and :147/:243.
- Thumbnails: `attachment-thumbnail.ts` (doc only :77; blob reader :92–119; ETag :128; 422 :139; 86400 cache :28); `render-pdf-thumbnail.ts` (320 px :39; `PdfThumbnailCache` :105–167, dir :117, key :121).
- ffprobe: `content.ts` `withAttachmentFile` :191; `create-attachment.ts` :361–435; `extract-av-metadata.ts` :48 (fluent-ffmpeg).
- Web: `attachmentFileUrl` (`api/entities.ts`); `getAttachmentThumbnailUrl`; players `preload="metadata"`; react-pdf has no `options` (`PDFViewer.tsx:404`); Vite proxy passes a 302 through.
- Tests to extend: `serve-attachment.test.ts`, `attachment.test.ts`, `blob-attachments.test.ts`, `attachment-thumbnail.test.ts`, `cached.test.ts`, `s3.test.ts` / conformance (signed URL Range exists in conformance test 10).

### Previous story intelligence

- Reviews keep finding: missing-case handling (empty file, unreadable record), errors after headers, locks and races, behaviour without a store. Decide each explicitly and test it.
- The 26.4b review: the web "one URL rule" is `attachmentFileUrl`; image fallbacks exist (`onError`).
- Pre-existing lint findings in touched web files (`api/entities.ts` `import()` types, unknown-rule disables) are not this story's.

### References

- Spec: `docs/design/blob-storage-spec.md` §5 (the route is `/api/serve_attachment/:id`, not `?id=`; fix the spec text).
- `_bmad-output/planning-artifacts/epics.md` Story 26.5 and Story 21.8.
- `_bmad-output/implementation-artifacts/deferred-work.md` :48, :50, :52, :55, :576, :577, :591, :592 (picked up); :235, :593 stay deferred.
- architecture.md ADR-P1 (signed URLs are bearer links; permission before signing).

### Questions for the owner (defaults in bold; the story is written to the defaults)

1. **Image thumbnails too:** render 320 px thumbnails for images as well as PDFs (derived files, in R2 with a store), so gallery and album tiles stop downloading full images? **Default: yes** (no new dependency; HEIC falls back to the full image).
2. **Redirect to R2 by default** with an off switch (`ANCESTRY_BLOB_REDIRECT=off` / `[blob_store] redirect = "off"`) for setups without R2 CORS. With it on, PDFs need the CORS rule in AC 9. **Default: on, with the switch.**

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

## Change Log

- 2026-12-24 — Story created (bmad-create-story) from a read-only survey of serving, drivers, thumbnails and web consumers.
