/**
 * Story 14.3 — `extractPdfText`: pure async PDF text extraction.
 *
 * Wraps `unpdf`'s `extractText` with:
 *   - 30s timeout via `Promise.race` (cancelable via injected `AbortSignal`)
 *   - Page-count cap (default 200) — guards against bombed PDFs
 *   - Structured error categorization with `(err as ExtractError).code`
 *     strings: `TIMEOUT`, `NO_TEXT_LAYER`, `CORRUPT_PDF`, `TOO_MANY_PAGES`,
 *     `UNKNOWN`
 *
 * Returns one string per page (via `mergePages: false`) so callers can write
 * one FTS5 row per page in `attachment_text` for page-deep-linked search hits.
 *
 * Pure function — no SQLite, no fs writes, no logging. Caller owns those.
 */

import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export interface PdfExtractResult {
  /** One string per page; length === pageCount. May contain empty strings for blank pages. */
  pages: string[];
  /** Total page count as reported by pdf.js (===  `pages.length`). */
  pageCount: number;
  /** Hex-lowercase SHA-256 of the joined per-page text (newline-separated). */
  textSha256: string;
  /** Total chars across all pages — useful for the entity's logging line. */
  joinedLength: number;
}

export type ExtractErrorCode =
  | 'TIMEOUT'
  | 'NO_TEXT_LAYER'
  | 'CORRUPT_PDF'
  | 'TOO_MANY_PAGES'
  | 'UNKNOWN';

export class ExtractError extends Error {
  readonly code: ExtractErrorCode;
  constructor(code: ExtractErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'ExtractError';
    this.code = code;
  }
}

export interface ExtractPdfTextOptions {
  /** Defaults to 30 seconds. Caller can override for slow CI machines. */
  timeoutMs?: number;
  /** Defaults to 200. PDFs with more pages reject with `TOO_MANY_PAGES`. */
  maxPages?: number;
  /**
   * Story 14.3 review P5 — hard byte cap. Defaults to 100 MiB. The function
   * `stat`s the file first and rejects with `TOO_MANY_PAGES` (re-using the
   * code; could add a CODE if it matters downstream) when the file exceeds
   * this. Guards against OOM on the queue path (large PDFs queued by
   * `create_attachment.apply()` have no size guard upstream beyond the
   * upload route's NFR15a cap).
   */
  maxBytes?: number;
  /** Optional caller-supplied abort signal. Combined with the timeout. */
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_PAGES = 200;
const DEFAULT_MAX_BYTES = 100 * 1024 * 1024; // 100 MiB

/**
 * Extract per-page text from the PDF at `absPath`.
 *
 * KNOWN LEAK on timeout: `unpdf` at v1.6.2 does NOT accept an `AbortSignal`,
 * so when the timeout race wins we return + reject but the underlying
 * pdfjs decode work continues in the background until it settles. The file
 * buffer (`Uint8Array` up to ~100 MiB) is referenced by that promise's
 * closure until then. Practical impact: a long-stuck PDF can hold its
 * buffer for the remainder of the process lifetime. Story-14.3 review P6
 * — flagged for follow-up; would require either upstream `unpdf` change
 * or switching to `definePDFJSModule` with a custom AbortSignal-aware
 * driver.
 *
 * @throws ExtractError with `.code` in {TIMEOUT, NO_TEXT_LAYER, CORRUPT_PDF,
 *         TOO_MANY_PAGES, UNKNOWN}
 */
export async function extractPdfText(
  /** A file path, or (Story 26.4) the bytes themselves, e.g. from `readAttachmentBuffer`. */
  source: string | Buffer,
  opts: ExtractPdfTextOptions = {},
): Promise<PdfExtractResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxPages = opts.maxPages ?? DEFAULT_MAX_PAGES;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;

  // Story 14.3 review P5 — stat first; reject oversize before allocating
  // a Buffer. Guards the queue path, which has no upstream size gate beyond
  // the upload route's NFR15a hard_max (100 MiB for doc kind matches the
  // default here).
  const size = typeof source === 'string' ? (await stat(source)).size : source.length;
  if (size > maxBytes) {
    throw new ExtractError(
      'TOO_MANY_PAGES', // re-use the closest existing code
      `file size ${size} bytes exceeds extractPdfText cap of ${maxBytes} bytes`,
    );
  }

