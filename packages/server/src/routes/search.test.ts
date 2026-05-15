import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import type { FastifyInstance } from 'fastify';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  newPersonId,
  rebuildIndex,
} from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 8.1 — `POST /api/search` + `GET /api/search` route tests.
 *
 * Each test seeds three Person markdown files into an ephemeral data repo,
 * rebuilds the FTS5 index, and exercises one query case. The bodies are
 * chosen to exercise phrase, AND/NOT, prefix, and disjoint-result paths
 * with the smallest possible corpus.
 */

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
// Crockford-base32 ULIDs (no I, L, O, U). 26 chars exactly so the
// request-id plugin's ULID_PATTERN accepts them and echoes them back.
const REQUEST_ID_OTTO = '01HXSEARCHAAAAAAAAAAAAAAAA';
const REQUEST_ID_JOHN = '01HXSEARCHBBBBBBBBBBBBBBBB';
const REQUEST_ID_MARIA = '01HXSEARCHCCCCCCCCCCCCCCCC';
const NUL = String.fromCharCode(0);

async function writePersonFile(
  dataRoot: string,
  displayName: string,
  body: string,
): Promise<string> {
  const personId = newPersonId();
  const peopleDir = path.join(dataRoot, 'people');
  await mkdir(peopleDir, { recursive: true });
  // YAML parses unquoted ISO 8601 timestamps as Date objects, which
  // better-sqlite3 cannot bind. Quote them to keep the value as a string.
  const md = `---
id: ${personId}
type: person
schema_version: 1
display_name: ${displayName}
visibility: private
created: "2026-05-01T00:00:00.000Z"
updated: "2026-05-01T00:00:00.000Z"
created_by:
  kind: human
updated_by:
  kind: human
---

${body}
`;
  await writeFile(path.join(peopleDir, `${personId}.md`), md, 'utf8');
  return personId;
}

interface Seeded {
  app: FastifyInstance;
  ctx: ServerContext;
  otto: string;
  john: string;
  maria: string;
  cleanup: () => Promise<void>;
}

