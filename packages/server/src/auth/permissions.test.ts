import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pino from 'pino';
import Fastify, { type FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AuthStore, BatchCommitBuffer, IndexDatabase, SchemaValidator, StagedWritesEventHub, gitInit, hashPassword, initializeDataRepo } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildMcpServer } from '../mcp.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { resolveHttpExposure } from '../transport/http-exposure.js';
import { McpHttpSettings } from '../settings/mcp-http-settings.js';
import { createAuthRuntime, SESSION_COOKIE } from './plugin.js';
import { resolveAuthMode } from './mode.js';
import { CAPABILITIES, HTTP_PERMISSIONS, MCP_PERMISSIONS, assertRouteListed, capabilityFor, capabilityForTool } from './permissions.js';
import { mcpToolGate, principalFromAuthInfo } from '../mcp-tools/register.js';
import type { Principal } from '@ancestry-manager/core';

/**
 * Story 27.3 — the permission table matches the code exactly (spec §4 rule 3),
 * an unlisted route stops startup, and one route per capability behaves per
 * the spec §4 matrix for owner, editor, viewer and no login.
 */

const ORIGIN = 'http://localhost:80';
const PW = 'matrix pass phrase 1';

/** METHOD pattern pairs from printRoutes (HEAD dropped; the root wildcard is `/*`). */
function routePairs(printed: string): Set<string> {
  const out = new Set<string>();
  const stack: string[] = [];
  for (const line of printed.split('\n')) {
    const m = /^([│ ]*)(?:├── |└── )(\S+) \(([^)]*)\)/.exec(line);
    if (!m) continue;
    const depth = m[1]!.length / 4;
    stack.length = depth;
    const full = (stack[depth - 1] ?? '') + m[2]!;
    stack.push(full);
    for (const meth of m[3]!.split(',').map((s) => s.trim())) {
      if (meth !== 'HEAD') out.add(`${meth} ${full === '*' ? '/*' : full}`);
    }
  }
  return out;
}

let app: FastifyInstance;
let store: AuthStore;
let index: IndexDatabase;
let repo: string;
let toolNames: string[];
const sessions: Record<string, { cookie: string; csrf: string }> = {};

beforeAll(async () => {
  repo = await mkdtemp(path.join(tmpdir(), 'ancestry-perm-'));
  await initializeDataRepo(repo);
  await gitInit(repo);
  index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  const logger = pino({ level: 'silent' });
  const ctx = { dataRepoRoot: repo, index, validator, eventHub: new StagedWritesEventHub(), batchCommitBuffer: new BatchCommitBuffer(), logger, identity: { name: 'Configured', email: 'configured@example.test' }, port: 0, now: () => new Date().toISOString() } as ServerContext;
  store = AuthStore.openInMemory();
  const auth = createAuthRuntime({ store, mode: resolveAuthMode({ ANCESTRY_AUTH: 'on' }), logger, setupCode: () => null });
  const exposure = resolveHttpExposure({});
  const mcpSettings = await McpHttpSettings.load({ dataRepoRoot: repo, exposure, port: 0 });
  const registry = buildDefaultRegistry();
  app = await buildApp({ ctx, registry, exposure, mcpSettings, auth });
  await app.ready();
  const server = await buildMcpServer({ ctx, registry } as never);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: 'perm', version: '0' });
  await client.connect(ct);
  toolNames = (await client.listTools()).tools.map((t) => t.name);
  for (const role of ['owner', 'editor', 'viewer'] as const) {
    store.createUser({ username: role, display_name: role, role, password_hash: await hashPassword(PW) });
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { username: role, password: PW } });
    sessions[role] = { cookie: r.cookies.find((c) => c.name === SESSION_COOKIE)!.value, csrf: (r.json() as { csrf_token: string }).csrf_token };
  }
});

afterAll(async () => {
  await app.close();
  store.close();
  index.close();
  await rm(repo, { recursive: true, force: true });
});

