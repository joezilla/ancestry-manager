import { mkdtemp, rm, writeFile, mkdir, symlink, utimes } from 'node:fs/promises';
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
 * Story 3.1 — Tests for GET /api/attachment.
 *
 * Covers: 200 happy path with correct content-type, path-traversal rejection,
 * non-attachments/ prefix rejection, unsupported extension, 404 missing file.
 */

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-attachment-test-'));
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
    now: () => '2026-05-11T12:00:00.000Z',
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

describe('GET /api/attachment', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtx();
    ctx = r.ctx;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });

    // Seed an attachments/img/test.jpg with deterministic bytes.
    const attachDir = path.join(ctx.dataRepoRoot, 'attachments', 'img');
    await mkdir(attachDir, { recursive: true });
    // 1x1 transparent PNG-ish bytes — content irrelevant, only the read path matters.
    await writeFile(
      path.join(attachDir, 'test.jpg'),
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]),
    );
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('serves the file with image/jpeg content-type for a valid path', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/img/test.jpg',
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/jpeg');
    expect(r.rawPayload.byteLength).toBe(8);
    // Cache-Control sanity check (browsers reuse the image across navigations).
    expect(r.headers['cache-control']).toContain('max-age=300');
    // P3: nosniff prevents MIME sniffing.
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    // P3: filename hint for save-as.
    expect(r.headers['content-disposition']).toBe("inline; filename=\"test.jpg\"; filename*=UTF-8''test.jpg"); // Story 26.5: RFC 6266 / 5987
    // P4: ETag + Last-Modified emitted for conditional GET.
    expect(typeof r.headers['etag']).toBe('string');
    expect((r.headers['etag'] as string).startsWith('"')).toBe(true);
    expect(typeof r.headers['last-modified']).toBe('string');
  });

  it('P4: returns 304 Not Modified on a matching If-None-Match request', async () => {
    // First request: capture the ETag.
    const first = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/img/test.jpg',
    });
    const etag = first.headers['etag'] as string;
    expect(typeof etag).toBe('string');

    // Second request with the ETag → 304, empty body, header echoed.
    const second = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/img/test.jpg',
      headers: { 'if-none-match': etag },
    });
    expect(second.statusCode).toBe(304);
    expect(second.rawPayload.byteLength).toBe(0);
    expect(second.headers['etag']).toBe(etag);
  });

  it('P4: ETag changes when the underlying file is overwritten', async () => {
    const first = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/img/test.jpg',
    });
    const firstEtag = first.headers['etag'] as string;

    // Overwrite the file with different bytes + ensure the mtime advances
    // (Story 35.15: set it, instead of sleeping 10 ms and hoping the clock ticked).
    const filePath = path.join(ctx.dataRepoRoot, 'attachments', 'img', 'test.jpg');
    await writeFile(filePath, Buffer.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]));
    const later = new Date(Date.now() + 60_000);
    await utimes(filePath, later, later);

    const second = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/img/test.jpg',
    });
    expect(second.statusCode).toBe(200);
    const secondEtag = second.headers['etag'] as string;
    expect(secondEtag).not.toBe(firstEtag);
  });

  it('detects png/gif/webp/pdf/heic content-types from extension', async () => {
    const attachDir = path.join(ctx.dataRepoRoot, 'attachments');
    await writeFile(path.join(attachDir, 'a.png'), Buffer.from([0]));
    await writeFile(path.join(attachDir, 'b.gif'), Buffer.from([0]));
    await writeFile(path.join(attachDir, 'c.webp'), Buffer.from([0]));
    await writeFile(path.join(attachDir, 'd.pdf'), Buffer.from([0]));
    await writeFile(path.join(attachDir, 'e.heic'), Buffer.from([0]));

    const cases: Array<{ name: string; expected: string }> = [
      { name: 'a.png', expected: 'image/png' },
      { name: 'b.gif', expected: 'image/gif' },
      { name: 'c.webp', expected: 'image/webp' },
      { name: 'd.pdf', expected: 'application/pdf' },
      { name: 'e.heic', expected: 'image/heic' },
    ];
    for (const c of cases) {
      const r = await app.inject({
        method: 'GET',
        url: `/api/attachment?path=attachments/${c.name}`,
      });
      expect(r.statusCode, c.name).toBe(200);
      expect(r.headers['content-type'], c.name).toBe(c.expected);
    }
  });

  it('Story 14.2: serves audio/video/text/srt with correct content-types from the broadened extension allowlist', async () => {
    const attachDir = path.join(ctx.dataRepoRoot, 'attachments');
    await writeFile(path.join(attachDir, 'song.mp3'), Buffer.from([0xff, 0xfb, 0x90, 0x44]));
    await writeFile(path.join(attachDir, 'clip.mp4'), Buffer.from([0x00, 0x00, 0x00, 0x18]));
    await writeFile(path.join(attachDir, 'notes.txt'), Buffer.from('hello\n'));
    await writeFile(path.join(attachDir, 'README.md'), Buffer.from('# hi\n'));
    await writeFile(path.join(attachDir, 'subs.srt'), Buffer.from('1\n00:00:00,000 --> 00:00:01,000\nhi\n'));

    const cases: Array<{ name: string; expected: string }> = [
      { name: 'song.mp3', expected: 'audio/mpeg' },
      { name: 'clip.mp4', expected: 'video/mp4' },
      { name: 'notes.txt', expected: 'text/plain; charset=utf-8' },
      { name: 'README.md', expected: 'text/markdown; charset=utf-8' },
      { name: 'subs.srt', expected: 'application/x-subrip' },
    ];
    for (const c of cases) {
      const r = await app.inject({
        method: 'GET',
        url: `/api/attachment?path=attachments/${c.name}`,
      });
      expect(r.statusCode, c.name).toBe(200);
      expect(r.headers['content-type'], c.name).toBe(c.expected);
    }
  });

  it('rejects path-traversal attempts (../) with 400 problem-details', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/../etc/passwd',
    });
    // Defense layer 1 catches this: after `attachments/`, the literal `../`
    // resolves out of the data repo → containment check fires.
    expect(r.statusCode).toBe(400);
    expect(r.headers['content-type']).toContain('application/problem+json');
    const body = r.json() as { type: string; detail: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    // Either the prefix check OR the containment check may have fired —
    // depending on whether the `attachments/` prefix is preserved across
    // traversal. Both are correct: traversal IS blocked. Assert that the
    // detail message mentions traversal OR prefix (i.e., it's a deliberate
    // rejection, not an accidental ENOENT).
    expect(body.detail).toMatch(/(traversal|attachments\/|parent-directory)/);
  });

  it('rejects paths outside attachments/ with 400', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=people/secret.md',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; detail: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
    expect(body.detail).toContain('attachments/');
  });

  it('returns 415 for unsupported extensions', async () => {
    const attachDir = path.join(ctx.dataRepoRoot, 'attachments');
    // Story 14.2 broadened the allowlist to cover audio/video/text; pick an
    // extension that's still NOT in the allowlist (e.g., `.exe`).
    await writeFile(path.join(attachDir, 'hello.exe'), 'bytes');

    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/hello.exe',
    });
    expect(r.statusCode).toBe(415);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain('.exe');
  });

  it('returns 404 problem-details for a missing file', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/img/does-not-exist.jpg',
    });
    expect(r.statusCode).toBe(404);
    expect(r.headers['content-type']).toContain('application/problem+json');
    const body = r.json() as { type: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/not-found');
  });

  it('returns 400 when path is missing', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/non-empty string/);
  });

  it('rejects NUL byte in path', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments%2Ftest%00.jpg',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain('NUL');
  });

  it('P1: rejects a symlinked file that escapes the attachments/ subtree', async () => {
    // Create a sensitive file OUTSIDE the data repo + a symlink INSIDE
    // `attachments/` that points to it.
    const outsideDir = await mkdtemp(path.join(tmpdir(), 'ancestry-attachment-outside-'));
    try {
      const secretPath = path.join(outsideDir, 'family-secret.jpg');
      await writeFile(secretPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
      const linkPath = path.join(ctx.dataRepoRoot, 'attachments', 'img', 'planted.jpg');
      await symlink(secretPath, linkPath);

      const r = await app.inject({
        method: 'GET',
        url: '/api/attachment?path=attachments/img/planted.jpg',
      });
      expect(r.statusCode).toBe(400);
      const body = r.json() as { type: string; detail: string };
      expect(body.type).toBe('https://ancestry-manager.dev/errors/validation');
      expect(body.detail).toMatch(/symlink|escape/);
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
    }
  });

  it('P2: rejects a path containing a parent-directory segment (..)', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/img/../img/test.jpg',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toContain('parent-directory');
  });

  it('P2: rejects a path containing a backslash', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments%5Cimg%5Ctest.jpg',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/backslash/);
  });

  it('P6: serves a file whose path contains spaces (round-trip through qs decode)', async () => {
    // Create attachments/2026 trip/p 1.jpg — literal spaces in path components.
    const dir = path.join(ctx.dataRepoRoot, 'attachments', '2026 trip');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'p 1.jpg'), Buffer.from([0xff, 0xd8]));

    // encodeURIComponent encodes spaces as %20 (NOT `+`). This matches what
    // the SPA's getAttachmentUrl now emits after P6.
    const url = '/api/attachment?path=attachments%2F2026%20trip%2Fp%201.jpg';
    const r = await app.inject({ method: 'GET', url });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/jpeg');
  });

  it('P6: serves a file whose name contains a literal "+" character', async () => {
    const filePath = path.join(ctx.dataRepoRoot, 'attachments', 'c++_notes.jpg');
    await writeFile(filePath, Buffer.from([0xff, 0xd8]));

    // encodeURIComponent encodes `+` as `%2B`, which Fastify's qs parser
    // decodes back to a literal `+` rather than space. The file is found.
    const url = '/api/attachment?path=attachments%2Fc%2B%2B_notes.jpg';
    const r = await app.inject({ method: 'GET', url });
    expect(r.statusCode).toBe(200);
  });

  it('echoes x-request-id in response', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/attachment?path=attachments/img/test.jpg',
      headers: { 'x-request-id': '01HX5K3J9P0E2VKQ8M2NWNZA0X' },
    });
    expect(r.headers['x-request-id']).toBe('01HX5K3J9P0E2VKQ8M2NWNZA0X');
  });
});
