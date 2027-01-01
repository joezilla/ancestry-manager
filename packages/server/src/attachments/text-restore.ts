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
 * next start); one that may pass (a timeout, an unknown error, a blob not
 * found or damaged) is retried at the next starts and recorded after a few;
 * an unreachable store is retried after a pause, then at the next start.
 */

import {
  AttachmentContentError,
  BlobConfigError,
  BlobIntegrityError,
  BlobNotFoundError,
  BlobUnavailableError,
  attachmentTextCacheDir,
  attachmentTextRowSha,
  backfillAttachmentTextSources,
  markAttachmentTextRestoreFailed,
  noteAttachmentTextRestoreAttempt,
  pruneAttachmentTextCache,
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
  /** The text arrived meanwhile, the record changed or is gone, or the job was already queued. */
  skipped: number;
  /** Failed at an earlier start; not retried until a rebuild or a record change. */
  failed_before: number;
  /** Text cache files that could not be written (a full or read-only state folder). */
  cache_failed: number;
  /** Cache entries no index refers to any more, removed (start on main only). */
  cache_removed: number;
}

export type TextRestoreOutcome = 're_read' | 'failed' | 'failed_transient' | 'skipped';

/** What one job answers to the queue. */
export interface TextRestoreJobResult {
  outcome: TextRestoreOutcome;
  /** The store did not answer (unreachable, timed out): the queue tries again after a pause. */
  retry?: boolean;
  /** No store is configured (or its configuration is broken): the rest of this run waits for the next start. */
  stopRun?: boolean;
  /** The text was indexed but its cache file could not be written. */
  cache_failed?: boolean;
}

const MAX_PDF_BYTES = 100 * 1024 * 1024;
/** Extraction failures that reading again will not change: recorded at once. */
const DETERMINISTIC_EXTRACT_CODES = new Set(['NO_TEXT_LAYER', 'CORRUPT_PDF', 'TOO_MANY_PAGES']);
/** Record problems that reading again will not change: recorded at once. */
const DETERMINISTIC_CONTENT_CODES = new Set(['invalid_record', 'not_found', 'unsafe_path', 'too_large']);
/** A PDF, however the mime was written (parameters, case, the legacy x- form). */
const PDF_MIMES = new Set(['application/pdf', 'application/x-pdf']);
const DEFAULT_READ_TIMEOUT_MS = 120_000;

export interface TextRestoreDeps {
  /** Test seam: the extractor (default `extractPdfText`). */
  extract?: (bytes: Buffer) => Promise<PdfExtractResult>;
  /** How long one read of the PDF may take before it counts as the store not answering (default 120 s). */
  readTimeoutMs?: number;
}

function emptyTally(): TextRestoreTally {
  return { kept: 0, restored_from_cache: 0, pruned: 0, queued: 0, re_read: 0, failed: 0, failed_transient: 0, skipped: 0, failed_before: 0, cache_failed: 0, cache_removed: 0 };
}

/** An error's class or code only: messages can carry paths (35.6). */
export function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(code)) return code;
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(name) ? name : 'Error';
}

export function isPdfMime(mime: unknown): boolean {
  return typeof mime === 'string' && PDF_MIMES.has(mime.split(';')[0]!.trim().toLowerCase());
}

