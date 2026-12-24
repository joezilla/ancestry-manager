# Story 26.2: BlobStore core — local and S3 drivers

Status: done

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

- [x] **T1 — Interface, errors, keys** (AC 1): `blobs/{types.ts,errors.ts,keys.ts,index.ts}`. Reuse or move 26.8's `blobKey`, `verifyingStream` and `hashingStream`, keeping a single copy.
- [x] **T2 — Local driver** (AC 2): `blobs/local.ts`, plus the inside-repo guard.
- [x] **T3 — Conformance suite on the local driver** (AC 5), red then green: `blobs/conformance.ts`, `blobs/local.test.ts`.
- [x] **T4 — Dependencies** (AC 6): add them and check `pnpm install` and the build.
- [x] **T5 — S3 driver** (AC 3): `blobs/s3.ts`, lazily imported via `createBlobStore`.
- [x] **T6 — MinIO harness** (AC 5): `blobs/s3.test.ts` with testcontainers, or a given endpoint; a clear skip otherwise. Run it with Docker started.
- [x] **T7 — Config** (AC 4): `blobs/config.ts`, with tests (env vs toml precedence, missing keys, secret redaction).
- [x] **T8 — Smoke script and docs** (AC 7): `scripts/blobs/smoke.ts`, `docs/operating/blob-store.md`.
- [x] **T9 — Verify** (AC 8).

### Review Findings

Code review 2026-12-24 (three reviewers: change only, edge cases, acceptance criteria).

