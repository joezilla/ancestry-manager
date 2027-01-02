# Blob storage and data-repo layout: implementation spec

*Story 26.1, 2026-12-23. Implements ADR-P1 (blob storage) and ADR-P2 (data-repo layout) in `_bmad-output/planning-artifacts/architecture.md`. Stories 26.2–26.7 and 26.9 build against this document. If a story needs to deviate, it changes this spec in the same commit and says why.*

Examples use synthetic IDs and names.

## 1. The `BlobStore` interface (core, Story 26.2)

Location: `packages/core/src/blobs/`. It is exported from `@otlet/core`.

```ts
/** A blob's identity: lowercase hex SHA-256 of the full content, and its byte count. */
export interface BlobRef { sha256: string; size: number }

export interface BlobStore extends BlobSource, BlobSink {   // 26.8 contracts (core/backup/blob-io.ts)
  readonly driver: 'local' | 's3' | 'cached';   // 'cached': the S3 store behind the local read-through cache and outbox (26.3)
  /** Complete and verified copy present (BlobSink.has semantics). */
  has(sha256: string): Promise<boolean>;
  stat(sha256: string): Promise<BlobRef | null>;
  /** Read a blob, or a byte range of it. Throws BlobNotFoundError / BlobUnavailableError. */
  get(sha256: string, range?: { start: number; end?: number }): Promise<Readable>;
  /** BlobSource.open = get(sha256). */
  open(sha256: string): Promise<Readable>;
  /**
   * Store a blob atomically. The bytes are verified against sha256/size while they stream;
   * on a mismatch nothing becomes visible and BlobIntegrityError is thrown.
   * Returns 'existed' when an identical blob was already present (dedupe).
   */
  put(ref: BlobRef, data: Readable, opts?: { contentType?: string }): Promise<'stored' | 'existed'>;
  /** BlobSink.write = put({sha256, size}, data). */
  write(sha256: string, size: number, data: Readable): Promise<void>;
  /** Every stored source blob (not derived ones), for export, audit and copy. */
  list(): AsyncIterable<BlobRef>;
  /** GC only, behind the human-gated delete. Idempotent. */
  delete(sha256: string): Promise<void>;
  /** A time-limited GET URL (S3); null for the local driver (the API streams instead). */
  signedUrl(sha256: string, opts: { expiresSeconds: number; contentType: string; filename?: string }): Promise<string | null>;
  /** Derived files (ADR-P1 f): keyed by source sha256 + variant. */
  getDerived(sha256: string, variant: string): Promise<Readable | null>;
  putDerived(sha256: string, variant: string, data: Buffer, contentType: string): Promise<void>;
}
```

**Errors** (`packages/core/src/blobs/errors.ts`):

| Error | Meaning |
|---|---|
| `BlobNotFoundError` | the store is reachable and the blob is absent |
| `BlobUnavailableError` | the store is unreachable and the blob is not cached |
| `BlobIntegrityError` | the bytes don't match the SHA-256 or size |
| `BlobConfigError` | config missing or invalid; raised at startup |

**Keys:**
- source blob: `blobs/<aa>/<bb>/<sha256>` (`blobKey()` from 26.8);
- derived: `derived/<sha256>/<variant>`;
- `variant` matches `^[a-z0-9][a-z0-9.-]{0,40}$`.

## 2. Drivers (26.2)

| Driver | Storage | Atomic put | Range | `signedUrl` |
|---|---|---|---|---|
| `local` | `OTLET_BLOB_DIR/<key>` (must be outside the data repo; checked at startup) | write to `…/.tmp-<random>`, fsync, rename | `createReadStream({start, end})` | `null` |
| `s3` | bucket `OTLET_S3_BUCKET` at `OTLET_S3_ENDPOINT` (R2: `https://<account>.r2.cloudflarestorage.com`, region `auto`) | `PutObject` with `If-None-Match: *` and `x-amz-meta-sha256`; above 64 MiB, multipart through `@aws-sdk/lib-storage`, visible only on completion. A 412 means `existed`. | `GetObject` with `Range` | `@aws-sdk/s3-request-presigner`, `expiresIn` ≤ 604,800 s (R2 maximum); `ResponseContentType`, `ResponseContentDisposition` |

- The S3 driver verifies bytes with a hashing pass-through **before** sending (single put) or before completing (multipart). A mismatch aborts the upload.
- `has()` on S3 is `HeadObject`; it requires the `x-amz-meta-sha256` metadata and a matching `ContentLength`.

**Config** (env, or `[blob_store]` in `.otlet.toml`, env wins):
- `OTLET_BLOB_DRIVER`, `OTLET_BLOB_DIR`;
- `OTLET_S3_ENDPOINT`, `OTLET_S3_BUCKET`, `OTLET_S3_REGION`, `OTLET_S3_ACCESS_KEY_ID`, `OTLET_S3_SECRET_ACCESS_KEY`;
- `OTLET_BLOB_CACHE_DIR`, `OTLET_BLOB_CACHE_MAX_BYTES`;
- `OTLET_SIGNED_URL_SECONDS` (default 900).

