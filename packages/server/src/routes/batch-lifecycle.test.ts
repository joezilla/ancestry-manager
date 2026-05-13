import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 7.1 — start_batch / end_batch / list_batches HTTP route tests.
 *
 * Three lifecycle ops, three behaviors each. Each test exercises a single
 * route against an in-process Fastify instance with an in-memory SQLite
 * index. We never round-trip through an actual MCP transport here —
 * `server.integration.test.ts` covers that.
 */

const AGENT_HEADERS = {
  'x-ai-model': 'claude-sonnet-4-7',
  'x-ai-version': '2026-04-30',
  'x-ai-prompt-template-id': 'research-v1',
};

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-batch-lifecycle-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);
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

describe('Story 7.1 — batch lifecycle HTTP routes', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtx();
    ctx = r.ctx;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  // ── start_batch ───────────────────────────────────────────────────

  it('start_batch happy path: returns {batch_id, started_at, description} and inserts a row', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { description: 'inbox import 2026-05-12' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { batch_id: string; started_at: string; description: string };
    expect(body.batch_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(body.description).toBe('inbox import 2026-05-12');
    expect(body.started_at).toMatch(/^2026-05-12T12:00:00\./);
    // Verify a row exists in the batches table.
    const row = ctx.index.db
      .prepare<[string], { batch_id: string; description: string | null; total_writes: number }>(
        'SELECT batch_id, description, total_writes FROM batches WHERE batch_id = ?',
      )
      .get(body.batch_id);
    expect(row?.description).toBe('inbox import 2026-05-12');
    expect(row?.total_writes).toBe(0);
  });

  it('start_batch accepts an empty body (description optional)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { description: string | null };
    expect(body.description).toBeNull();
  });

  it('start_batch rejects missing AI provenance with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json' },
      payload: { description: 'no provenance' },
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { type: string };
    expect(body.type).toBe('https://ancestry-manager.dev/errors/provenance-required');
  });

  it('start_batch rejects an over-length description', async () => {
    const tooLong = 'x'.repeat(501);
    const res = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { description: tooLong },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { detail: string }).detail).toMatch(/description exceeds/);
  });

  it('start_batch publishes a batch_started event on the hub', async () => {
    const events: unknown[] = [];
    ctx.eventHub.subscribe((e) => events.push(e));
    await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { description: 'hub test' },
    });
    expect(events).toHaveLength(1);
    expect((events[0] as { type: string }).type).toBe('batch_started');
  });

  // ── end_batch ─────────────────────────────────────────────────────

  it('end_batch happy path: closes an open batch and returns {batch_id, finished_at, total_writes}', async () => {
    // Open a batch first.
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { description: 'close-me' },
    });
    const batchId = (startRes.json() as { batch_id: string }).batch_id;

    // Now close it.
    const endRes = await app.inject({
      method: 'POST',
      url: '/api/end_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { batch_id: batchId },
    });
    expect(endRes.statusCode).toBe(200);
    const body = endRes.json() as { batch_id: string; finished_at: string; total_writes: number };
    expect(body.batch_id).toBe(batchId);
    expect(body.finished_at).toMatch(/^2026-05-12T12:00:00\./);
    expect(body.total_writes).toBe(0);
  });

  it('end_batch returns 404 when batch_id is unknown', async () => {
    // Valid Crockford-base32 ULID (no I, L, O, U); 26 chars.
    const fakeId = '01HX71MISSINGBATCH00000000'.replace(/I|L|O|U/g, '0');
    const res = await app.inject({
      method: 'POST',
      url: '/api/end_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { batch_id: fakeId },
    });
    expect(res.statusCode).toBe(404);
    expect((res.json() as { detail: string }).detail).toMatch(/batch not found/);
  });

  it('end_batch returns 409 on already-closed batch (AC3 invariant)', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: {},
    });
    const batchId = (startRes.json() as { batch_id: string }).batch_id;

    // First close → 200.
    const first = await app.inject({
      method: 'POST',
      url: '/api/end_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { batch_id: batchId },
    });
    expect(first.statusCode).toBe(200);

    // Second close → 409.
    const second = await app.inject({
      method: 'POST',
      url: '/api/end_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { batch_id: batchId },
    });
    expect(second.statusCode).toBe(409);
    expect((second.json() as { detail: string }).detail).toMatch(/already closed/);
  });

  it('end_batch rejects a malformed batch_id with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/end_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { batch_id: 'not-a-ulid' },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { detail: string }).detail).toMatch(/ULID/);
  });

  it('end_batch rejects missing provenance with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/end_batch',
      headers: { 'content-type': 'application/json' },
      payload: { batch_id: '01HX710FAKE0000000000000000'.slice(0, 26) },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { type: string }).type).toBe(
      'https://ancestry-manager.dev/errors/provenance-required',
    );
  });

  // ── list_batches ──────────────────────────────────────────────────

  it('list_batches (GET) returns all batches by default sorted newest-first', async () => {
    // Seed three.
    for (let i = 0; i < 3; i += 1) {
      await app.inject({
        method: 'POST',
        url: '/api/start_batch',
        headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
        payload: { description: `batch ${i}` },
      });
    }
    const res = await app.inject({ method: 'GET', url: '/api/list_batches' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { batches: Array<{ description: string }>; total: number };
    expect(body.total).toBe(3);
    expect(body.batches).toHaveLength(3);
    // newest-first ordering — but our deterministic `now()` increments
    // every call, so the LAST start_batch has the latest started_at.
    expect(body.batches[0]?.description).toBe('batch 2');
    expect(body.batches[2]?.description).toBe('batch 0');
  });

  it('list_batches filters by status=open vs closed', async () => {
    // One open, one closed.
    const openRes = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { description: 'still-open' },
    });
    const openId = (openRes.json() as { batch_id: string }).batch_id;
    const closedRes = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { description: 'gonna-close' },
    });
    const closedId = (closedRes.json() as { batch_id: string }).batch_id;
    await app.inject({
      method: 'POST',
      url: '/api/end_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { batch_id: closedId },
    });

    const openOnly = await app.inject({ method: 'GET', url: '/api/list_batches?status=open' });
    const openBody = openOnly.json() as { batches: Array<{ batch_id: string }>; total: number };
    expect(openBody.total).toBe(1);
    expect(openBody.batches[0]?.batch_id).toBe(openId);

    const closedOnly = await app.inject({ method: 'GET', url: '/api/list_batches?status=closed' });
    const closedBody = closedOnly.json() as { batches: Array<{ batch_id: string }>; total: number };
    expect(closedBody.total).toBe(1);
    expect(closedBody.batches[0]?.batch_id).toBe(closedId);
  });

  it('list_batches respects limit + offset on GET', async () => {
    for (let i = 0; i < 5; i += 1) {
      await app.inject({
        method: 'POST',
        url: '/api/start_batch',
        headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
        payload: { description: `b${i}` },
      });
    }
    const page1 = await app.inject({ method: 'GET', url: '/api/list_batches?limit=2&offset=0' });
    const body1 = page1.json() as { batches: Array<unknown>; total: number };
    expect(body1.total).toBe(5);
    expect(body1.batches).toHaveLength(2);

    const page2 = await app.inject({ method: 'GET', url: '/api/list_batches?limit=2&offset=2' });
    const body2 = page2.json() as { batches: Array<unknown>; total: number };
    expect(body2.batches).toHaveLength(2);
  });

  it('list_batches rejects an invalid status with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/list_batches',
      headers: { 'content-type': 'application/json' },
      payload: { status: 'bogus' },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { detail: string }).detail).toMatch(/status must be/);
  });

  it('list_batches does NOT require provenance (read tool)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/list_batches' });
    expect(res.statusCode).toBe(200);
  });

  // ── AC5 integration: closed-batch rejection + counter increment ───

  it('AC5: staging a write against a CLOSED batch returns 409', async () => {
    // Open + close a batch.
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { description: 'will-close' },
    });
    const batchId = (startRes.json() as { batch_id: string }).batch_id;
    await app.inject({
      method: 'POST',
      url: '/api/end_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { batch_id: batchId },
    });

    // Try to stage a create_source against the closed batch.
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'Should-fail Source', _batch_id: batchId },
    });
    expect(createRes.statusCode).toBe(409);
    expect((createRes.json() as { detail: string }).detail).toMatch(/closed/);
  });

  it('AC5: staging a write against an OPEN batch increments total_writes', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/start_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { description: 'counting' },
    });
    const batchId = (startRes.json() as { batch_id: string }).batch_id;

    // Two staged writes.
    await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'First', _batch_id: batchId },
    });
    await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'Second', _batch_id: batchId },
    });

    // Close + verify counter.
    const endRes = await app.inject({
      method: 'POST',
      url: '/api/end_batch',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { batch_id: batchId },
    });
    const body = endRes.json() as { total_writes: number };
    expect(body.total_writes).toBe(2);
  });

  it('AC5: legacy free-form _batch_id (no batches row) still accepts the write', async () => {
    // Pass a batch_id that was never start_batch-ed (e.g., the 6.3 inbox
    // bulk-tag flow's per-Apply ULID). Should stage normally without
    // throwing on the open-batch invariant check.
    const res = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'legacy batch', _batch_id: '01HX7_1LEGACY0000000000000A' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { status: string };
    expect(body.status).toBe('staged');
  });

  it('AC6: stageOperation publishes a `staged` event on the hub', async () => {
    const events: Array<{ type: string }> = [];
    ctx.eventHub.subscribe((e) => events.push(e as { type: string }));
    await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
      payload: { title: 'event-test' },
    });
    // At least one 'staged' event recorded.
    const stagedEvents = events.filter((e) => e.type === 'staged');
    expect(stagedEvents.length).toBeGreaterThanOrEqual(1);
  });
});
