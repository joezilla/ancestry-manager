/**
 * Story 35.8 — bring PDF text back after the index was built anew.
 *
 * At start (main), when a branch opens, and after server setup has built the
 * index of a clone: fill `attachment_text_sources` once for an older index,
 * restore text from the text cache (core `restoreAttachmentText`: no PDF is
 * read), then queue a text-only job for each attachment still missing. A job
 * reads the PDF (git or blob store), extracts its text, writes the index rows
 * and the cache, and changes neither the record nor git.
 *
 * Logging: one summary line of counts per run. No names, paths or ids (35.6).
 * A deterministic failure is recorded in `restore_failed` (not retried at the
 * next start); a transient one is retried at the next start.
 */

import {
  AttachmentContentError,
  BlobUnavailableError,
  attachmentTextCacheDir,
  attachmentTextRows,
  backfillAttachmentTextSources,
  markAttachmentTextRestoreFailed,
  readAttachmentBuffer,
  readEntity,
  replaceAttachmentTextRows,
  restoreAttachmentText,
  writeAttachmentTextCache,
  type MissingAttachmentText,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ExtractError, extractPdfText, type PdfExtractResult } from './extract-pdf-text.js';
import type { ExtractionQueue } from './extraction-queue.js';

export interface TextRestoreTally {
  kept: number;
  restored_from_cache: number;
  pruned: number;
  queued: number;
  re_read: number;
  /** Could not be read again for good (recorded; not retried at the next start). */
  failed: number;
  /** Could not be read now (store unreachable, timeout…); retried at the next start. */
  failed_transient: number;
  /** The text arrived meanwhile, the record changed or is gone. */
  skipped: number;
  /** Failed at an earlier start; not retried until a rebuild or a record change. */
  failed_before: number;
}

export type TextRestoreOutcome = 're_read' | 'failed' | 'failed_transient' | 'skipped';

const MAX_PDF_BYTES = 100 * 1024 * 1024;
const DETERMINISTIC_EXTRACT_CODES = new Set(['NO_TEXT_LAYER', 'CORRUPT_PDF', 'TOO_MANY_PAGES']);

export interface TextRestoreDeps {
  /** Test seam: the extractor (default `extractPdfText`). */
  extract?: (bytes: Buffer) => Promise<PdfExtractResult>;
}

function emptyTally(): TextRestoreTally {
  return { kept: 0, restored_from_cache: 0, pruned: 0, queued: 0, re_read: 0, failed: 0, failed_transient: 0, skipped: 0, failed_before: 0 };
}

/**
 * Restore the acting branch's PDF text (main when none). Resolves once the
 * cache restore is done and the jobs are queued; `done` settles when the
 * queued jobs have run and the summary is logged.
 */
export async function restoreAttachmentTextOnOpen(
  ctx: ServerContext,
  queue: ExtractionQueue | undefined,
  opts: { where?: 'start' | 'branch' | 'setup' } = {},
): Promise<{ tally: TextRestoreTally; done: Promise<void> }> {
  const tally = emptyTally();
  const index = ctx.index;
  const filled = await backfillAttachmentTextSources(index, ctx.dataRepoRoot);
  if (filled.ran) ctx.logger.info({ attachments: filled.attachments }, 'index: listed the attachments with PDF text (one-time)');
  const r = await restoreAttachmentText(index);
  tally.kept = r.kept;
  tally.restored_from_cache = r.restored;
  tally.pruned = r.pruned;
  tally.failed_before = r.failed_before;
  if (queue) {
    for (const item of r.missing) {
      queue.enqueueTextRestore(item, (out) => {
        tally[out] += 1;
      });
      tally.queued += 1;
    }
  }
  const log = (): void => {
    if (tally.restored_from_cache + tally.pruned + tally.queued + tally.failed_before === 0) return;
    const missingWithoutQueue = queue ? 0 : r.missing.length;
    ctx.logger.info(
      { where: opts.where ?? 'start', ...tally, ...(missingWithoutQueue ? { missing: missingWithoutQueue } : {}) },
      'attachment_text_restore',
    );
  };
  const done = tally.queued > 0 && queue ? queue.drain().then(log) : Promise.resolve().then(log);
  return { tally, done };
}

/** One text-only job: runs on the acting branch (the queue holds its lease). */
export async function restoreOneAttachmentText(
  ctx: ServerContext,
  item: MissingAttachmentText,
  deps: TextRestoreDeps = {},
): Promise<TextRestoreOutcome> {
  const index = ctx.index;
  const id = item.attachment_id;
  const still = (): boolean => {
    const row = index.db
      .prepare<[string], { extracted_text_sha256: string }>('SELECT extracted_text_sha256 FROM attachment_text_sources WHERE attachment_id = ?')
      .get(id);
    return row !== undefined && row.extracted_text_sha256 === item.extracted_text_sha256 && attachmentTextRows(index, id) === null;
  };
  if (!still()) return 'skipped';

  let fm: Record<string, unknown>;
  try {
    fm = (await readEntity(ctx.dataRepoRoot, 'attachment', id)).frontmatter as Record<string, unknown>;
  } catch {
    return 'skipped';
  }

  // Only PDFs are read for text (a text sha on another file came from elsewhere): no fetch.
  if (fm['mime'] !== 'application/pdf') {
    markAttachmentTextRestoreFailed(index, id, 'not_pdf');
    return 'failed';
  }

  let bytes: Buffer;
  try {
    bytes = await readAttachmentBuffer({ dataRepoRoot: ctx.dataRepoRoot, blobStore: ctx.blobStore }, fm, { maxBytes: MAX_PDF_BYTES });
  } catch (err) {
    if (err instanceof BlobUnavailableError) return 'failed_transient';
    if (err instanceof AttachmentContentError && err.code === 'no_store') return 'failed_transient';
    const code = err instanceof AttachmentContentError ? `read_${err.code}` : typeof (err as { code?: unknown }).code === 'string' ? `read_${String((err as { code: string }).code)}` : 'read_failed';
    markAttachmentTextRestoreFailed(index, id, code);
    return 'failed';
  }

  let result: PdfExtractResult;
  try {
    result = await (deps.extract ?? ((b: Buffer) => extractPdfText(b, { timeoutMs: 30_000 })))(bytes);
  } catch (err) {
    if (err instanceof ExtractError && DETERMINISTIC_EXTRACT_CODES.has(err.code)) {
      markAttachmentTextRestoreFailed(index, id, err.code);
      return 'failed';
    }
    return 'failed_transient';
  }

  // Another write may have indexed it while the PDF was read.
  if (!still()) return 'skipped';
  const pages = result.pages.map((content, i) => ({ page_number: i + 1, content })).filter((p) => p.content.trim().length > 0);
  replaceAttachmentTextRows(index, id, result.textSha256, pages);
  // Cached under the record's sha: the key the next restore looks up.
  const dir = attachmentTextCacheDir(index);
  if (dir) await writeAttachmentTextCache(dir, item.extracted_text_sha256, { sha256_of_content: result.textSha256, pages }).catch(() => undefined);
  return 're_read';
}
