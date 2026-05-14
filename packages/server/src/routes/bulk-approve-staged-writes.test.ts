import { mkdtemp, rm } from 'node:fs/promises';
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
  newRequestId,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import type { BulkApproveResult } from '@ancestry-manager/core';

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT_HEADERS = {
  'x-ai-model': 'claude-sonnet-4-7',
  'x-ai-version': '2026-04-30',
  'x-ai-prompt-template-id': 'research-v1',
};

async function makeApp(): Promise<{
  app: FastifyInstance;
  ctx: ServerContext;
  cleanup: () => Promise<void>;
}> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-server-bulk-approve-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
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
      return `2026-05-13T13:00:00.${(nowCounter % 1000).toString().padStart(3, '0')}Z`;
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

async function stageNSources(app: FastifyInstance, n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: `bulk source ${i}` },
    });
    expect(r.statusCode).toBe(200);
    ids.push((r.json() as { request_id: string }).request_id);
  }
  return ids;
}

describe('POST /api/bulk_approve_staged_writes', () => {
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

  // ── Validation matrix ────────────────────────────────────────────────
  it('400 when staged_request_ids is empty', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: [], human_reasoning: 'ok' },
    });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { type: string }).type).toMatch(/validation/);
  });

  it('400 when staged_request_ids exceeds 500', async () => {
    const ids = Array.from({ length: 501 }, () => newRequestId());
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: ids, human_reasoning: 'ok' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('400 when an ID is not a valid ULID', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: ['not-a-ulid'], human_reasoning: 'ok' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('400 when human_reasoning is missing or whitespace-only', async () => {
    const id = newRequestId();
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: [id], human_reasoning: '   ' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('400 when an ID is non-string', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: [42], human_reasoning: 'ok' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('returns 400 when staged_request_ids contains duplicates', async () => {
    const ulidA = newRequestId();
    const ulidB = newRequestId();
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_ids: [ulidA, ulidA, ulidB],
        human_reasoning: 'dupes',
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/duplicate staged_request_ids/);
  });

  // ── Happy path ───────────────────────────────────────────────────────
  it('200 happy path: approves 5 staged sources', async () => {
    const ids = await stageNSources(app, 5);
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: ids, human_reasoning: 'verified' },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as BulkApproveResult;
    expect(body.total).toBe(5);
    expect(body.succeeded).toBe(5);
    expect(body.failed).toBe(0);
    expect(body.skipped_terminal).toBe(0);
    expect(body.chunks).toBe(1);
    expect(body.per_item).toHaveLength(5);
    expect(body.bulk_request_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  // ── Idempotency ──────────────────────────────────────────────────────
  it('idempotent: same bulk_request_id replay returns the stored aggregate', async () => {
    const ids = await stageNSources(app, 3);
    const bulkRequestId = newRequestId();
    const first = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_ids: ids,
        human_reasoning: 'idempotency probe',
        bulk_request_id: bulkRequestId,
      },
    });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: {
        staged_request_ids: ids,
        human_reasoning: 'idempotency probe',
        bulk_request_id: bulkRequestId,
      },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
  });

  // ── Per-item failure (no row) ───────────────────────────────────────
  it('per-item failure: unknown staged_request_id reported in per_item, others succeed', async () => {
    const ids = await stageNSources(app, 2);
    const ghost = newRequestId();
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: [...ids, ghost], human_reasoning: 'ghost test' },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as BulkApproveResult;
    expect(body.total).toBe(3);
    expect(body.succeeded).toBe(2);
    expect(body.failed).toBe(1);
    const ghostItem = body.per_item.find((p) => p.staged_request_id === ghost);
    expect(ghostItem?.status).toBe('failed');
    expect(ghostItem?.problem?.status).toBe(404);
  });
});