async function makeAppWithSeeds(): Promise<Seeded> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-search-test-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  const index = await IndexDatabase.openInMemory();

  // Otto's body mentions BOTH john (his brother) and maria so that the
  // `john AND maria` boolean test has a single both-mentioned hit.
  const otto = await writePersonFile(
    dataRepoRoot,
    'Reppot, Otto',
    'Otto Reppot was born in Cologne. Brother of John. Married Maria.',
  );
  const john = await writePersonFile(
    dataRepoRoot,
    'Reppot, John',
    'John Reppot worked in Cologne. No marriage record.',
  );
  const maria = await writePersonFile(
    dataRepoRoot,
    'Schmidt, Maria',
    'Maria Schmidt lived in Berlin.',
  );

  await rebuildIndex(index, dataRepoRoot);

  const validator = new SchemaValidator();
  await validator.init();
  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }, process.stderr),
    identity: TEST_IDENTITY,
    port: 0,
    now: () => '2026-05-14T15:00:00.000Z',
  };
  const app = await buildApp({ ctx, registry: buildDefaultRegistry() });

  return {
    app,
    ctx,
    otto,
    john,
    maria,
    cleanup: async () => {
      await app.close();
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

interface SearchHitWire {
  id: string;
  type: string;
  displayName: string | null;
  snippet: string;
  rank: number;
}

describe('POST /api/search', () => {
  let seeded: Seeded;
  beforeEach(async () => {
    seeded = await makeAppWithSeeds();
  });
  afterEach(async () => {
    await seeded.cleanup();
  });

  it('returns hits with the documented shape for a single-word query', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: {
        'content-type': 'application/json',
        'x-request-id': REQUEST_ID_OTTO,
      },
      payload: { text: 'john', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    expect(Array.isArray(body.hits)).toBe(true);
    expect(body.hits.length).toBeGreaterThan(0);
    const hit = body.hits[0]!;
    expect(typeof hit.id).toBe('string');
    expect(typeof hit.type).toBe('string');
    expect(typeof hit.snippet).toBe('string');
    expect(typeof hit.rank).toBe('number');
    expect(body.hits.some((h) => /<mark>/.test(h.snippet))).toBe(true);
  });

  it('phrase match: `"john reppot"` returns only the John row', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '"john reppot"', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    const ids = body.hits.map((h) => h.id);
    expect(ids).toContain(seeded.john);
    expect(ids).not.toContain(seeded.maria);
  });

  it('boolean AND: `john AND maria` returns only Otto (mentions both names)', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: 'john AND maria', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    const ids = body.hits.map((h) => h.id);
    expect(ids).toContain(seeded.otto);
    expect(ids).not.toContain(seeded.john);
    expect(ids).not.toContain(seeded.maria);
  });

  it('prefix match: `joh*` matches John (but excludes the maria-only row)', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: 'joh*', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    const ids = body.hits.map((h) => h.id);
    expect(ids).toContain(seeded.john);
    expect(ids).not.toContain(seeded.maria);
  });

  it('400 ProblemDetails on empty text', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; status: number; detail: string };
    expect(body.status).toBe(400);
    expect(body.detail).toMatch(/text is required/);
  });

  it('400 ProblemDetails on whitespace-only text', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '   ' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/text is required/);
  });

  it('400 ProblemDetails when text contains a NUL byte', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: `john${NUL}maria` },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/NUL byte/);
  });

  it('400 ProblemDetails when text exceeds 1024 chars', async () => {
    const longText = 'a'.repeat(2000);
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: longText },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/1024 chars or fewer/);
  });

  it('degrades to phrase mode for unbalanced quotes (does not throw FTS5 syntax error)', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '"unclosed' },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    expect(Array.isArray(body.hits)).toBe(true);
  });

  it('400 ProblemDetails on FTS5 syntax error (and never leaks SqliteError)', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: { 'content-type': 'application/json' },
      payload: { text: '((' },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/invalid FTS5 query syntax/);
    expect(body.detail).not.toMatch(/SqliteError/);
    expect(body.detail).not.toMatch(/better-sqlite3/);
  });

  it('GET form: /api/search?text=…&limit=… returns the same shape', async () => {
    const r = await seeded.app.inject({
      method: 'GET',
      url: '/api/search?text=john&limit=10',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { hits: SearchHitWire[] };
    expect(Array.isArray(body.hits)).toBe(true);
    expect(body.hits.length).toBeLessThanOrEqual(10);
  });

  it('echoes a client-supplied x-request-id back in the response header', async () => {
    const r = await seeded.app.inject({
      method: 'POST',
      url: '/api/search',
      headers: {
        'content-type': 'application/json',
        'x-request-id': REQUEST_ID_MARIA,
      },
      payload: { text: 'maria', limit: 50 },
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['x-request-id']).toBe(REQUEST_ID_MARIA);
  });

  describe('structured logs (AC19)', () => {
    it('emits a `search` info log with field whitelist (no raw query text)', async () => {
      const infoSpy = vi.spyOn(seeded.ctx.logger, 'info');
      const queryText = 'maria';
      const r = await seeded.app.inject({
        method: 'POST',
        url: '/api/search',
        headers: {
          'content-type': 'application/json',
          'x-request-id': REQUEST_ID_JOHN,
        },
        payload: { text: queryText, limit: 50 },
      });
      expect(r.statusCode).toBe(200);
      const found = infoSpy.mock.calls.find(
        (call) =>
          typeof call[0] === 'object' &&
          call[0] !== null &&
          (call[0] as { msg?: string }).msg === 'search',
      );
      expect(found).toBeDefined();
      const fields = found![0] as Record<string, unknown>;
      expect(fields.request_id).toBe(REQUEST_ID_JOHN);
      expect(fields.text_length).toBe(queryText.length);
      expect(typeof fields.hit_count).toBe('number');
      expect(typeof fields.duration_ms).toBe('number');
      const serialized = JSON.stringify(fields);
      expect(serialized.includes(queryText)).toBe(false);
    });

    it('emits a `search_invalid_query` warn log with error_class=fts5_syntax on FTS5 error', async () => {
      const warnSpy = vi.spyOn(seeded.ctx.logger, 'warn');
      const badQuery = '((';
      const r = await seeded.app.inject({
        method: 'POST',
        url: '/api/search',
        headers: { 'content-type': 'application/json' },
        payload: { text: badQuery },
      });
      expect(r.statusCode).toBe(400);
      const found = warnSpy.mock.calls.find(
        (call) =>
          typeof call[0] === 'object' &&
          call[0] !== null &&
          (call[0] as { msg?: string }).msg === 'search_invalid_query',
      );
      expect(found).toBeDefined();
      const fields = found![0] as Record<string, unknown>;
      expect(fields.error_class).toBe('fts5_syntax');
      expect(fields.text_length).toBe(badQuery.length);
      const serialized = JSON.stringify(fields);
      expect(serialized.includes(badQuery)).toBe(false);
    });
  });
});
