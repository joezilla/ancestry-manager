/**
 * PDF first-page thumbnails for the person Gallery.
 *
 * `renderPdfThumbnail` is pure: read the PDF, draw page 1 to a PNG at a fixed
 * width via `unpdf` + `@napi-rs/canvas`. No fs writes, no logging.
 *
 * `PdfThumbnailCache` keeps the PNGs under
 * `<dataRepo>/.ancestry-manager-state/thumbs/` (derived state, next to
 * `index.db`, never part of the tracked data). The file name carries the
 * source file's `mtimeMs` + size, so replacing a PDF changes the key and a
 * stale thumbnail is never served. Concurrent requests for the same key share
 * one render, and PDFs that fail to draw are remembered for the life of the
 * process so a broken file is not re-rendered on every Gallery load.
 */

import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { stateDir } from '@ancestry-manager/core';

/** Story 26.5: CORRUPT_IMAGE and UNSUPPORTED (a format the image decoder can't read, e.g. HEIC) for image thumbnails. */
export type ThumbnailErrorCode = 'TIMEOUT' | 'CORRUPT_PDF' | 'CORRUPT_IMAGE' | 'UNSUPPORTED' | 'TOO_LARGE' | 'UNKNOWN';

export class ThumbnailError extends Error {
  readonly code: ThumbnailErrorCode;
  constructor(code: ThumbnailErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'ThumbnailError';
    this.code = code;
  }
}

export interface RenderPdfThumbnailOptions {
  /** Output width in px; height follows the page's aspect ratio. Default 320. */
  width?: number;
  /** Default 15 s. */
  timeoutMs?: number;
  /** Default 100 MiB, matching `extractPdfText`. */
  maxBytes?: number;
}

export const DEFAULT_THUMBNAIL_WIDTH = 320;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 100 * 1024 * 1024;

/**
 * Render page 1 of the PDF at `absPath` to a PNG.
 *
 * Like `extractPdfText`, a timed-out render keeps running in the background
 * until pdf.js settles (unpdf takes no AbortSignal); the caller just stops
 * waiting for it.
 *
 * @throws ThumbnailError
 */
export async function renderPdfThumbnail(
  /** A file path, or (Story 26.4) the bytes themselves. */
  source: string | Buffer,
  opts: RenderPdfThumbnailOptions = {},
): Promise<Buffer> {
  const width = opts.width ?? DEFAULT_THUMBNAIL_WIDTH;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;

  const size = typeof source === 'string' ? (await stat(source)).size : source.length;
  if (size > maxBytes) {
    throw new ThumbnailError('TOO_LARGE', `file size ${size} exceeds cap of ${maxBytes} bytes`);
  }
  const fileBuffer = typeof source === 'string' ? await readFile(source) : source;
  // unpdf rejects Node Buffers; hand it a plain Uint8Array view.
  const data = new Uint8Array(fileBuffer.buffer, fileBuffer.byteOffset, fileBuffer.byteLength);
  const { renderPageAsImage } = await import('unpdf');

  let timeoutId: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new ThumbnailError('TIMEOUT', `render exceeded ${timeoutMs}ms`)),
      timeoutMs,
    );
  });

  try {
    const png = await Promise.race([
      renderPageAsImage(data, 1, { canvasImport: () => import('@napi-rs/canvas'), width }),
      timeout,
    ]);
    return Buffer.from(png);
  } catch (err) {
    if (err instanceof ThumbnailError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    const name = err instanceof Error ? err.name : '';
    if (/InvalidPDF|Invalid PDF|FormatError|MissingPDF|UnexpectedResponse/i.test(`${name} ${msg}`)) {
      throw new ThumbnailError('CORRUPT_PDF', msg);
    }
    throw new ThumbnailError('UNKNOWN', msg);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export interface ThumbnailSource {
  attachmentId: string;
  /** The PDF on disk (git records). */
  absolutePath?: string;
  /** Story 26.4 — or a reader for its bytes (blob records, via the content accessor). */
  read?: () => Promise<Buffer>;
  /** Changes whenever the source file changes, e.g. the serve route's `mtime-size` ETag. */
  version: string;
}

export class PdfThumbnailCache {
  private readonly dir: string;
  private readonly inFlight = new Map<string, Promise<Buffer>>();
  private readonly failed = new Map<string, ThumbnailError>();

  constructor(
    dataRepoRoot: string,
    private readonly render: (source: string | Buffer, opts: { width?: number }) => Promise<Buffer> = renderPdfThumbnail,
    private readonly width: number = DEFAULT_THUMBNAIL_WIDTH,
    /** Story 26.5 — image thumbnails share the folder: a key prefix and their file extension. */
    private readonly naming: { prefix?: string; ext: string } = { ext: 'png' },
  ) {
    this.dir = path.join(stateDir(dataRepoRoot), 'thumbs');
  }

  /** Stable cache key; also used as the thumbnail's ETag. */
  key(src: ThumbnailSource): string {
    const version = src.version.replace(/[^0-9A-Za-z-]/g, '');
    return `${src.attachmentId}-${this.naming.prefix ? `${this.naming.prefix}-` : ''}w${this.width}-${version}`;
  }

  /**
   * Return the saved PNG, rendering and saving it first if needed.
   * @throws ThumbnailError when the PDF cannot be drawn (remembered per key).
   */
  async get(src: ThumbnailSource): Promise<Buffer> {
    const key = this.key(src);
    const known = this.failed.get(key);
    if (known) throw known;
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const work = this.load(key, src).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, work);
    return work;
  }

  private async load(key: string, src: ThumbnailSource): Promise<Buffer> {
    const file = path.join(this.dir, `${key}.${this.naming.ext}`);
    try {
      return await readFile(file);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }

    let png: Buffer;
    try {
      const input = src.read ? await src.read() : src.absolutePath;
      if (input === undefined) throw new ThumbnailError('UNKNOWN', 'thumbnail source has neither a path nor a reader');
      png = await this.render(input, { width: this.width });
    } catch (err) {
      // Only remember failures about the file itself (review: bounded, and not
      // TIMEOUT or UNKNOWN — the machine may just have been busy).
      if (err instanceof ThumbnailError && ['CORRUPT_PDF', 'CORRUPT_IMAGE', 'UNSUPPORTED', 'TOO_LARGE'].includes(err.code)) {
        this.failed.set(key, err);
        while (this.failed.size > 1000) this.failed.delete(this.failed.keys().next().value as string);
      }
      throw err;
    }

    // Saving is best effort (review): the rendered thumbnail is served even if the folder vanished.
    try {
      await mkdir(this.dir, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmp, png);
      await rename(tmp, file);
    } catch {
      // drawn again next time
    }
    return png;
  }
}
