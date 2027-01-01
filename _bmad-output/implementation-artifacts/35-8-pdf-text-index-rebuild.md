# Story 35.8: PDF text and the index rebuild

Status: review

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story on dev, authorised by the owner; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.8; architecture-review-2027-01-01.md I-9 (just outside the Top 10). Surveyed on dev at 7c91903. -->

## Story

As the owner of an archive whose PDFs I search by their text,
I want the PDF text index to come back whenever the index is rebuilt (a deleted index.db, a fresh clone, a backup restore, a branch folder),
so that search never silently loses the text of documents already read, and a rebuild does not download every PDF again to get it.

## Scope

**In:** the `attachment_text` FTS table becomes rebuildable: a local text cache in the state folder (written whenever text is indexed), a derived table recording which attachments should have text, `rebuildIndex` restoring text from the cache and pruning text of deleted attachments, a server step at start (main, each opened branch, server setup after clone) that restores from the cache and re-reads only the PDFs still missing (through the extraction queue, counts-only logging), `pnpm index:rebuild` reporting the PDF text counts, docs.

**Out:** changing the data repo format (no text files committed; SPEC.md unchanged), re-extracting PDFs whose record has no `extracted_text_sha256` (never read, `pending` — the existing resume handles those; `failed` without prior text), the extraction pipeline itself (unpdf, timeouts, page caps), restore after a live sync pull (see deviation (c)), new routes/tools/capabilities/dependencies/schema fields.

## Evidence (verified against the code at 7c91903)

- **I-9 confirmed.** `attachment_text` (FTS5, `index-db/schema.sql:86`, `database.ts:140`) is written only by `withTransaction`'s attachment-text ops (`with-transaction.ts:536-560`), queued by `create_attachment.apply` (small PDFs) and `completeAttachmentExtraction` (queue). Nothing rebuilds it: `rebuildIndex` (`index-db/rebuild.ts`) neither clears nor refills it. Start-up resume (`server/src/attachments/extraction-resume.ts:83`) re-queues only `extraction_status: pending`.
- **Where text is lost:** a new index.db — deleted index, `pnpm index:rebuild` on a fresh clone (`scripts/index/rebuild.ts` opens `indexDatabasePath(repo)`), backup import (`core/src/backup/import.ts:328`, a fresh state folder), server setup after clone (`routes/server-setup.ts` → `prepareServerSync` → `catchUpIndex` → `rebuildIndex`). An in-place rebuild keeps the rows (never cleared) — but also keeps text of deleted attachments forever (`deleteEntity` in `upsert.ts:297` does not touch `attachment_text`).
- **Branches (review said "unverified"):** a branch index is seeded by `VACUUM INTO` of main's (`git/branch-context.ts:302`), so it starts with main's text at seed time; text extracted on main later never reaches an open branch's index, and a deleted branch index.db loses it.
- **Text origin:** only the PDF bytes (`local_path` in git, or the blob store via `readAttachmentBuffer` — network for R2/S3). `extractPdfText` and `unpdf` live in `packages/server` (scripts and core do not depend on it; no new dependency allowed) — so core cannot re-extract; it can only restore what was saved.
- **Record fields:** an attachment with text carries `extracted_text_sha256` (= `sha256_of_content` of its rows). `completeAttachmentExtraction` keeps the old sha and rows when a later re-extraction fails (14.3 P14), so "has text" = "record carries `extracted_text_sha256`", whatever `extraction_status` says.
- **State folder:** gitignored by `STATE_DIR_GITIGNORE` (`*`); a branch index lives at `<main state>/worktrees/<key>/index.db`. `stateDir()` maps a worktree root to main, but backup import deliberately opens its own state folder (`stateDir(target, {})`), so the cache folder is derived from the index file's location, not from the environment.

## Acceptance Criteria

