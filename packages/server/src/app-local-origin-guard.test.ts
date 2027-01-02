/**
 * Story 35.1 — the local-mode Host/Origin guard through buildApp (architecture
 * review 2027-01-01, I-1): DNS rebinding, cross-site requests and the
 * multipart upload CSRF are refused; the web app, the Vite dev proxy, Node MCP
 * clients and the opt-in names keep working; auth mode is untouched.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FormData from 'form-data';
import type { FastifyInstance } from 'fastify';
import { createLocalBlobStore, type BlobStore } from '@otlet/core';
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

  it('a link into the app from another site still opens the page (review: and the page is served, not just "not 403")', async () => {
    const dist = path.join(blobDir, 'dist');
    await mkdir(dist, { recursive: true });
    await writeFile(path.join(dist, 'index.html'), '<!doctype html><title>spa-fixture</title>', 'utf8');
    process.env.STATIC_SPA_ROOT = dist;
    try {
      const a = await build();
      const res = await a.inject({ method: 'GET', url: '/people', headers: { host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('spa-fixture');
      // Review P2: the same page in another site's frame is refused, and every answer forbids framing by others.
      forbidden(await a.inject({ method: 'GET', url: '/review', headers: { host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' } }), 'another site');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['content-security-policy']).toBe("frame-ancestors 'self'");
      const api = await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'localhost:3000' } });
      expect(api.headers['x-frame-options']).toBe('SAMEORIGIN');
      // Review P3: an encoded /api path is the API, not a page.
      forbidden(await a.inject({ method: 'GET', url: '/%61pi/health', headers: { host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } }), 'another site');
    } finally {
      delete process.env.STATIC_SPA_ROOT;
    }
  });

  it('the web app on localhost, 127.0.0.1 and [::1], and the Vite dev proxy, keep working', async () => {
    const a = await build();
    const cases: Record<string, string>[] = [
      { host: 'localhost:3000' },
      { host: 'localhost:3000', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' },
      { host: '127.0.0.1:3997', origin: 'http://127.0.0.1:3997', 'sec-fetch-site': 'same-origin' },
      { host: '[::1]:3000', 'sec-fetch-site': 'none' },
      { host: '[::1]:3000', origin: 'http://[::1]:3000', 'sec-fetch-site': 'same-origin' },
      { host: '127.0.0.1:3000' },
      // Review P6: any loopback literal (HOST=127.0.0.2).
      { host: '127.0.0.2:3000', origin: 'http://127.0.0.2:3000', 'sec-fetch-site': 'same-origin' },
      // Vite on 5173 proxies /api with changeOrigin: false.
      { host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' },
    ];
    for (const headers of cases) {
      const res = await a.inject({ method: 'GET', url: '/api/health', headers });
      expect(res.statusCode, JSON.stringify(headers)).toBe(200);
    }
  });

  it('MCP_ALLOWED_HOSTS opts other names of this machine in; localhost keeps working (review P5)', async () => {
    const a = await build({ MCP_ALLOWED_HOSTS: 'mybox.local' });
    expect((await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'mybox.local', origin: 'https://mybox.local' } })).statusCode).toBe(200);
    forbidden(await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'other.local' } }), 'not addressed');
    for (const host of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000']) {
      expect((await a.inject({ method: 'GET', url: '/api/health', headers: { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' } })).statusCode, host).toBe(200);
    }
  });

  it('review P1: a page served by another program on this machine (another port) can’t upload or write', async () => {
    const a = await build();
    const form = new FormData();
    form.append('file', PNG, { filename: 'scan.png', contentType: 'image/png' });
    const res = await a.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: form.getBuffer(),
      headers: { ...form.getHeaders(), host: 'localhost:3000', origin: 'http://localhost:8888', 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' },
    });
    forbidden(res, 'another site');
    const noMeta = await a.inject({ method: 'POST', url: '/api/upload_attachment', payload: form.getBuffer(), headers: { ...form.getHeaders(), host: 'localhost:3000', origin: 'http://localhost:8888' } });
    forbidden(noMeta, 'another origin');
    expect(await store.has(sha(PNG))).toBe(false);
  });

  it('review P4: a local proxy or tunnel can’t hand the unauthenticated app to other devices', async () => {
    const a = await build({ MCP_ALLOWED_HOSTS: 'mybox.tailnet.test', MCP_TRANSPORT: 'streamable-http' });
    forbidden(await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'mybox.tailnet.test', 'x-forwarded-for': '100.64.0.9' } }), 'forwarded through a proxy');
    forbidden(await a.inject({ method: 'GET', url: '/people', headers: { host: 'localhost:3000', forwarded: 'for=203.0.113.9' } }), 'forwarded through a proxy');
    // /mcp keeps its own rule (token, or Host without one).
    const mcp = await a.inject({ method: 'POST', url: '/mcp', headers: { ...MCP_HEADERS, host: 'localhost:3000', 'x-forwarded-for': '127.0.0.1' }, payload: RPC });
    expect(mcp.statusCode, mcp.body).toBe(200);
  });

  it('review P7: the refusal says how to reach the app, and does not point at a port-less URL', async () => {
    const a = await build();
    const res = await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'evil.example' } });
    const detail = (res.json() as { detail: string }).detail;
    expect(detail).toContain('localhost or 127.0.0.1');
    expect(detail).toContain('MCP_ALLOWED_HOSTS');
    expect(detail).not.toContain('http://localhost (');
  });

  it('/mcp: Node clients (no Origin) work; a foreign Host still gets the MCP route’s own answer; a foreign Origin is refused', async () => {
    const a = await build({ MCP_TRANSPORT: 'streamable-http' });
    // What Node fetch (Claude Code, mcp-remote) sends: no Origin, no Sec-Fetch-Site.
    const node = await a.inject({ method: 'POST', url: '/mcp', headers: { ...MCP_HEADERS, host: '127.0.0.1:3000', 'sec-fetch-mode': 'cors', 'user-agent': 'node' }, payload: RPC });
    expect(node.statusCode, node.body).toBe(200);
    const nullOrigin = await a.inject({ method: 'POST', url: '/mcp', headers: { ...MCP_HEADERS, host: 'localhost:3000', origin: 'null' }, payload: RPC });
    expect(nullOrigin.statusCode, nullOrigin.body).toBe(200);
    // Review P9: a sandboxed frame's simple text/plain POST with a JSON-RPC body is refused by the guard itself.
    forbidden(await a.inject({ method: 'POST', url: '/mcp', headers: { accept: MCP_HEADERS.accept, 'content-type': 'text/plain', host: 'localhost:3000', origin: 'null' }, payload: JSON.stringify(RPC) }), 'another origin');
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
    // Review P5: and the owner on this machine still reaches it by localhost.
    expect((await a.inject({ method: 'GET', url: '/api/health', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' } })).statusCode).toBe(200);
  });

  // An MCP client's Connect looks for OAuth metadata and then for /authorize, /token and
  // /register. Otlet has none: every mode answers a JSON 404 there, never the web app, a
  // 403 or a login problem (a non-404 reads as a broken or different sign-in).
  describe('OAuth discovery paths answer a JSON 404 in local mode', () => {
    const PROBES: Array<[string, string]> = [
      ['GET', '/.well-known/oauth-protected-resource'],
      ['GET', '/.well-known/oauth-protected-resource/mcp'],
      ['GET', '/.well-known/oauth-authorization-server'],
      ['GET', '/.well-known/openid-configuration'],
      ['GET', '/mcp/.well-known/oauth-protected-resource'],
      ['GET', '/mcp/.well-known/openid-configuration'],
      ['GET', '/mcp/'],
      ['POST', '/mcp/'],
      ['GET', '//.well-known/openid-configuration'],
      ['GET', '/authorize?response_type=code'],
      ['POST', '/token'],
      ['POST', '/register'],
    ];
    let spa: string;
    beforeEach(async () => {
      spa = await mkdtemp(path.join(tmpdir(), 'otlet-guard-spa-'));
      await writeFile(path.join(spa, 'index.html'), '<!doctype html><title>spa</title>');
      vi.stubEnv('STATIC_SPA_ROOT', spa);
      vi.stubEnv('STATIC_SPA_DISABLED', '');
      vi.stubEnv('NODE_ENV', 'test');
    });
    afterEach(async () => {
      vi.unstubAllEnvs();
      await rm(spa, { recursive: true, force: true });
    });
    const notFound = (res: { statusCode: number; headers: Record<string, unknown>; json: () => unknown }, what: string) => {
      expect(res.statusCode, what).toBe(404);
      expect(String(res.headers['content-type']), what).toContain('application/problem+json');
      expect(res.json(), what).toMatchObject({ type: ERROR_TYPES.not_found, detail: expect.stringContaining('no OAuth'), error: 'invalid_request' });
    };

    it('on a loopback bind', async () => {
      const a = await build({ MCP_TRANSPORT: 'streamable-http' });
      for (const [method, url] of PROBES) {
        const body = method === 'POST' ? { headers: { ...MCP_HEADERS, host: '127.0.0.1:3000' }, payload: { client_name: 'x' } } : { headers: { host: 'localhost:3000' } };
        notFound(await a.inject({ method: method as 'GET', url, ...body }), `${method} ${url}`);
      }
      // The web app and /mcp itself are unchanged.
      expect((await a.inject({ method: 'GET', url: '/people', headers: { host: 'localhost:3000' } })).headers['content-type']).toContain('text/html');
      expect((await a.inject({ method: 'POST', url: '/mcp', headers: { ...MCP_HEADERS, host: '127.0.0.1:3000' }, payload: RPC })).statusCode).toBe(200);
    });

    it('on a network bind, from another machine and from this one; nothing else opens up', async () => {
      const token = 'lan-token-0123456789abcdef0123456789abcdef';
      const a = await build({ MCP_TRANSPORT: 'streamable-http', HOST: '0.0.0.0', MCP_HTTP_TOKEN: token });
      for (const remoteAddress of ['192.168.1.20', '127.0.0.1']) {
        for (const [method, url] of PROBES) {
          const res = await a.inject({ method: method as 'GET', url, remoteAddress, headers: { ...MCP_HEADERS, host: '192.168.1.5:3000' }, ...(method === 'POST' ? { payload: { client_name: 'x' } } : {}) });
          notFound(res, `${remoteAddress} ${method} ${url}`);
        }
      }
      // From another machine the web app and the API stay refused.
      for (const url of ['/people', '/api/health', '/.well-known-ish', '/mcpx']) {
        expect((await a.inject({ method: 'GET', url, remoteAddress: '192.168.1.20', headers: { host: '192.168.1.5:3000' } })).statusCode, url).toBe(403);
      }
    });
  });
});
