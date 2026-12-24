import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlobUnavailableError, createLocalBlobStore, type BlobStore } from '@ancestry-manager/core';
import { buildMinimalPdf } from './test-pdf-fixture.js';
import { ThumbnailError } from './render-pdf-thumbnail.js';
import { FAILURE_MEMORY_MAX, RenderLimiter, ThumbnailService, VARIANTS, imageDimensions, rememberFailure, renderImageThumbnail } from './thumbnails.js';

/** Story 26.5 — thumbnails as derived blobs (store mode) and in thumbs/ (no store). */

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

async function png(w: number, h: number): Promise<Buffer> {
  const { createCanvas } = await import('@napi-rs/canvas');
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#884422';
  g.fillRect(0, 0, w, h);
  return c.toBuffer('image/png');
}

describe('ThumbnailService (Story 26.5)', () => {
  let root: string;
  let store: BlobStore;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-thumbs-'));
    store = await createLocalBlobStore({ dir: path.join(root, 'blobs') });
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('store mode: rendered once, then served from the derived blob (even by a new service); ETag is sha-variant', async () => {
    const bytes = await png(640, 480);
    const render = vi.fn(renderImageThumbnail);
    const req = { attachmentId: 'AT-1', kind: 'img' as const, sha256: sha(bytes), version: 'v', read: async () => bytes };
    const svc = new ThumbnailService({ dataRepoRoot: root, blobStore: () => store, renderImage: render });
    const a = await svc.get(req);
    expect(a.contentType).toBe('image/webp');
    expect(a.etag).toBe(`"${sha(bytes)}-${VARIANTS.img.variant}"`);
    await svc.get(req);
    const again = await new ThumbnailService({ dataRepoRoot: root, blobStore: () => store, renderImage: render }).get(req);
    expect(again.data.equals(a.data)).toBe(true);
    expect(render).toHaveBeenCalledTimes(1);
    expect(await readdir(path.join(root, 'blobs', 'derived', sha(bytes)))).toEqual([VARIANTS.img.variant]);
  });

  it('a git record (file on disk, sha256 known) is stored as a derived blob too; nothing goes to thumbs/', async () => {
    const bytes = await png(100, 50);
    const file = path.join(root, 'scan.png');
    await writeFile(file, bytes);
    const svc = new ThumbnailService({ dataRepoRoot: root, blobStore: () => store });
    await svc.get({ attachmentId: 'AT-2', kind: 'img', sha256: sha(bytes), version: '"1-2"', absolutePath: file });
    expect(await store.getDerived(sha(bytes), VARIANTS.img.variant)).not.toBeNull();
    await expect(readdir(path.join(root, '.ancestry-manager-state', 'thumbs'))).rejects.toThrow();
  });

  it('no store: saved under thumbs/ as before', async () => {
    const bytes = await png(100, 50);
    const svc = new ThumbnailService({ dataRepoRoot: root, blobStore: () => undefined });
    const r = await svc.get({ attachmentId: 'AT-3', kind: 'img', sha256: sha(bytes), version: 'abc', read: async () => bytes });
    expect(r.etag).toBe('"AT-3-img-w320-abc"');
    expect(await readdir(path.join(root, '.ancestry-manager-state', 'thumbs'))).toEqual(['AT-3-img-w320-abc.webp']);
  });

  it('a failed save to the store still serves the thumbnail (and reports it)', async () => {
    const bytes = await png(100, 50);
    const onStoreError = vi.fn();
    const flaky: BlobStore = { ...store, putDerived: async () => Promise.reject(new Error('disk full (test)')) };
    const svc = new ThumbnailService({ dataRepoRoot: root, blobStore: () => flaky, onStoreError });
    const r = await svc.get({ attachmentId: 'AT-4', kind: 'img', sha256: sha(bytes), version: 'v', read: async () => bytes });
    expect(r.data.length).toBeGreaterThan(0);
    expect(onStoreError).toHaveBeenCalledTimes(1);
  });

  it('a file that cannot be drawn is remembered (no second render); a timeout is not', async () => {
    const bad = Buffer.from('not an image');
    const render = vi.fn(async () => Promise.reject(new ThumbnailError('CORRUPT_IMAGE', 'bad')));
    const svc = new ThumbnailService({ dataRepoRoot: root, blobStore: () => store, renderImage: render });
    const req = { attachmentId: 'AT-5', kind: 'img' as const, sha256: sha(bad), version: 'v', read: async () => bad };
    await expect(svc.get(req)).rejects.toMatchObject({ code: 'CORRUPT_IMAGE' });
    await expect(svc.get(req)).rejects.toMatchObject({ code: 'CORRUPT_IMAGE' });
    expect(render).toHaveBeenCalledTimes(1);
    const slow = vi.fn(async () => Promise.reject(new ThumbnailError('TIMEOUT', 'slow')));
    const svc2 = new ThumbnailService({ dataRepoRoot: root, blobStore: () => store, renderImage: slow });
    await expect(svc2.get({ ...req, sha256: sha(Buffer.from('x')) })).rejects.toMatchObject({ code: 'TIMEOUT' });
    await expect(svc2.get({ ...req, sha256: sha(Buffer.from('x')) })).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(slow).toHaveBeenCalledTimes(2);
  });
});