Secrets are never logged and never written to the data repo or to exports.

**Shared conformance suite** (`blobs/blob-store.conformance.ts`; renamed in Story 26.2 so the `*.conformance.ts` pattern keeps it out of the published build). One suite runs against both drivers; the S3 run uses a **real local MinIO** (never mocked). It covers:
1. Put then get round trip, including a 0-length-adjacent small blob and a blob larger than the multipart threshold.
2. A second put of the same blob gives `existed`, with nothing rewritten.
3. A put with wrong bytes, or a wrong size, gives `BlobIntegrityError`, and `has()` is false afterwards.
4. A put interrupted mid-stream (source error) leaves nothing visible.
5. Range reads: start only, start and end, last byte.
6. `stat` and `has` for absent and present blobs.
7. `list` yields exactly the source blobs (no derived, no temp files).
8. `delete` is idempotent.
9. Derived put and get; derived blobs are excluded from `list`.
10. `signedUrl` (S3): a GET with the URL returns the bytes, honours `Range`, and has the content type and disposition. After expiry it is refused (short expiry in the test).
11. 26.8 round trip: an export with the store as `BlobSource`, then an import with a fresh store as `BlobSink`.

The MinIO tests run in CI and in `pnpm test` when `OTLET_TEST_MINIO=1`. The binary or container is started by the test setup; 26.2 decides between testcontainers and a pinned binary.

## 3. Cache and outbox (26.3)

`CachedBlobStore(remote, { dir, maxBytes })` implements `BlobStore`.

- **Read:**
  - cache hit: verify the size (cheap) and serve;
  - miss: fetch from the remote, stream to a temp file while hashing, then rename into the cache and serve. A mismatch gives `BlobIntegrityError`, and nothing is cached.
- **Unreachable remote:** a cache hit is served; a miss gives `BlobUnavailableError`.
- **Eviction:** LRU by last access time (an index file in the cache folder), down to 90 % of `maxBytes`. Outbox entries never count and are never evicted.
- **Outbox** (`.otlet-state/blob-outbox/`): `put()` while the remote is unreachable, or failing with a network error, writes the verified blob to the outbox and returns `'stored'`.
  - *As built (26.3):* `put()` **always** writes the verified blob to the outbox first, then uploads from that file. A source stream can't be replayed after a failed upload; a file can, so every upload is retryable. On success the file moves into the cache. Only a queued blob whose bytes no longer match its checksum is set aside, in `blob-outbox/failed/` with a reason file; every other failure keeps it queued and retried. The one case where a queued copy is removed: the caller's own `put()` finds the bytes it just verified no longer read back correctly; the caller gets the error and still has the original. A custom cache folder must not overlap the outbox or sit inside the data repo outside the state folder.
  - A drainer retries with backoff (1 s → 5 min); each blob goes up with a conditional put, then moves into the cache.
  - `outboxStatus()` returns `{ pending, bytes, oldest?: ISO, failed, last_error?, next_attempt?: ISO, online }` for the UI and `/api/health` (as built in 26.3).
  - Reachability (`online`) is updated by every remote call; while an outage is known and a retry is scheduled, `put()` queues without trying the remote.