describe('completeness', () => {
  it('HTTP_PERMISSIONS has exactly the routes of the full app', () => {
    const routes = routePairs(app.printRoutes({ commonPrefix: false }));
    const table = new Set(Object.keys(HTTP_PERMISSIONS));
    expect([...routes].filter((r) => !table.has(r)), 'routes missing from HTTP_PERMISSIONS').toEqual([]);
    expect([...table].filter((r) => !routes.has(r)), 'HTTP_PERMISSIONS entries with no route').toEqual([]);
  });

  it('MCP_PERMISSIONS has exactly the tools of tools/list', () => {
    const tools = new Set(toolNames);
    const table = new Set(Object.keys(MCP_PERMISSIONS));
    expect([...tools].filter((t) => !table.has(t)), 'tools missing from MCP_PERMISSIONS').toEqual([]);
    expect([...table].filter((t) => !tools.has(t)), 'MCP_PERMISSIONS entries with no tool').toEqual([]);
  });

  it('every capability used is one of the 13', () => {
    for (const c of [...Object.values(HTTP_PERMISSIONS), ...Object.values(MCP_PERMISSIONS)]) expect(CAPABILITIES).toContain(c);
  });

  it('a route with no entry stops the server at startup', async () => {
    // Reuse the app's onRoute rule on a bare instance via buildApp's behaviour:
    // register an unknown route after build → Fastify refuses (app is ready), so
    // check the rule directly instead.
    expect(capabilityFor('GET', '/api/not_in_the_table')).toBeUndefined();
    const bare = Fastify();
    bare.addHook('onRoute', (r) => assertRouteListed(String(r.method), r.url));
    expect(() => bare.get('/api/not_in_the_table', async () => ({}))).toThrow(/has no entry in HTTP_PERMISSIONS/);
    await bare.close();
  });
});

describe('MCP gate', () => {
  const user = (role: 'owner' | 'editor' | 'viewer'): Principal => ({ kind: 'user', userId: 'U-1', username: 'u', role, commitEmail: 'u@x.test', displayName: 'U' });
  const token = (scopes: Array<'read' | 'write' | 'approve'>): Principal => ({ kind: 'token', tokenId: 'TK-1', tokenName: 't', scopes, userId: 'U-1', username: 'u', role: 'editor', commitEmail: 'u@x.test', displayName: 'U' });
  it('local (stdio, 11.4 token) may call every tool, as before', () => {
    for (const t of toolNames) expect(mcpToolGate(principalFromAuthInfo(undefined), t), t).toBeNull();
  });
  it('refuses unknown tools (deny by default, Story 35.3), missing capabilities and invalid principals', () => {
    expect(mcpToolGate({ kind: 'local' }, 'not_a_tool')).toBe('not allowed: unknown tool');
    expect(mcpToolGate({ kind: 'local' }, 'constructor')).toBe('not allowed: unknown tool');
    expect(mcpToolGate({ kind: 'local' }, '__proto__')).toBe('not allowed: unknown tool');
    expect(mcpToolGate(undefined, 'search')).toMatch(/invalid credentials/);
    expect(principalFromAuthInfo({ extra: { principal: { kind: 'user', username: 'u', role: 'admin' } } })).toBeUndefined();
    expect(principalFromAuthInfo({ extra: { principal: { kind: 'token', username: 'u', role: 'editor', scopes: 'read' } } })).toBeUndefined();
    expect(principalFromAuthInfo({ extra: { principal: 'local' } })).toBeUndefined();
    expect(principalFromAuthInfo({ extra: {} })).toEqual({ kind: 'local' });
    expect(mcpToolGate(token(['read']), 'create_person')).toBe('not allowed: write');
    expect(mcpToolGate(token(['read']), 'search')).toBeNull();
    expect(mcpToolGate(token(['read', 'write']), 'approve_staged_write')).toBe('not allowed: approve');
    expect(mcpToolGate(token(['read', 'write', 'approve']), 'audit_blobs')).toBe('not allowed: maintenance');
    expect(mcpToolGate(user('viewer'), 'create_person')).toBe('not allowed: write');
    expect(principalFromAuthInfo({ extra: { principal: token(['read']) } }).kind).toBe('token');
  });
});

describe('lookups and role caps (27.3 review)', () => {
  it('only own properties count', () => {
    expect(capabilityFor('GET', 'constructor')).toBeUndefined();
    expect(capabilityForTool('constructor')).toBeUndefined();
    expect(capabilityForTool('toString')).toBeUndefined();
    expect(capabilityForTool('search')).toBe('read');
  });
  it('a token never exceeds its user’s current role', () => {
    const t = (role: 'owner' | 'editor' | 'viewer', scopes: Array<'read' | 'write' | 'approve'>): Principal => ({ kind: 'token', tokenId: 'TK-1', tokenName: 't', scopes, userId: 'U-1', username: 'u', role, commitEmail: 'u@x.test', displayName: 'U' });
    expect(mcpToolGate(t('viewer', ['read', 'write', 'approve']), 'create_person')).toBe('not allowed: write');
    expect(mcpToolGate(t('viewer', ['read', 'write', 'approve']), 'search')).toBeNull();
    expect(mcpToolGate(t('editor', ['read', 'write', 'approve']), 'approve_staged_write')).toBeNull();
    expect(mcpToolGate(t('owner', ['read', 'write', 'approve']), 'export_gedcom_7')).toBe('not allowed: export');
  });
});

