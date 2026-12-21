import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExtractError, extractPdfText } from './extract-pdf-text.js';
import { buildMinimalPdf } from './test-pdf-fixture.js';

/**
 * Story 14.3 — extractPdfText() unit tests.
 *
 * Fixture PDFs are constructed inline via `buildMinimalPdf()` rather than
 * committed as binary blobs — keeps the test self-contained and avoids
 * adding a `pdf-lib`/`pdfkit` dev-dep just to author fixtures.
 *
 * The builder constructs a minimal but spec-valid PDF 1.4 with one or more
 * Helvetica-text pages. unpdf's bundled pdfjs accepts these.
 */


describe('extractPdfText (Story 14.3)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ancestry-14-3-extract-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('extracts text from a 1-page PDF', async () => {
    const pdfPath = path.join(dir, 'hello.pdf');
    await writeFile(pdfPath, buildMinimalPdf(['Hello World']));

    const r = await extractPdfText(pdfPath);
    expect(r.pageCount).toBe(1);
    expect(r.pages).toHaveLength(1);
    expect(r.pages[0]).toContain('Hello World');
    // SHA-256 of the joined text — stable across runs given deterministic input.
    expect(r.textSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.joinedLength).toBeGreaterThan(0);
  });

  it('returns one entry per page for a multi-page PDF', async () => {
    const pdfPath = path.join(dir, 'multi.pdf');
    await writeFile(
      pdfPath,
      buildMinimalPdf(['First page text', 'Second page text', 'Third page text']),
    );

    const r = await extractPdfText(pdfPath);
    expect(r.pageCount).toBe(3);
    expect(r.pages).toHaveLength(3);
    expect(r.pages[0]).toContain('First');
    expect(r.pages[1]).toContain('Second');
    expect(r.pages[2]).toContain('Third');
  });

  it('rejects with CORRUPT_PDF on a non-PDF byte stream', async () => {
    const fakePath = path.join(dir, 'corrupt.pdf');
    await writeFile(fakePath, Buffer.from('this is not a PDF at all', 'utf8'));

    await expect(extractPdfText(fakePath)).rejects.toMatchObject({
      code: 'CORRUPT_PDF',
    });
  });

  it('rejects with TOO_MANY_PAGES when pageCount exceeds the cap', async () => {
    const pdfPath = path.join(dir, 'big.pdf');
    const pages = Array.from({ length: 6 }, (_, i) => `Page ${i + 1}`);
    await writeFile(pdfPath, buildMinimalPdf(pages));

    await expect(extractPdfText(pdfPath, { maxPages: 5 })).rejects.toMatchObject({
      code: 'TOO_MANY_PAGES',
    });
  });

  it('rejects with NO_TEXT_LAYER when every page is blank', async () => {
    const pdfPath = path.join(dir, 'blank.pdf');
    // Empty-string pages → unpdf returns empty text array entries.
    await writeFile(pdfPath, buildMinimalPdf(['', '']));

    await expect(extractPdfText(pdfPath)).rejects.toMatchObject({
      code: 'NO_TEXT_LAYER',
    });
  });

  it('rejects with TIMEOUT when the abort signal fires before completion', async () => {
    const pdfPath = path.join(dir, 'hello.pdf');
    await writeFile(pdfPath, buildMinimalPdf(['Hello']));

    const controller = new AbortController();
    controller.abort();

    await expect(
      extractPdfText(pdfPath, { signal: controller.signal }),
    ).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
  });

  it('ExtractError carries `code` and a structured message', () => {
    const err = new ExtractError('CORRUPT_PDF', 'Invalid PDF header');
    expect(err.code).toBe('CORRUPT_PDF');
    expect(err.message).toBe('CORRUPT_PDF: Invalid PDF header');
    expect(err.name).toBe('ExtractError');
  });
});
