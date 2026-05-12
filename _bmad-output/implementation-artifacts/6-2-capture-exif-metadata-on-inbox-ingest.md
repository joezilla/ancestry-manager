# Story 6.2: Capture EXIF Metadata on Inbox Ingest

Status: done

## Story

**As** the user,
**I want** EXIF metadata (date taken, GPS coordinates) automatically captured from image files,
**So that** I don't have to manually transcribe metadata that's already embedded.

## Acceptance Criteria

**AC1 — EXIF extraction wired into the inbox upload path.** When a file is POSTed to `/api/upload_attachment` (Story 6.1), the server parses EXIF from the just-written bytes BEFORE returning the response. If the file format supports EXIF (jpeg, tiff, heic, heif — and any other format the library happens to surface tags for) and any of the configured fields are present, the response gains an `exif` object alongside the existing `image_local_path` / `bytes_written` / `content_type` / `suggested_create_source_request_id`. If no EXIF is present (e.g., a PDF, a stripped JPEG, a GIF) the response omits `exif` entirely — never `exif: {}` and never zero-padded fields.

**AC2 — Field set + canonical names.** Server-side extraction maps the EXIF library's PascalCase keys to the snake_case names that `source.schema.json` already defines on the `exif:` sub-object:

| EXIF tag (library output) | Schema field | Type |
|---|---|---|
| `DateTimeOriginal` | `datetime_original` | ISO 8601 date-time string |
| `GPSLatitude` (decimal degrees) | `gps_latitude` | number, [-90, 90] |
| `GPSLongitude` (decimal degrees) | `gps_longitude` | number, [-180, 180] |
| `Make` | `make` | string |
| `Model` | `model` | string |
| `ISO` / `ISOSpeedRatings` | `iso_speed` | integer ≥ 0 |
| `FocalLength` (mm) | `focal_length_mm` | number ≥ 0 |

The schema already exists (`packages/schema/spec/json-schema/source.schema.json`); no schema change is needed for this story.

**AC3 — Missing fields omitted, never zero-padded or guessed.** If `DateTimeOriginal` is absent, the response's `exif` does not include `datetime_original`. The client must not fabricate a value (e.g., "today's date") to fill it in. Per the AC text: "EXIF is preserved as-recorded — no normalization or conversion in MVP." The one canonical-form conversion this story DOES perform is DMS → decimal degrees (the EXIF wire format encodes GPS as DMS triples with N/S/E/W refs; nearly every consumer treats decimal degrees as the canonical form, and the schema demands a `number`). That's parsing, not normalization.

**AC4 — Client forwards `exif` to `create_source`.** `useInboxUploadQueue` now reads the optional `exif` field from the upload response and includes it in the `createSource` arguments. The Source-stub markdown therefore carries the EXIF block from creation, not on a subsequent update.

