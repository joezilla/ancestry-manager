import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  setPerfEnabledForTests,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import type { PerfSnapshot } from '../perf/aggregator.js';

/**
 * Story 25.1 AC 6 — /api/perf_stats and /api/perf_reset: 404 when perf mode
 * is off, 403 to non-loopback clients, real data from a real write when on.
 */

const HUMAN_UI_HEADERS = {
  'content-type': 'application/json',
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-create-person-v1',
};

async function makeApp(perf: boolean): Promise<{ app: FastifyInstance; cleanup: () => Promise<void> }> {
  setPerfEnabledForTests(perf);
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-perf-route-'));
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
  return {
    app,
    cleanup: async () => {
      await app.close();
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

describe('perf stats routes (Story 25.1)', () => {
  let cleanup: (() => Promise<void>) | null = null;

  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
    setPerfEnabledForTests(undefined);
  });

  it('answers 404 Problem Details when perf mode is off', async () => {
    const r = await makeApp(false);
    cleanup = r.cleanup;
    const res = await r.app.inject({ method: 'GET', url: '/api/perf_stats' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const reset = await r.app.inject({ method: 'POST', url: '/api/perf_reset' });
    expect(reset.statusCode).toBe(404);
  });

  it('answers 403 to non-loopback clients', async () => {
    const r = await makeApp(true);
    cleanup = r.cleanup;
    const res = await r.app.inject({ method: 'GET', url: '/api/perf_stats', remoteAddress: '192.168.1.20' });
    expect(res.statusCode).toBe(403);
    expect((res.json() as { type: string }).type).toContain('forbidden');
  });

  it('reports tx, git and sql timings and a live event for a real write, then resets', async () => {
    const r = await makeApp(true);
    cleanup = r.cleanup;
    const write = await r.app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: HUMAN_UI_HEADERS,
      payload: { display_name: 'Perf, Test', living: false, direct_execute: true },
    });
    expect(write.statusCode, write.body).toBe(200);

    const res = await r.app.inject({ method: 'GET', url: '/api/perf_stats' });
    expect(res.statusCode).toBe(200);
    const snap = res.json() as PerfSnapshot;
    for (const name of ['tx.total', 'tx.index', 'tx.git', 'git.add', 'git.commit']) {
      expect(snap.spans[name]?.count, name).toBeGreaterThanOrEqual(1);
    }
    expect(Object.keys(snap.sql).length).toBeGreaterThan(0);
    expect(snap.counters['live.changed_events']).toBeGreaterThanOrEqual(1);
    expect(snap.loop).toHaveProperty('elu');
    // Privacy: no entity content in the stats.
    expect(JSON.stringify(snap)).not.toContain('Perf, Test');

    // A cross-site "simple" POST (no JSON content type) is refused.
    const plain = await r.app.inject({ method: 'POST', url: '/api/perf_reset', headers: { 'content-type': 'text/plain' }, payload: 'x' });
    expect(plain.statusCode).toBe(415);
    const reset = await r.app.inject({ method: 'POST', url: '/api/perf_reset', headers: { 'content-type': 'application/json' }, payload: {} });
    expect(reset.statusCode).toBe(200);
    const after = (await r.app.inject({ method: 'GET', url: '/api/perf_stats' })).json() as PerfSnapshot;
    expect(after.spans['tx.total']).toBeUndefined();
    expect(after.counters).toEqual({});
  });
});
