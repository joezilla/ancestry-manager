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
import type { Readable } from 'node:stream';
import { isSha256, type BlobStore } from '@ancestry-manager/core';
import { PdfThumbnailCache, ThumbnailError, renderPdfThumbnail, type ThumbnailSource } from './render-pdf-thumbnail.js';

export const THUMBNAIL_WIDTH = 320;
const IMAGE_MAX_BYTES = 50 * 1024 * 1024;

export type ThumbnailKind = 'doc' | 'img';

export const VARIANTS: Record<ThumbnailKind, { variant: string; contentType: string }> = {
  doc: { variant: `pdf-p1-${THUMBNAIL_WIDTH}.png`, contentType: 'image/png' },
  img: { variant: `thumb-${THUMBNAIL_WIDTH}.webp`, contentType: 'image/webp' },
};

/** Draw an image at `width` px (never upscaled) and encode it as WebP. */
export async function renderImageThumbnail(source: string | Buffer, opts: { width?: number; maxBytes?: number } = {}): Promise<Buffer> {
  const width = opts.width ?? THUMBNAIL_WIDTH;
  const maxBytes = opts.maxBytes ?? IMAGE_MAX_BYTES;
  const { readFile, stat } = await import('node:fs/promises');
  const size = typeof source === 'string' ? (await stat(source)).size : source.length;
  if (size > maxBytes) throw new ThumbnailError('TOO_LARGE', `file size ${size} exceeds cap of ${maxBytes} bytes`);
  const buf = typeof source === 'string' ? await readFile(source) : source;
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

  constructor(
    private readonly opts: {
      dataRepoRoot: string;
      blobStore: () => BlobStore | undefined;
      renderPdf?: Renderer | undefined;
      renderImage?: Renderer | undefined;
      onStoreError?: ((err: unknown, sha256: string, variant: string) => void) | undefined;
    },
  ) {
    this.diskPdf = new PdfThumbnailCache(opts.dataRepoRoot, opts.renderPdf ?? renderPdfThumbnail);
    this.diskImg = new PdfThumbnailCache(opts.dataRepoRoot, opts.renderImage ?? renderImageThumbnail, THUMBNAIL_WIDTH, { prefix: 'img', ext: 'webp' });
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
    const saved = await store.getDerived(sha256, variant);
    if (saved) return readAll(saved);
    let data: Buffer;
    try {
      const input = req.read ? await req.read() : req.absolutePath;
      if (input === undefined) throw new ThumbnailError('UNKNOWN', 'thumbnail source has neither a path nor a reader');
      const render = req.kind === 'doc' ? (this.opts.renderPdf ?? renderPdfThumbnail) : (this.opts.renderImage ?? renderImageThumbnail);
      data = await render(input, { width: THUMBNAIL_WIDTH });
    } catch (err) {
      if (err instanceof ThumbnailError && err.code !== 'TIMEOUT') this.failed.set(`${sha256}/${variant}`, err);
      throw err;
    }
    // Saving is best effort: the thumbnail is still served, and drawn again next time if it didn't stick.
    await store.putDerived(sha256, variant, data, contentType).catch((err: unknown) => this.opts.onStoreError?.(err, sha256, variant));
    return data;
  }
}

async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}
