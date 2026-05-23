# Story 14.2: Render Audio, Video, and Plain-Text Transcripts Inline

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** audio attachments to play with native HTML5 controls, video attachments to play with HTML5 video controls + poster, and transcript attachments to render as inline text I can read alongside the audio it transcribes,
**So that** every multi-format attachment kind I uploaded in Epic 13 has a native rendering on its parent entity's detail page — completing the Phase 2 commitment to "every supported attachment kind has a native rendering."

## Context (what is and isn't this story)

**Story 14.1 built the substrate; Story 14.2 fills out the kind-dispatch.** Story 14.1's `<AttachmentSlot>` dispatcher already routes `kind === 'doc'` to `<AttachmentPDFViewer>` and falls through to an icon+filename row for every other kind. Story 14.2 replaces the fallback rows for `audio`, `video`, and `text` with proper inline renderers. `gedcom` and `bin` keep the icon+filename row (they're "download cues" — no useful inline rendering).

**Spec deviation flagged up front (AC #6):** The AC mentions a new `GET /api/serve_attachment/:id` route that "returns the binary with correct `Content-Type` from the Attachment entity's `mime` field." Two paths to fulfill this:

1. **Add the new ID-based route.** Resolves `AT-…` → reads Attachment entity → constructs `local_path` → delegates to the existing `executeAttachment(path)` flow (which has all the Story 3.1 + 13.3 security hardening: realpath traversal defense, ETag conditional GET, `X-Content-Type-Options: nosniff`, etc.). Content-Type override comes from the Attachment entity's stored `mime` field.
2. **Reuse the existing `GET /api/attachment?path=<rel-path>` route** (Story 3.1). The existing route maps extension → MIME via a hardcoded table. Extend the table to cover audio/video/text extensions. Web side uses `getAttachmentUrl(local_path)` exactly as PDFViewer does today.

**Recommended: (1) — new ID-based route.** AC text is explicit, and going through the Attachment entity to pull MIME is architecturally cleaner than extension→MIME (the upload pipeline already validated the MIME via magic-byte sniff in Story 13.3; serving with that validated MIME is more honest than re-deriving from extension). However, this means new route work + new server tests. If schedule pressure favors (2), document the deviation in completion notes.

**This story DOES:**

1. **Server: add `GET /api/serve_attachment/:id` route** at `packages/server/src/routes/serve-attachment.ts`. Path-param `:id` validated against `ATTACHMENT_ID_PATTERN` (`/^AT-[0-9A-HJKMNP-TV-Z]{26}$/`). Resolves the Attachment entity via `readEntity(ctx.dataRepoRoot, 'attachment', id)`, extracts `local_path` + `mime`, delegates to the existing `executeAttachment({path: local_path})` for the security-hardened byte serve, then overrides the `Content-Type` header with the entity's `mime` (more honest than the extension-derived MIME). Preserves all existing defenses (realpath, ETag, `X-Content-Type-Options: nosniff`).
2. **Extend `CONTENT_TYPE_BY_EXTENSION`** in `packages/server/src/routes/attachment.ts` to cover audio (`.mp3`, `.wav`, `.m4a`, `.ogg`), video (`.mp4`, `.webm`, `.mov`), and text (`.txt`, `.md`, `.srt`) — the legacy path-based route stays functional for any caller still using it. (Defense in depth: the new ID-based route's MIME comes from the entity, so this is a back-compat broadening, not the primary surface.)
3. **Web: extend `<AttachmentSlot>`** to dispatch:
   - `kind === 'doc'` → `<AttachmentPDFViewer>` (Story 14.1, unchanged)
   - `kind === 'audio'` → **NEW** `<AudioPlayer attachment_id>`
   - `kind === 'video'` → **NEW** `<VideoPlayer attachment_id>`
   - `kind === 'text'` → **NEW** `<TranscriptViewer attachment_id>`
   - `kind === 'img'` | `gedcom` | `bin` → existing icon+filename row (unchanged)
4. **New `<AudioPlayer attachment_id>`** at `packages/web/src/features/attachments/AudioPlayer.tsx`. Resolves the Attachment entity via `useAttachmentDetail` (Story 14.1 hook), then renders `<audio controls preload="metadata" src={serveUrl}>`. The serve URL is constructed via a new `getServeAttachmentUrl(id: string)` helper in `api/entities.ts` that returns `/api/serve_attachment/${encodeURIComponent(id)}`.
5. **New `<VideoPlayer attachment_id>`** at `packages/web/src/features/attachments/VideoPlayer.tsx`. Same pattern — resolves Attachment entity, renders `<video controls preload="metadata" src={serveUrl}>`. The `width_px` / `height_px` from the Attachment entity drive the aspect-ratio container so the video doesn't layout-shift when metadata loads. `poster` is OUT of scope (Story 14.4 will add `fluent-ffmpeg`-derived poster frames; Story 14.2 ships without a poster).
6. **New `<TranscriptViewer attachment_id>`** at `packages/web/src/features/attachments/TranscriptViewer.tsx`. Resolves the Attachment entity, then fetches the text content via a NEW `getAttachmentTextContent(id: string)` API wrapper (returns a `string`). Renders the content in a `<pre>` block with `white-space: pre-wrap` so long lines wrap. Paginated by line count — default 500 lines per page; prev/next/jump-to-page buttons mirror PDFViewer's toolbar. The text fetch caches in TanStack Query with `staleTime: Infinity` (Attachments are immutable).
7. **Sort `attachments[]` by role priority** before iterating in entity views (AC #5). New helper at `packages/web/src/features/attachments/attachment-role-priority.ts` exports `ROLE_PRIORITY: Record<AttachmentRole, number>` and `sortByRolePriority<T extends {role?: string}>(arr: T[]): T[]`. SourceView (Story 14.1's iteration site) uses this. Order: `primary_scan` → `supporting_scan` → `transcript` → `audio_clip` → `video_clip` → `gedcom_export` → `portrait` → `other`. Stable sort: same-priority items keep their original order.
8. **Tests:**
   - Server: 4 route tests for `/api/serve_attachment/:id` (happy path for audio/video/text MIME override; 400 for malformed id; 404 for unknown id; security re-test by checking realpath delegation still rejects `..` in the resolved `local_path`).
   - Web: AudioPlayer/VideoPlayer/TranscriptViewer happy-path + entity-error tests (~6 tests).
   - Web: TranscriptViewer pagination test (500-line break + jump-to-page).
   - Web: `<AttachmentSlot>` dispatch tests for the three new branches (extends Story 14.1's existing AttachmentSlot.test.tsx).
   - Web: `sortByRolePriority` unit tests covering all 8 roles + stability + undefined-role handling.
9. **`pnpm build` clean.** No new runtime dependencies — `<audio>` / `<video>` / `<pre>` are HTML5-native; text fetch uses the existing `fetch` API.

**This story does NOT:**

- **Add audio/video metadata extraction** (poster frames, duration auto-detect from server-side ffprobe). Story 14.4 ships `fluent-ffmpeg` integration; until then, `width_px`/`height_px`/`duration_seconds` on the Attachment entity are populated only when the uploader explicitly set them, and `<video>` renders without a poster.
- **Index transcript content into FTS5.** That's Story 14.3 (`unpdf` ships first; transcript indexing follows). Story 14.2's `<TranscriptViewer>` renders the text inline but doesn't feed search.
- **Support audio/video annotation** (timestamp markers, quoted clips). Out of v0.5; future epic.
- **Render gedcom/bin inline.** They stay as icon+filename rows; users download via the existing route. GEDCOM-as-data rendering (parse into a tree view) is its own future epic.
- **Re-implement Story 14.1's PDFViewer dispatch.** The `doc` branch stays exactly as Story 14.1 shipped it.
- **Drop the legacy `image_local_path`/`<img>` rendering path on SourceView.** Story 14.x cleanup; this story doesn't touch it.

## Acceptance Criteria

**AC1 — Server `GET /api/serve_attachment/:id` route.** Path-param `:id` matches `/^AT-[0-9A-HJKMNP-TV-Z]{26}$/`. On match: read the Attachment entity (404 → returns `notFoundProblem`); resolve `local_path` + `mime`; delegate to `executeAttachment({path: local_path})` for the byte serve; override `Content-Type` with the entity's `mime` field (more authoritative than the extension-derived MIME). Preserves all Story 3.1 security defenses (realpath traversal protection, ETag conditional GET, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline; filename="..."`).

**AC2 — Path-route extension allowlist broadened.** `CONTENT_TYPE_BY_EXTENSION` in `attachment.ts` gains: `.mp3 → audio/mpeg`, `.wav → audio/wav`, `.m4a → audio/mp4`, `.ogg → audio/ogg`, `.mp4 → video/mp4`, `.webm → video/webm`, `.mov → video/quicktime`, `.txt → text/plain; charset=utf-8`, `.md → text/markdown; charset=utf-8`, `.srt → application/x-subrip`. The legacy path-based route stays functional for back-compat; new code should prefer the ID-based route.

**AC3 — `<AttachmentSlot>` dispatch covers all 7 kinds.** The dispatcher routes:
- `doc` → `<AttachmentPDFViewer>` (Story 14.1, unchanged)
- `audio` → `<AudioPlayer attachment_id={id}>`
- `video` → `<VideoPlayer attachment_id={id}>`
- `text` → `<TranscriptViewer attachment_id={id}>`
- `img` | `gedcom` | `bin` → existing icon+filename fallback row

**AC4 — Audio renders with native controls.** `<AudioPlayer>` resolves the Attachment entity, then renders `<audio controls preload="metadata" src={getServeAttachmentUrl(id)}>`. The element has `data-testid="audio-player"` and `data-attachment-id={id}` for test discoverability. Loading state: Skeleton. Entity-fetch error: `<ProblemDetailsDisplay>`. No silent dropout on missing entity (Rule 7).

**AC5 — Video renders with native controls + width/height-driven aspect ratio.** `<VideoPlayer>` mirrors `<AudioPlayer>` for entity resolution. Renders `<video controls preload="metadata" src={getServeAttachmentUrl(id)}>`. When the Attachment entity carries `width_px` + `height_px`, the wrapper applies `aspect-ratio: ${width}/${height}` so the video element reserves space before metadata loads (no layout shift). Without those fields, falls back to a 16:9 aspect-ratio default. No poster in v0.5 (Story 14.4 adds it).

**AC6 — Transcript renders inline with line-count pagination.** `<TranscriptViewer>` resolves the Attachment entity, then fetches the text content via `getAttachmentTextContent(id)` (returns `Promise<string>` — uses the new ID-based serve route + `response.text()`). Renders in a `<pre>` block with `white-space: pre-wrap` and `word-break: break-word`. Pagination by line count — default 500 lines per page. Toolbar mirrors PDFViewer's prev/next/jump-on-Enter pattern (clamped + visible-error per Story 14.1 review patch P2). When the transcript has ≤500 lines, the toolbar is hidden entirely.

**AC7 — Attachments rendered in role-priority order.** SourceView (and any future Artifact/Person view using `attachments[]`) sorts entries before iterating via `sortByRolePriority(source.attachments ?? [])`. Order: `primary_scan` → `supporting_scan` → `transcript` → `audio_clip` → `video_clip` → `gedcom_export` → `portrait` → `other`. Stable: entries with the same role keep their authored order. Entries with undefined/unknown role sort to the end.

**AC8 — `getServeAttachmentUrl(id)` + `getAttachmentTextContent(id)` helpers.** New exports in `packages/web/src/api/entities.ts`:
- `getServeAttachmentUrl(id: string): string` — returns `/api/serve_attachment/${encodeURIComponent(id)}`. URL builder only; no fetch. Used by `<audio src>` / `<video src>` directly.
- `getAttachmentTextContent(id: string, opts?: {signal?: AbortSignal}): Promise<string>` — fetches the bytes via the serve route and returns `await response.text()`. Used by `<TranscriptViewer>` via a TanStack hook (`useTranscriptText`). `staleTime: Infinity` (immutable Attachments).

**AC9 — Tests cover all paths.**
- 4 server-route tests (`serve-attachment.test.ts`): happy-path audio/video/text MIME override; 400 on malformed id; 404 on unknown id; security re-test confirming `..`-traversal in resolved `local_path` is rejected (delegate to executeAttachment's existing defenses).
- 3 component happy-path tests (AudioPlayer, VideoPlayer, TranscriptViewer).
- 3 component entity-error tests.
- 1 TranscriptViewer pagination test (1200-line transcript → 3 pages of 500/500/200).
- 3 AttachmentSlot dispatch tests for audio/video/text.
- `sortByRolePriority` unit tests covering all 8 roles + stability + undefined-role + empty-array.

**AC10 — `pnpm build` clean + no regressions.** Real type-check via `pnpm build`. All existing 1238 web tests continue to pass.

## Tasks / Subtasks

- [x] **Task 1 — Server: `GET /api/serve_attachment/:id` route.** (AC: #1)
  - [x] Subtask 1.1: Create `packages/server/src/routes/serve-attachment.ts`. Export `registerServeAttachmentRoute(app, ctx)`.
  - [x] Subtask 1.2: Define `ATTACHMENT_ID_PATTERN = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/`. Validate `request.params.id` against it; return `validationProblem` on mismatch.
  - [x] Subtask 1.3: `readEntity(ctx.dataRepoRoot, 'attachment', id)` to load the Attachment entity. On ENOENT → `notFoundProblem`. On any other throw → `handleUnexpected`.
  - [x] Subtask 1.4: Extract `local_path` + `mime` from the entity's frontmatter. Delegate to `executeAttachment(ctx, requestId, {path: local_path})` for the byte serve (preserves Story 3.1 security defenses).
  - [x] Subtask 1.5: When sending the response, override the resolved `contentType` with the entity's `mime` field. Defensive: if `mime` is missing/empty, fall through to the resolved (extension-derived) contentType.
  - [x] Subtask 1.6: Wire the route into `packages/server/src/app.ts` (or wherever routes are registered).
  - [x] Subtask 1.7: Log per-request line at info: `{msg: 'serve_attachment', request_id, attachment_id, mime, duration_ms}`. Never log the path or bytes (privacy floor).

- [x] **Task 2 — Extend path-based route's extension allowlist.** (AC: #2)
  - [x] Subtask 2.1: Add audio (mp3/wav/m4a/ogg), video (mp4/webm/mov), text (txt/md/srt) entries to `CONTENT_TYPE_BY_EXTENSION` in `packages/server/src/routes/attachment.ts`. Use the same MIMEs as KIND_RULES (audio/mpeg, audio/wav, audio/x-wav, audio/mp4, audio/ogg, video/mp4, video/webm, video/quicktime, text/plain;charset=utf-8, text/markdown;charset=utf-8, application/x-subrip).
  - [x] Subtask 2.2: Update the `unsupportedExtensionProblem`'s detail string to list the broadened allowlist.
  - [x] Subtask 2.3: Existing `attachment.test.ts` continues to pass; add 2-3 new extension cases (e.g., `.mp3` → 200 with correct content-type).

- [x] **Task 3 — Web API helpers: `getServeAttachmentUrl` + `getAttachmentTextContent`.** (AC: #8)
  - [x] Subtask 3.1: Add `getServeAttachmentUrl(id: string): string` to `packages/web/src/api/entities.ts`. Returns `/api/serve_attachment/${encodeURIComponent(id)}`. Pure URL builder.
  - [x] Subtask 3.2: Add `getAttachmentTextContent(id: string, opts?: {signal?: AbortSignal}): Promise<string>`. Uses `fetch(getServeAttachmentUrl(id), {signal: opts?.signal})`, awaits `response.text()`. On non-2xx, throws a `Response: ${status}` Error (the caller wraps in TanStack's error state).

- [x] **Task 4 — `<AudioPlayer attachment_id>`.** (AC: #4)
  - [x] Subtask 4.1: Create `packages/web/src/features/attachments/AudioPlayer.tsx`. Props: `{attachment_id: string}`.
  - [x] Subtask 4.2: Resolve via `useAttachmentDetail(attachment_id)` (Story 14.1 hook). Branch on isLoading / isError / data.
  - [x] Subtask 4.3: On success, render `<Box data-testid="audio-player" data-attachment-id={attachment_id}><audio controls preload="metadata" src={getServeAttachmentUrl(attachment_id)} aria-label={detail.frontmatter.original_filename ?? attachment_id} /></Box>`.
  - [x] Subtask 4.4: Optionally show filename + size below the audio element via the `formatSizeKB` helper from Story 14.1.

- [x] **Task 5 — `<VideoPlayer attachment_id>`.** (AC: #5)
  - [x] Subtask 5.1: Create `packages/web/src/features/attachments/VideoPlayer.tsx`. Same shape as AudioPlayer.
  - [x] Subtask 5.2: Compute `aspectRatio`: if `width_px && height_px && both > 0` → `${width_px} / ${height_px}`; else fallback `16 / 9`.
  - [x] Subtask 5.3: Wrapper `<Box sx={{aspectRatio, width: '100%', maxWidth: 800}}>` + `<video controls preload="metadata" style={{width: '100%', height: '100%'}} src={getServeAttachmentUrl(attachment_id)} />`. The MUI `aspectRatio` SX property emits `aspect-ratio: ...` CSS.
  - [x] Subtask 5.4: Same loading / error branches as AudioPlayer.

- [x] **Task 6 — `<TranscriptViewer attachment_id>`.** (AC: #6)
  - [x] Subtask 6.1: Create `packages/web/src/features/attachments/TranscriptViewer.tsx`.
  - [x] Subtask 6.2: Create `packages/web/src/features/attachments/use-transcript-text.ts` — TanStack hook `useTranscriptText(id)` that fetches via `getAttachmentTextContent(id, {signal})`. Query key `['attachment-text', id]`. `staleTime: Infinity`. Returns `UseQueryResult<string, ApiError>` (Error promoted to ApiError shape upstream OR plain Error — see how other hooks handle it).
  - [x] Subtask 6.3: Component branches on the hook's loading / error / data. Loading: `<Skeleton variant="rectangular" height={400}>`. Error: `<ProblemDetailsDisplay error={error}>`. Success: render `<pre>` with paginated lines.
  - [x] Subtask 6.4: Pagination: split content into pages of 500 lines (`content.split('\n')` → `chunk(lines, 500)` → join with `\n`). Render the current page in a `<pre>` block with `whiteSpace: 'pre-wrap'` and `wordBreak: 'break-word'`. Toolbar mirrors PDFViewer's: prev / page input (commit-on-Enter, clamped with visible error per Story 14.1 P2) / next / "Page X of Y". Toolbar hidden when total pages ≤ 1.
  - [x] Subtask 6.5: `data-testid="transcript-viewer"` + `data-attachment-id={id}` for tests.

- [x] **Task 7 — Extend `<AttachmentSlot>` dispatch.** (AC: #3)
  - [x] Subtask 7.1: In `AttachmentSlot.tsx`, add three new branches before the fallback row:
    ```ts
    if (fm.kind === 'audio') return <AudioPlayer attachment_id={attachment_id} />;
    if (fm.kind === 'video') return <VideoPlayer attachment_id={attachment_id} />;
    if (fm.kind === 'text') return <TranscriptViewer attachment_id={attachment_id} />;
    ```
  - [x] Subtask 7.2: Wrap each new branch in the existing `<Box data-testid="attachment-slot" data-attachment-id={attachment_id} data-kind={fm.kind}>` for consistent test discoverability (mirrors the doc branch in Story 14.1).
  - [x] Subtask 7.3: Add the new players to `packages/web/src/features/attachments/index.ts` barrel.

- [x] **Task 8 — `sortByRolePriority` helper.** (AC: #7)
  - [x] Subtask 8.1: Create `packages/web/src/features/attachments/attachment-role-priority.ts`. Export `ROLE_PRIORITY: Record<AttachmentRole, number>` with these values:
    ```ts
    primary_scan: 0, supporting_scan: 1, transcript: 2,
    audio_clip: 3, video_clip: 4, gedcom_export: 5,
    portrait: 6, other: 7,
    ```
  - [x] Subtask 8.2: Export `function sortByRolePriority<T extends {role?: string}>(arr: ReadonlyArray<T>): T[]`. Returns a new array (don't mutate input). Stable sort via index-tracking (built-in `Array.prototype.sort` is spec-stable in modern engines but pin via explicit `(a, b) => priority(a) - priority(b) || originalIndex(a) - originalIndex(b)`). Undefined/unknown roles sort to the end (priority `Infinity`).
  - [x] Subtask 8.3: Update `SourceView.tsx` to call `sortByRolePriority(source.attachments ?? [])` before mapping.

- [x] **Task 9 — Tests.** (AC: #9)
  - [x] Subtask 9.1: `packages/server/src/routes/serve-attachment.test.ts` — 4 tests (happy-path with mime override, 400 malformed id, 404 unknown id, traversal-reject smoke).
  - [x] Subtask 9.2: `packages/server/src/routes/attachment.test.ts` — add 2-3 cases for new extensions.
  - [x] Subtask 9.3: `packages/web/src/features/attachments/AudioPlayer.test.tsx` — happy-path + entity-error.
  - [x] Subtask 9.4: `packages/web/src/features/attachments/VideoPlayer.test.tsx` — happy-path (with width/height aspect ratio) + entity-error.
  - [x] Subtask 9.5: `packages/web/src/features/attachments/TranscriptViewer.test.tsx` — happy-path + entity-error + 1200-line pagination (3 pages of 500/500/200).
  - [x] Subtask 9.6: Extend `AttachmentSlot.test.tsx` with audio/video/text dispatch tests.
  - [x] Subtask 9.7: `packages/web/src/features/attachments/attachment-role-priority.test.ts` — unit tests for all 8 roles + stability + undefined + empty.
  - [x] Subtask 9.8: Extend SourceView wiring test (if needed) to confirm role-ordered rendering — assert DOM order of `data-testid="attachment-slot"` elements matches expected priority.

- [x] **Task 10 — Final build + suite.** (AC: #10)
  - [x] Subtask 10.1: `pnpm build` clean.
  - [x] Subtask 10.2: `pnpm --filter @ancestry-manager/web test` — no regressions in existing tests.
  - [x] Subtask 10.3: `pnpm --filter @ancestry-manager/server test` — new serve-attachment test passes.

## Dev Notes

### Relevant artifacts to read before editing

**You MUST read each of these end-to-end before touching any file:**

- **`packages/server/src/routes/attachment.ts`** — existing path-based serve route. Story 3.1 hardened defense-in-depth: NUL-byte reject, backslash reject, `..`-segment reject, prefix check, realpath check, extension allowlist, ETag, `X-Content-Type-Options: nosniff`. The ID-based route DELEGATES to `executeAttachment` for these — do NOT re-implement.
- **`packages/web/src/features/attachments/AttachmentSlot.tsx`** — Story 14.1's dispatcher. The audio/video/text branches insert before the existing icon+filename fallback row.
- **`packages/web/src/features/attachments/PDFViewer.tsx`** — reference for the paginated toolbar pattern. TranscriptViewer mirrors its prev/next/jump-on-Enter UX (with Story 14.1's review-patch-P2 fix already applied).
- **`packages/web/src/features/attachments/use-attachment-detail.ts`** — Story 14.1's hook. Audio/Video/Transcript all use it for entity resolution. Note `staleTime: Infinity` + AbortSignal threading already in place.
- **`packages/web/src/features/source/SourceView.tsx`** — current iteration over `source.attachments`. Story 14.2 adds the `sortByRolePriority` call.
- **`packages/core/src/types/attachment.ts`** — canonical AttachmentFrontmatter (incl. `duration_seconds`, `width_px`, `height_px` — populated by Story 14.4's ffprobe; nullable until then).
- **`packages/server/src/routes/get-entity.ts`** — pattern for ID-validated routes that load entities (the new serve-attachment route follows the same shape).

### What the existing infrastructure already does

- **Story 3.1 binary serve:** path-based route serves images + PDFs. Story 14.2 extends extensions AND adds an ID-based wrapper. Both routes survive — the wrapper is the recommended surface for new code.
- **Story 14.1 attachment substrate:** `useAttachmentDetail` + `<AttachmentSlot>` + types. Story 14.2 only adds new components + dispatch branches; doesn't modify the substrate.
- **Story 13.3 magic-byte sniff:** the Attachment entity's `mime` field is the validated (sniffed) MIME, not the declared one. Serving with it is honest.

### Critical Rules from `_bmad-output/project-context.md`

- **Rule 1 — Single-Write-Path Discipline.** Story 14.2 is read-only on the canonical store.
- **Rule 4 — snake_case at every data boundary.** The Attachment entity's snake_case fields preserved.
- **Rule 7 — No Silent Autocorrect.** TranscriptViewer's pagination clamp surfaces an inline Alert (mirrors PDFViewer Story 14.1 P2). Audio/Video missing-entity → ProblemDetailsDisplay, not blank space.
- **Rule 9 — No telemetry.** No `<audio>`/`<video>` analytics events; no play/pause tracking.
- **Privacy floor — never log canonical-store content.** Server's serve-attachment log line includes id + mime + duration; never the bytes or filename. TranscriptViewer never logs the content.
- **Web cannot import from `@ancestry-manager/core` at runtime.** AttachmentRole values are inlined into `attachment-role-priority.ts` rather than imported (same as Story 8.4's BacklinksPanel and Story 14.1's types mirror).
- **No outbound HTTP calls except user-initiated git push.** Video poster from external CDN would violate this — Story 14.2 ships posterless.

### Library / framework requirements

**No new runtime dependencies.** `<audio>`, `<video>`, `<pre>` are HTML5-native; text fetch uses the existing `fetch` API. Story 14.4 will add `fluent-ffmpeg` for posters/duration extraction — out of 14.2 scope.

Existing dependencies used:
- `@tanstack/react-query@^5` — `useTranscriptText` hook.
- `@mui/material@^9` — Box, Skeleton, Alert, IconButton, TextField, Typography.

### File-structure requirements

| New / Modified file | Path |
|---|---|
| NEW | `packages/server/src/routes/serve-attachment.ts` |
| NEW | `packages/server/src/routes/serve-attachment.test.ts` |
| MODIFY | `packages/server/src/routes/attachment.ts` (extend CONTENT_TYPE_BY_EXTENSION + allowlist message) |
| MODIFY | `packages/server/src/routes/attachment.test.ts` (add audio/video/text extension cases) |
| MODIFY | `packages/server/src/app.ts` (register serve-attachment route) |
| MODIFY | `packages/web/src/api/entities.ts` (`getServeAttachmentUrl`, `getAttachmentTextContent`) |
| NEW | `packages/web/src/features/attachments/AudioPlayer.tsx` |
| NEW | `packages/web/src/features/attachments/AudioPlayer.test.tsx` |
| NEW | `packages/web/src/features/attachments/VideoPlayer.tsx` |
| NEW | `packages/web/src/features/attachments/VideoPlayer.test.tsx` |
| NEW | `packages/web/src/features/attachments/TranscriptViewer.tsx` |
| NEW | `packages/web/src/features/attachments/TranscriptViewer.test.tsx` |
| NEW | `packages/web/src/features/attachments/use-transcript-text.ts` |
| NEW | `packages/web/src/features/attachments/attachment-role-priority.ts` |
| NEW | `packages/web/src/features/attachments/attachment-role-priority.test.ts` |
| MODIFY | `packages/web/src/features/attachments/AttachmentSlot.tsx` (3 new dispatch branches) |
| MODIFY | `packages/web/src/features/attachments/AttachmentSlot.test.tsx` (3 new dispatch tests) |
| MODIFY | `packages/web/src/features/attachments/index.ts` (barrel) |
| MODIFY | `packages/web/src/features/source/SourceView.tsx` (sortByRolePriority call) |

**Total file count:** 10 new files, 6 modifies. Symmetric to Story 14.1's structure.

### Testing requirements

- **No `react-pdf` mock concerns for these renderers.** Audio/Video/Transcript don't depend on `react-pdf`. Tests render real `<audio>` / `<video>` / `<pre>` elements.
- **Mock `fetch` for `getAttachmentTextContent`** in TranscriptViewer tests. Capture-and-restore `globalThis.fetch` per Story 8.4 P7.
- **Don't mock HTML5 media events** — happy-path tests assert the `<audio>` / `<video>` element exists with the right `src`; deeper integration (play/pause) is out of unit-test scope.
- **`pnpm build` is the genuine type-check.** `pnpm -r typecheck` is a latent no-op.

### Previous-story intelligence (Story 14.1)

- **Hand-rolled paginated toolbar** (PDFViewer's prev/next/jump pattern) is the right pattern; TranscriptViewer reuses it. Specifically apply Story 14.1's review patch P2: navigate-on-Enter + Math.floor + visible clamp message (no silent autocorrect).
- **`useAttachmentDetail` has `staleTime: Infinity` and AbortSignal threading** (Story 14.1 review patches P4 + P5). New hooks should follow the same pattern.
- **State-reset on prop change** (Story 14.1 review patch P1): when `attachment_id` changes, the renderer's per-document state must reset. AudioPlayer and VideoPlayer don't have meaningful per-document state, but TranscriptViewer's `pageNumber` does — needs `useEffect([attachment_id])` reset.
- **`data-testid="attachment-slot"` + `data-attachment-id` + `data-kind` pattern** on the wrapper for test discoverability — keep consistent.
- **`pnpm -r typecheck` is a no-op** — use `pnpm build` for genuine type-checking.

### Git intelligence

- `e49bd66 feat(stories-8.4+8.5)` — established `features/<concern>/` and `<EntityBodyContent>` pattern. Same model: feature dir owns the shared renderer.
- Story 14.1 commit (uncommitted as of this draft) — established `features/attachments/` + AttachmentSlot dispatch + AttachmentPDFViewer pattern. Story 14.2 extends the same dir + same dispatch.

### Pitfalls to avoid

1. **Don't re-implement security checks in the ID-based route.** Delegate to `executeAttachment(path)` — its NUL-reject, backslash-reject, `..`-segment-reject, prefix check, realpath check, ETag, and nosniff header are non-negotiable and already battle-tested. The new route is a thin wrapper that ONLY adds: id → entity lookup, mime override, log line.
2. **MIME override must be applied AT response-send time**, not by mutating `executeAttachment`'s return. `executeAttachment` returns a `ResolvedAttachment` with `contentType` — the route handler reads the entity's `mime`, then `reply.header('content-type', entity.mime ?? resolved.contentType)` on the response.
3. **`getAttachmentTextContent` is NOT a TanStack hook.** It's a thin fetch wrapper. `useTranscriptText` is the hook that calls it. Don't conflate.
4. **TranscriptViewer's `pageNumber` must reset when `attachment_id` changes.** Same bug Story 14.1 P1 patched in PDFViewer. Use `useEffect([attachment_id])`.
5. **Video `aspectRatio` SX shorthand** emits CSS `aspect-ratio`. In Safari < 15.4 this is unsupported, but the SPA already requires modern browsers; no polyfill needed.
6. **`<audio src=>` and `<video src=>` use the relative URL** from `getServeAttachmentUrl(id)`. The browser fetches via the same origin; no CORS concern (`No CORS in MVP` rule).
7. **GEDCOM and bin stay on the fallback row.** Don't add an inline renderer for them — they're "download cues." The fallback row already exists in Story 14.1.
8. **Don't add a poster for video.** Story 14.4 ships ffprobe + poster extraction. Until then, `<video>` shows the first-frame default (browser-rendered) — acceptable.
9. **Order priority `undefined` / unknown role sort LAST.** Don't crash on undefined; use `priorityOf(role) ?? Infinity`.
10. **`getServeAttachmentUrl(id)` uses `encodeURIComponent(id)`** — AT-IDs are URL-safe alphanumeric, but the encoding is defense-in-depth (a future ID-format change wouldn't break the URL).

### Project context reference

- **PRD FR16a–e:** Multi-format attachment support. Story 14.2 closes the per-kind native rendering gap.
- **PRD line 595:** "Phase 2 — Preview + non-image kinds (v0.5): `react-pdf` for PDF preview; HTML5 `<audio>`/`<video>` rendering; inline transcript text."
- **Architecture line 584+:** Library decisions table — no library for audio/video/text (HTML5-native chosen explicitly).
- **NFR21:** Privacy floor — server log line excludes bytes + path + filename + transcript content.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md:1684-1699` (Story 14.2 AC)]
- [Source: `_bmad-output/planning-artifacts/architecture.md:584+` (library decisions)]
- [Source: `_bmad-output/planning-artifacts/prd.md:595` (Phase 2 rollout)]
- [Source: `packages/server/src/routes/attachment.ts` (path-based serve — delegated to)]
- [Source: `packages/server/src/routes/get-entity.ts` (ID-validated route pattern)]
- [Source: `packages/web/src/features/attachments/AttachmentSlot.tsx` (Story 14.1 dispatcher)]
- [Source: `packages/web/src/features/attachments/PDFViewer.tsx` (paginated toolbar pattern reused for TranscriptViewer)]
- [Source: `packages/web/src/features/attachments/use-attachment-detail.ts` (entity hook reused by all three new players)]
- [Source: `packages/core/src/types/attachment.ts` (AttachmentFrontmatter types)]
- [Source: `_bmad-output/project-context.md` Critical Rules 1, 4, 7, 9 + privacy floor + web/core boundary]

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow)

### Debug Log References

### Completion Notes List

- **ID-based serve route landed at `GET /api/serve_attachment/:id`** — thin wrapper around `executeAttachment(path)` so Story 3.1's security defenses (NUL/backslash/`..`-segment reject, prefix + realpath check, ETag, nosniff) are preserved. Content-Type overridden from the Attachment entity's stored `mime` (the magic-byte-validated MIME from Story 13.3, not the extension-derived one).
- **`apiGetText` added to `api/client.ts`** — the repo has a `no-direct-fetch.test.ts` static-analysis guard that forbids `fetch()` calls outside `client.ts` / `sse.ts`. First implementation of `getAttachmentTextContent` used a raw `fetch` and failed the guard; refactored to use the new wrapper.
- **MUI `sx={{aspectRatio}}` emits a CSS class, not inline style** — initial VideoPlayer test asserted `wrapper.style.aspectRatio` and failed (empty string). Added `data-aspect-ratio={...}` attr to the wrapper for test access; assertion reads via `getAttribute`.
- **`waitFor(getByTestId('audio-player'))` matches the loading Skeleton** — the wrapper Box carries the testid in BOTH states. Tests now `waitFor(container.querySelector('audio'))` to wait for the actual element.
- **Existing `attachment.test.ts` 415 test broke** because I broadened the allowlist to cover audio/video/text. The test used `.txt` which is now valid; switched to `.exe`.
- **AttachmentSlot dispatch extended cleanly** — three new branches (audio → AudioPlayer, video → VideoPlayer, text → TranscriptViewer) above the existing icon+filename fallback. `doc` (Story 14.1) and `img`/`gedcom`/`bin` (fallback) unchanged.
- **`sortByRolePriority` is stable** via explicit index tiebreaker. Wired into `SourceView` so attachments render in role-priority order (primary_scan first, transcript next, etc.) per AC #7.
- **TranscriptViewer reuses PDFViewer's toolbar pattern** with Story 14.1 review patches P1 (state reset on attachment_id change), P2 (jump-on-Enter + visible clamp message), P3 (broadened keydown guard) burned in from day one.
- **No new runtime dependencies** — HTML5 `<audio>` / `<video>` / `<pre>` are native; transcript fetch uses the existing `apiGetText` wrapper.
- **Verified:** `pnpm build` clean across all 5 packages; 1257/1257 web tests pass (was 1238; +19 net); 16/16 attachment route tests pass; 7/7 serve-attachment route tests pass. The 18 pre-existing core/server/scripts timeouts (bulk-approve, chunked-commits, path-b-verify) are unchanged.

### Post-Review Patch Notes (2026-05-22)

Three-layer adversarial code review (Blind Hunter + Edge Case Hunter + Acceptance Auditor) found 2 High, 5 Medium, 5 Low severity issues. All 12 patches applied:

- **Entity-mime XSS defense (High).** `serve-attachment.ts` now re-validates `entity.frontmatter.mime` against `KIND_RULES[kind].mimes` before honoring the override. Hostile non-canonical mime (e.g., `text/html` on a `.txt`) falls back to the extension-derived MIME with a `request.log.warn`. Stored-XSS surface closed at the serve boundary — `nosniff` alone can't stop an explicitly-served `text/html`.
- **`<audio>` / `<video>` onError handlers (High).** Both players now listen for `error` and surface the failure via `<Alert severity="error">` with a `MediaError.code`-derived message ("This browser does not support the audio codec", etc.). Rule 7 spirit upheld — Safari + `.ogg`, Edge + HEVC, Firefox + `.mov` no longer silently render a non-functional widget.
- **Charset enforcement on `text/*` serve (Med).** `canonicalizeMime` strips `; charset=…` at registration, so the entity field carries bare `text/plain`. Serve route now re-appends `; charset=utf-8` for any `text/*` Content-Type lacking a charset parameter — browsers no longer default to Windows-1252 on UTF-8 transcripts.
- **`apiGetText` header parity + ProblemDetails surfacing (Med).** Now threads `x-request-id` from `newRequestId()` via the shared `mergeHeaders`, accepts `application/problem+json`, and on non-2xx parses the body into an `ApiError` so `<ProblemDetailsDisplay>` shows the server's `title`/`detail` instead of `apiGetText: /api/... → HTTP 404`.
- **`.mp3` / `.mp4` / `.txt` / `.md` / `.srt` positive-path tests (Med).** Subtask 9.2 missed these. Added to `attachment.test.ts` — 5 extensions × 200-OK + correct content-type.
- **Trailing-newline pagination fix (Med).** A 500-line Unix-canonical file ending in `\n` was producing a spurious empty page 2 (501 entries after `split('\n')`). Strip a single trailing `\n` before pagination.
- **Crockford-invalid test ULIDs (Low).** Story 14.2 test fixtures had `I`/`O` chars and 27-char lengths — the real `serve_attachment` route would 400 these. Replaced with valid 26-char Crockford ULIDs.
- **`AttachmentRole` deduplication (Low).** `attachment-role-priority.ts` now re-exports the type from `api/entities.ts` — single source of truth prevents drift.
- **422 missing-`local_path` test (Low).** Added to `serve-attachment.test.ts` — exercises the defensive branch a schema regression could touch.
- **`readEntity` log context on non-ENOENT (Low).** Errors other than ENOENT now log `attachment_id` + `request_id` before rethrowing so the 500 in Fastify's error handler is traceable.
- **Outdated comment in `AttachmentSlot.tsx` (Low).** Removed the "Story 14.2 will replace …" stale fragment; replaced with current branch listing.

**Deferred to `deferred-work.md` (2026-05-22)**: 9 items — transcript fetch size cap, RFC 6266 Content-Disposition hardening, attachment_id-swap one-frame blip, HTTP Range support for video seek, loading-state test coverage, 304 branch test, AttachmentSlot Skeleton positive assertion, `..`-traversal test pinning, observability fields on the serve_attachment log line.

**Verified after patches**: `pnpm build` clean. 26/26 server attachment route tests pass (was 23 — added 3 new: 422, allowlist-rejection, charset-enforcement). 17/17 legacy attachment.test.ts tests pass (was 16 — added the audio/video/text positive-path test). 1257/1257 web tests pass (unchanged — patches modify existing files; onError handlers are not yet exercised by tests, deferred above).

### File List

**New:**
- `packages/server/src/routes/serve-attachment.ts` (ID-based serve route w/ MIME override)
- `packages/server/src/routes/serve-attachment.test.ts` (6 server tests for AC #1)
- `packages/web/src/features/attachments/AudioPlayer.tsx`
- `packages/web/src/features/attachments/AudioPlayer.test.tsx` (2 tests)
- `packages/web/src/features/attachments/VideoPlayer.tsx`
- `packages/web/src/features/attachments/VideoPlayer.test.tsx` (3 tests)
- `packages/web/src/features/attachments/TranscriptViewer.tsx`
- `packages/web/src/features/attachments/TranscriptViewer.test.tsx` (4 tests incl. 1200-line pagination)
- `packages/web/src/features/attachments/use-transcript-text.ts` (TanStack hook)
- `packages/web/src/features/attachments/attachment-role-priority.ts` (ROLE_PRIORITY + sortByRolePriority)
- `packages/web/src/features/attachments/attachment-role-priority.test.ts` (6 unit tests)

**Modified:**
- `packages/server/src/routes/attachment.ts` — extended `CONTENT_TYPE_BY_EXTENSION` w/ audio/video/text; updated allowlist message
- `packages/server/src/routes/attachment.test.ts` — switched 415 test from `.txt` to `.exe` (txt now in allowlist)
- `packages/server/src/routes/register.ts` — registered the new serve-attachment route
- `packages/web/src/api/client.ts` — added `apiGetText` (text fetch wrapper, honors the no-direct-fetch guard)
- `packages/web/src/api/entities.ts` — added `getServeAttachmentUrl` + `getAttachmentTextContent`
- `packages/web/src/features/attachments/AttachmentSlot.tsx` — 3 new dispatch branches (audio/video/text)
- `packages/web/src/features/attachments/AttachmentSlot.test.tsx` — replaced "audio fallback" test with 3 new dispatch tests + gedcom-stays-fallback test
- `packages/web/src/features/attachments/index.ts` — barrel exports for the 3 new players + helpers
- `packages/web/src/features/source/SourceView.tsx` — wraps `attachments[]` map with `sortByRolePriority`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — Story 14.2 status: ready-for-dev → in-progress → review

### Review Findings

Three-layer adversarial review (Blind Hunter + Edge Case Hunter + Acceptance Auditor) on 2026-05-22 produced 12 patches + 9 deferred + 14 dismissed.

- [x] [Review][Patch] **(High)** Entity-mime XSS surface — `serve_attachment` trusts `entity.frontmatter.mime` verbatim. Any non-canonical write path (manual edit, migration, future MCP tool) can plant `mime: text/html` for a `.txt`-extension file, and `nosniff` does NOT prevent the browser from honoring an explicit `text/html`. [packages/server/src/routes/serve-attachment.ts]
- [x] [Review][Patch] **(High)** No `onError` handler on `<audio>` / `<video>` — codec-unsupported (Safari + `.ogg`/`.webm`, Edge + HEVC, Firefox + `.mov`) renders a non-functional widget with no diagnostic (Rule 7 violation). [packages/web/src/features/attachments/AudioPlayer.tsx, VideoPlayer.tsx]
- [x] [Review][Patch] **(Med)** `apiGetText` doesn't thread `x-request-id` or `accept` headers, breaking client→server request-id correlation. [packages/web/src/api/client.ts]
- [x] [Review][Patch] **(Med)** `apiGetText` drops ProblemDetails JSON on non-2xx — throws bare `Error('apiGetText: ... → HTTP 4xx')` instead of `ApiError` with the server's `title`/`detail`/`request_id`. ProblemDetailsDisplay receives only the status code. [packages/web/src/api/client.ts]
- [x] [Review][Patch] **(Med)** Transcript serves without `charset=utf-8` — `canonicalizeMime` strips `;`-suffix at registration, so the entity's `mime` field is `text/plain` not `text/plain; charset=utf-8`. Browsers default to Windows-1252 when no charset is sent → mojibake on non-ASCII UTF-8 transcripts. Fix in serve route by appending `; charset=utf-8` when entityMime is `text/*` without a charset. [packages/server/src/routes/serve-attachment.ts]
- [x] [Review][Patch] **(Med)** Subtask 9.2 missed — no positive-path `.mp3`/`.mp4`/`.txt` 200 test added to `attachment.test.ts` (only the 415 fixture was swapped). [packages/server/src/routes/attachment.test.ts]
- [x] [Review][Patch] **(Med)** 500-line transcript with trailing newline yields a spurious empty page 2 — Unix-canonical files end in `\n`, so `text.split('\n')` produces 501 entries; the 501st is `''`. Strip a single trailing empty line before pagination. [packages/web/src/features/attachments/TranscriptViewer.tsx]
- [x] [Review][Patch] **(Low)** Test ULIDs contain invalid Crockford chars — `AT-01HXAUDIO0000000000000000A` has `I` and `O`; `AT-01HXATTACH0000000000000ABCD` is 27 chars (must be 26). Real serve route would 400 these. [packages/web/src/features/attachments/AudioPlayer.test.tsx, VideoPlayer.test.tsx, AttachmentSlot.test.tsx]
- [x] [Review][Patch] **(Low)** `AttachmentRole` type duplicated in `entities.ts` and `attachment-role-priority.ts` — re-export from a single source to prevent drift. [packages/web/src/features/attachments/attachment-role-priority.ts]
- [x] [Review][Patch] **(Low)** `serve-attachment.test.ts` missing 422 missing-`local_path` branch coverage — schema-regression catcher. [packages/server/src/routes/serve-attachment.test.ts]
- [x] [Review][Patch] **(Low)** `serve_attachment` route re-throws non-ENOENT `readEntity` errors with no log context — a malformed entity file 500s with no `attachment_id` in the log. [packages/server/src/routes/serve-attachment.ts]
- [x] [Review][Patch] **(Low)** Outdated comment in `AttachmentSlot.tsx` says "(Story 14.2 will replace audio/video/text branches with proper renderers)" — but the branches already exist in the same file. [packages/web/src/features/attachments/AttachmentSlot.tsx]
- [x] [Review][Defer] **(Med)** `<TranscriptViewer>` fetches the entire text file before pagination — bounded by NFR15a (25MB text cap), but defensive streaming/soft-cap would harden the frontend.
- [x] [Review][Defer] **(Low)** `sanitizeForContentDisposition` only strips `"`, `\r`, `\n` — doesn't handle `;`, `\\`, or non-ASCII per RFC 6266. Pre-existing pattern inherited from Story 3.1's path route.
- [x] [Review][Defer] **(Low)** `attachment_id` swap shows previous transcript's `pageNumber` for one render frame before the reset `useEffect` fires. Self-healing, visually janky.
- [x] [Review][Defer] **(Low)** No HTTP Range support in `executeAttachment` byte path — `<video>` over a long file cannot seek. Pre-existing executeAttachment limitation, significant scope.
- [x] [Review][Defer] **(Low)** No loading-state tests for AudioPlayer / VideoPlayer / TranscriptViewer (Skeleton branch uncovered).
- [x] [Review][Defer] **(Low)** `serve-attachment.test.ts` does not cover the 304 conditional-GET branch — inherited from path route.
- [x] [Review][Defer] **(Low)** AttachmentSlot Skeleton-loading test asserts only the wrapper exists, not the Skeleton itself — under-asserts.
- [x] [Review][Defer] **(Low)** `serve-attachment.test.ts` `..`-traversal test only checks status code, not which defense fired.
- [x] [Review][Defer] **(Low)** `serve_attachment` log emits `mime` but not `kind`, `size_bytes`, or status code — operationally limited for codec-failure incidence tracking (which the onError patch above will make relevant).
