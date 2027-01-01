/**
 * Story 35.8 — PDF text survives an index rebuild.
 *
 * `attachment_text` (FTS5) holds the text of every PDF that was read. The text
 * comes only from the PDF bytes (in git, or in the blob store — network for
 * R2/S3), and only the server can read PDFs (unpdf lives there). So the index
 * keeps two things next to it:
 *
 *   - a text cache in the state folder, `<state>/attachment-text/<aa>/<sha>.json`
 *     (`sha` = the text's `sha256_of_content`, which the attachment record
 *     stores as `extracted_text_sha256`). Every write of text rows saves it
 *     (withTransaction, and the server's restore job). A branch index uses
 *     main's folder: the cache is content-addressed, so sharing is safe.
 *   - a derived table `attachment_text_sources` naming the attachments whose
 *     record carries `extracted_text_sha256` (filled by upsert.ts, cleared by
 *     rebuild.ts), with `restore_failed` for a text the server could not read
 *     again (not retried at every start).
 *
 * `restoreAttachmentText` (the end of every `rebuildIndex`, and the server's
 * start) keeps the rows that are there, drops rows of attachments that are
 * gone, fills missing ones from the cache and answers the ones still missing
 * (for the server to read again). No PDF is read here; nothing is logged.
 */

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { scanEntityFiles } from '../canonical-store/paths.js';
import type { IndexDatabase } from './database.js';

export const ATTACHMENT_TEXT_CACHE_DIR = 'attachment-text';
const SOURCES_BACKFILL_KEY = 'attachment_text_sources_v1';
/** The folder a branch index lives in is `<main state>/worktrees/<key>/` (git/branch-context.ts). */
const WORKTREES = 'worktrees';
const SHA_RE = /^[0-9a-f]{64}$/;

export interface AttachmentTextPage {
  page_number: number;
  content: string;
}

export interface AttachmentTextCacheEntry {
  v: 1;
  sha256_of_content: string;
  pages: AttachmentTextPage[];
}

/**
 * The cache folder for an index: next to its file, or main's for a branch
 * index; null for an in-memory index (no cache).
 */
export function attachmentTextCacheDir(idx: IndexDatabase): string | null {
  const name = idx.db.name;
  if (!name || name === ':memory:') return null;
  const folder = path.dirname(path.resolve(name));
  const parent = path.dirname(folder);
  if (path.basename(parent) === WORKTREES) return path.join(path.dirname(parent), ATTACHMENT_TEXT_CACHE_DIR);
  return path.join(folder, ATTACHMENT_TEXT_CACHE_DIR);
}

function cacheFile(dir: string, sha: string): string {
  return path.join(dir, sha.slice(0, 2), `${sha}.json`);
}

