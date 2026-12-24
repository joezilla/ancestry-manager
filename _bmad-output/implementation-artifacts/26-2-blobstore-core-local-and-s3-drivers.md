# Story 26.2: BlobStore core — local and S3 drivers

Status: ready-for-dev

<!-- Created 2026-12-23 by bmad-create-story. Epic 26. Contract: docs/design/blob-storage-spec.md §1–2 and ADR-P1 (Accepted 2026-12-23). Sprint plan S2. -->

## Story

As the owner of the archive,
I want one blob-store interface with a local-folder driver and an S3-compatible (Cloudflare R2) driver, both with verified, atomic writes,
so that the next stories can move binaries out of git onto a store that never keeps a corrupt or half-written file.

## Context

- **ADR-P1 is Accepted.** The owner's choices:
  - R2 + cache + outbox in local mode (cache and outbox come in 26.3);
  - thumbnails as derived blobs;
  - 15-minute signed URLs;
  - a 10 GiB cache.
- **The contract is spec §1 (interface, errors, keys) and §2 (drivers, config, conformance suite).** This story builds only the store. Nothing in the app uses it yet:
  - the write path and the readers are 26.4;
  - serving is 26.5;
  - the cache and outbox are 26.3.
- **26.8 already defines what the store must satisfy** (`packages/core/src/backup/blob-io.ts`):
  - `BlobSource { list, open }` and `BlobSink { has, write }`;
  - `verifyingStream(sha256, size)`, which errors **before it ends** on a mismatch;
  - `hashingStream`, `sha256File`;
  - `blobKey()` in `backup/manifest.ts` gives `blobs/<aa>/<bb>/<sha256>`.
  
  **Reuse these; don't duplicate them.** Move `blobKey` and the streams into `blobs/` only if that keeps one copy, and re-export them from `backup/`.
- **Environment found during story creation:**
  - Docker is installed but **not running**, and MinIO is not installed.
  - No CI workflow exists (`.github/workflows` is absent).
  - Latest versions on npm today: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` and `@aws-sdk/lib-storage` 3.1197.0; `testcontainers` / `@testcontainers/minio` 12.2.3.
- **The web app never imports core at runtime** (it mirrors what it needs), so an SDK in core doesn't reach the browser bundle. Core is still loaded by the server and the scripts, so **the S3 driver is loaded lazily** (dynamic `import()`), and local-only setups never load the SDK.

## Acceptance Criteria

1. **Interface and errors exactly as spec §1**, in `packages/core/src/blobs/`:
   - `BlobRef`, `BlobStore` (extends 26.8's `BlobSource` and `BlobSink`);
   - `BlobNotFoundError`, `BlobUnavailableError`, `BlobIntegrityError`, `BlobConfigError`;
   - key helpers for source blobs (`blobs/<aa>/<bb>/<sha256>`) and derived blobs (`derived/<sha256>/<variant>`, variant matching `^[a-z0-9][a-z0-9.-]{0,40}$`);
   - all exported from `@ancestry-manager/core`.
   
   An invalid sha256 or variant is rejected before any I/O.
2. **Local driver** (`createLocalBlobStore({ dir })`):
   - **Atomic put:** temp file in the same folder (`.tmp-<random>`), stream through `verifyingStream`, fsync, then rename. A mismatch or a source error leaves nothing visible, not even a temp file.
   - `put` of an existing blob returns `'existed'` without rewriting it.
   - `get` with `{ start, end? }` reads a byte range.
   - `list` yields source blobs only: no derived blobs, no temp files.
   - `delete` is idempotent; derived blobs work as in spec §1; `signedUrl` returns `null`.
   - **The store folder must not be inside the data repo**: a startup check throws `BlobConfigError` (real paths, case-aware, reusing 26.8's `isInside` / `realpathDeep`).
3. **S3 driver** (`createS3BlobStore({ endpoint, bucket, region, accessKeyId, secretAccessKey })`):
   - **Single put** below 64 MiB: the bytes are verified before the request completes, using a `verifyingStream` on a buffered or temp-file source.
     - `PutObject` with `If-None-Match: *`, `ContentLength`, `ContentType`, and metadata `sha256`.
     - **412** (already exists) means `'existed'`; S3 servers without conditional puts get a `HeadObject` fallback.
   - **Multipart** at or above 64 MiB via `@aws-sdk/lib-storage` `Upload`. The object becomes visible only on completion; a verification failure aborts the upload.
   - `has` / `stat` use `HeadObject` and need the `sha256` metadata and a matching size; otherwise "not present".
   - `get` uses `GetObject`, with `Range` when asked.
   - `list` uses `ListObjectsV2` over `blobs/`, paginated.
   - `delete` uses `DeleteObject`.
   - `signedUrl` uses `@aws-sdk/s3-request-presigner` with `ResponseContentType` and `ResponseContentDisposition` (`inline; filename*=UTF-8''…`). `expiresSeconds` is limited to 1–604,800.
   - Network or credential failures become `BlobUnavailableError`, with no secrets in the message. A 404 on read becomes `BlobNotFoundError`.
   - **The driver is loaded lazily:** the SDK is imported only when an S3 store is created.
4. **Config** (`loadBlobStoreConfig(env, toml?)` + `createBlobStore(config, { dataRepoRoot })`):
   - keys as spec §2 (`ANCESTRY_BLOB_DRIVER`, `ANCESTRY_BLOB_DIR`, `ANCESTRY_S3_*`, `ANCESTRY_SIGNED_URL_SECONDS` defaulting to 900; the cache keys are read but used only by 26.3);
   - `[blob_store]` in `.ancestry-manager.toml`, with env taking precedence;
   - missing or invalid values give `BlobConfigError` naming the key, **never its value** for secrets;
   - **no driver configured means no blob store** (`null`): the app keeps working on git binaries until 26.4.
   
   Not wired into the server yet, beyond an optional startup log line saying which driver is configured (no secrets).
5. **Conformance suite** (`packages/core/src/blobs/conformance.ts`, spec §2 tests 1–11). It is one parameterised suite:
   - **it always runs against the local driver;**
   - **it runs against a real MinIO** when `ANCESTRY_TEST_MINIO=1` (and Docker is available), never mocked. A container is started with `@testcontainers/minio`, or `ANCESTRY_TEST_MINIO_ENDPOINT` points at a running MinIO.
   
   Without either, the S3 run is **skipped with a clear message**, never silently passed. Test 11 is the 26.8 round trip: an export with the store as `BlobSource` and an import with a fresh store as `BlobSink`.
6. **Dependencies (approval needed, see Dev Notes):**
   - runtime, core: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/lib-storage`, pinned to one minor version;
   - dev, core: `@testcontainers/minio` (and `testcontainers`).
   
   No other new dependency. `pnpm install` must keep the Node 24 / `neverBuiltDependencies` setup working.
