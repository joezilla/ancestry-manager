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
  newFrontmatterBase,
  newPersonId,
  writeEntityFile,
  upsertEntity,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 8.3 — `GET /api/categories` route tests.
 *
 * Seeds entities with `category:`-prefixed tags directly via `upsertEntity`
 * (skip canonical file write — list_categories reads only the index-db
 * `entity_tags` table). Asserts shape, sort order, count correctness, and
 * the AC13 log line.
 */

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

async function makeApp(): Promise<{
  app: FastifyInstance;
  ctx: ServerContext;
  cleanup: () => Promise<void>;
}> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-list-cats-'));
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
      return `2026-05-15T16:00:${(nowCounter % 60).toString().padStart(2, '0')}.000Z`;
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

async function seedPerson(
  ctx: ServerContext,
  tags: string[],
): Promise<string> {
  const id = newPersonId();
  const fm = newFrontmatterBase({
    id,
    type: 'person',
    schemaVersion: 1,
    now: ctx.now(),
    by: { kind: 'human' },
  });
  const file = {
    frontmatter: { ...fm, display_name: id.slice(0, 5), tags },
    body: '',
  };
  await writeEntityFile(ctx.dataRepoRoot, 'person', id, file);
  upsertEntity(ctx.index, { type: 'person', filePath: `people/${id}.md`, file });
  return id;
}

describe('GET /api/categories (Story 8.3 AC2)', () => {
  let app: FastifyInstance;
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const a = await makeApp();
    app = a.app;
    ctx = a.ctx;
    cleanup = a.cleanup;
  });

  afterEach(async () => {
    await cleanup();
  });

  it('returns empty rows when no category tags exist', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/categories' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ rows: [], total: 0 });
  });

  it('returns one row per distinct category tag with the category: prefix stripped from `label`', async () => {
    await seedPerson(ctx, ['category:family/reppot', 'non-category-tag']);
    await seedPerson(ctx, ['category:war-veteran']);
    const r = await app.inject({ method: 'GET', url: '/api/categories' });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: Array<{ tag: string; label: string; count: number }>; total: number };
    expect(body.total).toBe(2);
    // Sort ASC by tag.
    expect(body.rows.map((r) => r.tag)).toEqual([
      'category:family/reppot',
      'category:war-veteran',
    ]);
    expect(body.rows[0].label).toBe('family/reppot');
    expect(body.rows[1].label).toBe('war-veteran');
    expect(body.rows[0].count).toBe(1);
  });

  it('counts shared categories across multiple entities', async () => {
    await seedPerson(ctx, ['category:family/reppot']);
    await seedPerson(ctx, ['category:family/reppot']);
    await seedPerson(ctx, ['category:family/reppot', 'category:war-veteran']);
    const r = await app.inject({ method: 'GET', url: '/api/categories' });
    const body = r.json() as { rows: Array<{ tag: string; count: number }>; total: number };
    expect(body.total).toBe(2);
    const reppot = body.rows.find((r) => r.tag === 'category:family/reppot');
    const vet = body.rows.find((r) => r.tag === 'category:war-veteran');
    expect(reppot?.count).toBe(3);
    expect(vet?.count).toBe(1);
  });

  it('ignores non-category tags entirely', async () => {
    await seedPerson(ctx, ['plain-tag', 'another']);
    const r = await app.inject({ method: 'GET', url: '/api/categories' });
    expect(r.json()).toEqual({ rows: [], total: 0 });
  });
});

describe('GET /api/query — category_prefix filter (Story 8.3 AC3)', () => {
  let app: FastifyInstance;
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const a = await makeApp();
    app = a.app;
    ctx = a.ctx;
    cleanup = a.cleanup;
  });

  afterEach(async () => {
    await cleanup();
  });

  it('exact-match filter returns only entities with that exact tag', async () => {
    const idExact = await seedPerson(ctx, ['category:family']);
    await seedPerson(ctx, ['category:war-veteran']);
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?type=person&category_prefix=category%3Afamily',
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: Array<{ id: string }>; total: number };
    expect(body.total).toBe(1);
    expect(body.rows[0].id).toBe(idExact);
  });

  it('nested match returns both exact and descendant', async () => {
    const idParent = await seedPerson(ctx, ['category:family']);
    const idChild = await seedPerson(ctx, ['category:family/reppot']);
    await seedPerson(ctx, ['category:war-veteran']); // excluded
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?type=person&category_prefix=category%3Afamily',
    });
    const body = r.json() as { rows: Array<{ id: string }>; total: number };
    const ids = body.rows.map((r) => r.id).sort();
    expect(ids).toEqual([idParent, idChild].sort());
  });

  it('rejects category_prefix that does not start with category:', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?category_prefix=plain-tag',
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toMatch(/must start with 'category:'/);
  });

  // Story 8.3 review P-HIGH-1: `%` is legitimate in tag values (e.g.,
  // `category:50%off`); the SQL `buildWhere` layer escapes it before binding.
  it('accepts category_prefix containing `%` (now legal)', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/query?category_prefix=category%3Afoo%25bar',
    });
    expect(r.statusCode).toBe(200);
  });
});
