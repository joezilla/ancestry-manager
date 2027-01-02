import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  newPersonId,
  repoWriteLockWaiters,
  withRepoWriteLock,
} from '@ancestry-manager/core';
import { buildApp } from './app.js';
import { buildDefaultRegistry } from './operations/index.js';
import type { ServerContext } from './context.js';
import { makeHarness, PROV } from './mcp-tools/test-harness.js';
import { ERROR_TYPES } from './problem-details.js';
import { recoverOrphanStagingFiles } from './recovery.js';

/**
 * Story 25.2 — a write that waits too long for the repo write lock gets a
 * 503 "busy" (HTTP, with Retry-After) or a busy tool error (MCP), never a 500;
 * concurrent HTTP writes all succeed.
 */

const HUMAN_UI_HEADERS = {
  'content-type': 'application/json',
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-create-person-v1',
};

/**
 * Hold the repo write lock until `release()` (Story 35.15: was a fixed 80 or
 * 400 ms hold, which a slow run could outlast before the request under test
 * even reached the lock).
 */
function holdLock(dataRepoRoot: string): { done: Promise<void>; release: () => void } {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  return { done: withRepoWriteLock(dataRepoRoot, 'test_holder', () => held, { timeoutMs: 60_000 }), release };
}
/** Wait until a writer is queued behind the holder. */
const queued = (dataRepoRoot: string): Promise<void> =>
  vi.waitFor(() => expect(repoWriteLockWaiters(dataRepoRoot)).toBe(1), { timeout: 10_000, interval: 5 });

describe('repo write lock at the server boundary (Story 25.2)', () => {
  const prevTimeout = process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS;
  let cleanup: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (prevTimeout === undefined) delete process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS;
    else process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS = prevTimeout;
    await cleanup?.();
    cleanup = null;
  });

  async function makeApp() {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-writelock-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    const index = await IndexDatabase.open(path.join(dataRoot, '.ancestry-manager-state', 'index.db'));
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
      now: () => new Date().toISOString(),
    };
    const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
    cleanup = async () => {
      await app.close();
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    };
    return { app, ctx };
  }

  it('HTTP: a write blocked past the wait limit answers 503 busy with Retry-After', async () => {
    const { app, ctx } = await makeApp();
    process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS = '50';
    const holder = holdLock(ctx.dataRepoRoot);
    const res = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: HUMAN_UI_HEADERS,
      payload: { display_name: 'Busy, Test', living: false, direct_execute: true },
    });
    holder.release();
    await holder.done;
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    const body = res.json() as { type: string; title: string; retry_after_seconds: number };
    expect(body.type).toBe(ERROR_TYPES.busy);
    expect(body.title).toBe('Write queue busy');
    expect(body.retry_after_seconds).toBe(5);
  });

  it('HTTP: concurrent direct writes all succeed, one commit each', async () => {
    const { app } = await makeApp();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        app.inject({
          method: 'POST',
          url: '/api/create_person',
          headers: HUMAN_UI_HEADERS,
          payload: { display_name: `Concurrent, Person ${i}`, living: false, direct_execute: true },
        }),
      ),
    );
    expect(results.map((r) => r.statusCode)).toEqual(Array(8).fill(200));
  });

  it('HTTP: a route with its own catch-all (saved views) answers busy, not 500', async () => {
    const { app, ctx } = await makeApp();
    process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS = '50';
    const center = newPersonId();
    const view = { center, visible: [center], parent_choice: {}, pinned: {}, zoom: 1 };
    const holder = holdLock(ctx.dataRepoRoot);
    const res = await app.inject({ method: 'POST', url: '/api/saved_views', headers: { 'content-type': 'application/json' }, payload: { name: 'Busy view', view } });
    holder.release();
    await holder.done;
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    expect((res.json() as { type: string }).type).toBe(ERROR_TYPES.busy);
  });

  it('HTTP: end_batch blocked past the wait limit answers busy with Retry-After', async () => {
    const { app, ctx } = await makeApp();
    const agent = { 'content-type': 'application/json', 'x-ai-model': 'test-model', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'lock-test-v1' };
    const started = await app.inject({ method: 'POST', url: '/api/start_batch', headers: agent, payload: { description: 'busy end_batch' } });
    const batchId = (started.json() as { batch_id: string }).batch_id;
    process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS = '50';
    const holder = holdLock(ctx.dataRepoRoot);
    const res = await app.inject({ method: 'POST', url: '/api/end_batch', headers: agent, payload: { batch_id: batchId } });
    holder.release();
    await holder.done;
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
  });

  it('startup recovery waits for the write lock', async () => {
    const { ctx } = await makeApp();
    const order: string[] = [];
    const lock = holdLock(ctx.dataRepoRoot);
    const holder = lock.done.then(() => order.push('holder'));
    const recovery = recoverOrphanStagingFiles({ dataRepoRoot: ctx.dataRepoRoot, logger: ctx.logger }).then(() =>
      order.push('recovery'),
    );
    await queued(ctx.dataRepoRoot);
    expect(order).toEqual([]);
    lock.release();
    await Promise.all([holder, recovery]);
    expect(order).toEqual(['holder', 'recovery']);
  });

  it('a staged-payload edit waits for the write lock, then succeeds', async () => {
    const { app, ctx } = await makeApp();
    const staged = await app.inject({
      method: 'POST',
      url: '/api/create_source',
      headers: { 'content-type': 'application/json', 'x-ai-model': 'claude-opus-5-5', 'x-ai-version': '2026-12-23', 'x-ai-prompt-template-id': 'lock-test-v1' },
      payload: { image_local_path: 'attachments/img/x.jpg' },
    });
    expect(staged.statusCode).toBe(200);
    const stagedRequestId = (staged.json() as { request_id: string }).request_id;

    const order: string[] = [];
    const lock = holdLock(ctx.dataRepoRoot);
    const holder = lock.done.then(() => order.push('holder'));
    const edit = app
      .inject({
        method: 'POST',
        url: '/api/update_staged_payload',
        headers: { ...HUMAN_UI_HEADERS },
        payload: { staged_request_id: stagedRequestId, op: 'create_source', patch: { tags: ['locked'] } },
      })
      .then((r) => {
        order.push('edit');
        return r;
      });
    await queued(ctx.dataRepoRoot);
    expect(order).toEqual([]);
    lock.release();
    const [, res] = await Promise.all([holder, edit]);
    expect(res.statusCode).toBe(200);
    expect(order).toEqual(['holder', 'edit']);
  });

  it('MCP: a write blocked past the wait limit returns a busy tool error, not internal', async () => {
    const h = await makeHarness();
    cleanup = () => h.close();
    process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS = '50';
    const holder = holdLock(h.ctx.dataRepoRoot);
    const res = await h.call('create_person', { display_name: 'Busy, Agent', _provenance: PROV });
    holder.release();
    await holder.done;
    expect(res.ok).toBe(false);
    expect(res.body.type).toBe(ERROR_TYPES.busy);
    expect(res.body.status).toBe(503);
  });
});
