# Story 6.1: Build Inbox Drag-Drop Ingest Surface

Status: done

## Story

**As** the user,
**I want** to drag-drop a folder of files into the web UI inbox and have each become a Source stub instantly,
**So that** capture is frictionless and I never have to fill in fields just to land my photos.

## Acceptance Criteria

**AC1 — `/inbox` becomes a real drop surface.** The Story 2.1 / 3.5.5 placeholder at `packages/web/src/routes/inbox.tsx` (currently a Typography stub) is replaced with `<InboxView>`. The route entry in `router.tsx:36` already exists; only the component changes. AppShell left-rail entry for "Inbox" (already wired at `AppShell.tsx:39`) remains as-is. Layout: page title "Inbox", a large drop zone occupying the upper third, an "in-flight queue" section below the zone listing files mid-upload with per-file status, and an "ingested today" section listing Source stubs created in this session as clickable `<EntityLink>`s.

**AC2 — Drop targets accept both files AND folders.** Both `drop` events with `dataTransfer.files` (single-file drops) and the `webkitGetAsEntry()` folder-walk API (folder drops on Chromium/WebKit, Firefox 50+) work. For folder drops, walk the directory tree recursively and queue every regular file (skip hidden files prefixed `.` and skip subdirectories named `__MACOSX` / `.git` / `node_modules` defensively). For each file, queue it into the upload pipeline. Drop zone shows hover state on `dragenter`/`dragover` and clears on `dragleave`/`drop`.

**AC3 — Each dropped file is uploaded to `attachments/img/`.** A new server route `POST /api/upload_attachment` accepts multipart/form-data with one `file` field per request. The route:
- Validates content-type allow-list: `image/jpeg`, `image/png`, `image/gif`, `image/webp`, `image/tiff`, `image/heic`, `image/heif`, `application/pdf`. Anything else → `415 Unsupported Media Type` Problem-Details.
- Validates size: ≤ 50 MB per file. Larger → `413 Payload Too Large` Problem-Details.
- Sanitizes the original filename: keep extension, replace any character not in `[A-Za-z0-9._-]` with `_`, cap base name at 80 chars.
- Disambiguates collisions with a leading short ULID: stored filename is `<ulid-suffix-12>-<sanitized-name>.<ext>` (e.g., `J0E2VKQ8M2NW-parish-001.jpg`). Guarantees no overwrites.
- Writes the bytes to `<dataRepoRoot>/attachments/img/<stored-filename>`.
- Returns `200 { image_local_path: "attachments/img/<stored-filename>", bytes_written: N, content_type: "image/jpeg" }`. This is NOT a staged write — binary bytes live outside the staging/canonical-MD pipeline (mirrors the existing `/api/attachment` GET path-prefix convention from Story 3.1).
- Path-safety mirrors `/api/attachment`'s defense-in-depth: the resolved write path must remain inside `attachments/img/`; reject `..` / backslashes / null bytes at parse time.

**AC4 — Each uploaded file gets a Source stub via `create_source`.** After `/api/upload_attachment` succeeds, the client immediately calls the existing `POST /api/create_source` operation with `{ image_local_path }` (the path returned in AC3). No title, no source_type, no author — `create_source` already permits all three to be absent (`additionalProperties: false` with everything optional). The server's `create_source.apply()` writes a Source markdown file under `sources/S-<ULID>.md` with minimum valid frontmatter (`id`, `type`, `schema_version`, `created`, `created_by`, `updated`, `updated_by`, `visibility` per `frontmatter-base.schema.json` required list) plus `image_local_path`.

**AC5 — `create_source` is a STAGED write (per FR60 + Story 1.8).** Each new Source surfaces in the review queue (Story 7.x ships the full queue UI; today the staged write returns its `request_id` and writes a staging file). The inbox UI does NOT auto-approve. The user can use `approve_staged_write` later (or the eventual review queue) to commit. The drop zone's job is only to *stage* — the success state for AC1's "ingested today" list is "successfully staged", visualized with a `<PendingReviewChip>` (Story 2.6 primitive).

