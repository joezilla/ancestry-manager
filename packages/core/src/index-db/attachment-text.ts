/**
 * Story 35.8 — PDF text survives an index rebuild.
 *
 * `attachment_text` (FTS5) holds the text of every PDF that was read. The text
 * comes only from the PDF bytes (in git, or in the blob store — network for
 * R2/S3), and only the server can read PDFs (unpdf lives there). So the index
 * keeps two things next to it:
 *
 *   - a text cache in the state folder, `<state>/attachment-text/<aa>/<key>.json`.
 *     The key is the attachment record's `extracted_text_sha256` (the value a
 *     restore looks up). Normally it equals the body's `sha256_of_content`;
 *     when the server read a PDF again and got a different text sha (another
 *     unpdf version), the body carries the new sha under the record's key —
 *     do not "fix" the key back to the body sha, or every rebuild would read
 *     the PDF again. Every write of text rows saves it (withTransaction, the
 *     server's restore job). A branch index uses main's folder (same key, same
 *     document). Folders 0700, files 0600 (family text). The server's start
 *     removes entries no index (main or any branch) refers to any more.
 *   - a derived table `attachment_text_sources` naming the attachments whose
 *     record carries `extracted_text_sha256` (filled by upsert.ts, cleared by
 *     rebuild.ts), with `restore_failed` for a text the server could not read
 *     again (not retried at every start) and `restore_attempts` for failures
 *     that may be passing (recorded after a few).
 *
 * `restoreAttachmentText` (the end of every `rebuildIndex`, and the server's
 * start) keeps the rows that match the record, drops rows of attachments that
 * are gone, fills missing or outdated ones from the cache and answers the ones
 * still missing (for the server to read again; outdated rows stay searchable
 * until then). No PDF is read here; nothing is logged. It works in chunks and
 * yields between them, so a large archive never blocks the event loop long.
 */

import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { scanEntityFiles } from '../canonical-store/paths.js';
import { countEvent } from '../perf/index.js';
import type { IndexDatabase } from './database.js';

export const ATTACHMENT_TEXT_CACHE_DIR = 'attachment-text';
const SOURCES_BACKFILL_KEY = 'attachment_text_sources_v1';
/** The folder a branch index lives in is `<main state>/worktrees/<key>/` (git/branch-context.ts: 12 hex). */
const WORKTREES = 'worktrees';
const BRANCH_KEY_RE = /^[0-9a-f]{12}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const SHARD_RE = /^[0-9a-f]{2}$/;
const CACHE_FILE_RE = /^([0-9a-f]{64})\.json$/;
const CACHE_TMP_RE = /^[0-9a-f]{64}\.json\.\d+\.[0-9a-z]+\.tmp$/;
/** Attachments handled per index transaction / between two yields. */
const CHUNK = 100;
/** Cache files younger than this are never removed (a writer may be about to reference them). */
const CACHE_GC_MIN_AGE_MS = 60 * 60 * 1000;
/** Passing failures (timeouts, unknown errors, a blob not found or damaged) recorded after this many starts. */
export const MAX_TEXT_RESTORE_ATTEMPTS = 3;

const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export interface AttachmentTextPage {
  page_number: number;
  content: string;
}

export interface AttachmentTextCacheEntry {
  v: 1;
  sha256_of_content: string;
  pages: AttachmentTextPage[];
}

function branchIndexFolder(idx: IndexDatabase): { folder: string; branch: boolean } | null {
  const name = idx.db.name;
  if (!name || name === ':memory:') return null;
  const folder = path.dirname(path.resolve(name));
  const parent = path.dirname(folder);
  return { folder, branch: path.basename(parent) === WORKTREES && BRANCH_KEY_RE.test(path.basename(folder)) };
}

/**
 * The cache folder for an index: next to its file, or main's for a branch
 * index (`<state>/worktrees/<12 hex>/index.db`, the exact shape); null for an
 * in-memory index (no cache).
 */
export function attachmentTextCacheDir(idx: IndexDatabase): string | null {
  const where = branchIndexFolder(idx);
  if (!where) return null;
  if (where.branch) return path.join(path.dirname(path.dirname(where.folder)), ATTACHMENT_TEXT_CACHE_DIR);
  return path.join(where.folder, ATTACHMENT_TEXT_CACHE_DIR);
}

