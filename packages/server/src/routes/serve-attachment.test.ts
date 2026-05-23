import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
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

/**
 * Story 14.2 — Tests for `GET /api/serve_attachment/:id`.
 *
 * Verifies AC #1: ID-based serve with Content-Type override from the
 * Attachment entity's `mime` field; 400 on malformed id; 404 on unknown id;
 * delegated security defenses still reject `..`-traversal in local_path.
 */

const VALID_ATTACHMENT_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const UNKNOWN_ATTACHMENT_ID = 'AT-99HX5K3J9P0E2VKQ8M2NWNZA0X';

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-serve-attach-'));
  await initializeDataRepo(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);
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
    now: () => '2026-05-22T12:00:00.000Z',
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

/**
 * Seed both an Attachment entity file (so `readEntity` resolves) and the
 * binary it references (so the delegated `executeAttachment` resolves).
 */
async function seedAttachment(
  ctx: ServerContext,
  opts: {
    id: string;
    kind: 'audio' | 'video' | 'text' | 'img' | 'doc';
    mime: string;
    extension: string; // '.mp3', '.mp4', '.txt', etc.
    bytes: Uint8Array;
    /** Override local_path with a malformed value to test the traversal-reject branch. */
    localPathOverride?: string;
  },
): Promise<void> {
  const baseName = `${opts.id}-test${opts.extension}`;
  const localPath = opts.localPathOverride ?? `attachments/${opts.kind}/${baseName}`;
  // Write the binary first (when the local_path isn't traversal-style).
  if (opts.localPathOverride === undefined) {
    const binDir = path.join(ctx.dataRepoRoot, 'attachments', opts.kind);
    await mkdir(binDir, { recursive: true });
    await writeFile(path.join(binDir, baseName), Buffer.from(opts.bytes));
  }
  // Write the Attachment entity markdown.
  const entityDir = path.join(ctx.dataRepoRoot, 'attachment-records');
  await mkdir(entityDir, { recursive: true });
  const frontmatter = [
    '---',
    `id: ${opts.id}`,
    'type: attachment',
    'schema_version: 1',
    'visibility: private',
    'created: 2026-05-22T12:00:00.000Z',
    'updated: 2026-05-22T12:00:00.000Z',
    'created_by_kind: human',
    'created_by_agent: null',
    `kind: ${opts.kind}`,
    `mime: ${opts.mime}`,
    `local_path: ${localPath}`,
    'sha256: ' + 'a'.repeat(64),
    `size_bytes: ${opts.bytes.length}`,
    'original_filename: ' + baseName,
    '---',
    '',
  ].join('\n');
  await writeFile(path.join(entityDir, `${opts.id}.md`), frontmatter);
}