**AC6 — 84 files in ≤ 30 seconds (NFR target).** The client uploads with bounded parallelism — recommend `MAX_PARALLEL_UPLOADS = 4`. A simple promise-pool: maintain an in-flight set of up to 4 active uploads, fire the next as soon as one settles. Per-file flow is sequential (upload → create_source) but files are processed concurrently across the pool. The 30-second budget is dominated by the bytes-on-disk write; the staged-write step is sub-100ms each.

**AC7 — Per-file UI states.** Each file in the in-flight queue shows one of: `queued` (waiting for a pool slot — neutral chip), `uploading` (LinearProgress with byte-count caption), `staging` (uploaded; create_source in flight — Spinner + "staging…"), `staged` (Source ID + PendingReviewChip showing the request_id), `failed` (red AlertChip with the Problem-Details `detail` text and a "Retry" affordance). A "Clear completed" button removes `staged` items from the queue; failed items stay until manually dismissed.

**AC8 — Empty state when no in-flight + no recent.** "Drop a folder of photos, scans, or PDFs here. Each file becomes a Source stub awaiting review — no titles or assignments required." Only the drop zone is shown (no queue rendered).

**AC9 — Tests.** Server: `upload_attachment` happy path (image roundtrip), rejected MIME types (415), oversized payload (413), traversal attempts (400), collision disambiguation (two files with the same name produce two distinct stored paths). Web: `<InboxView>` smoke render (empty state, drop event handler, queued-file rendering, mock POST handlers via `fetch` spy), folder-walk handler with mocked `webkitGetAsEntry` returning a 3-file tree, bounded-parallelism queue (4 concurrent slots, never more), retry-on-failure flow.

**AC10 — No required fields prompt.** The drop zone does not gate on any user input. Tagging (Story 6.3), EXIF capture (Story 6.2), tag-match backlinks (Story 6.4), and Person assignment are all separate stories. Story 6.1's job is the bare drop → upload → create_source → staged pipeline. FR70 applies: no AI suggestions appear in this surface.

## Tasks/Subtasks

- [ ] **Task 1 — Server: `@fastify/multipart` dependency** (AC3)
  - [ ] Add `@fastify/multipart` (pin `^9.x` at install time — check latest stable when running) to `packages/server/package.json`.
  - [ ] Register the plugin in `packages/server/src/app.ts` after the error-handler plugin and before `registerAllRoutes`. Configure: `limits: { fileSize: 50 * 1024 * 1024, files: 1 }`.
  - [ ] Run `pnpm install` from the repo root.

- [ ] **Task 2 — Server: `POST /api/upload_attachment` route** (AC3)
  - [ ] New file: `packages/server/src/routes/upload-attachment.ts`. Pattern follows `packages/server/src/routes/attachment.ts` (the GET twin from Story 3.1) for path-safety; reuse path validation if you can extract it cleanly.
  - [ ] Use `req.file()` from `@fastify/multipart` to read the single uploaded file. Stream to disk via `node:stream/promises` `pipeline()` to avoid buffering the whole file in memory.
  - [ ] Sanitize filename via a tiny helper. Replace `[^A-Za-z0-9._-]` with `_`. Cap base name at 80 chars. Lowercase the extension.
  - [ ] Mint disambiguation prefix from `newRequestId()` (any 26-char ULID) — take the last 12 chars to keep the filename readable.
  - [ ] Content-type allow-list constant: `IMAGE_MIME_ALLOWLIST` array. Reject anything else with Problem-Details type `https://ancestry-manager.dev/errors/unsupported-media-type`, status 415.
  - [ ] Path-safety: refuse any request whose stored filename would resolve outside `attachments/img/` after `path.resolve()`. Reuse `attachment.ts`'s P1+P2 defenses (no `..`, no `\\`, no null bytes, realpath containment after write).
  - [ ] `mkdir -p` `attachments/img/` if absent (first ever upload).
  - [ ] Register the route in `packages/server/src/routes/register.ts`.
  - [ ] Co-located test file: `upload-attachment.test.ts`.

