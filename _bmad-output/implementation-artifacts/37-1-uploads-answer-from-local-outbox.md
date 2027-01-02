# Story 37.1: Uploads answer from the local outbox; the remote store fills in the background

Status: done

<!-- Created 2027-01-02 with bmad-create-story. Epic 37 "Big imports stay fast". Build after Story 33.0 (rename to Otlet). -->

## Story

As the owner running a big import with an AI peer,
I want `upload_attachment` to answer as soon as the file is safely on this machine, and browsing to keep using the local copy while it is sent to R2 in the background,
so that imports and the web app stay fast on a slow uplink, with nothing lost.

## Background (observed 2027-01-02)

On the owner's Unraid server (`:dev` image, R2 blob store), a bulk photo import over MCP (about 330 `upload_attachment` calls in 10 minutes) slowed `upload_attachment` from about 100 ms to 4.5 s on average and 19.7 s at worst; one R2 put hit a `TimeoutError`. Web thumbnails averaged 1.8 s (worst 20 s) at the same time. CPU and memory were idle; the home uplink to R2 was the bottleneck.

Why, in the code as it is today:

1. `CachedBlobStore.put()` writes the verified blob to the outbox and then **awaits its upload** to the remote (`packages/core/src/blobs/cached.ts:658-669`, `upload()` at `:398-435`). It only returns early during a *known* outage (`:659`).
2. Before that, a cached copy triggers `remote.has()` on the request path (`cached.ts:634-647`).
3. The upload route holds `blobGcGate(ctx).shared` across that whole put plus the ledger append (`packages/server/src/routes/upload-attachment.ts:858-866`), so a web clean-up (exclusive side, 30 s bound) also waits on R2.
4. Thumbnails of a new blob call the remote twice: `store.getDerived()` misses the local cache and asks R2 (`cached.ts:730-741`), and `putDerived()` uploads synchronously, because a pending blob is not in the cache index so `keepLocal` is false (`cached.ts:743-753`). The thumbnail service awaits both (`packages/server/src/attachments/thumbnails.ts:222-260`). Those R2 calls share the saturated uplink with the uploads.
5. The drainer sends one blob at a time (`cached.ts:468-499`), and any `BlobUnavailableError` (a single S3 `TimeoutError` is mapped to it, `packages/core/src/blobs/s3.ts:88-97`) stops the whole pass and backs off exponentially up to 5 minutes (`cached.ts:456-460, 475-478, 490-493`), marking the store offline for every reader.

## Acceptance Criteria

**Fast answers**