describe('renderImageThumbnail (Story 26.5)', () => {
  it('scales to 320 px wide keeping the aspect ratio, never upscales', async () => {
    const { loadImage } = await import('@napi-rs/canvas');
    const big = await loadImage(await renderImageThumbnail(await png(1600, 900)));
    expect([big.width, big.height]).toEqual([320, 180]);
    const small = await loadImage(await renderImageThumbnail(await png(100, 40)));
    expect([small.width, small.height]).toEqual([100, 40]);
  });

  it('HEIC is UNSUPPORTED; garbage is CORRUPT_IMAGE', async () => {
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(32)]);
    await expect(renderImageThumbnail(heic)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    await expect(renderImageThumbnail(Buffer.from('definitely not an image'))).rejects.toMatchObject({ code: 'CORRUPT_IMAGE' });
  });
});

/** A JPEG with an EXIF orientation tag (built by inserting an APP1 segment after SOI). */
async function jpegWithOrientation(w: number, h: number, orientation: number): Promise<Buffer> {
  const { createCanvas } = await import('@napi-rs/canvas');
  const c = createCanvas(w, h);
  c.getContext('2d').fillRect(0, 0, w, h);
  const jpeg = c.toBuffer('image/jpeg');
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([(payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

describe('Story 26.5 review fixes — thumbnails', () => {
  let root: string;
  let store: BlobStore;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-thumbs-r-'));
    store = await createLocalBlobStore({ dir: path.join(root, 'blobs') });
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('store mode PDF: rendered once, then served from the derived blob', async () => {
    const pdf = buildMinimalPdf(['Synthetic page']);
    const render = vi.fn(async () => Buffer.from('png-bytes'));
    const req = { attachmentId: 'AT-P', kind: 'doc' as const, sha256: sha(pdf), version: 'v', read: async () => pdf };
    const svc = new ThumbnailService({ dataRepoRoot: root, blobStore: () => store, renderPdf: render });
    expect((await svc.get(req)).contentType).toBe('image/png');
    await new ThumbnailService({ dataRepoRoot: root, blobStore: () => store, renderPdf: render }).get(req);
    expect(render).toHaveBeenCalledTimes(1);
    expect(await readdir(path.join(root, 'blobs', 'derived', sha(pdf)))).toEqual([VARIANTS.doc.variant]);
  });

  it('owner decision: R2 unreachable — the thumbnail is drawn from the local source and served (not a 503)', async () => {
    const bytes = await png(100, 50);
    const down: BlobStore = { ...store, getDerived: async () => Promise.reject(new BlobUnavailableError('offline (test)')), putDerived: async () => Promise.reject(new BlobUnavailableError('offline (test)')) };
    const svc = new ThumbnailService({ dataRepoRoot: root, blobStore: () => down });
    const file = path.join(root, 'g.png');
    await writeFile(file, bytes);
    const r = await svc.get({ attachmentId: 'AT-G', kind: 'img', sha256: sha(bytes), version: 'v', absolutePath: file });
    expect(r.data.subarray(8, 12).toString()).toBe('WEBP');
  });

  it('a git file that does not match the record sha256 is served but not stored under that sha', async () => {
    const bytes = await png(100, 50);
    const file = path.join(root, 'edited.png');
    await writeFile(file, bytes);
    const wrongSha = 'e'.repeat(64);
    const onStoreError = vi.fn();
    const svc = new ThumbnailService({ dataRepoRoot: root, blobStore: () => store, onStoreError });
    const r = await svc.get({ attachmentId: 'AT-E', kind: 'img', sha256: wrongSha, version: 'v', absolutePath: file });
    expect(r.data.length).toBeGreaterThan(0);
    expect(await store.getDerived(wrongSha, VARIANTS.img.variant)).toBeNull();
    expect(onStoreError).toHaveBeenCalledTimes(1);
  });

  it('a huge claimed size is refused before decoding; SVG is never drawn', async () => {
    const bomb = await png(10, 10);
    bomb.writeUInt32BE(60_000, 16);
    bomb.writeUInt32BE(60_000, 20);
    await expect(renderImageThumbnail(bomb)).rejects.toMatchObject({ code: 'TOO_LARGE' });
    await expect(renderImageThumbnail(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="99999" height="99999"/>'))).rejects.toMatchObject({ code: 'UNSUPPORTED' });
  });

  it('header dimensions for PNG, GIF, JPEG and WebP', async () => {
    const { createCanvas } = await import('@napi-rs/canvas');
    const c = createCanvas(123, 45);
    c.getContext('2d').fillRect(0, 0, 123, 45);
    expect(imageDimensions(c.toBuffer('image/png'))).toEqual({ width: 123, height: 45 });
    expect(imageDimensions(c.toBuffer('image/jpeg'))).toEqual({ width: 123, height: 45 });
    expect(imageDimensions(c.toBuffer('image/webp'))).toEqual({ width: 123, height: 45 });
    expect(imageDimensions(Buffer.from('GIF89a\x7b\x00\x2d\x00', 'latin1'))).toEqual({ width: 123, height: 45 });
    expect(imageDimensions(Buffer.from('nothing'))).toBeUndefined();
  });

  it('EXIF orientation 6 (rotated photo): the thumbnail is upright (portrait)', async () => {
    const { loadImage } = await import('@napi-rs/canvas');
    const t = await loadImage(await renderImageThumbnail(await jpegWithOrientation(200, 100, 6)));
    expect([t.width, t.height]).toEqual([100, 200]);
    const plain = await loadImage(await renderImageThumbnail(await jpegWithOrientation(200, 100, 1)));
    expect([plain.width, plain.height]).toEqual([200, 100]);
  });

  it('failure memory: only file faults, bounded; UNKNOWN is retried', async () => {
    const m = new Map<string, unknown>();
    rememberFailure(m, 'a', { code: 'UNKNOWN' });
    rememberFailure(m, 'b', { code: 'TIMEOUT' });
    expect(m.size).toBe(0);
    for (let i = 0; i < FAILURE_MEMORY_MAX + 5; i++) rememberFailure(m, `k${i}`, { code: 'CORRUPT_IMAGE' });
    expect(m.size).toBe(FAILURE_MEMORY_MAX);
    expect(m.has('k0')).toBe(false);
    expect(m.has(`k${FAILURE_MEMORY_MAX + 4}`)).toBe(true);
  });

  it('at most two renders at a time', async () => {
    const limiter = new RenderLimiter(2);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        limiter.run(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 10));
          active -= 1;
        }),
      ),
    );
    expect(peak).toBe(2);
  });
});
