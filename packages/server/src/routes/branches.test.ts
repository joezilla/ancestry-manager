import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { git } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';

/** Story 31.2 — Settings → Working branch over HTTP (local mode only). */
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-branch-v1' };
type Body = Record<string, unknown>;

describe('working branch routes', () => {
  let h: Harness;
  let app: FastifyInstance;
  const call = async (method: 'GET' | 'POST', url: string, payload?: Body) => {
    const r = await app.inject({ method, url, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, body: r.json() as Body };
  };
  const albums = async () => ((await call('GET', '/api/albums')).body.albums as Body[]).map((a) => a.title);
  const proposals = async () => ((await h.call('list_staged_writes', { status: 'proposed' })).body.rows as unknown[]).length;

  beforeEach(async () => {
    h = await makeHarness();
    // the data repo needs a first commit on main
    await git(h.ctx.dataRepoRoot, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start']);
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('creates dev from main; writes and proposals on dev stay there; reset brings dev back to main', async () => {
    expect((await call('GET', '/api/branches')).body).toMatchObject({ current: 'main', branches: [{ name: 'main' }] });
    expect((await call('GET', '/api/health')).body.branch).toBe('main');

    const made = await call('POST', '/api/branches/switch', { branch: 'dev', create: true });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(made.body.current).toBe('dev');
    expect((await call('GET', '/api/health')).body.branch).toBe('dev');

    // your own edit and an agent's proposal, both on dev
    const r = await app.inject({ method: 'POST', url: '/api/create_album', headers: UI, payload: { title: 'Test album', direct_execute: true } });
    expect(r.statusCode, r.body).toBe(200);
    expect((await h.call('create_album', { title: 'Proposed album', _provenance: PROV })).ok).toBe(true);
    expect(await albums()).toEqual(['Test album']);
    expect(await proposals()).toBe(1);
    expect(((await call('GET', '/api/branches')).body.branches as Body[]).find((b) => b.name === 'dev')).toMatchObject({ ahead: 2, behind: 0 });

    await call('POST', '/api/branches/switch', { branch: 'main' });
    expect(await albums()).toEqual([]);
    expect(await proposals()).toBe(0);

    await call('POST', '/api/branches/switch', { branch: 'dev' });
    expect(await albums()).toEqual(['Test album']);
    expect(await proposals()).toBe(1);

    const reset = await call('POST', '/api/branches/reset', { branch: 'dev' });
    expect(reset.status, JSON.stringify(reset.body)).toBe(200);
    expect(reset.body).toMatchObject({ current: 'dev' });
    expect(String(reset.body.discarded_ref)).toMatch(/^refs\/discarded\/dev\//);
    expect(await albums()).toEqual([]);
    expect(await proposals()).toBe(0);
  });

  it('refuses bad requests with clear messages', async () => {
    expect((await call('POST', '/api/branches/reset', { branch: 'main' })).body.detail).toMatch(/never reset/);
    expect((await call('POST', '/api/branches/switch', { branch: 'nope' })).status).toBe(404);
    expect((await call('POST', '/api/branches/switch', { branch: '../x', create: true })).status).toBe(400);
    expect((await call('POST', '/api/branches/switch', { branch: 'dev', create: 'yes' })).status).toBe(400);
    expect((await call('POST', '/api/branches/switch', { branch: 'dev', force: true })).status).toBe(400);
  });

  it('server mode keeps working on main (409)', async () => {
    h.ctx.serverMode = true;
    expect((await call('GET', '/api/branches')).status).toBe(409);
    expect((await call('POST', '/api/branches/switch', { branch: 'dev', create: true })).status).toBe(409);
  });
});
