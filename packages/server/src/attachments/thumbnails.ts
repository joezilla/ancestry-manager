/**
 * Story 26.5 — thumbnails as derived blobs (spec §5; picks up Story 21-8).
 *
 * - PDFs: page 1 at 320 px, PNG (`pdf-p1-320.png`).
 * - Images (owner decision, 26.5): 320 px wide, WebP (`thumb-320.webp`), drawn
 *   with `@napi-rs/canvas` (already a dependency). A format the decoder can't
 *   read (HEIC, some TIFFs) is UNSUPPORTED: the web shows the full image.
 *
 * With a blob store, a thumbnail is `derived/<sha256>/<variant>` in the store:
 * rendered once per content (records sharing a file share it), for git and v1
 * records too (every record has a sha256). Without a store, the old
 * `.ancestry-manager-state/thumbs/` folder keeps working unchanged
 * (`PdfThumbnailCache`, extended to images).
 *
 * Concurrent requests share one render; failures about the file itself are
 * remembered for the life of the process (timeouts and store outages are not).
 */
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { BlobUnavailableError, isSha256, type BlobStore } from '@ancestry-manager/core';
import { PdfThumbnailCache, ThumbnailError, renderPdfThumbnail, type ThumbnailSource } from './render-pdf-thumbnail.js';

export const THUMBNAIL_WIDTH = 320;
const IMAGE_MAX_BYTES = 50 * 1024 * 1024;
/** Review fix (26.5): images above this many pixels are not decoded (a small file can claim a huge bitmap). */
export const IMAGE_MAX_PIXELS = 50_000_000;
/** Failures remembered at most (oldest forgotten first). */
export const FAILURE_MEMORY_MAX = 1000;
/** Codes about the file itself (worth remembering); others (TIMEOUT, UNKNOWN) are retried. */
export const FILE_FAULTS = new Set(['CORRUPT_PDF', 'CORRUPT_IMAGE', 'UNSUPPORTED', 'TOO_LARGE']);

/**
 * Review fix (26.5): the pixel size from the file header, without decoding —
 * PNG, GIF, WebP, JPEG and BMP. Undefined when the format isn't recognised.
 */
export function imageDimensions(b: Buffer): { width: number; height: number } | undefined {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.subarray(12, 16).toString('latin1') === 'IHDR') {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length >= 10 && b.subarray(0, 4).toString('latin1') === 'GIF8') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.length >= 12 && b.subarray(0, 2).toString('latin1') === 'BM') return { width: Math.abs(b.readInt32LE(18)), height: Math.abs(b.readInt32LE(22)) };
  if (b.length >= 30 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') {
    const chunk = b.subarray(12, 16).toString('latin1');
    if (chunk === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      return { width: 1 + (((b[22]! & 0x3f) << 8) | b[21]!), height: 1 + (((b[24]! & 0x0f) << 10) | (b[23]! << 2) | ((b[22]! & 0xc0) >> 6)) };
    }
    if (chunk === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    return undefined;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1]!;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
  }
  return undefined;
}

/** A small async semaphore: at most `max` renders at once (image decodes are memory-heavy). */
export class RenderLimiter {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private readonly max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    while (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      this.queue.shift()?.();
    }
  }
}

/** Remember a failure, bounded (Map keeps insertion order: the oldest goes first). */
export function rememberFailure(map: Map<string, unknown>, key: string, err: { code?: string }): void {
  if (!err.code || !FILE_FAULTS.has(err.code)) return;
  map.set(key, err);
  while (map.size > FAILURE_MEMORY_MAX) map.delete(map.keys().next().value as string);
}

export type ThumbnailKind = 'doc' | 'img';

export const VARIANTS: Record<ThumbnailKind, { variant: string; contentType: string }> = {
  doc: { variant: `pdf-p1-${THUMBNAIL_WIDTH}.png`, contentType: 'image/png' },
  img: { variant: `thumb-${THUMBNAIL_WIDTH}.webp`, contentType: 'image/webp' },
};

