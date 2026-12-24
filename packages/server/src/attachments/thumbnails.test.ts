import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalBlobStore, type BlobStore } from '@ancestry-manager/core';
import { ThumbnailError } from './render-pdf-thumbnail.js';
import { ThumbnailService, VARIANTS, renderImageThumbnail } from './thumbnails.js';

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