- [x] [Review][Patch] backup.test.ts imports `BlobSink`/`BlobSource` from the backup barrel, which no longer exports them (hidden because test files aren't typechecked); stale comment in blob-io.ts [packages/core/src/backup/backup.test.ts:23]
- [x] [Review][Patch] S3 `put` reports `existed` for a wrong-size or metadata-less copy; a 412 is never re-checked, so such an object blocks the real one forever; a 409 conflict isn't deduped [packages/core/src/blobs/s3.ts:147,226]
- [x] [Review][Patch] Single S3 put sends no `ChecksumSHA256`, so the server never checks the bytes against the known hash [packages/core/src/blobs/s3.ts:134]
- [x] [Review][Patch] A missing or misnamed bucket (`NoSuchBucket`) reads as "blob not found"; `delete` swallows errors from deleting derived files [packages/core/src/blobs/s3.ts:61,255]
- [x] [Review][Patch] `delete` ignores per-key `Errors` from `DeleteObjects`; derived files are deleted after the source, so a failure orphans them [packages/core/src/blobs/s3.ts:186]
- [x] [Review][Patch] `list` and derived-delete stop silently when a store says "truncated" without a continuation token [packages/core/src/blobs/s3.ts:187,251]
- [x] [Review][Patch] Large uploads classify the caller's own stream failure (ECONNRESET, AbortError) as "store unavailable" [packages/core/src/blobs/s3.ts:174]
- [x] [Review][Patch] `put` doesn't destroy the source stream when head/stat/mkdtemp throws, and an early source error can go unhandled [packages/core/src/blobs/s3.ts:226; local.ts:125]
- [x] [Review][Patch] Integrity failures are recognised by message prefix (a not-found error matches it); make `verifyingStream` throw a typed error [packages/core/src/blobs/streams.ts; local.ts:76; s3.ts:130,172; backup/export.ts:222]
- [x] [Review][Patch] Single S3 put leaves the temp file's read stream open on 412 or early errors [packages/core/src/blobs/s3.ts:138]
- [x] [Review][Patch] No fallback for S3-compatible servers that reject `If-None-Match` (AC 3) [packages/core/src/blobs/s3.ts:147]
- [x] [Review][Patch] No connection/request timeouts on the S3 client, so a stalled connection hangs forever [packages/core/src/blobs/s3.ts:96]
- [x] [Review][Patch] Multipart buffers up to 256 MiB per upload (4 × 64 MiB parts); use 8 MiB parts [packages/core/src/blobs/s3.ts:164]
- [x] [Review][Patch] The "outside the data repo" check is opt-in; require `dataRepoRoot` for the local driver and reject relative or `~` folders (AC 2) [packages/core/src/blobs/config.ts:100,126; local.ts:57]
- [x] [Review][Patch] Config parsing: an empty env var hides the TOML value; `[blob_store] # comment` or `[ blob_store ]` is silently ignored; TOML escapes are mis-decoded; a parse error can echo a secret line; numbers like `0x10`/`1e3` accepted; endpoint not validated as a URL and may carry a path [packages/core/src/blobs/config.ts]
- [x] [Review][Patch] Local `list` swallows EACCES/EIO, so an export could silently miss blobs [packages/core/src/blobs/local.ts:141]
- [x] [Review][Patch] Local durability: newly created parent folders aren't fsynced; `.tmp-*` files left by a crash are never removed [packages/core/src/blobs/local.ts:69]
- [x] [Review][Patch] Local `get`/`getDerived` stat then open, so a concurrent delete gives a raw ENOENT from the stream; open first [packages/core/src/blobs/local.ts:111,165]
- [x] [Review][Patch] Range on an empty blob: local returns an empty stream, S3 throws RangeError; make both RangeError [packages/core/src/blobs/local.ts:51]
- [x] [Review][Patch] `inlineDisposition` throws URIError on a filename with a lone surrogate [packages/core/src/blobs/s3.ts:91]
- [x] [Review][Patch] Smoke script: a failing cleanup hides the original error [scripts/blobs/smoke.ts:44]
- [x] [Review][Patch] Tests: the large-object integrity failure path is untested (and, on S3, that no multipart upload is left behind); test 2's "nothing rewritten" isn't checked [packages/core/src/blobs/blob-store.conformance.ts]
- [x] [Review][Patch] Spec still names `blobs/conformance.ts`; operating doc lacks the lifecycle rule that aborts incomplete multipart uploads [docs/design/blob-storage-spec.md:76; docs/operating/blob-store.md]
- [x] [Review][Defer] A same-size corrupt local copy counts as present (needs hashing) [packages/core/src/blobs/local.ts:125] — deferred to `blobs:audit` (26.4)
- [x] [Review][Defer] SDK retry of `PutObject` re-sends an already-read file stream [packages/core/src/blobs/s3.ts:134] — deferred: the 26.3 outbox retries whole puts
- [x] [Review][Defer] Errors mid-read (ECONNRESET, ENOENT) aren't mapped to Blob errors [packages/core/src/blobs/s3.ts:210] — deferred to serving (26.5)
- [x] [Review][Defer] Signed-URL content type is caller-controlled with an inline disposition [packages/core/src/blobs/s3.ts:266] — deferred to the serving allow-list (26.5)
- [x] [Review][Defer] Multipart parts carry no server-side checksum [packages/core/src/blobs/s3.ts:160] — deferred until R2's per-part SHA-256 support is confirmed
- [x] [Review][Defer] Test files aren't typechecked (`*.test.ts` excluded in tsconfig) [packages/core/tsconfig.json] — deferred, pre-existing and repo-wide
- [x] [Review][Defer] HEAD can't tell a missing bucket from a missing key (404 without a body) [packages/core/src/blobs/s3.ts:113] — deferred: `blobs:smoke` and a future startup check catch it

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

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).
- **Core `blobs/`:**
  - `types.ts` (`BlobRef`, `BlobSource`, `BlobSink`, `BlobStore`), `errors.ts`, `keys.ts`, `streams.ts`;
  - `local.ts` (atomic temp+fsync+rename, verify while streaming, inside-repo guard, a damaged copy gets replaced);
  - `s3.ts` (HEAD first; single conditional put after verifying into a temp file; multipart above the threshold through a verifying stream; `x-amz-meta-sha256`; Range; presign with RFC 5987 disposition; store and network errors become `BlobUnavailableError` without secrets);
  - `config.ts` (env over `[blob_store]`, defaults of 900 s and 10 GiB, `createBlobStore` with the S3 driver imported on demand).