function cacheFile(dir: string, sha: string): string {
  return path.join(dir, sha.slice(0, 2), `${sha}.json`);
}

/** Save one attachment's pages under `key` (atomic: temp file + rename; 0700 folders, 0600 files). Throws on I/O errors. */
export async function writeAttachmentTextCache(dir: string, key: string, entry: { sha256_of_content: string; pages: AttachmentTextPage[] }): Promise<void> {
  if (!SHA_RE.test(key)) throw new Error('attachment text cache: the key is not a sha256');
  const file = cacheFile(dir, key);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const body: AttachmentTextCacheEntry = { v: 1, sha256_of_content: entry.sha256_of_content, pages: entry.pages };
  try {
    await writeFile(tmp, JSON.stringify(body), { mode: 0o600 });
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

/** The cached pages under `key`, or null when there are none or the file is damaged. */
export async function readAttachmentTextCache(dir: string, key: string): Promise<AttachmentTextCacheEntry | null> {
  if (!SHA_RE.test(key)) return null;
  let raw: string;
  try {
    raw = await readFile(cacheFile(dir, key), 'utf8');
  } catch {
    return null;
  }
  try {
    const v = JSON.parse(raw) as Partial<AttachmentTextCacheEntry>;
    if (v.v !== 1 || typeof v.sha256_of_content !== 'string' || !SHA_RE.test(v.sha256_of_content) || !Array.isArray(v.pages)) return null;
    const pages: AttachmentTextPage[] = [];
    for (const p of v.pages as unknown[]) {
      const page = p as Partial<AttachmentTextPage> | null;
      if (!page || !Number.isInteger(page.page_number) || (page.page_number as number) < 1 || typeof page.content !== 'string') return null;
      pages.push({ page_number: page.page_number as number, content: page.content });
    }
    return { v: 1, sha256_of_content: v.sha256_of_content, pages };
  } catch {
    return null;
  }
}

export function hasAttachmentTextCache(dir: string, key: string): boolean {
  return SHA_RE.test(key) && existsSync(cacheFile(dir, key));
}

/** The text rows of one attachment, in page order (one scan of the FTS table: for single lookups only). */
export function attachmentTextRows(idx: IndexDatabase, attachmentId: string): { sha256_of_content: string; pages: AttachmentTextPage[] } | null {
  const rows = idx.db
    .prepare<[string], { page_number: number; content: string; sha256_of_content: string }>(
      'SELECT page_number, content, sha256_of_content FROM attachment_text WHERE attachment_id = ?',
    )
    .all(attachmentId);
  if (rows.length === 0) return null;
  rows.sort((a, b) => Number(a.page_number) - Number(b.page_number));
  return { sha256_of_content: rows[0]!.sha256_of_content, pages: rows.map((r) => ({ page_number: Number(r.page_number), content: r.content })) };
}

/** The text sha of an attachment's rows, or null when it has none (stops at the first row). */
export function attachmentTextRowSha(idx: IndexDatabase, attachmentId: string): string | null {
  const row = idx.db
    .prepare<[string], { sha256_of_content: string }>('SELECT sha256_of_content FROM attachment_text WHERE attachment_id = ? LIMIT 1')
    .get(attachmentId);
  return row ? row.sha256_of_content : null;
}

interface PresentText {
  sha: string;
  rowids: number[];
}

/**
 * Every attachment with text rows: its text sha and row ids, in one scan of
 * the FTS table (`attachment_id` is UNINDEXED, so a per-attachment lookup is a
 * full scan each; row ids are the FTS table's fast path).
 */
function presentText(idx: IndexDatabase): Map<string, PresentText> {
  const out = new Map<string, PresentText>();
  const stmt = idx.db.prepare<[], { rid: number; attachment_id: string; sha256_of_content: string }>(
    'SELECT rowid AS rid, attachment_id, sha256_of_content FROM attachment_text',
  );
  for (const r of stmt.iterate()) {
    const cur = out.get(r.attachment_id);
    if (cur) cur.rowids.push(Number(r.rid));
    else out.set(r.attachment_id, { sha: r.sha256_of_content, rowids: [Number(r.rid)] });
  }
  return out;
}

/** The highest row id of the FTS table: changes when anyone writes text rows. */
function textMarker(idx: IndexDatabase): number | null {
  const row = idx.db.prepare<[], { rid: number }>('SELECT rowid AS rid FROM attachment_text ORDER BY rowid DESC LIMIT 1').get();
  return row ? Number(row.rid) : null;
}

function pagesByRowids(idx: IndexDatabase, attachmentId: string, sha: string, rowids: readonly number[]): AttachmentTextPage[] {
  const pages: AttachmentTextPage[] = [];
  for (let i = 0; i < rowids.length; i += 500) {
    const part = rowids.slice(i, i + 500);
    const rows = idx.db
      .prepare<number[], { attachment_id: string; page_number: number; content: string; sha256_of_content: string }>(
        `SELECT attachment_id, page_number, content, sha256_of_content FROM attachment_text WHERE rowid IN (${part.map(() => '?').join(',')})`,
      )
      .all(...part);
    for (const r of rows) if (r.attachment_id === attachmentId && r.sha256_of_content === sha) pages.push({ page_number: Number(r.page_number), content: r.content });
  }
  return pages.sort((a, b) => a.page_number - b.page_number);
}

function deleteRowids(idx: IndexDatabase, rowids: readonly number[]): void {
  const del = idx.db.prepare('DELETE FROM attachment_text WHERE rowid = ?');
  for (const rid of rowids) del.run(rid);
}

/**
 * Save the rows of these attachments to the cache, under their text sha.
 * Best effort: answers how many were saved and how many failed; never throws.
 * (withTransaction: a handful of attachments per write.)
 */
export async function saveAttachmentTextToCache(idx: IndexDatabase, attachmentIds: Iterable<string>, opts: { onlyMissing?: boolean } = {}): Promise<{ saved: number; failed: number }> {
  const dir = attachmentTextCacheDir(idx);
  let saved = 0;
  let failed = 0;
  if (!dir) return { saved, failed };
  for (const id of new Set(attachmentIds)) {
    try {
      const rows = attachmentTextRows(idx, id);
      if (!rows || !SHA_RE.test(rows.sha256_of_content)) continue;
      if (opts.onlyMissing && hasAttachmentTextCache(dir, rows.sha256_of_content)) continue;
      await writeAttachmentTextCache(dir, rows.sha256_of_content, rows);
      saved++;
    } catch {
      failed++;
    }
  }
  return { saved, failed };
}

interface WantedText {
  attachment_id: string;
  extracted_text_sha256: string;
  restore_failed: string | null;
}

function wantedText(idx: IndexDatabase): WantedText[] {
  return idx.db
    .prepare<[], WantedText>('SELECT attachment_id, extracted_text_sha256, restore_failed FROM attachment_text_sources ORDER BY attachment_id')
    .all();
}

/**
 * Seed the cache from the rows the index already holds (the index of an
 * archive read before 35.8: no PDF is read again for those). Only rows that
 * match their record's text sha, under that sha; rows whose cache file exists
 * are skipped before any page is read. Yields between chunks.
 */
export async function seedAttachmentTextCache(idx: IndexDatabase): Promise<{ saved: number; failed: number }> {
  const dir = attachmentTextCacheDir(idx);
  if (!dir) return { saved: 0, failed: 0 };
  const present = presentText(idx);
  let saved = 0;
  let failed = 0;
  let n = 0;
  for (const w of wantedText(idx)) {
    const rows = present.get(w.attachment_id);
    if (!rows || rows.sha !== w.extracted_text_sha256 || !SHA_RE.test(rows.sha)) continue;
    if (++n % CHUNK === 0) await yieldToLoop();
    if (hasAttachmentTextCache(dir, rows.sha)) continue;
    try {
      const pages = pagesByRowids(idx, w.attachment_id, rows.sha, rows.rowids);
      if (pages.length === 0) continue;
      await writeAttachmentTextCache(dir, rows.sha, { sha256_of_content: rows.sha, pages });
      saved++;
    } catch {
      failed++;
    }
  }
  if (failed > 0) countEvent('index.attachment_text_cache_failed', undefined, failed);
  return { saved, failed };
}

/** Write one attachment's text rows (replacing any it had) in one index transaction. */
export function replaceAttachmentTextRows(idx: IndexDatabase, attachmentId: string, sha256OfContent: string, pages: readonly AttachmentTextPage[]): void {
  idx.transaction(() => {
    idx.db.prepare('DELETE FROM attachment_text WHERE attachment_id = ?').run(attachmentId);
    insertPages(idx, attachmentId, sha256OfContent, pages);
  });
}

function insertPages(idx: IndexDatabase, attachmentId: string, sha256OfContent: string, pages: readonly AttachmentTextPage[]): void {
  const insert = idx.db.prepare('INSERT INTO attachment_text (attachment_id, page_number, content, sha256_of_content) VALUES (?, ?, ?, ?)');
  for (const p of pages) {
    if (p.content.trim().length === 0) continue;
    insert.run(attachmentId, p.page_number, p.content, sha256OfContent);
  }
}

/** Called by upsertEntity for every attachment record (inside its transaction). Resets failures and attempts. */
export function upsertAttachmentTextSource(idx: IndexDatabase, attachmentId: string, fm: Record<string, unknown>): void {
  const sha = fm['extracted_text_sha256'];
  idx.db.prepare('DELETE FROM attachment_text_sources WHERE attachment_id = ?').run(attachmentId);
  if (typeof sha === 'string' && SHA_RE.test(sha)) {
    idx.db.prepare('INSERT INTO attachment_text_sources (attachment_id, extracted_text_sha256) VALUES (?, ?)').run(attachmentId, sha);
  }
}

/** Record that the server could not read an attachment's text again (deterministic failure: no retry at the next start). */
export function markAttachmentTextRestoreFailed(idx: IndexDatabase, attachmentId: string, code: string): void {
  idx.db.prepare('UPDATE attachment_text_sources SET restore_failed = ? WHERE attachment_id = ?').run(code, attachmentId);
}

/**
 * Count a failure that may be passing (a timeout, an unknown error, a blob not
 * found or damaged). After `max` of them (one per start) it is recorded like a
 * deterministic one. Answers true when it was recorded.
 */
export function noteAttachmentTextRestoreAttempt(idx: IndexDatabase, attachmentId: string, code: string, max = MAX_TEXT_RESTORE_ATTEMPTS): boolean {
  return idx.transaction(() => {
    idx.db.prepare('UPDATE attachment_text_sources SET restore_attempts = restore_attempts + 1 WHERE attachment_id = ?').run(attachmentId);
    const row = idx.db
      .prepare<[string], { restore_attempts: number }>('SELECT restore_attempts FROM attachment_text_sources WHERE attachment_id = ?')
      .get(attachmentId);
    if (!row || row.restore_attempts < max) return false;
    markAttachmentTextRestoreFailed(idx, attachmentId, code);
    return true;
  });
}

export interface MissingAttachmentText {
  attachment_id: string;
  extracted_text_sha256: string;
  /**
   * The sha of the rows the attachment had when it was listed: null when it
   * had none, else outdated rows (a different text sha than the record's,
   * kept searchable until the new text is read). A job that finds other rows
   * is skipped (someone wrote the text meanwhile).
   */
  row_sha256?: string | null;
}

export interface RestoreAttachmentTextResult {
  /** Attachments whose rows match the record (kept as they were). */
  kept: number;
  /** Attachments whose rows were filled (or outdated rows replaced) from the cache. */
  restored: number;
  /** Attachments whose rows were dropped (the attachment is gone). */
  pruned: number;
  /** Attachments that should have text and still have none or outdated rows (the server reads these again). */
  missing: MissingAttachmentText[];
  /** Missing attachments the server already failed to read (not retried until a rebuild or a record change). */
  failed_before: number;
  /** Cache files that could not be written while seeding (a full or read-only state folder). */
  cache_failed: number;
}

/**
 * Bring `attachment_text` in line with the records: keep rows that match,
 * drop the rows of attachments no longer indexed, fill missing or outdated
 * ones from the cache. Seeds the cache from matching rows first. Each fill is
 * checked again inside its transaction (the record's sha unchanged, nobody
 * wrote the attachment's rows meanwhile), so newer text is never overwritten.
 */
export async function restoreAttachmentText(idx: IndexDatabase, opts: { /** Test seam: runs after a chunk's cache reads, before its fill. */ beforeFill?: () => void } = {}): Promise<RestoreAttachmentTextResult> {
  const seeded = await seedAttachmentTextCache(idx);
  const dir = attachmentTextCacheDir(idx);

  // Rows of attachments that are gone (deleted, or not in this checkout): by row id, in one sync pass.
  let present = presentText(idx);
  const indexed = new Set(
    idx.db
      .prepare<[], { id: string }>("SELECT id FROM entities WHERE type = 'attachment'")
      .all()
      .map((r) => r.id),
  );
  const gone = [...present.keys()].filter((id) => !indexed.has(id));
  if (gone.length > 0) {
    idx.transaction(() => {
      for (const id of gone) deleteRowids(idx, present.get(id)!.rowids);
    });
    for (const id of gone) present.delete(id);
  }
  let marker = textMarker(idx);

  const sourceSha = idx.db.prepare<[string], { extracted_text_sha256: string }>('SELECT extracted_text_sha256 FROM attachment_text_sources WHERE attachment_id = ?');
  const wanted = wantedText(idx).filter((w) => indexed.has(w.attachment_id));
  let kept = 0;
  let restored = 0;
  let failedBefore = 0;
  const missing: MissingAttachmentText[] = [];
  for (let i = 0; i < wanted.length; i += CHUNK) {
    const fills: Array<{ w: WantedText; entry: AttachmentTextCacheEntry; expectSha: string | null }> = [];
    for (const w of wanted.slice(i, i + CHUNK)) {
      const rows = present.get(w.attachment_id);
      if (rows && rows.sha === w.extracted_text_sha256) {
        kept++;
        continue;
      }
      const entry = dir ? await readAttachmentTextCache(dir, w.extracted_text_sha256) : null;
      const usable = entry !== null && entry.pages.some((p) => p.content.trim().length > 0);
      // Rows read again by the server under another text sha (cached under the record's sha): current.
      if (rows && usable && entry.sha256_of_content === rows.sha) {
        kept++;
        continue;
      }
      if (usable) {
        fills.push({ w, entry, expectSha: rows ? rows.sha : null });
        continue;
      }
      if (w.restore_failed) {
        failedBefore++;
        continue;
      }
      missing.push({ attachment_id: w.attachment_id, extracted_text_sha256: w.extracted_text_sha256, row_sha256: rows ? rows.sha : null });
    }
    if (fills.length > 0) {
      opts.beforeFill?.();
      idx.transaction(() => {
        // Someone wrote text rows while the cache was read: look again (one scan).
        if (textMarker(idx) !== marker) present = presentText(idx);
        for (const f of fills) {
          const id = f.w.attachment_id;
          if (sourceSha.get(id)?.extracted_text_sha256 !== f.w.extracted_text_sha256) continue;
          const cur = present.get(id);
          if ((cur ? cur.sha : null) !== f.expectSha) {
            kept++;
            continue;
          }
          if (cur) deleteRowids(idx, cur.rowids);
          insertPages(idx, id, f.entry.sha256_of_content, f.entry.pages);
          restored++;
        }
        marker = textMarker(idx);
      });
    }
    await yieldToLoop();
  }
  return { kept, restored, pruned: gone.length, missing, failed_before: failedBefore, cache_failed: seeded.failed };
}

/**
 * Remove cache entries that no index refers to any more (deleted attachments,
 * text replaced by a newer one), and temp files a crash left behind. Only for
 * main's index: the references are main's `attachment_text_sources` and every
 * branch index's (`<state>/worktrees/<key>/index.db`, opened read-only). If
 * any index cannot be read or has not listed its attachments yet, nothing is
 * removed. Files younger than an hour are kept (a writer may be about to
 * reference them). Only names of the cache's own shape are touched; links and
 * folders are never followed.
 */
export async function pruneAttachmentTextCache(idx: IndexDatabase, opts: { now?: number; minAgeMs?: number } = {}): Promise<{ ran: boolean; removed: number; kept: number }> {
  const where = branchIndexFolder(idx);
  const dir = attachmentTextCacheDir(idx);
  const none = { ran: false, removed: 0, kept: 0 };
  if (!where || where.branch || !dir) return none;
  const done = idx.db.prepare('SELECT value FROM index_meta WHERE key = ?').get(SOURCES_BACKFILL_KEY);
  if (!done) return none;
  const referenced = new Set<string>();
  for (const w of wantedText(idx)) referenced.add(w.extracted_text_sha256);

  const worktrees = path.join(where.folder, WORKTREES);
  let keys: string[] = [];
  try {
    keys = (await readdir(worktrees, { withFileTypes: true })).filter((d) => d.isDirectory() && BRANCH_KEY_RE.test(d.name)).map((d) => d.name);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return none;
  }
  for (const key of keys) {
    const file = path.join(worktrees, key, 'index.db');
    if (!existsSync(file)) continue;
    try {
      const db = new Database(file, { readonly: true, fileMustExist: true });
      try {
        if (!db.prepare('SELECT value FROM index_meta WHERE key = ?').get(SOURCES_BACKFILL_KEY)) return none;
        for (const r of db.prepare<[], { extracted_text_sha256: string }>('SELECT extracted_text_sha256 FROM attachment_text_sources').iterate()) {
          referenced.add(r.extracted_text_sha256);
        }
      } finally {
        db.close();
      }
    } catch {
      return none;
    }
  }

  const now = opts.now ?? Date.now();
  const minAge = opts.minAgeMs ?? CACHE_GC_MIN_AGE_MS;
  let removed = 0;
  let kept = 0;
  let shards: string[] = [];
  try {
    shards = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory() && SHARD_RE.test(d.name)).map((d) => d.name);
  } catch {
    return { ran: true, removed, kept };
  }
  let n = 0;
  for (const shard of shards) {
    let files;
    try {
      files = await readdir(path.join(dir, shard), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const f of files) {
      if (++n % 200 === 0) await yieldToLoop();
      if (!f.isFile()) continue;
      const m = CACHE_FILE_RE.exec(f.name);
      if (m) {
        if (m[1]!.slice(0, 2) !== shard) continue;
        if (referenced.has(m[1]!)) {
          kept++;
          continue;
        }
      } else if (!CACHE_TMP_RE.test(f.name)) continue;
      const file = path.join(dir, shard, f.name);
      try {
        const st = await lstat(file);
        if (!st.isFile() || now - st.mtimeMs < minAge) {
          if (m) kept++;
          continue;
        }
        await rm(file, { force: true });
        removed++;
      } catch {
        // gone meanwhile, or not ours to remove: leave it
      }
    }
  }
  return { ran: true, removed, kept };
}

/**
 * Fill `attachment_text_sources` once for an index built before 35.8 (reads
 * the attachment records only; the data repo is not changed). A marker in
 * index_meta records it; a full rebuild fills the table itself.
 */
export async function backfillAttachmentTextSources(idx: IndexDatabase, dataRepoRoot: string, opts: { now?: () => Date } = {}): Promise<{ ran: boolean; attachments: number }> {
  const done = idx.db.prepare('SELECT value FROM index_meta WHERE key = ?').get(SOURCES_BACKFILL_KEY) as { value: string } | undefined;
  if (done) return { ran: false, attachments: 0 };
  const found: Array<{ id: string; fm: Record<string, unknown> }> = [];
  for (const f of (await scanEntityFiles(dataRepoRoot, 'attachment')).files) {
    try {
      const file = parseFrontmatter(await readFile(f.absPath, 'utf8'));
      if (file.frontmatter.type === 'attachment') found.push({ id: file.frontmatter.id, fm: file.frontmatter as unknown as Record<string, unknown> });
    } catch {
      // a broken file is the rebuild's problem, not this job's
    }
  }
  idx.transaction(() => {
    for (const f of found) upsertAttachmentTextSource(idx, f.id, f.fm);
    markAttachmentTextSourcesBackfillDone(idx, opts.now?.() ?? new Date());
  });
  return { ran: true, attachments: found.length };
}

export function markAttachmentTextSourcesBackfillDone(idx: IndexDatabase, now: Date = new Date()): void {
  idx.db.prepare('INSERT OR REPLACE INTO index_meta (key, value) VALUES (?, ?)').run(SOURCES_BACKFILL_KEY, now.toISOString());
}
