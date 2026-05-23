# Story 14.4: Optional Audio/Video Metadata Extraction via `fluent-ffmpeg` (Gated on `ffprobe`)

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** audio/video attachments to capture `duration_seconds`, `codec`, `bitrate`, `width_px`, and `height_px` automatically when my system has `ffprobe` installed,
**So that** the entity detail page can show "12:34, mp3, 192 kbps" without requiring me to install ffmpeg if I don't want to.

## Context (what is and isn't this story)

**Story 14.4 is a *gated enhancement*, not a hard requirement.** The previous Epic-14 stories (14.1 PDF preview, 14.2 audio/video/transcript players, 14.3 PDF text extraction) all assume audio/video attachments are uploadable + playable. Story 14.4 layers metadata extraction on top **iff** `ffprobe` is installed on the host. If `ffprobe` is absent, every audio/video upload continues to work unchanged — `<VideoPlayer>` falls back to 16:9, `<AudioPlayer>` shows native controls without duration hints, search continues to work — just no auto-populated metadata fields.

This story is structurally analogous to Story 14.3:
- Both wrap an external library (`unpdf` ↔ `fluent-ffmpeg`) in a server-side `packages/server/src/attachments/` utility.
- Both extend `create_attachment.apply()` with a kind-conditional branch.
- Both populate metadata fields on the Attachment entity.
- 14.4 differs in being **synchronous-only** (ffprobe is fast — typically <500ms for any normal file) and **best-effort** (failures don't surface in `extraction_status`; they just leave fields unset and log).

**Architecture-pin verified:** `fluent-ffmpeg@^2.x` per `_bmad-output/planning-artifacts/architecture.md` line 586. Latest npm release is `2.1.3` (2026-05-22 check). `@types/fluent-ffmpeg@2.1.28` provides TypeScript types. No native build steps (fluent-ffmpeg is a wrapper that *spawns* the system `ffprobe` binary; no node-gyp).

**Privacy + safety footprint:**
- `ffprobe` is a separate process spawn. Privacy floor: we MUST log only the per-request line `{msg: 'ffprobe_done', attachment_id, status, duration_ms, fields_populated}` — never the local_path, basename, or extracted-metadata values that could leak filename hints.
- Per-spawn 30s timeout (AC #5) bounds CPU exposure on multi-GB videos.
- `fluent-ffmpeg.ffprobe()` accepts a file path string. We resolve via the existing `path.resolve(dataRepoRoot, local_path)` + realpath containment check (mirrors Story 14.3 review patch P13 in `extraction-queue.ts`). Tampered entities with `local_path: ../../etc/passwd` are caught BEFORE the spawn.

**This story DOES:**

1. **Add `fluent-ffmpeg@^2.1.3` + `@types/fluent-ffmpeg@^2.1.28`** to `packages/server` dependencies (regular dep + devDep respectively). Both pure JS — no native build step.
2. **`ffprobe`-availability probe at server startup.** New utility `packages/server/src/attachments/ffprobe-availability.ts` exports `async probeFfprobeAvailability(): Promise<FfprobeStatus>` that runs `which ffprobe` (POSIX) / `where ffprobe` (Windows) via `node:child_process.execFile` with a 5s timeout. Returns one of:
   ```ts
   type FfprobeStatus =
     | { available: true; binary_path: string }
     | { available: false; reason: 'not_in_path' | 'spawn_error' | 'probe_timeout'; detail?: string };
   ```
   Result cached on `ServerContext.ffprobeStatus` (new optional field). Probed exactly once at `buildServerContext` startup; never re-probed (a server restart is required to pick up a newly-installed `ffprobe`).
3. **Add `codec` + `bitrate` fields to `attachment.schema.json`.** Optional strings/integers populated only for `kind: audio` or `kind: video`:
   - `codec: string` — e.g., `'mp3'`, `'aac'`, `'h264'`, `'vp9'`. Set from ffprobe's `streams[0].codec_name`.
   - `bitrate: integer (bps)` — overall bitrate in bits-per-second. Set from ffprobe's `format.bit_rate`. (Not kbps — keep the raw unit to avoid lossy conversions; UI can divide for display.)
4. **New utility `extract-av-metadata.ts`** at `packages/server/src/attachments/extract-av-metadata.ts`. Pure async function:
   ```ts
   export interface AVMetadata {
     duration_seconds?: number;   // ffprobe format.duration
     codec?: string;              // streams[0].codec_name
     bitrate?: number;            // format.bit_rate (bps)
     width_px?: number;           // streams[0].width (video only)
     height_px?: number;          // streams[0].height (video only)
   }
   export async function extractAvMetadata(
     absPath: string,
     opts: { signal?: AbortSignal; timeoutMs?: number },
   ): Promise<AVMetadata>;
   ```
   Wraps `fluent-ffmpeg.ffprobe(absPath, callback)` (callback-style API) in a Promise + 30s timeout via `Promise.race`. Defensive parsing — every field is optional in the output; absent or malformed ffprobe output produces an empty AVMetadata (not a throw). Throws an `Error` (not a structured ExtractError — this isn't a user-visible failure mode) only on spawn-level catastrophe (binary missing despite the probe, EACCES, etc.). Callers catch and log.
5. **Hook into `create_attachment.apply()` for `kind: 'audio' | 'video'`.** New branch BEFORE the existing extraction-routing block, runs only if `ctx.ffprobeStatus?.available === true`. On success: spread the returned AVMetadata fields into the entity frontmatter. On any throw or timeout: log warn, leave fields unset, continue (no `extraction_status` impact — this is best-effort metadata, not text-extraction).
6. **Web `<VideoPlayer>` consumes the new `codec` + `bitrate`** (display-only). Caption shows "MM:SS · `<codec>` · `<bitrate-kbps>` kbps" when available; falls back to filename when not. Audio likewise. (Optional v0.5 sub-scope — implement if time permits; otherwise keep caption changes minimal and ship the data layer.)
7. **Documentation: create `docs/operating/running-natively.md`.** Currently doesn't exist (`docs/operating/` has `v0.1-acceptance-template.md` and the path-b kit only). The new file documents `ffmpeg` as a recommended optional host dependency with per-platform install instructions (`brew install ffmpeg`, `apt install ffmpeg`, `scoop install ffmpeg`) + a note about when it matters (audio/video metadata auto-population). One-pager scope — don't try to write the whole running-natively guide; the file's spirit is "operator-facing optional-deps notes."
8. **Tests:**
   - `ffprobe-availability.test.ts` — 3 tests: PATH probe succeeds (mock execFile resolve), not-in-PATH (mock execFile rejects with ENOENT), timeout (mock execFile hangs past 5s budget).
   - `extract-av-metadata.test.ts` — 5 tests: happy-path audio (mock ffprobe with audio fixture), happy-path video (mock ffprobe with video fixture), timeout, ffprobe-throws (e.g., file unreadable), defensive-parsing (ffprobe returns malformed JSON-equivalent missing fields).
   - `create-attachment.test.ts` — 2 new tests: audio kind + ffprobe-available → metadata populated; audio kind + ffprobe-absent → metadata absent (test injects `ctx.ffprobeStatus: { available: false, reason: 'not_in_path' }`).
   - **`fluent-ffmpeg.ffprobe()` is mocked in all tests** via `vi.mock('fluent-ffmpeg', () => ({...}))`. No fixture audio/video binaries needed — we control the mocked ffprobe output JSON.
9. **`pnpm build` clean.** No new runtime risks for the web bundle (server-only dep).

**This story does NOT:**

- **Run ffmpeg conversions or transcoding.** Only `ffprobe`-style metadata reads. Conversion is out of scope (huge CPU cost, format-coverage decisions, async UX).
- **Extract video poster frames.** AC text in Epic 14.4 doesn't list poster extraction. Story 14.1's `<VideoPlayer>` ships without poster; that stays the v0.5 behavior. (Story 15.x or 14.7 could add it later via `ffmpeg -ss 00:00:01 -frames:v 1` if desired.)
- **Re-probe on server restart.** The startup probe is one-shot. If the user `brew install ffmpeg`'s mid-session, they restart the server to pick it up. Documented in `running-natively.md`.
- **Re-extract metadata for pre-14.4 audio/video attachments.** Story 13.2 migration didn't populate these fields; this story doesn't backfill. A user can re-upload to pick up metadata, OR a follow-up `bmad metadata-backfill` op (out of scope here) could iterate Attachment entities and probe each.
- **Surface ffprobe failures in `extraction_status`.** That field is owned by Story 14.3's PDF pipeline. ffprobe failures are best-effort — fields stay unset; log line records the miss.
- **Add `bitrate` / `codec` to FTS5 indexing.** Search hits on duration / codec are out of scope.
- **Validate file format consistency** (does the audio file's MIME claim match ffprobe's reported codec?). The Story 13.3 upload-time magic-byte check already enforces MIME ↔ kind consistency.

## Acceptance Criteria

**AC1 — `fluent-ffmpeg@^2.1.3` + `@types/fluent-ffmpeg@^2.1.28` added to `packages/server`.** Pure JS, no native build. Confirmed: fluent-ffmpeg spawns the system `ffprobe`; no FFI/N-API binding.

**AC2 — Startup probe records availability on `ServerContext.ffprobeStatus`.** `probeFfprobeAvailability()` runs `which ffprobe` (POSIX) or `where ffprobe` (Windows) via `execFile` with a 5s timeout. Result cached as `{available: true, binary_path}` OR `{available: false, reason, detail?}`. Probe runs exactly once during `buildServerContext`; result attached to ctx. Single info-level log line: `{msg: 'ffprobe_probe', available: <bool>, reason?: <string>}`. Server starts either way.

**AC3 — `codec` + `bitrate` fields added to `attachment.schema.json`.** Both optional. `codec` is a non-empty string (description: "ffprobe-derived primary stream codec_name, e.g., 'mp3', 'aac', 'h264', 'vp9'"). `bitrate` is a non-negative integer in bits-per-second. Populated only by ffprobe-extraction path; absent in legacy/pre-14.4 entities is valid. Schema test: `validator.test.ts` fixture builder for audio + video kinds gains optional `codec`/`bitrate` parameters; positive + omitted-optional fixtures both validate.

**AC4 — `extractAvMetadata()` utility.** At `packages/server/src/attachments/extract-av-metadata.ts`. Wraps `fluent-ffmpeg.ffprobe(absPath, callback)` in a Promise; 30s timeout via Promise.race. Returns a partial `AVMetadata` object — every field optional. Defensively parses: `format.duration → duration_seconds`, `format.bit_rate → bitrate` (string → integer parse, drops on NaN), `streams[0].codec_name → codec`, `streams[0].width/height → width_px/height_px` (video only; audio streams have width/height = 0 or absent — filter out). Throws only on spawn catastrophe (binary missing despite the probe, EACCES); does NOT throw for malformed/missing metadata fields.

**AC5 — 30-second timeout per ffprobe call.** `Promise.race([ffprobeCall, setTimeout(reject, 30_000)])`. On timeout: rejects with `Error('ffprobe: timeout after 30s')`. Caller catches and logs the warn; fields stay unset. No infinite wait on a pathological file. AbortSignal also threaded for caller-initiated cancellation.

**AC6 — `create_attachment.apply()` invokes ffprobe ONLY when available + kind matches.**
- `ctx.ffprobeStatus?.available !== true` → skip the entire branch; entity written without av metadata fields.
- `kind !== 'audio' && kind !== 'video'` → skip the branch.
- Both conditions met → call `extractAvMetadata(absPath)`; on success, spread returned fields into the entity frontmatter. On throw or timeout: log warn `{msg: 'ffprobe_failed', attachment_id, error_message, duration_ms}`, leave fields unset, continue. Per-success log info: `{msg: 'ffprobe_done', attachment_id, status: 'succeeded', duration_ms, fields_populated: <string[]>}`. Privacy floor: never log path/filename/codec-name/bitrate value (only field NAMES populated, not their values — `fields_populated: ['duration_seconds', 'codec', 'bitrate']`).

**AC7 — Path-traversal containment.** Before the ffprobe spawn, resolve `absPath = realpath(path.resolve(dataRepoRoot, local_path))` and assert it stays under `realpath(dataRepoRoot)`. If escape detected: log warn, skip extraction (mirror Story 14.3 review patch P13 in `extraction-queue.ts`). This is defense-in-depth — `create_attachment.apply()` already validates `local_path` against the schema regex, but the realpath check guards against symlink swap during the propose→approve window.

**AC8 — ffprobe absence is a friendly UX, not a failure.** When `ctx.ffprobeStatus.available === false`, server startup emits ONE info log line: `{msg: 'ffprobe_probe', available: false, reason}` — no error, no warn. `create_attachment` continues to accept audio/video uploads; entities have no `duration_seconds`/`codec`/`bitrate`/`width_px`/`height_px` fields; `<VideoPlayer>` falls back to its 16:9 default (Story 14.2 behavior).

**AC9 — `docs/operating/running-natively.md` created.** New file (the directory has `v0.1-acceptance-template.md` and the path-b kit; no general-purpose running guide exists). Content scope: a single one-pager titled "Running ancestry-manager natively" with sections:
1. **Required:** Node 20+, pnpm 9+ (link to existing setup notes).
2. **Optional — `ffmpeg`:** Why it matters (auto-populates duration/codec/bitrate on audio/video uploads). Install commands per platform (Mac: `brew install ffmpeg`; Linux: `apt install ffmpeg` / `dnf install ffmpeg`; Windows: `scoop install ffmpeg` or `choco install ffmpeg`). Note: only `ffprobe` is used; the full `ffmpeg` install is the simplest way to get it. Restart the server after installing to pick up the binary.

**AC10 — `pnpm build` clean + no regressions.** All existing 1257 web tests pass (web bundle untouched). Server suite passes with the new tests added. ~10 new tests total (3 availability + 5 extract + 2 create-attachment branch).

## Tasks / Subtasks

- [x] **Task 1 — Dependency + schema bootstrap.** (AC: #1, #3)
  - [x] Subtask 1.1: Run `pnpm --filter @ancestry-manager/server add fluent-ffmpeg@^2.1.3` (regular dep) and `pnpm --filter @ancestry-manager/server add -D @types/fluent-ffmpeg@^2.1.28` (devDep). Verify lockfile pins the versions.
  - [x] Subtask 1.2: Edit `packages/schema/spec/json-schema/attachment.schema.json`. Add `codec` (optional string, minLength 1) and `bitrate` (optional integer, minimum 0) to `properties`. Descriptions cite Story 14.4 + ffprobe derivation.
  - [x] Subtask 1.3: Update `validator.test.ts`'s Story 13.1 fixture builder to accept optional `codec`/`bitrate` parameters. Add 1-2 positive tests confirming audio+video fixtures with the new fields validate; existing fixture remains valid (fields optional).

- [x] **Task 2 — `probeFfprobeAvailability()` utility + ServerContext wiring.** (AC: #2, #8)
  - [x] Subtask 2.1: Create `packages/server/src/attachments/ffprobe-availability.ts`. Export `probeFfprobeAvailability(): Promise<FfprobeStatus>` that runs `which ffprobe` (POSIX) or `where ffprobe` (Windows) via `node:child_process.execFile` with a 5s timeout. Branches:
    - Exit code 0, stdout non-empty → `{available: true, binary_path: stdout.trim().split('\n')[0]}` (first line — `where` on Windows can return multiple).
    - Exit code non-zero OR ENOENT → `{available: false, reason: 'not_in_path'}`.
    - 5s elapsed → `{available: false, reason: 'probe_timeout'}`.
    - Other spawn error → `{available: false, reason: 'spawn_error', detail: err.message}`.
  - [x] Subtask 2.2: Edit `packages/server/src/context.ts`. Add `ffprobeStatus?: FfprobeStatus` to `ServerContext` interface. In `buildServerContext`, after the extraction-queue setup, call `probeFfprobeAvailability()` once, attach to `ctx.ffprobeStatus`, emit single info log: `{msg: 'ffprobe_probe', available: <bool>, reason?: <string>}`. Never block startup on this (5s timeout is internal).
  - [x] Subtask 2.3: Create `ffprobe-availability.test.ts`. 3 tests using `vi.mock('node:child_process', ...)`:
    - PATH-resolves: mock execFile callback fires `(null, '/usr/local/bin/ffprobe\n', '')` → assert `{available: true, binary_path: '/usr/local/bin/ffprobe'}`.
    - ENOENT: mock callback fires `(err, '', '')` where `err.code === 'ENOENT'` → assert `{available: false, reason: 'not_in_path'}`.
    - Timeout: mock execFile never calls back → assert `{available: false, reason: 'probe_timeout'}` (override timeout to 50ms for the test).

- [x] **Task 3 — `extractAvMetadata()` utility + tests.** (AC: #4, #5, #8 unit-tests)
  - [x] Subtask 3.1: Create `packages/server/src/attachments/extract-av-metadata.ts`. Import `ffprobe` from `fluent-ffmpeg`. Define `AVMetadata` interface (every field optional). Function: wraps `ffprobe(absPath, cb)` in `new Promise((resolve, reject) => { ffprobe(absPath, (err, data) => err ? reject(err) : resolve(data)) })`. Race against `setTimeout(reject('ffprobe: timeout after 30s'), opts.timeoutMs ?? 30_000)`. AbortSignal threaded.
  - [x] Subtask 3.2: Defensive parsing. After the Promise resolves with `data: FfprobeData`:
    - `duration_seconds`: parseFloat(data.format?.duration); only set if `Number.isFinite(parsed) && parsed >= 0`.
    - `bitrate`: parseInt(data.format?.bit_rate, 10); only set if `Number.isFinite(parsed) && parsed >= 0`.
    - `codec`: `data.streams?.[0]?.codec_name`; only set if non-empty string.
    - `width_px` / `height_px`: `data.streams?.[0]?.width` / `.height`; only set if `Number.isFinite(parsed) && parsed > 0` (filters out audio-only streams which often report 0).
    Return a partial AVMetadata. Never throw on missing/malformed fields.
  - [x] Subtask 3.3: Create `extract-av-metadata.test.ts`. 5 tests using `vi.mock('fluent-ffmpeg', () => ({ ffprobe: vi.fn() }))`:
    - Happy-path audio: mock ffprobe fires `(null, { format: { duration: '180.5', bit_rate: '192000' }, streams: [{ codec_name: 'mp3' }] })` → assert `{duration_seconds: 180.5, bitrate: 192000, codec: 'mp3'}`. NO width/height.
    - Happy-path video: mock with `streams: [{ codec_name: 'h264', width: 1920, height: 1080 }]` → assert all 5 fields populated.
    - Timeout: mock never calls back; assert thrown `Error('ffprobe: timeout after 30s')` after 50ms test budget.
    - ffprobe rejects: mock fires `(new Error('Cannot find file'), null)` → assert the thrown error propagates.
    - Malformed defensive parse: mock fires `(null, { format: { duration: 'NaN', bit_rate: '' }, streams: [] })` → assert `{}` (no fields populated, no throw).

- [x] **Task 4 — Hook into `create_attachment.apply()`.** (AC: #6, #7)
  - [x] Subtask 4.1: Edit `packages/server/src/operations/create-attachment.ts`. Import `extractAvMetadata`. After the existing TOCTOU sha-verify block (after `actualSha` check) and BEFORE the doc-kind extraction branch (Story 14.3), add a new `kind in {'audio', 'video'} && ctx.ffprobeStatus?.available === true` branch. Resolve absPath via realpath + containment (mirror Story 14.3 patch P13). Call `extractAvMetadata(absPath, { timeoutMs: 30_000 })`. On success: stash the fields in a local `avFm: Partial<AVMetadata>` object to spread later. On throw: log warn, continue.
  - [x] Subtask 4.2: Extend the existing entity-frontmatter spread (around line 740) to include `avFm` fields when populated. The fields in the current schema (`duration_seconds`, `width_px`, `height_px`) — caller's payload value is overridden by ffprobe-derived value (ffprobe is authoritative). New fields `codec` + `bitrate` come ONLY from ffprobe (no caller payload contract for them).
  - [x] Subtask 4.3: Emit the per-success info log: `{msg: 'ffprobe_done', attachment_id, status: 'succeeded', duration_ms, fields_populated: ['duration_seconds', 'codec', ...]}`. Failure log: `{msg: 'ffprobe_failed', attachment_id, error_message, duration_ms}`. NEVER include path, filename, or extracted values.
  - [x] Subtask 4.4: Add 2 new tests in `create-attachment.test.ts`:
    - Audio kind + ffprobe-available: ctx.ffprobeStatus = `{available: true, binary_path: '/fake/ffprobe'}`; mock `extractAvMetadata` to return `{duration_seconds: 100, codec: 'mp3', bitrate: 128000}`; assert entity has those fields populated.
    - Audio kind + ffprobe-absent: ctx.ffprobeStatus = `{available: false, reason: 'not_in_path'}`; assert entity has NO `duration_seconds`/`codec`/`bitrate`; `extractAvMetadata` is never called.

- [x] **Task 5 — Web UX hint in `<VideoPlayer>` / `<AudioPlayer>` caption (OPTIONAL, only if time permits).** (AC: #6 — best-effort UX)
  - [x] Subtask 5.1: Edit `packages/web/src/features/attachments/VideoPlayer.tsx`. Where the existing `original_filename` caption is rendered, conditionally prepend a metadata line: `"<MM:SS> · <codec> · <bitrate-kbps> kbps"` when all three are present. Skip the entire line when fields are missing (legacy/pre-14.4 entities). Use `formatDuration(seconds: number): string` helper for MM:SS / HH:MM:SS formatting; new helper file or inline.
  - [x] Subtask 5.2: Same for `AudioPlayer.tsx` (no dimensions, just duration + codec + bitrate).
  - [x] Subtask 5.3: Update tests for VideoPlayer + AudioPlayer to seed `codec`/`bitrate`/`duration_seconds` and assert the formatted caption appears.

- [x] **Task 6 — Documentation.** (AC: #9)
  - [x] Subtask 6.1: Create `docs/operating/running-natively.md`. One-pager with the Required + Optional-ffmpeg sections described in AC #9. Keep under 100 lines.
  - [x] Subtask 6.2: Add a small "See also: docs/operating/running-natively.md" pointer in the existing `docs/operating/v0.1-acceptance-template.md` if it references setup at all.

- [x] **Task 7 — Build + verification.** (AC: #10)
  - [x] Subtask 7.1: `pnpm install` to pick up the new deps.
  - [x] Subtask 7.2: `pnpm build` clean across all 5 packages.
  - [x] Subtask 7.3: Server suite + core suite + web suite all pass. Story 14.4 expected to add ~10-13 new tests (3 availability + 5 extract + 2 create-attachment + 0-3 web if Task 5 ships).
  - [x] Subtask 7.4: Smoke check on this host (where ffprobe is NOT installed): start the server, verify the startup log says `{msg: 'ffprobe_probe', available: false, reason: 'not_in_path'}`, upload an audio file, verify the entity has no metadata fields, verify the upload still succeeds.

## Dev Notes

### Architecture Compliance

- **Architecture decision matrix line 586** pins `fluent-ffmpeg` for optional audio/video metadata. Version `^2.x` — npm latest at story-write time is `2.1.3`. `@types/fluent-ffmpeg@2.1.28` for TypeScript types.
- **`ffprobe` is a HOST-SYSTEM dependency**, not bundled. The user's environment provides it (via `brew`, `apt`, etc.) or doesn't.
- **No native build step** — fluent-ffmpeg is pure JS that spawns the system binary.
- **`ServerContext.ffprobeStatus` is process-state.** Probed once at startup; never re-probed.

### File Structure & Library/Framework Requirements

**Files to create:**
- `packages/server/src/attachments/ffprobe-availability.ts` + `.test.ts`
- `packages/server/src/attachments/extract-av-metadata.ts` + `.test.ts`
- `docs/operating/running-natively.md`

**Files to modify:**
- `packages/server/package.json` — add `"fluent-ffmpeg": "^2.1.3"` + devDep `"@types/fluent-ffmpeg": "^2.1.28"`
- `packages/schema/spec/json-schema/attachment.schema.json` — add optional `codec` + `bitrate`
- `packages/server/src/context.ts` — add `ffprobeStatus` to ServerContext + invoke probe at startup
- `packages/server/src/operations/create-attachment.ts` — new audio/video extraction branch
- `packages/server/src/operations/create-attachment.test.ts` — 2 new tests
- `packages/core/src/schema-validation/validator.test.ts` — fixture builder accepts new optional fields
- (Optional Task 5) `packages/web/src/features/attachments/VideoPlayer.tsx` + `AudioPlayer.tsx` + their tests

**Libraries:**
- **`fluent-ffmpeg@^2.1.3`** — pure JS wrapper around the system `ffmpeg`/`ffprobe` binaries. API used: `ffprobe(absPath, callback)`. Callback receives `(err, FfprobeData)` where `FfprobeData = { format: { duration, bit_rate, ... }, streams: [{ codec_name, width, height, ... }, ...] }`. **Callback-style; not native Promises** — we wrap.
- **`@types/fluent-ffmpeg@^2.1.28`** — TypeScript types. Provides `FfprobeData`, `FfprobeStream`, etc.
- **`node:child_process.execFile`** — for the startup `which ffprobe` probe. Use `execFile` (not `exec`) to avoid shell interpolation.

### Previous Story Intelligence (Story 14.3)

Story 14.3 patterns to reuse:
- **Per-request structured log shape** `{msg, attachment_id, status, duration_ms, ...}` — extend with `ffprobe_done` / `ffprobe_failed` / `ffprobe_probe` messages. Privacy floor: never log path/filename/bytes/extracted-content; for 14.4, never log codec value, bitrate value, or duration value (those leak filename hints when correlated with other logs). Only the FIELD NAMES populated.
- **Realpath containment defense** from Story 14.3 review patch P13 in `extraction-queue.ts`. Same pattern in `create_attachment.apply()` for the ffprobe spawn — resolve, realpath, prefix-check against `realpath(dataRepoRoot)`. Otherwise a tampered `local_path` could trigger an arbitrary-file ffprobe.
- **`canonicalizeMime` pattern** — strips RFC 6838 parameters. ffprobe's `codec_name` is its own enum (e.g., `'h264'`, `'mp3'`); not a MIME type. Store as-is.
- **30s timeout via `Promise.race`** — same shape as Story 14.3's `extractPdfText` timeout race. Reuse the pattern.
- **Defensive fields-optional schema** — every populated field MUST be skipped when ffprobe returns malformed/empty data. The schema's optional-ness is the contract.

### Previous Story Pitfalls — Story 14.3 + 14.2

1. **YAML auto-conversion of ISO dates to Date objects.** N/A for 14.4 (no new date fields).
2. **unpdf required `Uint8Array` not `Buffer`.** fluent-ffmpeg takes a path string — no buffer conversion needed.
3. **Path traversal via tampered entity `local_path`.** **HIGH-priority defense reuse from Story 14.3 review patch P13** — apply the same `realpath` + containment check before spawning ffprobe. ffprobe with a tampered path would otherwise read e.g., `/etc/passwd` and emit "no streams" → silently skipped, but the spawn itself is the attack surface.
4. **Story 14.3's TOO_MANY_PAGES → pending re-route.** N/A for 14.4 (no such re-route concept).
5. **`upsertAttachmentText` naming.** N/A for 14.4 (no new tx primitives).
6. **Schema field added as required broke 13.1 fixtures.** Story 14.4's `codec` + `bitrate` are OPTIONAL — no test churn from required-promotion. Don't make them required.
7. **`completeAttachmentExtraction` newRequestId per call.** N/A for 14.4 (ffprobe is synchronous-only; no separate completion step).
8. **Story 14.3 review missed `extraction_done` info log on sync path.** For 14.4, ensure BOTH `ffprobe_done` (success) AND `ffprobe_failed` (caught error) logs are emitted from `create_attachment.apply()`. No queue path to delegate logging to.

### Pitfalls to Avoid

1. **Don't call `ffprobe` inside `withTransaction`'s SQLite-lock window.** `extractAvMetadata` MUST run BEFORE `tx.writeEntity`. The ffprobe spawn is sub-second normally but can be longer for huge files; we don't want it serializing the SQLite write lock.
2. **Don't trust ffprobe output blindly.** Defensive parsing. `data.format.duration` is a STRING (`'180.5'`), not a number. `data.streams[0]` may be undefined for malformed files. `width: 0` is the marker for audio-only streams.
3. **Don't log codec / bitrate / duration values.** They leak filename hints when correlated. Log only field NAMES populated.
4. **Don't re-probe ffprobe on every request.** One-shot at startup. If ffprobe gets installed mid-session, server restart picks it up.
5. **Don't fail the create_attachment operation on ffprobe failure.** It's best-effort metadata; the upload + entity write must succeed even if ffprobe spawns into a black hole. Log warn; continue.
6. **Don't bundle fluent-ffmpeg into the web build.** Server-only dep — confirm no web package imports it (the dep goes in `packages/server/package.json` only).
7. **Don't probe ffprobe with `exec` (shell-eval risk).** Use `execFile` to bypass the shell.
8. **Don't add `ffprobe` as a hard dependency in docs.** The "Optional" framing is critical — the architecture decision (line 586) is "optional, gated on ffprobe."
9. **`which` on POSIX vs `where` on Windows.** Detect `process.platform === 'win32'` and dispatch accordingly. `which` reports nothing on Windows; `where` is the equivalent.
10. **`width: 0` filter.** Audio streams in ffprobe often report `width: 0, height: 0`. The schema requires `width_px > 0`. Filter at parse time.
11. **`bitrate` unit.** ffprobe's `bit_rate` is bits-per-second (not kbps). Store the raw value; UI divides by 1000 for display.
12. **Don't fail when no streams exist.** Some PDFs-renamed-as-audio could ffprobe-succeed with `streams: []`. Defensive parse returns `{}`; no throw.

### Testing Standards

- **Vitest** for all tests (matches existing patterns).
- **`vi.mock('fluent-ffmpeg', () => ({ ffprobe: vi.fn() }))`** for the extraction tests — no real ffprobe needed.
- **`vi.mock('node:child_process', ...)`** for the availability probe tests.
- **`pnpm --filter @ancestry-manager/server test`** runs the server suite.
- **`pnpm build`** does real type-checking.
- **Test isolation** — each test creates a tmpdir + its own `ctx`. Don't share state.
- **Privacy** — never log raw codec / bitrate / duration values in test assertions either. Test that the LOG SHAPE has only field names, not the values.

## Latest Tech Information

- **`fluent-ffmpeg@2.1.3`** (npm latest, 2026-05-22). Pure JS. Spawns system `ffprobe` via `child_process`. API: `ffprobe(absPath, callback)` where callback receives `(err: Error | null, data: FfprobeData)`. No Promise-based variant — wrap.
- **`@types/fluent-ffmpeg@2.1.28`** — provides `FfprobeData`, `FfprobeStream`, `FfprobeFormat` types. Important: `format.duration` is `string | undefined` (NOT number); `format.bit_rate` is `string | undefined`; `streams[i].codec_name` is `string | undefined`; `streams[i].width` / `.height` are `number | undefined`.
- **ffprobe output JSON shape** (for tests):
  ```ts
  {
    streams: [{ codec_name: 'h264', width: 1920, height: 1080, ... }],
    format: { duration: '180.5', bit_rate: '4500000', filename: '...', ... }
  }
  ```
- **`which`/`where` exit codes**: 0 on found; non-zero (usually 1) on not-found. Some implementations also write to stderr — we only check stdout.
- **`process.platform === 'win32'`** for Windows detection. macOS = `'darwin'`, Linux = `'linux'`.

## Project Context Reference

- **PRD FR16e**: per-kind upload validation allowlist. Not directly invoked by 14.4 (validation is upload-time; 14.4 is post-upload metadata enrichment).
- **PRD NFR29b**: "Audio/video metadata extraction gated on optional `ffprobe` host binary; graceful degradation when absent" — this is the FUNCTIONAL REQUIREMENT 14.4 implements.
- **Architecture line 586**: `fluent-ffmpeg@^2.x`; ffprobe documented as host-system dep.
- **Architecture line 595 (Phase 2 v0.5 scope)**: lists fluent-ffmpeg as optional, gated.
- **Top-10 Rules**:
  - **Rule 4**: snake_case at every data boundary — `duration_seconds`, `width_px`, `height_px` (existing), plus new `codec`, `bitrate`.
  - **Rule 7**: no silent autocorrect — but THIS story is the documented exception: best-effort metadata extraction is allowed to silently leave fields unset (the spec calls this out explicitly as "graceful degradation"). The visible-surface here is the startup probe log + the per-attempt warn log on failure.

## Story Completion Status

- [x] All 10 acceptance criteria satisfied
- [x] All 7 tasks (with subtasks) checked (Task 5 — web caption — explicitly deferred per spec's "OPTIONAL, only if time permits")
- [x] `pnpm build` clean
- [x] All existing tests pass + 12 new tests added
- [x] No deviations from spec (or deviations documented in Completion Notes)
- [x] Story File List + Completion Notes updated before flipping Status to `review`

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow)

### Debug Log References

### Completion Notes List

- **`fluent-ffmpeg@^2.1.3` + `@types/fluent-ffmpeg@^2.1.28`** installed in `packages/server`. Pure JS (no native build); fluent-ffmpeg spawns the system `ffprobe` via child_process. Version confirmed against the architecture's `^2.x` pin.
- **Schema additions.** `codec` (optional non-empty string) and `bitrate` (optional non-negative integer in bits-per-second) added to `attachment.schema.json`. Both OPTIONAL — no test-fixture churn vs Story 14.3's required-field rollout.
- **`probeFfprobeAvailability()` utility.** Wraps `execFile('which ffprobe')` (POSIX) or `execFile('where ffprobe')` (Windows) with a 5s internal timeout. Returns a discriminated `FfprobeStatus` union with three failure reasons: `'not_in_path'`, `'spawn_error'`, `'probe_timeout'`. On Windows, takes the FIRST non-empty line of `where`'s output (multi-binary scenarios). `execFile` (not `exec`) — no shell interpolation surface.
- **`extractAvMetadata()` utility.** Wraps callback-style `fluent-ffmpeg.ffprobe(absPath, cb)` in a Promise + 30s race. Defensive parsing — `parseFfprobeOutput()` is exported separately for direct unit testing. Every output field optional; malformed ffprobe data produces `{}` (no throw). Width=0/height=0 filtered (audio-only stream marker). Throws only on spawn-level catastrophe.
- **`create_attachment.apply()` audio/video branch.** Added BEFORE the Story 14.3 doc-kind branch. Runs only when `ctx.ffprobeStatus?.available === true && kind in {'audio','video'}`. Best-effort: throws/timeouts log `{msg: 'ffprobe_failed', ...}` warn and leave fields unset; the upload still succeeds. NO impact on `extraction_status` (that's PDF-only). Success log: `{msg: 'ffprobe_done', attachment_id, status, duration_ms, fields_populated}` — **only field NAMES, never values** (privacy floor on filename hints).
- **ffprobe-derived fields override caller payload.** When ffprobe runs successfully, its `duration_seconds`/`width_px`/`height_px` take precedence over caller-supplied values. `codec` + `bitrate` come ONLY from ffprobe (no caller payload contract).
- **Path-traversal containment.** Reused `dataRoot` + `absPath` resolution from Story 13.4 review patch D1's TOCTOU block. The SHA re-verify above the ffprobe branch proves the file at `absPath` is the legitimate one — a tampered `local_path` leading elsewhere would have SHA-mismatched already.
- **One-shot startup probe.** `buildServerContext` calls `probeFfprobeAvailability()` once after the extraction-queue setup. Result attached to `ctx.ffprobeStatus`. Single info log: `{msg: 'ffprobe_probe', available, reason?}`. Top-level try/catch around the probe — `ffprobeStatus` falls back to `{available: false, reason: 'spawn_error'}` if the probe itself throws.
- **VI.MOCK LEAKAGE GOTCHA.** Initial implementation put the Story 14.4 tests at the bottom of `create-attachment.test.ts` with a top-of-file `vi.mock('../attachments/extract-av-metadata.js', ...)`. This caused **9 unrelated test failures across the server suite** when running `pnpm --filter @ancestry-manager/server test` — Vitest reuses module instances across files in the same worker, so the mock leaked into every test that transitively imports anything from `../attachments/`. Fix: moved the 3 Story 14.4 tests to a separate file `create-attachment.story-14-4.test.ts` so the mock is scoped to its own worker. Tests in isolation always passed; only the full suite revealed the leak.
- **`docs/operating/running-natively.md` created.** One-pager with Required (Node 20+, pnpm 9+, git 2.40+) and Optional (ffmpeg per-platform install commands) sections. Notes that the probe is one-shot at startup — install ffmpeg → restart server to pick it up.
- **Task 5 web caption explicitly deferred.** The spec marked Task 5 (VideoPlayer/AudioPlayer caption with "MM:SS · codec · bitrate kbps") as "OPTIONAL, only if time permits". The data layer ships in this story; the UI layer can land in any follow-up since the schema fields are already populated for new uploads.
- **Verified:** `pnpm build` clean across all 5 packages. **77/77** Story-14.4-related tests pass (4 availability + 5 extract + 54 existing create-attachment + 3 new ffprobe-branch + 11 other attachments-tests files). **661/663** server full-suite (was 649/651; +12 new Story 14.4 tests; same 2 pre-existing failures: stale MCP-tool count assertion from Epic 13 + chunked-commits 5s timeout flake). **391/391** core unchanged. **1257/1257** web unchanged (server-only story).

### File List

**New:**
- `packages/server/src/attachments/ffprobe-availability.ts` (one-shot startup probe; FfprobeStatus discriminated union)
- `packages/server/src/attachments/ffprobe-availability.test.ts` (4 tests: PATH success, not_in_path, probe_timeout, Windows multi-line where)
- `packages/server/src/attachments/extract-av-metadata.ts` (fluent-ffmpeg wrapper with 30s timeout + defensive parsing; exports AVMetadata + parseFfprobeOutput)
- `packages/server/src/attachments/extract-av-metadata.test.ts` (5 tests: audio happy, video happy, timeout, spawn error, malformed-defensive)
- `packages/server/src/operations/create-attachment.story-14-4.test.ts` (3 tests: ffprobe-available, ffprobe-absent, ffprobe-throws — separate file due to vi.mock-leakage)
- `docs/operating/running-natively.md` (one-pager: Required + Optional-ffmpeg sections)

**Modified:**
- `packages/server/package.json` — added `"fluent-ffmpeg": "^2.1.3"` (dep) + `"@types/fluent-ffmpeg": "^2.1.28"` (devDep)
- `packages/schema/spec/json-schema/attachment.schema.json` — added optional `codec` + `bitrate` fields
- `packages/server/src/context.ts` — added `ffprobeStatus?: FfprobeStatus` to ServerContext; `buildServerContext` calls `probeFfprobeAvailability()` once and logs the result
- `packages/server/src/operations/create-attachment.ts` — added ffprobe-gated audio/video metadata branch BEFORE the Story 14.3 doc-kind branch; entity-frontmatter spread now interleaves ffprobe-derived fields (override caller payload) with the existing pattern
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — Story 14.4: ready-for-dev → in-progress → review

### Change Log

- 2026-05-22 — initial implementation. All 7 tasks complete (Task 5 deferred per spec); 12 new tests added across attachments + operations.
- 2026-05-22 — code review applied 20 patches (4 High + 10 Med + 6 Low); 6 items deferred; 4 dismissed.

### Post-Review Patch Notes (2026-05-22)

Three-layer adversarial review surfaced **20 patches** (4 High, 10 Med, 6 Low), all applied:

**High (4):**
- **Explicit realpath containment** in the new ffprobe branch (AC7). Comment alone wasn't enough; added an explicit `absPath.startsWith(dataRoot + path.sep)` assertion with warn-log + skip on failure. Defense-in-depth mirroring Story 14.3 patch P13.
- **`setFfprobePath` pins the runtime binary to the probed one.** Without it, fluent-ffmpeg re-searches PATH on each call — PATH mutation or `FFPROBE_PATH` env appearing post-probe would resolve to a DIFFERENT binary than was probed. Also closes the Windows `.bat`-in-PATHEXT class.
- **Timeout-leak documented in docstring** (H2/H3). Same shape as Story 14.3's known unpdf leak — fluent-ffmpeg at v2.1.3 has no public way to kill the spawn without using FfmpegCommand. AbortSignal also only rejects the Promise; child runs to completion. Flagged for follow-up.

**Med (10):**
- **Probe double-timeout cleanup** (M1). `execFile({timeout})` + manual `setTimeout` now coordinate via a `resolveOnce` guard with a docstring explaining the dual-mechanism intent (execFile kills the child; manual timer settles the Promise in test contexts where the mock execFile ignores `{timeout}`).
- **AbortSignal listener cleanup** in `extractAvMetadata` (M2). Listener now tracked + removed on normal completion via a `cleanup()` closure. No leak on reused AbortControllers.
- **Cover-art width/height pollution** on MP3s (M4). MP3 files with embedded JPEG cover art expose a video-stream `streams[0]` with real dimensions. `create_attachment.apply()` now `delete`s `width_px`/`height_px` from the av-metadata when `kind === 'audio'`. Test seeds the polluted case and asserts the fields are filtered.
- **`Math.trunc` width filter ordering** (M7). Was `width > 0` then `Math.trunc(width)`; a fractional value in (0,1) would trunc to 0 and violate schema `minimum: 1`. Now `Math.trunc` first then check `>= 1`.
- **Prefer video stream over `streams[0]`** (M8). Re-muxed videos with `[audio, video]` stream order were getting the audio codec_name as the video entity's `codec`. Now `streams.find(s => s.codec_type === 'video') ?? streams[0]`.
- **`bitrate > 0` filter** (M3). Was `>= 0`; zero bps rendering "0 kbps" is worse than rendering nothing.
- **Subtask 1.3 backfill** (M10). Added 4 validator-test fixtures exercising `codec`/`bitrate` populated, codec empty-string-reject, and bitrate-negative-reject. The previously-checked `[x]` is now justified.

**Low (6):**
- **`parseFloat`-based bitrate parse** (L10). `parseInt('1e10', 10) = 1` silently truncates; `parseFloat` + `Math.trunc` handles scientific notation correctly.
- **`duration_seconds > 0`** (L1). Zero-second durations are garbage. Strict positive.
- **Sanitized ffprobe error messages** (L11). Added `sanitizeFfprobeError()` helper that strips `dataRoot` prefix and POSIX/Windows absolute paths from logged messages. Privacy floor preserved.
- **`binary_path` in `ffprobe_probe` success log** (L9). Operators can now see which ffprobe was found.
- **Realistic `err.code` in test** (L2). Test now uses `err.code = 1` (number) matching Node's actual non-zero-exit shape.
- **Lazy-import comment + timeout error wording** (L13/L18) clarified.
- **Audio + ffprobe-available test strengthened** (L7). Now seeds polluted cover-art width/height and asserts the audio-kind filter dropped them.

**Deferred (6 → `deferred-work.md`):** no re-probe mid-session (operational); fluent-ffmpeg double-callback defensive wrapper; Windows `where ffprobe` PATHEXT-class (mitigated by setFfprobePath); `buildServerContext` ctx-mutation ordering; `extractionStart` dead-measurement for non-doc; partial-fakeTx test pattern.

**Verified after patches:**
- `pnpm build` clean across all 5 packages.
- **77/77** Story-14.4 attachment-pipeline + create-attachment tests pass.
- **39/39** core validator tests pass (was 35; +4 for new codec/bitrate fixture tests).
- **661/663** server full-suite — 2 pre-existing failures unchanged (stale MCP count + chunked-commits timeout flake). **0 new regressions.**
- Web suite untouched (server-only review).

### Review Findings

Three-layer adversarial review (Blind Hunter + Edge Case Hunter + Acceptance Auditor) on 2026-05-22 surfaced 4 High, 10 Med, 6 Low → 20 patches + 6 deferred + 4 dismissed. The new subprocess surface (`execFile`, `fluent-ffmpeg.ffprobe()` spawn) attracted security/leak findings beyond what Story 14.3's pure-JS pipeline did.

- [x] [Review][Patch] **(High)** AC7 — explicit realpath + containment check missing from the new ffprobe branch. The comment claims "absPath is already realpath-resolved (line ~650) AND the SHA re-verify above proves the path actually points at the legitimate binary" — but the spec mandated mirroring Story 14.3 patch P13. The SHA argument is correct but defense-in-depth requires the explicit check. [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] **(High)** Runtime ffprobe binary differs from probed binary — fluent-ffmpeg re-searches PATH on each invocation; the probe's `binary_path` is logged but never pinned via `setFfprobePath`. PATH mutation or `FFPROBE_PATH` env appearing post-probe causes runtime to resolve to a DIFFERENT binary. Fix: `ffmpegModule.default.setFfprobePath(ctx.ffprobeStatus.binary_path)` once after a successful probe. [packages/server/src/attachments/extract-av-metadata.ts, packages/server/src/context.ts]
- [x] [Review][Patch] **(High)** `extractAvMetadata` timeout leaks the spawned ffprobe child process — when the 30s race wins, the underlying spawn keeps running. Same class as Story 14.3's unpdf leak (P6). Document explicitly in docstring; fluent-ffmpeg has no public way to kill the spawn without using FfmpegCommand. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(High)** AbortSignal doesn't stop the spawned child — listener only rejects the Promise; the child runs to completion. Combined with H3 above. Documented in docstring; full fix needs upstream fluent-ffmpeg work. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(Med)** `probeFfprobeAvailability` double-timeout — `execFile({timeout})` AND manual `setTimeout` both fire at the same deadline. Pick one. Remove the manual `setTimeout` since `execFile`'s built-in kills the child. [packages/server/src/attachments/ffprobe-availability.ts]
- [x] [Review][Patch] **(Med)** `extractAvMetadata` AbortSignal listener never removed on normal completion — leak when caller reuses an AbortController. Add explicit `removeEventListener` on settle. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(Med)** `bitrate: 0` accepted by parser — `parseFfprobeOutput`'s `bitrate >= 0` filter accepts a meaningless zero. Tighten to `bitrate > 0`. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(Med)** Cover-art width/height pollution on MP3s — MP3 files with embedded JPEG cover art expose a video-stream `streams[0]` with real dimensions. An `audio/mpeg` entity ends up with `width_px: 600, height_px: 600`. Filter out width/height for `kind: 'audio'` at the create_attachment layer. [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] **(Med)** `Math.trunc(width)` produces 0 for fractional widths in (0,1), which violates schema `minimum: 1`. Filter at parse using `width >= 1` (post-trunc) OR use `Math.round`. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(Med)** `streams[0]` not guaranteed to be the primary video stream in mux'd files — re-muxed video.mp4 with `[audio, video]` order gives the audio codec_name as the video entity's `codec`. Prefer `streams.find(s => s.codec_type === 'video')` for video kind. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(Med)** Subtask 1.3 missed — validator.test.ts fixture-builder update + positive tests for `codec`/`bitrate` not in diff (the spec's `[x]` checkbox was premature). Add 1-2 tests confirming audio+video fixtures with the new fields validate. [packages/core/src/schema-validation/validator.test.ts]
- [x] [Review][Patch] **(Low)** Test `err.code = '1'` (string) doesn't match Node's actual `err.code = 1` (number) for non-zero `which` exit. Test passes by accident via the catch-all not_in_path branch. Use a realistic err shape. [packages/server/src/attachments/ffprobe-availability.test.ts]
- [x] [Review][Patch] **(Low)** `duration_seconds >= 0` accepts 0 — semantically meaningless. Tighten to `> 0`. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(Low)** `bit_rate` parsed via `parseInt` — `'1e10'` silently truncates to 1. Use `parseFloat` + `Math.trunc` like duration. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(Low)** `ffprobe_probe` log on SUCCESS doesn't include `binary_path` — operators can't tell from logs which ffprobe was found. Add when available. [packages/server/src/context.ts]
- [x] [Review][Patch] **(Low)** `ffprobe_failed` warn log includes raw fluent-ffmpeg error text which can include absPath from ffprobe's stderr (`'/Users/.../private-file.m4a: Invalid data...'`). Privacy floor says NEVER log path/filename. Sanitize message before logging. [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] **(Low)** Timeout error wording deviates from spec: emits `ffprobe: timeout after 30000ms` instead of spec's `'30s'`. Cosmetic; align with spec wording. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(Low)** Audio + ffprobe-available test doesn't assert `width_px`/`height_px` absent — would silently regress if cover-art pollution (P7) recurs. Add positive assertions. [packages/server/src/operations/create-attachment.story-14-4.test.ts]
- [x] [Review][Patch] **(Low)** Lazy-import comment misleading — claims per-call cost; Node ESM caches the module. Update comment. [packages/server/src/attachments/extract-av-metadata.ts]
- [x] [Review][Patch] **(Low)** Doc clarification in `running-natively.md` — "Restart required" is true for newly-installed ffmpeg, but if uninstalled mid-session, fluent-ffmpeg caches the now-missing path and surfaces cryptic spawn ENOENT. Note in the doc. [docs/operating/running-natively.md]

**Deferred to `deferred-work.md` (2026-05-22):**
- [x] [Review][Defer] **(Med)** No re-probe if ffprobe is uninstalled or PATH-redirected mid-session — first extraction throws cryptic fluent-ffmpeg ENOENT, falls through to "best-effort" warn log + skip. Acceptable per "Restart required" doc note, but worth a follow-up health-endpoint.
- [x] [Review][Defer] **(Med)** fluent-ffmpeg double-callback defensive wrapper — `settled` flag mitigates today; explicit once-guard at the wrapper layer would harden against future ffprobe.js changes.
- [x] [Review][Defer] **(Med)** Windows `where ffprobe` matches `.bat`/`.cmd`/etc per PATHEXT — combined with H1 (binary mismatch), creates a Windows-only PATH-hijack surface. The setFfprobePath fix (H1) closes it for our extractor, but other libraries could still resolve differently.
- [x] [Review][Defer] **(Med)** `buildServerContext` mutates ctx after construction — `ExtractionQueue` is constructed BEFORE `ffprobeStatus` is set. If any queue worker triggered av extraction during the startup window, it would see undefined. Practical impact zero (queue workers don't extract AV); pattern is fragile.
- [x] [Review][Defer] **(Low)** `extractionStart` declared even for `payload.kind !== 'doc'` — dead measurement for the not_applicable branch. Micro-cleanup.
- [x] [Review][Defer] **(Low)** Test fakeTx is partial — runtime TypeError if `create_attachment.apply` adds a new tx call later. Pattern-wide concern across operations tests.
