# Story 26.5: Serving — signed URLs, Range and derived thumbnails

Status: done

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

- [x] T1 Serving policy + permission hook (AC 1): `serving-policy.ts`; export `inlineDisposition` from core; use it in both routes and the thumbnail route; tests for the MIME/disposition matrix.
- [x] T2 Range/HEAD/Content-Length (AC 3): a shared `sendRanged(reply, request, { size, etag, open(range?) })` helper; git branch, path route and blob streaming use it; `RangeError` → 416; route tests.
- [x] T3 Redirect (AC 2): `ctx.signedUrlSeconds` and `ctx.blobRedirect` threaded from config (`ConfiguredBlobStore` gains `signedUrlSeconds` and `redirect`); 302 branch with fallbacks; MinIO test.
- [x] T4 Integrity and stream errors (AC 4): verifying full streams; response destruction and logging on mid-stream errors; tests with a damaged local blob and a stream that errors.
- [x] T5 Cached ranged reads (AC 5): remote range on a miss and a background fill; `cached.test.ts` cases (range returns before the fill completes; the fill still lands; concurrent fill deduplicated).
- [x] T6 Derived thumbnails (AC 6): generalize `PdfThumbnailCache` into a `ThumbnailService` (store-backed when a store exists, `thumbs/` otherwise); image rendering with `@napi-rs/canvas` (no new dependency); `cached.ts` derived caching rule; `thumbs/` startup sweep when a store exists; tests.
- [x] T7 Web thumbnails (AC 7): tiles use thumbnail URLs with the fallback chain; tests.
- [x] T8 ffprobe source (AC 8): `localPath` on local/cached; `withAttachmentSource`; `extractAvMetadata` URL support; create-attachment uses it; tests.
- [x] T9 Logs (AC 10) and docs (AC 9): operating guide (redirect, CORS, thumbnails, `thumbs/` retirement), spec §5 as built, deferred-work entries closed; smoke CORS probe.
- [x] T10 Verification (AC 12): full suite, MinIO, real boots, mutation checks (range arithmetic, 416, If-Range, allowlist before signing, no-store on 302, render-once, ffprobe path choice).

### Review Findings

Code review 2026-12-24 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 3 decision-needed (resolved: 2 → patch, 1 accepted), 24 patch, 5 deferred, 6 dismissed.

