import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gitInit } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildServerContext, type ServerContext } from '../context.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { HTTP_PERMISSIONS } from '../auth/permissions.js';

/** Story 28.5 — /api/server/sync routes. */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

async function makeApp(extra: Partial<ServerContext> = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-sync-routes-'));
  await gitInit(dir);
  const ctx = await buildServerContext({ dataRepoRoot: dir, useInMemoryIndex: true, blobStoreConfig: null, port: 0, logger: pino({ level: 'silent' }) });
  Object.assign(ctx, extra);
  const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  cleanups.push(async () => {
    await app.close();
    ctx.index.close();
    await rm(dir, { recursive: true, force: true });
  });
  return app;
}

describe('/api/server/sync', () => {
  it('needs the settings capability (owner)', () => {
    expect(HTTP_PERMISSIONS['GET /api/server/sync']).toBe('settings');
    expect(HTTP_PERMISSIONS['POST /api/server/sync']).toBe('settings');
    expect(HTTP_PERMISSIONS['POST /api/server/sync/resume']).toBe('settings');
  });

  it('local mode: 404 not-server-mode', async () => {
    const app = await makeApp();
    for (const [method, url] of [['GET', '/api/server/sync'], ['POST', '/api/server/sync'], ['POST', '/api/server/sync/resume']] as const) {
      const res = await app.inject({ method, url });
      expect(res.statusCode).toBe(404);
      expect(res.json().detail).toMatch(/not-server-mode/);
    }
  });

  it('server mode: status, run now (409 while running), resume', async () => {
    let running = false;
    const fake = {
      getStatus: () => ({ state: 'ok', ahead: 0, behind: 0 }),
      isRunning: () => running,
      runNow: vi.fn(async () => ({})),
      resume: vi.fn(async () => ({})),
    };
    const app = await makeApp({ gitSync: fake as never });
    expect((await app.inject({ method: 'GET', url: '/api/server/sync' })).json()).toMatchObject({ state: 'ok' });
    expect((await app.inject({ method: 'POST', url: '/api/server/sync' })).statusCode).toBe(202);
    expect(fake.runNow).toHaveBeenCalledTimes(1);
    running = true;
    expect((await app.inject({ method: 'POST', url: '/api/server/sync' })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/api/server/sync/resume' })).statusCode).toBe(202);
    expect(fake.resume).toHaveBeenCalledTimes(1);
    // Never in the public health body.
    expect(JSON.stringify((await app.inject({ method: 'GET', url: '/api/health' })).json())).not.toMatch(/ahead|behind|sync/);
  });
});
