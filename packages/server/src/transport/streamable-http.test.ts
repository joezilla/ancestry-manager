/**
 * Story 11.4 — the MCP server over Streamable HTTP, end to end with the SDK's
 * own client over a real socket, plus the access rules.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import type { FastifyInstance } from 'fastify';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  list,
  newRequestId,
} from '@ancestry-manager/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildApp } from '../app.js';
import { buildMcpServer } from '../mcp.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { resolveHttpExposure, type HttpExposure } from './http-exposure.js';
import { bearerMatches } from './streamable-http.js';

const TOKEN = 'test-token-0123456789abcdef0123456789abcdef';
const PROV = { model: 'claude-opus-5-5', version: '2026-12-19', prompt_template_id: 'http-mcp-test' };

describe('MCP over Streamable HTTP (/mcp)', () => {
  let ctx: ServerContext;
  let app: FastifyInstance | null = null;
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-mcp-http-'));
    await initializeDataRepo(root);
    await gitInit(root);
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: root,
      index: await IndexDatabase.openInMemory(),
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      logger: pino({ level: 'silent' }),
      identity: { name: 'T', email: 't@example.com' },
      port: 0,
      now: () => '2026-12-19T10:00:00.000Z',
    };
  });
  afterEach(async () => {
    await app?.close();
    app = null;
    ctx.index.close();
    await rm(root, { recursive: true, force: true });
  });

  async function start(exposure: HttpExposure): Promise<string> {
    app = await buildApp({ ctx, registry: buildDefaultRegistry(), exposure });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('no address');
    return `http://127.0.0.1:${addr.port}/mcp`;
  }
  async function connect(url: string, headers: Record<string, string> = {}): Promise<Client> {
    const client = new Client({ name: 'http-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
    return client;
  }

  it('serves the same tool catalog as stdio, and read + staged write tools work', async () => {
    const url = await start(resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http', MCP_HTTP_TOKEN: TOKEN }));
    const client = await connect(url, { authorization: `Bearer ${TOKEN}` });

    // Reference catalog: the same server over an in-memory transport (what stdio serves).
    const ref = await buildMcpServer({ ctx, registry: buildDefaultRegistry() });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const refClient = new Client({ name: 'ref', version: '1.0.0' });
    await Promise.all([ref.connect(a), refClient.connect(b)]);
    const httpTools = (await client.listTools()).tools.map((t) => t.name).sort();
    const refTools = (await refClient.listTools()).tools.map((t) => t.name).sort();
    expect(httpTools).toEqual(refTools);
    expect(httpTools.length).toBeGreaterThan(20);

    const search = await client.callTool({ name: 'search', arguments: { text: 'Kilmurry' } });
    expect(search.isError, JSON.stringify(search.content)).toBeFalsy();

    const requestId = newRequestId();
    const staged = await client.callTool({
      name: 'create_source',
      arguments: { _provenance: PROV, _request_id: requestId, title: 'Kilmurry baptisms, 1832', source_type: 'baptismal_record' },
    });
    const body = JSON.parse((staged.content as Array<{ text: string }>)[0]!.text) as { status: string; request_id: string };
    expect(body).toMatchObject({ status: 'staged', request_id: requestId });
    expect(list(ctx.index, {}).rows).toHaveLength(1); // staged for human review, like stdio

    // Provenance is still enforced on writes.
    const noProv = await client.callTool({ name: 'create_source', arguments: { title: 'x' } });
    expect(noProv.isError).toBe(true);

    await client.close();
    await refClient.close();
  }, 30_000);

  it('rejects a missing or wrong bearer token with 401', async () => {
    const url = await start(resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http', MCP_HTTP_TOKEN: TOKEN }));
    await expect(connect(url)).rejects.toThrow();
    await expect(connect(url, { authorization: 'Bearer wrong-token-wrong-token-wrong-token-xx' })).rejects.toThrow();
    const r = await app!.inject({ method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(r.statusCode).toBe(401);
    expect(r.headers['www-authenticate']).toMatch(/^Bearer/);
  });

  it('without a token, accepts loopback Host headers and rejects others (DNS rebinding)', async () => {
    const url = await start(resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http' }));
    const client = await connect(url); // Host: 127.0.0.1:<port>
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
    await client.close();
    const r = await app!.inject({ method: 'POST', url: '/mcp', headers: { host: 'evil.example:80' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(r.statusCode).toBe(403);
  });

  it('GET and DELETE answer 405 (stateless server)', async () => {
    await start(resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http', MCP_HTTP_TOKEN: TOKEN }));
    for (const method of ['GET', 'DELETE'] as const) {
      const r = await app!.inject({ method, url: '/mcp', headers: { authorization: `Bearer ${TOKEN}` } });
      expect(r.statusCode).toBe(405);
      expect(r.headers.allow).toBe('POST');
    }
  });

  it('is not mounted unless MCP_TRANSPORT enables it', async () => {
    app = await buildApp({ ctx, registry: buildDefaultRegistry(), exposure: resolveHttpExposure({}) });
    const r = await app.inject({ method: 'POST', url: '/mcp', payload: {} });
    expect(r.statusCode).toBe(404);
  });

  it('on a network bind, remote clients reach only /mcp; local clients keep the REST API', async () => {
    const exposure = resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http', HOST: '0.0.0.0', MCP_HTTP_TOKEN: TOKEN });
    app = await buildApp({ ctx, registry: buildDefaultRegistry(), exposure });
    const remote = { remoteAddress: '192.168.1.20' };
    expect((await app.inject({ method: 'GET', url: '/api/query?type=person', ...remote })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/', ...remote })).statusCode).toBe(403);
    const mcp = await app.inject({
      method: 'POST',
      url: '/mcp',
      ...remote,
      headers: { authorization: `Bearer ${TOKEN}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } },
    });
    expect(mcp.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/query?type=person', remoteAddress: '127.0.0.1' })).statusCode).toBe(200);
  });

  it('bearerMatches compares the whole token', () => {
    expect(bearerMatches(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(`bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(`Bearer ${TOKEN.slice(0, -1)}`, TOKEN)).toBe(false);
    expect(bearerMatches(TOKEN, TOKEN)).toBe(false);
    expect(bearerMatches(undefined, TOKEN)).toBe(false);
  });
});
