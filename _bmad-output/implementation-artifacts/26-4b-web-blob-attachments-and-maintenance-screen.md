# Story 26.4b: Web side of the blob store — id-based attachment URLs, upload flows, upload badge, maintenance screen

Status: done

<!-- Created 2026-12-24 by bmad-create-story. Epic 26. Split from 26.4 by the owner (2026-12-24). Contract: docs/design/blob-storage-spec.md §4 (as built), ADR-P1 c, d, h. Builds on 26.3 (cache, outbox, /api/health, UploadQueueChip) and 26.4 (record v2, serve_attachment for blob records, audit/GC in core). Survey of every web call site and upload flow done read-only before writing (two parallel surveys). -->

## Story

As the owner using the web app,
I want every screen to open attachments by id, every upload dialog to work when files go to the blob store, a badge on files still waiting to upload, and a screen to review and clean up unused stored files,
so that files kept in the blob store show and upload everywhere, and I can manage the store without the command line.

## Context

- **26.4 made the server ready.** `GET /api/serve_attachment/:id` serves every Attachment record (v1, `storage: git` via the existing path checks, `storage: blob` from the store; ETag, 304, nosniff, `inline`). Gallery, albums/photos and tree responses already carry `attachment_id` and `storage`, and never drop an item without `local_path`. `get_entity` returns the raw frontmatter.
- **The web is not ready.** It builds `/api/attachment?path=<local_path>` (`getAttachmentUrl`, `packages/web/src/api/entities.ts:77`) in ≈18 places and shows an image **only when `local_path` is present**, so blob records show an icon, an empty tile, a misleading "No back scanned yet", or (PDF viewer) a Skeleton forever. Web types still say `local_path: string` (required) and have no `storage`.
- **Upload dialogs break with a store.** Uploads answer `storage: 'blob'` and no `local_path`:
  - `GalleryUploadModal.tsx:92` `up.local_path.slice(...)` throws when "as portrait" is ticked;
  - `PhotoUploadModal.tsx:155,160` `imagePath.split` throws when "primary" is ticked (that flow is filename-portrait based: `attach_portrait_to_person` accepts only a file under `attachments/img/`);
  - `SourceUploadModal.tsx:312,334,357-361`, `ArtifactUploadModal.tsx:170,297,316`: `imagePathRef` becomes `undefined` (not `null`), so `!== null` checks pass and `undefined` paths are sent (dropped by JSON) — works by accident;
  - the **inbox** (`features/inbox/use-inbox-upload-queue.ts:208`) sends `create_source({ image_local_path: undefined })`: a Source stub with **no file and no link** — the file is lost to the user (only an orphan blob remains).
- **No per-attachment upload state exists.** `/api/health` reports outbox totals only. `CachedBlobStore.listQueued()` lists queued sha256s (s3 driver only; the local driver has no outbox).
- **No HTTP surface exists for audit/GC.** Core has `auditBlobs`, `findUnreferencedBlobs`, `deleteUnreferencedBlobs`; MCP has the two read-only tools; the CLI `blobs:gc --delete --yes` refuses while the server runs (it takes `server.lock`) and checks the clone is level with its upstream.
- **No store configured:** uploads stay v1 under `attachments/`, records have `local_path`; every screen must look and behave as today.

## Scope

In: id-based URLs for Attachment records; web types; gates; every upload dialog incl. the inbox; portrait for blob images; the per-attachment badge; the maintenance screen with human-only HTTP routes; docs.
Out (unchanged): Range/206 and signed-URL redirects (26.5); legacy path-based files keep `?path=` until 26.7 — Source `image_local_path`, person `portrait_attachment_id` **filenames** (`attachments/img/<name>`), artifact legacy `attachment_id` filenames; duplicate *redirection* (15-5's `redirect_attachment`) — duplicates are shown read-only; MCP surfaces (unchanged: no delete, no verify).

## Acceptance Criteria

1. **One URL rule for attachment bytes.** A web helper (e.g. `attachmentFileUrl(ref)` in `api/entities.ts`) returns `getServeAttachmentUrl(attachment_id)` whenever an Attachment id is known, and `getAttachmentUrl(path)` only for the legacy path cases listed in Scope. Every call site in the table below uses it. `getAttachmentUrl`'s doc comment no longer claims Range support (neither route has it; 26.5).
2. **Web types match the server.** `storage?: 'blob' | 'git'` and optional `local_path` on `AttachmentFrontmatter` (`features/attachments/types.ts`), `GalleryItem` (`api/entities.ts:~1286`), `ImageRef` (`api/photos.ts:12`), `UploadAttachmentResponse` (`api/entities.ts:~823`), `CreateAttachmentArgs` (`api/entities.ts:~880`, plus `storage?`); `TreePerson.portrait_attachment_id?` (`features/tree/model.ts`). TypeScript then flags every unsafe `local_path` use; none are silenced with `!`.
3. **Gates use the id, not the path.** Every "show the image only if `local_path`" condition (table C below) becomes "kind is img (or doc for PDF) and an id is known". A blob image renders in: person gallery tiles, fact media, source scans (filmstrip, annotator, "Full size"), evidence image, media viewer (incl. the transcription side-by-side), attachment slot (thumbnail and link), PDF viewer, album covers and photo tiles, photo stage (front and back; "No back scanned yet" only when there is no back), person photos, tree avatar (`portrait_attachment_id` → id URL; legacy filename → path URL; else initials).
4. **Portraits work for blob images.**
   - The person header (`EnrichedIdentityHeader.tsx:166`) shows, in this order (same precedence as `tree/derive.ts`): the legacy `portrait_attachment_id` filename (path URL); else the first `attachments[]` entry with role `portrait` (id URL); else initials.
   - "Use as profile photo" (`GalleryTab.tsx:502,507`) and the upload dialogs' "as portrait" / "primary" options set the portrait **by role** for blob images (`update_person_attachments`, role `portrait`, direct like today's gallery edits) instead of the filename-based `attach_portrait_to_person`, which keeps working for git images. The gallery's `is_portrait` (server `person-gallery.ts:~161`) also marks a role-`portrait` blob item when there is no legacy filename portrait.