- *As built (37.1): background sending.* The server opens the store with `uploadMode: 'background'`: `put()` returns once the verified blob (and its meta file, written first) is in the outbox; the request path makes no remote call at all. A re-upload of a cached blob re-queues it by hard-linking the cache copy into the outbox after checking its sha256 (a local read, no round trip), so the drainer's conditional put checks whether the remote still has it (bucket switches stay safe). When the link fails (another filesystem, link limits, permissions) or the cache copy no longer matches (it is then evicted from the cache and its index), the caller's bytes are stored instead; they are never discarded on a size match alone. Scripts keep `sync` (a put also waits for its first upload). `CachedBlobStore.isQueued(sha)` gives the upload answer's `blob_state` (`queued` / `stored`).
  - *Drainer:* at most `upload_concurrency` sends at once (`OTLET_BLOB_UPLOAD_CONCURRENCY`, default 2, 1–16), oldest `queuedAt` first (stuck blobs after the rest), from an in-memory queue index kept in send order (loaded from the outbox folder at start, updated on queue, promote and park, and merged with the folder every minute so files another writer queued are found; a merge never clears and rebuilds, and drops an entry only after checking it is really gone; status is computed from it, not from the folder). A wall clock stepped back never delays a due blob by more than the backoff cap. New uploads wake it; a running drainer picks them up at once. Sends read the outbox file through a verifying stream; a mismatch parks the blob in `failed/`. With several sends at once, S3 multipart uploads use 2 parts in flight instead of 4.
  - *Per-blob backoff:* a failed send backs off that blob only (1 s → 5 min, ±20 % jitter). Only when a reachability probe (`remote.stat` of a random absent key) also fails is the store marked offline and the whole queue paused (the existing global backoff); such an outage does not count against the blobs. Attempts, last error (no URLs or paths) and next attempt are kept in the blob's meta file (written with fsync, as is its folder).
  - *Stuck:* a permanent refusal that repeats (HTTP 400/403/413, `EntityTooLarge`, `AccessDenied`, `InvalidAccessKeyId`, …, twice in a row) or 10 failures in a row make a blob stuck; codes that clear up on their own (`RequestTimeout`, `RequestTimeTooSkewed`, `ExpiredToken`, throttling) are transient whatever their status. A stuck blob is still queued (served locally, a GC reference), retried at the 5-minute cap, listed with its reason (`outboxStatus().stuck`, `stuck_reason`; `/api/blob_queue` `state: 'stuck'`).
  - *Derived files local-first:* for a blob in the outbox, `getDerived` answers from the local derived copy only and `putDerived` writes `derived/<sha256>/` in the cache folder and returns; the derived files go to the remote in the background after the blob is promoted (behind blob uploads, never counted as pending). A cached blob's derived file is also written locally first and uploaded in the background. Each waiting derived file has a marker in `blob-outbox/derived-pending/<sha256>/<variant>` (its content type), so a restart or an outage never forgets it; a failed upload backs off and is retried; the local copy is never evicted before the remote has it, and without caching it is removed once sent. A queued blob's cache entry and derived files are never evicted before promotion.
  - *Promotion:* when the remote answered "already there" without reading the body, the outbox copy's sha256 is checked before it becomes the cache copy (a damaged one is dropped: the remote has good bytes). If the cache can't take a sent blob, its outbox copy is removed instead (the remote has it); only when that fails too does it back off, and it turns stuck after 10 tries.
  - *Shutdown:* `stop()` starts no new sends, lets those in progress finish within a few seconds, then aborts them (an `AbortSignal` through `BlobStore.put`; the S3 driver passes it to the SDK); they resume on the next start.
  - *Status:* `outboxStatus()` adds `in_flight` (stuck blobs being retried count as stuck), `stuck`, `retrying`, `stuck_reason?`, `sent_last_10_min` and `free_bytes` (the outbox volume). The upload route refuses with 507 `insufficient_storage` when the volume would keep less than `OTLET_BLOB_OUTBOX_MIN_FREE_BYTES` (default 2 GiB) free (unless the bytes are already held locally), or on `ENOSPC` / `EDQUOT`. A volume that reports 0 free bytes (some FUSE, SMB, NFS and virtiofs mounts) counts as unknown, not full.
  - *Settings change:* the new store opens without its drainer and its startup sweep leaves recent meta files alone; the old store stops sending, the new one takes over, the old one closes (writing its cache index only if it changed it), and the new one merges both folders before it starts. If the new store can't be opened, the old one keeps running.
- **Export source:** `list()` and `open()` cover remote ∪ outbox. *As built (37.1):* `backup:export --with-blobs` reads the bucket plus the outbox folder read-only (`createOutboxUnionSource`: no drainer, no cache writes, and the state folder is resolved without renaming or recording anything); a blob promoted mid-export, or whose local copy can't be opened, is read from the cache copy or the remote. An outbox folder that is missing or can't be listed fails the export (`OutboxUnreadableError`) unless `--allow-missing-queue` accepts a missing one. *As built (26.3, owner decision):* while the remote is unreachable, `list()` throws `BlobUnavailableError`, so an export refuses rather than writing an incomplete backup.
- **Local-driver-only mode** uses no `CachedBlobStore`.

## 4. Attachment record v2 (26.4)

`attachment.schema.json` changes:

```json
{
  "properties": {
    "schema_version": { "enum": [1, 2] },
    "storage": { "enum": ["blob", "git"] },
    "local_path": { "type": "string", "pattern": "^attachments/[a-z]+/[^/]+$" }
  },
  "allOf": [
    { "if": { "properties": { "schema_version": { "const": 2 }, "storage": { "const": "git" } } },
      "then": { "required": ["local_path"] } },
    { "if": { "properties": { "schema_version": { "const": 2 }, "storage": { "const": "blob" } } },
      "then": { "not": { "required": ["local_path"] } } },
    { "if": { "properties": { "schema_version": { "const": 2 } } }, "then": { "required": ["storage"] } },
    { "if": { "properties": { "schema_version": { "const": 1 } } }, "then": { "required": ["local_path"] } }
  ]
}
```

- **Version 1 records** (before 26.7 stage B) are still read: `local_path` in git.
- **New uploads after 26.4** are written as v2 `storage: blob`, except kind `text`, which is v2 `storage: git` with `local_path`. That keeps text in git, as the owner decided.
- **Core accessor** (`core/attachments/content.ts`), the **only** way to read binary content:
  ```ts
  attachmentContent(ctx, fm): { kind: 'git'; path: string } | { kind: 'blob'; ref: BlobRef }
  openAttachment(ctx, fm, range?): Promise<Readable>
  ```
