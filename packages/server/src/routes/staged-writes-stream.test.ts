/**
 * Story 7.6 — SSE route tests for `/api/staged-writes/stream`.
 *
 * NOTE: Fastify's `inject()` cannot exercise streaming responses (it buffers
 * the entire body before resolving). Every test here binds a real local
 * port via `app.listen({ port: 0, host: '127.0.0.1' })` and consumes the
 * stream with Node's raw `http` client. This is the ONE place we allow a
 * port-bound test; the assertion is on byte-level SSE frame correctness,
 * which `inject()` cannot reproduce.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  SchemaValidator,
  BatchCommitBuffer,
  StagedWritesEventHub,
  type StagedWriteEvent,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { registerRequestIdPlugin } from '../plugins/request-id.js';
import {
  registerStagedWritesStreamRoute,
  closeAllStreams,
  activeStreamCount,
} from './staged-writes-stream.js';

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-sse-test-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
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
    identity: { name: 'Test User', email: 'test@example.com' },
    port: 0,
    logger: pino({ level: 'silent' }, process.stderr),
    now: () => '2026-05-14T13:00:00.000Z',
  };
  return {
    ctx,
    cleanup: async () => {
      ctx.eventHub.close();
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

async function makeApp(
  ctx: ServerContext,
  heartbeatIntervalMs?: number,
): Promise<{ app: FastifyInstance; port: number }> {
  const app = Fastify({ logger: false });
  await registerRequestIdPlugin(app);
  registerStagedWritesStreamRoute(
    app,
    ctx,
    heartbeatIntervalMs !== undefined ? { heartbeatIntervalMs } : {},
  );
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address() as AddressInfo;
  return { app, port: addr.port };
}

/**
 * Open an SSE connection and accumulate raw bytes. Returns a controller with
 * `frames()` (parsed SSE frames so far), `chunks()` (raw bytes), and
 * `close()` (terminates the request). Resolves once the response 200 lands.
 */
interface SseConnection {
  raw: () => string;
  frames: () => Array<{ event: string; data: string; id: string }>;
  hasHeartbeat: () => boolean;
  close: () => void;
  response: http.IncomingMessage;
}

async function openSse(port: number): Promise<SseConnection> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/api/staged-writes/stream',
        method: 'GET',
        headers: { accept: 'text/event-stream' },
      },
      (response) => {
        if (response.statusCode !== 200) {
          reject(new Error(`expected 200, got ${response.statusCode}`));
          return;
        }
        let buffer = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          buffer += chunk;
        });
        resolve({
          raw: () => buffer,
          frames: () => parseFrames(buffer),
          // F20 fix: exact-line heartbeat check so a future event payload
          // containing the literal substring can't accidentally match.
          hasHeartbeat: () => buffer.split('\n').some((line) => line === ': heartbeat'),
          close: () => {
            req.destroy();
            response.destroy();
          },
          response,
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function parseFrames(buffer: string): Array<{ event: string; data: string; id: string }> {
  const out: Array<{ event: string; data: string; id: string }> = [];
  // SSE frames are separated by a blank line (\n\n).
  const blocks = buffer.split('\n\n');
  for (const block of blocks) {
    if (block.length === 0) continue;
    // Skip comment-only blocks (heartbeats).
    if (block.split('\n').every((l) => l.startsWith(':') || l === '')) continue;
    let event = '';
    let data = '';
    let id = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) event = line.slice(7);
      else if (line.startsWith('data: ')) data = line.slice(6);
      else if (line.startsWith('id: ')) id = line.slice(4);
    }
    if (event !== '') out.push({ event, data, id });
  }
  return out;
}

