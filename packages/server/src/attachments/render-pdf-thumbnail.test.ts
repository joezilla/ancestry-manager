import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PdfThumbnailCache,
  ThumbnailError,
  renderPdfThumbnail,
} from './render-pdf-thumbnail.js';
import { buildMinimalPdf } from './test-pdf-fixture.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Width from a PNG's IHDR chunk (bytes 16..19, big-endian). */
const pngWidth = (b: Buffer): number => b.readUInt32BE(16);

describe('renderPdfThumbnail', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ancestry-pdf-thumb-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('draws page 1 as a PNG at the requested width', async () => {
    const pdf = path.join(dir, 'hello.pdf');
    await writeFile(pdf, buildMinimalPdf(['First page', 'Second page']));
    const png = await renderPdfThumbnail(pdf, { width: 200 });
    expect(png.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
    expect(pngWidth(png)).toBe(200);
  });

  it('rejects a file that is not a PDF with CORRUPT_PDF', async () => {
    const bad = path.join(dir, 'corrupt.pdf');
    await writeFile(bad, Buffer.from('this is not a PDF at all', 'utf8'));
    await expect(renderPdfThumbnail(bad)).rejects.toMatchObject({ code: 'CORRUPT_PDF' });
  });

  it('rejects a file over the byte cap with TOO_LARGE', async () => {
    const pdf = path.join(dir, 'big.pdf');
    await writeFile(pdf, buildMinimalPdf(['x']));
    await expect(renderPdfThumbnail(pdf, { maxBytes: 10 })).rejects.toMatchObject({ code: 'TOO_LARGE' });
  });
});

describe('PdfThumbnailCache', () => {
  let root: string;
  let pdf: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-pdf-thumb-cache-'));
    pdf = path.join(root, 'doc.pdf');
    await writeFile(pdf, buildMinimalPdf(['Cached']));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const src = (version = '"1-2"') => ({ attachmentId: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X', absolutePath: pdf, version });
  const thumbsDir = () => path.join(root, '.ancestry-manager-state', 'thumbs');

  it('saves the PNG once and reuses it, also across cache instances', async () => {
    const render = vi.fn(renderPdfThumbnail);
    const cache = new PdfThumbnailCache(root, render);
    const [a, b] = await Promise.all([cache.get(src()), cache.get(src())]);
    expect(a.equals(b)).toBe(true);
    expect(render).toHaveBeenCalledTimes(1);
    expect(await readdir(thumbsDir())).toEqual([`AT-01HX5K3J9P0E2VKQ8M2NWNZA0X-w320-1-2.png`]);

    const render2 = vi.fn(renderPdfThumbnail);
    await new PdfThumbnailCache(root, render2).get(src());
    expect(render2).not.toHaveBeenCalled();
  });

  it('renders again when the source version changes', async () => {
    const render = vi.fn(renderPdfThumbnail);
    const cache = new PdfThumbnailCache(root, render);
    await cache.get(src('"1-2"'));
    await cache.get(src('"3-4"'));
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('remembers a PDF that cannot be drawn, but retries after a timeout', async () => {
    const corrupt = vi.fn(async () => {
      throw new ThumbnailError('CORRUPT_PDF', 'bad');
    });
    const cache = new PdfThumbnailCache(root, corrupt);
    await expect(cache.get(src())).rejects.toMatchObject({ code: 'CORRUPT_PDF' });
    await expect(cache.get(src())).rejects.toMatchObject({ code: 'CORRUPT_PDF' });
    expect(corrupt).toHaveBeenCalledTimes(1);

    const slow = vi.fn(async () => {
      throw new ThumbnailError('TIMEOUT', 'slow');
    });
    const cache2 = new PdfThumbnailCache(root, slow);
    await expect(cache2.get(src())).rejects.toMatchObject({ code: 'TIMEOUT' });
    await expect(cache2.get(src())).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(slow).toHaveBeenCalledTimes(2);
  });
});
