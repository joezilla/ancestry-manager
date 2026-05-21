import { mkdtemp, rm } from 'node:fs/promises';
import { execSync } from 'node:child_process';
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
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 8.5 Task 1.5 — slug-filter route on GET /api/smart_groups?slug=…
 *
 * Verifies AC #2 (slug resolution returns rows + match_count; 200 OK for
 * found / not_found / ambiguous; 400 for malformed slug).
 */

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

async function makeApp(): Promise<{
  app: FastifyInstance;
  ctx: ServerContext;
  cleanup: () => Promise<void>;
}> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-sg-by-slug-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  execSync(`git config user.name "${TEST_IDENTITY.name}"`, { cwd: dataRepoRoot });
  execSync(`git config user.email "${TEST_IDENTITY.email}"`, { cwd: dataRepoRoot });
  execSync('git commit --allow-empty -m "init"', { cwd: dataRepoRoot });

  const index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  let nowCounter = 0;
  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }),
    identity: TEST_IDENTITY,
    port: 0,
    now: () => {
      nowCounter += 1;
      const s = (nowCounter % 60).toString().padStart(2, '0');
      const ms = (nowCounter % 1000).toString().padStart(3, '0');
      return `2026-05-19T15:00:${s}.${ms}Z`;
    },
  };
  const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  return {
    app,
    ctx,
    cleanup: async () => {
      await app.close();
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

async function createSmartGroup(app: FastifyInstance, name: string, text: string): Promise<string> {
  const r = await app.inject({
    method: 'POST',
    url: '/api/smart_groups',
    headers: { 'content-type': 'application/json' },
    payload: { name, query: { text } },
  });
  expect(r.statusCode).toBe(201);
  return (r.json() as { smart_group_id: string }).smart_group_id;
}

describe('GET /api/smart_groups?slug=… (Story 8.5)', () => {
  let app: FastifyInstance;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const a = await makeApp();
    app = a.app;
    cleanup = a.cleanup;
  });

  afterEach(async () => {
    await cleanup();
  });

  it('returns 200 with the unique match (match_count = 1) when one SG resolves to the slug', async () => {
    const id = await createSmartGroup(app, 'Living Reppots', 'Reppot AND living');
    const r = await app.inject({
      method: 'GET',
      url: '/api/smart_groups?slug=living-reppots',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as {
      rows: Array<{ id: string; name: string; query: { text: string } }>;
      match_count: number;
    };
    expect(body.match_count).toBe(1);
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]?.id).toBe(id);
    expect(body.rows[0]?.name).toBe('Living Reppots');
    expect(body.rows[0]?.query.text).toBe('Reppot AND living');
  });

  it('returns 200 with match_count = 0 when slug is grammar-valid but no SG resolves (not 404)', async () => {
    await createSmartGroup(app, 'Different Group', 'foo');
    const r = await app.inject({
      method: 'GET',
      url: '/api/smart_groups?slug=nonexistent-slug',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: unknown[]; match_count: number };
    expect(body.match_count).toBe(0);
    expect(body.rows).toEqual([]);
  });

  it('returns 200 with match_count >= 2 when multiple SGs share the slug (ambiguous)', async () => {
    // "Living Reppots" and "Living-Reppots" both slugify to "living-reppots".
    const id1 = await createSmartGroup(app, 'Living Reppots', 'q1');
    const id2 = await createSmartGroup(app, 'Living-Reppots', 'q2');
    const r = await app.inject({
      method: 'GET',
      url: '/api/smart_groups?slug=living-reppots',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as {
      rows: Array<{ id: string }>;
      match_count: number;
    };
    expect(body.match_count).toBe(2);
    const ids = body.rows.map((row) => row.id).sort();
    expect(ids).toEqual([id1, id2].sort());
  });

  it('returns 400 ProblemDetails when slug fails the /^[a-z0-9]+(-[a-z0-9]+)*$/ pattern', async () => {
    const r = await app.inject({
      method: 'GET',
      // Uppercase + invalid characters.
      url: '/api/smart_groups?slug=Living%20Reppots',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { type: string; status: number; detail: string };
    expect(body.status).toBe(400);
    expect(body.detail).toMatch(/slug must match/);
  });

  it('returns 400 ProblemDetails when slug is empty', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/smart_groups?slug=',
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/non-empty/);
  });

  it('list mode still works when no slug param is provided', async () => {
    // No regression: the bare /api/smart_groups endpoint still lists.
    await createSmartGroup(app, 'Group A', 'a');
    await createSmartGroup(app, 'Group B', 'b');
    const r = await app.inject({
      method: 'GET',
      url: '/api/smart_groups',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: unknown[]; total: number };
    expect(body.total).toBe(2);
    expect(body.rows).toHaveLength(2);
  });
});
