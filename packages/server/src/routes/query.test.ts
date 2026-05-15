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
 * Story 8.3 — focused tests for the `/api/query` route's new
 * `category_prefix` HTTP arg validation. The exact + nested-match SEMANTICS
 * are covered in `list-categories.test.ts` end-to-end; this file targets
 * validation rejections at the route boundary.
 */

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

async function makeApp(): Promise<{
  app: FastifyInstance;
  cleanup: () => Promise<void>;
}> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-query-route-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  execSync(`git config user.name "${TEST_IDENTITY.name}"`, { cwd: dataRepoRoot });
  execSync(`git config user.email "${TEST_IDENTITY.email}"`, { cwd: dataRepoRoot });
  execSync('git commit --allow-empty -m "init"', { cwd: dataRepoRoot });

  const index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger: pino({ level: 'silent' }),
    identity: TEST_IDENTITY,
    port: 0,
    now: () => '2026-05-15T17:00:00.000Z',
  };
  const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  return {
    app,
    cleanup: async () => {
      await app.close();
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

describe('GET /api/query — category_prefix validation (Story 8.3 AC3)', () => {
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

  it('200 happy-path with category_prefix that has no matches', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?category_prefix=category%3Afamily',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: unknown[]; total: number };
    expect(body.total).toBe(0);
    expect(body.rows).toEqual([]);
  });

  it('400 when category_prefix does not start with category:', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?category_prefix=plain-tag',
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/must start with 'category:'/);
  });

  // Story 8.3 review P-HIGH-1: `%` and `_` are legitimate tag chars; the SQL
  // layer escapes them. The validator now accepts them at the boundary.
  it('200 when category_prefix contains `%` (escaped at SQL layer)', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?category_prefix=category%3Afoo%25',
    });
    expect(r.statusCode).toBe(200);
  });

  it('200 when category_prefix contains `_` (legitimate tag char)', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?category_prefix=category%3Afamily_reppot',
    });
    expect(r.statusCode).toBe(200);
  });

  it('400 when category_prefix is the empty string', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?category_prefix=',
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/non-empty/);
  });

  // Story 8.3 Q3 review patch — backslash forbidden (SQL ESCAPE char).
  it('400 when category_prefix contains a backslash', async () => {
    const r = await app.inject({
      method: 'GET',
      // %5C is `\`. Validator must reject before the SQL layer escape rescues it.
      url: '/api/query?category_prefix=category%3Afoo%5Cbar',
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/backslash/);
  });
});
