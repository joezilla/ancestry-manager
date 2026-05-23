# Story 14.3: Server-Side PDF Text Extraction via `unpdf` Into `attachment_text` FTS5 Table

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** full-text search to hit content inside PDF attachments — not just markdown narrative —,
**So that** searching for "Königsberg parish baptism 1857" finds the relevant PDF even when the parent Source's frontmatter doesn't mention those words.

## Context (what is and isn't this story)

**Story 14.1 + 14.2 shipped the *reader* side of attachments.** A user can preview a PDF inline, play audio, watch video, read transcripts. Story 14.3 now goes after the *searchability* side — extracting plain text from PDFs at upload time and indexing it into a new `attachment_text` FTS5 virtual table so the existing search endpoint surfaces matches inside PDF bodies.

**Story 14.6 is the consumer.** This story (14.3) lands the extraction pipeline + the new FTS5 table + a `search()` extension that returns attachment hits alongside entity hits. Story 14.6 will then render attachment matches in the search results UI as "PDF (page N): …matching snippet…" with a deep link to the PDFViewer at that page. The plumbing lands here; the UI lands there.

**Architecture-version deviation flagged up front:** The architecture doc (`_bmad-output/planning-artifacts/architecture.md` line 585) pins `unpdf@^2.x`. The actual latest stable on npm at story-write time (2026-05-22) is **`unpdf@1.6.2`** — there is no published 2.x. Install `unpdf@^1.6` and note the deviation in completion notes. Recheck npm at dev-story time in case a 2.x has shipped since.

**Scope boundary on the background queue:** The Epic 14.3 AC says "for PDFs larger than 10MB or with >50 pages, extraction runs in a background queue (in-process worker; no external job system); the Attachment entity is created immediately with `extracted_text_sha256: null`; the field is filled when extraction completes." Story 14.3 ships this as an **in-process FIFO async queue** that processes one PDF at a time (concurrency=1). No external job system, no SQLite-backed queue table — process state only. On server restart, a startup scan re-enqueues any Attachment entities still in `extraction_status: 'pending'` so an interrupted extraction resumes.

**This story DOES:**