- **Every current reader of `local_path` moves to it:**
  - core: `attachments/rules.ts`, `schema-validation/dual-write-check.ts`;
  - server: `attachments/extraction-queue.ts`, `mcp-tools/upload-attachment-tool.ts`, `operations/{approve,bulk-reject,create-attachment,create-source}.ts`, `photos/read.ts`, `quality/compute.ts`, `routes/{attachment-thumbnail,create-attachment,person-gallery,serve-attachment,tree-neighborhood,upload-attachment}.ts`.
  - Legacy `image_local_path` on Sources keeps being written for v1 records only, and is dropped in stage B.
- **Write path:** `upload_attachment` validates while streaming (existing four layers), then `store.put()`, then returns `{ attachment_id, sha256, size_bytes, kind, mime, batch_id }`. `create_attachment` and its staged proposal carry `sha256` and `storage`; validation checks `store.has(sha256)` instead of the file's existence.
- **Reject** no longer unlinks anything (ADR-P1 d).
- **`blobs:audit`** (CLI and MCP `audit_blobs`, read-only) reports `{ missing_blobs[], unreferenced_blobs[], size_mismatches[], shared_blobs[] }`.
- *As built (26.4):*
  - the accessor also offers `readAttachmentBuffer(ctx, fm, { maxBytes })` (PDF text, thumbnails) and `withAttachmentFile(ctx, fm, fn)` (a verified temp copy for tools that need a path: ffprobe, exifr);
  - *Story 35.8:* PDF text is cached in the state folder (`attachment-text/<aa>/<record's extracted_text_sha256>.json`, 0600) whenever it is indexed, so an index rebuild restores search text without reading blobs; the server reads from the store only PDFs with no cached (or no current) text, at start, one request at a time behind user extractions, with a doubling pause when the store does not answer and the rest of the run left for the next start after the last try; it records a PDF it cannot read for good (at once for a missing or unreadable record, an image-only or corrupt PDF; after three starts for timeouts, unknown errors, a blob not found or damaged) so it is not fetched at every start; the server's start removes cache entries no index (main or any branch) refers to;
  - `BlobStore.list()` entries carry `modified` (ISO), used by the GC grace period;
  - `audit_blobs` takes `verify: true` to re-hash every stored blob (`corrupt_blobs`);
  - open proposals are read from the staging files on disk, not the index;
  - **deletion is not exposed over MCP** (owner decision): `blobs:gc --delete --yes` from the CLI (and the 26.4b screen), with the server stopped; it re-checks each blob and commits `reports/maintenance/<date>-blob-gc-<id>.md`;
  - with **no store configured, uploads stay schema_version 1** exactly as before; v2 `storage: git` is written only when a store is configured (kind `text`);
  - the web side (id-based URLs, inbox flow, upload badge, maintenance screen) is Story 26.4b.