1. **Text cache.** Every time text rows are written for an attachment (both write paths, through `withTransaction`), the pages are also saved to `<state>/attachment-text/<aa>/<sha>.json` (`sha` = the text's `sha256_of_content`; `{ v: 1, sha256_of_content, pages: [{ page_number, content }] }`), written atomically, best effort (a failed cache write never fails the write; counted by a perf event). A branch index uses main's cache folder (content-addressed, safe to share); an in-memory index has none. The cache is seeded once from an existing index's rows (the owner's current index: no PDF is read for that).
2. **Which attachments should have text.** A derived table `attachment_text_sources (attachment_id PK, extracted_text_sha256, restore_failed)` in `schema.sql`, filled by `upsertEntity` for attachment records that carry `extracted_text_sha256`, cleared by `deleteEntity` and `rebuildIndex`. An existing index fills it once at server start (marker in `index_meta`, like 32.7's attachment-names backfill); a full rebuild marks it done.
3. **Rebuild restores.** `rebuildIndex` (every caller: `pnpm index:rebuild`, backup import, sync's full rebuild, blob migration, branch catch-up) ends by: seeding the cache from rows still present; deleting `attachment_text` rows of attachments no longer in the index (counted as `pruned`); restoring missing text from the cache (`restored`); and reporting the attachments still missing (`missing`). Rows already present are kept (no work, no network). The result carries `attachment_text: { kept, restored, pruned, missing }` and the missing ids for the server — never logged.
4. **The server re-reads only what is missing.** At start (main), when a branch opens, and after server setup has built the index of a clone, the server restores from the cache and queues a text-only job for each attachment still missing (sequential, through the extraction queue: branch leases, blob retries as today). A job reads the bytes, extracts, writes the rows and the cache, and does not change the record or make a commit. An attachment whose text arrived meanwhile is skipped.
5. **Failures are counted, not named, and not retried forever.** Each run logs one summary line with counts only (`restored_from_cache`, `queued`, `re_read`, `failed`, `skipped`) — no names, paths or ids (35.6). A deterministic extraction failure (`NO_TEXT_LAYER`, `CORRUPT_PDF`, `TOO_MANY_PAGES`, a blob that is not there or damaged) is recorded in `restore_failed` and not retried at the next start (it is retried after a full rebuild, or when the record changes); a transient one (store unreachable, timeout, write queue busy) is retried at the next start.
6. **Network only once.** After the first restore, a later rebuild or start with the cache present reads no PDF: restored from the cache. Tested with a local blob store whose reads are counted.
7. **Deletes.** Deleting an attachment (web delete, or a sync/rebuild that no longer finds it) removes its `attachment_text` rows; search no longer finds it.
8. **`pnpm index:rebuild`** prints `pdf_text: { kept, restored, pruned, missing }` in its JSON and a line "N PDFs still need their text read; the server reads them at its next start" when missing > 0. Counts only.
9. **Docs:** `docs/operating/cli.md` (index:rebuild) and the blob-storage spec note on what the rebuild restores; schema.sql comment no longer calls the FTS table write-path-only. No route/tool/capability change: `permissions.ts`, `local-mode-routes.txt`, the MCP pin, the 35.3 policy tables unchanged.

## Tasks / Subtasks

- [x] T1 core `index-db/attachment-text.ts`: cache dir, read/write cache, `seedAttachmentTextCache`, `restoreAttachmentText`, `backfillAttachmentTextSources`, mark/record-failure/insert helpers; exports (AC 1-3, 5)
- [x] T2 schema.sql + `applyAdditiveMigrations` (table), upsert.ts (fill on attachment upsert; `deleteEntity` clears sources row and text rows), rebuild.ts (clear + restore + result field) (AC 2, 3, 7)
- [x] T3 `withTransaction`: after the index update, save the cache for the attachments whose rows it wrote (AC 1)
- [x] T4 server `attachments/text-restore.ts` + `ExtractionQueue.enqueueTextRestore` (text-only job), called from startup, branch `opened`, server setup (AC 4-6)
- [x] T5 `scripts/index/rebuild.ts` output (AC 8)
- [x] T6 tests: core (cache round trip, seed, rebuild from a deleted index restores, prune, branch cache dir, sources backfill), server (restore from cache, re-read missing with counted local-blob reads, failure recorded and not retried, counts-only log, skip when present), script output (AC 1-8)
- [x] T7 docs (AC 9); full verification

## Dev Notes

### Current state / what changes / must preserve

- `rebuild.ts` wipes entity tables only; keep that (rows of attachments that still exist survive an in-place rebuild untouched). Add `attachment_text_sources` to the wipe, then restore at the end.
- `withTransaction` applies attachment-text ops in queue order inside the index transaction; the cache write goes after that transaction (file I/O outside SQLite), never before, and never throws.
- `completeAttachmentExtraction` / `create_attachment` unchanged: the cache is written centrally.
- `ExtractionQueue.processOne` (records → bytes → extract → record write) unchanged; the restore job reuses the byte-reading part and the branch lease, but writes only the index and the cache.
- Logging: existing queue lines keep their (redacted by the 35.6 logger) fields; the new code logs counts only.
- Index rules (CLAUDE.md): new table in `schema.sql` (`CREATE TABLE IF NOT EXISTS`), filled by `upsert.ts`, cleared in `rebuild.ts`.

### Testing

- Core: temp data repos with invented records (surname Reppot), `IndexDatabase.open` on a temp path; local blob store only; never the owner's data.
- Server: `buildServerContext`/test helpers on temp repos, a small text PDF fixture (`attachments/test-pdf-fixture.ts`), a counting wrapper around the local blob store.
- Full: `pnpm -s build`, `pnpm -s typecheck` (exit code), `pnpm lint`, `npx vitest --run --maxWorkers=4`, Playwright on :3997. Known flake: blob-maintenance "the delete waits for an upload holding the gate".

### References

- `_bmad-output/planning-artifacts/epics.md` Story 35.8; `_bmad-output/implementation-artifacts/architecture-review-2027-01-01.md` I-9
- `packages/core/src/index-db/{schema.sql,database.ts,upsert.ts,rebuild.ts,attachment-names.ts}`, `packages/core/src/transaction/with-transaction.ts`, `packages/core/src/git/branch-context.ts`
- `packages/server/src/attachments/{extraction-queue.ts,extraction-resume.ts,extract-pdf-text.ts,complete-attachment-extraction.ts}`, `packages/server/src/context.ts`, `packages/server/src/routes/server-setup.ts`
- Story 35.6 (redaction: counts only, ids hashed in logs), Story 32.7 (one-time index backfill pattern)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (bmad-dev-story, 2027-01-01)

### Debug Log References

- First full run: 2 `layout-readers.test.ts` assertions pinned the exact `rebuildIndex` result (now carries `attachment_text`) → `toMatchObject`. Also failed once under load and passed alone: the known blob-maintenance flake and `TreeExplorer` "re-centring … Back returns" (timing). Both green in the two later full runs.
- A test sha of only digits was read by YAML as a number (the record would then list no text). Real shas are written quoted by the serializer; tests use hex with letters.

### Completion Notes List

- **Core `index-db/attachment-text.ts`**: text cache (`<state>/attachment-text/<aa>/<sha>.json`, atomic, validated on read; a branch index at `<state>/worktrees/<key>/index.db` uses main's folder; none in memory), `saveAttachmentTextToCache`, `seedAttachmentTextCache`, `restoreAttachmentText` (prune rows of attachments not indexed, keep present rows, fill missing from the cache, answer the rest; skips `restore_failed`), `backfillAttachmentTextSources` (one-time, `index_meta` key `attachment_text_sources_v1`), `replaceAttachmentTextRows`, `markAttachmentTextRestoreFailed`.
- **Index**: new table `attachment_text_sources` (schema.sql + additive migration), filled by `upsertEntity` for attachment records with `extracted_text_sha256`; `deleteEntity` removes the sources row and the attachment's `attachment_text` rows; `rebuildIndex` seeds the cache first, clears the sources table (marks the backfill done), and ends with the restore; its result has `attachment_text: { kept, restored, pruned, missing, failed_before, missingIds }`. `attachment_text` is still never wiped by a rebuild.
- **withTransaction**: after the commit, saves the text rows it wrote to the cache (best effort; `tx.attachment_text_cache_failed` perf count). Both write paths (create_attachment small PDFs, the extraction queue) are covered centrally.
- **Server `attachments/text-restore.ts`**: `restoreAttachmentTextOnOpen` (backfill → restore → queue missing → one counts-only summary `attachment_text_restore` when the jobs are done; logged only when something happened), `restoreOneAttachmentText` (skips when text arrived / record changed / gone; non-PDF → `not_pdf` recorded, no fetch; `readAttachmentBuffer` → extract → rows + cache under the record's sha; no record change, no commit). Deterministic failures (`NO_TEXT_LAYER`, `CORRUPT_PDF`, `TOO_MANY_PAGES`, blob/file missing or damaged, too large) are recorded; store unavailable, `no_store`, timeout, unknown are transient. `ExtractionQueue.enqueueTextRestore` runs jobs in the same sequential chain with the branch lease (no setTimeout retries: next start retries). Called at start (`context.ts`), on branch open (`opened` hook), after server setup.
- **CLI** `pnpm index:rebuild`: JSON gains `pdf_text: { kept, restored, pruned, missing }` and a line when missing > 0. Counts only.
- **Docs**: `docs/operating/cli.md`, `docs/design/blob-storage-spec.md` (as-built note).
- **Tests**: core `attachment-text.test.ts` (8: cache dirs and damaged files, deleted index restored from cache, pre-35.8 index seeds cache, in-place keeps rows, prune + deleteEntity, restore_failed not listed until rebuild, no-text attachments not expected, backfill once, withTransaction writes the cache); server `text-restore.test.ts` (6: one read then offline restore with counted local-blob reads, image-only PDF recorded, store unavailable transient, non-PDF no fetch, skip when present, counts-only log without ids/names/paths); scripts `index/rebuild.test.ts` (1).
- **Effect on the owner's archive**: next server start fills `attachment_text_sources` once (reads attachment records), writes one cache JSON per PDF already in the index (local, no network), keeps every row. Only attachments whose record has a text sha but no rows are read again (once; a blob store fetch each), then cached. Later rebuilds, deleted index, branch indexes: restored from the cache, no network. Deleted attachments' orphan rows are pruned at the next rebuild.
- **Deviations / conservative choices**:
  (a) The cache is seeded by an existence check at every rebuild and start, not behind a one-time marker (cheap; also covers rows written by code paths outside withTransaction).
  (b) `restore_failed` is reset by any upsert of the attachment record (literal AC5 "record changes") and by a full rebuild.
  (c) No restore after a live sync pull: text for an attachment whose record arrives by sync (read elsewhere) comes at the next start or branch open; the sync path was left alone.
  (d) Re-read text whose sha differs from the record's (e.g. another unpdf version) is indexed with its true sha but cached under the record's sha (the key the next restore looks up), so it is not read again at every rebuild.
  (e) Only `application/pdf` records are read again.
  (f) No route/tool/capability/dependency/schema-field change: `permissions.ts`, `local-mode-routes.txt`, the MCP pin and the 35.3 policy tables unchanged.
- **Verification**: `pnpm -s build` 0; `pnpm -s typecheck` 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 483 files passed / 2 skipped, 4509 tests passed / 34 skipped; Playwright (own server :3997) 189 passed, 3 skipped.

### File List

- packages/core/src/index-db/attachment-text.ts (new)
- packages/core/src/index-db/attachment-text.test.ts (new)
- packages/core/src/index-db/schema.sql
- packages/core/src/index-db/database.ts
- packages/core/src/index-db/upsert.ts
- packages/core/src/index-db/rebuild.ts
- packages/core/src/index-db/index.ts
- packages/core/src/transaction/with-transaction.ts
- packages/core/src/canonical-store/layout-readers.test.ts
- packages/server/src/attachments/text-restore.ts (new)
- packages/server/src/attachments/text-restore.test.ts (new)
- packages/server/src/attachments/extraction-queue.ts
- packages/server/src/context.ts
- packages/server/src/routes/server-setup.ts
- scripts/index/rebuild.ts
- scripts/index/rebuild.test.ts (new)
- docs/operating/cli.md
- docs/design/blob-storage-spec.md
- _bmad-output/implementation-artifacts/35-8-pdf-text-index-rebuild.md (new)
- _bmad-output/implementation-artifacts/sprint-status.yaml (gitignored)

## Change Log

- 2027-01-01: story created (ready-for-dev).
- 2027-01-01: implemented (text cache, attachment_text_sources, rebuild restore, server re-read of missing PDFs, CLI counts, docs); status review.