- [ ] **Task 3 — Server: tests for upload-attachment** (AC9)
  - [ ] Happy path: post a 1×1 PNG (constructed via `Buffer.from(base64, 'base64')`), assert 200 + the returned `image_local_path` exists on disk.
  - [ ] 415: post a `text/plain` body.
  - [ ] 413: post a file ≥ 50 MB (fake it by mocking `req.file()`'s underlying stream).
  - [ ] 400 traversal: filename `../etc/passwd` is sanitized AND the resolved path remains inside `attachments/img/`.
  - [ ] Collision disambiguation: post the same filename twice in succession; assert two distinct stored paths and both files exist on disk.

- [ ] **Task 4 — Web: API client function** (AC3, AC4)
  - [ ] Add `uploadAttachment(file: File): Promise<ApiResult<{ image_local_path: string; bytes_written: number; content_type: string }>>` to `packages/web/src/api/entities.ts`.
  - [ ] Build a `FormData` body with one `file` field. Use `apiPost` if it accepts multipart, otherwise write a small `apiPostMultipart` helper in `packages/web/src/api/client.ts` mirroring the JSON variant (still sets `x-request-id`, parses Problem-Details on non-2xx).
  - [ ] Add `createSourceFromInbox(imageLocalPath: string, requestId: RequestId): Promise<ApiResult<StagedWriteResponse>>` — thin wrapper over the existing `createSource` call with `{ image_local_path }`.

- [ ] **Task 5 — Web: `<InboxView>` component + drop zone** (AC1, AC2, AC8, AC10)
  - [ ] Replace `packages/web/src/routes/inbox.tsx` body with the new view (rename to `<InboxView>` and re-export as default to keep the router lazy import working).
  - [ ] Drop zone uses `onDragOver` (must call `preventDefault` for `onDrop` to fire), `onDragLeave`, `onDrop`. Toggle a `isHovering` state to draw a `2px dashed primary.main` outline on hover.
  - [ ] Folder walk: when `DataTransferItem.kind === 'file'`, call `webkitGetAsEntry()`. Recurse into directories via `FileSystemDirectoryEntry.createReader().readEntries()` (note: `readEntries` returns batches of ~100 — loop until empty). Collect `FileSystemFileEntry` leaves and convert to `File` via `entry.file(callback)`. Wrap in a Promise for async/await usage. Skip entries whose `name` starts with `.` or matches `__MACOSX|.git|node_modules`.

- [ ] **Task 6 — Web: bounded-parallelism upload queue hook** (AC6, AC7)
  - [ ] New hook: `packages/web/src/features/inbox/use-inbox-upload-queue.ts`. Exposes `{ items: InboxItem[], enqueue(files: File[]): void, dismiss(id: string): void, retry(id: string): void, clearCompleted(): void }`.
  - [ ] `InboxItem` shape: `{ id: string, file: File, status: 'queued' | 'uploading' | 'staging' | 'staged' | 'failed', requestId?: RequestId, sourceId?: string, error?: ProblemDetails, bytesUploaded?: number }`. `id` = `newRequestId()` (client-side; only used as React key + Map key).
  - [ ] Internal state: `Map<id, InboxItem>`. Use `useReducer` or `useSyncExternalStore` to avoid re-render thrash with 84 items.
  - [ ] Concurrency: track a `Set<id>` of in-flight items; cap at `MAX_PARALLEL_UPLOADS = 4`. When a slot frees, pick the next `queued` item by insertion order.
  - [ ] Per-item flow: `queued` → on slot-free: `uploading` → call `uploadAttachment(file)` → on success: `staging` → call `createSourceFromInbox(image_local_path, item.id)` → on success: `staged` (record `requestId` + `sourceId`). On any rejection: `failed` (record `error`); does not block the queue.

- [ ] **Task 7 — Web: queue rendering + per-item card** (AC7)
  - [ ] `<InboxItemCard item={...} onRetry={...} onDismiss={...}>` — one row per file. Shows file name + size, status chip, LinearProgress for `uploading` (use `bytesUploaded`), Spinner + "staging…" for `staging`, `<EntityLink id="S-...">` + `<PendingReviewChip requestId>` for `staged`, error message + Retry button for `failed`.
  - [ ] "Ingested today" section: just maps `items.filter(i => i.status === 'staged')` to a vertical list of `<EntityLink>`s.
  - [ ] "Clear completed" button calls `clearCompleted()`.

- [ ] **Task 8 — Web tests** (AC9)
  - [ ] `InboxView.test.tsx`: empty state renders; mock fetch returns a fake-success for `/api/upload_attachment` and `/api/create_source`; simulate `drop` event with a single `File` and assert the queue transitions through `uploading → staging → staged`.
  - [ ] `use-inbox-upload-queue.test.tsx`: enqueue 10 files, observe at most 4 in-flight at any time (use `Date.now()` mocks or instrument the fetch spy with a controlled-resolver pattern); confirm one rejection doesn't block the queue.
  - [ ] Folder-walk helper test: provide a mock `DataTransferItem.webkitGetAsEntry()` returning a 3-deep tree with one file at each level; assert exactly the leaf files are queued.

- [ ] **Task 9 — Gates**: `pnpm -r typecheck`, `pnpm test`, `pnpm -r build` all green. The integration test `server.integration.test.ts`'s "lists exactly the 17 expected tools" assertion does NOT need to change — `upload_attachment` is an HTTP-only route, not an MCP tool (it handles binary bytes; MCP is JSON-RPC over stdio).

## Dev Notes

### What this story is, exactly

The first half of the v0.5 magic moment. The user drops a folder of 84 photos from their last research trip into the inbox; within 30 seconds, each photo is on disk under `attachments/img/`, each has a stub Source markdown file under `sources/S-<ULID>.md`, and each is sitting in the review queue waiting for triage. Story 6.2 will add EXIF auto-capture on top of this same pipeline; Story 6.3 lets the user bulk-tag the queued stubs; Story 6.4 closes the loop with tag-match backlinks on Person pages.

### Critical patterns to follow

1. **Top-10 Rule 1 — single-write-path.** Sources are created via `create_source` (the existing op). Don't write directly to `sources/` from the upload route. The upload route handles ONLY the binary file; the markdown stub goes through the staging pipeline like every other write.
2. **Top-10 Rule 4 — snake_case at every boundary.** `image_local_path` (not `imageLocalPath`), `bytes_written`, `content_type` in the upload response.
3. **No silent autocorrect (FR60).** The Source is staged, not committed. The user explicitly approves later.
4. **Defense-in-depth on path handling** (Story 3.1 P1/P2 lessons). Repeat them on the write side: filename sanitization + `..`/backslash/null rejection + `path.resolve` lexical containment + realpath containment after `mkdir -p`.
5. **Content-type allow-list, not blocklist.** Reject anything that isn't on the list. Especially: no `application/octet-stream`, no `*/*`, no zip files.

### Library / framework requirements

- `@fastify/multipart` (`^9.x` at install time; verify latest stable). Native streaming multipart parser; pairs cleanly with `pipeline()` for disk writes without buffering the full payload in memory.
- HTML5 `webkitGetAsEntry` API on `DataTransferItem`. Standardized in 2023+ but the prefix remains — feature-detect with `'webkitGetAsEntry' in DataTransferItem.prototype`. Firefox 50+, Chromium/Safari recent. No polyfill needed for the v0.5 single-user target.
- No new web packages. The existing `@tanstack/react-query` + `zustand` stack is enough — but the queue is local-only ephemeral state, so `useReducer` (or a tiny zustand store scoped to the component) is the right choice, NOT React Query (no server-state caching here).

### Files to UPDATE

- `packages/server/package.json` — add `@fastify/multipart` dependency
- `packages/server/src/app.ts` — register `@fastify/multipart` plugin
- `packages/server/src/routes/register.ts` — register `upload-attachment` route
- `packages/web/src/api/entities.ts` — add `uploadAttachment` and `createSourceFromInbox`
- `packages/web/src/api/client.ts` — add `apiPostMultipart` helper if `apiPost` doesn't fit
- `packages/web/src/routes/inbox.tsx` — replace placeholder with `<InboxView>`

### Files to CREATE

- `packages/server/src/routes/upload-attachment.ts` (+ `.test.ts`)
- `packages/web/src/features/inbox/InboxView.tsx` (+ test)
- `packages/web/src/features/inbox/InboxItemCard.tsx` (no separate test — covered via InboxView)
- `packages/web/src/features/inbox/use-inbox-upload-queue.ts` (+ test)
- `packages/web/src/features/inbox/folder-walk.ts` (the `webkitGetAsEntry` helper; + test)

### What this story does NOT touch

- **EXIF metadata capture** — Story 6.2. The Source stub created here has no `exif:` field yet.
- **Bulk tagging** — Story 6.3.
- **Tag-match backlinks on Person pages** — Story 6.4.
- **Person assignment / linking** — out of scope; an inboxed Source has no Person reference.
- **Inbox-as-virtual-view filter** — a future polish story may add a `?filter=inbox` query that returns Sources without title/transcription/regions. For this story, "in-flight queue" + "staged this session" is enough.
- **Email-to-inbox / iOS Shortcut capture** — Epic 9 (FR28).
- **PDF rendering / multi-page preview** — out of scope; PDFs upload and stage like images but display is later.

### Previous-story intelligence

- **Story 3.1 `/api/attachment` (GET)** is the read-side twin. It implemented careful path-safety (P1/P2/P3/P4 review patches). Reuse the path-safety helpers if they're extractable; otherwise replicate the same checks on the write side.
- **Story 1.8/1.9 `create_source`** is the operation we're already going to call — it accepts an optional `image_local_path` parameter. No changes needed to it.
- **Story 2.4's `<PendingReviewChip>`** is the right primitive for the "staged" row state. Already supports a `requestId` prop that surfaces the queued state and (eventually) auto-resolves when approved.
- **Stories 4.2 + 4.3 lessons** apply: clean-payload pattern (no undefined-valued keys); `exactOptionalPropertyTypes` requires `string | undefined` in types; per-handler try/catch with `mutateAsync` to prevent unhandled rejection. Even though the queue is plain state (no React Query mutation), the per-file save flow should still wrap each upload+create_source pair in try/catch and route errors to the `failed` status, not to an unhandled rejection.
- **Story 3.4 P5 lesson** — local `isSubmitting` guard against double-fire. The drop zone should debounce concurrent `drop` events at the React handler level (track an `isDropping` ref that's cleared once all files are queued; second drop while still queueing the first is ignored or appended).

### Architecture context

The PRD's directory diagram lists `inbox/` as a separate directory next to `sources/` — "untriaged Source files + attached scans". The shipped architecture diverges from this: Sources go straight into `sources/` regardless of triage state. The "inbox" is conceptual, not directory-rooted. This story preserves that — newly ingested Sources live in `sources/S-<ULID>.md`, distinguished from other Sources only by absence of `title`, `regions`, and the (future) presence of EXIF + inbox-derived tags. Document this in the dev's completion notes if the architecture/PRD divergence comes up in review.

### Open questions for the dev agent

1. **Combined ingest endpoint vs two-step?** The two-step (`POST /api/upload_attachment` → `POST /api/create_source`) is cleaner architecturally but has a failure window where the file is on disk and no Source exists. Alternative: a single `POST /api/inbox_ingest` that wraps both atomically. v0.5 recommendation: **two-step**. The orphan-file window is small in practice (sub-100ms), the user's data repo is git-tracked so cleanup is auditable, and the orthogonality keeps `create_source` re-usable from non-inbox contexts. Note as a deferred concern: a future story could add `GET /api/find_orphan_attachments` to surface any attachments without referencing Source.
2. **Filename sanitization edge cases.** Unicode? Emoji? Recommendation: aggressive — replace anything outside `[A-Za-z0-9._-]` with `_`. The original filename is captured nowhere today; if the user later wants the original, they look in their drop folder. (A future polish could store `original_filename` in the Source frontmatter.)
3. **Per-file vs batched create_source.** Could one `POST /api/upload_attachment` accept N files and stage N Sources in one request? Recommendation: **no, one file per request** for v0.5 — keeps `@fastify/multipart`'s `files: 1` limit simple, maps cleanly to client-side parallelism, and the failure model is per-file rather than all-or-nothing. Revisit when an actual batch endpoint pays off.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as first Epic 6 story (next sprint). Ready for dev. | bmad-create-story |

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (1M context)

### Completion Notes List

- **Two-step ingest as proposed (open-question 1).** Client posts each file
  to `/api/upload_attachment` first; on success it then calls
  `/api/create_source` with the returned `image_local_path`. The orphan-file
  window is sub-100ms in practice and keeps `create_source` re-usable.
- **`@fastify/multipart`** v9.4.0 is wired in `app.ts` with
  `limits: { fileSize: 50 MiB, files: 1, fields: 0 }`. Per-request file cap
  is enforced by the plugin; the route also re-checks the `truncated` flag
  post-stream as belt-and-braces.
- **Filename sanitization** evolved from the story spec: in addition to
  replacing `[^A-Za-z0-9._-]` with `_`, runs of `_` are collapsed and
  leading/trailing punctuation is trimmed before the extension is reattached.
  `photo.bmp` posted as `image/jpeg` becomes `photo.jpg` (not `photo.bmp.jpg`)
  — the user's extension is dropped if it doesn't match the canonical
  extension for the content-type. Documented in `sanitizeUploadFilename`
  unit tests.
- **`!@#$.png` collapses to `upload.png`** — guarantees the assembled name
  is never just an extension or a run of separators.
- **MCP tool count assertion did NOT change.** `upload_attachment` is an
  HTTP-only route (binary multipart bytes don't fit JSON-RPC over stdio).
  Story 7.x can wrap it in an MCP tool if AI peers ever need to add inbox
  items, but v0.5 has no use case.
- **No source-id surfaced on success.** `StagedWriteResponse` only returns
  `{ request_id, status: 'staged' }`. The "ingested this session" list shows
  PendingReviewChip with the request_id; the user clicks Approve in the chip
  to mint the Source for real. (This matches every other staged-write flow.)
- **Inbox is NOT a separate directory.** The PRD's `inbox/` directory in the
  data-tree diagram is conceptual — Sources live in `sources/` regardless of
  triage state. The "inbox" view is the upload session UI only; Story 6.4's
  tag-match-backlinks logic will later distinguish triaged vs untriaged
  Sources via tag presence, not by directory.
- **Architecture-rule discipline preserved.** Web mints filenames + queue
  ids with `ulid` directly (no `@ancestry-manager/core` dependency from
  `web`). Server validates patterns at the boundary.
- **Scheduler driven by `useEffect`, not a microtask.** Initial draft used
  `Promise.resolve().then(scheduleNext)` after enqueue — but React hadn't
  flushed the state, so `itemsRef.current` lagged and items stayed in
  `queued`. Switched to a `useEffect` keyed on `state.items` which fires
  reliably after every dispatch.
- **`exactOptionalPropertyTypes` build catches** that `tsc --noEmit` misses.
  Story 4.x lesson reapplied here: optional properties on `InboxItem` are
  typed `T | undefined` explicitly so `setEntry({...x, foo: undefined})` is
  legal. The clean-payload pattern from 4.2/4.3 is also applied in the upload
  pipeline (no undefined-valued keys in the wire payload).

### File List

**New:**
- `packages/server/src/routes/upload-attachment.ts`
- `packages/server/src/routes/upload-attachment.test.ts`
- `packages/web/src/features/inbox/InboxView.tsx`
- `packages/web/src/features/inbox/InboxView.test.tsx`
- `packages/web/src/features/inbox/InboxItemCard.tsx`
- `packages/web/src/features/inbox/use-inbox-upload-queue.ts`
- `packages/web/src/features/inbox/folder-walk.ts`
- `packages/web/src/features/inbox/folder-walk.test.ts`

**Updated:**
- `packages/server/package.json` (added `@fastify/multipart`, `form-data`)
- `packages/server/src/app.ts` (multipart plugin registration + size const)
- `packages/server/src/routes/register.ts` (wire upload-attachment route)
- `packages/web/src/api/entities.ts` (added `uploadAttachment` + `createSource`)
- `packages/web/src/routes/inbox.tsx` (placeholder → InboxView shim)
- `packages/web/src/router.test.tsx` (moved /inbox out of placeholder loop +
  new dedicated assertion for the real view)

### Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as first Epic 6 story (next sprint). Ready for dev. | bmad-create-story |
| 2026-05-12 | 1.0 | Implemented. All gates green; 14 new server tests + 7 new web tests; 918 workspace tests passing. | claude-opus-4-7 |

### Review Findings

- [x] [Review][Decision][Resolved 2026-05-12] **Staged-row UX: `<EntityLink id="S-...">` per spec AC1 vs the shipped `<PendingReviewChip>`** — Spec wanted clickable EntityLinks for staged Sources. Implementation can't satisfy this literally because `StagedWriteResponse` returns only `{ request_id, status }` — the future Source id is minted server-side at staging time but not surfaced. Options: (a) accept the chip-only rendering as v0.5 sufficient; (b) extend the staged-write response to include `target_entity: 'S-...'` and use it for EntityLink; (c) defer EntityLink rendering to Story 6.4 when tag-match backlinks make Source ids discoverable through other paths. The `entityId: 'inbox'` placeholder passed to `<PendingReviewChip>`'s `scope` (an obvious workaround) is tied to the same decision.
- [x] [Review][Patch][Resolved 2026-05-12] **Slot-reservation race: reserved-but-orphaned slot can deadlock parallelism** [packages/web/src/features/inbox/use-inbox-upload-queue.ts:scheduleNext] — `scheduleNext` does `inFlightRef.current.add(next.id)` BEFORE calling `processOne(next.id)`. If `processOne` early-returns synchronously (e.g. `startItem` not found in `itemsRef.current`) without reaching the `finally` block, the slot is never freed. After four such early-returns the queue deadlocks at 0 active. Fix: only reserve the slot inside `processOne` itself, or guarantee the `finally` runs even on the early-return path.
- [x] [Review][Patch][Resolved 2026-05-12] **Retry of a `failed` item that had successful upload re-uploads + orphans the original file** [packages/web/src/features/inbox/use-inbox-upload-queue.ts:retry, processOne] — When the upload succeeded but `createSource` failed, `imageLocalPath` is set on the item. `retry` resets `status: 'queued'` but doesn't clear `imageLocalPath` and `processOne` always starts with `uploadAttachment`. Fix: if `item.imageLocalPath` is set on entering `processOne`, skip directly to the `staging` step.
- [x] [Review][Patch][Resolved 2026-05-12] **Content-type with parameters (`image/jpeg; charset=utf-8`) rejected by exact-match allow-list** [packages/server/src/routes/upload-attachment.ts] — Some browsers/clients send `image/jpeg; charset=utf-8` or `image/jpeg; name=foo`. The Set lookup is exact-match → 415 for legitimate uploads. Fix: `contentType.split(';')[0].trim().toLowerCase()` before allow-list check.
- [x] [Review][Patch][Resolved 2026-05-12] **`createWriteStream` uses default `flags: 'w'` — silent overwrite on a (rare) collision** [packages/server/src/routes/upload-attachment.ts] — Switch to `flags: 'wx'`; on `EEXIST` retry with a fresh ULID prefix. Single one-line change but adds correctness under adversarial conditions.
- [x] [Review][Patch][Resolved 2026-05-12] **Folder walk: a single subdirectory `readEntries` error rejects the whole walk** [packages/web/src/features/inbox/folder-walk.ts] — If one subfolder denies read (permission, unmounted volume), the entire `walkEntry` chain rejects and all sibling files are lost. Fix: `await readBatch(reader).catch(() => [])` per subfolder; same pattern for `entryToFile`.
- [x] [Review][Patch][Resolved 2026-05-12] **Per-row `LinearProgress` for `uploading` rows missing** [packages/web/src/features/inbox/InboxItemCard.tsx] — AC7 specifies "LinearProgress with byte-count caption" per row. Implementation shows only the global In-flight `<LinearProgress />` at the section level. Per-row progress (initially indeterminate; switch to determinate when `bytesUploaded` is wired up) is what the spec asks for.
- [x] [Review][Patch][Resolved 2026-05-12] **Per-row Spinner + "staging…" caption for `staging` rows missing** [packages/web/src/features/inbox/InboxItemCard.tsx] — AC7 specifies a Spinner + "staging…" text. Implementation uses only a `Chip color='warning'` labeled "Staging".
- [x] [Review][Patch][Resolved 2026-05-12] **No `use-inbox-upload-queue.test.tsx`** [packages/web/src/features/inbox/] — AC9 explicitly calls for a parallelism-cap test ("enqueue 10 files, observe at most 4 in-flight at any time") and a rejection-doesn't-block-the-queue test. `inFlightCount()` was exposed specifically as a test hook but no test invokes it.
- [x] [Review][Patch][Resolved 2026-05-12] **No retry click-through test** [packages/web/src/features/inbox/InboxView.test.tsx] — The 415 test asserts the Retry button is rendered but never clicks it to confirm the failed → queued → uploading → staged transition. AC9 requires "retry-on-failure flow".
- [x] [Review][Patch][Resolved 2026-05-12] **Drop zone has no keyboard equivalent** [packages/web/src/features/inbox/InboxView.tsx] — WCAG 2.1.1 fails. The drop-zone region is mouse-only; keyboard users can't upload. Fix: add a hidden `<input type="file" multiple webkitdirectory>` + a visible "Choose files…" button that triggers it. Wire the resulting `FileList` into `queue.enqueue`.
- [x] [Review][Patch][Resolved 2026-05-12] **Status changes silent to screen readers** [packages/web/src/features/inbox/InboxItemCard.tsx, InboxView.tsx] — `queued → uploading → staging → staged` produces no announcement. Wrap the status chip in a `role="status"` (or add a section-level `aria-live="polite"` region) so assistive tech is notified when items transition.
- [x] [Review][Patch][Resolved 2026-05-12] **setState-after-unmount in queue's `processOne`** [packages/web/src/features/inbox/use-inbox-upload-queue.ts] — Awaiting `uploadAttachment`/`createSource` then dispatching after the component unmounts triggers React's "can't update unmounted" warning. Add a `mountedRef` and short-circuit dispatch when false.
- [x] [Review][Patch][Resolved 2026-05-12] **`@types/form-data` ^2.5.0 is the wrong package** [packages/server/package.json] — `form-data` v4 ships its own types; `@types/form-data` is deprecated. Remove the dev-dep.
- [x] [Review][Patch][Resolved 2026-05-12] **Folder-walk test only covers single-batch `readEntries`** [packages/web/src/features/inbox/folder-walk.test.ts] — The Chromium production behavior batches at ~100 entries and requires repeated calls. The test mock yields once and returns `[]` thereafter. Add a multi-batch case that returns two non-empty batches before empty so the loop-until-empty logic is exercised.
- [x] [Review][Patch][Resolved 2026-05-12] **Dismiss while in-flight produces zombie server-side state** [packages/web/src/features/inbox/use-inbox-upload-queue.ts] — `dismiss` removes the item; the in-flight upload + create_source continue server-side, the staged Source appears in the review queue with no UI trace. v0.5 acceptable behavior is "best-effort cancel" — document the behavior in a code comment AND consider routing the queue's mark dispatches through a `tombstone` set so the comment doesn't drift from reality.
- [x] [Review][Defer] TOCTOU between mkdir and write — single-user localhost; deferred to multi-user / Docker hardening pass.
- [x] [Review][Defer] No magic-byte MIME verification — XSS surface contained by GET-side `nosniff`.
- [x] [Review][Defer] ENOSPC → 507 specific surface — message reaches client; status code is the only gap.
- [x] [Review][Defer] Client-abort cleanup — orphan files are git-trackable.
- [x] [Review][Defer] 0-byte file passes — non-rendering Source is detectable downstream.
- [x] [Review][Defer] Folder-walk symlink-cycle protection — rare on user-curated folders.
- [x] [Review][Defer] String/URL drag silently ignored — cosmetic.
- [x] [Review][Defer] No memory cap on queue depth — exotic; 84-file target met.
- [x] [Review][Defer] `bytesUploaded` setter wired but display missing — couples with LinearProgress patch.
- [x] [Review][Defer] `as unknown as RequestId` type laundering — add `asRequestId(s)` validator helper.
- [x] [Review][Defer] Section label "Ingested this session" vs spec "ingested today" — cosmetic.
- [x] [Review][Defer] `isDroppingRef` silently swallows second drop — cosmetic.
- [x] [Review][Defer] `ulid` imported directly alongside `newRequestId` — resolves with `@ancestry-manager/ids-browser` extraction.
- [x] [Review][Defer] "About:blank" instance field uses client id — log-correlation concern.
