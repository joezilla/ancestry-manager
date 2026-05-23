import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExtractError, extractPdfText } from './extract-pdf-text.js';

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

/**
 * Build a minimal valid PDF with one text line per page (in Helvetica).
 * Returns a `Buffer` ready to write to disk.
 */
function buildMinimalPdf(perPageText: string[]): Buffer {
  // Object 1: Catalog
  // Object 2: Pages (parent)
  // Object 3..3+N-1: Page objects (one per page)
  // Object 3+N: Helvetica font (shared)
  // Object 4+N..4+2N-1: Page-content streams (one per page)
  const pageCount = perPageText.length;
  const fontObj = 3 + pageCount;
  const firstContentObj = fontObj + 1;

  const lines: string[] = [];
  const offsets: number[] = [];
  const pageObjNums: number[] = [];
  const contentObjNums: number[] = [];

  // PDF header. The binary marker comment hints that the PDF contains
  // non-ASCII bytes (pdf.js heuristics for detecting PDFs).
  let body = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';

  function pushObject(num: number, body_obj: string): void {
    offsets[num] = body.length;
    body += `${num} 0 obj\n${body_obj}\nendobj\n`;
  }

  // 1: Catalog
  pushObject(1, '<< /Type /Catalog /Pages 2 0 R >>');

  // 2: Pages (parent) — placeholder; we'll fill in /Kids after computing
  // page object numbers.
  // We need to know page numbers BEFORE writing this object. They are
  // sequential: 3..3+N-1.
  for (let i = 0; i < pageCount; i++) pageObjNums.push(3 + i);
  for (let i = 0; i < pageCount; i++) contentObjNums.push(firstContentObj + i);

  pushObject(
    2,
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>`,
  );

  // 3..3+N-1: Page objects
  for (let i = 0; i < pageCount; i++) {
    pushObject(
      pageObjNums[i]!,
      `<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 ${fontObj} 0 R >> >> /MediaBox [0 0 612 792] /Contents ${contentObjNums[i]} 0 R >>`,
    );
  }

  // Helvetica font
  pushObject(fontObj, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Content streams (text-showing operators)
  for (let i = 0; i < pageCount; i++) {
    const text = perPageText[i] ?? '';
    // Escape PDF string special chars: \, (, )
    const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = `BT /F1 24 Tf 72 720 Td (${escaped}) Tj ET`;
    pushObject(
      contentObjNums[i]!,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }

  // Note: avoid the unused `lines` array.
  void lines;

  // xref table
  const xrefOffset = body.length;
  const objCount = firstContentObj + pageCount; // last obj number; entries = objCount + 1 (incl. obj 0)
  body += `xref\n0 ${objCount + 1}\n`;
  body += '0000000000 65535 f \n';
  for (let i = 1; i <= objCount; i++) {
    body += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  // trailer
  body += `trailer\n<< /Size ${objCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(body, 'binary');
}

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