/**
 * Restore the acting branch's PDF text (main when none). Resolves once the
 * cache restore is done and the jobs are queued; `done` settles when this
 * run's jobs have all reported (not the whole queue) and the summary is logged.
 * The jobs run one at a time, after any user extraction waiting in the queue.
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
  tally.cache_failed = r.cache_failed;
  // Start on main: drop cache entries of deleted attachments (never on a branch; counts only).
  if ((opts.where ?? 'start') === 'start') {
    try {
      tally.cache_removed = (await pruneAttachmentTextCache(index)).removed;
    } catch {
      // best effort: the next start tries again
    }
  }
  let reported = 0;
  let resolveJobs!: () => void;
  const jobsDone = new Promise<void>((resolve) => {
    resolveJobs = resolve;
  });
  if (queue) {
    for (const item of r.missing) {
      const queued = queue.enqueueTextRestore(item, (out, info) => {
        tally[out] += 1;
        if (info?.cache_failed) tally.cache_failed += 1;
        reported += 1;
        if (reported === tally.queued) resolveJobs();
      });
      if (queued) tally.queued += 1;
      else tally.skipped += 1;
    }
  }
  if (reported === tally.queued) resolveJobs();
  const log = (): void => {
    if (tally.restored_from_cache + tally.pruned + tally.queued + tally.failed_before + tally.cache_failed + tally.cache_removed === 0) return;
    const missingWithoutQueue = queue ? 0 : r.missing.length;
    ctx.logger.info(
      { where: opts.where ?? 'start', ...tally, ...(missingWithoutQueue ? { missing: missingWithoutQueue } : {}) },
      'attachment_text_restore',
    );
  };
  const done = jobsDone.then(log);
  return { tally, done };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('read timed out'), { code: 'READ_TIMEOUT' })), ms);
    timer.unref?.();
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** One text-only job: runs on the acting branch (the queue holds its lease). */
export async function restoreOneAttachmentText(
  ctx: ServerContext,
  item: MissingAttachmentText,
  deps: TextRestoreDeps = {},
): Promise<TextRestoreJobResult> {
  const index = ctx.index;
  const id = item.attachment_id;
  // Still wanted: the record's text sha unchanged, and the rows as they were when listed
  // (none, or the outdated ones) — nobody wrote the text meanwhile.
  const still = (): boolean => {
    const row = index.db
      .prepare<[string], { extracted_text_sha256: string }>('SELECT extracted_text_sha256 FROM attachment_text_sources WHERE attachment_id = ?')
      .get(id);
    return row !== undefined && row.extracted_text_sha256 === item.extracted_text_sha256 && attachmentTextRowSha(index, id) === (item.row_sha256 ?? null);
  };
  if (!still()) return { outcome: 'skipped' };

  let fm: Record<string, unknown>;
  try {
    fm = (await readEntity(ctx.dataRepoRoot, 'attachment', id)).frontmatter as Record<string, unknown>;
  } catch {
    return { outcome: 'skipped' };
  }

  // Only PDFs are read for text (a text sha on another file came from elsewhere): no fetch.
  if (!isPdfMime(fm['mime'])) {
    markAttachmentTextRestoreFailed(index, id, 'not_pdf');
    return { outcome: 'failed' };
  }

  // A failure that may pass: counted, recorded after a few starts.
  const attempt = (code: string): TextRestoreJobResult =>
    noteAttachmentTextRestoreAttempt(index, id, code) ? { outcome: 'failed' } : { outcome: 'failed_transient' };

  let bytes: Buffer;
  try {
    bytes = await withTimeout(readAttachmentBuffer({ dataRepoRoot: ctx.dataRepoRoot, blobStore: ctx.blobStore }, fm, { maxBytes: MAX_PDF_BYTES }), deps.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS);
  } catch (err) {
    if (err instanceof BlobUnavailableError || (err as { code?: unknown }).code === 'READ_TIMEOUT') return { outcome: 'failed_transient', retry: true };
    if ((err instanceof AttachmentContentError && err.code === 'no_store') || err instanceof BlobConfigError) return { outcome: 'failed_transient', stopRun: true };
    if (err instanceof AttachmentContentError && DETERMINISTIC_CONTENT_CODES.has(err.code)) {
      markAttachmentTextRestoreFailed(index, id, `read_${err.code}`);
      return { outcome: 'failed' };
    }
    if (err instanceof BlobNotFoundError) return attempt('read_blob_not_found');
    if (err instanceof BlobIntegrityError) return attempt('read_blob_integrity');
    // A socket reset, a file-system hiccup, an SDK error: may pass.
    return attempt(`read_${errorCode(err)}`);
  }

  let result: PdfExtractResult;
  try {
    result = await (deps.extract ?? ((b: Buffer) => extractPdfText(b, { timeoutMs: 30_000 })))(bytes);
  } catch (err) {
    if (err instanceof ExtractError && DETERMINISTIC_EXTRACT_CODES.has(err.code)) {
      markAttachmentTextRestoreFailed(index, id, err.code);
      return { outcome: 'failed' };
    }
    // TIMEOUT, UNKNOWN: not read again at every start for ever.
    return attempt(err instanceof ExtractError ? err.code : 'UNKNOWN');
  }

  // Another write may have indexed it while the PDF was read.
  if (!still()) return { outcome: 'skipped' };
  const pages = result.pages.map((content, i) => ({ page_number: i + 1, content })).filter((p) => p.content.trim().length > 0);
  replaceAttachmentTextRows(index, id, result.textSha256, pages);
  // Cached under the record's sha: the key the next restore looks up (see core attachment-text.ts).
  const dir = attachmentTextCacheDir(index);
  let cacheFailed = false;
  if (dir) {
    await writeAttachmentTextCache(dir, item.extracted_text_sha256, { sha256_of_content: result.textSha256, pages }).catch(() => {
      cacheFailed = true;
    });
  }
  return cacheFailed ? { outcome: 're_read', cache_failed: true } : { outcome: 're_read' };
}
