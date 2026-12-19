import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import type { FastifyInstance } from 'fastify';
import { BatchCommitBuffer, IndexDatabase, SchemaValidator, StagedWritesEventHub, initializeDataRepo } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { resolveHttpExposure } from '../transport/http-exposure.js';
import { McpHttpSettings } from '../settings/mcp-http-settings.js';

const LOCAL = { host: '127.0.0.1:3000' };
const JSON_LOCAL = { ...LOCAL, 'content-type': 'application/json' };

describe('/api/settings/mcp', () => {
  let app: FastifyInstance;
  let ctx: ServerContext;
  let root: string;

  async function build(env: Record<string, string> = {}) {
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: root,
      index: await IndexDatabase.openInMemory(),
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      logger: pino({ level: 'silent' }),
      port: 3000,
      now: () => '2026-12-19T12:00:00.000Z',
    };
    const exposure = resolveHttpExposure(env);
    const mcpSettings = await McpHttpSettings.load({ dataRepoRoot: root, exposure, port: 3000, now: ctx.now });
    app = await buildApp({ ctx, registry: buildDefaultRegistry(), exposure, mcpSettings });
  }
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-settings-mcp-'));
    await initializeDataRepo(root);
  });
  afterEach(async () => {
    await app.close();
    ctx.index.close();
    await rm(root, { recursive: true, force: true });
  });

  it('reports status, switches the endpoint on, and /mcp follows immediately', async () => {
    await build();
    const s = (await app.inject({ method: 'GET', url: '/api/settings/mcp', headers: LOCAL })).json();
    expect(s).toMatchObject({ http: { enabled: false, path: '/mcp', port: 3000 }, token: { configured: false } });
    const on = await app.inject({ method: 'PUT', url: '/api/settings/mcp', headers: JSON_LOCAL, payload: { enabled: true } });
    expect(on.statusCode).toBe(200);
    expect(on.json().http.enabled).toBe(true);
    const mcp = await app.inject({ method: 'POST', url: '/mcp', headers: LOCAL, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(mcp.statusCode).not.toBe(404);
  });

  it('generates a token once (no-store) and then requires it on /mcp; DELETE removes it', async () => {
    await build();
    await app.inject({ method: 'PUT', url: '/api/settings/mcp', headers: JSON_LOCAL, payload: { enabled: true } });
    const gen = await app.inject({ method: 'POST', url: '/api/settings/mcp/token', headers: JSON_LOCAL, payload: {} });
    expect(gen.statusCode).toBe(200);
    expect(gen.headers['cache-control']).toBe('no-store');
    const { token, status } = gen.json() as { token: string; status: { token: { hint: string; source: string } } };
    expect(status.token).toMatchObject({ source: 'settings', hint: token.slice(-4) });
    // never shown again
    expect(JSON.stringify((await app.inject({ method: 'GET', url: '/api/settings/mcp', headers: LOCAL })).json())).not.toContain(token);
    expect((await app.inject({ method: 'POST', url: '/mcp', headers: LOCAL, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).statusCode).toBe(401);
    const del = await app.inject({ method: 'DELETE', url: '/api/settings/mcp/token', headers: LOCAL });
    expect(del.json().token.configured).toBe(false);
  });

  it('rejects non-JSON bodies (no cross-site form or text/plain request can flip the switch)', async () => {
    await build();
    const r = await app.inject({ method: 'PUT', url: '/api/settings/mcp', headers: { ...LOCAL, 'content-type': 'text/plain' }, payload: '{"enabled":true}' });
    expect(r.statusCode).toBe(415);
    const t = await app.inject({ method: 'POST', url: '/api/settings/mcp/token', headers: { ...LOCAL, 'content-type': 'application/x-www-form-urlencoded' }, payload: 'x=1' });
    expect(t.statusCode).toBe(415);
  });

  it('answers only requests addressed to this machine (DNS-rebinding guard)', async () => {
    await build();
    for (const req of [
      { method: 'GET' as const, url: '/api/settings/mcp' },
      { method: 'POST' as const, url: '/api/settings/mcp/token', payload: {} },
    ]) {
      const r = await app.inject({ ...req, headers: { host: 'evil.example', 'content-type': 'application/json' } });
      expect(r.statusCode).toBe(403);
    }
  });

  it('validates the body', async () => {
    await build();
    const r = await app.inject({ method: 'PUT', url: '/api/settings/mcp', headers: JSON_LOCAL, payload: { enabled: 'yes' } });
    expect(r.statusCode).toBe(400);
  });

  it('environment settings are reported and locked (409)', async () => {
    await build({ MCP_TRANSPORT: 'streamable-http', MCP_HTTP_TOKEN: 'env-token-0123456789abcdef0123456789abcdef' });
    const s = (await app.inject({ method: 'GET', url: '/api/settings/mcp', headers: LOCAL })).json();
    expect(s).toMatchObject({ http: { enabled: true, locked_by_environment: true }, token: { source: 'environment' } });
    expect((await app.inject({ method: 'PUT', url: '/api/settings/mcp', headers: JSON_LOCAL, payload: { enabled: false } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/api/settings/mcp/token', headers: JSON_LOCAL, payload: {} })).statusCode).toBe(409);
  });
});