  // Read the buffer first — file I/O errors propagate as Node errno, not
  // our ExtractError category (caller handles file-read failures separately
  // via the existing stat/sha-verify in create_attachment.apply).
  const fileBuffer = typeof source === 'string' ? await readFile(source) : source;
  // unpdf at v1.6.2 rejects Node `Buffer` instances with a strict-type check
  // ("Please provide binary data as `Uint8Array`, rather than `Buffer`"). The
  // copyless conversion below produces a plain Uint8Array view over the same
  // bytes.
  const buffer = new Uint8Array(
    fileBuffer.buffer,
    fileBuffer.byteOffset,
    fileBuffer.byteLength,
  );
  // Lazy-import unpdf so callers that never extract don't pay the import cost
  // (pdfjs internals are non-trivial).
  const { extractText } = await import('unpdf');

  // Construct the timeout race.
  let timeoutId: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new ExtractError('TIMEOUT', `extraction exceeded ${timeoutMs}ms`));
    }, timeoutMs);
  });

  // Wire the caller's AbortSignal so external cancellation also rejects.
  const abortPromise = new Promise<never>((_, reject) => {
    if (opts.signal) {
      if (opts.signal.aborted) {
        reject(new ExtractError('TIMEOUT', 'aborted before start'));
        return;
      }
      opts.signal.addEventListener(
        'abort',
        () => reject(new ExtractError('TIMEOUT', 'aborted by signal')),
        { once: true },
      );
    }
  });

  let result: { totalPages: number; text: string[] };
  try {
    // `mergePages: false` returns `text: string[]` — one entry per page.
    // Buffer is a Uint8Array, which unpdf accepts (DocumentInitParameters.data).
    result = (await Promise.race([
      extractText(buffer, { mergePages: false }),
      timeoutPromise,
      abortPromise,
    ])) as { totalPages: number; text: string[] };
  } catch (err) {
    if (err instanceof ExtractError) throw err;
    const msg = (err as Error)?.message ?? String(err);
    // unpdf wraps pdf.js errors. Common substrings observed at v1.6.2:
    // "Invalid PDF structure", "Invalid header", "Unexpected end of file",
    // "PasswordException", "MissingPDFException".
    // P11 — include PasswordException so password-protected PDFs get
    // categorized as CORRUPT_PDF (closest existing code; users see "PDF was
    // unreadable" via extraction_error rather than the opaque UNKNOWN).
    if (
      /Invalid PDF|Invalid header|Unexpected end of file|MissingPDFException|InvalidPDFException|PasswordException/i.test(
        msg,
      )
    ) {
      throw new ExtractError('CORRUPT_PDF', msg);
    }
    throw new ExtractError('UNKNOWN', msg);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    // P12 — abort listener was registered with `{ once: true }`, which
    // auto-detaches on fire. Nothing to do here.
  }

  if (result.totalPages > maxPages) {
    throw new ExtractError(
      'TOO_MANY_PAGES',
      `${result.totalPages} pages exceeds cap of ${maxPages}`,
    );
  }

  // Detect image-only PDFs (no embedded text layer). unpdf returns one
  // empty string per page when no text layer is present. If every page is
  // empty (after trimming), treat as NO_TEXT_LAYER so search results can
  // surface "image-only PDF — text search not available" (Story 14.6).
  const pages = result.text;
  const allBlank = pages.every((p) => p.trim().length === 0);
  if (allBlank) {
    throw new ExtractError(
      'NO_TEXT_LAYER',
      `${result.totalPages} pages, no extractable text (image-only scan?)`,
    );
  }

  const joined = pages.join('\n');
  const textSha256 = createHash('sha256').update(joined).digest('hex');

  return {
    pages,
    pageCount: result.totalPages,
    textSha256,
    joinedLength: joined.length,
  };
}
