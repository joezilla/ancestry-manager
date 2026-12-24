/**
 * Story 14.3 — Startup scanner that re-enqueues Attachment entities with
 * `extraction_status: 'pending'`. Called once during server startup, after
 * `ctx.extractionQueue` is built but before the Fastify app starts listening.
 *
 * Why this exists: the in-process queue lives in process state only. If the
 * server crashes mid-extraction, the entity stays in 'pending' but no worker
 * is processing it. This scan picks them up so the loop converges.
 *
 * Non-fatal on scan failure — logs an error and continues (server still
 * starts; pending entities simply remain searchless until the next clean
 * startup).
 */

import { readFile } from 'node:fs/promises';
import { RepoLayoutError, scanEntityFiles } from '@ancestry-manager/core';
import path from 'node:path';
import type { ServerContext } from '../context.js';
import type { ExtractionQueue } from './extraction-queue.js';

/**
 * Lightweight frontmatter probe — we only need `id` and `extraction_status`.
 * Avoids `readEntity` import circularity and is faster than parsing the
 * full body for a directory of hundreds of files.
 */
function probeFrontmatter(raw: string): {
  id: string | undefined;
  extraction_status: string | undefined;
} {
  if (!raw.startsWith('---')) return { id: undefined, extraction_status: undefined };
  const end = raw.indexOf('\n---', 3);
  if (end < 0) return { id: undefined, extraction_status: undefined };
  const block = raw.slice(3, end);
  let id: string | undefined;
  let extraction_status: string | undefined;
  for (const line of block.split('\n')) {
    // Story 14.3 review P15 — require column-0 (no leading whitespace) so
    // nested YAML keys (e.g., `id:` inside a `created_by:` block) aren't
    // picked up as the entity's top-level id.
    const m = line.match(/^([a-z_]+):\s*(.*)$/);
    if (!m) continue;
    if (m[1] === 'id') id = m[2]!.trim();
    if (m[1] === 'extraction_status') {
      // Strip surrounding quotes if any
      extraction_status = m[2]!.trim().replace(/^["']|["']$/g, '');
    }
    if (id !== undefined && extraction_status !== undefined) break;
  }
  return { id, extraction_status };
}

export async function resumePendingExtractions(
  ctx: ServerContext,
  queue: ExtractionQueue,
): Promise<void> {
  // Story 26.6: both folder layouts, through the core resolver.
  let files: Array<{ id: string; absPath: string }>;
  try {
    const scan = await scanEntityFiles(ctx.dataRepoRoot, 'attachment');
    files = scan.files;
    // 26.6 review: records the scan can't use are named, not skipped silently.
    if (scan.misplaced.length > 0 || scan.duplicates.length > 0) {
      ctx.logger.warn(
        { misplaced: scan.misplaced.slice(0, 20), duplicates: scan.duplicates.slice(0, 20).map((d) => d.ignored), misplaced_count: scan.misplaced.length, duplicate_count: scan.duplicates.length },
        'extraction_resume: some attachment record files are in the wrong bucket folder or in both folder layouts; they are not resumed',
      );
    }
  } catch (err) {
    if (err instanceof RepoLayoutError) throw err;
    ctx.logger.error(
      { err },
      'extraction_resume: listing attachment records failed — server starting without re-enqueue',
    );
    return;
  }

  let pendingCount = 0;
  for (const entry of files) {
    if (!/^AT-[0-9A-HJKMNP-TV-Z]{26}$/.test(entry.id)) continue;
    try {
      const raw = await readFile(entry.absPath, 'utf8');
      const { id, extraction_status } = probeFrontmatter(raw);
      if (id === undefined || extraction_status !== 'pending') continue;
      queue.enqueue(id);
      pendingCount += 1;
    } catch (err) {
      ctx.logger.warn(
        { err, entry: path.basename(entry.absPath) },
        'extraction_resume: file read/parse failed — skipping',
      );
    }
  }

  ctx.logger.info(
    { msg: 'extraction_resume', pending_count: pendingCount },
    'extraction_resume',
  );
}