1. **Measurable latency.** In an integration test with a remote test double whose `put` stalls (never resolves until released; a second variant sleeps 5 s per put), 50 sequential uploads of 1 MB images through `POST /api/upload_attachment` and 50 through the MCP `upload_attachment` tool each have **p95 under 300 ms** and **no upload waits on the remote**: the double records zero `put` calls that complete before the response, and the upload handler makes no remote call at all (`stat`, `has`, `put`) on its path.
2. **Dedupe without a round trip.** An upload whose bytes are already in the outbox answers at once (as today). One whose bytes are only in the local cache also answers without a remote call; the blob is re-queued by linking the cache copy into the outbox (copy on `EXDEV`), so the drainer confirms the remote still has it (the S3 driver's `validCopy` HEAD, `s3.ts:293`) and uploads it if not. Bucket switches stay safe.
3. **Response shape.** The upload result (HTTP and MCP) keeps every existing field and adds `blob_state: 'queued' | 'stored'` (`'queued'` while the remote does not have it yet). Git storage and local-driver results leave the field out. `create_attachment` and `attach_to_entity` work on a queued blob exactly as on a stored one (`create-attachment.ts:284, 345` use `store.stat`, which reads the outbox first).

**Background sending**

4. **Bounded concurrency.** The drainer sends at most `OTLET_BLOB_UPLOAD_CONCURRENCY` blobs at once (default **2**, range 1–16, invalid values refused at start like the other blob settings), oldest `queuedAt` first. New uploads wake it; a running pass picks up new entries without waiting for the pass to end.
5. **Retries that don't stall the queue.** A failed send (timeout, 5xx, reset) backs off **that blob** (1 s → 5 min, jitter) and the drainer goes on with the next. The store is marked offline, and the whole queue pauses with the existing global backoff, only when a cheap reachability probe (`remote.stat` of a random absent key, or the next request) also fails. Attempts, last error (no secrets, no paths) and next attempt are kept per blob in its meta file, so they survive a restart.
6. **Stuck uploads surface, never drop.** A blob refused permanently by the remote (HTTP 400, 403, 413 or an S3 `EntityTooLarge` / `AccessDenied` / `InvalidAccessKeyId` code), or failing 10 times in a row, counts as **stuck**: it stays queued (still served locally, still a GC reference), is retried at the 5-minute cap, and shows in status with its reason. Only a blob whose own bytes fail their sha256 goes to `blob-outbox/failed/` (as today, `cached.ts:385-393`).
7. **Integrity.** sha256 and size are checked when the blob enters the outbox (the local driver verifies while writing, as today), when it is read for sending (verifying stream), and when it is promoted into the cache. A mismatch on send parks it in `failed/` with a reason file; nothing else ever deletes a queued blob before the remote has it.
8. **Crash and restart safety.** Killing the process mid-backlog (including mid-send) and starting again resumes every pending upload: meta written before the blob (`cached.ts:649-656`), the blob fsynced and renamed, a re-sent blob answered `existed` by the conditional put. Temp files left by a crash are swept (local driver `sweepStaleTemp`, `local.ts:95`; meta temps, `cached.ts:207-217`). Shutdown stops starting new sends, waits within the existing 12 s bound (`packages/server/src/index.ts:321-325`) and aborts in-flight sends instead of hanging on the 120 s socket timeout; they resume on the next start.

**Local reads while pending**

9. **Thumbnails and serving stay local.** For a blob still in the outbox: `getDerived` answers from the local derived copy only (no remote call); `putDerived` writes the derived file locally (the cache folder's `derived/<sha256>/`) and returns without waiting on the remote; the derived file is uploaded in the background after its blob is promoted (best effort, behind blob uploads, never counted as pending). For a cached blob, `putDerived` also writes locally first and uploads in the background. Serving, ranges, ffprobe, PDF text extraction and `create_attachment` read the outbox copy (as today: `serve-attachment.ts:180-190`, `content.ts:222-245`, `cached.ts:711-728`). A test counts remote calls for a pending blob's thumbnail request: **zero**.
10. **Browsing stays fast during an import.** In the slow-remote integration test, thumbnail requests for 20 pending images made while 50 uploads are queued each answer in under 1 s at p95 (render time included, test machine), and `GET /api/serve_attachment/:id` for a pending blob streams locally (no 302).

**Nothing lost**

11. **GC guarantees hold.** `recordBlobUpload` is still written inside `blobGcGate(ctx).shared` together with the outbox write (the shared section now covers only local work, so it is short). `findUnreferencedBlobs` keeps treating every queued blob as referenced (`packages/core/src/attachments/audit.ts:349-352, 385`), on every branch (extra tips unchanged). `store.delete` still waits for an in-flight send of the same blob (`cached.ts:697-707`). A test: a queued blob with no record, older than the grace period, is never offered or deleted by `GET /api/blobs/unreferenced` or `POST /api/blobs/delete_unreferenced`, and a send racing a delete never brings the blob back.
12. **Backups see pending blobs.** `pnpm backup:export --with-blobs` includes blobs that are only in the outbox (today the CLI opens the remote store directly, `scripts/backup/cli.ts:14-24`, contrary to ADR-P1 g: "the export source is store ∪ outbox"). It reads the outbox read-only (never drains or deletes), tolerates a blob promoted mid-export (falls back to the cache copy or the remote), and verifies every blob's sha256 as today. `migrate:blobs` and `backup:import` are unaffected (they write into the store directly); `blobs:gc` and `blobs:audit` keep using the cached store (outbox included) and never start the drainer.
13. **Disk full is clear.** If the outbox volume has less free space than the file plus `OTLET_BLOB_OUTBOX_MIN_FREE_BYTES` (default 2 GiB), or the write fails with `ENOSPC` / `EDQUOT`, the upload answers **507** with a Problem Details type `insufficient_storage` and a plain message ("This server's disk is full; nothing was stored. Free space on the state volume, or wait for pending uploads to finish."), nothing half-written is left, and the log says so once per minute at most. Health shows the free space of the state volume.

**Visible backlog**

14. **Status everywhere.** `outboxStatus()` (and so `/api/health` `blob_store.outbox`) adds `in_flight`, `stuck`, `sent_last_10_min` and `free_bytes`, keeping the existing fields (`cached.ts:37-51`). It is computed from an in-memory queue index (loaded from the outbox folder on start, updated on queue, promote and park), not by reading every meta file on each poll (today `computeStatus` → `queuedInOrder`, `cached.ts:462-466, 545-557`). `GET /api/blob_queue` items add `state: 'waiting' | 'sending' | 'stuck'`, `attempts` and `last_error` (route and permission unchanged, `health.ts:67-95`).
15. **Words in the web app.** The header chip (`packages/web/src/shell/UploadQueueChip.tsx`) says "Sending N files to storage" (neutral, `cloud_upload`) while online with no stuck files; "N files waiting: storage unreachable" (warning, `cloud_off`) offline; "N uploads stuck" (error) when any are stuck or failed, with the reason in the tooltip. The Storage maintenance status card (`packages/web/src/features/maintenance/StatusCard.tsx`) shows waiting, sending, stuck, bytes, oldest and the last-10-minutes rate, and lists stuck files by attachment name (names first, IDs behind `IdCopy`). The existing "waiting to upload" tile badge (`UploadPendingBadge.tsx`) keeps working. Works from 360 px; tokens and Material Symbols only.
16. **Local-driver mode unchanged.** With `OTLET_BLOB_DRIVER=local` (no cache or outbox) uploads, thumbnails, health and `/api/blob_queue` behave exactly as today; `blob_state` is left out; the new settings are ignored. With no blob store, the git path is unchanged.

**Docs and pins**

17. `docs/design/blob-storage-spec.md` §3 gains an "As built (37.1)" note (background sending, concurrency, per-blob backoff, stuck, derived files local-first); `docs/operating/blob-store.md` documents the two new settings, the chip words and what to do about stuck uploads and a full disk; the MCP `upload_attachment` description says the file is stored on the server at once and sent to file storage in the background. Plugin / skills drift guard (Epic 33) and the MCP tool-list pin stay green; no route or tool is added.

## Tasks / Subtasks

- [x] **T1 Core: background mode in `CachedBlobStore`** (AC 1, 2, 4–8)
  - [x] Options `uploadMode: 'sync' | 'background'` (server uses `background`; tests and scripts may keep `sync`) and `uploadConcurrency` in `CachedBlobStoreOptions` (`cached.ts:53-69`); wire from config (T4).
  - [x] `put()` background path: after the verified outbox write, `wake()` and return; remove the `remote.has()` on the request path by linking a cache copy into the outbox (`fs.link`, copy with verification on `EXDEV`).
  - [x] Replace the sequential `runPass` with a small worker pool over the in-memory queue (at most N `upload()` in flight; `uploads` map keeps one send per sha).
  - [x] Per-blob state in meta (`attempts`, `lastError`, `nextAttemptAt`, `stuck`); extend `parseMeta` tolerant of old meta files (`cached.ts:126-133`; existing test "wrong-shaped meta still uploads", `cached.test.ts:507-514`).
  - [x] Outcome classification: `offline` only after a failed probe; timeouts and 5xx are per-blob `transient`; listed 4xx codes are `permanent` (stuck). Keep `integrity` → `parkFailed`.
  - [x] Abortable sends (AbortSignal through `remote.put`; S3 driver passes it to `client.send` / `Upload`) so `stop()`/`close()` return within their bound.
  - [x] In-memory queue index for status and dispatch; loaded at start from `outbox.list()` + meta.
- [x] **T2 Core: derived files local-first** (AC 9)
  - [x] `getDerived`: local derived copy first; if the blob is in the outbox, never ask the remote.
  - [x] `putDerived`: write to `cache.putDerived` whenever the blob is pending or cached; upload to the remote in the background (deduplicated, after blob uploads, best effort, logs on failure). On promote, upload any local derived files of that blob.
  - [x] Eviction still removes derived files with their blob (`cached.ts:264-275`); a pending blob's derived files are never evicted before promotion.
- [x] **T3 Server: upload route** (AC 1, 3, 11, 13)
  - [x] `storeToBlobStore` (`upload-attachment.ts:827-893`): free-space guard before streaming to the temp file (`fs.statfs` on the outbox folder), 507 `insufficient_storage` problem (new helper in `problem-details.ts` next to `blobUnavailableProblem`, `:100`), `ENOSPC`/`EDQUOT` mapped the same way.
  - [x] Keep `blobGcGate(ctx).shared` around `store.put` + `recordBlobUpload` (now local-only work). Add `blob_state` from the put result / `outboxStatus`-free check (`store.put` returns `'stored'` for queued; add a `'queued'` result or a `queued` flag on the cached store; do not widen the `BlobStore` interface for other drivers without need).
  - [x] MCP tool description (`packages/server/src/mcp-tools/upload-attachment-tool.ts:29-36`) and result type.
- [x] **T4 Config** (AC 4, 13, 16)
  - [x] `OTLET_BLOB_UPLOAD_CONCURRENCY` (1–16, default 2) and `OTLET_BLOB_OUTBOX_MIN_FREE_BYTES` (default 2 GiB, 0 disables the guard) in `packages/core/src/blobs/config.ts` (env map `:49-60`, parsing beside `cache_max_bytes` `:105-106`, settings-file keys), `describeBlobStoreConfig`, `config.test.ts`; Docker template / compose comments and `docs/operating/` env table (33.0 names).
- [x] **T5 Health, queue, web** (AC 14, 15)
  - [x] `OutboxStatus` fields (core and `packages/web/src/api/health.ts:7-48` mirror); `/api/blob_queue` item fields; `health.test.ts`.
  - [x] `UploadQueueChip` words and colours; `StatusCard` tiles and stuck list; Playwright at 390 / 768 / 1280 px on the maintenance page with a faked health response.
- [x] **T6 Backup export** (AC 12)
  - [x] `scripts/backup/cli.ts` `openConfiguredStore`: for an S3 config, return a read-only union source (remote ∪ outbox folder, opened with `createLocalBlobStore`, no drainer, no cache writes) with promote-race fallback; keep the offline refusal (26.3 owner decision). Tests in `scripts/backup/blobs-cli.test.ts`.
- [x] **T7 Docs** (AC 17): spec §3 as-built note, `docs/operating/blob-store.md`, CHANGELOG line.
- [x] **T8 Tests** (all ACs): see the test plan.

## Dev Notes

### What exists (read before changing)

- **Cached store** `packages/core/src/blobs/cached.ts` (799 lines, Story 26.3, reviewed in 26.5 and 35.15):
  - reads: outbox → cache → remote (`:583-621`); `localPath` outbox then cache (`:721-728`); `signedUrl` returns null for outbox blobs so serving streams locally (`:709-715`);
  - `put` (`:623-674`): dedupe on outbox copy, cache copy + `remote.has`; meta then verified blob; then `upload()` awaited;
  - `upload()` (`:398-435`) reads the outbox file, `remote.put`, then `promote()` (`:355-376`: rename into cache, or `cache.put` on `EXDEV`; meta removed);
  - drainer (`:437-535`): `schedule`, `backoffDelay` (1 s → 5 min, ±20 % jitter), `runPass` sequential in `queuedAt` order, `startPass` with `rerun`, `wake()`;
  - `outboxStatus()` cached 2 s (`:755-761`); `listQueued()` (`:786`) feeds GC and `/api/blob_queue`;
  - `delete` waits for an in-flight upload/fill (`:697-707`).
- **S3 driver** `packages/core/src/blobs/s3.ts`: `isStoreError` maps `TimeoutError`, `AbortError`, network codes and anything with `$metadata` to `BlobUnavailableError` (`:85-104`), so today a 403 also looks like "offline"; connection timeout 10 s, socket idle timeout 120 s (`:58-59, 135`); `put` skips the body when `validCopy` (HEAD) says it is stored (`:287-303`); multipart `Upload` with `queueSize: 4` above 64 MiB (`:55, 215-219`), so concurrency 2 can mean up to 8 parallel parts for large videos; consider `queueSize: 2` when `uploadConcurrency > 1`.
- **Config** `packages/core/src/blobs/config.ts`: env map `:49-60`; cache options `:105-108`; `openConfiguredBlobStore` builds the cached store at `:216`.
- **Server wiring**: `context.ts:424-446` opens the store; `index.ts:227-228` starts the drainer after listen; shutdown at `index.ts:321-325` (12 s bound).
- **Upload route** `packages/server/src/routes/upload-attachment.ts`: HTTP handler `:256-405` and MCP tool (`mcp-tools/upload-attachment-tool.ts:129`) both call `storeUploadedFile` (`:434`), which for a blob store calls `storeToBlobStore` (`:827-893`): stream to a temp file with counter + hasher + validator, EXIF, then gate + put + ledger (`:858-866`), errors mapped at `:867-872`.
- **GC gate** `packages/server/src/attachments/blob-gc-gate.ts` (shared = uploads, exclusive = web clean-up with a 30 s bound, writer-preferring; rules: no nested `shared`, no repo lock inside). Exclusive user: `routes/blob-maintenance.ts:280`.
- **Upload ledger** `packages/core/src/attachments/upload-ledger.ts:20-25` (`<state>/blob-uploads.log`; GC grace counts from here).
- **GC references** `packages/core/src/attachments/audit.ts:349-352` (queued via `listQueued`), filter at `:385`.
- **Thumbnails** `routes/attachment-thumbnail.ts` (reads via `readAttachmentBuffer`, which hits the outbox copy) and `attachments/thumbnails.ts:222-260` (`getDerived`, render with a limit of 2, `putDerived` awaited).
- **Health / queue** `routes/health.ts:33-65` and `:67-95` (`BLOB_QUEUE_LIST_MAX` 5000; route is MAIN_ONLY, `app.ts:34`, and in `permissions.ts:57` and `local-mode-routes.txt`).
- **Web**: `shell/UploadQueueChip.tsx` (polls health every 5 s while pending), `features/attachments/UploadPendingBadge.tsx`, `features/maintenance/StatusCard.tsx`.
- **Backup CLI** `scripts/backup/cli.ts:14-24` opens the store directly (no outbox); `packages/core/src/backup/export.ts:173-183` lists `blobSource` and refuses when a referenced blob is missing, so today an export with pending blobs fails rather than silently missing them; after this story the backlog is normal, so the union is required.

### What changes

- The request path never touches the remote; the drainer becomes the only sender (plus background derived uploads and cache fills).
- The drainer: parallel (N), per-blob backoff, probe-based offline, stuck classification, abortable, in-memory index.
- Derived files: local-first for pending and cached blobs.
- New status fields, chip words, two settings, 507 for a full disk, export union.

### What must be preserved

- Verified, fsynced outbox writes; meta before blob; the only deletions of a queued blob are promote-after-remote-has-it, the caller's own integrity failure (`dropQueued`, `:378-383`) and GC's `delete` of an unreferenced blob (which never lists queued ones).
- Offline behaviour (26.3): known outage → queue without trying the remote; local copies served; `list()` refuses while offline so exports never miss blobs.
- `blobGcGate` semantics and the ledger entry for deduplicated re-uploads.
- One send per blob at a time (`uploads` map); `delete` waits for it.
- Branch contexts share one blob store, cache and outbox (`docs/design/git-refs-spec.md:121`); nothing here is per branch.
- Local-driver mode uses no `CachedBlobStore`.
- Privacy: logs carry sha256 and counts only, never filenames, names or paths (redactor `server/src/log-redaction.ts`); `last_error` never contains credentials, URLs or paths.

### Design choices made here (revisit in review if wrong)

- Concurrency default 2: enough to keep a home uplink busy without starving thumbnail downloads; configurable.
- "Stuck" after 10 consecutive failures or a permanent 4xx; still queued and retried every 5 minutes; the owner fixes the cause (credentials, bucket policy, file size limit).
- Free-space floor 2 GiB on the state volume; 0 turns the guard off.
- Cache-copy dedupe re-queues by hard link rather than trusting the cache (keeps 26.3's bucket-switch safety without a round trip).

### Risks

- **Only copy on this machine for longer.** A backlog can hold gigabytes for hours; a disk loss before it drains loses them. Mitigations: the chip and Storage card make it visible; `backup:export --with-blobs` includes them; docs say don't delete `blob-outbox/`. (Same exposure as 26.3 offline mode, just more common.)
- **Disk usage.** Outbox blobs are not capped by `OTLET_BLOB_CACHE_MAX_BYTES`; promoted blobs then move into the cache and evict older ones. The free-space guard keeps the disk from filling.
- **Race: promote vs. read.** A reader holding an outbox path while the file moves into the cache: existing fallbacks (`content.ts:242-245`, `cached.ts:594-598`) cover it; keep the tests.
- **Race: promote vs. link-dedupe.** Linking a cache copy into the outbox while eviction removes it: link first, then verify size; on `ENOENT` fall back to streaming the upload's temp file into the outbox.
- **Status cost.** An in-memory index must stay in sync with the folder; rebuild it from the folder on start and after any unexpected error.
- **Classification mistakes.** Treating a real outage as per-blob transient would burn retries; the probe keeps the global offline state honest.
- **Concurrent rename (Story 33.0).** File paths and package names move under this story; rebase on 33.0 first.

### Open questions for the owner

1. **Concurrency default:** 2 parallel sends (proposed), or 1 (gentlest on the uplink) or 4 (faster drain on a good line)?
2. **MCP response wording:** add `blob_state: "queued"` and a line in the tool description ("stored on the server; being sent to file storage") (proposed), or keep the response unchanged?
3. **How the web shows pending:** neutral "Sending N files to storage" chip plus the existing per-tile "waiting to upload" badge (proposed), or hide the chip while online and show it only when offline or stuck?
4. **Stuck threshold and free-space floor:** 10 failures / 2 GiB OK?
5. **Backlog cap:** should uploads be refused (or slowed) when the backlog exceeds a size, e.g. 20 GB, beyond the free-space guard? Proposed: no cap in 37.1.
6. **Export with a backlog:** include outbox blobs (proposed, matches ADR-P1 g), or refuse while anything is pending?

### Project Structure Notes

- Core changes stay in `packages/core/src/blobs/` (cached store, S3 driver, config) with exports via `blobs/index.ts`; server changes in `routes/upload-attachment.ts`, `mcp-tools/upload-attachment-tool.ts`, `routes/health.ts`, `problem-details.ts`, `attachments/thumbnails.ts` only if needed; web in `shell/` and `features/maintenance/`; scripts in `scripts/backup/`.
- No schema, index or record change; no new route or MCP tool (pins `server.integration.test.ts`, `auth/local-mode-routes.txt` unchanged).
- After changing core, rebuild it (`cd packages/core && npx tsc -b`) before running server tests.

### Test plan

**Unit (core, `packages/core/src/blobs/cached.test.ts`, reuse the switchable remote `sw` and the held/slow doubles at `:165-200, :455-505`):**
- background `put` returns before the remote `put` resolves (held double); `'queued'` result; zero remote calls on the put path, including cache-copy dedupe (link into outbox; `EXDEV` copy path with a stubbed `link`).
- drainer concurrency: with 10 queued and a held remote, exactly N puts in flight; oldest first; a new put joins without waiting for the pass.
- per-blob backoff: one blob always times out, others drain; store stays `online`; a failed probe flips offline and pauses all.
- permanent 4xx → stuck after the first attempt, still listed by `listQueued`, still served, retried at cap; 10 transient failures → stuck.
- integrity on send → `failed/` with reason; never uploaded.
- meta persistence of attempts across `close()` + new store; old-format meta still uploads.
- restart mid-backlog: create store, queue 20, let 5 send, `close()` with sends held (abort), new store on the same folders, `start()`, all 20 in the remote once, outbox empty, cache holds them.
- derived: pending blob `getDerived`/`putDerived` make zero remote calls; after promote the derived file reaches the remote; eviction removes derived with blob.
- status from the in-memory index equals a folder scan after random queue/promote/park sequences.
- `sync` mode: every existing 26.3 test passes unchanged.

**Integration (server, slow fake store injected into `ServerContext`, as in `routes/blob-attachments.test.ts` and `upload-attachment.test.ts`):**
- AC 1: 50 HTTP + 50 MCP uploads with a stalled and a 5 s remote: p95 < 300 ms; measured with `performance.now()` around `app.inject`.
- AC 10: 20 thumbnail requests for pending images while 50 uploads are queued: zero remote calls, p95 < 1 s; `serve_attachment` streams (200/206, no 302).
- AC 11: queued unreferenced blob older than the grace period is not in `GET /api/blobs/unreferenced`; delete racing a send does not resurrect it; `recordBlobUpload` written for queued and deduped uploads.
- AC 13: stub `statfs` low → 507 `insufficient_storage`, no temp or outbox leftovers; `ENOSPC` from the outbox write → 507.
- AC 14: `/api/health` and `/api/blob_queue` new fields; local-driver and no-store responses unchanged (AC 16).
- `create_attachment` + `attach_to_entity` on a queued blob succeed; bulk approve of an upload batch while the remote is stalled.

**Scripts:** `backup:export --with-blobs` with two blobs only in the outbox and one promoted during the export: all three in the archive, verified; offline remote still refuses.

**Web:** `UploadQueueChip` and `StatusCard` unit tests for each state; Playwright at 390 / 768 / 1280 px on the maintenance page.

**Manual on the box (owner):** repeat a 300-photo MCP import on R2; upload p95 and thumbnail p95 from the perf stats (`/api/perf_stats`), chip counts down to zero, `blob-outbox/` empty afterwards, restart the container mid-backlog once.

### References

- [Source: docs/design/blob-storage-spec.md §3 Cache and outbox (26.3), §4 GC (26.4/26.4b), §5 Serving (26.5)]
- [Source: _bmad-output/planning-artifacts/architecture.md ADR-P1 (g) local mode cache and outbox, lines ~929-990]
- [Source: docs/operating/blob-store.md (upload queue, chip, failed folder)]
- [Source: docs/design/server-deployment-spec.md:55 (`/state/blob-outbox/` must persist)]
- [Source: docs/design/git-refs-spec.md:121 (cache and outbox shared across branch contexts)]
- [Source: _bmad-output/implementation-artifacts/33-0-rename-to-otlet.md D4/D5 (OTLET_* names, `.otlet-state/`)]
- [Source: _bmad-output/project-context.md (logging and privacy floor; no outbound calls beyond git and the user's blob store)]
- [Source: docs/ui/ui-rules.md (360 px, tokens, Material Symbols, names first with IdCopy)]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (bmad-dev-story, worktree `am-lane-a`, branch `lane-a` on cee4ac1)

### Debug Log References

- A FileHandle leak surfaced under GC in the integration run: a remote `put` answering `existed` (S3 HEAD, local driver) never read the body, so the outbox read stream stayed open. Fixed: the outbox source is destroyed after every put.
- The header chip overflowed the phone header (390 px, Playwright): below `sm` it now shows the count only; the words are the accessible name and the tooltip (tap or focus).

### Implementation Plan

- Core `CachedBlobStore` gains `uploadMode` (`sync` default for scripts and old tests, `background` for the server) and `uploadConcurrency`. An in-memory queue index (loaded from the outbox at start) drives dispatch and status. Sends run through `upload()` (one per blob, verifying stream, `AbortSignal`), outcomes go to `settle()`: done / integrity (park) / failed (per-blob backoff, probe, stuck) / aborted (nothing).
- Global pause only after a failed probe and only while the drainer runs; an outage never counts against a blob. Retry state persists in the meta file (`attempts`, `lastError`, `nextAttemptAt`, `stuck`), parsed tolerantly.
- Background cache-copy dedupe hard-links the cache file into the outbox (copy on `EXDEV`/`EPERM`/`ENOTSUP`, stream fallback on `ENOENT`); `promote` handles the "same inode already in the cache" case (rename between two links is a no-op).
- Derived files local-first (pending and cached blobs), uploaded by a one-at-a-time background lane behind blob sends; a pending blob's derived files are queued on promote; eviction skips queued blobs.
- Server: 507 `insufficient_storage` (free-space floor before reading the body and again with the size known; `ENOSPC`/`EDQUOT`), `blob_state` from `isQueued`, `/api/blob_queue` from `queueSnapshot()` with `state/attempts/last_error` and optional `?names=1` for stuck files (history lookup).
- Export: `createOutboxUnionSource` (read-only bucket ∪ outbox, promote-race fallback to the cache copy), used by `backup:export --with-blobs` via `openBlobExportSource`.

### Completion Notes List

- 2027-01-02: story created (planning only). Ultimate context engine analysis completed - comprehensive developer guide created. Build after Story 33.0.
- 2027-01-02 (dev): implemented all tasks T1–T8; status review.
- **Defaults chosen overnight, owner to confirm** (the open questions): upload concurrency default **2** (1–16, `OTLET_BLOB_UPLOAD_CONCURRENCY`); the MCP/HTTP answer adds `blob_state: "queued" | "stored"` and the `upload_attachment` description gains one sentence; the web shows a neutral "Sending N files to storage" chip while online plus the existing per-tile badge; stuck after **10** consecutive failures (or a permanent 400/403/413); free-space floor **2 GiB** (`OTLET_BLOB_OUTBOX_MIN_FREE_BYTES`, 0 = off); **no backlog cap** in 37.1; `backup:export --with-blobs` **includes** outbox blobs.
- AC 1 measured (full suite run, `CI=1 npx vitest --run --maxWorkers=3`): p95 with a stalled remote HTTP 67.9 ms / MCP 66.6 ms; with a 5 s-per-put remote HTTP 94.8 ms / MCP 60.8 ms (bound 300 ms). Zero remote `stat`/`has` on the request path; no put completed before the answers.
- AC 10 measured: thumbnails of 20 pending images while 70 uploads are queued, p95 48.6 ms (bound 1 s), zero remote calls; `serve_attachment` 200 and ranged 206 from the outbox, no 302.
- Deviations / choices worth a review:
  - `put()` in background mode answers `'existed'` for a cache-copy dedupe (bytes were already local) while `isQueued` is true, so `blob_state` says `queued`; sync mode keeps the 26.3 `remote.has` check.
  - Permanent refusals also include `SignatureDoesNotMatch`, `InvalidBucketName` and `NoSuchBucket` (the owner has to fix each).
  - On phones (< 600 px) the chip shows only the count (the full words overflowed the header at 390 px); the words are its accessible name and tooltip (tap or focus).
  - Stuck files are named through a new optional `?names=1` on `GET /api/blob_queue` (git-history lookup, only for stuck files, at most 50); the route and its permission are unchanged.
  - `outboxStatus()` also reports `stuck_reason` (the oldest stuck blob's reason) for the chip tooltip.
  - The global pause only applies while the drainer runs (a stopped store or a script keeps the blob queued without a pause), matching 26.3 where `schedule()` was a no-op before `start()`.
  - Upload p95 numbers are printed by the integration test (`[p95] …` lines) so the owner can compare with `/api/perf_stats` on the box.
- Tests added: `packages/core/src/blobs/cached-background.test.ts` (16), `packages/server/src/routes/upload-background.test.ts` (10), config, chip, maintenance page, backup export union, Playwright `e2e/upload-queue.spec.ts` (3 tests × 5 projects). All 26.3 cached-store tests pass unchanged in sync mode.

### File List

- CHANGELOG.md
- docker/docker-compose.yml
- docker/stack.env.example
- docker/unraid/otlet.xml
- docs/design/blob-storage-spec.md
- docs/design/server-deployment-spec.md
- docs/operating/blob-store.md
- docs/operating/running-natively.md
- packages/core/src/blobs/cached.ts
- packages/core/src/blobs/cached-background.test.ts (new)
- packages/core/src/blobs/config.ts
- packages/core/src/blobs/config.test.ts
- packages/core/src/blobs/errors.ts
- packages/core/src/blobs/export-source.ts (new)
- packages/core/src/blobs/index.ts
- packages/core/src/blobs/local.ts
- packages/core/src/blobs/s3.ts
- packages/core/src/blobs/types.ts
- packages/server/src/context.ts
- packages/server/src/mcp-tools/__snapshots__/tools-list.json
- packages/server/src/mcp-tools/upload-attachment-tool.ts
- packages/server/src/problem-details.ts
- packages/server/src/routes/health.ts
- packages/server/src/routes/upload-attachment.ts
- packages/server/src/routes/upload-background.test.ts (new)
- packages/server/src/server-setup/runtime.ts
- packages/web/e2e/upload-queue.spec.ts (new)
- packages/web/src/api/health.ts
- packages/web/src/features/maintenance/MaintenancePage.test.tsx
- packages/web/src/features/maintenance/MaintenancePage.tsx
- packages/web/src/features/maintenance/StatusCard.tsx
- packages/web/src/shell/UploadQueueChip.test.tsx
- packages/web/src/shell/UploadQueueChip.tsx
- scripts/backup/blobs-cli.test.ts
- scripts/backup/cli.ts
- scripts/backup/export.ts
- packages/core/src/blobs/cached-enospc.test.ts (new, review)
- packages/core/src/config/paths.ts (review)
- packages/server/src/routes/health.test.ts (review)
- packages/server/src/routes/upload-enospc.test.ts (new, review)
- _bmad-output/implementation-artifacts/deferred-work.md (review)

### Change Log

- 2027-01-02: Story 37.1 implemented (background sending, per-blob backoff and stuck state, local-first derived files, 507 on a full disk, queue status in health / blob_queue / header chip / Storage card, export includes the outbox). Status → review.
- 2027-01-02: Code review (Blind Hunter, Edge Case Hunter, Acceptance Auditor): 30 patches applied, 7 deferred, 6 dismissed; see Review Findings. Status → done.

### Review Findings

Code review 2027-01-02 of b36159a (three layers: Blind Hunter, Edge Case Hunter, Acceptance Auditor). 56 raw findings (16 + 22 + 18) deduplicated to 43: **30 patched** (owner pre-approved), **7 deferred** (`deferred-work.md`), **6 dismissed**.

**Patched (data safety first)**

- [x] [Review][Patch] Queue blind to other writers (the old store during a Settings re-apply, sync-mode scripts on the same state folder) and `loadQueueSafe` clear-and-replace could drop a fresh put [cached.ts `rescanQueue`] — the running drainer merges the outbox folder every `rescanMs` (60 s) and after an unexpected error: adds what it finds, drops an entry only after checking it is really gone; `isQueued`, `blob_state`, status and eviction protection follow. (blind 1, 2; edge 4)
- [x] [Review][Patch] Settings re-apply ran two stores on one outbox and cache index [runtime.ts `applyBlobStore`] — new store opens without its drainer; old stops; swap; old closes (writes its index only if it changed it); new merges both folders (`rescan({ cache: true })`) and then starts; a failed open keeps the old store. The startup sweep leaves meta/index temps and orphan metas younger than 24 h. (blind 5; edge 4)
- [x] [Review][Patch] Re-upload from the cache discarded the caller's bytes on a size-only match [cached.ts `requeueFromCache`, `put`] — the linked cache copy's sha256 is checked (local read, no round trip); a damaged copy is evicted from the cache and its index and the caller's bytes are queued; any link error (EXDEV, EMLINK, EPERM, EACCES, …) also stores the caller's bytes. (blind 3, 4; edge 1, 12)
- [x] [Review][Patch] AC 7: promote after a remote "already there" never verified [cached.ts `upload`, `promote`] — a body not fully read through the verifying stream is hashed before it becomes the cache copy; a damaged local copy is dropped (with a same-name cache copy); the outbox copy now replaces a cache copy of the same name. (audit 7)
- [x] [Review][Patch] Promote failing forever (HEAD every second) [cached.ts `upload`] — when the cache can't take a sent blob its outbox copy is removed (the remote has it); if even that fails it backs off per blob and turns stuck after 10 tries with the reason. (edge 6)
- [x] [Review][Patch] Free space 0/unknown (FUSE/SMB/NFS/virtiofs, Unraid user shares) answered 507 to everything [cached.ts `defaultFreeSpace`, `freeBytes`] — 0, negative or NaN is "unknown": no early refusal, no `free_bytes`; ENOSPC/EDQUOT on write still answer 507 with cleanup. (edge 2)
- [x] [Review][Patch] Post-write check refused dedupes [upload-attachment.ts, `holdsLocally`] — bytes already in the outbox or cache skip it. (blind 10)
- [x] [Review][Patch] Early 507 left the request body unread [upload-attachment.ts `discard`] — the body is read into nothing before answering, so clients get the problem. (blind 9; edge 20)
- [x] [Review][Patch] Backup export silently missed the outbox and renamed the state folder [export-source.ts, config.ts, paths.ts, scripts/backup] — a missing or unlistable outbox fails the export with `OutboxUnreadableError` and a clear message (`--allow-missing-queue` for a setup whose server never ran); an unopenable local copy falls back to the cache, then the remote; `stateDir(…, { readOnly: true })` neither renames nor records `state-owner.json`. New test runs the real `backup:export` CLI with S3 settings against a loopback bucket stand-in. (edge 3; audit 6)
- [x] [Review][Patch] Transient S3 400/403 (`RequestTimeout`, `RequestTimeTooSkewed`, `ExpiredToken`, throttling, …) marked stuck on the first failure [errors.ts] — known transient codes win over the status; a real permanent refusal is stuck only after 2 in a row. (edge 7; audit 2)
- [x] [Review][Patch] Clock stepped back stalled backoff [cached.ts `dueAt`] — a due time beyond now + cap is pulled back to the cap. (edge 5)
- [x] [Review][Patch] `drainNow` exceeded the concurrency limit [cached.ts] — waits for a free slot before each send. (blind 8)
- [x] [Review][Patch] Sort of the whole queue per pump, sequential meta reads at start [cached.ts] — the queue Map is kept in send order (no sort), dispatch stops when the slots are full, the next-due scan runs only with slots to spare; metas are read 32 at a time. (edge 8)
- [x] [Review][Patch] Stuck entries without jitter, ahead of fresh uploads [cached.ts] — stuck retries use jitter and are dispatched after the other ready entries. (edge 9)
- [x] [Review][Patch] Unbounded `sent` and `derivedTypes` [cached.ts] — `sent` is pruned on every send and capped at 100 000; `derivedTypes` is gone (the marker file keeps the content type). (blind 13; edge 22)
- [x] [Review][Patch] Derived files of pending blobs forgotten on restart, dropped on failure, evictable, left forever without caching, not resent after an outage or in sync mode [cached.ts derived lane] — a durable marker per derived file (`blob-outbox/derived-pending/<sha>/<variant>`, loaded at start and on every rescan), per-file backoff and retry, no eviction (nor caching-off cleanup) until sent, local copy removed once sent when not caching; a reconnect pumps; a failed derived upload no longer marks the store offline; sync mode sends a stored blob's derived file at once and keeps it marked on failure. (blind 6; edge 15; audit 16)
- [x] [Review][Patch] Meta files not fsynced [cached.ts `writeFileDurably`] — meta and derived markers: temp, fsync, rename, fsync the folder. (blind 11; edge 16)
- [x] [Review][Patch] Re-upload during a promote dropped the new entry [cached.ts `put`] — waits for that (local) promote first. (edge 10)
- [x] [Review][Patch] Damaged same-name outbox copy overwritten while its send ran [cached.ts `put`] — aborts and awaits that send before writing the good bytes. (edge 11)
- [x] [Review][Patch] Non-finite `uploadConcurrency` removed the limit [cached.ts] — falls back to 1. (blind 16)
- [x] [Review][Patch] `/api/blob_queue?names=1` could 500 on an index error and ignored the read hook [health.ts] — index lookups are guarded (file name fallback), `canReadAttachment` is applied to each record (no name or id when refused), stuck files come from the whole queue (new `stuck` array, at most 50). (blind 15; audit 4)
- [x] [Review][Patch] Storage card figures disagreed with the list [cached.ts, StatusCard.tsx, MaintenancePage.tsx] — a stuck blob being retried counts as stuck (not `in_flight`) and shows as stuck in the list; waiting + sending + stuck = pending; set-aside files get their own tile; the names query is keyed by the stuck count (5 s stale time). (blind 14; edge 17; audit 17)
- [x] [Review][Patch] Chip said "Sending" while paused or while every file was backing off [UploadQueueChip.tsx, `retrying` status field] — paused (`next_attempt`) shows as unreachable; "N files waiting to retry" (warning) when nothing is in flight and every waiting file backs off. (edge 18)
- [x] [Review][Patch] Chip accessibility and touch target [UploadQueueChip.tsx] — a button (click/tap/Enter toggles the details) inside a polite live region; at least 40 × 40 px below `md` (Playwright checks it). (edge 19; audit 5, touch target part)
- [x] [Review][Patch] AC 1 "5 s per put" variant fragile and close to vacuous [upload-background.test.ts] — replaced by a controllable remote that lets one put complete after each answer (sends finish, promote and the next start during the uploads; asserts more than 10 completed meanwhile), latency asserted per blob (a put only completes after its own answer), no wall-clock sleeps. (audit 1)
- [x] [Review][Patch] AC 1 ran with the free-space guard off [upload-background.test.ts] — both variants run with a 2 GiB floor over a fake statfs. (audit 3)
- [x] [Review][Patch] AC 13 ENOSPC test replaced `cache.put` [cached-enospc.test.ts, upload-enospc.test.ts] — the real write path fails half-way with ENOSPC/EDQUOT (only the file writer is swapped): no blob, temp or meta file, no queue entry, 507 over HTTP; plus an HTTP early-refusal test and a dedupe-near-the-floor test. (audit 8 a, b)
- [x] [Review][Patch] T5: `health.test.ts` not updated [health.test.ts] — asserts the new outbox fields and the queue item state. (audit 9)
- [x] [Review][Patch] Docs claimed a restart retries stuck uploads at once [docs/operating/blob-store.md] — corrected (up to 5 minutes, restart not sooner); transient codes, the retry chip, unknown free space, the export refusal and `--allow-missing-queue` documented; spec §3 as-built note updated; CHANGELOG. (audit 13)
- [x] [Review][Patch] Untested re-queue fallback branches [cached-background.test.ts] — EMLINK/EPERM/EACCES link errors and the corrupt-cache path are tested. (audit 15, partly)

**Deferred** (see `deferred-work.md`, "code review of 37-1"): orphan multipart parts at shutdown (needs a bucket lifecycle rule or recorded upload ids; edge 14); `/tmp` ENOSPC counted against a blob (edge 13); the 12 s shutdown bound with unabortable fills and derived uploads (audit 12); full-size JPEGs in the AC 10 test (audit 11); a seeded random-sequence status test (audit 14); `attach_to_entity` on a queued blob and the real S3 abort path (audit 15, rest); a test for the once-a-minute 507 log (audit 8 c).

**Dismissed:** `getDerived` returns null for a re-queued blob (AC 9 requires zero remote calls for a pending blob; the thumbnail is drawn locally; blind 7); an orphan meta from a sync `recordFailure` racing `delete` (the entry check returns early, the remaining window is tiny, and the startup sweep removes old orphans; blind 12); the local driver validating the upload settings (consistent with the cache settings, which are also validated whatever the driver: invalid values are refused at start; edge 21); phone chip shows the count only (a documented deviation already listed for the owner; audit 5); MCP timing over InMemoryTransport (informational; audit 10); privacy and UI rules respected (informational; audit 18).

**Verification (2027-01-02, Node 24.24.0):** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing console warnings); `CI=1 npx vitest --run --maxWorkers=3`: run 1 514/517 files with 2 failures (the new rescan test asserted a race it can lose under load, fixed; `ref-blob-ids.test.ts` "many refs" hit its 5 s timeout under load, untouched code, passed in both later runs), runs 2 and 3 after the fix: 514 passed, 3 skipped files; 4886 passed, 1 expected fail, 43 skipped tests (4930). Playwright (`E2E_PORT=3995`, all 5 projects): 352 passed, 3 skipped. AC 1 p95 with the free-space guard on (runs 1/2/3): stalled remote HTTP 54.7/45.2/51.4 ms, MCP 58.6/53.9/55.0 ms; slow remote with sends completing during the uploads HTTP 64.2/64.3/79.0 ms, MCP 72.4/64.9/82.0 ms (bound 300 ms). AC 10 thumbnails of pending images p95 47.2/51.9/54.9 ms (bound 1 s).

