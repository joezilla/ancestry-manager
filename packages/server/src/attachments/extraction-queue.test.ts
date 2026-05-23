import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  readEntity,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ExtractionQueue } from './extraction-queue.js';

/**
 * Story 14.3 — ExtractionQueue worker tests.
 *
 * Lock-step `await queue.drain()` makes timing deterministic. Each test
 * seeds an Attachment entity with `extraction_status: 'pending'`, enqueues
 * the id, drains, then asserts the entity's status flipped + FTS rows
 * landed.
 */

const VALID_AT_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA5T';

function buildMinimalPdf(perPageText: string[]): Buffer {
  const pageCount = perPageText.length;
  const fontObj = 3 + pageCount;
  const firstContentObj = fontObj + 1;
  const offsets: number[] = [];
  const pageObjNums: number[] = [];
  const contentObjNums: number[] = [];
  let body = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  function pushObject(num: number, body_obj: string): void {
    offsets[num] = body.length;
    body += `${num} 0 obj\n${body_obj}\nendobj\n`;
  }
  pushObject(1, '<< /Type /Catalog /Pages 2 0 R >>');
  for (let i = 0; i < pageCount; i++) pageObjNums.push(3 + i);
  for (let i = 0; i < pageCount; i++) contentObjNums.push(firstContentObj + i);
  pushObject(
    2,
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>`,
  );
  for (let i = 0; i < pageCount; i++) {
    pushObject(
      pageObjNums[i]!,
      `<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 ${fontObj} 0 R >> >> /MediaBox [0 0 612 792] /Contents ${contentObjNums[i]} 0 R >>`,
    );
  }
  pushObject(fontObj, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (let i = 0; i < pageCount; i++) {
    const text = perPageText[i] ?? '';
    const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = `BT /F1 24 Tf 72 720 Td (${escaped}) Tj ET`;
    pushObject(
      contentObjNums[i]!,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }
  const xrefOffset = body.length;
  const objCount = firstContentObj + pageCount;
  body += `xref\n0 ${objCount + 1}\n`;
  body += '0000000000 65535 f \n';
  for (let i = 1; i <= objCount; i++) {
    body += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body, 'binary');
}

async function seedPendingAttachment(
  ctx: ServerContext,
  opts: { id: string; localPath: string; bytes: Buffer },
): Promise<void> {
  const abs = path.join(ctx.dataRepoRoot, opts.localPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, opts.bytes);
  const fm = [
    '---',
    `id: ${opts.id}`,
    'type: attachment',
    'schema_version: 1',
    'visibility: private',
    "created: '2026-05-22T12:00:00.000Z'",
    "updated: '2026-05-22T12:00:00.000Z'",
    'created_by:',
    '  kind: agent',
    '  model: m',
    "  version: '1'",
    '  prompt_template_id: t',
    'updated_by:',
    '  kind: agent',
    '  model: m',
    "  version: '1'",
    '  prompt_template_id: t',
    'kind: doc',
    'mime: application/pdf',
    `local_path: ${opts.localPath}`,
    'sha256: ' + 'a'.repeat(64),
    `size_bytes: ${opts.bytes.length}`,
    'extraction_status: pending',
    '---',
    '',
  ].join('\n');
  const recordsDir = path.join(ctx.dataRepoRoot, 'attachment-records');
  await mkdir(recordsDir, { recursive: true });
  await writeFile(path.join(recordsDir, `${opts.id}.md`), fm);
}

describe('ExtractionQueue (Story 14.3)', () => {
  let dataRoot: string;
  let ctx: ServerContext;
  let queue: ExtractionQueue;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-14-3-queue-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
    const index = await IndexDatabase.open(dbPath);
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: dataRoot,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      identity: { name: 'Test', email: 'test@example.com' },
      port: 0,
      logger: pino({ level: 'silent' }, process.stderr),
      now: () => '2026-05-22T12:00:00.000Z',
    };
    queue = new ExtractionQueue(ctx);
  });

  afterEach(async () => {
    ctx.index.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('processes a pending attachment → extraction_status flips to succeeded + FTS rows written', async () => {
    const bytes = buildMinimalPdf(['Pending PDF content for queue test']);
    await seedPendingAttachment(ctx, {
      id: VALID_AT_ID,
      localPath: 'attachments/doc/01HX2YZ3AB04-queued.pdf',
      bytes,
    });

    queue.enqueue(VALID_AT_ID);
    await queue.drain();

    const status = queue.status();
    expect(status.succeeded).toBe(1);
    expect(status.failed).toBe(0);
    expect(status.pending).toBe(0);
    expect(status.in_flight).toBe(false);

    const updated = await readEntity(ctx.dataRepoRoot, 'attachment', VALID_AT_ID);
    const fm = updated.frontmatter as Record<string, unknown>;
    expect(fm['extraction_status']).toBe('succeeded');
    expect(typeof fm['extracted_text_sha256']).toBe('string');
    expect(fm['page_count']).toBe(1);

    // FTS row landed.
    const ftsRow = ctx.index.db
      .prepare<[], { attachment_id: string; page_number: number; content: string }>(
        'SELECT attachment_id, page_number, content FROM attachment_text WHERE attachment_id = ?',
      )
      .all(VALID_AT_ID as never)
      .pop();
    expect(ftsRow?.attachment_id).toBe(VALID_AT_ID);
    expect(ftsRow?.page_number).toBe(1);
    expect(ftsRow?.content).toContain('Pending');
  });

  it('failing extraction marks entity failed + no FTS rows + queue keeps running', async () => {
    await seedPendingAttachment(ctx, {
      id: VALID_AT_ID,
      localPath: 'attachments/doc/01HX2YZ3AB04-bad.pdf',
      bytes: Buffer.from('not a real PDF', 'utf8'),
    });

    queue.enqueue(VALID_AT_ID);
    await queue.drain();

    const status = queue.status();
    expect(status.succeeded).toBe(0);
    expect(status.failed).toBe(1);

    const updated = await readEntity(ctx.dataRepoRoot, 'attachment', VALID_AT_ID);
    const fm = updated.frontmatter as Record<string, unknown>;
    expect(fm['extraction_status']).toBe('failed');
    expect(typeof fm['extraction_error']).toBe('string');

    const rows = ctx.index.db
      .prepare('SELECT * FROM attachment_text WHERE attachment_id = ?')
      .all(VALID_AT_ID as never);
    expect(rows).toEqual([]);
  });
});