/** Wait for `condition()` to return true, polling at 20ms up to `timeoutMs`. */
async function waitFor(condition: () => boolean, timeoutMs = 1_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`waitFor timed out after ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

const SAMPLE_STAGED: StagedWriteEvent = {
  type: 'staged',
  request_id: '01HX9999999999999999999991',
  target_entity: 'S-01HX9999999999999999999992',
  operation: 'create_source',
  batch_id: '01HX9999999999999999999993',
  proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
  proposed_at: '2026-05-14T13:00:00.000Z',
};

const SAMPLE_BATCH_STARTED: StagedWriteEvent = {
  type: 'batch_started',
  batch_id: '01HX9999999999999999999993',
  started_at: '2026-05-14T13:00:00.000Z',
  started_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
  description: 'test batch',
};

const SAMPLE_BATCH_FINISHED: StagedWriteEvent = {
  type: 'batch_finished',
  batch_id: '01HX9999999999999999999993',
  finished_at: '2026-05-14T13:00:01.000Z',
  total_writes: 3,
};

describe('Story 7.6 — GET /api/staged-writes/stream', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtx();
    ctx = r.ctx;
    cleanup = r.cleanup;
  });

  afterEach(async () => {
    if (app) await app.close();
    await cleanup();
  });

  it('AC1 — responds 200 with SSE response headers', async () => {
    const built = await makeApp(ctx);
    app = built.app;
    const conn = await openSse(built.port);
    expect(conn.response.statusCode).toBe(200);
    expect(conn.response.headers['content-type']).toBe('text/event-stream');
    expect(conn.response.headers['cache-control']).toBe('no-store, no-transform');
    expect(conn.response.headers['connection']).toBe('keep-alive');
    expect(conn.response.headers['x-accel-buffering']).toBe('no');
    expect(conn.response.headers['x-request-id']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    conn.close();
  });

  it('AC2 — single staged event arrives as one SSE frame with type/data/id', async () => {
    const built = await makeApp(ctx);
    app = built.app;
    const conn = await openSse(built.port);
    // Wait until the listener is registered on the hub.
    await waitFor(() => ctx.eventHub.listenerCount() === 1);
    ctx.eventHub.publish(SAMPLE_STAGED);
    await waitFor(() => conn.frames().length >= 1);
    const frames = conn.frames();
    expect(frames).toHaveLength(1);
    const frame = frames[0]!;
    expect(frame.event).toBe('staged');
    expect(frame.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(JSON.parse(frame.data)).toEqual(SAMPLE_STAGED);
    conn.close();
  });

  it('AC2 — batch_started + batch_finished events arrive in order', async () => {
    const built = await makeApp(ctx);
    app = built.app;
    const conn = await openSse(built.port);
    await waitFor(() => ctx.eventHub.listenerCount() === 1);
    ctx.eventHub.publish(SAMPLE_BATCH_STARTED);
    ctx.eventHub.publish(SAMPLE_BATCH_FINISHED);
    await waitFor(() => conn.frames().length >= 2);
    const frames = conn.frames();
    expect(frames[0]!.event).toBe('batch_started');
    expect(JSON.parse(frames[0]!.data)).toEqual(SAMPLE_BATCH_STARTED);
    expect(frames[1]!.event).toBe('batch_finished');
    expect(JSON.parse(frames[1]!.data)).toEqual(SAMPLE_BATCH_FINISHED);
    conn.close();
  });

  it('AC3 — heartbeat lines appear at the configured interval', async () => {
    // Override the heartbeat to 25ms so we don't wait 15s.
    const built = await makeApp(ctx, 25);
    app = built.app;
    const conn = await openSse(built.port);
    await waitFor(() => conn.hasHeartbeat(), 1_000);
    expect(conn.hasHeartbeat()).toBe(true);
    // Heartbeats are NOT delivered as events (AC16).
    expect(conn.frames()).toEqual([]);
    conn.close();
  });

  it('AC4 — client disconnect runs cleanup (hub listener unsubscribed)', async () => {
    const built = await makeApp(ctx);
    app = built.app;
    const conn = await openSse(built.port);
    await waitFor(() => ctx.eventHub.listenerCount() === 1);
    conn.close();
    await waitFor(() => ctx.eventHub.listenerCount() === 0, 1_000);
    expect(ctx.eventHub.listenerCount()).toBe(0);
    expect(activeStreamCount()).toBe(0);
  });

  it('AC5 — closeAllStreams() ends all active streams', async () => {
    const built = await makeApp(ctx);
    app = built.app;
    const conn1 = await openSse(built.port);
    const conn2 = await openSse(built.port);
    await waitFor(() => activeStreamCount() === 2);
    expect(activeStreamCount()).toBe(2);

    closeAllStreams();

    // F10 fix: dedupe by response object — both `end` and `close` may fire
    // on the same IncomingMessage, so the old counter could resolve from
    // one connection alone. Track which responses ended.
    await new Promise<void>((resolve) => {
      const ended = new Set<http.IncomingMessage>();
      const markEnded = (response: http.IncomingMessage) => () => {
        ended.add(response);
        if (ended.size === 2) resolve();
      };
      conn1.response.on('end', markEnded(conn1.response));
      conn1.response.on('close', markEnded(conn1.response));
      conn2.response.on('end', markEnded(conn2.response));
      conn2.response.on('close', markEnded(conn2.response));
    });
    expect(activeStreamCount()).toBe(0);
  });

  it('AC14 — round-trip latency from publish to frame-arrival is under 1 s', async () => {
    const built = await makeApp(ctx);
    app = built.app;
    const conn = await openSse(built.port);
    await waitFor(() => ctx.eventHub.listenerCount() === 1);
    const t0 = Date.now();
    ctx.eventHub.publish(SAMPLE_STAGED);
    await waitFor(() => conn.frames().length >= 1);
    const t1 = Date.now();
    // Spec budget: ≤ 1 s p95. Under no load this is ~20 ms; the assert is
    // a regression alarm, not a benchmark.
    expect(t1 - t0).toBeLessThan(1_000);
    conn.close();
  });

  it('AC19 — assigns a request_id and echoes it in x-request-id', async () => {
    const built = await makeApp(ctx);
    app = built.app;
    const conn = await openSse(built.port);
    expect(conn.response.headers['x-request-id']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    conn.close();
  });

  it('AC8 — route is GET-only (POST returns 404)', async () => {
    const built = await makeApp(ctx);
    app = built.app;
    const res = await built.app.inject({
      method: 'POST',
      url: '/api/staged-writes/stream',
    });
    expect(res.statusCode).toBe(404);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// AC15 — Idempotent-replay events are NOT re-broadcast on the SSE wire.
// Uses the full app + default registry so we can drive `stageOperation`
// twice with the SAME `x-request-id` header. The second call short-circuits
// in `execute.ts:138` BEFORE `eventHub.publish`, so exactly one frame must
// arrive on the wire.
// ─────────────────────────────────────────────────────────────────────────
describe('Story 7.6 AC15 — idempotent replay does not double-broadcast', () => {
  let ctx: ServerContext;
  let cleanupCtx: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtx();
    ctx = r.ctx;
    cleanupCtx = r.cleanup;
    app = await buildApp({ ctx, registry: buildDefaultRegistry() });
    await app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterEach(async () => {
    await app.close();
    await cleanupCtx();
  });

  it('staging the same request_id twice yields exactly one event: staged frame', async () => {
    const addr = app.server.address() as AddressInfo;
    const conn = await openSse(addr.port);
    await waitFor(() => ctx.eventHub.listenerCount() === 1);

    const sameRequestId = '01HX9999999999999999999991';
    const headers = {
      'content-type': 'application/json',
      'x-request-id': sameRequestId,
      'x-ai-model': 'claude-sonnet-4-7',
      'x-ai-version': '2026-04-30',
      'x-ai-prompt-template-id': 'research-v1',
    } as const;

    const first = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers,
      payload: { title: 'replay test source', source_type: 'document' },
    });
    expect(first.statusCode).toBe(200);

    // Wait for the first frame to land on the wire before replaying — the
    // assertion would otherwise be ambiguous about which event was dropped.
    await waitFor(() => conn.frames().length >= 1);

    const second = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers,
      payload: { title: 'replay test source', source_type: 'document' },
    });
    expect(second.statusCode).toBe(200);

    // Story 35.15 — a barrier instead of a 200 ms sleep: stage a different write and wait
    // for its frame. Frames arrive in order, so a frame from the replay would come first.
    const barrierId = '01HX9999999999999999999992';
    const third = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { ...headers, 'x-request-id': barrierId },
      payload: { title: 'barrier source', source_type: 'document' },
    });
    expect(third.statusCode).toBe(200);
    const stagedIds = () =>
      conn
        .frames()
        .filter((f) => f.event === 'staged')
        .map((f) => (JSON.parse(f.data) as { request_id: string }).request_id);
    // Review: wait for both frames the barrier write sends (its `staged` and its `changed`).
    await waitFor(() => stagedIds().includes(barrierId) && conn.frames().filter((f) => f.event === 'changed').length >= 2, 10_000);

    // Story 21.2: the first stage also emits one `changed` frame; the
    // replay emits neither (the barrier write adds one of each).
    const all = conn.frames();
    expect(all.filter((f) => f.event === 'changed')).toHaveLength(2);
    expect(stagedIds()).toEqual([sameRequestId, barrierId]);
    conn.close();
  });
});
