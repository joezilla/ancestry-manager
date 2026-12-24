# Story 26.3: Local read-through cache and offline outbox

Status: done

<!-- Created 2026-12-24 by bmad-create-story. Epic 26. Contract: docs/design/blob-storage-spec.md §3 and ADR-P1 (Accepted 2026-12-23). Builds on 26.2 (BlobStore, local + S3 drivers, reviewed, commit f74c68f). -->

## Story

As the owner working offline,
I want cached files to keep opening and new uploads to queue,
so that local mode stays usable without a network connection.

## Context

- **ADR-P1 (Accepted):** R2 holds the master copy. A local cache (default 10 GiB) keeps reads fast and working offline, and an outbox holds uploads until R2 is reachable. Local-driver-only mode (no R2) uses **no** cache or outbox.
- **26.2 is done:** `BlobStore`, `createLocalBlobStore`, `createS3BlobStore`, `loadBlobStoreConfig` (already reads `cache_dir` / `cache_max_bytes`), `createBlobStore`, the conformance suite, typed `BlobIntegrityError` from `verifyingStream`.
- **Nothing in the app reads or writes blobs yet** (that starts in 26.4). This story builds the cache, outbox and drainer in core, and wires the configured store into the server so `/api/health` and the UI can show the outbox. The per-attachment "waiting to upload" badge needs records that point at blobs, so it lands in 26.4 (see "Scope" below).
- **26.2 deferred item closed here:** "SDK retry of `PutObject` re-sends an already-read file stream". The outbox makes every upload retryable from a file on disk (see AC 3).

## Scope (what is in and out)

| In 26.3 | Later |
|---|---|
| `CachedBlobStore` (cache, outbox, drainer, eviction, `outboxStatus()`) in core | Upload route / record v2 / readers → **26.4** |
| `openConfiguredBlobStore()`: config → store (S3 wrapped in the cache; local bare) | Per-attachment "waiting to upload" badge → **26.4** (needs `storage: blob` records) |
| Server: build the store at startup, start/stop the drainer, `ctx.blobStore` | Problem types `blob_missing`, `blob_integrity` → **26.5** |
| `GET /api/health` with blob store + outbox status | Serving, Range over HTTP, signed-URL redirects → **26.5** |
| Problem `blob_unavailable` (503 + `Retry-After`) for HTTP and MCP | |
| Shell indicator: "N uploads waiting" | |

## Acceptance Criteria

