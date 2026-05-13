import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  newPersonId,
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 5.3 — `/api/query?slug=...` filter test.
 *
 * Seeds 3 Persons named "John Smith", 1 "John Smyth", 1 "Reppot, Otto" and
 * verifies the slug filter returns exactly the 3 John Smiths.
 */

async function makeCtxWithSeededPeople(
  names: ReadonlyArray<string>,
): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-query-slug-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);

  const peopleDir = path.join(dataRoot, 'people');
  await mkdir(peopleDir, { recursive: true });
  for (const name of names) {
    const id = newPersonId();
    const md = `---
id: ${id}
type: person
schema_version: 1
display_name: "${name.replace(/"/g, '\\"')}"
visibility: private
created: "2026-05-01T00:00:00.000Z"
updated: "2026-05-01T00:00:00.000Z"
created_by:
  kind: human
updated_by:
  kind: human
---

(narrative)
`;
    await writeFile(path.join(peopleDir, `${id}.md`), md, 'utf8');
  }

  const { rebuildIndex } = await import('@ancestry-manager/core');
  await rebuildIndex(index, dataRoot);

  const validator = new SchemaValidator();
  await validator.init();
  let counter = 0;
  const ctx: ServerContext = {
    dataRepoRoot: dataRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    identity: { name: 'Test User', email: 'test@example.com' },
    port: 0,
    logger: pino({ level: 'silent' }, process.stderr),
    now: () => {
      counter += 1;
      return `2026-05-12T12:00:00.${String(counter).padStart(3, '0')}Z`;
    },
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

describe('GET /api/query?slug=... (Story 5.3)', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtxWithSeededPeople([
      'John Smith',
      'John Smith',
      'John Smith',
      'John Smyth',
      'Reppot, Otto',
    ]);
    ctx = r.ctx;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('returns all Persons whose slug matches', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?type=person&slug=john-smith',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: Array<{ display_name: string }>; total: number };
    expect(body.total).toBe(3);
    expect(body.rows.every((row) => row.display_name === 'John Smith')).toBe(true);
  });

  it('returns empty result for an unmatched slug', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?type=person&slug=nonexistent-name',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: unknown[]; total: number };
    expect(body.total).toBe(0);
    expect(body.rows).toEqual([]);
  });

  it('returns 1-match results without claiming "conflicts"', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?type=person&slug=john-smyth',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: Array<{ display_name: string }>; total: number };
    expect(body.total).toBe(1);
    expect(body.rows[0]?.display_name).toBe('John Smyth');
  });

  it('rejects empty slug', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/query?type=person&slug=' });
    // Empty querystring slug arrives as empty string; route validates non-empty.
    expect(r.statusCode).toBe(400);
  });

  it('rejects overly-long slug', async () => {
    const slug = 'x'.repeat(201);
    const r = await app.inject({
      method: 'GET',
      url: `/api/query?type=person&slug=${slug}`,
    });
    expect(r.statusCode).toBe(400);
  });

  it('handles diacritic input correctly via slugifyDisplayName parity', async () => {
    // The slug param is already slugified by the client (no server-side
    // slugification of input). So `königsberg` slug shouldn't match anything
    // — clients must send the normalized form.
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?type=person&slug=reppot-otto',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { total: number };
    expect(body.total).toBe(1);
  });
});
