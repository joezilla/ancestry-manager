/**
 * Story 35.1 — the local-mode Host/Origin guard through buildApp (architecture
 * review 2027-01-01, I-1): DNS rebinding, cross-site requests and the
 * multipart upload CSRF are refused; the web app, the Vite dev proxy, Node MCP
 * clients and the opt-in names keep working; auth mode is untouched.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import FormData from 'form-data';
import type { FastifyInstance } from 'fastify';
import { createLocalBlobStore, type BlobStore } from '@ancestry-manager/core';
import { buildApp } from './app.js';
import { buildDefaultRegistry } from './operations/index.js';
import { makeHarness, type Harness } from './mcp-tools/test-harness.js';
import { ERROR_TYPES } from './problem-details.js';
import { resolveHttpExposure } from './transport/http-exposure.js';
import { McpHttpSettings } from './settings/mcp-http-settings.js';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const RPC = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
const MCP_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

describe('local-mode Host/Origin guard (Story 35.1)', () => {
  let h: Harness;
  let app: FastifyInstance | null = null;
  let blobDir: string;
  let store: BlobStore;

  beforeEach(async () => {
    blobDir = await mkdtemp(path.join(tmpdir(), 'ancestry-origin-guard-'));
    store = await createLocalBlobStore({ dir: blobDir });
    h = await makeHarness({ blobStore: store });
  });
  afterEach(async () => {
    await app?.close();
    app = null;
    await h.close();
    await rm(blobDir, { recursive: true, force: true });
  });

  async function build(env?: Record<string, string>): Promise<FastifyInstance> {
    if (!env) {
      app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
      return app;
    }
    const exposure = resolveHttpExposure(env);
    const mcpSettings = await McpHttpSettings.load({ dataRepoRoot: h.ctx.dataRepoRoot, exposure, port: 0 });
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry(), exposure, mcpSettings });
    return app;
  }
  const forbidden = (res: { statusCode: number; json: () => unknown }, why: string) => {
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ type: ERROR_TYPES.forbidden, detail: expect.stringContaining(why) });
  };

  it('DNS rebinding: a foreign Host is refused on the API and the web app', async () => {
    const a = await build();
    forbidden(await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'evil.example:3000' } }), 'not addressed to this machine');
    forbidden(await a.inject({ method: 'POST', url: '/api/query', headers: { host: 'evil.example', 'content-type': 'application/json' }, payload: { type: 'person' } }), 'not addressed');
    forbidden(await a.inject({ method: 'GET', url: '/people', headers: { host: 'rebind.attacker.test:3000' } }), 'not addressed');
    forbidden(await a.inject({ method: 'GET', url: '/assets/index.js', headers: { host: 'evil.example' } }), 'not addressed');
  });

  it('a cross-site multipart upload without a preflight is refused and stores nothing', async () => {
    const a = await build();
    const form = new FormData();
    form.append('file', PNG, { filename: 'scan.png', contentType: 'image/png' });
    const res = await a.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: form.getBuffer(),
      headers: { ...form.getHeaders(), host: 'localhost:3000', origin: 'http://evil.example', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' },
    });
    forbidden(res, 'another site');
    expect(await store.has(sha(PNG))).toBe(false);
    // Same upload with only a foreign Origin (older browsers send no Sec-Fetch-*), and a sandboxed-iframe null Origin.
    for (const origin of ['http://evil.example', 'null']) {
      const again = await a.inject({ method: 'POST', url: '/api/upload_attachment', payload: form.getBuffer(), headers: { ...form.getHeaders(), host: 'localhost:3000', origin } });
      forbidden(again, 'another origin');
    }
    expect(await store.has(sha(PNG))).toBe(false);
    // The app's own page uploads fine.
    const own = await a.inject({ method: 'POST', url: '/api/upload_attachment', payload: form.getBuffer(), headers: { ...form.getHeaders(), host: 'localhost:3000', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' } });
    expect(own.statusCode, own.body).toBe(200);
    expect(await store.has(sha(PNG))).toBe(true);
  });

  it('a foreign Origin or Sec-Fetch-Site cross-site is refused on JSON writes and reads', async () => {
    const a = await build();
    forbidden(await a.inject({ method: 'POST', url: '/api/create_todo', headers: { host: 'localhost:3000', origin: 'https://evil.example', 'content-type': 'application/json' }, payload: {} }), 'another origin');
    forbidden(await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' } }), 'another site');
  });

  it('a link into the app from another site still opens the page', async () => {
    const a = await build();
    const res = await a.inject({ method: 'GET', url: '/people', headers: { host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } });
    expect(res.statusCode).not.toBe(403);
  });

  it('the web app on localhost, 127.0.0.1 and [::1], and the Vite dev proxy, keep working', async () => {
    const a = await build();
    const cases: Record<string, string>[] = [
      { host: 'localhost:3000' },
      { host: 'localhost:3000', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' },
      { host: '127.0.0.1:3997', origin: 'http://127.0.0.1:3997', 'sec-fetch-site': 'same-origin' },
      { host: '[::1]:3000', 'sec-fetch-site': 'none' },
      // Vite on 5173 proxies /api with changeOrigin: false.
      { host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' },
    ];
    for (const headers of cases) {
      const res = await a.inject({ method: 'GET', url: '/api/health', headers });
      expect(res.statusCode, JSON.stringify(headers)).toBe(200);
    }
  });

  it('MCP_ALLOWED_HOSTS opts other names of this machine in', async () => {
    const a = await build({ MCP_ALLOWED_HOSTS: 'mybox.tailnet.test' });
    expect((await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'mybox.tailnet.test', origin: 'https://mybox.tailnet.test' } })).statusCode).toBe(200);
    forbidden(await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'other.tailnet.test' } }), 'not addressed');
  });

  it('/mcp: Node clients (no Origin) work; a foreign Host still gets the MCP route’s own answer; a foreign Origin is refused', async () => {
    const a = await build({ MCP_TRANSPORT: 'streamable-http' });
    // What Node fetch (Claude Code, mcp-remote) sends: no Origin, no Sec-Fetch-Site.
    const node = await a.inject({ method: 'POST', url: '/mcp', headers: { ...MCP_HEADERS, host: '127.0.0.1:3000', 'sec-fetch-mode': 'cors', 'user-agent': 'node' }, payload: RPC });
    expect(node.statusCode, node.body).toBe(200);
    const nullOrigin = await a.inject({ method: 'POST', url: '/mcp', headers: { ...MCP_HEADERS, host: 'localhost:3000', origin: 'null' }, payload: RPC });
    expect(nullOrigin.statusCode, nullOrigin.body).toBe(200);
    // Host is left to McpHttpSettings.authorize: JSON-RPC 403, not the guard's problem+json.
    const rebound = await a.inject({ method: 'POST', url: '/mcp', headers: { ...MCP_HEADERS, host: 'evil.example' }, payload: RPC });
    expect(rebound.statusCode).toBe(403);
    expect(rebound.json()).toHaveProperty('jsonrpc', '2.0');
    forbidden(await a.inject({ method: 'POST', url: '/mcp', headers: { ...MCP_HEADERS, host: 'localhost:3000', origin: 'http://evil.example' }, payload: RPC }), 'another origin');
    forbidden(await a.inject({ method: 'POST', url: '/mcp', headers: { ...MCP_HEADERS, host: 'localhost:3000', 'sec-fetch-site': 'cross-site' }, payload: RPC }), 'another site');
  });

  it('/mcp on a network bind: a LAN client with the token reaches it by the LAN name', async () => {
    const token = 'lan-token-0123456789abcdef0123456789abcdef';
    const a = await build({ MCP_TRANSPORT: 'streamable-http', HOST: '0.0.0.0', MCP_HTTP_TOKEN: token });
    const res = await a.inject({ method: 'POST', url: '/mcp', remoteAddress: '192.168.1.20', headers: { ...MCP_HEADERS, host: '192.168.1.5:3000', authorization: `Bearer ${token}` }, payload: RPC });
    expect(res.statusCode, res.body).toBe(200);
    // The API stays local-only there, as before.
    expect((await a.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.168.1.20', headers: { host: '192.168.1.5:3000' } })).statusCode).toBe(403);
  });
});