- [x] [Review][Patch] (Decision → owner chose 1) Thumbnails with R2 unreachable: when `getDerived` (or the save) fails because the store is unavailable, render from the local source and serve it; the store stays the home of derived files [packages/server/src/attachments/thumbnails.ts]
- [x] [Review][Patch] (Decision → owner chose 1) Media links last longer: audio, video and PDF are signed for `signed_url_media_seconds` / `ANCESTRY_SIGNED_URL_MEDIA_SECONDS` (default 21600 = 6 h, at most 7 days); everything else keeps `signed_url_seconds` (15 min) [packages/core/src/blobs/config.ts; server context; routes/serve-attachment.ts; docs]
- [x] [Review][Decision → owner chose 1] Thumbnails stay streamed by the server (not redirected); recorded as an accepted deviation from AC 6.
- [x] [Review][Patch] ffprobe protocol whitelist re-allows `file` and plain `http` for URL input, and local paths get no whitelist: a crafted playlist "video" could read local files or reach internal hosts — URL input `https,tls,tcp` only, local files `file` only [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] Image thumbnails decode at full resolution with no dimension check: a small PNG of 60000×60000 can exhaust memory — read width/height from the header (PNG, JPEG, GIF, WebP) and refuse above a pixel cap before decoding; refuse SVG/XML input; at most two renders at a time [packages/server/src/attachments/thumbnails.ts]
- [x] [Review][Patch] An error after the headers were prepared (open failed: blob missing, store unavailable, file gone) keeps the ETag and cache headers, so a browser can cache the error and revalidate to 304 for ever — strip ETag, Last-Modified, Cache-Control, Accept-Ranges and the content type before rethrowing; the 416 path likewise [packages/server/src/attachments/serving-policy.ts; routes/serve-attachment.ts]
- [x] [Review][Patch] Offline: presigning is local, so a 302 to an unreachable R2 is sent even when the cached copy is local; and `viaRemote(signedUrl)` marks the store online — when the cached store knows it is offline and has a local copy, stream it; signing never flips the reachability state [routes/serve-attachment.ts; packages/core/src/blobs/cached.ts]
- [x] [Review][Patch] Logs: the 200/206 line is written before `open()` (failures logged as success); no line for the blob 304; no duration on the 302; no 416 line; mid-stream error logs lack size; a client abort (`ERR_STREAM_PREMATURE_CLOSE`) is logged at error level as a failed verification — log after open, add the missing lines and fields, log aborts as info "client closed", tag real mismatches `blob_integrity` [serving-policy.ts; serve-attachment.ts]
- [x] [Review][Patch] Git file changing between stat and read: the whole-file stream has no end, so a grown file sends more than Content-Length (corrupt keep-alive framing) — read `0..size-1` [serve-attachment.ts; routes/attachment.ts]
- [x] [Review][Patch] Any `RangeError` becomes 416 (also programming errors), and the 416 keeps the media headers — map only the driver's range error from `open`, with clean 416 headers [serve-attachment.ts]
- [x] [Review][Patch] `nosniff` missing on the 302 and on 304s (AC 1 "always") [serving-policy.ts; serve-attachment.ts]
- [x] [Review][Patch] Background fill on a ranged miss: no size guard (a blob larger than the cache cap is downloaded again on every seek), not stopped by `close()`, and an interrupted background fill marks the whole store offline — skip filling blobs over the cap, don't start fills once closing, never `setOffline` from a background fill [packages/core/src/blobs/cached.ts]
- [x] [Review][Patch] `localPath` copies can vanish while ffprobe reads them (outbox promoted, cache evicted) — fall back to the verified copy when the probe fails on a missing file; the signed URL for a probe lives at least 2 minutes [packages/core/src/attachments/content.ts]
- [x] [Review][Patch] Git-record thumbnails are stored under the record's sha256 without checking the file has that hash: a wrong sha256 would put another file's picture under it for every record sharing it — hash the bytes on render; store under the sha only when they match (else the disk cache keyed by the file's ETag) [thumbnails.ts; routes/attachment-thumbnail.ts]
- [x] [Review][Patch] Failure memory never expires, covers transient UNKNOWN, and is unbounded — remember only file faults (CORRUPT_*, UNSUPPORTED, TOO_LARGE), bounded (1000, oldest dropped) [thumbnails.ts; render-pdf-thumbnail.ts]
- [x] [Review][Patch] `thumbs/` is removed on every boot, not once, while records without a valid sha256 still use it; and a disk-cache write failure becomes a 500 although the thumbnail was rendered — remove once (marker file), make disk writes best effort [packages/server/src/context.ts; render-pdf-thumbnail.ts]
- [x] [Review][Patch] HEAD on the thumbnail route renders the thumbnail — answer from the ETag without rendering [routes/attachment-thumbnail.ts]
- [x] [Review][Patch] JPEG EXIF orientation ignored: thumbnails of rotated photos appear sideways while the full image is upright — apply the orientation (exifr is already a dependency) [thumbnails.ts]
- [x] [Review][Patch] `AttachmentThumb` keeps its stage when reused for another attachment — reset on id change [packages/web/src/features/attachments/AttachmentThumb.tsx]
- [x] [Review][Patch] Read-permission hook: skipped when the record is undefined and absent on the path route — check unconditionally; add `canReadAttachmentPath` for `/api/attachment` (Epic 27 hook) [serve-attachment.ts; routes/attachment.ts; serving-policy.ts]
- [x] [Review][Patch] `withFile` in create_attachment now receives a URL while typed and named as a file path — rename to a probe source with an explicit `{ kind, path | url }` and keep it ffprobe-only [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] Never-inline is a denylist with gaps (`*+xml`, ecmascript, MHTML…) and record MIME parameters pass through unvalidated (CR/LF could throw) — inline only an allowlist (images, audio, video, PDF, plain text, markdown, srt), bare type plus our own charset [serving-policy.ts]
- [x] [Review][Patch] `If-Range` must use strong comparison (a weak `W/` tag never allows a range) [serving-policy.ts]
- [x] [Review][Patch] Tests the story listed but missing, plus the new cases: store-mode PDF render-once; a stream that errors mid-way (logged with id, kind, size; not an integrity error); driver range error → clean 416; error responses carry no ETag/cache headers; cached-store range at route level; concurrent fill dedupe; ffprobe whitelist values; HEAD git opens nothing; image bomb refused; EXIF rotation; `AttachmentThumb` reset; failure-memory bound; offline cached copy streamed; smoke probe checks `Accept-Ranges` exposure and says it can't test preflight [tests across packages]
- [x] [Review][Patch] Docs: no-store response changes (Accept-Ranges, Content-Length, disposition); integrity is checked on whole-file downloads only (ranges are not); the outcome of the three decisions [docs/operating/blob-store.md; spec §5 as built]
- [x] [Review][Defer] Git ETag `"mtime-size"` doesn't change on a same-size rewrite within the mtime resolution, so `If-Range` could splice two versions — pre-existing ETag scheme (Story 3.1); revisit with content hashes for git files
- [x] [Review][Defer] Ranged reads are not verified (integrity needs the whole file) — inherent; audits (`blobs:audit --verify`) catch damaged copies
- [x] [Review][Defer] HEIC/TIFF tiles download the full original when the thumbnail is unsupported (non-Safari browsers then can't show it) — owner accepted the full-image fallback (26.5 Q1); revisit with server-side HEIC decoding
- [x] [Review][Defer] Tiles don't retry after a transient 503 until remounted — low impact
- [x] [Review][Defer] No server-level MinIO route test for the real cached+S3 redirect (conformance test 10 covers signed URLs with Range and expiry at driver level)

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

### Owner answers (2026-12-24): image thumbnails too — yes; redirect to R2 on by default with the off switch — yes.

### Questions for the owner (defaults in bold; the story is written to the defaults)

1. **Image thumbnails too:** render 320 px thumbnails for images as well as PDFs (derived files, in R2 with a store), so gallery and album tiles stop downloading full images? **Default: yes** (no new dependency; HEIC falls back to the full image).
2. **Redirect to R2 by default** with an off switch (`ANCESTRY_BLOB_REDIRECT=off` / `[blob_store] redirect = "off"`) for setups without R2 CORS. With it on, PDFs need the CORS rule in AC 9. **Default: on, with the switch.**

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Owner answers (2026-12-24): image thumbnails too; redirect on by default with the `ANCESTRY_BLOB_REDIRECT=off` switch.
- Deviations from the ACs, kept simpler on purpose:
  - **thumbnails are streamed, not redirected** (small, and the cached store keeps derived files locally);
  - **derived files of sources the cached store does not hold locally** (git records) are not kept in its cache: they are read from the remote each time, and a failed `putDerived` still serves the rendered thumbnail (`onStoreError` logs it). AC 6 asked for a cache rule change; not needed for correctness and it would have needed separate cache accounting.
  - Both are recorded in spec §5 "as built".
- A first integrity test showed that verifying a whole stream at the end still delivered a complete-looking file (every byte sent, Content-Length satisfied, the error came after). `verifyingHoldLast` holds back the last chunk until the hash is known, so a damaged blob ends the response short.
- Fastify answers a bodiless HEAD with `Content-Length: 0`; HEAD now writes the computed headers itself (`reply.hijack()`) and opens nothing (tested by counting store reads).
- The cut-off 8-byte PNG in the old 415 test is now a broken image (422), because images have thumbnails; that test now uses an audio record for 415.
- ffprobe is not installed on the dev machine, so the URL path is covered by the existing fluent-ffmpeg test double (now also checking `-protocol_whitelist`) and by `withAttachmentSource` tests. Signed URL Range on MinIO is covered by the conformance suite (test 10). The redirect route logic is tested with an S3-flavoured local store whose `signedUrl` returns a URL; no server-level MinIO route test.
- `sanitizeFfprobeError` now replaces URLs with `<url>`, so a signed URL in an ffprobe error never reaches a log.
- Lint: two findings of mine fixed (`import type`, a useless try/catch). Older findings in touched files are unchanged: `context.ts` 2× `import()` types, `extract-av-metadata.test.ts:26`.

### Completion Notes List

- **Policy (AC 1):** `server/src/attachments/serving-policy.ts`:
  - `servedType` (allow-list, extension or octet fallback, never-inline HTML/SVG/XML/JS, text charset);
  - `dispositionHeader` via core `contentDisposition` (now exported; `inlineDisposition` delegates; S3 `signedUrl` takes `disposition`);
  - `canReadAttachment` (the Epic 27 hook, called in `serve_attachment` and `attachment_thumbnail`);
  - `etagMatches` (lists, weak, `*`), `parseRange`, `sendRanged`.
- **Redirect (AC 2):**
  - `ConfiguredBlobStore` carries `signedUrlSeconds` and `redirect`; `[blob_store] redirect` / `ANCESTRY_BLOB_REDIRECT` (on/off/true/false) parsed with validation; `ctx.signedUrlSeconds` and `ctx.blobRedirect` set at startup.
  - S3-backed blob → 302 with `private, no-store`.
  - Outbox blob, a sign failure or redirect off → streamed.
- **Range (AC 3):** both routes stream through `sendRanged`: Accept-Ranges, Content-Length from `stat` / `store.stat`, 206/416, If-Range, 304 lists and weak tags, HEAD without a body or open stream, and a driver `RangeError` → 416. `executeAttachment` now returns `size`.
- **Integrity (AC 4):** whole-blob streams go through `verifyingHoldLast`; stream errors after the headers are logged with attachment id, kind and size and end the response.
- **Cached ranges (AC 5):** on a miss the range is read from the remote and the fill runs in the background; `localPath` was added to the local and cached stores.
- **Thumbnails (AC 6):**
  - `ThumbnailService` (`server/src/attachments/thumbnails.ts`) stores `pdf-p1-320.png` and `thumb-320.webp` as derived blobs when a store exists (git records included, via their sha256) and uses `thumbs/` without a store (`PdfThumbnailCache` gained an image naming).
  - `renderImageThumbnail` uses `@napi-rs/canvas` (no new dependency): HEIC/TIFF → UNSUPPORTED (415), garbage → CORRUPT_IMAGE (422).
  - Failure memory and render dedupe; the `thumbs/` folder is removed at startup when a store exists.
- **Web (AC 7):** `AttachmentThumb` (thumbnail → full image → fallback) is used in gallery tiles, album covers and tiles, person photos, fact media and attachment-slot thumbnails.
- **ffprobe (AC 8):** core `withAttachmentSource` (git file, `localPath`, signed URL, copy as the last resort); `extractAvMetadata` accepts http(s) URLs with `-protocol_whitelist file,http,https,tcp,tls`; `create_attachment` uses it.
- **Docs (AC 9):** operating guide "Serving files" (redirect, the off switch, partial reads, safe types), "R2 CORS" (the exact JSON, origins, check, fallback) and "Thumbnails", plus the settings table; spec §5 route corrected and "as built" added; deferred-work "Resolved by Story 26.5"; `blobs:smoke` reports `cors_for_pdf_viewer` (informational).
- **Logs (AC 10):** one `serve_attachment` line per request with id, kind, storage, size_bytes, status (200/206/304/302/416), range and duration; never a signed URL.
- **Tests (AC 11):**
  - `serving-policy.test.ts` (range, etag and type matrix);
  - `serving-range.test.ts` (git and local blob: whole, video-seek ranges, 416, multi-range, HEAD, 304 list/weak, If-Range; path route; HEAD opens nothing; S3 302 with signing options; redirect off; sign failure fallback; outbox streams; never-inline; damaged blob ends the transfer over real HTTP);
  - `cached.test.ts` (range before fill completes, `localPath`), `config.test.ts` (redirect), `thumbnails.test.ts` (render once, git record in the store, no-store folder, save failure, failure memory, sizes, HEIC/garbage);
  - `attachment-thumbnail.test.ts` (image WebP 320×160 in `thumbs/`, 415 audio, 422 broken image), `content.test.ts` (`withAttachmentSource`), `extract-av-metadata.test.ts` (URL options);
  - web tests updated for thumbnail-first tiles with fallbacks.
- **Verification (AC 12):**
  - full suite 372 files passed / 2 skipped; 3145 tests passed / 33 skipped; typecheck clean; MinIO blobs 101/101;
  - mutations caught: end not clamped, zero suffix satisfiable, If-Range ignored, HTML inline fallback, cacheable 302, no verification, render every time, ffprobe ignoring the local path, a range waiting for the fill, HEAD opening the file;
  - real boot (built server, local store): the stale `thumbs/` removed at startup; 206 with Content-Range for `bytes=100-199`; HEAD length; 416; a WebP thumbnail served twice and stored once as `derived/<sha>/thumb-320.webp`; no errors;
  - no store: 206 on a git record, thumbnail saved under `thumbs/`, no errors.

- **Review fixes (2026-12-24)** — owner decisions:
  - thumbnails with R2 unreachable are drawn from the local source and served;
  - audio, video and PDF are signed for `signed_url_media_seconds` (default 6 h; `ANCESTRY_SIGNED_URL_MEDIA_SECONDS`);
  - thumbnails stay streamed.
- **What changed:**
  - **ffprobe:** URL input is limited to `https,tls,tcp`, local input to `file`, and both to `-format_whitelist` media demuxers.
  - **Image thumbnails:** header dimensions are checked before decoding (50 MP cap) for PNG, GIF, JPEG, WebP and BMP; SVG/XML is refused; `RenderLimiter(2)`.
  - **Error responses:** `sendRanged` sets the success headers only after `open()` succeeds (and removes them before an error); clean `sendUnsatisfiable`; `nosniff` on 304 and 302.
  - **Logs:** one line once the outcome is known, with 302/304/416 lines carrying duration and size; a client abort is logged as info; a real mismatch is tagged `blob_integrity`.
  - **Outages:** a known outage with a local copy streams it; `cached.signedUrl` no longer marks the store reachable (`reachable()` added).
  - **Background fill:** skips blobs over the cap, stops when closing, and never marks the store offline.
  - **ffprobe copies:** a copy that vanishes mid-probe falls back to the verified copy; a probe URL lives at least 120 s.
  - **Git thumbnails:** saved under the record's sha256 only when the bytes hash to it.
  - **Thumbnail behaviour:**
    - failure memory holds only file faults, bounded at 1000 (both caches);
    - disk-cache writes are best effort;
    - `thumbs/` is removed once (marker `thumbs-retired`);
    - HEAD on thumbnails answers from the ETag.
  - **Web:** `AttachmentThumb` resets for a new id.
  - **Serving rules:**
    - `canReadAttachmentPath` hooks the path route; the record hook is unconditional;
    - `withProbeInput` replaces `withFile`;
    - the inline rule is an allow-list using bare types;
    - `If-Range` is strong;
    - the git whole-file read is bounded to `0..size-1`;
    - only the store's range error maps to 416.
  - **Smoke probe:** checks `Accept-Ranges` exposure and says it can't test preflight.
  - **Docs:** media lifetime, offline behaviour, no-store header changes, whole-file-only damage checks, thumbnail limits; spec §5 as built.
- **EXIF:** the reviewers' orientation finding turned out not to apply: `@napi-rs/canvas` already applies EXIF orientation while decoding. A manual rotation I first added rotated twice; it was removed and a test now locks in upright thumbnails for orientation 6.
- **Tests added:**
  - error responses carry no ETag or cache headers; a clean 416 from the store's range error; nosniff on 302/304; media versus short lifetime; outage with a local copy streams; weak `If-Range` gives 200;
  - store-mode PDF render-once; offline thumbnail drawn locally; mismatched git sha not stored; pixel cap; SVG; header dimensions; EXIF orientation 6; failure-memory bound; limiter;
  - thumbnail HEAD doesn't render; background fill size guard and dedupe; signing doesn't mark reachable; vanished local copy fallback; media seconds config; ffprobe options; `AttachmentThumb` reset; allow-list and abort helpers.
- **Verification:**
  - full suite 373 files passed / 2 skipped; 3169 tests passed / 33 skipped; typecheck clean; lint clean apart from older findings; MinIO 104/104;
  - mutations caught: weak If-Range, http/file in the URL whitelist, no pixel cap, offline thumbnail failing, unverified git sha stored, redirect while offline, no media lifetime, oversized background fill, signing flipping reachable, thumbnail stage not reset;
  - one equivalent mutant: removing the error-path header cleanup changes nothing, because the headers are now set only after open;
  - real boot: `thumbs/` removed once with the marker written; 206 with nosniff; thumbnail served twice; HEAD from the ETag; no errors.

### File List

- `_bmad-output/implementation-artifacts/26-5-signed-url-serving-and-derived-thumbnails.md`
- `_bmad-output/implementation-artifacts/deferred-work.md`
- `docs/design/blob-storage-spec.md`
- `docs/operating/blob-store.md`
- `packages/core/src/attachments/content.test.ts`
- `packages/core/src/attachments/content.ts`
- `packages/core/src/attachments/index.ts`
- `packages/core/src/blobs/cached.test.ts`
- `packages/core/src/blobs/cached.ts`
- `packages/core/src/blobs/config.test.ts`
- `packages/core/src/blobs/config.ts`
- `packages/core/src/blobs/index.ts`
- `packages/core/src/blobs/local.ts`
- `packages/core/src/blobs/s3.ts`
- `packages/core/src/blobs/types.ts`
- `packages/server/src/attachments/extract-av-metadata.test.ts`
- `packages/server/src/attachments/extract-av-metadata.ts`
- `packages/server/src/attachments/render-pdf-thumbnail.ts`
- `packages/server/src/context.ts`
- `packages/server/src/operations/create-attachment.ts`
- `packages/server/src/routes/attachment-thumbnail.test.ts`
- `packages/server/src/routes/attachment-thumbnail.ts`
- `packages/server/src/routes/attachment.test.ts`
- `packages/server/src/routes/attachment.ts`
- `packages/server/src/routes/serve-attachment.ts`
- `packages/web/src/features/albums/AlbumsPage.tsx`
- `packages/web/src/features/albums/albums.test.tsx`
- `packages/web/src/features/attachments/AttachmentSlot.test.tsx`
- `packages/web/src/features/attachments/AttachmentSlot.tsx`
- `packages/web/src/features/attachments/blob-records.test.tsx`
- `packages/web/src/features/person/FactMedia.tsx`
- `packages/web/src/features/person/GalleryTab.test.tsx`
- `packages/web/src/features/person/GalleryTab.tsx`
- `packages/web/src/features/photos/PersonPhotos.tsx`
- `packages/web/src/features/photos/blob-images.test.tsx`
- `scripts/blobs/smoke.ts`
- `packages/server/src/attachments/serving-policy.test.ts`
- `packages/server/src/attachments/serving-policy.ts`
- `packages/server/src/attachments/thumbnails.test.ts`
- `packages/server/src/attachments/thumbnails.ts`
- `packages/server/src/routes/serving-range.test.ts`
- `packages/web/src/features/attachments/AttachmentThumb.tsx`

- `packages/web/src/features/attachments/AttachmentThumb.test.tsx` (review)
## Change Log

- 2026-12-24 — Story created (bmad-create-story) from a read-only survey of serving, drivers, thumbnails and web consumers.
- 2026-12-24 — Implemented (bmad-dev-story): serving policy, S3 redirect with off switch, Range/HEAD everywhere, verified streams, cached ranged reads, derived PDF and image thumbnails, ffprobe without copies, docs. Status → review.
- 2026-12-24 — Code review: 3 decisions (offline thumbnails drawn locally; 6 h media links; thumbnails stay streamed) and 24 patches applied, 5 deferred, 6 dismissed. Status → done.