1. **`CachedBlobStore`** (`packages/core/src/blobs/cached.ts`), `createCachedBlobStore(remote, { cacheDir, outboxDir, maxBytes, logger?, now? })`, implements `BlobStore` (driver `'cached'`, plus `remoteDriver`).
   - **Storage reuses the 26.2 local driver** for both the cache (`cacheDir`) and the outbox (`outboxDir`): atomic, verified writes, temp-file sweep. No second copy of that logic.
   - **Read (`get`, `open`):**
     - outbox hit → serve from the outbox;
     - cache hit → check the size against the cache index (cheap), touch its access time, serve;
     - miss → `remote.stat` for the size, then fill: stream `remote.get` through `verifyingStream` into the cache (via the local driver's `put`), then serve from the cache. A mismatch throws `BlobIntegrityError` and **nothing is cached**.
     - Concurrent misses for the same blob share one fill (an in-flight map).
     - `range` is served from the local copy (after a full fill on a miss).
   - **Remote unreachable** (`BlobUnavailableError` from the remote): a cache or outbox hit is served; a miss throws `BlobUnavailableError`.
   - `has` / `stat`: outbox or cache first (no network), else the remote.
2. **Eviction:**
   - LRU by last access, tracked in an index file in the cache folder (`cache-index.json`: `{ version: 1, entries: { [sha256]: { size, atime } } }`), written atomically (temp + rename), debounced, and on `close()`.
   - When the cache's total size passes `maxBytes`, evict least-recently-used blobs (and their derived files) down to **90 % of `maxBytes`**.
   - **Outbox entries never count and are never evicted.**
   - A missing or corrupt index is rebuilt from the cache folder's `list()` (access time = file mtime), with a warning, never a crash.
   - `maxBytes: 0` disables caching (reads stream straight from the remote; the outbox still works).
3. **Outbox and `put` (outbox first):**
   - `put(ref, data)` first writes the verified blob to the outbox (local driver `put`; a mismatch throws `BlobIntegrityError` and nothing is kept). Then it tries `remote.put` **from the outbox file**:
     - success (`stored` or `existed`) → move the file into the cache (rename on the same filesystem; copy + verify if `EXDEV`), remove the outbox entry, return the remote's result;
     - `BlobUnavailableError` (offline or a network error) → keep it in the outbox, wake the drainer, return `'stored'`;
     - any other error (e.g. `BlobIntegrityError` from the server's checksum) → remove the outbox entry and rethrow.
   - If the blob is already in the cache or outbox with the right size, return `'existed'` without touching the remote.
   - Why outbox first: a source stream can't be replayed after a failed upload. Writing it locally first makes every upload retryable (this closes the 26.2 SDK-retry deferral).
   - The outbox lives at `<dataRepoRoot>/.ancestry-manager-state/blob-outbox/` (already gitignored by the state folder's `*`), survives restarts, and is drained on startup.
4. **Drainer:**
   - `start()` / `stop()` (and `close()` = stop + flush the index). Not started by the constructor.
   - Uploads outbox entries one at a time, oldest first, with `remote.put` (conditional put, from 26.2), then moves each into the cache as in AC 3.
   - Backoff on `BlobUnavailableError`: 1 s, doubling, capped at 5 min, with jitter; reset after a success. A `put()` that queues wakes it immediately.
   - A non-retryable error on one entry (e.g. integrity) moves that entry to `blob-outbox/failed/` with a reason file and logs it at `error`, and the drainer continues. It never deletes a queued blob silently.
   - `stop()` waits for an in-progress upload to settle (bounded, 10 s) and never leaves a half-moved entry.
5. **`outboxStatus()`** returns `{ pending: number, bytes: number, oldest?: string /* ISO */, failed: number, last_error?: string, next_attempt?: string /* ISO */, online: boolean }`. No secrets, no paths.
6. **Export source covers remote ∪ outbox:**
   - `list()` yields remote blobs plus outbox blobs (deduplicated by sha256). `open()` serves outbox, cache, then remote.
   - **While the remote is unreachable, `list()` throws `BlobUnavailableError`.** An export then refuses with that error instead of writing an incomplete backup. Queued blobs are always included when the export runs (they're in the outbox). (Interpretation of the epic's "export while offline includes queued blobs"; see Questions.)
   - `delete(sha)` removes it from the remote, the cache and the outbox. `signedUrl(sha)` returns `null` when the blob exists only in the outbox (it must be served locally), else the remote's URL.
   - Derived blobs: `getDerived` reads the cache, then the remote (filling the cache); `putDerived` writes to the cache and best-effort to the remote (a failure is logged, not queued; derived blobs can be re-rendered).
7. **Conformance:** the 26.2 suite (`blob-store.conformance.ts`) passes for `CachedBlobStore` over a local-driver remote (always), and over the S3 driver on MinIO when `ANCESTRY_TEST_MINIO=1`. Any conformance test that needs a driver-specific hook gets one; none is skipped for the cached store. (Test 10: `signedUrl` delegates to the remote, so the local-remote case expects `null` and the S3 case runs fully.)
8. **Offline behaviour tests** use a real remote store wrapped in a small fault switch (`offline = true` makes every remote call throw `BlobUnavailableError`). Not a mock of S3: the bytes go to a real local or MinIO store.
   - offline: cache hit served; miss → `BlobUnavailableError`; `put` → `'stored'` and `outboxStatus().pending === 1`;
   - back online: the drainer uploads, the outbox empties, the remote has the blob, the cache holds it;
   - a restart (new `CachedBlobStore` on the same folders) drains what the previous one queued;
   - a corrupt cache file (right size, wrong bytes, written behind the store's back) is detected on a fill-from-remote path only; a wrong-size cache file is treated as a miss and refilled;
   - eviction: filling past `maxBytes` evicts down to 90 %, LRU order, outbox untouched.
9. **Configured store (`openConfiguredBlobStore`)** in `blobs/config.ts`: `({ config, dataRepoRoot, logger? }) → { store, drainer?, describe } | null`.
   - `null` config → `null`.
   - `local` → `createBlobStore(config, { dataRepoRoot })` bare (no cache, no outbox).
   - `s3` → S3 store wrapped in `CachedBlobStore`, `cacheDir` = `config.cache.dir` or `<dataRepoRoot>/.ancestry-manager-state/blob-cache`, `outboxDir` = `<dataRepoRoot>/.ancestry-manager-state/blob-outbox`, `maxBytes` = `config.cache.maxBytes`.
10. **Server wiring** (`packages/server`):
    - At startup, `buildServerContext` reads `[blob_store]` (env over `.ancestry-manager.toml` in `process.cwd()`, the same file the server already reads) and calls `openConfiguredBlobStore`. A `BlobConfigError` **fails startup** with its message (fail fast, no secrets). `ctx.blobStore?: BlobStore` and `ctx.blobDrainer?` are optional; tests that build a context literal are unaffected.
    - The drainer starts after the server listens and stops in the graceful-shutdown path before the index closes (same bounded-wait pattern as 25.2).
    - One startup log line from `describeBlobStoreConfig` (already secret-free).
11. **`GET /api/health`** (new): `200 { ok: true, version, blob_store: { configured: boolean, driver?: 'local'|'s3', outbox?: OutboxStatus } }`. Cheap: no network call (`online` is the drainer's last known state). Read-only, no secrets, no paths. Added to the API client (`packages/web/src/api/`) through the existing client (the no-direct-fetch guard stays green).
12. **Problem `blob_unavailable`:** `ERROR_TYPES.blob_unavailable` (`https://ancestry-manager.dev/errors/blob-unavailable`), 503, `Retry-After: 30`, `retry_after_seconds` extension. The HTTP error handler maps `BlobUnavailableError` to it (like `busy`, never a 500); the MCP tool wrapper does the same. No route raises it yet in normal use; tests cover the mapping.
13. **UI indicator:** in the app shell header (`RootlineShell`), a small chip "N uploads waiting" (with a tooltip: oldest queued time, last error, "offline" when `online` is false) shown only when `pending > 0` or `failed > 0` (failed shown as an error colour). It polls `/api/health` with React Query (`refetchInterval` 30 s; 5 s while pending > 0). Hidden when no blob store is configured. Accessible label; existing shell tests stay green.
14. **Docs:** `docs/operating/blob-store.md` gains "Cache and offline uploads": where the cache and outbox live, the 10 GiB default and how to change it, what the chip means, what to do with `blob-outbox/failed/`. Spec §3 is updated in the same commit if anything deviates (outbox-first `put`, `list()` offline behaviour).
15. **No regressions:** full suite, typecheck and lint pass. With no `[blob_store]` configured, the server behaves exactly as before (health reports `configured: false`; no chip).

## Tasks / Subtasks

- [x] **T1 — Fault switch + cached-store skeleton** (AC 1, 8): `blobs/cached.ts` with `createCachedBlobStore`; a test-only `offlineSwitch(remote)` wrapper in `blobs/cached.test.ts`. Red: conformance over a local remote fails.
- [x] **T2 — Read path and fills** (AC 1): outbox/cache/remote order, verified fill via the local driver, in-flight dedupe, ranges from the local copy.
- [x] **T3 — Cache index and eviction** (AC 2): `cache-index.json`, debounce, rebuild, LRU to 90 %, derived files evicted with their blob, `maxBytes: 0`.
- [x] **T4 — Outbox-first put** (AC 3): outbox write, upload from the file, move into cache (`EXDEV` fallback), error routing.
- [x] **T5 — Drainer** (AC 4, 5): start/stop/close, backoff with jitter (injectable clock/timers for tests), `failed/` handling, `outboxStatus()`.
- [x] **T6 — list/delete/signedUrl/derived** (AC 6).
- [x] **T7 — Conformance + offline tests** (AC 7, 8), local always, MinIO when enabled.
- [x] **T8 — `openConfiguredBlobStore`** (AC 9) + exports from `blobs/index.ts`.
- [x] **T9 — Server wiring, health, problem type** (AC 10, 11, 12): context, index.ts start/shutdown, `routes/health.ts`, error handler, MCP wrapper, tests (integration test with a local-remote cached store via env).
- [x] **T10 — Web chip** (AC 13): API client function, `UploadQueueChip` component + test, mounted in `RootlineShell`.
- [x] **T11 — Docs and spec** (AC 14).
- [x] **T12 — Verify** (AC 15): full suite (`--maxWorkers=4` if the machine is loaded), typecheck, lint, MinIO run, mutation check (drop verification on fill → a test fails; drop "outbox never evicted" → a test fails).

### Review Findings

Code review 2026-12-24 (three reviewers: change only, edge cases, acceptance criteria).

- [x] [Review][Patch] Error classification: any non-network refusal parks the entry, and the caller's `put` deletes its only copy; park only `BlobIntegrityError`, keep unknown errors queued (retry with backoff), return `'stored'` to the caller for them [packages/core/src/blobs/cached.ts:306,368,463]
- [x] [Review][Patch] Drainer wake-ups: a blob queued during a running pass waits until a restart (no rerun); every offline `put` cancels the backoff; jitter can exceed the 5-min cap; `attempt` never resets when the queue empties [packages/core/src/blobs/cached.ts:348,397]
- [x] [Review][Patch] `put` returns `'existed'` on a cache-only copy without checking the remote (bucket switched, object removed externally) [packages/core/src/blobs/cached.ts:447]
- [x] [Review][Patch] `list()` can miss a blob promoted between the remote listing and the outbox listing (silent gap in a backup); snapshot the outbox first [packages/core/src/blobs/cached.ts:475]
- [x] [Review][Patch] Meta is written after the blob: the drainer can upload with the wrong content type and leave stray meta files; fixed `.tmp` names collide; a wrong-shaped meta breaks every pass; a vanished outbox blob leaves its meta [packages/core/src/blobs/cached.ts:225-238,292,454]
- [x] [Review][Patch] One failing entry aborts every pass (blocks the queue); a `promote` failure after a successful upload fails the caller [packages/core/src/blobs/cached.ts:245,309,360]
- [x] [Review][Patch] `delete` races an in-flight upload or fill (the blob comes back); parked copies in `failed/` are never removed, so the failed count sticks [packages/core/src/blobs/cached.ts:484]
- [x] [Review][Patch] `stop()` doesn't stop a running pass from starting more uploads; `close()` waits for uploads/fills without a bound [packages/core/src/blobs/cached.ts:542]
- [x] [Review][Patch] Shutdown waits up to 15 s on blob uploads before the batch-commit flush (data first); the early startup-failure path doesn't close the cache [packages/server/src/index.ts:105,173]
- [x] [Review][Patch] `cache_dir` may equal or nest with the outbox (eviction would delete queued blobs) or sit inside the data repo outside the state folder (committed) [packages/core/src/blobs/config.ts:212]
- [x] [Review][Patch] Derived files cached for blobs not in the cache are never evicted (unbounded); `putDerived` hides every remote error, not just network ones [packages/core/src/blobs/cached.ts:499,511]
- [x] [Review][Patch] Concurrent eviction between the hit check and the read gives a 404 for an existing blob [packages/core/src/blobs/cached.ts:428]
- [x] [Review][Patch] Reachability (`online`) is only updated by uploads; every `put` during a known outage waits the full remote timeout [packages/core/src/blobs/cached.ts:325,454]
- [x] [Review][Patch] Health: `outboxStatus()` re-reads every meta file on each poll; any throw makes `/api/health` a 500 [packages/server/src/routes/health.ts:29; cached.ts:522]
- [x] [Review][Patch] Fill error classification: local disk errors (ENOSPC, EACCES) become `blob_unavailable` 503s; a `TypeError` network failure passes through as a 500 [packages/core/src/blobs/cached.ts:214]
- [x] [Review][Patch] A lowered or zero `maxBytes` isn't applied to an existing cache at startup; index temp names can collide and crash-left temp files (index, meta) are never removed [packages/core/src/blobs/cached.ts:106,137]
- [x] [Review][Patch] Chip: a failed health call leaves undefined data / a stale chip; missing fields render "undefined uploads" [packages/web/src/shell/UploadQueueChip.tsx:12]
- [x] [Review][Patch] Docs/spec: §3 still shows the old `outboxStatus()` shape; "never deleted" wording ignores the caller-refusal path; AC 9/10 names (`cached`/`blobCache` vs `drainer`/`blobDrainer`) not recorded; a missing index on a non-empty cache isn't warned [docs/design/blob-storage-spec.md; docs/operating/blob-store.md]
- [x] [Review][Patch] Tests: the env/toml path of the server's blob config isn't exercised by a successful boot [packages/server/src/routes/health.test.ts]
- [x] [Review][Defer] Cache and outbox copies are checked by size, not hash (same-size corruption served) [packages/core/src/blobs/cached.ts:185] — deferred to `blobs:audit` (26.4)
- [x] [Review][Defer] Deleting a never-uploaded blob while offline throws [packages/core/src/blobs/cached.ts:486] — deferred: GC (26.4) is human-gated and runs online
- [x] [Review][Defer] `BlobUnavailableError` inside `op.validateAsync` is swallowed into a 500 [packages/server/src/operations/execute.ts:116] — deferred to 26.4, when operations first read blobs
- [x] [Review][Defer] An upload cut off by shutdown leaves multipart parts [packages/core/src/blobs/cached.ts:542] — deferred: covered by the R2 lifecycle rule (documented in 26.2)

## Dev Notes

### Guardrails

- **Project rules:** no `console.log` (server uses the Pino logger; core takes an optional `logger` with `warn`/`error`/`info`); real git and real stores in tests, never mocks of S3 or git; synthetic data only; secrets never in logs, errors, health or exports.
- **The web package never imports core at runtime.** Define the health response type in `packages/web/src/api/` (type-only mirrors are fine).
- **No new dependencies.** Everything here is Node built-ins, the existing AWS SDK, React Query and MUI.
- **Don't fork the local driver.** Cache and outbox are two `createLocalBlobStore` instances (no `dataRepoRoot` passed: both live inside the gitignored state folder on purpose). Read their files through the driver; for the outbox→cache move you may rename between the two folders directly (same filesystem), since both layouts are `blobs/<aa>/<bb>/<sha256>` (use `blobKey`).
- **`BlobUnavailableError` is the only "offline" signal.** `BlobIntegrityError`, `BlobNotFoundError`, `TypeError`/`RangeError` are never treated as offline.
- **Never report `'stored'` for bytes that aren't durably somewhere:** the outbox write (fsynced by the local driver) must finish before `put` returns.
- **Integrity on fill:** fill with the local driver's `put({ sha256, size }, remoteStream)`; its `verifyingStream` does the check and throws `BlobIntegrityError`. The size comes from `remote.stat`; if `stat` is `null`, throw `BlobNotFoundError`.
- **Concurrency:** one fill per sha (`Map<sha, Promise>`); the drainer is single-flight; `put` and the drainer must not both upload the same entry (a per-sha lock, or the drainer skips entries `put` is currently uploading).
- **Timers:** inject `now()` and a `sleep`/timer abstraction so drainer tests don't wait real minutes; `unref()` real timers so the process can exit.
- **Server start-up order:** the store is built in `buildServerContext` (so routes can see it), but the drainer starts only after `listen` succeeds and is stopped first in shutdown. A failed listen must also close the store.

### Current state of the files this story touches

- `packages/core/src/blobs/config.ts` — `loadBlobStoreConfig` (env over `[blob_store]`, `cache: { dir?, maxBytes }` already parsed, `cache_dir` must be absolute), `createBlobStore(config, { dataRepoRoot })` (local requires `dataRepoRoot`; S3 via dynamic import). **Add** `openConfiguredBlobStore`; keep the existing functions unchanged.
- `packages/core/src/blobs/local.ts` — the local driver (absolute dir required; sweeps `.tmp-*` older than 24 h on creation; `put` returns `existed` for a same-size copy and replaces a wrong-size one; opens before reading). Reused, not changed (unless a small hook is needed, e.g. exposing the root path for the move).
- `packages/core/src/blobs/types.ts` — `BlobStore.driver` is `'local' | 's3'`; widen to include `'cached'`.
- `packages/core/src/blobs/blob-store.conformance.ts` — `StoreUnderTest { store, cleanup, leftovers?, version?, versionDelayMs? }`. Add the cached-store targets in `cached.test.ts` (local remote) and in `s3.test.ts` (S3 remote, MinIO only).
- `packages/server/src/context.ts` — `ServerContext` (add optional `blobStore`, `blobDrainer`); `buildServerContext` reads config with `readTomlString` (flat keys only). For `[blob_store]` read the whole file text and pass it to `loadBlobStoreConfig` (its parser handles tables).
- `packages/server/src/index.ts` — listen + graceful shutdown with bounded waits (25.2). Hook the drainer start after listen and stop before `closeAllStreams`/index close.
- `packages/server/src/problem-details.ts` — `ERROR_TYPES`, `busyProblem` + `BUSY_RETRY_AFTER_SECONDS` pattern to copy.
- `packages/server/src/plugins/error-handler.ts` — `sendBusyIfBusy`, `sendProblem` sets `retry-after` for busy; extend for `blob_unavailable`.
- `packages/server/src/mcp-tools/register.ts` — the tool error wrapper (busy mapping at ~line 385); add `BlobUnavailableError`.
- `packages/server/src/routes/` — register `health.ts` the same way as the other routes (see `quality.ts` `/api/stats`).
- `packages/web/src/shell/RootlineShell.tsx` — the header already has a review-queue bell using `useQuery` (line ~60); put the chip beside it. `packages/web/src/api/client.ts` is the only fetch path.

### Code to reuse

- `createLocalBlobStore`, `blobKey`, `derivedKey`, `assertSha256`, `verifyingStream`, `BlobUnavailableError`/`BlobIntegrityError`/`BlobNotFoundError` (core `blobs/`).
- `STATE_DIR_GITIGNORE` / the state-folder convention (`core/src/index-db/database.ts`).
- 26.8's `isInside`/`realpathDeep` if any path check is needed.
- 25.2's busy problem + Retry-After plumbing in the server.

### Testing standards

- Vitest; core tests next to the code (`cached.test.ts`). Offline is simulated with the fault switch over a **real** store.
- MinIO via the 26.2 harness (`ANCESTRY_TEST_MINIO=1`, Chainguard image).
- Server: an integration test boots the app with a local-driver remote wrapped in the cache (set the env in the test) and checks `/api/health` and the 503 mapping (a test-only route or a direct handler call that throws `BlobUnavailableError`).
- Web: a component test for the chip (hidden at 0; shows count; error colour on failed) using the existing test setup and stubs.
- The full suite flaked under heavy macOS load in 26.2; use `--maxWorkers=4` and report honestly if anything flakes.

### Previous story intelligence (26.2)

- The review found the real bugs in edge handling, not the happy path: wrong-size copies, missing metadata, error classification, leaked streams, swallowed errors in cleanup. Apply the same care here: every error path in the outbox/drainer has a test.
- Source-stream rule from 26.2: attach `data.on('error', () => undefined)` at `put` entry and destroy the source on every early exit.
- `exactOptionalPropertyTypes` is on: optional fields that may be `undefined` need `?: T | undefined`.
- `sprint-status.yaml` is gitignored in the dev worktree: update it on disk, don't try to commit it.
- MinIO's own images are gone; the tests use `cgr.dev/chainguard/minio:latest`.

### References

- `docs/design/blob-storage-spec.md` §3 (cache and outbox), §1 (interface), §5 (problem types, for naming only).
- `_bmad-output/planning-artifacts/architecture.md`, ADR-P1 (cache, outbox, 10 GiB, local-only mode).
- `_bmad-output/planning-artifacts/epics.md`, Story 26.3.
- `_bmad-output/implementation-artifacts/26-2-blobstore-core-local-and-s3-drivers.md` (review findings and deferrals).
- `docs/operating/blob-store.md`.

### Questions for the owner (answer before or during dev; defaults in bold)

1. **Offline export:** while R2 is unreachable, should an export **refuse (default: it can't list R2, so it would be incomplete)**, or write a partial backup of what's cached plus queued, clearly marked partial?
2. **Per-attachment badge:** OK to ship the shell chip now and the per-attachment "waiting to upload" badge in **26.4 (default)**, when attachments start living in the store?

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Owner accepted both default answers (2026-12-24): an offline export refuses; the per-attachment badge moves to 26.4.
- Lint: `packages/server/src/context.ts` (two `import()` type annotations) and `index.ts` (an unused eslint-disable) are flagged at HEAD too; untouched lines, left as they were.

### Completion Notes List

- **`CachedBlobStore`** (`blobs/cached.ts`): cache and outbox are two 26.2 local-driver folders (atomic, verified writes; no second copy of that logic). Reads go outbox → cache (size checked against the index) → verified fill from the remote; concurrent misses share one fill; non-Blob errors during a fill become `BlobUnavailableError`. Ranges are served from the local copy.
- **Outbox-first `put`**: the blob is verified into the outbox (and a `meta/<sha>.json` with content type and queue time) before anything else, then uploaded from that file; success moves the file into the cache (rename, `EXDEV` → verified copy); `BlobUnavailableError` keeps it queued and wakes the drainer (`'stored'`); any other refusal drops the entry and rethrows. One upload per blob at a time (shared promise), so `put` and the drainer never race. Closes the 26.2 SDK-retry deferral.
- **Drainer**: start/stop/close/drainNow; oldest first; backoff 1 s doubling to 5 min with ±20 % jitter, reset on success; a refused blob is parked in `blob-outbox/failed/<sha>` with a `.reason.txt` and logged at `error`; `stop()` waits up to 10 s for a pass. Timers are `unref()`ed.
- **Eviction**: `cache-index.json` (`version: 1`, atomic write, debounced, written on close). The folder is the truth on start (the index only supplies access times), so a crash or corrupt index can't hide files. LRU down to 90 % of `maxBytes`, never evicting the blob about to be served; the outbox is never counted. `maxBytes: 0` = no cache.
- **list/delete/signedUrl/derived** per AC 6; `list()` is remote ∪ outbox and throws offline, so an export refuses (test: `exportArchive` rejects with `BlobUnavailableError`).
- **`openConfiguredBlobStore`** (`blobs/config.ts`): none → null; local → bare; s3 → cached, folders in `.ancestry-manager-state/`.
- **Server**: `buildServerContext` reads `[blob_store]` (env over the cwd toml) before opening anything; `BlobConfigError` fails startup; `ctx.blobStore` / `ctx.blobCache`. `index.ts` starts the drainer after `listen`, closes it on a failed listen and during shutdown (bounded 15 s, after MCP close, before the index closes). `GET /api/health`. Problem `blob_unavailable` (503, `Retry-After: 30`) via `sendBusyIfBusy` (used by the error handler and route catch-alls) and the MCP tool wrapper.
- **Web**: `api/health.ts` (type mirror) and `UploadQueueChip` in the shell header (hidden at 0 or with no store; error colour for failed; tooltip and aria-label with online state, queue time, last error). Polls 30 s, 5 s while pending.
- **Conformance**: the suite gained a `signedUrls` target flag; it passes for the cached store over a local remote (always) and over S3 on MinIO.
- **Verification**:
  - Full suite (`--maxWorkers=4`): 356 files passed / 2 skipped; 2979 tests passed / 33 skipped (the MinIO suites). Typecheck exit 0. ESLint clean on the changed files apart from the pre-existing findings above.
  - With `ANCESTRY_TEST_MINIO=1`: `packages/core/src/blobs` 88/88 (S3 driver, cached-over-S3 conformance).
  - Mutation checks (each caught by a test): no size check on a cache hit; eviction to 100 % instead of 90 %; `list` without the outbox; no promotion into the cache; a swallowed fill integrity error; a refused entry deleted instead of parked.
  - Real boot of the built server with an S3 config pointing at an unreachable endpoint: `/api/health` answered with the outbox status, the secret never appeared in the log, SIGTERM shut down cleanly and wrote `cache-index.json`.

### File List

- `packages/core/src/blobs/cached.ts` (new)
- `packages/core/src/blobs/cached.test.ts` (new)
- `packages/core/src/blobs/config.ts`
- `packages/core/src/blobs/config.test.ts`
- `packages/core/src/blobs/index.ts`
- `packages/core/src/blobs/types.ts`
- `packages/core/src/blobs/blob-store.conformance.ts`
- `packages/core/src/blobs/s3.test.ts`
- `packages/server/src/context.ts`
- `packages/server/src/index.ts`
- `packages/server/src/problem-details.ts`
- `packages/server/src/plugins/error-handler.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/routes/register.ts`
- `packages/server/src/routes/health.ts` (new)
- `packages/server/src/routes/health.test.ts` (new)
- `packages/web/src/api/health.ts` (new)
- `packages/web/src/shell/UploadQueueChip.tsx` (new)
- `packages/web/src/shell/UploadQueueChip.test.tsx` (new)
- `packages/web/src/shell/RootlineShell.tsx`
- `docs/design/blob-storage-spec.md`
- `docs/operating/blob-store.md`
- `_bmad-output/implementation-artifacts/26-3-local-read-through-cache.md`

## Change Log

- 2026-12-24: Story created (ready-for-dev).
- 2026-12-24: Implemented the cache, outbox and drainer, `openConfiguredBlobStore`, server wiring (`/api/health`, `blob_unavailable`), the header chip, docs and spec notes. Status → review.
- 2026-12-24: Code review (three reviewers). Applied all 19 patches:
  - only a checksum mismatch is set aside in `failed/`; every other upload failure stays queued;
  - a blob queued during a pass is picked up when that pass ends; backoff is respected and capped;
  - `put` re-checks the remote before trusting a cached copy;
  - `list` snapshots the outbox first;
  - meta is written before the blob (unique temp names, shape-checked);
  - one bad entry no longer blocks the queue;
  - `delete` waits for an upload or fill of the same blob;
  - `stop` starts no new uploads, and `close` waits a bounded time;
  - shutdown flushes tree data before waiting on uploads;
  - `cache_dir` placement is validated;
  - derived files are cached only with their source blob;
  - eviction races refetch;
  - reachability comes from every remote call, and puts during a known outage queue without waiting;
  - health is memoised and survives an unreadable queue;
  - local disk errors are no longer reported as "offline";
  - the cap is applied at startup;
  - the chip is hardened;
  - docs and spec are updated.

  Names as built: `ConfiguredBlobStore.cached` and `ctx.blobCache` (the story's AC 9/10 said `drainer`/`blobDrainer`); same role. 4 items deferred (deferred-work.md). Results: suite 2992 passed / 33 skipped; MinIO blob tests 98/98; 8 new mutation checks caught; real boot/stop clean. Status → done.