5. **Upload dialogs work with and without a store.** Gallery, Photo (portrait), Source and Artifact upload dialogs and `api/photos.ts` `uploadImage` read `storage` from the upload response; pass `storage` (and `local_path` only when present) to `create_attachment`; never call string methods on a missing `local_path`; never send `image_local_path` for a blob upload. With no store, the requests they send are byte-for-byte as today (tests pin this).
6. **The inbox keeps the file.** When the upload answers `storage: 'blob'`, the inbox stages, in one `_batch_id`: `create_attachment` (fields from the upload), `create_source` with a client-minted `source_id` (+ `exif`, tags as today), and `attach_to_entity` (`target_entity` = that source, role from `SourceUploadModal`'s `ROLE_FOR_SOURCE` by kind — `primary_scan` for images and PDFs; allowed Source roles are in `server/src/operations/attach-to-entity.ts` `ROLES_BY_TARGET_TYPE`). Bulk-approve ordering puts `create_source` before `attach_to_entity` (add it to `OPERATION_PRIORITY` in `server/src/operations/bulk-approve.ts:117` with the other creates; keep `create_attachment` first). The inbox card links the Source and approves or rejects **the whole batch** (one chip or button pair for the three writes); bulk tagging (`update_staged_payload`, `create_source` only) keeps working; the caption shows the original filename instead of `→ <local_path>`. Retry skips the upload when it already succeeded. With no store (`storage: 'git'`) the inbox does exactly what it does today.
7. **Per-attachment "waiting to upload" badge.**
   - Server: `GET /api/blob_queue` → `{ configured: boolean, queued: Array<{ sha256, size, since }> }` from `ctx.blobCache.listQueued()` (empty when there is no cache or no store). Gallery items and `ImageRef` gain `sha256` (the frontmatter is already read there); `AttachmentFrontmatter` already has it.
   - Web: a `useQueuedBlobs()` hook polls it with the same cadence as `UploadQueueChip` (5 s while the health outbox has pending items, otherwise only when health says pending > 0 — no polling at all with no cache), shares the `['health']` signal, and exposes a `Set<sha256>`. A small "Waiting to upload" badge (icon + tooltip, accessible label) shows on gallery tiles, attachment slots, album/photo tiles, fact media and the inbox card while the file's sha256 is queued. The badge never shows with no store or with the local driver. `get_entity` caching (`staleTime: Infinity`) is untouched.
8. **Maintenance screen.** A new page `/maintenance` ("Storage maintenance"), linked from the user menu's Data group (`shell/RootlineShell.tsx` `MENU_GROUPS`), built like `features/quality/QualityPage.tsx`:
   - **No store configured:** a short explanation ("Files are kept in git; there is nothing to clean up") and nothing else.
   - **Audit:** totals, missing blobs (attachment id links), size mismatches, invalid records, shared blobs (read-only groups with the attachment ids), queued uploads count. A "Re-run" button. No verify (CLI only).
   - **Unused files:** deletable (past the grace period), within the grace period (incl. "recently used"), unknown age; each with size and stored date; total reclaimable size; grace period shown (7 days).
   - **Delete:** "Delete N unused files…" opens a confirm dialog listing the files (sha256 prefix, size), the total size, a required checkbox ("I understand these files will be permanently deleted from the blob store"), and the git-history note pattern of `DeleteSmartGroupConfirm.tsx`. Errors render with `ProblemDetailsDisplay`. After success: the result (deleted, skipped with reasons, report path linking to the committed report if a viewer exists, else shown as text) and a refreshed list.
9. **Human-only HTTP routes for the screen** (not MCP tools; not in the operation registry):
   - `GET /api/blobs/audit` → `auditBlobs` (no verify);
   - `GET /api/blobs/unreferenced?grace_days=` → `findUnreferencedBlobs` (validated like the MCP tool, 0–3650);
   - `POST /api/blobs/delete_unreferenced` `{ sha256s: string[], confirmed: true }` → `deleteUnreferencedBlobs` with `ctx.identity`, the index and validator; 400 unless `confirmed === true` and every entry is a sha256; 409 problem with a clear message when the clone is not level with its upstream (see AC 10);
   - all three: the Story 11.4 loopback rule applies, plus the settings routes' guards (`routes/settings-mcp.ts:23-41`: Host must be local, POST requires `application/json`) so a web page can't trigger a delete; with no store → a clear 400/404 problem ("no blob store is configured");
   - the MCP tool list stays 52 (asserted), and no MCP tool can reach these routes.
10. **Deleting while the server runs is safe.**
    - The whole delete runs inside `withRepoWriteLock(dataRepoRoot, 'blob-gc', …)` (the report's `withTransaction` re-enters it), so no staging, approve or commit can interleave.
    - Uploads to the store and GC exclude each other: an in-process gate (e.g. `ctx.blobGcGate`, a small async read/write lock) — the blob branch of `storeToBlobStore` holds it shared from just before `store.put` until `recordBlobUpload` has written the ledger; the delete holds it exclusively for the re-check and the deletes. (Closes the race where a deduplicating re-upload of an old orphan lands between the re-check and the delete.)
    - The upstream check of decision 2 (26.4 review) applies here too: move `assertLevelWithUpstream` from `scripts/blobs/store-cli.ts` into core (returning `{ level: true } | { level: false; ahead; behind; upstream } | { upstream: null }`, never printing) and use it from the CLI and the route; no upstream → allowed, and the screen says it assumes this is the only clone.
    - The CLI keeps refusing while the server runs (unchanged).
11. **No store configured:** every screen renders and behaves as today; no new requests (the queue hook never calls `/api/blob_queue` when health says there is no store or no outbox); the maintenance page shows the explanation only.
12. **Docs:** `docs/operating/blob-store.md` ("Uploads with a store configured": remove "for testing only"; new "Maintenance screen" section; badge); spec §4 as-built (web URLs, inbox flow, routes, gate); `docs/operating/mcp-over-http.md` unchanged unless behaviour changed.
13. **No regressions:** full suite green (`--maxWorkers=4`), typecheck, lint on changed files; a real boot with a local store: upload in the inbox → Source with linked attachment after approve → image shows in source view, gallery and media viewer via `/api/serve_attachment/`; maintenance screen lists an orphan and deletes it after confirmation; with no store, the same screens unchanged.

### Call sites (from the survey; line numbers at commit ea35f6a)

| Place | Today | Change |
|---|---|---|
| `features/tree/parts.tsx:41` `PersonAvatar` | `p.portrait` path | `portrait_attachment_id` → id URL; else legacy path; else initials |
| `features/person/GalleryTab.tsx:336` tile | `localPath` | id URL (`attachmentId` is already passed) |
| `GalleryTab.tsx:201-202` legacy portrait | `legacy_portrait.local_path` | keep path (legacy filename) |
| `GalleryTab.tsx:502,507` "Use as profile photo" | needs `local_path` | AC 4 |
| `features/person/EnrichedIdentityHeader.tsx:166` | filename | AC 4 precedence |
| `features/person/FactMedia.tsx:50,70` | `fm.local_path` | id URL; gate on kind |
| `features/source/use-evidence-image.ts:66-67` | candidate `local_path` | id URL; gate on kind |
| `use-evidence-image.ts:88` | `image_local_path` | keep path (legacy) |
| `features/source/source-scans.ts:53,144` | `img.local_path` | id URL; legacy de-dup (`legacy.localPath === img.local_path`, l.47/65) only for git records |
| `source-scans.ts:163` | `image_local_path` | keep path (legacy) |
| `features/artifact/ArtifactView.tsx:261` | legacy filename | keep path |
| `features/artifact/CustodyChainTimeline.tsx:44,71` | Source `image_local_path` | keep path; optional fallback to the Source's first image attachment by id (do it if cheap; note it) |
| `features/attachments/MediaViewerDialog.tsx:136,139` | `fm.local_path` | id URL; gate on kind |
| `features/attachments/AttachmentSlot.tsx:116,118,171` | `fm.local_path` (img and link) | id URL |
| `features/attachments/AttachmentPDFViewer.tsx:45-46,57` | path or Skeleton forever | id URL once detail loaded; error state instead of an endless Skeleton |
| `PDFViewer.tsx:27,79`, `use-attachment-detail.ts:10-15,34` | comments | update comments |
| `features/albums/AlbumsPage.tsx:97-98,475-476` | `local_path` | id URL |
| `features/photos/PhotoStage.tsx:33-36,72,131` | `local_path` | id URL; back present = `photo.back` exists |
| `features/photos/PersonPhotos.tsx:25-26` | `local_path` | id URL |

Already id-based (leave): `AudioPlayer.tsx:54`, `VideoPlayer.tsx:54`, `getAttachmentTextContent` (`api/entities.ts:132`), doc thumbnails (`getAttachmentThumbnailUrl`). Fixed indirectly through `source-scans`/`use-evidence-image`: `SourceView.tsx:372,491,527`, `ScanFilmstrip.tsx:81`, `EvidencePeek.tsx:280`, `RegionAnnotator.tsx:77` (its "external" check `!imageUrl.startsWith('/api/')` still holds).

## Tasks / Subtasks

- [x] T1 Types and URL helper (AC 1, 2)
  - [x] Update the web types listed in AC 2; add `attachmentFileUrl`; fix `getAttachmentUrl`'s comment.
  - [x] `pnpm -r typecheck` and fix every error properly.
- [x] T2 Call sites and gates (AC 3)
  - [x] Every row of the call-site table; gates on kind + id; `AttachmentPDFViewer` error state.
  - [x] Tests: for each component family a blob record (no `local_path`) renders the image with `/api/serve_attachment/<id>`; a v1 record still renders; legacy filename cases still use `?path=`.
- [x] T3 Portraits (AC 4)
  - [x] Header precedence; "Use as profile photo" by role for blob; server `is_portrait` for role-`portrait` blob items.
  - [x] Tests: header with legacy filename / role portrait / none; gallery action sends `update_person_attachments` for blob, `attach_portrait_to_person` for git.
- [x] T4 Upload dialogs (AC 5)
  - [x] Gallery, Photo, Source, Artifact modals and `uploadImage`.
  - [x] Tests: each with a blob response (no crash, `storage` passed, no `image_local_path`) and a git response (requests unchanged — compare the exact bodies).
- [x] T5 Inbox (AC 6)
  - [x] Blob branch: three staged writes in one batch; card approves/rejects the batch; caption; retry.
  - [x] Server: `create_source` in `OPERATION_PRIORITY` (after `create_attachment`, before `attach_to_entity`); test in `bulk-approve` tests that a batch `[attach, source, attachment]` applies in the right order.
  - [x] Tests: `use-inbox-upload-queue.test.tsx` blob and git branches; `InboxView.test.tsx`; a server integration test: upload (blob) → the three writes in one batch → bulk approve → Source has the attachment in `attachments[]`, record v2.
- [x] T6 Badge (AC 7)
  - [x] `GET /api/blob_queue` (+ route test with a cached store whose remote is offline); `sha256` on gallery items and `ImageRef`.
  - [x] `useQueuedBlobs` + badge component; mount in the listed places.
  - [x] Tests: badge shown for a queued sha256, hidden otherwise, hidden with no store; polling stops when nothing is pending.
- [x] T7 Core upstream check and upload/GC gate (AC 10)
  - [x] Move the upstream check into core (pure result), CLI uses it (its tests stay green).
  - [x] The gate on `ServerContext`; shared in the upload's blob branch, exclusive in the delete route.
  - [x] Tests: delete waits for an in-flight upload's put+ledger (hold the shared side, assert the delete has not run, release, assert the re-check saw the ledger); write lock held during delete (a concurrent staged write waits).
- [x] T8 Routes (AC 9)
  - [x] Three routes with guards; register in `routes/register.ts`.
  - [x] Tests (Fastify inject, real repo, real local store): audit and unreferenced shapes; delete refuses without `confirmed: true`, with a non-JSON content type, with a foreign Host, when behind upstream (409), with no store; deletes and commits the report; MCP tool list still 52 and contains no delete tool.
- [x] T9 Maintenance page (AC 8)
  - [x] `api/blob-maintenance.ts`, route in `router.tsx` + `routes/maintenance.tsx`, menu entry, page, confirm dialog.
  - [x] Tests: no store explanation; lists; the Delete button is disabled until the checkbox is ticked; success shows the result and refetches; a problem renders.
- [x] T10 Docs (AC 12) and verification (AC 13)
  - [x] Docs as listed.
  - [x] Full suite, typecheck, lint; real boot with a local store (and a no-store run of the same screens); mutation checks on: the id URL rule, the inbox batch, the badge set, the delete confirmation, the gate.

### Review Findings

Code review 2026-12-24 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 1 decision-needed (resolved → patch), 24 patch, 4 deferred, 9 dismissed.

- [x] [Review][Patch] (Decision → owner chose 1) Setting a role-`portrait` entry on a person (update_person_attachments role portrait, attach_to_entity role portrait) also clears the legacy `portrait_attachment_id` in the same commit (the old file stays in git until 26.7); the gallery no longer disables the button [server operations update-person-attachments.ts, attach-to-entity.ts; GalleryTab.tsx]
- [x] [Review][Patch] Delete dialog: the "I understand" checkbox stays ticked after a successful delete (next open is pre-confirmed); and the file list can change under an open dialog — reset on every open and confirm a snapshot taken when it opened [packages/web/src/features/maintenance/DeleteUnusedFilesDialog.tsx:27; MaintenancePage.tsx:56]
- [x] [Review][Patch] Maintenance routes reachable through a same-machine reverse proxy (tailscale serve, cloudflared, Caddy: loopback IP + allowed Host) and no Origin check — refuse requests carrying forwarding headers (`forwarded`, `x-forwarded-for`, `x-real-ip`) and a cross-site `sec-fetch-site` / foreign `origin` [packages/server/src/routes/blob-maintenance.ts:45]
- [x] [Review][Patch] Upstream check fails open: `@{u}` failing (detached HEAD, untracked branch) is "no upstream" even when remotes exist — refuse unless there are no remotes at all; derive the remote with `%(upstream:remotename)` (remote `.` = local, names with `/`); fetch with a timeout (hung ssh prompt → "Deleting…" forever); a `rev-list` failure is a clear refusal, not a raw 500 [packages/core/src/git/upstream.ts; packages/core/src/git/exec.ts]
- [x] [Review][Patch] The level check runs before the lock; a commit can land in between — re-run the local ahead/behind count inside the lock (no second fetch) [packages/server/src/routes/blob-maintenance.ts:97]
- [x] [Review][Patch] "Ahead" after the clean-up's own report commit (or any local edit) blocks the next delete with no hint — say "push your local commits (including earlier clean-up reports)" [packages/core/src/git/upstream.ts notLevelMessage]
- [x] [Review][Patch] Lock ordering: the delete holds the repo write lock while waiting (unbounded) for in-flight uploads, so a long upload makes every staging/approve fail busy — take the gate first (bounded wait, 30 s → 503 busy "uploads in progress"), then the write lock; document that the gated section must never take the repo lock [packages/server/src/routes/blob-maintenance.ts:109; attachments/blob-gc-gate.ts]
- [x] [Review][Patch] More than 10,000 deletable blobs can never be deleted from the screen (server cap, client sends all) — send in chunks of the cap [packages/web/src/features/maintenance/MaintenancePage.tsx:169]
- [x] [Review][Patch] "Assumes this is the only copy" is said only after deleting — the unused-files response carries the upstream (local lookup, no fetch) and the dialog says which copy/upstream it checks, or that there is none [blob-maintenance.ts; MaintenancePage.tsx; DeleteUnusedFilesDialog.tsx]
- [x] [Review][Patch] Inbox/portrait retries are not idempotent: `create_attachment` and `attach_to_entity` get a fresh request id per attempt — mint each step's request id once and reuse it (the server replays identical staged calls); the portrait dialog's direct steps skip a step whose effect already exists [packages/web/src/features/inbox/use-inbox-upload-queue.ts; person/modals/PhotoUploadModal.tsx]
- [x] [Review][Patch] Dismissing an inbox blob item after some steps staged leaves orphan proposals — reject the staged ones (best effort) [use-inbox-upload-queue.ts]
- [x] [Review][Patch] InboxBatchReview: `skipped_terminal` counts as a failure (never resolves); buttons stay live after success without `onDismiss`; only staged-write caches are invalidated — treat already-resolved as done, show a done state, invalidate source/attachment caches too [packages/web/src/features/inbox/InboxBatchReview.tsx]
- [x] [Review][Patch] Portrait dialog: a blob upload without "primary" is never saved (no record, blob orphaned) though the button says "Save to gallery" — create the record and add it to the person (role `other`) [PhotoUploadModal.tsx:170]
- [x] [Review][Patch] Gallery upload "as profile photo" adds a second role-`portrait` entry without demoting the old one [packages/web/src/features/person/GalleryUploadModal.tsx:81]
- [x] [Review][Patch] Several role-`portrait` entries: the server marks all of them `is_portrait` (each hides "Use as profile photo") while header/tree use the first — mark only the first [packages/server/src/routes/person-gallery.ts:161]
- [x] [Review][Patch] Header vs tree precedence: the header uses a legacy basename the server rejects (`SAFE_BASENAME`) — mirror the tree's check [packages/web/src/features/person/EnrichedIdentityHeader.tsx:167]
- [x] [Review][Patch] `hasLegacyPortrait` comes from `legacy_portrait`, which the server omits when the legacy file matches a record — use the person's `portrait_attachment_id` [packages/web/src/features/person/GalleryTab.tsx:277]
- [x] [Review][Patch] Id-based images have no `onError` fallback (store offline + not cached = 503, malformed record): broken-image icon instead of the icon/file row [AttachmentSlot.tsx; FactMedia.tsx; MediaViewerDialog.tsx; GalleryTab.tsx Tile]
- [x] [Review][Patch] Badge only on image rows of AttachmentSlot — show it on every row kind (AC 7) [packages/web/src/features/attachments/AttachmentSlot.tsx]
- [x] [Review][Patch] AC 1 "one URL rule": call sites use `getServeAttachmentUrl` directly and `imageRefUrl` separately — route them through `attachmentFileUrl` (imageRefUrl delegates) [web call sites]
- [x] [Review][Patch] AC 2: a new `local_path!`; and `createAttachmentFieldsFromUpload` sends `{ local_path: undefined }` for a git upload without a path — fail clearly instead [use-inbox-upload-queue.ts:297; api/entities.ts]
- [x] [Review][Patch] Tests the tasks promised: blob renders for MediaViewerDialog, AlbumsPage, PersonPhotos, AttachmentPDFViewer (no endless Skeleton); `uploadImage` blob/git bodies; Gallery/Photo git bodies unchanged; polling stops when pending drops to 0; the real upload path waits on the gate (hold exclusive, upload blocks); a staged write waits behind a running delete; non-loopback IP and forwarded headers refused; upstream fetch failure / remotes-but-no-upstream refused [web and server tests]
- [x] [Review][Patch] Bulk-approve order: unit coverage of `create_source` between `create_attachment` and `attach_to_entity` next to the 13.6 sentinel (the integration test stays) [packages/server/src/operations/bulk-approve.13-6.test.ts]
- [x] [Review][Patch] Docs/story: Dev Agent Record claims (T2/T4/T5/T6/T7 tests) corrected to what exists after these fixes; operating guide notes the proxy rule and the push-before-clean-up rule [story; docs/operating/blob-store.md]
- [x] [Review][Defer] AC 13 click-through in a real browser not done (component tests + HTTP-level real boot only) — deferred: owner to click through, or run with the Chrome tools on request
- [x] [Review][Defer] The portrait dialog's "Save to gallery" for a git upload (no store) also never created a record — pre-existing (Story 12.7); kept as is so no-store behaviour is unchanged
- [x] [Review][Defer] Badge appears up to 30 s late after an upload (health polled every 30 s when idle); blobs parked in `blob-outbox/failed/` get no badge (they never upload; the header chip reports them) — deferred
- [x] [Review][Defer] Hosted deployments (Docker + Vercel FE, Epic 27/28) will reach the maintenance routes through a proxy, which they now refuse — revisit with auth (ADR-P4)

## Dev Notes

### Guardrails

- The web never imports core at runtime; all data comes over HTTP (`api/*` modules; `apiGet`/`apiPost` from `api/client.ts`; `api/no-direct-fetch.test.ts` forbids `fetch(` elsewhere).
- Legacy path files are not Attachment records: never invent an id for them; keep `?path=`.
- No store ⇒ no behaviour change: requests from upload dialogs and the inbox are byte-identical (pin with tests), no new polling.
- Deletion stays off MCP (owner, 26.4). The HTTP delete is human-only: loopback (11.4) + local Host + JSON content type + `confirmed: true` + a checkbox in the UI.
- Re-check at the moment of deletion is in core already (`deleteUnreferencedBlobs`); don't pass stale lists as truth — the route only forwards the sha256s the user confirmed.
- Never log sha256 lists at info level; never log secrets or store credentials (unchanged rule).
- `exactOptionalPropertyTypes`: optional fields are `?: T | undefined`.
- No `console.log`. Synthetic data only in tests.

### Current state of the files this story touches (from the surveys)

- **Server responses** already include `attachment_id`, `storage` (gallery, photos, tree) and the full frontmatter (`get_entity`). `photos/read.ts` `image()` returns `{ attachment_id }` alone when a record can't be read — the web must show a broken-image state, not crash.
- **`serve_attachment`** (`server/src/routes/serve-attachment.ts`): git records go through `executeAttachment` (same checks as `?path=`: `attachments/` prefix, extension allowlist — `.tif`/`.heif` give 415 on both routes), blob records through `serveBlob`. ETag differs (`"mtime-size"` vs `"<sha256>"`), so switching URLs causes one refetch. Content type: record MIME if allowlisted (else extension for git, octet-stream for blob). Filename in `Content-Disposition`: stored basename (git) vs `original_filename` (blob). No Range on either route (26.5).
- **Upload dialogs:** `SourceUploadModal.tsx:280-400` is the record-flow template (upload → `createAttachment` → `createSource({ source_id })` → `attachToEntity`), and it avoids the ordering hazard by not batching `create_source`; with the `OPERATION_PRIORITY` change the inbox can batch all three.
- **Staging from the web:** every `POST /api/<op>` goes through `registerWriteRoute` (`routes/write-route-helper.ts`), staged by default; `direct_execute: true` only on `allowDirect` routes (`create_attachment`, `update_person_attachments`, albums/photos, transcription, `update_source_attachments`, …). `create_source` and `attach_to_entity` are staged only. `attach_to_entity.validateAsync` accepts an attachment staged in the same batch; `apply` needs the target Source applied first.
- **`PendingReviewChip`** (`features/person/PendingReviewChip.tsx`) approves one request; the inbox needs a batch variant (bulk approve/reject by `batch_id` — reuse the review-queue's bulk API helpers).
- **Health/chip:** `routes/health.ts`, `api/health.ts`, `shell/UploadQueueChip.tsx` (`['health']`, 5 s while pending else 30 s, `retry: false`, hidden on error). `ctx.blobCache` exists only for the s3 driver.
- **Write lock:** `core/src/transaction/repo-write-lock.ts` (`withRepoWriteLock` FIFO, re-entrant in the same async context, 30 s timeout → `RepoBusyError` → 503). Uploads take no lock today.
- **Guards to copy:** `routes/settings-mcp.ts:23-41` (Host local + JSON content type), `app.ts:113-131` (11.4 loopback), `routes/perf-stats.ts:25-45`.
- **Confirm dialog patterns:** `features/smart-groups/DeleteSmartGroupConfirm.tsx`, `features/settings/McpSettingsPanel.tsx:211-235`, `review-queue/BulkRejectDialog.tsx`; checkbox styling `GalleryUploadModal.tsx:168`. There is no confirm-with-checkbox component yet — build it in the maintenance feature folder.
- **Navigation:** routes only in `packages/web/src/router.tsx` (`ROUTES`) + thin `src/routes/*.tsx`; user menu `MENU_GROUPS` (`shell/RootlineShell.tsx:35-58`).

### Code to reuse

- `getServeAttachmentUrl`, `getAttachmentThumbnailUrl` (`api/entities.ts`).
- Core: `auditBlobs`, `findUnreferencedBlobs`, `deleteUnreferencedBlobs` (server imports core from `dist`: rebuild core first).
- `scripts/blobs/store-cli.ts` `assertLevelWithUpstream` → move to core.
- Problem helpers in `server/src/problem-details.ts`; `sendProblem`.

### Testing standards

- Web: Vitest + Testing Library on jsdom, `globals: false`; stub `globalThis.fetch` with `Response` objects carrying `x-request-id`; fresh `QueryClient({ defaultOptions: { queries: { retry: false } } })` (see `shell/UploadQueueChip.test.tsx`). No MSW.
- Server: Fastify `inject`, real temp repos (`makeHarness({ blobStore })`), real local store; a cached store with an offline remote for the queue (see `attachments/blob-audit.test.ts` outbox test).
- Tests to update (survey): `api/entities.test.ts`, `tree/PersonAvatar.test.tsx`, `tree/TreeExplorer.test.tsx`, `person/GalleryTab.test.tsx`, `person/EnrichedIdentityHeader.test.tsx`, `person/EvidencePeek.test.tsx`, `source/use-evidence-image.test.tsx`, `source/source-scans.test.ts`, `source/SourceView.test.tsx`, `source/RegionAnnotator.test.tsx`, `artifact/ArtifactView.attachments.test.tsx`, `artifact/CustodyChainTimeline.test.tsx`, `attachments/AttachmentSlot.test.tsx`, `attachments/AttachmentPDFViewer.test.tsx`, `attachments/PDFViewer.test.tsx`, `attachments/use-attachment-detail.test.tsx`, `attachments/wiring.test.tsx`, `attachments/TranscriptionPane.test.tsx`, `albums/albums.test.tsx`, `person/modals/{Photo,Source,Artifact}UploadModal.test.tsx`, `inbox/use-inbox-upload-queue.test.tsx`, `inbox/InboxView.test.tsx`. Without tests today (add focused ones): `FactMedia`, `MediaViewerDialog`, `PhotoStage`, `PersonPhotos`, `GalleryUploadModal`.
- Full suite with `--maxWorkers=4`; report honestly.

### Previous story intelligence (26.2–26.4)

- Reviews found the real bugs in error paths, races and "what happens when X is missing": decide each missing-field case explicitly (blob with no store, record unreadable, queue endpoint failing → badge hidden, not an error).
- Destructive actions: re-check at the moment of action, hold the right locks for the whole action, and leave a trace even on partial failure (core already commits a report and stops at the first failed delete).
- The 26.4 review decided: grace protects recent use (history + upload ledger); GC refuses unless level with upstream; verify CLI-only.
- Pre-existing lint findings (`context.ts` ×2, `index.ts`, `bulk-reject.ts:34`, `complete-attachment-extraction.ts:23`, `extract-av-metadata.test.ts:23`, `ffprobe-availability.test.ts:37`) are not this story's.

### References

- `_bmad-output/planning-artifacts/epics.md` Story 26.4b (and 15.4/15.5 for the original UI intent: modal with files + total size + checkbox).
- `docs/design/blob-storage-spec.md` §4 (as built), §5 (26.5 serving).
- `_bmad-output/planning-artifacts/architecture.md` ADR-P1 (as built in 26.4).
- `_bmad-output/implementation-artifacts/26-4-blob-write-path-dedup-and-orphan-gc.md` (Dev Agent Record, review fixes).
- `docs/operating/blob-store.md`.

### Owner answers (2026-12-24): all three defaults accepted — inbox record flow only with a store; web delete allowed while the server runs (write lock + upload/GC gate + upstream check); blob portraits by role `portrait`.

### Questions for the owner (defaults in bold; the story is written to the defaults)

1. **Inbox flow:** switch to the record flow (attachment + source + link, one batch) **only when the upload went to the blob store**, keeping today's `image_local_path` flow without a store? (Alternative: always use the record flow, which changes no-store behaviour.) **Default: only with a store.**
2. **Delete from the web while the server runs:** allowed, under the repo write lock, the upload/GC gate and the upstream check? (The CLI keeps requiring a stopped server, because it is a separate process.) **Default: yes.**
3. **Portrait of a blob image:** set by role `portrait` on the person's `attachments[]` (id-based); the legacy filename portrait stays for git images until 26.7. **Default: yes.**

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Owner answers (2026-12-24): inbox record flow only with a store; web delete allowed while the server runs; blob portraits by role `portrait`.
- `isBlobUpload` / `createAttachmentFieldsFromUpload` treat only an explicit `storage: 'blob'` as a blob upload (older-shape responses and `storage: 'git'` keep the git flow), so requests without a store stay byte-identical (tests pin key order).
- The inbox's first draft sent `_batch_id` on the upload, which changed the no-store request; fixed: the blob flow reuses the batch id the server mints.
- The portrait upload dialog never created an Attachment record before (only the filename portrait). For a blob image it now creates the record, attaches it as role `portrait` and demotes other portrait entries, all with `direct_execute` — which needed `attach_to_entity` to accept `direct_execute` from the web (`allowDirect`), like `update_person_attachments` already did.
- (Superseded by the review: owner decision 1) Setting a role-`portrait` entry now clears the legacy filename portrait server-side, so the gallery no longer disables "Use as profile photo".
- Gate test first used a real `upload_attachment` that was refused at sniffing (never reached the gate); rewritten to perform exactly the gated steps (put + ledger).
- `pkill -f` on the test server was refused by the tool guard (it could match the owner's dev server); stopped the test servers by the PID listening on their port instead.
- Pre-existing lint findings in touched files (HEAD versions of the same files show 8): `api/entities.ts` 4× `import()` types, `PDFViewer.tsx` and `PhotoUploadModal.tsx` unknown-rule disables, unused `stagedResponse` in `PhotoUploadModal.test.tsx`.
- Not done (optional in the story): `CustodyChainTimeline` fallback to a Source's first image attachment; it keeps the legacy `image_local_path`.

### Completion Notes List

- **URLs (AC 1–3):** `attachmentFileUrl` (id first, legacy path second) and `imageRefUrl` (albums/photos; null when the record could not be read). Every call site in the table uses them; all image gates check kind + id. `AttachmentPDFViewer` builds its URL once the record is loaded (no endless Skeleton for blob records). Comments updated (`getAttachmentUrl`, `PDFViewer`, `use-attachment-detail`).
- **Types (AC 2):** `storage?` and optional `local_path` on `AttachmentFrontmatter`, `GalleryItem`, `ImageRef`, `UploadAttachmentResponse`, `CreateAttachmentArgs`; `sha256?` on `GalleryItem`/`ImageRef` (server adds it); `TreePerson.portrait_attachment_id?`; `direct_execute?` on `CreateAttachmentArgs`, `AttachToEntityArgs`, `updatePersonAttachments`; `_batch_id?` on `CreateSourceArgs`.
- **Portraits (AC 4):** header and tree precedence = legacy filename, then first role-`portrait` entry (by id). Gallery "Use as profile photo": blob → `update_person_attachments` role `portrait` (+ demote other portrait entries to `other`); git → `attach_portrait_to_person` as before. Gallery upload "as portrait" sets role `portrait`; the filename portrait only for git uploads. Server `is_portrait` already marked role-`portrait` items without a legacy filename.
- **Upload dialogs (AC 5):** Gallery, Photo, Source, Artifact and `uploadImage` handle blob responses; no string ops on a missing `local_path`; no `image_local_path` for blob uploads.
- **Inbox (AC 6):** blob uploads stage `create_attachment` → `create_source` (client `S-` id, exif) → `attach_to_entity` (role from `ROLE_FOR_SOURCE`) in the upload's batch; retry resumes at the failed step without re-uploading; `requestId` stays the create_source request (bulk tagging unchanged); the card shows `InboxBatchReview` (approve/reject all three; partial failures shown). Server `OPERATION_PRIORITY`: `create_source: -1.5` between `create_attachment` (-2) and `attach_to_entity` (-1).
- **Badge (AC 7):** `GET /api/blob_queue` (`registerBlobQueueRoute`, capped at 5000, `truncated` flag); `useQueuedBlobs` fetches it only while `/api/health` reports pending uploads (5 s), `UploadPendingBadge` on gallery tiles (own and from sources), attachment slot image rows, fact media (small), album covers and photo tiles, person photos, inbox cards.
- **Maintenance (AC 8–10):** `/maintenance` page (user menu → Data → Storage maintenance) with audit, unused files (three tables), delete dialog (list, total, required checkbox, problems shown), result banner and refetch; no-store explanation. Routes `GET /api/blobs/audit`, `GET /api/blobs/unreferenced`, `POST /api/blobs/delete_unreferenced` registered in `app.ts` with the exposure's allowed hosts; loopback + Host + JSON guards; 404 without a store; 409 when not level with upstream or the fetch fails. Delete runs in `withRepoWriteLock('blob-gc')` → `BlobGcGate.exclusive`; the upload's put + ledger run in `BlobGcGate.shared` (writer-preferring, one gate per server context). Core `upstreamStatus` / `notLevelMessage` / `UpstreamFetchError` replace the CLI's own check.
- **Docs (AC 12):** operating guide (store no longer "testing only", inbox, portraits, badge, Maintenance screen section); spec §4 as-built (26.4b).
- **Verification (AC 13):**
  - full suite (`--maxWorkers=4`): 366 files passed / 2 skipped; 3082 tests passed / 33 skipped; web 224 files / 1509 tests; typecheck clean; lint clean on changed files apart from the pre-existing findings above;
  - mutations, each caught: id URL rule ignoring the id; inbox `create_source` outside the batch; badge ignoring the queue set; delete without `confirmed`; delete ignoring the gate; Delete enabled without the checkbox; batch order without `create_source`; changed no-store `create_attachment` request;
  - real boot (built server, local store, synthetic temp repo): HTTP upload → `storage: blob` → the inbox's three writes in one batch → bulk approve (out of order) → Source `attachments[]` has the scan, no `image_local_path` → `serve_attachment` returns identical bytes as `image/png` → `/api/blob_queue` empty → audit/unreferenced list an old orphan → delete refused without `confirmed`, then deleted with a committed report → foreign Host 403 → no errors in the log; without a store: health `configured: false`, `blob_queue` `configured: false`, `/api/blobs/audit` 404, upload `storage: git` under `attachments/img/`. The web screens themselves were exercised by component tests, not clicked through in a browser.

- **Review fixes (2026-12-24)** — owner decision: one profile photo — setting a person's role-`portrait` entry (`update_person_attachments`, `attach_to_entity`) demotes other portrait entries and clears the legacy `portrait_attachment_id` in the same commit; gallery `is_portrait` marks only the first portrait entry; header mirrors the server's `SAFE_BASENAME`.
  - Maintenance routes: refuse forwarding headers (`forwarded`, `x-forwarded-for`, `x-forwarded-host`, `x-real-ip`), `sec-fetch-site: cross-site` and a foreign/unparseable `origin`. Delete order: gate exclusive (bounded 30 s → 503 "Uploads in progress", holding nothing) → repo write lock → local ahead/behind re-check → delete. `GET /api/blobs/unreferenced` adds `upstream` (local lookup). Core `upstreamName` / `aheadBehind` / bounded fetch (`git(..., { timeoutMs })`); remotes without a usable upstream (detached HEAD, untracked branch, local upstream) are refused; any check failure is an `UpstreamFetchError`; messages say what to pull/push.
  - Gate: check-and-take is atomic (no yield when free; re-check after each wake) — a race found by the new unit test; bounded exclusive wait; documented rules (no nested `shared`, no repo lock inside the shared section).
  - Web: delete dialog resets its checkbox on every open, confirms a snapshot, shows the upstream note, and deletes in batches of 10,000; inbox steps reuse their request ids on retry and a failed blob item dismissed part-way rejects what it staged (an in-flight one after its step); `InboxBatchReview` counts already-resolved as done, shows a done state and invalidates source/attachment caches; portrait dialog saves a non-primary blob upload to the gallery (record + role `other`) and skips a direct step whose effect already landed; image fallbacks (`onError`) in AttachmentSlot, FactMedia, MediaViewerDialog and gallery tiles; badge on every AttachmentSlot row kind; call sites use `attachmentFileUrl` (overloaded: a string id gives a string; `imageRefUrl` delegates); no `local_path!`; `createAttachmentFieldsFromUpload` throws for a git upload without a path.
  - Tests added: portrait demotion + legacy clearing (attach_to_entity unit, update_person_attachments integration), first-portrait-only, reorder unit (`reorderForChainedFlow` exported for tests), gate unit (writer preference, bounded wait, throwing sections), real upload waits on the gate, staged write waits behind a running delete, proxy/origin/remote refusals, remotes-without-upstream and fetch failure, dialog reopen unticked + upstream note, batching, blob renders (MediaViewerDialog incl. fallback, AttachmentSlot fallback, AttachmentPDFViewer, album tiles, person photos), `uploadImage` blob/git bodies, gallery git body unchanged, polling stops, inbox retry request ids and dismiss rejection, batch review done state, portrait dialog non-primary and lost-response cases. (The earlier record claimed T2/T4/T5/T6/T7 tests that did not all exist; they exist now.)
  - Verification: full suite 369 files passed / 2 skipped; 3107 tests passed / 33 skipped; typecheck clean; lint clean apart from the 7 pre-existing findings; mutations caught: checkbox not reset, forwarded allowed, foreign origin allowed, gate check-and-take not atomic, untracked branch failing open, legacy portrait not cleared, every portrait marked, retry minting new ids; real boot: inbox flow + serve unchanged, forwarded and foreign-origin requests 403, unreferenced reports `upstream`, no errors in the log.

### File List

- `_bmad-output/implementation-artifacts/26-4b-web-blob-attachments-and-maintenance-screen.md`
- `docs/design/blob-storage-spec.md`
- `docs/operating/blob-store.md`
- `packages/core/src/git/index.ts`
- `packages/core/src/git/upstream.ts`
- `packages/server/src/app.ts`
- `packages/server/src/attachments/blob-gc-gate.ts`
- `packages/server/src/operations/bulk-approve.ts`
- `packages/server/src/photos/read.ts`
- `packages/server/src/routes/attach-to-entity.ts`
- `packages/server/src/routes/blob-attachments.test.ts`
- `packages/server/src/routes/blob-maintenance.test.ts`
- `packages/server/src/routes/blob-maintenance.ts`
- `packages/server/src/routes/health.test.ts`
- `packages/server/src/routes/health.ts`
- `packages/server/src/routes/person-gallery.ts`
- `packages/server/src/routes/register.ts`
- `packages/server/src/routes/upload-attachment.ts`
- `packages/web/src/api/blob-maintenance.ts`
- `packages/web/src/api/entities.ts`
- `packages/web/src/api/health.ts`
- `packages/web/src/api/photos.ts`
- `packages/web/src/features/albums/AlbumsPage.tsx`
- `packages/web/src/features/attachments/AttachmentPDFViewer.tsx`
- `packages/web/src/features/attachments/AttachmentSlot.test.tsx`
- `packages/web/src/features/attachments/AttachmentSlot.tsx`
- `packages/web/src/features/attachments/index.ts`
- `packages/web/src/features/attachments/MediaViewerDialog.tsx`
- `packages/web/src/features/attachments/PDFViewer.tsx`
- `packages/web/src/features/attachments/types.ts`
- `packages/web/src/features/attachments/UploadPendingBadge.test.tsx`
- `packages/web/src/features/attachments/UploadPendingBadge.tsx`
- `packages/web/src/features/attachments/use-attachment-detail.ts`
- `packages/web/src/features/inbox/InboxBatchReview.test.tsx`
- `packages/web/src/features/inbox/InboxBatchReview.tsx`
- `packages/web/src/features/inbox/InboxItemCard.tsx`
- `packages/web/src/features/inbox/use-inbox-upload-queue.test.tsx`
- `packages/web/src/features/inbox/use-inbox-upload-queue.ts`
- `packages/web/src/features/maintenance/MaintenancePage.tsx`
- `packages/web/src/features/maintenance/MaintenancePage.test.tsx`
- `packages/web/src/features/maintenance/DeleteUnusedFilesDialog.tsx`
- `packages/web/src/features/maintenance/format.ts`
- `packages/web/src/features/person/EnrichedIdentityHeader.test.tsx`
- `packages/web/src/features/person/EnrichedIdentityHeader.tsx`
- `packages/web/src/features/person/FactMedia.tsx`
- `packages/web/src/features/person/GalleryTab.test.tsx`
- `packages/web/src/features/person/GalleryTab.tsx`
- `packages/web/src/features/person/GalleryUploadModal.tsx`
- `packages/web/src/features/person/modals/ArtifactUploadModal.test.tsx`
- `packages/web/src/features/person/modals/ArtifactUploadModal.tsx`
- `packages/web/src/features/person/modals/PhotoUploadModal.test.tsx`
- `packages/web/src/features/person/modals/PhotoUploadModal.tsx`
- `packages/web/src/features/person/modals/SourceUploadModal.test.tsx`
- `packages/web/src/features/person/modals/SourceUploadModal.tsx`
- `packages/web/src/features/photos/blob-images.test.tsx`
- `packages/web/src/features/photos/PersonPhotos.tsx`
- `packages/web/src/features/photos/PhotoStage.tsx`
- `packages/web/src/features/source/source-scans.test.ts`
- `packages/web/src/features/source/source-scans.ts`
- `packages/web/src/features/source/SourceView.test.tsx`
- `packages/web/src/features/source/use-evidence-image.test.tsx`
- `packages/web/src/features/source/use-evidence-image.ts`
- `packages/web/src/features/tree/model.ts`
- `packages/web/src/features/tree/parts.tsx`
- `packages/web/src/features/tree/PersonAvatar.test.tsx`
- `packages/web/src/router.tsx`
- `packages/web/src/routes/maintenance.tsx`
- `packages/web/src/shell/RootlineShell.test.tsx`
- `packages/web/src/shell/RootlineShell.tsx`
- `scripts/blobs/store-cli.ts`

- `_bmad-output/implementation-artifacts/deferred-work.md` (review)
- `packages/core/src/git/exec.ts` (review)
- `packages/server/src/mcp-tools/person-gallery.test.ts` (review)
- `packages/server/src/operations/attach-to-entity.test.ts` (review)
- `packages/server/src/operations/attach-to-entity.ts` (review)
- `packages/server/src/operations/bulk-approve.13-6.test.ts` (review)
- `packages/server/src/operations/update-person-attachments.ts` (review)
- `packages/web/src/features/albums/albums.test.tsx` (review)
- `packages/server/src/attachments/blob-gc-gate.test.ts` (review)
- `packages/web/src/api/photos.upload.test.ts` (review)
- `packages/web/src/features/attachments/blob-records.test.tsx` (review)
## Change Log

- 2026-12-24 — Story created (bmad-create-story) from two read-only surveys of the web call sites, upload flows, badge options and maintenance patterns.
- 2026-12-24 — Implemented (bmad-dev-story): id-based URLs, upload dialogs and inbox blob flow, blob portraits, upload badge, Storage maintenance screen and routes (write lock + upload/GC gate + upstream check), docs. Status → review.
- 2026-12-24 — Code review: 1 decision (one profile photo; legacy filename portrait replaced) and 24 patches applied, 4 deferred, 9 dismissed. Status → done.