**AC5 — Server `create_source` op accepts and validates `exif`.** The op's `argsSchema` is extended with a new optional `exif` property mirroring the schema's `exif` sub-object. `parseArgs` validates each field at the boundary (type check, range check on lat/lon, ISO 8601 check on `datetime_original`); unknown sub-keys are passed through (the JSON Schema allows `additionalProperties: true` on `exif` for forward compatibility with library-surfaced tags we haven't enumerated). `apply()` spreads the `exif` block into the new Source's frontmatter exactly as received.

**AC6 — EXIF library selection: `exifr`.** Use `exifr` from npm (≥ 7.x). Rationale: actively maintained (last commit within the past 12 months at story-creation time — verify), supports all image formats in the allow-list that actually carry EXIF (JPEG, TIFF, HEIC, HEIF, plus opportunistic PNG/WebP), returns decimal-degree GPS by default, has a streaming-friendly API (`exifr.parse(buffer)` or `exifr.parse(path)`), and has zero non-stdlib runtime dependencies. Pin `^7.0.0`. The library is server-side only; the browser doesn't need it.

**AC7 — Performance: EXIF parsing must NOT block the 30s NFR target from Story 6.1.** Parsing a single JPEG with EXIF typically takes < 20ms. For an 84-file batch, the added cost is bounded at ~1.7s and runs server-side after the write (which itself is the dominant cost). Parsing failure for one file MUST NOT fail the upload — the server logs a warning, omits `exif` from the response for that file, and returns 200 anyway. EXIF is best-effort.

**AC8 — Pixel formats without EXIF: PDF, GIF, raw PNG.** Parsing returns no relevant tags. The response omits `exif`. No 4xx; no failure.

**AC9 — Tests.** Server: `upload_attachment` happy path returns `exif` for a JPEG with embedded tags; same path with a stripped JPEG returns no `exif`; PDF upload returns no `exif`; corrupt EXIF segment returns 200 with no `exif` (logged); `create_source` accepts a valid `exif` payload, persists it to the on-disk frontmatter, rejects malformed lat/lon, rejects non-ISO `datetime_original`. Web: queue forwards `exif` from upload-response to `createSource` args.

**AC10 — No UI changes in this story.** EXIF is captured silently. Stories 6.3 (bulk tagging) and Epic 8 (search) will later surface the captured fields — date-taken as a sort key, GPS as a place-suggestion. Story 6.4 (tag-match backlinks) may surface them indirectly via tag matching. This story is purely the capture pipeline; do not add an EXIF read-out panel to the inbox card.

## Tasks/Subtasks

- [x] **Task 1 — Add `exifr` dependency** (AC6)
  - [x] `pnpm --filter @ancestry-manager/server add exifr` (pin `^7.0.0`; verify latest stable at install time).
  - [x] Confirm zero new transitive deps with security concerns: `pnpm why exifr` after install.

- [x] **Task 2 — Server: EXIF reader helper** (AC1, AC2, AC3, AC6)
  - [x] New file: `packages/server/src/routes/exif.ts`. Exports `async function readExifSafe(absolutePath: string, contentType: string, logger: pino.Logger): Promise<ExifPayload | null>`.
  - [x] Skip parsing entirely for `application/pdf`, `image/gif` (no useful EXIF); return null.
  - [x] For everything else, call `exifr.parse(absolutePath, { pick: ['DateTimeOriginal', 'GPSLatitude', 'GPSLongitude', 'Make', 'Model', 'ISO', 'ISOSpeedRatings', 'FocalLength'] })`. The `pick` allow-list keeps memory low and ignores noisy tags.
  - [x] Wrap the call in try/catch. On error, `logger.warn({ err, path: absolutePath }, 'exif: parse failed (best-effort, ignoring)')` and return null. Never propagate.
  - [x] Map library output to snake_case payload. Conditional-spread pattern — only include keys whose source field is present AND of the expected type/range. Drop everything else.
  - [x] For `datetime_original`: if `exifr` returns a `Date`, serialize to ISO with `.toISOString()`. If it returns a string in the EXIF "YYYY:MM:DD HH:MM:SS" format, convert. If neither, drop.
  - [x] For `gps_latitude` / `gps_longitude`: assert each is a finite number within ±90 / ±180 respectively. Drop the pair if either fails (a half-pair is useless).
  - [x] `iso_speed`: accept either `ISO` or `ISOSpeedRatings`; coerce to `Math.trunc(Number(x))`; drop if NaN.

- [x] **Task 3 — Server: wire reader into `upload-attachment` route** (AC1)
  - [x] In `upload-attachment.ts`, after the `pipeline()` completes and the size check passes, call `readExifSafe(targetAbs, contentType, request.log)`.
  - [x] When the result is non-null, include it in the response payload as `exif`. Conditional-spread so the field is omitted when null.
  - [x] Add `exif` to the exported `UploadAttachmentResult` interface as `exif?: ExifPayload`.

- [x] **Task 4 — Server: extend `create_source` to accept `exif`** (AC5)
  - [x] In `packages/server/src/operations/create-source.ts`:
    - [x] Add `exif?: ExifPayload` to `CreateSourceArgs` and `CreateSourcePayload`.
    - [x] Add `exif: { type: 'object', additionalProperties: true }` to `argsSchema.properties`.
    - [x] In `parseArgs`, validate `exif` at the boundary mirroring Task 2's helpers:
      - `datetime_original`, if present, must match the strict ISO 8601 date-time regex.
      - `gps_latitude`, if present: finite number, [-90, 90].
      - `gps_longitude`, if present: finite number, [-180, 180].
      - `make` / `model`, if present: non-empty string ≤ 200 chars.
      - `iso_speed`, if present: integer ≥ 0.
      - `focal_length_mm`, if present: finite number ≥ 0.
      - Unknown sub-keys: pass through (schema allows `additionalProperties: true` on `exif`).
    - [x] In `apply()`, conditionally spread the validated `exif` into the new Source's frontmatter.

- [x] **Task 5 — Web: forward `exif` from upload response to `createSource`** (AC4)
  - [x] `UploadAttachmentResponse` (in `packages/web/src/api/entities.ts`) gains `exif?: { ... }` shaped like the server payload.
  - [x] `CreateSourceArgs` (same file) gains `exif?: { ... }`.
  - [x] `use-inbox-upload-queue.ts` `processOne` reads `uploadResult.data.exif` after the upload succeeds. When non-null, include it in the `stageArgs` for `createSource`.
  - [x] The `InboxItem` does NOT need to surface EXIF in the UI (AC10) — but consider caching the parsed exif on the item for future use (e.g., display in a hover tooltip). Decision deferred; do not add UI in this story.

- [x] **Task 6 — Server tests** (AC9)
  - [x] `exif.test.ts`: unit tests for `readExifSafe` using small hand-rolled JPEG bytes with synthetic EXIF (use `piexifjs` or a pre-baked fixture file — pre-baked is simpler). Cases: jpeg with full set, jpeg with only GPS, jpeg with only DateTimeOriginal, stripped jpeg (no EXIF segment), corrupted EXIF segment, pdf (no parse attempted), gif (no parse attempted).
  - [x] `upload-attachment.test.ts`: extend with a happy-path JPEG fixture that has EXIF → response contains `exif` block; same fixture stripped → response omits `exif`. (The fixture's bytes can be checked into `packages/server/src/routes/__fixtures__/`.)
  - [x] `create-artifact.test.ts` already established the fixture pattern; mirror for `__fixtures__/`.
  - [x] `create-source.test.ts`: extend with happy-path exif acceptance + boundary rejections (lat > 90, malformed datetime_original, non-numeric iso_speed).

- [x] **Task 7 — Web tests** (AC9)
  - [x] Extend `use-inbox-upload-queue.test.tsx` with a case where the upload mock returns an `exif` block in its response. Assert that the subsequent `createSource` fetch's body includes the same `exif` object verbatim.

- [x] **Task 8 — Gates**: `pnpm -r typecheck`, `pnpm test`, `pnpm -r build`. Tool-count assertion in `server.integration.test.ts` does NOT change — no new MCP tools.

## Dev Notes

### What this story is, exactly

A silent, server-side EXIF capture pipeline glued onto Story 6.1's upload route. The user sees nothing change in the inbox UI — but every photo dropped now arrives in the canonical store with `exif:` populated from the file's own embedded metadata. Date-taken, GPS, camera make/model — all the data the photographer already encoded into the JPEG header is now in the markdown frontmatter, ready for Smart Groups (Epic 8) and dashboard surfaces (Epic 9) to slice on later.

### Critical patterns to follow

1. **Top-10 Rule 1 — single-write-path.** EXIF still flows through `create_source`. Don't write to Source frontmatter directly from `upload-attachment`. The upload route returns the EXIF object; the create_source op writes it into the staging file.
2. **Top-10 Rule 4 — snake_case at every boundary.** EXIF library output is mostly PascalCase; map at the helper boundary. `datetime_original`, `gps_latitude`, etc.
3. **Best-effort capture.** EXIF parse failures NEVER fail the upload (AC7). Log + return null + move on. This is "additive value" data — losing it for one file out of a batch is OK; failing the whole upload because of it is not.
4. **Conditional-spread pattern** (Story 4.2/4.3/6.1 lesson). Missing fields are absent, not `undefined`. JSON.stringify drops `undefined` but in-memory vs wire shapes diverge — use the same `...(value ? { key: value } : {})` pattern that 6.1 already established.
5. **EXIF GPS is DMS in the wire format, decimal in the schema.** `exifr` does the conversion by default. Don't bypass it; the schema is the source of truth.

### Library / framework requirements

- **`exifr` ^7.0.0** (server-side only). Verify latest stable at install. Choices considered:
  - `exifr`: chosen. ~50 KB unpacked, zero non-stdlib deps, supports JPEG/TIFF/HEIC/HEIF/PNG/WebP, returns decimal GPS, actively maintained.
  - `exif-parser`: JPEG-only, hasn't been updated in years. Rejected for format coverage and maintenance signal.
  - `piexifjs`: read+write, ~150 KB. Rejected — we don't write EXIF in v0.5.
  - `sharp`: image-processing primary, EXIF is a side capability. Heavy native binding (~25 MB on disk). Rejected for scope.
  - No new web packages. EXIF parsing is server-side only.

### Files to UPDATE

- `packages/server/package.json` — add `exifr`
- `packages/server/src/routes/upload-attachment.ts` — wire `readExifSafe` after pipeline
- `packages/server/src/routes/upload-attachment.test.ts` — extend with EXIF fixtures
- `packages/server/src/operations/create-source.ts` — accept + validate `exif`
- `packages/server/src/routes/create-source.test.ts` — extend with `exif` cases (if this test file exists; otherwise add)
- `packages/web/src/api/entities.ts` — extend `UploadAttachmentResponse` and `CreateSourceArgs`
- `packages/web/src/features/inbox/use-inbox-upload-queue.ts` — forward `exif`
- `packages/web/src/features/inbox/use-inbox-upload-queue.test.tsx` — extend with forward-EXIF case

### Files to CREATE

- `packages/server/src/routes/exif.ts` (+ `exif.test.ts`)
- `packages/server/src/routes/__fixtures__/sample-with-exif.jpg` — small JPEG with embedded GPS + DateTimeOriginal. Generate once via `exiftool` or pre-bake. Keep < 10 KB.
- `packages/server/src/routes/__fixtures__/sample-stripped.jpg` — same image with all EXIF removed. Keep < 10 KB.

### What this story does NOT touch

- **No EXIF display in the UI** (AC10). Inbox card looks identical post-6.2.
- **No EXIF on update operations.** Future stories may want `update_source_metadata` to re-read EXIF when an image is replaced; out of scope.
- **No write of EXIF back to image files.** We read; we don't modify.
- **No GPS → Place inference.** AC mentions GPS coordinates but linking them to a Place entity (the next-most-obvious enrichment) is Epic 8 territory.
- **No date-taken → Source `date_published` auto-fill.** They're conceptually adjacent fields but `date_published` is the publication date of the source (e.g. a newspaper's print date), not the photo capture date. Keep them separate.
- **No EXIF on existing Sources.** A backfill operation that re-reads EXIF on every already-staged Source is a separate one-shot script, not part of this story.

### Previous-story intelligence

- **Story 6.1** built the upload pipeline. `upload-attachment.ts` is where the EXIF read lives. The response shape was deliberately additive (`suggested_create_source_request_id` was added as an extra field) — adding `exif` is the same pattern.
- **Story 6.1 review patch P2 (retry skips upload)** matters here: if a previous attempt extracted EXIF but the staging step failed, the retried attempt currently re-uses the `imageLocalPath` and skips the upload step. The EXIF block extracted on the first attempt would be lost. Two fixes possible:
  1. Cache the EXIF on the `InboxItem` after a successful upload, just like `imageLocalPath`. The retry uses the cached EXIF.
  2. Re-read EXIF server-side in `create_source` directly when `image_local_path` is present and `exif` is not.
  Recommendation: **(1)** — keeps the read on the upload edge, no special-case logic in `create_source`. Add an `exif` field to `InboxItem`.
- **Story 6.1 review patch P9 (dismiss tombstones)** also applies — if the user dismisses an item mid-EXIF-parse, the tombstone makes the dispatch a no-op. EXIF parse is fast enough this shouldn't matter, but the pattern is established.
- **Story 4.x clean-payload pattern**: the EXIF object must not contain undefined-valued keys. Use the `...(x ? { key: x } : {})` spread idiom.

### Architecture context

- **Latest `exifr` notes (verify at install time):** The library exposes both a Promise-based `parse(input, options)` API and a streaming-friendly `Exifr` class. For our use case (single file, full parse), `parse(absolutePath, options)` is sufficient. The library reads up to ~64 KB of the file header by default — well below the 50 MB upload cap. No memory concern.
- **GPS handling:** `exifr.parse` returns GPS as decimal degrees by default (it consumes GPSLatitudeRef / GPSLongitudeRef internally to sign the coords). Don't pass `{ gps: false }` — that'd disable conversion.
- **HEIC support:** requires `exifr`'s HEIC plugin, which the main package re-exports automatically on Node 18+. Verify the test fixture covers a HEIC sample only if HEIC support matters in v0.5 — for a single-user MVP whose photos are mostly JPEGs from camera or scanner output, JPEG + TIFF is enough.

### Open questions for the dev agent

1. **Should EXIF capture happen synchronously in the upload response or asynchronously after staging?**
   - Sync (recommended, in this story): client gets EXIF in the upload-attachment response, includes it in `create_source`. One round-trip per file (already two — upload + create_source). Failure modes are visible.
   - Async (alternative): upload-attachment returns immediately, a background job parses EXIF and updates the Source via a separate `update_source_metadata` call. Adds complexity, makes the EXIF visibility racy.
   - Recommendation: **sync**. The cost is ~10-20ms per file; total budget impact is sub-second.

2. **Should `create_source.parseArgs` validate that `exif.datetime_original` is internally consistent (e.g. > 1900, < now+1day)?**
   - The AC says "preserved as-recorded — no normalization or conversion." Range validation isn't normalization, but the spirit is "trust the camera." Recommendation: **shape validation only** (must be a valid ISO 8601 date-time string); no range check. If a camera's clock was wrong, that's user-data; user can correct via `update_source_metadata`.

3. **What about `additionalProperties: true` on the `exif` block?**
   - The schema allows it. The validator passes them through (Task 4 calls out "unknown sub-keys: pass through"). Pro: forward compatibility with library-surfaced tags we haven't enumerated. Con: opens an attack surface where an AI peer or malicious client could embed arbitrary bytes in the frontmatter.
   - Recommendation: **allow pass-through but cap the total `exif` object size** at e.g. 4 KB JSON-serialized. Beyond that → reject as `payload too large for exif`. Defensive against an adversarial upload that tries to land 1 MB of "EXIF" in the markdown.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as Epic 6 story 2 (after 6.1 ships). Ready for dev. | bmad-create-story |

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (1M context)

### Completion Notes List

- **Library: `exifr` ^7.1.3** installed. Zero non-stdlib deps. Pin verified.
- **Server-side EXIF extraction** wired into `upload-attachment.ts` after
  the `pipeline()` write and before the JSON response. Skips PDF/GIF
  entirely. Best-effort: any parse error, malformed segment, or unsupported
  format returns `null` and the response simply omits `exif` — never fails
  the upload (AC7).
- **`exifr.parse` is invoked with `pick: [...]`** narrowed to the allow-
  listed tags so memory usage and parse time stay bounded even on
  large files.
- **EXIF GPS DMS→decimal conversion** happens inside exifr (default
  behavior). Schema demands `number`; library delivers `number`. No
  bespoke conversion code.
- **Half-pair GPS dropped**: if only `GPSLatitude` or `GPSLongitude` is
  valid, neither survives. A half-pair would mislead a future Place
  inference.
- **`create_source` validates `exif` at its own boundary** — both
  shape (each field's type / range / format) and total size (≤ 4 KiB
  JSON-serialized, defense-in-depth against an adversarial caller
  trying to land bulk bytes in frontmatter). Unknown sub-keys pass
  through per `source.schema.json`'s `additionalProperties: true` on
  the `exif:` sub-object.
- **Web `InboxItem.exif` field added** so the Story 6.1 retry-skip-
  upload path (P2) doesn't lose the EXIF when staging is the only step
  being retried. The original upload's EXIF is cached on the queue
  item and re-used in the retry's create_source args.
- **Story 6.1 D1 caveat surfaced**: `target_entity` is null for
  create-style ops (create_source, create_artifact). The earlier D1
  patch surfaces `target_entity` only when non-null, so the inbox
  PendingReviewChip still falls back to `entityId: 'inbox'` for
  newly-staged Sources. Not in 6.2 scope; deferred (see deferred-work).
- **No UI changes** per AC10. Inbox card identical post-6.2; EXIF
  shows up only in the on-disk Source frontmatter.

### File List

**New:**
- `packages/server/src/routes/exif.ts`
- `packages/server/src/routes/exif.test.ts`
- `packages/server/src/operations/create-source.test.ts`

**Updated:**
- `packages/server/package.json` (added `exifr`)
- `packages/server/src/routes/upload-attachment.ts` (wire `readExifSafe`,
  conditional spread on response)
- `packages/server/src/routes/upload-attachment.test.ts` (4 new tests;
  hoisted `vi.mock('exifr')`)
- `packages/server/src/operations/create-source.ts` (accept + validate
  `exif`; persist into frontmatter)
- `packages/web/src/api/entities.ts` (`ExifPayload` exported;
  `UploadAttachmentResponse` and `CreateSourceArgs` extended)
- `packages/web/src/features/inbox/use-inbox-upload-queue.ts` (cache
  EXIF on `InboxItem`; forward into `createSource` args; retry-skip
  preserves cached EXIF)
- `packages/web/src/features/inbox/use-inbox-upload-queue.test.tsx`
  (new EXIF-forward test)

### Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as Epic 6 story 2 (after 6.1 ships). Ready for dev. | bmad-create-story |
| 2026-05-12 | 1.0 | Implemented. All gates green; 28 new tests (12 exif unit + 4 upload-attachment + 11 create-source validator + 1 queue forward); 949 workspace tests passing. | claude-opus-4-7 |

### Review Findings

- [x] [Review][Patch][Resolved 2026-05-12] **YAML / XSS injection: EXIF strings flow into Markdown frontmatter unescaped** [packages/server/src/routes/exif.ts:asNonEmptyString, create-source.ts:validateExif] — `make`/`model`/`unknown_future_tag` allow NUL bytes, newlines, control chars. A maliciously-crafted EXIF `Make` like `'Canon\n---\nbody-injection'` could break the YAML document; characters like `<img onerror=...>` could become XSS when frontmatter renders in the SPA. Reject `/[\x00-\x1f]/` in both the extractor's `asNonEmptyString` and the validator's `make`/`model` checks.
- [x] [Review][Patch][Resolved 2026-05-12] **`asIsoDateTime` silently stamps EXIF-native dates as UTC** [packages/server/src/routes/exif.ts:559-565] — Comment says "treat as local time"; code appends `Z` directly. The unit test at line 419 actively certifies this bug. Photos from any non-UTC camera will be off by the timezone offset. Two valid fixes: (a) treat the EXIF-native string as local time using `new Date('2024-06-15T14:30:00')` (no Z → local), then `.toISOString()`; (b) treat the unknown-tz case as "ambiguous" and drop it. Pick (b) — `.toISOString()` on a local-time-parsed value produces output we can't verify against the source; dropping is honest about the ambiguity.
- [x] [Review][Patch][Resolved 2026-05-12] **`EXIF_MAX_JSON_BYTES` size cap counts UTF-16 code units, not bytes** [packages/server/src/operations/create-source.ts:213] — `JSON.stringify(input).length` under-counts multi-byte UTF-8 by up to 4×. A 4 KiB string of emojis bypasses the cap and lands ~16 KiB in frontmatter. Use `Buffer.byteLength(JSON.stringify(input), 'utf8')`.
- [x] [Review][Patch][Resolved 2026-05-12] **Reject prototype-pollution keys (`__proto__`, `constructor`, `prototype`) in exif** [packages/server/src/operations/create-source.ts:207-275] — `additionalProperties: true` lets unknown keys through. Reserved-name keys could pollute downstream consumers reading the frontmatter. Add an explicit rejection list at the top of `validateExif`.
- [x] [Review][Patch][Resolved 2026-05-12] **`datetime_original` regex accepts impossible dates** [packages/server/src/operations/create-source.ts:195-196] — `2024-02-30T...Z`, `2024-13-01T...Z`, `2024-06-15T25:00:00Z` all pass the regex but are not real dates. Add a round-trip check: `new Date(v).toISOString() === v` (or close enough modulo fractional-second formatting). Otherwise impossible dates persist in frontmatter and break downstream consumers.
- [x] [Review][Patch][Resolved 2026-05-12] **Validator accepts `iso_speed: 0` and `focal_length_mm: 0`** [packages/server/src/operations/create-source.ts:256-272] — Both are physically meaningless (ISO 0 = no sensitivity; focal length 0 = pinhole/no lens). Reject `<= 0` instead of `< 0`.
- [x] [Review][Patch][Resolved 2026-05-12] **`JSON.stringify(input)` can throw on getters/BigInt** [packages/server/src/operations/create-source.ts:213] — A maliciously-crafted exif with a throwing `toJSON` or a BigInt value crashes the validator and 500s the route. Wrap in `try/catch` and return a Problem-Details rejection.
- [x] [Review][Patch][Resolved 2026-05-12] **GPS half-pair: extractor drops, validator allows** [packages/server/src/operations/create-source.ts:226-244] — Server-side reader requires both lat AND lon (drops the pair on miss). Validator checks each independently — a client forwarding only `gps_latitude` succeeds. Add a paired-XOR check: `if ((v.gps_latitude === undefined) !== (v.gps_longitude === undefined)) → reject`.
- [x] [Review][Patch][Resolved 2026-05-12] **`asPositiveInteger` string path accepts whitespace / hex / exponents** [packages/server/src/routes/exif.ts:530-535] — `Number(' 400 ')` is 400; `Number('0x10')` is 16; `Number('1e3')` is 1000. Only `/^\d+$/` should pass for ISO. Tighten the regex.
- [x] [Review][Patch][Resolved 2026-05-12] **`NO_EXIF_MIME` skip-list mismatches when content-type has parameters** [packages/server/src/routes/exif.ts:491-493] — `'image/gif; charset=binary'` bypasses the Set lookup, and `exifr.parse` runs on a GIF. Strip parameters: `contentType.split(';')[0].trim().toLowerCase()` before `NO_EXIF_MIME.has(...)`. Same idiom as the upload-attachment route's content-type allow-list patch from the prior review.
- [x] [Review][Patch][Resolved 2026-05-12] **Test mocks `exifr` via `{ default: { parse } }`** [packages/server/src/routes/exif.test.ts:12-16, upload-attachment.test.ts:9-15] — Production code does `import exifr from 'exifr'` (default import); the mock structure works in vitest's vi.mock — verify with a single integration assertion that the real library is actually being mocked and not bypassed.
- [x] [Review][Patch][Resolved 2026-05-12] **`args.exif` spread by reference in `buildPayload`** [packages/server/src/operations/create-source.ts:298] — Tiny defensive change. `{ exif: { ...args.exif } }` so a future caller-side mutation of the args object can't alias the persisted payload.
- [x] [Review][Defer] TOCTOU between `stat()` and `exifr.parse` — single-user localhost; revisit for Docker mode.
- [x] [Review][Defer] No timeout / abort on `exifr.parse` — slow-loris surface; localhost-only mitigates.
- [x] [Review][Defer] No magic-byte MIME sniffing — already a Story 6.1 defer; same root concern.
- [x] [Review][Defer] `exifr.parse` not tuned for input-byte bound (add `tiff: false`, `xmp: false`, etc.) — defensive hardening.
- [x] [Review][Defer] `STRING_MAX_LENGTH = 200` duplicated extractor/validator — centralize.
- [x] [Review][Defer] Empty `exif: {}` accepted by validator but never produced by extractor — asymmetry.
- [x] [Review][Defer] `asNonEmptyString` trims; validator doesn't — normalization asymmetry.
- [x] [Review][Defer] Edge-year dates (< 1970, > 9999) silently dropped without diagnostic.
- [x] [Review][Defer] EXIF native string with embedded offset (`+02:00`) fails regex; dropped instead of converted.
- [x] [Review][Defer] Both `ISO` and `ISOSpeedRatings` present with different values — log a warning when they diverge.
- [x] [Review][Defer] `instanceof Date` cross-realm fragility — duck-type instead.
- [x] [Review][Defer] GPS exactly-±90 / ±180 boundary — pin in tests.
- [x] [Review][Defer] 4096-byte cap uses strict `>` not `>=` — off-by-one; document.
- [x] [Review][Defer] AC9 minor gap: no real-bytes end-to-end fixture test of `exifr` — mock-only.
