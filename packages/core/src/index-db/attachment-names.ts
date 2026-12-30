import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { scanEntityFiles } from '../canonical-store/paths.js';
import type { IndexDatabase } from './database.js';
import { upsertEntity } from './upsert.js';

const BACKFILL_KEY = 'attachment_names_v1';

/**
 * Story 32.7 — one-time re-index of the Attachment records of an index built
 * before attachments were named by their file name (they had no display name,
 * so every list showed "Unknown attachment"). Reads only the attachment
 * records; the data repo is not changed. A marker in index_meta records it.
 */
export async function backfillAttachmentNames(idx: IndexDatabase, dataRepoRoot: string, opts: { now?: () => Date } = {}): Promise<{ ran: boolean; attachments: number }> {
  const done = idx.db.prepare('SELECT value FROM index_meta WHERE key = ?').get(BACKFILL_KEY) as { value: string } | undefined;
  if (done) return { ran: false, attachments: 0 };
  const files: Array<{ relPath: string; file: ReturnType<typeof parseFrontmatter> }> = [];
  for (const f of (await scanEntityFiles(dataRepoRoot, 'attachment')).files) {
    try {
      const file = parseFrontmatter(await readFile(f.absPath, 'utf8'));
      if (file.frontmatter.type === 'attachment') files.push({ relPath: path.relative(dataRepoRoot, f.absPath), file });
    } catch {
      // a broken file is the rebuild's problem, not this job's
    }
  }
  idx.transaction(() => {
    for (const f of files) upsertEntity(idx, { type: 'attachment', filePath: f.relPath, file: f.file });
    markAttachmentNamesBackfillDone(idx, opts.now?.() ?? new Date());
  });
  return { ran: true, attachments: files.length };
}

/** Mark the backfill as done (a full rebuild names attachments itself). */
export function markAttachmentNamesBackfillDone(idx: IndexDatabase, now: Date = new Date()): void {
  idx.db.prepare('INSERT OR REPLACE INTO index_meta (key, value) VALUES (?, ?)').run(BACKFILL_KEY, now.toISOString());
}