7. **A real-R2 smoke test, optional and owner-run:** `pnpm --filter @ancestry-manager/scripts blobs:smoke` puts, heads, gets with a range, signs a URL, fetches it and deletes **one synthetic blob** in the configured bucket. It is never run automatically and is documented in `docs/operating/blob-store.md`, with R2 setup steps: create the bucket, create a token scoped to that bucket with Object Read & Write, and set the env keys.
8. **No regressions:** the full suite, typecheck and lint pass. No server behaviour change and no change to the data repo.

## Tasks / Subtasks

- [ ] **T1 — Interface, errors, keys** (AC 1): `blobs/{types.ts,errors.ts,keys.ts,index.ts}`. Reuse or move 26.8's `blobKey`, `verifyingStream` and `hashingStream`, keeping a single copy.
- [ ] **T2 — Local driver** (AC 2): `blobs/local.ts`, plus the inside-repo guard.
- [ ] **T3 — Conformance suite on the local driver** (AC 5), red then green: `blobs/conformance.ts`, `blobs/local.test.ts`.
- [ ] **T4 — Dependencies** (AC 6): add them and check `pnpm install` and the build.
- [ ] **T5 — S3 driver** (AC 3): `blobs/s3.ts`, lazily imported via `createBlobStore`.
- [ ] **T6 — MinIO harness** (AC 5): `blobs/s3.test.ts` with testcontainers, or a given endpoint; a clear skip otherwise. Run it with Docker started.
- [ ] **T7 — Config** (AC 4): `blobs/config.ts`, with tests (env vs toml precedence, missing keys, secret redaction).
- [ ] **T8 — Smoke script and docs** (AC 7): `scripts/blobs/smoke.ts`, `docs/operating/blob-store.md`.
- [ ] **T9 — Verify** (AC 8).

## Dev Notes

### Guardrails

- **Build only what spec §1–2 says.** No cache or outbox (26.3), no app wiring (26.4/26.5).
- **Never keep a corrupt or partial blob** (ADR-P1 d, h). Every put path verifies the bytes before the object becomes visible.
- **Secrets:** never in logs, errors, test snapshots or the repo. Test credentials for MinIO are the container's generated ones.
- **No mocking of S3** for the conformance suite (spec §2; project rule: real systems in tests). Unit tests for error mapping may use a stub `S3Client` *in addition*, never instead.
- **Stream, don't buffer gigabytes:** the hard caps go up to video sizes. Single puts below 64 MiB may buffer to a temp file for a known length and verification; never hold a whole large file in memory.
- **The local driver's folder is outside the data repo;** reuse 26.8's `realpathDeep` / `isInside`, and don't write a second implementation.

### Owner answers (2026-12-23)

- **Dependencies approved:** the three AWS SDK v3 packages (runtime, core) and testcontainers (dev).
- **MinIO:** the owner starts Docker Desktop, and the tests start a throwaway MinIO container.

### Questions for the owner (as asked)

1. **Approve the new dependencies** (AC 6): three AWS SDK v3 packages (runtime, core) and testcontainers (dev).
2. **Docker for the MinIO tests:** Docker Desktop must be running while 26.2 is developed and whenever you want the S3 run of the suite. The alternative is installing the MinIO binary with Homebrew and pointing `ANCESTRY_TEST_MINIO_ENDPOINT` at it.

### Code to reuse

- `packages/core/src/backup/blob-io.ts`: `BlobSource`, `BlobSink`, `verifyingStream`, `hashingStream`, `sha256File`.
- `packages/core/src/backup/manifest.ts`: `blobKey`.
- `packages/core/src/backup/repo-facts.ts`: `realpathDeep`, `isInside`, `CASE_INSENSITIVE_FS`.
- `packages/core/src/backup/backup.test.ts`: the `folderBlobs` fake (replace it with the real local store in test 11).
- `scripts/backup/cli.ts`: `parseFlags`, `say`, `fail` for the smoke script.

### References

- [Source: docs/design/blob-storage-spec.md §1, §2, §10]
- [Source: _bmad-output/planning-artifacts/architecture.md — ADR-P1 (Accepted), owner's answers]
- [Source: _bmad-output/implementation-artifacts/26-8-full-export-and-import.md — BlobSink contract, review findings]
- R2 facts used: presigned URLs last at most 7 days; `PutObject` supports `If-None-Match: *` (developers.cloudflare.com/r2/api/s3/presigned-urls, /r2/api/s3/conditional-operations, checked 2026-12-23).

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).

### File List