- *As built (26.4), deviations from the text above:*
  - the accessor is `attachmentContent(fm)` (no `ctx`) and returns `{ kind: 'git'; relPath }`; reads go through `openAttachment(ctx, fm, range?)`, `readAttachmentBuffer` and `withAttachmentFile`. A blob record read on a server with no store configured fails with the accessor's `no_store` error (HTTP 500 "No blob store configured");
  - `create_attachment` validation uses `store.stat(sha256)` and checks the stored size, and sniffs the stored blob's first bytes exactly as `upload_attachment` does: the declared kind and MIME must match (a stored PDF can't become an image record). Approve checks the blob is still in the store before committing;
  - **reject**: blob proposals are never unlinked; bulk reject still unlinks the uploaded file of a **git** proposal (Story 13.6), as before;
  - readers that only build a path for a v1 or git record, or describe fields, stay path-based on purpose: `operations/{approve,create-source}.ts`, `quality/compute.ts`, `schema-validation/dual-write-check.ts`, `attachments/rules.ts`, `routes/create-attachment.ts` (a guard test lists them with a reason each). The path route `routes/attachment.ts` keeps its own containment checks; the accessor has equivalent ones;
  - references are read from the **working tree** (records and staging files on disk), not HEAD: an uncommitted record still protects its blob;
  - the **grace period protects recent use**, not only the blob's stored age: a blob referenced by a record in the last grace window (git history of `attachment-records/`) or uploaded in it (the upload ledger `.otlet-state/blob-uploads.log`, deduplicated re-uploads included) is never deletable;
  - `verify` is **CLI only** (`blobs:audit --verify`): it reads past the read cache, reports damaged or unreadable blobs one by one, and is not offered over MCP (it downloads the whole store);
  - `blobs:gc --delete` holds the server lock while it runs, refuses unless the clone is level with its upstream (the store may be shared with other clones, whose proposals it can't see), stops at the first failed delete and still commits the report; the commit subject is `maintenance: deleted N unreferenced blobs, reclaimed M MB`.
- *As built (26.4b, web):*
  - one URL rule in the web app (`attachmentFileUrl`): by Attachment id (`/api/serve_attachment/:id`) for every record, by path only for legacy non-record files (Source `image_local_path`, filename `portrait_attachment_id`, legacy artifact images); image gates check the kind and the id, never `local_path`;
  - upload dialogs pass `storage: 'blob'` (no `local_path`) for blob uploads and send byte-identical requests without a store; the inbox's blob flow stages `create_attachment` + `create_source` (client `S-` id) + `attach_to_entity` in the upload's batch, and bulk approve orders `create_attachment` < `create_source` < `attach_to_entity`;
  - blob portraits are role `portrait` entries (header and tree: a safe legacy filename first, then the first role-`portrait` entry); setting a person's portrait entry (`update_person_attachments`, `attach_to_entity`) demotes other portrait entries and clears the legacy filename portrait in the same commit (owner decision, 26.4b review); `attach_to_entity` accepts `direct_execute` from the web app;
  - `GET /api/blob_queue` lists queued sha256s; gallery items and album/photo images carry `sha256`; the web polls the queue only while `/api/health` reports pending uploads;
  - Storage maintenance screen: `GET /api/blobs/audit`, `GET /api/blobs/unreferenced`, `POST /api/blobs/delete_unreferenced` (`{ sha256s, confirmed: true }`), loopback + local Host + JSON only, no forwarding headers, no cross-site/foreign origin, not MCP; the delete takes the in-process upload/GC gate exclusively (bounded 30 s wait → 503) and then the repo write lock, and uses core's `upstreamStatus` (bounded fetch; remotes without an upstream are refused) with a local ahead/behind re-check inside the lock.
- **GC:** `find_unreferenced_attachments` becomes blob-aware, with the 7-day grace period. References = HEAD records ∪ open staged proposals ∪ outbox. `delete_unreferenced_attachments` stays human-gated.

## 5. Serving (26.5)

`GET /api/serve_attachment/:id` (and the path route `GET /api/attachment?path=`):
1. Load the record, then check read permission (Epic 27 hooks in here).
2. Then, by where the binary lives:
   - `storage: blob` with the S3 driver: **302** to `signedUrl(sha256, { expiresSeconds: OTLET_SIGNED_URL_SECONDS, contentType: mime, filename: original_filename })`, with `Cache-Control: private, no-store` on the redirect.
   - `storage: blob` with the local driver, or `storage: git`: stream with ETag `"<sha256>"`, `If-None-Match` → 304, and **`Range` → 206 / `Content-Range`**. 416 for an unsatisfiable range. `Content-Type` from `mime`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline; filename*=UTF-8''…`.

**Thumbnails:** `attachment_thumbnail` reads `getDerived(sha256, 'thumb-256.png')` (PDF: `pdf-p1-256.png`). If it's missing, it renders from `openAttachment`, then `putDerived`. The existing `.otlet-state/thumbs/` cache is retired.

*As built (26.5):*
- One serving policy for both routes and thumbnails (`server/src/attachments/serving-policy.ts`): the record's MIME only when it is in its kind's allow-list (else the extension type for git, octet-stream for blob); HTML, SVG and XML are never inline; RFC 6266/5987 disposition (core `contentDisposition`, the same function the S3 driver signs with); `Accept-Ranges`, exact `Content-Length` from `stat` / `store.stat` (never the record); a single `bytes=` range → 206, unsatisfiable → 416 `bytes */size`, multi-range or malformed → 200; `If-Range`; `If-None-Match` lists and weak tags; HEAD without opening the file. `canReadAttachment` is the Epic 27 hook.
- S3-backed blobs → 302 (`private, no-store`) unless `OTLET_BLOB_REDIRECT=off`, the blob is only in the outbox, or signing fails (then streamed from a local copy, or 503). Whole-blob streams are verified, holding back the last chunk until the hash matches.
- The cached store reads a range from the remote on a cache miss and fills the cache in the background.
- Thumbnails: `pdf-p1-320.png` and (images, owner decision) `thumb-320.webp`, kept at 320 px instead of 256; for every record with a sha256 when a store exists, else `thumbs/` as before. They are streamed by the server (small, and cached locally by the cached store) rather than redirected. Derived files of sources that are not cached locally (git records) are read from the remote each time, and a failed `putDerived` still serves the rendered thumbnail.
- ffprobe reads `localPath` (local driver, outbox or cache copy; a copy that vanishes mid-probe falls back to the verified temporary copy) or a signed URL (media lifetime); the temporary copy is the last resort. Review: `-protocol_whitelist https,tls,tcp` for URLs and `file` for local files, plus `-format_whitelist` (media demuxers only: no playlists or concat lists).
- Review (owner decisions): audio, video and PDF are signed for `signed_url_media_seconds` (default 6 h); with R2 unreachable, a thumbnail is drawn from the local source; thumbnails stay streamed. Also: error responses drop the success headers (ETag, cache, ranges); the inline rule is an allow-list; `If-Range` is strong; a known outage with a local copy streams instead of redirecting, and signing never marks the store reachable; background fills skip blobs over the cache cap, stop when closing and never mark the store offline; image thumbnails check pixel dimensions from the header (50 MP cap), refuse SVG, render at most two at a time; failure memory holds only file faults, bounded at 1000; the `thumbs/` folder is removed once (marker `thumbs-retired`); `canReadAttachmentPath` hooks the path route.

**Problem Details types:**

| Type | Status | Meaning |
|---|---|---|
| `blob_unavailable` | 503 | offline and not cached; `Retry-After: 30` |
| `blob_missing` | 500 | the record exists but the store lacks the blob; points at `blobs:audit` |
| `blob_integrity` | 500 | the bytes don't match the record |

## 6. Path resolver and buckets (26.6)

`packages/core/src/canonical-store/paths.ts`:

```ts
entityFilePath(root, type, id): string      // <root>/<dir>/<bucket(id)>/<id>.md
entityRelPath(type, id): string             // '<dir>/<c>/<id>.md'
bucketOf(id): string                        // last char of the ULID part, uppercase Crockford base32
listEntityFiles(root, type): AsyncIterable<string>   // walks <dir>/<c>/*.md
```

- **Every** reader and writer of entity paths uses these: `withTransaction`, `rebuildIndex`, staging (target lookups), migrations, `countAtRev` (26.8, which keeps its rule identical to `listEntityFiles`), quality, export and import.
- Before stage C, the resolver reads both layouts (flat first, then bucketed); after stage C it writes bucketed only.
- **`gitRevert` of a commit that touches flat entity paths after the reshard** is refused with a clear message. *(`gitRevert` had no production caller and was removed in Story 35.11; FR55 is served by standard git and, for merges, `undo_merge`. The rule stands for any revert the app adds later; a revert by hand (`git revert` in the data repo) has none of these checks: stop the server first (the index catches up from `index-head` at the next start) and don't revert a commit from before the reshard.)*
- **The SPEC.md layout section is updated in 26.6.**

*As built (2026-12-24):*
- **Marker:** the tracked `.ancestry-layout.json` at the repo root (`entity_layout: flat | bucketed-v1`; absent = flat). `repoLayout` caches it per root; `refreshRepoLayout` re-reads it (26.7 calls this after stage C); `layoutAtRev` reads it at a revision; `writeRepoLayout` writes it (26.7, tests). New repos start flat; 26.7 is the one switch point.
- **Resolver** (`canonical-store/paths.ts`):
  - `bucketOf`: the last ULID character, with Crockford aliases for hand-made ids.
  - `entityRelPath(type, id, layout)`; `entityFilePath`: the write path in the current layout.
  - `entityPathCandidates`, `resolveEntityPath`, `statEntity`: the current layout first, so one probe on a hit.
  - `scanEntityFiles` / `listEntityFiles`: both layouts, one per id, duplicates and misplaced files reported.
  - `isEntityRelPath` and `countEntityRelPaths`: **the counting rule**, shared by `rebuildIndex`, `scanEntityFiles` and `countAtRev`.
- **Misplaced files** (wrong bucket) are not entities: not read, indexed or counted, only reported. The blob audit still treats a misplaced attachment record as a reference, so GC never deletes its blob.
- **Writes:** `withTransaction` removes an entity's copy in the other layout in the same commit (with snapshot and rollback). `deleteEntity` removes both.
- **Readers moved onto the resolver:** `readEntity`, `rebuildIndex`, GEDCOM export, the blob audit, extraction resume, and the quality and tree loaders. The 2026-05-18 migration refuses a bucketed repo. A guard test forbids hand-built entity paths in core, server and scripts.
- **`gitRevert`** (removed in Story 35.11, see above) threw `RevertRefusedError`:
  - `across_reshard`: HEAD's marker is bucketed and the commit touches a flat entity path;
  - `merge_commit`: any merge.
- **Code review (2026-12-24):**
  - **Layout reads:**
    - Every transaction re-reads the marker under the write lock, so a marker that arrives by pull, reset or revert is honoured by the next write.
    - `writeRepoLayout` writes atomically under the lock, and the cache is keyed on the real path.
    - A broken marker is cached as its error and stops server startup.
  - **Odd IDs:** an ID that can't be bucketed reads as ENOENT, fails a write as `{ok:false}`, and a delete reaches its flat copy.
  - **Writes:** other-layout copies are removed only after the writes land, with bounded probes.
  - **What counts as an entity file** (owner decision): ID-shaped names only. Symlinks are followed everywhere. Lowercase bucket folders are reported as misplaced.
  - **Warnings, not failures** (owner decision): `rebuildIndex` lists duplicates and misplaced files as `warnings`; backup import shows them and still succeeds.
  - **Blob audit:** it protects the blob of the ignored copy of a duplicate and counts each ID once.
  - **`gitRevert`** (removed in Story 35.11) ran under the lock, accepted only hex IDs, and refused with a reason:
    - `layout_uncommitted`: the working-tree marker differs from HEAD's;
    - `across_reshard`: entity paths in the layout HEAD doesn't use, in either direction, with an accurate message for pre-reshard commits and for post-reshard commits that removed a flat copy (owner decision: refuse);
    - it re-read the layout afterwards.
  - **`layoutAtRev`:** only a missing marker means flat.
  - **Guard test:** it also catches double quotes, a bare `join(`, `path.posix.join`, string concatenation, and a folder held in a variable. A `path.join(` call split over several lines is still not caught.
- **Not covered:** per-entity history across layouts (`gitLog({path})` has no caller); Epic 29 will need both pathspecs.

## 7. Archiving decided proposals (26.9)

- The commit that records a decision (approve, reject, bulk) **removes** the staged file from `staging/`.
- The index's staged-writes table keeps decided rows. On a full rebuild, decided rows are recovered from git history: deletions under `staging/` (`git log --diff-filter=D --name-only -- staging/`, then `git show <commit>^:<path>`).
- **Required test:** delete the index, rebuild, and get the same staged-writes rows (open and decided) as before.
- **Budget:** a rebuild stays within the PRD's index-rebuild target. If recovery exceeds it on the real archive, stop and take ADR-P2's fallback to the owner.

*As built (26.9, 2026-12-24):*
- **Decision trailers.** Each decision commit carries `staged_decision`, `staged_request_id` (or a bulk chunk's `staged_request_ids`), `decided_at` and, for an edit-approve, `edited_payload` (one-line JSON). The file at `<commit>^` is still `proposed`, so the decision comes from these lines; free-text reasoning is never parsed. A file already decided when deleted (the one-time archive) carries its decision itself.
- **Recovery reads history in two git processes:** one `git log --diff-filter=D -- staging/` and one `git cat-file --batch` for every commit and pre-deletion blob. The newest deletion of a path wins; a file on disk wins over history (a reverted decision reopens the proposal). A deletion with no recorded decision is skipped and reported (a warning in backup import, not a failure).
- **Unrecorded proposals** (a batched write not yet flushed) are committed in a `stage(pre-decision)` commit before their decision. A later batch flush commits only what git can still add.
- **Terminal checks** come from the index row (`StagedWriteDecidedError`); the "already decided" responses are unchanged. The review detail page reads a decided write from disk while it is not archived, else from history.
- **One-time archive:** `archiveDecidedStagingFiles` / `pnpm staging:archive --repo <path> [--dry-run]` removes every decided file in one commit (26.7 stage D calls it); it refuses a dirty `staging/` and keeps unreadable files.
- **Measured on a scratch clone of the real repo (2026-12-24):** 36,493 proposals (36,259 approved, 233 rejected, 1 open). Archive commit 21 s. After it, `rebuildIndex` 7.0 s plus staging rebuild 6.5 s = **13.5 s** (budget 2 min); 36,492 rows recovered from history, **rows identical** to before, 0 skipped; `staging_count` at HEAD = 1. A decided write's detail lookup takes 0.02–0.05 s. The fallback (per-batch archive files) is not needed.

## 8. Migration (26.7): stages, entry and exit checks

Each stage is its own command, `pnpm migrate:blobs <stage> [--dry-run]`, and its own commit or commits. A full 26.8 export and rehearsal must have passed within 24 hours before stages **B** and **D**.

| Stage | Does | Entry check | Exit check |
|---|---|---|---|
| **A** Upload and verify | Put every `attachments/img|doc|…` binary (all kinds except `text`) into the store, keyed by its actual SHA-256. The repo is not changed. | Store reachable; clean tree; export ≤ 24 h old | For every v1 record: `store.has(sha256)`, and the record's `sha256` equals the file's actual hash (mismatches listed and fixed first) |
| **B** Rewrite records | v1 → v2: `storage: blob` (drop `local_path` and Source `image_local_path`), or `storage: git` for text. Then `git rm` the uploaded binaries. One commit. | A passed; fresh export | Index rebuild with 0 errors; every attachment opens via `openAttachment`; `blobs:audit` clean |
| **C** Reshard | Move every entity file into its bucket. One commit, rename-only (`git mv`; content unchanged). | B passed | Counts per type unchanged; index rebuild clean; 26.8 counts match |
| **D** Archive staging | Remove decided proposals from `staging/`. One commit. | C passed; 26.9 shipped; fresh export | Staged-writes rows identical before and after a rebuild |

**Baseline (read-only check, 2026-12-23):** every record's `sha256` matches its file (2,443 of 2,443); 1 orphan file (1 document with no record), which goes to the GC report; 285 hashes are shared by 748 records. 2,443 records therefore hold about 1,980 distinct contents (2,443 − (748 − 285)); without the 5 text files, which stay in git, stage A uploads about 1,975 blobs. The dry run reports the exact number.

*As built (26.7, rehearsed 2026-12-24 on a scratch clone with a scratch store; runbook `docs/operating/migration-26-7.md`):*
- **Command:** `pnpm migrate:blobs <A|B|C|D> --repo <path> [--dry-run] [--export <dir>]`, using the store itself (not the cache/outbox), holding the server lock, refusing a dirty tree. B and D re-run the export's restore before changing anything. Reports: counts in `implementation-artifacts/migration/`; ids and paths only in the data repo's local state folder.
- **B also converts legacy references:** Source `image_local_path` is removed (its record is linked as `primary_scan`; added if missing); a filename `portrait_attachment_id` becomes the person's `portrait` attachment entry (other portrait entries become `other`). Any other `attachments/<binary kind>/` path in an entity file stops the stage. **The unreferenced file moves to `attachments/unreferenced/`** and stays in git (lossless; outside the folders the rewrite removes), instead of going to the GC report.
- **Exit checks:**
  - A: every blob stored, with the right size;
  - B: index 0 errors; every doc and text file plus 200 images read back by sha256; blob audit clean; no leftovers;
  - C: renames only, equal counts, a clean index;
  - D: identical staged-writes rows.
- **Rehearsal numbers:**
  - A: 1,975 blobs (3.0 GB) in 28 s;
  - B: 2,438 records to blob and 5 to git; 1,004 source paths and 194 portraits converted; 39 s;
  - C: 14,139 moves, 34 s;
  - D: 36,492 archived, 37 s.
  - Each stage's export rehearsal adds about 40 s.

Then the **one-week trial** on the new layout (owner decision), followed by the history rewrite.

## 9. History rewrite: runbook outline (26.7)

1. Freeze writes (server stopped). Take a fresh 26.8 export and run the rehearsal: must pass.
2. Fresh **mirror clone** in a scratch folder; never rewrite the working repo in place.
3. `git filter-repo --path attachments/img --path attachments/doc --path attachments/audio --path attachments/video --path attachments/gedcom --path attachments/bin --invert-paths`. Text attachments stay.
4. **Verify the rewrite:**
   - HEAD's tree equals the pre-rewrite HEAD minus nothing (stage B already removed the binaries at HEAD);
   - every commit count and message is kept;
   - `git fsck --full`;
   - `.git` under 150 MB.
5. Push to a **fresh GitHub repo**; archive the old repo read-only (owner decision).
6. **Switch over:**
   - move the working copy aside (keep it until the trial of the new repo ends);
   - clone the new repo;
   - rebuild the index;
   - point the app at the new clone.
7. **Re-clone every other copy** (owner's list, Decision 5). Old clones must never push to the new repo; they have the old history.
8. **Rollback:** the archived old repo and the pre-rewrite export restore the previous state exactly (26.8 import).

*As built (26.7, rehearsed 2026-12-24):*
- **filter-repo options:** `--force --prune-empty never --prune-degenerate never`. By default filter-repo drops commits that become empty (a commit that only added a binary), which would change the commit count.
- **`pnpm migrate:verify-rewrite --old <repo> --new <rewritten>` checks:**
  - every ref is kept;
  - the live branch's tip tree is identical (older refs from before stage B lose their binaries by design and are only reported);
  - the commit count and every message are the same, in order;
  - `git fsck --full` is clean;
  - the object store is under 150 MB;
  - a clone rebuilds the same entity and staged-write counts.
- **The new working copy** is a clone of the mirror with the live branch renamed to `main`. `pnpm index:rebuild --repo <path>` builds its index (the server doesn't).
- **Rehearsal:** 2.8 GB → **46 MB**; 13,115 commits and messages kept; all checks passed. Reverting D, C, B in order restores the pre-migration tree.

## 10. Story map

| Story | Builds |
|---|---|
| 26.2 | §1, §2 (interface, drivers, config, conformance with MinIO) |
| 26.3 | §3 (cache, outbox, status) |
| 26.4 | §4 (record v2, `attachmentContent`, write path, reject, audit, GC; absorbs 15-4, 15-5) |
| 26.5 | §5 (serving with redirect or Range, derived thumbnails, Problem types) |
| 26.6 | §6 (resolver, buckets, dual-layout reads, revert guard, SPEC.md) |
| 26.7 | §8, §9 (migration stages A–D, trial, history rewrite, runbook) |
| 26.9 | §7 (archive decided proposals, rebuild from history) |
| 26.8 | done: the export and import these stages gate on |