/** Save one attachment's pages under `key` (atomic: temp file + rename). Throws on I/O errors. */
export async function writeAttachmentTextCache(dir: string, key: string, entry: { sha256_of_content: string; pages: AttachmentTextPage[] }): Promise<void> {
  if (!SHA_RE.test(key)) throw new Error('attachment text cache: the key is not a sha256');
  const file = cacheFile(dir, key);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const body: AttachmentTextCacheEntry = { v: 1, sha256_of_content: entry.sha256_of_content, pages: entry.pages };
  try {
    await writeFile(tmp, JSON.stringify(body));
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

/** The text rows of one attachment, in page order. */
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

/**
 * Save the rows of these attachments to the cache, under their text sha.
 * Best effort: answers how many were saved and how many failed; never throws.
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

/** Every attachment that has text rows. */
function attachmentsWithText(idx: IndexDatabase): Set<string> {
  return new Set(
    idx.db
      .prepare<[], { attachment_id: string }>('SELECT DISTINCT attachment_id FROM attachment_text')
      .all()
      .map((r) => r.attachment_id),
  );
}

/**
 * Seed the cache from the rows the index already holds (the index of an
 * archive read before 35.8: no PDF is read again for those). Rows whose cache
 * file exists are skipped.
 */
export async function seedAttachmentTextCache(idx: IndexDatabase): Promise<{ saved: number; failed: number }> {
  if (!attachmentTextCacheDir(idx)) return { saved: 0, failed: 0 };
  return saveAttachmentTextToCache(idx, attachmentsWithText(idx), { onlyMissing: true });
}

/** Write one attachment's text rows (replacing any it had) in one index transaction. */
export function replaceAttachmentTextRows(idx: IndexDatabase, attachmentId: string, sha256OfContent: string, pages: readonly AttachmentTextPage[]): void {
  idx.transaction(() => {
    idx.db.prepare('DELETE FROM attachment_text WHERE attachment_id = ?').run(attachmentId);
    const insert = idx.db.prepare('INSERT INTO attachment_text (attachment_id, page_number, content, sha256_of_content) VALUES (?, ?, ?, ?)');
    for (const p of pages) {
      if (p.content.trim().length === 0) continue;
      insert.run(attachmentId, p.page_number, p.content, sha256OfContent);
    }
  });
}

/** Called by upsertEntity for every attachment record (inside its transaction). */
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

export interface MissingAttachmentText {
  attachment_id: string;
  extracted_text_sha256: string;
}

export interface RestoreAttachmentTextResult {
  /** Attachments whose rows were already there (kept as they were). */
  kept: number;
  /** Attachments whose rows were filled from the cache. */
  restored: number;
  /** Attachments whose rows were dropped (the attachment is gone). */
  pruned: number;
  /** Attachments that should have text and still have none (the server reads these again). */
  missing: MissingAttachmentText[];
  /** Missing attachments the server already failed to read (not retried until a rebuild or a record change). */
  failed_before: number;
}

/**
 * Bring `attachment_text` in line with the records: keep what is there, drop
 * the rows of attachments no longer indexed, fill the missing ones from the
 * cache. Seeds the cache from present rows first.
 */
export async function restoreAttachmentText(idx: IndexDatabase): Promise<RestoreAttachmentTextResult> {
  await seedAttachmentTextCache(idx);
  const dir = attachmentTextCacheDir(idx);

  // Rows of attachments that are gone (deleted, or not in this checkout).
  const present = attachmentsWithText(idx);
  const indexed = new Set(
    idx.db
      .prepare<[], { id: string }>("SELECT id FROM entities WHERE type = 'attachment'")
      .all()
      .map((r) => r.id),
  );
  const gone = [...present].filter((id) => !indexed.has(id));
  if (gone.length > 0) {
    const del = idx.db.prepare('DELETE FROM attachment_text WHERE attachment_id = ?');
    idx.transaction(() => {
      for (const id of gone) del.run(id);
    });
  }

  const wanted = idx.db
    .prepare<[], { attachment_id: string; extracted_text_sha256: string; restore_failed: string | null }>(
      'SELECT attachment_id, extracted_text_sha256, restore_failed FROM attachment_text_sources ORDER BY attachment_id',
    )
    .all();
  let kept = 0;
  let restored = 0;
  let failedBefore = 0;
  const missing: MissingAttachmentText[] = [];
  const fills: Array<{ id: string; entry: AttachmentTextCacheEntry }> = [];
  for (const w of wanted) {
    // Only attachments this index knows (the prune above would drop the rest).
    if (!indexed.has(w.attachment_id)) continue;
    if (present.has(w.attachment_id)) {
      kept++;
      continue;
    }
    const entry = dir ? await readAttachmentTextCache(dir, w.extracted_text_sha256) : null;
    if (entry && entry.pages.some((p) => p.content.trim().length > 0)) {
      fills.push({ id: w.attachment_id, entry });
      continue;
    }
    if (w.restore_failed) {
      failedBefore++;
      continue;
    }
    missing.push({ attachment_id: w.attachment_id, extracted_text_sha256: w.extracted_text_sha256 });
  }
  if (fills.length > 0) {
    idx.transaction(() => {
      for (const f of fills) replaceAttachmentTextRows(idx, f.id, f.entry.sha256_of_content, f.entry.pages);
    });
    restored = fills.length;
  }
  return { kept, restored, pruned: gone.length, missing, failed_before: failedBefore };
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