describe('GET /api/serve_attachment/:id (Story 14.2)', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtx();
    ctx = r.ctx;
    cleanup = r.cleanup;
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('AC #1: serves audio bytes with entity-mime Content-Type override', async () => {
    await seedAttachment(ctx, {
      id: VALID_ATTACHMENT_ID,
      kind: 'audio',
      mime: 'audio/mpeg',
      extension: '.mp3',
      bytes: new Uint8Array([0xff, 0xfb, 0x90, 0x44]), // MP3 sync bytes
    });

    const r = await app.inject({
      method: 'GET',
      url: `/api/serve_attachment/${VALID_ATTACHMENT_ID}`,
    });
    expect(r.statusCode).toBe(200);
    // Entity's `mime: audio/mpeg` overrides whatever the extension table maps.
    expect(r.headers['content-type']).toBe('audio/mpeg');
    expect(r.rawPayload.byteLength).toBe(4);
    // Story 3.1 defenses inherited from the delegate.
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['cache-control']).toContain('max-age=300');
    expect(typeof r.headers['etag']).toBe('string');
  });

  it('AC #1: serves video bytes with entity-mime Content-Type override', async () => {
    await seedAttachment(ctx, {
      id: VALID_ATTACHMENT_ID,
      kind: 'video',
      mime: 'video/mp4',
      extension: '.mp4',
      bytes: new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]),
    });

    const r = await app.inject({
      method: 'GET',
      url: `/api/serve_attachment/${VALID_ATTACHMENT_ID}`,
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('video/mp4');
  });

  it('AC #1: serves text bytes with entity-mime override (preserves charset)', async () => {
    await seedAttachment(ctx, {
      id: VALID_ATTACHMENT_ID,
      kind: 'text',
      mime: 'text/plain; charset=utf-8',
      extension: '.txt',
      bytes: new TextEncoder().encode('hello transcript\n'),
    });

    const r = await app.inject({
      method: 'GET',
      url: `/api/serve_attachment/${VALID_ATTACHMENT_ID}`,
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(r.rawPayload.toString('utf-8')).toBe('hello transcript\n');
  });

  it('AC #1: returns 400 ProblemDetails for malformed id', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/serve_attachment/not-an-at-id',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/AT-/);
  });

  it('AC #1: returns 404 ProblemDetails when the Attachment entity does not exist', async () => {
    // No seed — entity at attachment-records/AT-99... not written.
    const r = await app.inject({
      method: 'GET',
      url: `/api/serve_attachment/${UNKNOWN_ATTACHMENT_ID}`,
    });
    expect(r.statusCode).toBe(404);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/no Attachment entity/);
  });

  it('returns 422 ProblemDetails when the Attachment entity has no local_path', async () => {
    // Hand-write an entity with no `local_path` field.
    const entityDir = path.join(ctx.dataRepoRoot, 'attachment-records');
    await mkdir(entityDir, { recursive: true });
    const frontmatter = [
      '---',
      `id: ${VALID_ATTACHMENT_ID}`,
      'type: attachment',
      'schema_version: 1',
      'visibility: private',
      'created: 2026-05-22T12:00:00.000Z',
      'updated: 2026-05-22T12:00:00.000Z',
      'created_by_kind: human',
      'created_by_agent: null',
      'kind: audio',
      'mime: audio/mpeg',
      // intentionally omit local_path
      'sha256: ' + 'a'.repeat(64),
      'size_bytes: 4',
      'original_filename: nolocalpath.mp3',
      '---',
      '',
    ].join('\n');
    await writeFile(path.join(entityDir, `${VALID_ATTACHMENT_ID}.md`), frontmatter);

    const r = await app.inject({
      method: 'GET',
      url: `/api/serve_attachment/${VALID_ATTACHMENT_ID}`,
    });
    expect(r.statusCode).toBe(422);
    const body = r.json() as { detail: string; title: string };
    expect(body.title).toMatch(/missing local_path/i);
    expect(body.detail).toContain(VALID_ATTACHMENT_ID);
  });

  it('falls back to extension-derived MIME when entity mime is not in the kind allowlist (XSS defense-in-depth)', async () => {
    // Hostile non-canonical entity claims text/html on a .txt file — the
    // override must NOT honor it, else nosniff-can't-stop-explicit-text/html
    // would let stored bytes render as HTML.
    await seedAttachment(ctx, {
      id: VALID_ATTACHMENT_ID,
      kind: 'text',
      mime: 'text/html; charset=utf-8', // not in KIND_RULES.text.mimes
      extension: '.txt',
      bytes: new TextEncoder().encode('<script>alert(1)</script>\n'),
    });

    const r = await app.inject({
      method: 'GET',
      url: `/api/serve_attachment/${VALID_ATTACHMENT_ID}`,
    });
    expect(r.statusCode).toBe(200);
    // Falls back to extension-derived `text/plain; charset=utf-8` from
    // CONTENT_TYPE_BY_EXTENSION, NOT the hostile entity mime.
    expect(r.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(r.headers['content-type']).not.toContain('text/html');
  });

  it('appends `charset=utf-8` when entity mime is `text/*` without a charset (canonicalizeMime strips parameters at registration)', async () => {
    // canonicalizeMime in create-attachment.ts strips `; charset=...` —
    // so most real-world Attachment entities carry bare `text/plain`.
    // Serving without charset causes Windows-1252 fallback in browsers.
    await seedAttachment(ctx, {
      id: VALID_ATTACHMENT_ID,
      kind: 'text',
      mime: 'text/plain', // bare, no charset — the canonical-store shape
      extension: '.txt',
      bytes: new TextEncoder().encode('café\n'), // non-ASCII to make mojibake observable
    });

    const r = await app.inject({
      method: 'GET',
      url: `/api/serve_attachment/${VALID_ATTACHMENT_ID}`,
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('text/plain; charset=utf-8');
  });

  it('AC #1: rejects `..`-traversal in the entity\'s local_path (delegated security)', async () => {
    // Seed an entity whose local_path tries to escape the attachments/ prefix.
    await seedAttachment(ctx, {
      id: VALID_ATTACHMENT_ID,
      kind: 'audio',
      mime: 'audio/mpeg',
      extension: '.mp3',
      bytes: new Uint8Array([0]),
      localPathOverride: 'attachments/../../etc/passwd',
    });

    const r = await app.inject({
      method: 'GET',
      url: `/api/serve_attachment/${VALID_ATTACHMENT_ID}`,
    });
    // executeAttachment's path-traversal defense rejects with 400 ProblemDetails.
    expect(r.statusCode).toBe(400);
  });
});
