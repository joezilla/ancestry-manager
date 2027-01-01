import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { git, type ChangedEvent, type StagedWriteEvent } from '@ancestry-manager/core';
import { buildApp, isMainOnlyRoute } from '../app.js';
import { enableBranches } from '../context.js';
import { HTTP_PERMISSIONS } from '../auth/permissions.js';
import { batchBranchOf, noteBatchBranch } from '../operations/flush-batch.js';
import { runInBranch } from '../branch/acting-branch.js';
import { resolveHttpExposure } from '../transport/http-exposure.js';
import { McpHttpSettings } from '../settings/mcp-http-settings.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';

/** Story 29.4 — branches beside main over HTTP and MCP (both modes). */
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-branch-v1' };
type Body = Record<string, unknown>;

describe('branch routes and resolution', () => {
  let h: Harness;
  let app: FastifyInstance;
  const call = async (method: 'GET' | 'POST', url: string, payload?: Body, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, body: r.json() as Body };
  };
  const on = (branch: string) => ({ 'x-rootline-branch': branch });
  const albums = async (headers: Record<string, string> = {}) => ((await call('GET', '/api/albums', undefined, headers)).body.albums as Body[]).map((a) => a.title);
  const proposals = async (branch?: string) => ((await h.call('list_staged_writes', { status: 'proposed', ...(branch ? { branch } : {}) })).body.rows as unknown[]).length;

  beforeEach(async () => {
    h = await makeHarness();
    await git(h.ctx.dataRepoRoot, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start']);
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('creates a branch; writes and proposals on it stay there; main is untouched', async () => {
    expect((await call('GET', '/api/branches')).body).toEqual({ branches: [{ name: 'main', ahead: 0, behind: 0, open: true, title: null, purpose: null, kind: 'plain', opened_by: null, review: null, pending_proposals: 0, yours: false }] });
    const made = await call('POST', '/api/branches', { name: 'dev' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ name: 'dev', title: 'dev', kind: 'plain', opened_by: 'owner', status: 'opened' });

    // your own edit (header) and an agent's write (MCP branch arg), both on dev;
    // Story 29.5: on a branch the agent's write applies at once (nothing staged)
    const r = await app.inject({ method: 'POST', url: '/api/create_album', headers: { ...UI, ...on('dev') }, payload: { title: 'Test album', direct_execute: true } });
    expect(r.statusCode, r.body).toBe(200);
    const applied = await h.call('create_album', { title: 'Proposed album', _provenance: PROV, branch: 'dev' });
    expect(applied.body).toMatchObject({ status: 'applied', branch: 'dev' });

    expect((await albums(on('dev'))).sort()).toEqual(['Proposed album', 'Test album']);
    expect(await proposals('dev')).toBe(0);
    expect(await albums()).toEqual([]);
    expect(await proposals()).toBe(0);
    // the query parameter works too (URLs the browser loads directly)
    expect(((await call('GET', '/api/albums?branch=dev')).body.albums as Body[]).length).toBe(2);

    const list = (await call('GET', '/api/branches')).body.branches as Body[];
    expect(list.find((b) => b.name === 'dev')).toMatchObject({ ahead: 2, behind: 0, open: true });
    expect((await call('GET', '/api/health')).body).toMatchObject({ branch: 'main', open_branches: 1 });
    // main's checkout never moved
    expect((await git(h.ctx.dataRepoRoot, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
    expect((await git(h.ctx.dataRepoRoot, ['rev-list', '--count', 'main'])).trim()).toBe('1');
  });

  it('answers 404 for an unknown branch, 400 for a bad name', async () => {
    const unknown = await call('GET', '/api/albums', undefined, on('nope'));
    expect(unknown.status).toBe(404);
    expect(String(unknown.body.detail)).toMatch(/^branch_not_found/);
    expect((await call('GET', '/api/albums', undefined, on('../x'))).status).toBe(400);
    expect((await h.call('list_albums', { branch: 'nope' })).ok).toBe(false);
  });

  it('refuses bad create and discard requests', async () => {
    expect((await call('POST', '/api/branches', { name: 'main' })).status).toBe(400);
    expect((await call('POST', '/api/branches', { name: 'snap/x' })).status).toBe(400);
    expect((await call('POST', '/api/branches', { name: 'dev', force: true })).status).toBe(400);
    await call('POST', '/api/branches', { name: 'dev' });
    // Story 29.5: the same name again by the same person is the same branch (200 exists);
    // a name taken otherwise is 409.
    expect((await call('POST', '/api/branches', { name: 'dev' })).status).toBe(200);
    await git(h.ctx.dataRepoRoot, ['branch', 'taken']);
    expect((await call('POST', '/api/branches', { name: 'taken' })).status).toBe(409);
    expect((await call('POST', '/api/branches', { name: 'ai/me/x' })).status).toBe(400);
    expect((await call('POST', '/api/branches', { title: 'x', kind: 'work' })).body.code).toBe('invalid_kind');
    expect((await call('POST', '/api/branches/discard', { name: 'dev' })).status).toBe(400);
    expect((await call('POST', '/api/branches/discard', { name: 'main', reasoning: 'x' })).status).toBe(409);
    expect((await call('POST', '/api/branches/discard', { name: 'nope', reasoning: 'x' })).status).toBe(404);
  });

  it('discards a branch: its tip is kept as a tag, its folder goes', async () => {
    await call('POST', '/api/branches', { name: 'import/test' });
    await app.inject({ method: 'POST', url: '/api/create_album', headers: { ...UI, ...on('import/test') }, payload: { title: 'Gone', direct_execute: true } });
    const folder = h.ctx.branches!.folderOf('refs/heads/import/test');
    expect(existsSync(path.join(folder, 'tree'))).toBe(true);
    const d = await call('POST', '/api/branches/discard', { name: 'import/test', reasoning: 'Test run' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(String(d.body.discarded_tag)).toMatch(/^discarded\/import\/test\//);
    expect(existsSync(folder)).toBe(false);
    expect(((await call('GET', '/api/branches')).body.branches as Body[]).map((b) => b.name)).toEqual(['main']);
    expect((await call('GET', '/api/albums', undefined, on('import/test'))).status).toBe(404);
  });

  it('works in server mode (no 409 any more)', async () => {
    h.ctx.serverMode = true;
    expect((await call('GET', '/api/branches')).status).toBe(200);
    expect((await call('POST', '/api/branches', { name: 'dev' })).status).toBe(201);
  });

  it('refuses writes on a read-only context (409 read_only_ref), reads still work', async () => {
    await call('POST', '/api/branches', { name: 'frozen' });
    const bc = await h.ctx.branches!.open('frozen');
    (bc as { readOnly: boolean }).readOnly = true;
    expect((await call('GET', '/api/albums', undefined, on('frozen'))).status).toBe(200);
    const w = await app.inject({ method: 'POST', url: '/api/create_album', headers: { ...UI, ...on('frozen') }, payload: { title: 'x', direct_execute: true } });
    expect(w.statusCode).toBe(409);
    expect(w.json().detail).toMatch(/^read_only_ref/);
    const m = await h.call('create_album', { title: 'x', _provenance: PROV, branch: 'frozen' });
    expect(m.ok).toBe(false);
    expect(String(m.body.detail)).toMatch(/^read_only_ref/);
  });

  it('every MCP tool takes an optional branch, and list_branches lists them', async () => {
    const tools = (await h.client.listTools()).tools;
    for (const t of tools) expect((t.inputSchema.properties as Body).branch, t.name).toMatchObject({ type: 'string' });
    await call('POST', '/api/branches', { name: 'dev' });
    const l = await h.call('list_branches', {});
    expect(l.body).toMatchObject({ branches: [{ name: 'main' }, { name: 'dev', open: false }] });
  });

  it('a batch flushes in its own branch and refuses writes for another branch', async () => {
    await call('POST', '/api/branches', { name: 'dev' });
    const started = await h.call('start_batch', { description: 'dev batch', _provenance: PROV, branch: 'dev' });
    expect(started.ok, JSON.stringify(started.body)).toBe(true);
    const batch = String(started.body.batch_id);
    expect((await h.call('create_album', { title: 'In batch', _provenance: PROV, _batch_id: batch, branch: 'dev' })).ok).toBe(true);
    const wrong = await h.call('create_album', { title: 'Wrong', _provenance: PROV, _batch_id: batch });
    expect(wrong.ok).toBe(false);
    expect(String(wrong.body.detail)).toMatch(/^batch_branch_mismatch/);
    // end_batch from main still flushes on dev (the batch knows its branch)
    expect((await h.call('end_batch', { batch_id: batch, _provenance: PROV, branch: 'dev' })).ok).toBe(true);
    const devRoot = h.ctx.branches!.get('dev')!.root;
    expect((await git(devRoot, ['status', '--porcelain'])).trim()).toBe('');
    expect(Number((await git(devRoot, ['rev-list', '--count', 'dev'])).trim())).toBeGreaterThan(1);
    expect((await git(h.ctx.dataRepoRoot, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('live events carry the branch of the write', async () => {
    await call('POST', '/api/branches', { name: 'dev' });
    const seen: ChangedEvent[] = [];
    const off = h.ctx.eventHub.subscribe((e) => {
      if (e.type === 'changed') seen.push(e);
    });
    await app.inject({ method: 'POST', url: '/api/create_album', headers: { ...UI, ...on('dev') }, payload: { title: 'On dev', direct_execute: true } });
    await app.inject({ method: 'POST', url: '/api/create_album', headers: UI, payload: { title: 'On main', direct_execute: true } });
    off();
    expect(seen.map((e) => e.branch)).toEqual(['dev', undefined]);
  });

  it('a full pool answers 503 branch_pool_full (busy) over HTTP and MCP; a held context is never closed', async () => {
    h.ctx.branches!.closeAll();
    enableBranches(h.ctx, { maxOpen: 1 });
    await call('POST', '/api/branches', { name: 'a' });
    await call('POST', '/api/branches', { name: 'b' });
    const held = await h.ctx.branches!.acquire('a');
    const full = await call('GET', '/api/albums', undefined, on('b'));
    expect(full.status).toBe(503);
    expect(full.body).toMatchObject({ code: 'branch_pool_full', type: expect.stringMatching(/busy$/) });
    const viaMcp = await h.call('list_albums', { branch: 'b' });
    expect(viaMcp.ok).toBe(false);
    expect(String(viaMcp.body.type)).toMatch(/busy$/);
    held.release();
    expect((await call('GET', '/api/albums', undefined, on('b'))).status).toBe(200);
  });

  it('every GET route either follows the requested branch or is main-only (table over the permission list)', async () => {
    let resolved = 0;
    let mainOnly = 0;
    for (const key of Object.keys(HTTP_PERMISSIONS)) {
      const [method, pattern] = key.split(' ') as [string, string];
      if (method !== 'GET' || !pattern.startsWith('/api/') || !app.hasRoute({ method: 'GET', url: pattern })) continue;
      if (pattern === '/api/events' || pattern === '/api/staged-writes/stream') continue; // streams (main-only, never end)
      const url = pattern.replace(/:[A-Za-z_]+/g, 'X').replace('*', 'x');
      const r = await app.inject({ method: 'GET', url, headers: on('no-such-branch') });
      const detail = String((r.json() as Body | undefined)?.detail ?? '');
      if (isMainOnlyRoute(pattern)) {
        expect(detail, key).not.toMatch(/^branch_not_found/);
        mainOnly++;
      } else {
        expect(r.statusCode, key).toBe(404);
        expect(detail, key).toMatch(/^branch_not_found/);
        resolved++;
      }
    }
    expect(resolved).toBeGreaterThan(20);
    expect(mainOnly).toBeGreaterThan(3);
  });

  it('one write per area lands on the requested branch only', async () => {
    await call('POST', '/api/branches', { name: 'dev' });
    const writes: Array<[string, Body]> = [
      ['/api/create_person', { display_name: 'Brandt, Karl' }],
      ['/api/create_source', { title: 'Letter, 1912', source_type: 'letter' }],
      ['/api/create_collection', { title: 'Letters' }],
      ['/api/create_album', { title: 'Wedding 1898' }],
    ];
    for (const [url, payload] of writes) {
      const r = await app.inject({ method: 'POST', url, headers: { ...UI, ...on('dev') }, payload: { ...payload, direct_execute: true } });
      expect(r.statusCode, `${url} ${r.body}`).toBe(200);
    }
    const count = async (type: string, headers: Record<string, string> = {}) => ((await call('GET', `/api/query?type=${type}`, undefined, headers)).body.rows as unknown[]).length;
    expect(await count('person', on('dev'))).toBe(1);
    expect(await count('person')).toBe(0);
    // create_source has no direct route: on a branch it applies at once (Story 29.5), nothing staged
    expect(await count('source', on('dev'))).toBe(1);
    expect(await count('source')).toBe(0);
    expect(await proposals('dev')).toBe(0);
    expect(await proposals()).toBe(0);
    expect((await call('GET', '/api/collections', undefined, on('dev'))).body).not.toEqual((await call('GET', '/api/collections')).body);
    expect(await albums(on('dev'))).toEqual(['Wedding 1898']);
    expect(await albums()).toEqual([]);
  });

  it('branch names outside Latin-1 and with % work through the (encoded) header and the query', async () => {
    for (const name of ['import/żółw', '100%-sure']) {
      expect((await call('POST', '/api/branches', { name })).status, name).toBe(201);
      expect((await call('GET', '/api/albums', undefined, { 'x-rootline-branch': encodeURIComponent(name) })).status, name).toBe(200);
      expect((await call('GET', `/api/albums?branch=${encodeURIComponent(name)}`)).status, name).toBe(200);
      expect((await h.call('list_albums', { branch: name })).ok, name).toBe(true);
    }
  });

  it('discard refuses a branch with an open batch (409 branch_busy), then works after end_batch', async () => {
    await call('POST', '/api/branches', { name: 'dev' });
    const started = await h.call('start_batch', { description: 'dev batch', _provenance: PROV, branch: 'dev' });
    const batch = String(started.body.batch_id);
    const busy = await call('POST', '/api/branches/discard', { name: 'dev', reasoning: 'test' });
    expect(busy.status).toBe(409);
    expect(busy.body.code).toBe('branch_busy');
    expect((await git(h.ctx.dataRepoRoot, ['branch', '--list', 'dev'])).trim()).not.toBe('');
    await h.call('end_batch', { batch_id: batch, _provenance: PROV, branch: 'dev' });
    expect((await call('POST', '/api/branches/discard', { name: 'dev', reasoning: 'test' })).status).toBe(200);
  });

  it('which branch a batch is on survives a restart (saved in main’s state folder)', async () => {
    await call('POST', '/api/branches', { name: 'dev' });
    const bc = await h.ctx.branches!.open('dev');
    runInBranch(bc, () => noteBatchBranch(h.ctx, 'B-TEST'));
    const restarted = { ...h.ctx, main: h.ctx.main } as typeof h.ctx; // a new context object: nothing cached in memory
    Object.defineProperty(restarted, 'main', { value: h.ctx.main });
    expect(batchBranchOf(restarted, 'B-TEST')).toBe('dev');
  });

  it('an extraction job runs on the branch it was queued on and holds that branch open meanwhile', async () => {
    await call('POST', '/api/branches', { name: 'dev' });
    const bc = await h.ctx.branches!.open('dev');
    const { ExtractionQueue } = await import('../attachments/extraction-queue.js');
    const queue = new ExtractionQueue(h.ctx);
    const seen: Array<{ root: string; close: string }> = [];
    (queue as unknown as { processOne: () => Promise<string> }).processOne = async () => {
      seen.push({ root: h.ctx.dataRepoRoot, close: await h.ctx.branches!.close('dev') });
      return 'skipped';
    };
    runInBranch(bc, () => queue.enqueue('AT-01AAAAAAAAAAAAAAAAAAAAAAAA'));
    queue.enqueue('AT-01BBBBBBBBBBBBBBBBBBBBBBBB');
    await queue.drain();
    expect(seen).toEqual([
      { root: bc.root, close: 'busy' },
      { root: h.ctx.main!.root, close: 'closed' },
    ]);
  });

  it('proposal and batch events carry the branch too', async () => {
    await call('POST', '/api/branches', { name: 'dev' });
    const seen: StagedWriteEvent[] = [];
    const off = h.ctx.eventHub.subscribe((e) => {
      if (e.type !== 'changed') seen.push(e);
    });
    const started = await h.call('start_batch', { description: 'b', _provenance: PROV, branch: 'dev' });
    await h.call('create_album', { title: 'x', _provenance: PROV, _batch_id: String(started.body.batch_id), branch: 'dev' });
    await h.call('end_batch', { batch_id: String(started.body.batch_id), _provenance: PROV, branch: 'dev' });
    await h.call('create_album', { title: 'y', _provenance: PROV });
    off();
    // Story 29.5: the write on dev applies (a `changed` event, not `staged`).
    expect(seen.map((e) => `${e.type}:${e.branch ?? 'main'}`)).toEqual(['batch_started:dev', 'batch_finished:dev', 'staged:main']);
  });

  it('MCP over HTTP takes the branch from X-Rootline-Branch when a tool call gives none', async () => {
    await call('POST', '/api/branches', { name: 'dev' });
    await app.inject({ method: 'POST', url: '/api/create_album', headers: { ...UI, ...on('dev') }, payload: { title: 'Dev album', direct_execute: true } });
    const exposure = resolveHttpExposure({});
    const mcpSettings = await McpHttpSettings.load({ dataRepoRoot: h.ctx.main!.root, exposure, port: 3000, now: h.ctx.now });
    const httpApp = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry(), exposure, mcpSettings });
    try {
      const headers = { host: '127.0.0.1:3000', 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
      await httpApp.inject({ method: 'PUT', url: '/api/settings/mcp', headers, payload: { enabled: true } });
      const callTool = async (extra: Record<string, string>) => {
        const r = await httpApp.inject({ method: 'POST', url: '/mcp', headers: { ...headers, ...extra }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_albums', arguments: {} } } });
        return r.body;
      };
      expect(await callTool(on('dev'))).toContain('Dev album');
      expect(await callTool({})).not.toContain('Dev album');
    } finally {
      await httpApp.close();
    }
  });
});

