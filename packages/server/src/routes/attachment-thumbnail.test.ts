import { mkdtemp, rm, writeFile, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { buildMinimalPdf } from '../attachments/test-pdf-fixture.js';

/** `GET /api/attachment_thumbnail/:id`: first-page PNGs for PDF Attachments. */

const PDF_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const IMG_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Y';
const BAD_PDF_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Z';
const UNKNOWN_ID = 'AT-99HX5K3J9P0E2VKQ8M2NWNZA0X';

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-attach-thumb-'));
  await initializeDataRepo(dataRoot);
  const index = await IndexDatabase.open(path.join(dataRoot, '.ancestry-manager-state', 'index.db'));
  const validator = new SchemaValidator();
  await validator.init();
  const ctx: ServerContext = {
    dataRepoRoot: dataRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }, process.stderr),
    port: 0,
    now: () => '2026-12-21T12:00:00.000Z',
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

async function seed(
  ctx: ServerContext,
  opts: { id: string; kind: 'img' | 'doc' | 'audio'; mime: string; extension: string; bytes: Uint8Array },
): Promise<void> {
  const baseName = `${opts.id}-test${opts.extension}`;
  const binDir = path.join(ctx.dataRepoRoot, 'attachments', opts.kind);
  await mkdir(binDir, { recursive: true });
  await writeFile(path.join(binDir, baseName), Buffer.from(opts.bytes));
  const entityDir = path.join(ctx.dataRepoRoot, 'attachment-records');
  await mkdir(entityDir, { recursive: true });
  await writeFile(
    path.join(entityDir, `${opts.id}.md`),
    [
      '---',
      `id: ${opts.id}`,
      'type: attachment',
      'schema_version: 1',
      'visibility: private',
      'created: 2026-12-21T12:00:00.000Z',
      'updated: 2026-12-21T12:00:00.000Z',
      'created_by_kind: human',
      'created_by_agent: null',
      `kind: ${opts.kind}`,
      `mime: ${opts.mime}`,
      `local_path: attachments/${opts.kind}/${baseName}`,
      'sha256: ' + 'a'.repeat(64),
      `size_bytes: ${opts.bytes.length}`,
      `original_filename: ${baseName}`,
      '---',
      '',
    ].join('\n'),
  );
}

describe('GET /api/attachment_thumbnail/:id', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    ({ ctx, cleanup } = await makeCtx());
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('returns a PNG of page 1, saves it, and answers If-None-Match with 304', async () => {
    await seed(ctx, { id: PDF_ID, kind: 'doc', mime: 'application/pdf', extension: '.pdf', bytes: buildMinimalPdf(['Page one']) });

    const r = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${PDF_ID}` });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.rawPayload.subarray(1, 4).toString()).toBe('PNG');
    const etag = r.headers.etag as string;
    expect(etag).toMatch(new RegExp(`^"${PDF_ID}-w320-`));

    const saved = await readdir(path.join(ctx.dataRepoRoot, '.ancestry-manager-state', 'thumbs'));
    expect(saved).toEqual([`${etag.slice(1, -1)}.png`]);

    const again = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${PDF_ID}` });
    expect(again.statusCode).toBe(200);
    expect(again.rawPayload.equals(r.rawPayload)).toBe(true);

    const cond = await app.inject({
      method: 'GET',
      url: `/api/attachment_thumbnail/${PDF_ID}`,
      headers: { 'if-none-match': etag },
    });
    expect(cond.statusCode).toBe(304);
  });

  it('Story 26.5 review: HEAD answers from the ETag and never draws a thumbnail', async () => {
    await seed(ctx, { id: PDF_ID, kind: 'doc', mime: 'application/pdf', extension: '.pdf', bytes: buildMinimalPdf(['Page one']) });
    const r = await app.inject({ method: 'HEAD', url: `/api/attachment_thumbnail/${PDF_ID}` });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect(r.headers.etag).toBeDefined();
    await expect(readdir(path.join(ctx.dataRepoRoot, '.ancestry-manager-state', 'thumbs'))).rejects.toThrow();
  });

  it('400 on a malformed id', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/attachment_thumbnail/not-an-id' });
    expect(r.statusCode).toBe(400);
  });

  it('404 when no Attachment has that id', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${UNKNOWN_ID}` });
    expect(r.statusCode).toBe(404);
  });

  it('415 for an Attachment that is neither a PDF nor an image', async () => {
    await seed(ctx, { id: IMG_ID, kind: 'audio', mime: 'audio/mpeg', extension: '.mp3', bytes: new Uint8Array([0x49, 0x44, 0x33, 0x04]) });
    const r = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${IMG_ID}` });
    expect(r.statusCode).toBe(415);
  });

  it('Story 26.5: an image gets a 320 px WebP thumbnail (no store: saved under thumbs/); a broken image is 422', async () => {
    const { createCanvas } = await import('@napi-rs/canvas');
    const canvas = createCanvas(800, 400);
    const g = canvas.getContext('2d');
    g.fillStyle = '#336699';
    g.fillRect(0, 0, 800, 400);
    await seed(ctx, { id: IMG_ID, kind: 'img', mime: 'image/png', extension: '.png', bytes: canvas.toBuffer('image/png') });
    const r = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${IMG_ID}` });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['content-type']).toBe('image/webp');
    expect(r.rawPayload.subarray(8, 12).toString()).toBe('WEBP');
    const { loadImage } = await import('@napi-rs/canvas');
    const thumb = await loadImage(r.rawPayload);
    expect([thumb.width, thumb.height]).toEqual([320, 160]);
    const saved = await readdir(path.join(ctx.dataRepoRoot, '.ancestry-manager-state', 'thumbs'));
    expect(saved).toEqual([`${String(r.headers.etag).slice(1, -1)}.webp`]);

    await seed(ctx, { id: BAD_PDF_ID, kind: 'img', mime: 'image/png', extension: '.png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) });
    expect((await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${BAD_PDF_ID}` })).statusCode).toBe(422);
  });

  it('422 when the PDF cannot be drawn', async () => {
    await seed(ctx, {
      id: BAD_PDF_ID,
      kind: 'doc',
      mime: 'application/pdf',
      extension: '.pdf',
      bytes: Buffer.from('this is not a PDF at all', 'utf8'),
    });
    const r = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${BAD_PDF_ID}` });
    expect(r.statusCode).toBe(422);
  });
});