/** Draw an image at `width` px (never upscaled) and encode it as WebP. */
export async function renderImageThumbnail(source: string | Buffer, opts: { width?: number; maxBytes?: number } = {}): Promise<Buffer> {
  const width = opts.width ?? THUMBNAIL_WIDTH;
  const maxBytes = opts.maxBytes ?? IMAGE_MAX_BYTES;
  const size = typeof source === 'string' ? (await stat(source)).size : source.length;
  if (size > maxBytes) throw new ThumbnailError('TOO_LARGE', `file size ${size} exceeds cap of ${maxBytes} bytes`);
  const buf = typeof source === 'string' ? await readFile(source) : source;
  // SVG/XML would be rasterised at its own declared size: never draw it.
  if (/^\s*</.test(buf.subarray(0, 256).toString('latin1'))) throw new ThumbnailError('UNSUPPORTED', 'SVG/XML images are not drawn');
  const dims = imageDimensions(buf);
  if (dims && (dims.width * dims.height > IMAGE_MAX_PIXELS || dims.width === 0 || dims.height === 0)) {
    throw new ThumbnailError('TOO_LARGE', `image is ${dims.width}×${dims.height} pixels, over the ${IMAGE_MAX_PIXELS}-pixel limit`);
  }
  const { loadImage, createCanvas } = await import('@napi-rs/canvas');
  let img: Awaited<ReturnType<typeof loadImage>>;
  try {
    img = await loadImage(buf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // HEIC/HEIF and some TIFFs: the decoder doesn't support them at all.
    const head = buf.subarray(4, 12).toString('latin1');
    if (/ftyp(heic|heix|hevc|mif1|msf1)/.test(head) || buf.subarray(0, 2).toString('latin1') === 'II' || buf.subarray(0, 2).toString('latin1') === 'MM') {
      throw new ThumbnailError('UNSUPPORTED', msg);
    }
    throw new ThumbnailError('CORRUPT_IMAGE', msg);
  }
  if (!img.width || !img.height) throw new ThumbnailError('CORRUPT_IMAGE', 'image has no size');
  if (img.width * img.height > IMAGE_MAX_PIXELS) throw new ThumbnailError('TOO_LARGE', `image is ${img.width}×${img.height} pixels`);
  // EXIF orientation: @napi-rs/canvas applies it while decoding (img.width /
  // img.height are already upright), so the thumbnail matches the browser's
  // view of the full image. A test locks this in.
  const w = Math.min(width, img.width);
  const h = Math.max(1, Math.round((img.height * w) / img.width));
  const canvas = createCanvas(w, h);
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  return canvas.toBuffer('image/webp', 80);
}

export interface ThumbnailRequest {
  attachmentId: string;
  kind: ThumbnailKind;
  /** The record's content hash (store mode key). */
  sha256: string | undefined;
  /** Disk-cache version (no-store mode): the serve ETag for git, the sha256 for blob. */
  version: string;
  absolutePath?: string | undefined;
  read?: (() => Promise<Buffer>) | undefined;
}

export interface ThumbnailResult {
  data: Buffer;
  contentType: string;
  etag: string;
}

type Renderer = (source: string | Buffer, opts: { width?: number }) => Promise<Buffer>;

export class ThumbnailService {
  private readonly inFlight = new Map<string, Promise<Buffer>>();
  private readonly failed = new Map<string, ThumbnailError>();
  private readonly diskPdf: PdfThumbnailCache;
  private readonly diskImg: PdfThumbnailCache;
  private readonly limiter = new RenderLimiter(2);

  constructor(
    private readonly opts: {
      dataRepoRoot: string;
      blobStore: () => BlobStore | undefined;
      renderPdf?: Renderer | undefined;
      renderImage?: Renderer | undefined;
      onStoreError?: ((err: unknown, sha256: string, variant: string) => void) | undefined;
    },
  ) {
    const pdf = opts.renderPdf ?? renderPdfThumbnail;
    const img = opts.renderImage ?? renderImageThumbnail;
    this.diskPdf = new PdfThumbnailCache(opts.dataRepoRoot, (src, o) => this.limiter.run(() => pdf(src, o)));
    this.diskImg = new PdfThumbnailCache(opts.dataRepoRoot, (src, o) => this.limiter.run(() => img(src, o)), THUMBNAIL_WIDTH, { prefix: 'img', ext: 'webp' });
  }

  /** The ETag a request would get (cheap: no rendering), for 304s. */
  etag(req: ThumbnailRequest): string {
    const { variant } = VARIANTS[req.kind];
    if (this.storeMode(req)) return `"${req.sha256}-${variant}"`;
    return `"${this.disk(req.kind).key(this.diskSource(req))}"`;
  }

  async get(req: ThumbnailRequest): Promise<ThumbnailResult> {
    const { variant, contentType } = VARIANTS[req.kind];
    if (!this.storeMode(req)) {
      return { data: await this.disk(req.kind).get(this.diskSource(req)), contentType, etag: this.etag(req) };
    }
    const sha256 = req.sha256!;
    const key = `${sha256}/${variant}`;
    const known = this.failed.get(key);
    if (known) throw known;
    let work = this.inFlight.get(key);
    if (!work) {
      work = this.loadFromStore(req, sha256, variant, contentType).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, work);
    }
    return { data: await work, contentType, etag: this.etag(req) };
  }

  private storeMode(req: ThumbnailRequest): boolean {
    return this.opts.blobStore() !== undefined && typeof req.sha256 === 'string' && isSha256(req.sha256);
  }

  private disk(kind: ThumbnailKind): PdfThumbnailCache {
    return kind === 'doc' ? this.diskPdf : this.diskImg;
  }

  private diskSource(req: ThumbnailRequest): ThumbnailSource {
    return {
      attachmentId: req.attachmentId,
      version: req.version,
      ...(req.absolutePath !== undefined ? { absolutePath: req.absolutePath } : {}),
      ...(req.read !== undefined ? { read: req.read } : {}),
    };
  }

  private async loadFromStore(req: ThumbnailRequest, sha256: string, variant: string, contentType: string): Promise<Buffer> {
    const store = this.opts.blobStore()!;
    let storeUp = true;
    try {
      const saved = await store.getDerived(sha256, variant);
      if (saved) return await readAll(saved);
    } catch (err) {
      // Owner decision (26.5 review): R2 unreachable → draw it from the local
      // source and serve it; the store stays the home of derived files.
      if (!(err instanceof BlobUnavailableError)) throw err;
      storeUp = false;
    }
    let data: Buffer;
    let source: Buffer;
    try {
      if (!req.read && req.absolutePath === undefined) throw new ThumbnailError('UNKNOWN', 'thumbnail source has neither a path nor a reader');
      if (!req.read) {
        const cap = req.kind === 'doc' ? 100 * 1024 * 1024 : IMAGE_MAX_BYTES;
        const size = (await stat(req.absolutePath!)).size;
        if (size > cap) throw new ThumbnailError('TOO_LARGE', `file size ${size} exceeds cap of ${cap} bytes`);
      }
      source = req.read ? await req.read() : await readFile(req.absolutePath!);
      const render = req.kind === 'doc' ? (this.opts.renderPdf ?? renderPdfThumbnail) : (this.opts.renderImage ?? renderImageThumbnail);
      data = await this.limiter.run(() => render(source, { width: THUMBNAIL_WIDTH }));
    } catch (err) {
      if (err instanceof ThumbnailError) rememberFailure(this.failed, `${sha256}/${variant}`, err);
      throw err;
    }
    // Review fix: a git file is stored under the record's sha256 only if it
    // really has that hash (else another record sharing the sha would get a
    // picture of different bytes). Blob reads are verified by the accessor.
    const verified = req.read !== undefined || createHash('sha256').update(source).digest('hex') === sha256;
    if (!verified) {
      this.opts.onStoreError?.(new Error('the file does not match the record\'s sha256; thumbnail not saved'), sha256, variant);
      return data;
    }
    // Saving is best effort: the thumbnail is still served, and drawn again next time if it didn't stick.
    if (storeUp) await store.putDerived(sha256, variant, data, contentType).catch((err: unknown) => this.opts.onStoreError?.(err, sha256, variant));
    return data;
  }
}

async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}
