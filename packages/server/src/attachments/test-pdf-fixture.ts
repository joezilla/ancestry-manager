/**
 * Test-only helper shared by the PDF text-extraction and thumbnail tests, so
 * neither needs a committed binary fixture or a `pdf-lib`/`pdfkit` dev-dep.
 *
 * Build a minimal valid PDF with one text line per page (in Helvetica).
 * Returns a `Buffer` ready to write to disk.
 */
export function buildMinimalPdf(perPageText: string[]): Buffer {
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