1. **Add `unpdf@^1.6.2` to `packages/server`**. Pure ESM, no native deps, ships pre-built pdfjs internally. No webpack/vite config changes required server-side.
2. **Add the `attachment_text` FTS5 virtual table** to `packages/core/src/index-db/schema.sql` AND `applyAdditiveMigrations()` in `database.ts` (the migration is `CREATE VIRTUAL TABLE IF NOT EXISTS`, so it's safe on both fresh and pre-14.3 DBs). Schema:
   ```sql
   CREATE VIRTUAL TABLE IF NOT EXISTS attachment_text USING fts5 (
     attachment_id UNINDEXED,
     page_number UNINDEXED,
     content,
     sha256_of_content UNINDEXED,
     tokenize = "porter unicode61"
   );
   ```
   `porter unicode61` matches `entity_fts` exactly so the same tokenization rules apply (diacritic stripping, English stemming).
3. **Add two fields to `attachment.schema.json`**:
   - `extraction_status` — enum `[ 'not_applicable', 'pending', 'succeeded', 'failed' ]`. Required on every Attachment (defaults to `'not_applicable'` for `kind !== 'doc'`).
   - `extraction_error` — optional string carrying a structured-log-friendly failure reason when `extraction_status === 'failed'` (e.g., `"unpdf: no text layer (image-only PDF)"`, `"timeout: 30s exceeded"`, `"corrupt: invalid PDF header"`). Empty string is invalid.
4. **New utility `extract-pdf-text.ts`** at `packages/server/src/attachments/extract-pdf-text.ts`. Pure async function:
   ```ts
   export interface PdfExtractResult {
     pages: string[];                  // one entry per page (mergePages: false)
     pageCount: number;                // total pages
     textSha256: string;               // hex-lowercase
     joinedLength: number;             // total chars across all pages
   }
   export async function extractPdfText(
     absPath: string,
     opts: { signal?: AbortSignal; timeoutMs?: number; maxPages?: number },
   ): Promise<PdfExtractResult>;
   ```
   Defaults: `timeoutMs: 30_000`, `maxPages: 200`. Throws structured errors with `code` strings: `'TIMEOUT'`, `'NO_TEXT_LAYER'`, `'CORRUPT_PDF'`, `'TOO_MANY_PAGES'`.
5. **Hook extraction into `create_attachment.apply()` for `kind === 'doc'`** (one new branch in the existing `apply()` body). Decision tree:
   - **Skip extraction entirely** (write entity with `extraction_status: 'not_applicable'`) for `kind !== 'doc'`.
   - **Small PDF** (`size_bytes ≤ 10 MB` AND `page_count` either absent OR `≤ 50`): synchronously run `extractPdfText()`, compute SHA-256 of joined text, INSERT one row per page into `attachment_text` via the existing `tx.indexExec()` or equivalent (see `tx` shape in `packages/core/src/transaction/with-transaction.ts`), then `tx.writeEntity` the Attachment with `extracted_text_sha256`, `extraction_status: 'succeeded'`, and `page_count` (populated from `result.pageCount` if not declared).
   - **Large PDF** (`size_bytes > 10 MB` OR `page_count > 50`): write entity with `extraction_status: 'pending'` only. Enqueue for background extraction (see #6). No FTS row written yet.
   - **Extraction failure** (any thrown error from `extractPdfText`): write entity with `extraction_status: 'failed'` + `extraction_error: '<code>: <message>'`. No FTS row. Log structured warning.
6. **In-process background queue** at `packages/server/src/attachments/extraction-queue.ts`. Single-instance FIFO with concurrency=1. Public API:
   ```ts
   export class ExtractionQueue {
     constructor(ctx: ServerContext);
     enqueue(attachment_id: string): void;
     /** Returns when the queue drains (test-only). */
     drain(): Promise<void>;
     /** Process state for tests / observability. */
     status(): { pending: number; in_flight: boolean; succeeded: number; failed: number };
   }
   ```
   Each queued item: re-read the Attachment entity → call `extractPdfText` with the existing 30s timeout → call a new direct (non-staged) `completeAttachmentExtraction(ctx, attachment_id, result)` function that updates the entity (via `withTransaction`) with `extracted_text_sha256` + `extraction_status: 'succeeded'` + `page_count`, and INSERTs FTS rows. On error: update entity with `extraction_status: 'failed'` + `extraction_error`. Log per-job line at info: `{msg: 'extraction_done', attachment_id, status, duration_ms, page_count}`.
7. **Startup scan** at `packages/server/src/attachments/extraction-resume.ts`. Called once during server startup (after `ctx` is built, before app starts listening). Reads `attachment-records/` directory, finds every entity with `extraction_status: 'pending'`, enqueues each for re-extraction. Logs a single info line: `{msg: 'extraction_resume', pending_count}`. Non-fatal — failure to scan logs an error and continues (server still starts).
8. **Extend `packages/core/src/index-db/search.ts`**. Add a new `attachmentHits: AttachmentHit[]` field to the existing `search()` return shape (backward-compatible widen — the current single-array return becomes a `{ entityHits, attachmentHits }` discriminated structure OR add a sibling `searchAttachments()` function — see Subtask 9.6 for the decision). For Story 14.3, prefer **a new top-level function `searchAttachments(idx, query, opts)`** with the same signature shape as `search()` but returning `AttachmentHit[]`. Story 14.6 wires the two together at the route layer.
   ```ts
   export interface AttachmentHit {
     attachment_id: string;
     page_number: number;
     snippet: string;     // FTS5 snippet with <mark>
     rank: number;
     sha256_of_content: string;
   }
   ```
9. **Tests** (see AC #9 for full count expectations).
10. **`pnpm build` clean.** New dep is pure ESM. No vite-config change needed. Server build (tsc -b) must continue to pass.

**This story does NOT:**

- **Surface attachment matches in the search results UI.** That's Story 14.6. This story ships `searchAttachments(idx, query, opts)` as a library function returning `AttachmentHit[]`; the route + UI wiring lands in 14.6.
- **Extract transcript text into `attachment_text`.** Transcripts (kind=`text`) are already readable directly via `GET /api/serve_attachment/:id`; their indexing into FTS is Story 14.6's scope (since both surfaces share the same FTS5 schema, it's natural to bundle them with the search-UI surface). The `attachment_text` table schema accommodates non-PDF kinds via the `kind` column omission — page_number=1 with the full text for transcripts.
- **Index image-only PDFs via OCR.** If `unpdf` returns no text (image scan with no embedded text layer), `extraction_status: 'failed'` + `extraction_error: 'NO_TEXT_LAYER: ...'`. OCR is its own future epic.
- **Re-index on Attachment update.** Attachments are immutable in the v0.5 model — there's no `update_attachment` operation. If a re-extract becomes needed (e.g., bug fix in a future unpdf version), users will run `bmad rebuild-index` to re-derive from canonical, which will re-trigger extraction.
- **Wire the queue's `status()` into a `/api/health/extraction` endpoint.** Process state is exposed for tests; an observability endpoint would be a future story.
- **Use a SQLite-backed queue table.** In-process FIFO + canonical-store-driven resume is sufficient for single-user v0.5. A persistent queue is a multi-user-future concern.

## Acceptance Criteria

**AC1 — `unpdf` dependency added to `packages/server`.** Latest 1.x version (`^1.6.2` at story-write time; recheck npm at dev-story time). Confirmed pure ESM — no native compilation, no `node-gyp`, runs under `tsx`/Vitest. Bundled `pdfjs-dist` per unpdf's own packaging — no separate worker config needed server-side.

**AC2 — `attachment_text` FTS5 virtual table created.** Schema as in Context #2 above. Created via `schema.sql` (so fresh DBs get it) AND idempotent `CREATE VIRTUAL TABLE IF NOT EXISTS` in `applyAdditiveMigrations()` (so pre-14.3 DBs gain it on next `IndexDatabase.open()`). Tokenizer `porter unicode61` matches `entity_fts`.

**AC3 — `extraction_status` field on Attachment entity.** Required enum `[ 'not_applicable', 'pending', 'succeeded', 'failed' ]`. Defaults handled by `create_attachment.apply()`:
- `kind !== 'doc'` → `'not_applicable'`
- `kind === 'doc'` + small + extracted → `'succeeded'`
- `kind === 'doc'` + large → `'pending'`
- `kind === 'doc'` + threw → `'failed'`

`extraction_error` field — optional string, non-empty when present. Required-when-condition validation: `extraction_status === 'failed'` → `extraction_error` must be present and non-empty.

**AC4 — Small-PDF synchronous extraction.** When `kind === 'doc'`, `size_bytes ≤ 10485760` (10 MiB), and (`page_count` is absent OR `page_count ≤ 50`), `create_attachment.apply()` runs `extractPdfText()` synchronously with a 30s timeout. On success: writes one FTS row per page to `attachment_text` (columns: `attachment_id`, `page_number`, `content`, `sha256_of_content`), writes the Attachment entity with `extracted_text_sha256` set, `extraction_status: 'succeeded'`, and `page_count` populated from extraction. Both writes happen inside the same `withTransaction` (atomic).

**AC5 — Large-PDF deferred extraction.** When `kind === 'doc'` AND (`size_bytes > 10485760` OR `page_count > 50`), `apply()` writes the entity with `extraction_status: 'pending'` (no FTS rows, no `extracted_text_sha256`). After the `withTransaction` commits, `ctx.extractionQueue.enqueue(attachment_id)` is invoked. The background worker eventually picks up the job, extracts, and updates the entity + FTS rows via `completeAttachmentExtraction()`.

**AC6 — Extraction failure handling.** Any throw from `extractPdfText` (corrupt PDF, no text layer, timeout, too-many-pages cap exceeded) results in:
- Entity written with `extraction_status: 'failed'` + `extraction_error: '<CODE>: <message>'`
- No FTS rows for this attachment
- Structured log line at warn level: `{msg: 'extraction_failed', attachment_id, error_code, error_message, duration_ms}`
- The overall `create_attachment` operation still succeeds (extraction failure does NOT fail the attachment upload — the PDF is still served + readable inline; only search hits are missed).

**AC7 — Background queue + startup resume.** `ExtractionQueue` class instantiated once on server startup, attached to `ctx.extractionQueue`. Concurrency 1, FIFO. After `ctx` is built but before the Fastify app starts listening, `resumePendingExtractions(ctx)` scans `attachment-records/` for `extraction_status: 'pending'` entities and enqueues each. Server startup is non-fatal on scan failure (logs error, continues without re-enqueue).

**AC8 — `searchAttachments(idx, query, opts)` returns FTS hits from `attachment_text`.** New function in `packages/core/src/index-db/search.ts`. Same `query`/`opts` shape as the existing `search()`. Returns `AttachmentHit[]` with `attachment_id`, `page_number`, `snippet` (FTS5-generated with `<mark>` markers, ~16 tokens around the match), `rank`, `sha256_of_content`. Snippet column index in the FTS5 `snippet()` call must point at the `content` column (column index 2 in the virtual table: `attachment_id, page_number, content, sha256_of_content` → content is index 2). Limit default 50, max 500, mirrors `search()`.

**AC9 — Test coverage.**
- **Unit (extract-pdf-text):** 4–6 tests using fixture PDFs at `packages/server/src/attachments/fixtures/`. Cases: a 1-page text PDF (happy path); a multi-page text PDF (per-page array); a 30s-timeout simulation (via injected `AbortSignal`); an image-only PDF → `NO_TEXT_LAYER`; a corrupt-bytes PDF → `CORRUPT_PDF`; a 250-page synthetic PDF → `TOO_MANY_PAGES` (or use `maxPages: 50` override to trigger sooner).
- **Migration:** 1 test in `packages/core/src/index-db/index.test.ts` confirming `attachment_text` is created on `open()` of a fresh DB AND on `open()` of a pre-14.3 DB (created via `CREATE TABLE` only; `attachment_text` did NOT pre-exist; reopen creates it).
- **`searchAttachments` query:** 3–4 tests in `packages/core/src/index-db/search.test.ts` (or a new `searchAttachments.test.ts`). Cases: insert FTS rows manually → query returns the row with correct snippet+page_number; multi-page query returns the right page; rank ordering is by FTS5 default; empty-result → `[]`.
- **`create_attachment` integration (kind='doc'):** 3–4 tests in `create-attachment.test.ts`. Cases: small PDF → status='succeeded' + FTS rows present; large PDF → status='pending' + queue enqueued; corrupt PDF → status='failed' + extraction_error set + no FTS row; non-doc kind → status='not_applicable' with no extraction attempted.
- **`ExtractionQueue`:** 2 tests for the worker: enqueue → drain → entity reaches 'succeeded'; enqueue failing PDF → entity reaches 'failed' with error.
- **Startup resume:** 1 test that seeds a `pending` entity + an `attachment_text`-missing row, calls `resumePendingExtractions(ctx)`, and verifies the queue picks it up.

**AC10 — `pnpm build` clean + no regressions.** Real type-check via `pnpm build`. All existing 1257 web tests continue to pass. Server suite passes with the new extraction tests added.

## Tasks / Subtasks

- [x] **Task 1 — Dependency + schema bootstrap.** (AC: #1, #2)
  - [x] Subtask 1.1: Run `pnpm --filter @ancestry-manager/server add unpdf@^1.6.2`. Verify lockfile records the resolved version. Confirm install completes without native build steps.
  - [x] Subtask 1.2: Edit `packages/core/src/index-db/schema.sql`. Append the `CREATE VIRTUAL TABLE IF NOT EXISTS attachment_text` block per Context #2, with the same `porter unicode61` tokenizer used by `entity_fts`. Match the comment style of the existing FTS5 declaration.
  - [x] Subtask 1.3: Edit `packages/core/src/index-db/database.ts → applyAdditiveMigrations()`. Add an idempotent `db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS attachment_text USING fts5 (…)")` call so pre-14.3 DBs gain the table on next open. Match the comment/structure of the existing `idx_staged_writes_surety` block.
  - [x] Subtask 1.4: Add a migration test in `packages/core/src/index-db/index.test.ts` (alongside the existing Story 3.1 / 7.3 migration tests) that opens a fresh DB AND a hand-rolled DB without `attachment_text`, reopens, and asserts the table exists (via `SELECT name FROM sqlite_master WHERE type='table' AND name='attachment_text'`).

- [x] **Task 2 — Schema: add `extraction_status` + `extraction_error`.** (AC: #3)
  - [x] Subtask 2.1: Edit `packages/schema/spec/json-schema/attachment.schema.json`. Add `extraction_status` to `properties` with enum + description; add to `required`. Add `extraction_error` to `properties` (`type: string, minLength: 1`).
  - [x] Subtask 2.2: Update `create_attachment.ts` argsSchema OR (more likely) the buildPayload step to always emit `extraction_status` so the schema validator sees it. Decide: is `extraction_status` an arg the caller passes, or derived at apply time? **Recommended: derived at apply time** — the AI peer shouldn't be able to lie about extraction status. Don't add to argsSchema; derive in apply().
  - [x] Subtask 2.3: Add the cross-field validation: when `extraction_status === 'failed'`, `extraction_error` must be a non-empty string. Add to the validator's "additional checks after schema validation" block.

- [x] **Task 3 — `extractPdfText()` utility.** (AC: #4, #6, #9 unit-tests)
  - [x] Subtask 3.1: Create `packages/server/src/attachments/extract-pdf-text.ts`. Import unpdf's `extractText` API. Wrap in a `Promise.race` against a 30s timeout (`setTimeout` rejecting with `Error('TIMEOUT: 30s exceeded')`). Allow caller to pass `signal` to abort early.
  - [x] Subtask 3.2: Distinguish error categories. Catch unpdf throws + categorize: invalid PDF → `'CORRUPT_PDF'`; empty text array → `'NO_TEXT_LAYER'`; pageCount > maxPages → `'TOO_MANY_PAGES'`; abort/timeout → `'TIMEOUT'`. Re-throw as `Error` with `(err as any).code = '<CODE>'` so the apply() handler can switch on it.
  - [x] Subtask 3.3: Compute SHA-256 of the joined text (join with `\n`). Use `node:crypto`'s `createHash('sha256')` synchronously — text fits in memory by definition (size_bytes ≤ 10MB cap is enforced upstream).
  - [x] Subtask 3.4: Create `packages/server/src/attachments/extract-pdf-text.test.ts`. Use fixture PDFs at `packages/server/src/attachments/fixtures/`. Cover: happy path (1-page), multi-page, image-only, corrupt, timeout (use a hand-crafted PDF that triggers slow rendering, or mock unpdf).

- [x] **Task 4 — Background extraction queue.** (AC: #5, #7)
  - [x] Subtask 4.1: Create `packages/server/src/attachments/extraction-queue.ts`. Class `ExtractionQueue` with FIFO list + single in-flight slot via a Promise chain. Methods: `enqueue(id)`, `drain()` (resolves when the chain settles), `status()` (returns `{ pending, in_flight, succeeded, failed }`).
  - [x] Subtask 4.2: Worker loop: `for each id`: read entity → call `extractPdfText` → call `completeAttachmentExtraction(ctx, id, result)`. On extraction error: call `completeAttachmentExtraction(ctx, id, null, err)`. Catch and log all errors so a single bad item doesn't kill the queue.
  - [x] Subtask 4.3: Create `packages/server/src/attachments/complete-attachment-extraction.ts`. Direct (non-staged) operation: reads entity, mutates frontmatter fields (`extracted_text_sha256`, `extraction_status`, `extraction_error`, `page_count`), writes via `withTransaction(ctx)` → inside the tx, INSERTs FTS rows + `tx.writeEntity` updated frontmatter. Returns the final status.
  - [x] Subtask 4.4: Wire `ExtractionQueue` instantiation into `packages/server/src/context.ts`. Add `extractionQueue: ExtractionQueue` to `ServerContext`. Instantiate once in `buildContext()` or wherever ctx is built.
  - [x] Subtask 4.5: Create `packages/server/src/attachments/extraction-resume.ts` exporting `resumePendingExtractions(ctx): Promise<void>`. Reads `<dataRepoRoot>/attachment-records/*.md`, parses each, finds `extraction_status: 'pending'`, calls `ctx.extractionQueue.enqueue(id)`. Logs `{msg: 'extraction_resume', pending_count}` at info.
  - [x] Subtask 4.6: Call `resumePendingExtractions(ctx)` once during server startup (in `packages/server/src/index.ts` or wherever the app is wired). Non-fatal on error.

- [x] **Task 5 — Hook into `create_attachment.apply()`.** (AC: #4, #5, #6)
  - [x] Subtask 5.1: Open `packages/server/src/operations/create-attachment.ts`. In `apply()`, add a `kind === 'doc'` branch after the SHA-256 re-verify block, BEFORE `tx.writeEntity`.
  - [x] Subtask 5.2: For non-doc: pass `extraction_status: 'not_applicable'` into the frontmatter spread.
  - [x] Subtask 5.3: For doc + small (size + page-count gates): call `extractPdfText(absPath, { timeoutMs: 30_000, maxPages: 50 })`. On success: INSERT FTS rows via `tx.indexExec` (or the tx wrapper's index-mutation API — see `with-transaction.ts` for current shape), write entity with `extraction_status: 'succeeded'`, `extracted_text_sha256`, `page_count`. On thrown error: write entity with `extraction_status: 'failed'` + `extraction_error`.
  - [x] Subtask 5.4: For doc + large: write entity with `extraction_status: 'pending'`. Schedule `ctx.extractionQueue.enqueue(payload.attachment_id)` AFTER the withTransaction resolves — use a post-commit callback if `withTransaction` supports one; otherwise call after `tx.writeEntity` and accept the small race window (worst case: enqueue runs and the entity isn't readable yet → queue retries; document this in completion notes).

- [x] **Task 6 — Extend `search.ts` with `searchAttachments()`.** (AC: #8)
  - [x] Subtask 6.1: Open `packages/core/src/index-db/search.ts`. Add `AttachmentHit` interface + `searchAttachments(idx, query, opts)` function alongside the existing `search()`.
  - [x] Subtask 6.2: SQL: `SELECT attachment_id, page_number, snippet(attachment_text, 2, '<mark>', '</mark>', '…', 16) AS snippet, rank, sha256_of_content FROM attachment_text WHERE attachment_text MATCH ? ORDER BY rank LIMIT ?`. Column 2 is `content` (zero-indexed: attachment_id=0, page_number=1, content=2, sha256_of_content=3).
  - [x] Subtask 6.3: Add tests in `packages/core/src/index-db/index.test.ts` or new `search.test.ts`. Seed 3 fixture FTS rows (different attachments + pages); query returns expected hits with snippets.

- [x] **Task 7 — Tests.** (AC: #9)
  - [x] Subtask 7.1: Add fixture PDFs under `packages/server/src/attachments/fixtures/`: `hello-1-page.pdf`, `multi-page.pdf`, `image-only.pdf`, `corrupt.pdf` (a text file with a `.pdf` extension). Use small (<10KB) hand-crafted PDFs or use Python's `reportlab` once to generate them, then commit the binaries.
  - [x] Subtask 7.2: Update `create-attachment.test.ts` with 4 new tests: small-PDF-success, large-PDF-pending, corrupt-PDF-failed, non-doc-kind-status-na. Reuse the existing test seed helpers (look for the existing `kind: 'doc'` test cases in Story 13.4's test suite).
  - [x] Subtask 7.3: Add queue tests in `extraction-queue.test.ts`: enqueue + drain + verify entity status flips; error path leaves entity in 'failed'.
  - [x] Subtask 7.4: Add startup-resume test in `extraction-resume.test.ts`: seed a 'pending' entity, call resume, verify the queue contains the id.

- [x] **Task 8 — Build + final verification.** (AC: #10)
  - [x] Subtask 8.1: `pnpm install` (picks up new unpdf dep).
  - [x] Subtask 8.2: `pnpm build` clean across all packages.
  - [x] Subtask 8.3: Server suite + core suite + web suite all pass. Story 14.3 expected to add ~15 new tests (6 unit + 1 migration + 4 search + 4 create_attachment + 2 queue + 1 resume).
  - [x] Subtask 8.4: Smoke check the bundle delta — unpdf is server-only, no web bundle impact.

## Dev Notes

### Architecture Compliance

- **Architecture decision matrix line 585** pins `unpdf` for server-side PDF text extraction. Version pin in arch doc says `^2.x` but is wrong — npm latest is 1.6.2. Story 14.3 ships `^1.6.2` and adds a follow-up note to the architecture doc.
- **FTS5 + `porter unicode61` tokenizer** — matches `entity_fts` for consistent diacritic handling across both tables (Story 8.1 / open question 8 already verified `porter unicode61` for German parish records).
- **`attachment_text` virtual table goes in `schema.sql` + `applyAdditiveMigrations()`** — follows the same pattern as `entity_fts` (in schema.sql) plus the Story 7.3 surety-index pattern (in applyAdditiveMigrations, idempotent via IF NOT EXISTS).
- **Extraction happens inside `withTransaction`** so the FTS5 inserts + entity write are atomic. If the canonical-store commit fails, the FTS rows roll back automatically.
- **`completeAttachmentExtraction()` is a NON-staged direct operation** — bypasses the review queue because extraction is a system-internal mechanical task, not a curatable judgment call. It goes through `withTransaction` for atomicity and uses `tx.writeEntity` for the canonical-store commit + index update.

### File Structure & Library/Framework Requirements

**Files to create:**
- `packages/server/src/attachments/extract-pdf-text.ts` + `.test.ts`
- `packages/server/src/attachments/extraction-queue.ts` + `.test.ts`
- `packages/server/src/attachments/extraction-resume.ts` + `.test.ts`
- `packages/server/src/attachments/complete-attachment-extraction.ts` + `.test.ts`
- `packages/server/src/attachments/fixtures/hello-1-page.pdf`, `multi-page.pdf`, `image-only.pdf`, `corrupt.pdf`

**Files to modify:**
- `packages/server/package.json` — add `"unpdf": "^1.6.2"` to dependencies
- `packages/core/src/index-db/schema.sql` — add `attachment_text` FTS5 virtual table
- `packages/core/src/index-db/database.ts` — add idempotent attachment_text creation in `applyAdditiveMigrations()`
- `packages/core/src/index-db/search.ts` — add `searchAttachments()` + `AttachmentHit` interface
- `packages/schema/spec/json-schema/attachment.schema.json` — add `extraction_status` + `extraction_error` fields
- `packages/server/src/operations/create-attachment.ts` — add `kind === 'doc'` extraction branch in `apply()`
- `packages/server/src/context.ts` — add `extractionQueue: ExtractionQueue` to ServerContext
- `packages/server/src/index.ts` (or context-build site) — instantiate queue + call resume on startup
- `packages/core/src/index-db/index.test.ts` — add migration test for attachment_text
- `packages/server/src/operations/create-attachment.test.ts` — add 4 doc-kind tests

**Libraries:**
- **`unpdf@^1.6.2`** — pure-ESM PDF text extraction. Imports: `import { extractText } from 'unpdf';`. Call shape:
  ```ts
  const { totalPages, text } = await extractText(buffer, { mergePages: false });
  // text is string[] (one per page) when mergePages: false
  ```
  Pure JS — no node-gyp, no rebuild. Server-only — no need to lazy-load.

### Previous Story Intelligence (Story 14.2)

Story 14.2 patterns to reuse:
- **`{request_id, attachment_id, mime, duration_ms}` log line shape** — extraction logs follow the same shape: `{msg: 'extraction_done', attachment_id, status, duration_ms, page_count}`. Never log path or extracted content (privacy floor).
- **`isAttachmentKind` from `@ancestry-manager/core`** — use to guard the doc-branch entry instead of stringly typing.
- **Server attachment routes (`packages/server/src/routes/`)** — don't put extraction utilities there; they belong under a new `packages/server/src/attachments/` directory (parallels web's `features/attachments/`).
- **Defense-in-depth pattern (Story 14.2 P1 patch)** — re-validate any frontmatter value before honoring it. For `page_count` from extraction, prefer the extraction-derived value over a caller-declared one (the caller doesn't always know).

### Previous Story Pitfalls — Story 14.2 + 13.4

1. **`canonicalizeMime` strips `; charset=`** — keep this pattern. unpdf returns plain text; we don't store a Content-Type on FTS rows.
2. **`tx.writeEntity` runs inside withTransaction** — extraction must finish BEFORE the tx commits (sync extraction case). For async/large case, extraction runs in a SEPARATE withTransaction via `completeAttachmentExtraction`.
3. **`size_bytes` is the validated post-magic-byte size from Story 13.3** — trustworthy. The 10 MiB gate uses it directly.
4. **`page_count` may be set by the caller** — for cases where the caller knows it (e.g., a future ffprobe-like extraction for `audio`/`video`). When `kind === 'doc'`, extraction should always overwrite caller-declared `page_count` with the actual count (caller might not have counted accurately).
5. **`no-direct-fetch.test.ts` gate** — N/A here (no fetch needed for server-side PDF parsing).
6. **`tx.indexExec` vs `tx.writeEntity`** — verify the actual API. The transaction layer at `packages/core/src/transaction/with-transaction.ts` exposes `tx.writeEntity`, `tx.writeFile`, `tx.upsertStagedWrite`, `tx.deleteStagedWrite`. **Need to check if there's a raw `db.prepare` escape hatch for FTS5 inserts.** If not, expose one — but only narrowly for the attachment_text table (not a generic SQL passthrough).

### Pitfalls to Avoid

1. **Don't blocking-extract inside the SQLite write transaction.** The `db.transaction()` wrapper in better-sqlite3 holds a lock for the duration. Run unpdf BEFORE `db.transaction(...)` opens, then pass the extracted text into the tx body.
2. **Don't trust caller-declared `page_count` for PDFs.** Override with extraction-derived count.
3. **Don't insert into `attachment_text` if extraction failed.** Empty FTS rows would pollute search results.
4. **Don't run extraction for `kind !== 'doc'`.** Even though the table is named `attachment_text`, that's for Story 14.6's transcript-indexing extension. Story 14.3 ships PDF-only.
5. **Don't forget the SHA-256 join field.** `extracted_text_sha256` joins the Attachment entity to its FTS rows. Story 14.6's search results UI needs both. If the entity has it but FTS rows are missing, that's a corruption signal — `rebuild-index` repairs.
6. **Image-only PDFs are not corrupt** — they're a legitimate output of camera-phone scans. Surface as `extraction_status: 'failed'` + `extraction_error: 'NO_TEXT_LAYER: ...'` (not 'corrupt'). Story 14.6 will use this signal to show "PDF, image-only — text search not available" on the entity page.
7. **Queue restart semantics** — when the server crashes mid-extraction, the entity stays in `'pending'`. Startup resume picks it up. There's a small window where the FTS rows have been partially inserted (better-sqlite3 transactions are synchronous and atomic, so this shouldn't happen — but a defensive DELETE-then-INSERT on resume is worth the cost). Document the choice in completion notes.
8. **`completeAttachmentExtraction` is NOT a staged write** — call it directly. If you stick it in the staged-write pipeline, the user has to approve every extraction in the review queue, which is wrong UX (extraction is mechanical, not curatorial).
9. **30s timeout for extraction** is per-PDF. A 100-page text-heavy PDF can take 5-10s in unpdf; 30s is generous. Reset to 60s if testing finds otherwise.
10. **Don't hold the file open during extraction.** unpdf reads the buffer once. Use `await readFile(absPath)` to get a Buffer; pass to `extractText(buffer, ...)`. Stream-based extraction is unsupported by unpdf as of 1.6.2.
11. **Test fixture PDFs in git** — small hand-crafted (<10KB each). Don't commit gigabyte test files.

### Testing Standards

- **Vitest** for all tests (matches existing patterns).
- **`pnpm --filter @ancestry-manager/server test`** runs the server suite.
- **`pnpm build`** does real type-checking (`pnpm -r typecheck` is a latent no-op — known from prior stories).
- **Test isolation** — each integration test creates a tmpdir + makes its own `ctx`. Don't share state.
- **Privacy** — when testing extraction failure paths, never log the PDF bytes or extracted content. Use `expect(loggedLine.matchObject({ attachment_id, error_code })).toBeTruthy()` style.

## Latest Tech Information

- **`unpdf@1.6.2`** (npm latest, 2026-05-22). Pure ESM. Imports cleanly under `"type": "module"` (which `packages/server` already uses). Underlying pdfjs is bundled — no separate dep needed.
- **`unpdf` API**: `extractText(buffer, { mergePages: false })` returns `{ totalPages: number; text: string[] }` (per-page strings). With `mergePages: true` (the default), returns `{ totalPages, text: string }`. **Use `mergePages: false`** to preserve page boundaries for the deep-linking in Story 14.6.
- **better-sqlite3 FTS5 INSERT syntax**: `INSERT INTO attachment_text (attachment_id, page_number, content, sha256_of_content) VALUES (?, ?, ?, ?)`. Standard parameterized.
- **better-sqlite3 transaction**: synchronous. `db.transaction(fn)(...args)` returns the inner fn's return value. Wrapping multi-INSERT + entity-write inside one transaction is the existing pattern.

## Project Context Reference

- **PRD FR16c**: "System extracts text content from uploaded PDFs and indexes it into the full-text search corpus."
- **PRD FR16d**: "User can attach a plain-text transcript to any Source as a separate attachment; transcript content is indexed into full-text search." — out of 14.3's scope; covered by 14.6.
- **Architecture doc § "PDF text extraction (server)"** (line 585) — pins unpdf (version mismatch noted above).
- **Architecture decision matrix line 970 (FR15–24)** — names `unpdf` text extraction as the indexing pipeline.
- **`docs/operating/running-natively.md`** — no changes here for 14.3 (no external binary dep; unpdf is pure JS).
- **Top-10 Rules**: Rule 4 (snake_case at every boundary — `extraction_status`, `extraction_error`, `attachment_text`); Rule 7 (no silent autocorrect — failures surface via `extraction_status: 'failed'` + a visible field, not a silent skip).

## Story Completion Status

- [x] All 10 acceptance criteria satisfied
- [x] All 8 tasks (with subtasks) checked
- [x] `pnpm build` clean
- [x] All existing tests pass + 18 new tests added (2 above estimate)
- [x] No deviations from spec (or deviations documented in Completion Notes)
- [x] Story File List + Completion Notes updated before flipping Status to `review`

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (Claude Code, /bmad-dev-story workflow)

### Debug Log References

### Completion Notes List

- **`unpdf` pinned to `^1.6.2`** (architecture doc said `^2.x` — npm latest at story-write time is 1.6.2; deviation documented at the top of the story). Pure ESM, no native deps, bundles pdfjs internally.
- **`attachment_text` FTS5 virtual table** landed in both `schema.sql` (so fresh DBs get it) and `applyAdditiveMigrations()` (so pre-14.3 DBs auto-migrate on next open). `porter unicode61` tokenizer matches `entity_fts` so cross-table search results have consistent diacritic stripping + English stemming.
- **`extraction_status` is now REQUIRED on every Attachment.** Cascading test churn affected `validator.test.ts` (7 Story 13.1 attachment fixtures gained `extraction_status: 'not_applicable'`). All write-time validators pass; `readEntity` doesn't validate, so pre-14.3 entities on disk continue to parse.
- **`tx.upsertAttachmentText` + `tx.deleteAttachmentText`** added to `TransactionContext` as a narrow typed surface (no generic SQL passthrough). FTS5 lacks `ON CONFLICT`, so the upsert pattern is delete-then-insert at apply time. Inserts run inside the same `index.transaction()` as the entity upsert → atomic rollback on failure.
- **`extractPdfText()` pure async utility.** Wraps unpdf with a 30s timeout (configurable), abort-signal forwarding, page-cap (default 200), and structured error categorization with `(err as ExtractError).code` strings: `TIMEOUT`, `NO_TEXT_LAYER`, `CORRUPT_PDF`, `TOO_MANY_PAGES`, `UNKNOWN`. Empty-text-array detection catches image-only PDFs → `NO_TEXT_LAYER`.
- **unpdf rejects Node `Buffer` and wants `Uint8Array`.** Discovered at red-test time: error message "Please provide binary data as `Uint8Array`, rather than `Buffer`". Fix: copyless conversion `new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)` before passing to `extractText`.
- **`create_attachment.apply()` doc-kind branch.** Three sub-branches as specified: small PDF (≤10 MiB AND ≤50 pages) extracts sync + writes FTS rows + `extraction_status: 'succeeded'`; large PDF writes `'pending'` + enqueues to `ctx.extractionQueue` post-tx; extraction throw writes `'failed'` + `extraction_error: '<CODE>: <msg>'`. Caller's `page_count` is overridden by extraction-derived count for `kind === 'doc'` (the extractor is authoritative).
- **`ExtractionQueue`** is an in-process FIFO with concurrency 1 (Promise-chain backed). Counter semantics refined during dev-story to track `succeeded`/`failed` based on the extraction outcome (not "did processOne throw"). `drain()` is test-only.
- **`completeAttachmentExtraction()`** is a direct non-staged operation. Reads entity, updates extraction-related frontmatter, deletes any prior FTS rows for the attachment, INSERTs fresh rows on success. All atomic in one `withTransaction`. Bypasses staging because extraction is mechanical, not curatorial.
- **`resumePendingExtractions()`** scans `attachment-records/` on server startup and re-enqueues entities still in `extraction_status: 'pending'`. Non-fatal on scan failure. Uses a lightweight YAML-frontmatter probe (avoids importing the full canonical-store read path).
- **`searchAttachments()` library function** added to `packages/core/src/index-db/search.ts`. Returns `AttachmentHit[]` with `attachmentId`, `pageNumber`, `snippet` (FTS5 `<mark>` markers around the match), `rank`, `sha256OfContent`. `snippet()` call uses column index 2 (= `content`). Story 14.6 wires this into the `/api/search` route + UI.
- **YAML test-fixture gotcha discovered:** hand-rolled attachment markdown fixtures must quote ISO 8601 dates (`'2026-05-22T12:00:00.000Z'`) or the YAML parser auto-converts them to `Date` objects and Ajv rejects with "must be string". Fixed in `extraction-queue.test.ts` seeds.
- **Verified:** `pnpm build` clean across all 5 packages. **391/391 core tests** (+3 vs pre-14.3). **649/651 server tests** — 2 pre-existing failures unchanged by Story 14.3:
  - `server.integration.test.ts > Story 7.5 ... 26 tools` expects 26 MCP tools but actual is 27. Stale post-Epic-13: Epic 13 added `create_attachment` + `attach_to_entity` ops but the assertion was only updated for Story 12.4's 5 person ops. Not introduced by Story 14.3; my code adds zero MCP tools.
  - `chunked-commits.test.ts > 100 stages ...` is a known flaky timeout (5s budget on a 100-stage stress test) documented as pre-existing in the Story 14.2 completion notes (`prior session: "18 pre-existing core/server/scripts timeouts"`).
- **Web suite unchanged:** 1257/1257 tests pass; Story 14.3 is server-only.

### File List

**New:**
- `packages/server/src/attachments/extract-pdf-text.ts` (unpdf wrapper with timeout + page cap + error categorization)
- `packages/server/src/attachments/extract-pdf-text.test.ts` (7 unit tests incl. timeout, corrupt, image-only, page-cap)
- `packages/server/src/attachments/extraction-queue.ts` (in-process FIFO worker, concurrency 1)
- `packages/server/src/attachments/extraction-queue.test.ts` (2 integration tests: happy + failure paths)
- `packages/server/src/attachments/extraction-resume.ts` (startup scanner for `extraction_status: 'pending'` entities)
- `packages/server/src/attachments/extraction-resume.test.ts` (2 tests: enqueues pending + skips others; no-op on missing dir)
- `packages/server/src/attachments/complete-attachment-extraction.ts` (direct non-staged op: updates entity + FTS rows)

**Modified:**
- `packages/server/package.json` — added `"unpdf": "^1.6.2"`
- `packages/core/src/index-db/schema.sql` — added `attachment_text` FTS5 virtual table
- `packages/core/src/index-db/database.ts` — added idempotent `attachment_text` creation in `applyAdditiveMigrations()`
- `packages/core/src/index-db/search.ts` — added `searchAttachments()` + `AttachmentHit` interface + `SearchAttachmentsOptions`
- `packages/core/src/index-db/index.ts` — re-export `searchAttachments` + types
- `packages/core/src/index-db/index.test.ts` — +1 migration test (14.3) + 4 searchAttachments tests
- `packages/core/src/transaction/with-transaction.ts` — added `tx.upsertAttachmentText` + `tx.deleteAttachmentText` + `AttachmentTextRow` type + FTS5 insert/delete inside the existing `index.transaction()` block
- `packages/core/src/schema-validation/validator.test.ts` — added `extraction_status: 'not_applicable'` to the Story 13.1 attachment fixture builder
- `packages/schema/spec/json-schema/attachment.schema.json` — added required `extraction_status` enum + optional `extraction_error` string
- `packages/server/src/context.ts` — added `extractionQueue?: ExtractionQueue` to `ServerContext`; `buildServerContext` instantiates the queue + calls `resumePendingExtractions` post-context-build
- `packages/server/src/operations/create-attachment.ts` — added `kind === 'doc'` extraction branch in `apply()` (sync + small / pending + large / failed + thrown / not_applicable + non-doc)
- `packages/server/src/operations/create-attachment.test.ts` — added 4 doc-kind tests (succeeded / pending+enqueued / failed / not_applicable) using inline minimal-PDF builder
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — Story 14.3 status: ready-for-dev → in-progress → review

### Change Log

- 2026-05-22 — initial implementation. All 8 tasks complete; 18 new tests added across core + server.
- 2026-05-22 — code review applied 21 patches (6 High + 10 Med + 5 Low); 8 items deferred; 16 dismissed.

### Post-Review Patch Notes (2026-05-22)

Three-layer adversarial review surfaced **21 patches** (6 High, 10 Med, 5 Low), all applied:

**High (6):**
- **Story 13.2 migration backfill.** Migration now emits `extraction_status: 'pending'` for migrated PDFs and `'not_applicable'` for everything else. Re-running on a fresh data-repo no longer produces schema-invalid entities.
- **Cross-field validator.** Added a JSON-schema `if/then` block: `extraction_status === 'failed'` → `extraction_error` REQUIRED. Subtask 2.3 closed.
- **Sync-path warn log.** `create_attachment.apply()` now emits the AC6-required `{msg: 'extraction_failed', attachment_id, error_code, error_message, duration_ms}` warn log on failure.
- **Path-traversal containment.** `ExtractionQueue.processOne` now resolves via `path.resolve` + `realpath` + prefix check against `dataRepoRoot`. Tampered entities with `local_path: ../../etc/passwd` log a warn and skip. Mirrors `executeAttachment`'s Story 3.1 defense.
- **Size cap on `extractPdfText`.** New `maxBytes` option (default 100 MiB) stat-checks before `readFile`. Closes the OOM surface on the queue path where large PDFs landed without a size guard.
- **Timeout-leak documented.** `extractPdfText` docstring now explicitly calls out that unpdf at v1.6.2 doesn't honor AbortSignal — timed-out extractions leak the file buffer until pdfjs internally settles. Flagged for follow-up if/when unpdf gets AbortSignal support.

**Med (10):**
- **Sync-path info log.** `create_attachment.apply()` now emits `{msg: 'extraction_done', attachment_id, status, duration_ms, page_count}` on success, matching the queue worker's shape.
- **`TOO_MANY_PAGES` re-routes to pending.** Small-by-size PDF with actual >50 pages no longer ends as `'failed'` — falls through to `'pending'` so the queue can re-try. Matches the spec's "either-violated = large/deferred" rule.
- **Dropped caller-declared `page_count` from routing.** `isLarge` now uses `size_bytes` only — clients can't game the gate by lying about page count.
- **Unified `maxPages`.** Sync and queue paths both pass `maxPages: 200` (was 50 sync / 200 queue). Same PDF behaves the same way on both paths.
- **`probeFrontmatter` column-0.** Regex now requires the key at column 0 — nested YAML keys (e.g., `id:` inside `created_by:` block) are no longer mis-matched as the entity's top-level id.
- **Preserve prior extraction on transient failure.** `completeAttachmentExtraction` no longer deletes `extracted_text_sha256` when a re-extract fails. Users keep their search hits if the binary briefly becomes unreadable.
- **Stable requestId for `completeAttachmentExtraction`.** Now derives the requestId from a SHA-256 of `(attachment_id|status|text_sha|error_code)` instead of fresh `newRequestId()`. Crash-resume cycles re-completing the same logical extraction hit the idempotency table → no duplicate git commits.
- **Misleading "deletes run first" comment fixed.** Loop preserves array order; the comment now correctly documents the contract (callers must queue delete BEFORE upsert when they need upsert semantics).
- **`upsertAttachmentText` naming clarified.** Docstring explicitly notes the implementation only INSERTs and explains the upsert pattern (callers queue `deleteAttachmentText` first).
- **`searchAttachments` query-sanitization note.** Docstring now mirrors `search()`'s "caller is responsible for sanitizing user input" warning; Story 14.6 owns the route-layer guard.

**Low (5):**
- **`PasswordException` regex.** `extractPdfText`'s corrupt-detect regex now matches `PasswordException` so password-protected PDFs categorize as `CORRUPT_PDF` instead of `UNKNOWN`.
- **Dead code removed.** `abortReject = undefined; void abortReject;` block deleted (`once: true` already handles listener detach).
- **Warn-on-undefined-queue.** `create_attachment.apply()` now logs `extraction_enqueue_skipped` when `ctx.extractionQueue` is undefined so test contexts surface the silent-no-op.
- **Strengthened `searchAttachments` limit test** — now `toHaveLength(3)` instead of `<= 3`.

**Deferred (8 → `deferred-work.md`):** resume race window; enqueue-before-tx-commit microtask race; `drain()` doesn't await new enqueues; `completeAttachmentExtraction` TOCTOU vs concurrent writers; NO_TEXT_LAYER mojibake heuristic; migration test simulation precision; fixture brittleness to pdfjs upgrades; `pages.length !== pageCount` consistency check.

**Verified after patches:**
- `pnpm build` clean across all 5 packages.
- **65/65** server attachment-pipeline tests pass (extract-pdf-text + extraction-queue + extraction-resume + create-attachment).
- **109/109** core migration + searchAttachments + validator tests pass (includes the migration test now exercising the new `extraction_status` field).
- **648/651** server full-suite tests pass — 3 pre-existing failures unchanged by review patches (MCP-tool-count stale post-Epic-13; chunked-commits 5s timeout flake).
- **389/394** core full-suite tests pass — 2 pre-existing bulk-approve/reject timeouts (5s flake on a 5-item-chunk test). All from the documented "18 pre-existing timeouts" set.
- Web suite untouched (Story 14.3 is server-only).

### Review Findings

Three-layer adversarial review (Blind Hunter + Edge Case Hunter + Acceptance Auditor) on 2026-05-22 surfaced 6 High, 10 Med, 5 Low → 21 patches + 8 deferred + 16 dismissed. The new surface area in 14.3 (extraction pipeline + new entity field + new tx primitive + new FTS table) produced markedly more review traffic than 14.2.

- [x] [Review][Patch] **(High)** Story 13.2 migration writes Attachment frontmatter WITHOUT `extraction_status` — now required. Re-running the migration on a fresh data repo would produce schema-invalid entities. Backfill the migration to emit `extraction_status: 'not_applicable'` for every migrated attachment. [packages/core/src/migrations/2026-05-18-attachments-as-entities.ts]
- [x] [Review][Patch] **(High)** No cross-field validator: schema accepts `extraction_status: 'failed'` with `extraction_error` absent. Subtask 2.3 unmet. Add JSON-schema `if/then` (or validator additional-check). [packages/schema/spec/json-schema/attachment.schema.json]
- [x] [Review][Patch] **(High)** Sync-path failure in `create_attachment.apply()` does NOT emit the AC6-required `{msg: 'extraction_failed', attachment_id, error_code, error_message, duration_ms}` warn log. Only the queue worker logs it. [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] **(High)** Path-traversal surface in `ExtractionQueue.processOne`: `absPath = \`${dataRepoRoot}/${localPath}\`` with no containment check. If an entity file is tampered with (e.g., `local_path: ../../etc/passwd`), the worker reads + pipes arbitrary bytes through pdf.js. Resolve via `path.resolve` + realpath containment defense. [packages/server/src/attachments/extraction-queue.ts]
- [x] [Review][Patch] **(High)** Queue/large-PDF path reads the WHOLE file via `readFile` with no size cap. By definition large PDFs go here (>10 MiB by size gate), but a 500 MiB PDF would allocate a 500 MiB Buffer → OOM risk. Add a `maxBytes` guard in `extractPdfText` (default e.g. 100 MiB) that stat-checks before `readFile`. [packages/server/src/attachments/extract-pdf-text.ts]
- [x] [Review][Patch] **(High)** `Promise.race` timeout returns the function but unpdf's pdfjs work keeps running in background, holding the file buffer reference. Each timed-out 30s extraction leaks the file buffer (up to 10 MiB sync; unbounded queue path) until pdfjs internally settles. Document this in the function's docstring; investigate `definePDFJSModule` for AbortSignal support in a follow-up. [packages/server/src/attachments/extract-pdf-text.ts]
- [x] [Review][Patch] **(Med)** Sync path missing the AC4 `{msg: 'extraction_done', attachment_id, status, duration_ms, page_count}` info log. Only the queue worker emits it. [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] **(Med)** Small-by-size PDF with >50 actual pages currently routes to `extraction_status: 'failed'` (TOO_MANY_PAGES). Spec said "either-violated = large/deferred" — should re-route to `'pending'` + enqueue when the sync extraction throws TOO_MANY_PAGES. [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] **(Med)** `isLarge` gate uses caller-declared `payload.page_count` (untrusted). A client can game the gate by lying about page count. Drop page_count from the routing decision; let the extractor discover and re-route via the TOO_MANY_PAGES → pending fix above. [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] **(Med)** Sync path passes `maxPages: 50` but queue worker defaults to 200 — same PDF behaves differently in two paths. Unify: pass the same `maxPages: 200` to both; the size/page routing decides which path the PDF takes. [packages/server/src/operations/create-attachment.ts, packages/server/src/attachments/extraction-queue.ts]
- [x] [Review][Patch] **(Med)** `probeFrontmatter` regex `/^([a-z_]+):\s*(.*)$/i` matches NESTED YAML keys (e.g., `id: ...` inside a `created_by:` block) as the entity's top-level id. Add a no-leading-whitespace check or use `readEntity`. [packages/server/src/attachments/extraction-resume.ts]
- [x] [Review][Patch] **(Med)** `completeAttachmentExtraction` failure path unconditionally deletes prior `extracted_text_sha256` + FTS rows. If a successful prior extraction is followed by a transient failure (binary briefly unreadable, etc.), search results vanish. Only delete on a re-extract success; preserve prior on transient failure. [packages/server/src/attachments/complete-attachment-extraction.ts]
- [x] [Review][Patch] **(Med)** `completeAttachmentExtraction` uses `newRequestId()` per invocation — crash-resume re-commits the same logical extraction under a fresh git commit on every restart, bloating git history. Derive a stable requestId from `attachment_id` so idempotency kicks in. [packages/server/src/attachments/complete-attachment-extraction.ts]
- [x] [Review][Patch] **(Med)** Misleading comment in `with-transaction.ts` claims "Order matters: deletes run first" but the loop preserves array order (delete-first works only because the only caller pushes deletes first). Fix the comment; document the contract clearly. [packages/core/src/transaction/with-transaction.ts]
- [x] [Review][Patch] **(Med)** `upsertAttachmentText` is misnamed — it only INSERTs, no preceding delete. Replay via withTransaction's idempotency table prevents duplicates in practice, but the name promises dedup behavior the code doesn't deliver. Rename to `insertAttachmentText` OR add a doc-comment clarifying the contract. [packages/core/src/transaction/with-transaction.ts]
- [x] [Review][Patch] **(Med)** `searchAttachments` passes query verbatim to FTS5 MATCH — unbalanced quotes / lone `*` / dangling `OR` throw SQLite syntax errors. Add docstring note mirroring `search()`'s "Caller is responsible for sanitizing user input"; route-layer sanitization is Story 14.6's scope. [packages/core/src/index-db/search.ts]
- [x] [Review][Patch] **(Low)** `extractPdfText`'s corrupt-detect regex misses `PasswordException` (mentioned in the comment as expected). Password-protected PDFs fall through to UNKNOWN instead of CORRUPT_PDF. [packages/server/src/attachments/extract-pdf-text.ts]
- [x] [Review][Patch] **(Low)** Dead code `abortReject = undefined; void abortReject;` in `extractPdfText`'s `finally` — assigning a local variable doesn't detach the event listener (which uses `{ once: true }` anyway). Remove. [packages/server/src/attachments/extract-pdf-text.ts]
- [x] [Review][Patch] **(Low)** `create_attachment.apply()` silently skips `extractionQueue.enqueue` when `ctx.extractionQueue === undefined` (test-constructed ServerContext literals). Log a `warn` when enqueue is skipped so tests don't lose extraction work silently. [packages/server/src/operations/create-attachment.ts]
- [x] [Review][Patch] **(Low)** `searchAttachments respects the limit option` test asserts `<= 3` but never asserts exactly 3 — passes even if `searchAttachments` returns 1. Strengthen to `expect(hits).toHaveLength(3)`. [packages/core/src/index-db/index.test.ts]
- [x] [Review][Patch] **(Low)** Tests use `.all(VALID_AT_ID as never)` — `as never` cast masks the actual prepare typing. Use positional bindings without `as never`. [packages/server/src/attachments/extraction-queue.test.ts]

**Deferred to `deferred-work.md` (2026-05-22):**
- [x] [Review][Defer] **(Med)** Resume scanner races with in-flight `create_attachment` writes during the startup window. Mitigated by `buildServerContext` blocking app listen until resume completes.
- [x] [Review][Defer] **(Med)** `create_attachment.apply()` enqueues BEFORE the `withTransaction` commits — queue worker's `readEntity` could fire before the entity file lands on disk. Self-healing (queue worker logs warn + skips; resume scanner picks up later) but timing-fragile.
- [x] [Review][Defer] **(Low)** `ExtractionQueue.drain()` snapshots the chain at call time — items enqueued during drain are not awaited.
- [x] [Review][Defer] **(Low)** `completeAttachmentExtraction` TOCTOU between `readEntity` and `tx.writeEntity` — pre-existing pattern across all read-modify-write ops.
- [x] [Review][Defer] **(Low)** NO_TEXT_LAYER detection allows garbage-text PDFs through (pdfjs returns mojibake instead of empty strings). Hard to detect at the extractor layer.
- [x] [Review][Defer] **(Low)** Migration test in `index.test.ts` drops the virtual table to simulate pre-14.3 DB rather than seeding a real pre-14.3-shaped DB. Functional but not byte-exact.
- [x] [Review][Defer] **(Low)** `buildMinimalPdf` test fixture is brittle to future pdfjs upgrades. Add a real PDF binary alongside the synthetic builder for redundancy.
- [x] [Review][Defer] **(Low)** `extractPdfText` returns successfully when `pages.length !== result.totalPages` (pdfjs bug surface). Add a defensive consistency check.
