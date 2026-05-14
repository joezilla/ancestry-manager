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
  type BulkRejectResult,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT_HEADERS = {
  'x-ai-model': 'claude-sonnet-4-7',
  'x-ai-version': '2026-04-30',
  'x-ai-prompt-template-id': 'research-v1',
};

async function makeApp() {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-server-bulk-reject-'));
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
      payload: { title: `bulk reject source ${i}` },
    });
    ids.push((r.json() as { request_id: string }).request_id);
  }
  return ids;
}

describe('POST /api/bulk_reject_staged_writes', () => {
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

  it('400 when human_reasoning is empty string', async () => {
    const id = newRequestId();
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: [id], human_reasoning: '' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('400 when human_reasoning is whitespace-only', async () => {
    const id = newRequestId();
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: [id], human_reasoning: '   \t\n' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('returns 400 when staged_request_ids contains duplicates', async () => {
    const ulidA = newRequestId();
    const ulidB = newRequestId();
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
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

  it('200 happy path: rejects 5 staged sources', async () => {
    const ids = await stageNSources(app, 5);
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: ids, human_reasoning: 'duplicates' },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json() as BulkRejectResult;
    expect(body.succeeded).toBe(5);
    expect(body.chunks).toBe(1);
  });

  it('idempotent: same bulk_request_id replay returns cached aggregate', async () => {
    const ids = await stageNSources(app, 3);
    const bulkRequestId = newRequestId();
    const first = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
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
      url: '/api/bulk_reject_staged_writes',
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
});