describe('buildApp refuses an unlisted route (both modes)', () => {
  for (const authOn of [false, true]) {
    it(authOn ? 'auth mode' : 'local mode', async () => {
      const ctx = { dataRepoRoot: repo, index, validator: new SchemaValidator(), eventHub: new StagedWritesEventHub(), batchCommitBuffer: new BatchCommitBuffer(), logger: pino({ level: 'silent' }), port: 0, now: () => new Date().toISOString() } as ServerContext;
      const a = await buildApp({
        ctx,
        registry: buildDefaultRegistry(),
        ...(authOn ? { auth: createAuthRuntime({ store, mode: resolveAuthMode({ ANCESTRY_AUTH: 'on' }), logger: pino({ level: 'silent' }), setupCode: () => null }) } : {}),
      });
      expect(() => a.get('/api/zz_not_in_the_table', async () => ({}))).toThrow(/has no entry in HTTP_PERMISSIONS/);
      await a.close();
    });
  }
});

describe('unknown API paths need a login (27.3 review)', () => {
  it('GET /api/<unknown> without a session is 401, not the public SPA wildcard', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/definitely_not_a_route' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/%61pi/definitely_not_a_route' })).statusCode).toBe(401);
  });
});

describe('matrix (spec §4): one route per capability', () => {
  type Who = 'owner' | 'editor' | 'viewer' | 'anon';
  const cases: Array<{ cap: string; method: 'GET' | 'POST' | 'PUT' | 'HEAD' | 'DELETE'; url: string; payload?: unknown; allowed: Who[] }> = [
    { cap: 'public', method: 'GET', url: '/api/health', allowed: ['owner', 'editor', 'viewer', 'anon'] },
    { cap: 'read', method: 'GET', url: '/api/stats', allowed: ['owner', 'editor', 'viewer'] },
    { cap: 'read (POST)', method: 'POST', url: '/api/search', payload: { q: 'x' }, allowed: ['owner', 'editor', 'viewer'] },
    { cap: 'read (HEAD)', method: 'HEAD', url: '/api/stats', allowed: ['owner', 'editor', 'viewer'] },
    { cap: 'review', method: 'GET', url: '/api/list_staged_writes', allowed: ['owner', 'editor', 'viewer'] },
    { cap: 'write', method: 'POST', url: '/api/start_batch', payload: {}, allowed: ['owner', 'editor'] },
    { cap: 'approve', method: 'POST', url: '/api/approve_staged_write', payload: {}, allowed: ['owner', 'editor'] },
    { cap: 'export', method: 'POST', url: '/api/export_gedcom_7', payload: { bad: true }, allowed: ['owner', 'editor'] },
    { cap: 'maintenance', method: 'GET', url: '/api/blobs/audit', allowed: ['owner'] },
    { cap: 'settings', method: 'GET', url: '/api/settings/mcp', allowed: ['owner'] },
    { cap: 'settings (PUT)', method: 'PUT', url: '/api/settings/mcp', payload: {}, allowed: ['owner'] },
    { cap: 'users', method: 'GET', url: '/api/users', allowed: ['owner'] },
    { cap: 'self', method: 'POST', url: '/api/auth/password', payload: { current_password: 'wrong wrong wrong', new_password: 'x' }, allowed: ['owner', 'editor', 'viewer'] },
    // Story 29.2 review (AC28): snapshots — anyone who reads lists them, a viewer can't take one, only the owner deletes.
    { cap: 'read (snapshots)', method: 'GET', url: '/api/snapshots', allowed: ['owner', 'editor', 'viewer'] },
    { cap: 'write (snapshots)', method: 'POST', url: '/api/snapshots', payload: { title: '!!!', reasoning: 'x' }, allowed: ['owner', 'editor'] },
    { cap: 'settings (snapshots)', method: 'DELETE', url: '/api/snapshots/gibt-es-nicht', allowed: ['owner'] },
  ];
  for (const c of cases) {
    for (const who of ['owner', 'editor', 'viewer', 'anon'] as const) {
      it(`${c.cap}: ${c.method} ${c.url} as ${who}`, async () => {
        const s = who === 'anon' ? undefined : sessions[who]!;
        const r = await app.inject({
          method: c.method,
          url: c.url,
          headers: { origin: ORIGIN, ...(s ? { cookie: `${SESSION_COOKIE}=${s.cookie}`, 'x-csrf-token': s.csrf } : {}) },
          ...(c.payload !== undefined ? { payload: c.payload as object } : {}),
        });
        if (c.allowed.includes(who)) {
          expect([401, 403], `${who} should pass the gate (got ${r.statusCode})`).not.toContain(r.statusCode);
        } else {
          expect(r.statusCode).toBe(who === 'anon' ? 401 : 403);
        }
      });
    }
  }
});