- **One copy of the shared helpers:** 26.8's `blob-io.ts` moved to `blobs/streams.ts` + `blobs/types.ts`. `backup/blob-io.ts` re-exports them, and the backup module's wrapper became `exportBlobPath` (it delegates to `blobKey`), avoiding two public `blobKey` exports.
- **Conformance suite:** `blobs/blob-store.conformance.ts` (spec tests 1–11). It is excluded from `dist` (`**/*.conformance.ts` in core's tsconfig), because it imports vitest. **Deviation:** the spec named it `blobs/conformance.ts`.
- **MinIO:**
  - **MinIO stopped publishing its free Docker images in October 2025** (`minio/minio` and `quay.io/minio/minio` are no longer pullable).
  - The tests use **Chainguard's free MinIO build** (`cgr.dev/chainguard/minio:latest`, MinIO RELEASE.2026-12-21), overridable with `ANCESTRY_TEST_MINIO_IMAGE`. The `@testcontainers/minio` helper works with it unchanged. Still MinIO, as approved; only the image source differs.
- **Results:**
  - local driver: 11 conformance tests plus 3 driver-specific ones;
  - **S3 against a real MinIO: 11 conformance tests plus 2** (wrong secret / unreachable endpoint without a secret leak; disposition encoding);
  - config: 7.
  - Without MinIO the S3 suite is reported as skipped.
  - **Mutation check:** removing verification from the S3 single put fails conformance test 3.
- **Lazy loading:** in `dist`, the only reference to `s3.js` is the dynamic `import()` in `config.js`; no other core module imports the AWS SDK.
- **Dependencies (approved):**
  - core runtime: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/lib-storage` `~3.1197.0`;
  - core dev: `testcontainers`, `@testcontainers/minio` `~12.2.3`;
  - root `pnpm.neverBuiltDependencies` gained `cpu-features` and `ssh2`. These are optional native builds pulled in by testcontainers' Docker client; they failed for lack of node-gyp and aren't needed.
- **`blobs:smoke`** (owner-run) checked against a throwaway MinIO: put/has/get/range/signed URL/delete all ok, and no secret in the output. Docs: `docs/operating/blob-store.md`, including the R2 setup steps.
- **Not done (optional in AC 4):** the server startup log line. The server is unchanged (AC 8).
- **Verification (AC 8):**
  - Full suite: **2934 passed, 15 skipped** (the 3 skipped before + the 12 S3 tests, which run with `ANCESTRY_TEST_MINIO=1` and pass: 13 of 13). That run used `--maxWorkers=4`.
  - Two earlier default-parallel runs had different, unrelated timeouts each time (web component tests, worker-start timeouts) while the Mac's load average was 86 from macOS background services. Every one of those files passed when re-run alone.
  - `pnpm -r typecheck` exit 0; ESLint clean on the touched files (one type-import fix in `s3.ts`).

### File List

New:
- `packages/core/src/blobs/{types.ts,errors.ts,keys.ts,local.ts,s3.ts,config.ts,index.ts}`
- `packages/core/src/blobs/streams.ts` (moved from `backup/blob-io.ts`)
- `packages/core/src/blobs/blob-store.conformance.ts`
- `packages/core/src/blobs/{local.test.ts,s3.test.ts,config.test.ts}`
- `scripts/blobs/smoke.ts`
- `docs/operating/blob-store.md`

Modified:
- `packages/core/src/backup/blob-io.ts` (now re-exports), `backup/manifest.ts` (`exportBlobPath`), `backup/export.ts`, `backup/import.ts`, `backup/index.ts`, `backup/backup.test.ts`
- `packages/core/src/index.ts` (exports `blobs/`)
- `packages/core/tsconfig.json` (excludes `*.conformance.ts`)
- `packages/core/package.json`, `pnpm-lock.yaml` (dependencies)
- `package.json` (`neverBuiltDependencies`)
- `scripts/package.json` (`blobs:smoke`)
- `_bmad-output/implementation-artifacts/26-2-blobstore-core-local-and-s3-drivers.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)

## Change Log

- 2026-12-23: Story created; the owner approved the dependencies and Docker for MinIO.
- 2026-12-23: Implemented the BlobStore core, the local and S3 drivers, config, the conformance suite (MinIO via Chainguard's image), the smoke script and docs. Status → review.
- 2026-12-24: Code review (three reviewers). Applied all 23 patches: S3 put re-checks a refused conditional put and replaces invalid copies, sends `ChecksumSHA256`, has timeouts, 8 MiB parts and a fallback for servers without conditional puts; a missing bucket is a store failure; delete and list surface partial failures; integrity failures are a typed error from `verifyingStream`; the local driver needs an absolute folder and (via `createBlobStore`) the data repo root, opens before reading, fsyncs new folders and sweeps stale temp files; stricter `[blob_store]` parsing; more conformance tests (large-path failures, leftovers, nothing rewritten, empty-blob ranges). 7 items deferred (see deferred-work.md). Suite 2944 passed / 20 skipped; S3 suite 18/18 on MinIO; 4 mutation checks caught. Status → done.
