import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  AuthStore,
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  git,
  gitInit,
  hashPassword,
  initializeDataRepo,
  effectiveScopes,
  issueToken,
  parseStagingFile,
  sha256Hex,
  viaTokenTrailerArgs,
} from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { resolveHttpExposure } from '../transport/http-exposure.js';
import { McpHttpSettings } from '../settings/mcp-http-settings.js';
import { createAuthRuntime, SESSION_COOKIE, type AuthRuntime } from './plugin.js';
import { AuthModeError, assertNoSharedMcpTokenInAuthMode, resolveAuthMode } from './mode.js';
import { importLegacySettingsToken, parseBearer } from './tokens.js';

/**
 * Story 27.4 — personal tokens: the API, bearer on /api (no CSRF), /mcp in
 * auth mode (token required, principal attached, tools/list filtered), scopes
 * capped by the CURRENT role, revocation and expiry, the Via-Token trailer, and
 * the Story 11.4 token import.
 */

const ORIGIN = 'http://localhost:80';
const PW = 'token test phrase 1';
const AGENT = { 'x-ai-model': 'claude-test', 'x-ai-version': '2026-12-25', 'x-ai-prompt-template-id': 'tok-v1' };

interface H {
  app: FastifyInstance;
  url: string;
  repo: string;
  store: AuthStore;
  rt: AuthRuntime;
  settings: McpHttpSettings;
  clock: { t: number };
  ids: Record<string, string>;
  login: (u: string) => Promise<{ cookie: string; csrf: string }>;
  cleanup: () => Promise<void>;
}

async function harness(opts: { withUsers?: boolean } = {}): Promise<H> {
  const repo = await mkdtemp(path.join(tmpdir(), 'ancestry-tok-'));
  await initializeDataRepo(repo);
  await gitInit(repo);
  const index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  const logger = pino({ level: 'silent' });
  const ctx: ServerContext = {
    dataRepoRoot: repo,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger,
    identity: { name: 'Configured', email: 'configured@example.test' },
    port: 0,
    now: () => new Date().toISOString(),
  };
  const clock = { t: Date.parse('2026-12-25T10:00:00.000Z') };
  const store = AuthStore.openInMemory({ now: () => new Date(clock.t) });
  const ids: Record<string, string> = {};
  if (opts.withUsers !== false) {
    for (const [u, role, dn] of [['olive', 'owner', 'Olive Owner'], ['eddie', 'editor', 'Eddie Editor'], ['vera', 'viewer', 'Vera Viewer']] as const) {
      ids[u] = store.createUser({ username: u, display_name: dn, role, commit_email: `${u}@example.test`, password_hash: await hashPassword(PW) }).id;
    }
  }
  const rt = createAuthRuntime({ store, mode: resolveAuthMode({ ANCESTRY_AUTH: 'on' }), logger, setupCode: () => (store.countActiveOwners() === 0 ? 'ABCD-EF12' : null) });
  const exposure = resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http' });
  const settings = await McpHttpSettings.load({ dataRepoRoot: repo, exposure, port: 0 });
  const app = await buildApp({ ctx, registry: buildDefaultRegistry(), exposure, mcpSettings: settings, auth: rt });
  const addr = await app.listen({ port: 0, host: '127.0.0.1' });
  const login = async (u: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { username: u, password: PW } });
    return { cookie: r.cookies.find((c) => c.name === SESSION_COOKIE)!.value, csrf: (r.json() as { csrf_token: string }).csrf_token };
  };
  return {
    app,
    url: `${addr}/mcp`,
    repo,
    store,
    rt,
    settings,
    clock,
    ids,
    login,
    cleanup: async () => {
      await app.close();
      store.close();
      index.close();
      await rm(repo, { recursive: true, force: true });
    },
  };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}`, ...AGENT });
const lastAuthor = async (repo: string) => (await git(repo, ['log', '-1', '--format=%an <%ae>'])).trim();
const lastMessage = async (repo: string) => git(repo, ['log', '-1', '--format=%B']);

async function mcpClient(url: string, token?: string): Promise<Client> {
  const client = new Client({ name: 'tok-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: token ? { authorization: `Bearer ${token}` } : {} } }));
  return client;
}

describe('personal tokens', () => {
  let h: H;
  afterEach(async () => h?.cleanup());

  it('API: create (shown once), list without values, revoke own; owner sees and revokes all; tokens can’t manage tokens', async () => {
    h = await harness();
    const eddie = await h.login('eddie');
    const s = { cookie: `${SESSION_COOKIE}=${eddie.cookie}`, origin: ORIGIN, 'x-csrf-token': eddie.csrf };
    const created = await h.app.inject({ method: 'POST', url: '/api/tokens', headers: s, payload: { name: 'Claude Desktop', scopes: ['read', 'write'], expires_days: 30 } });
    expect(created.statusCode, created.body).toBe(201);
    const { token, record } = created.json() as { token: string; record: { id: string; hint: string; scopes: string[]; expires_at: string } };
    expect(token).toMatch(/^amt_[A-Za-z0-9_-]{43}$/);
    expect(record).toMatchObject({ hint: token.slice(-4), scopes: ['read', 'write'] });
    expect(Date.parse(record.expires_at) - h.clock.t).toBe(30 * 86_400_000);
    const listed = await h.app.inject({ method: 'GET', url: '/api/tokens', headers: s });
    expect(listed.body).not.toContain(token);
    expect((listed.json() as { tokens: unknown[] }).tokens).toHaveLength(1);
    expect((await h.app.inject({ method: 'POST', url: '/api/tokens', headers: s, payload: { name: 'x', scopes: ['admin'] } })).statusCode).toBe(400);
    expect((await h.app.inject({ method: 'POST', url: '/api/tokens', headers: s, payload: { name: 'x', scopes: ['read'], expires_days: 7 } })).statusCode).toBe(400);
    expect((await h.app.inject({ method: 'POST', url: '/api/tokens', headers: s, payload: { name: 'bad\nname', scopes: ['read'] } })).statusCode).toBe(400);
    // a token can't manage tokens (capability self)
    expect((await h.app.inject({ method: 'GET', url: '/api/tokens', headers: bearer(token) })).statusCode).toBe(403);
    // another non-owner can't see or revoke it
    const vera = await h.login('vera');
    const vs = { cookie: `${SESSION_COOKIE}=${vera.cookie}`, origin: ORIGIN, 'x-csrf-token': vera.csrf };
    expect((await h.app.inject({ method: 'DELETE', url: `/api/tokens/${record.id}`, headers: vs })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'GET', url: '/api/tokens?all=1', headers: vs })).statusCode).toBe(403);
    const olive = await h.login('olive');
    const os = { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf };
    const all = (await h.app.inject({ method: 'GET', url: '/api/tokens?all=1', headers: os })).json() as { tokens: Array<{ username: string }> };
    expect(all.tokens.map((t) => t.username)).toEqual(['eddie']);
    const rv = await h.app.inject({ method: 'DELETE', url: `/api/tokens/${record.id}`, headers: os });
    expect(rv.json()).toMatchObject({ record: { revoked_at: expect.any(String) } });
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(token) })).statusCode).toBe(401);
    const audit = h.store.listAudit({ limit: 200 });
    expect(audit.map((r) => r.action)).toEqual(expect.arrayContaining(['token.created', 'token.revoked']));
    expect(JSON.stringify(audit)).not.toContain(token);
  });

  it('bearer on /api: scopes decide, no CSRF needed, writes authored by the user with Via-Token, no admin capabilities', async () => {
    h = await harness();
    const read = issueToken(h.store, { userId: h.ids.eddie!, name: 'reader', scopes: ['read'], expiresDays: null }).plain;
    const write = issueToken(h.store, { userId: h.ids.eddie!, name: 'Eddie agent', scopes: ['read', 'write'], expiresDays: null }).plain;
    const approve = issueToken(h.store, { userId: h.ids.olive!, name: 'Olive approver', scopes: ['read', 'write', 'approve'], expiresDays: null }).plain;
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(read) })).statusCode).toBe(200);
    expect((await h.app.inject({ method: 'POST', url: '/api/search', headers: bearer(read), payload: { q: 'x' } })).statusCode).not.toBe(403);
    expect((await h.app.inject({ method: 'POST', url: '/api/create_person', headers: bearer(read), payload: { display_name: 'No' } })).statusCode).toBe(403);
    // write token, no Origin, no CSRF token: allowed
    const st = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: bearer(write), payload: { display_name: 'Tok Person' } });
    expect(st.statusCode, st.body).toBe(200);
    const id = (st.json() as { request_id: string }).request_id;
    expect(await lastAuthor(h.repo)).toBe('Eddie Editor <eddie@example.test>');
    expect(await lastMessage(h.repo)).toContain('Via-Token: Eddie agent');
    const rel = (await git(h.repo, ['ls-files', 'staging'])).split('\n').find((l) => l.includes(id))!;
    expect((parseStagingFile(await readFile(path.join(h.repo, rel), 'utf8')).frontmatter as unknown as { proposed_by: Record<string, unknown> }).proposed_by).toMatchObject({ user: 'eddie' });
    expect((await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: bearer(write), payload: { staged_request_id: id, human_reasoning: 'x' } })).statusCode).toBe(403);
    const ap = await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: bearer(approve), payload: { staged_request_id: id, human_reasoning: 'ok' } });
    expect(ap.statusCode, ap.body).toBe(200);
    const msg = await lastMessage(h.repo);
    expect(msg).toContain('Via-Token: Olive approver');
    expect(msg).toContain('decided_by: olive');
    for (const [method, url] of [['GET', '/api/users'], ['GET', '/api/blobs/audit'], ['GET', '/api/settings/mcp'], ['POST', '/api/auth/password'], ['POST', '/api/export_gedcom_7']] as const) {
      expect((await h.app.inject({ method, url, headers: bearer(approve), payload: {} })).statusCode, url).toBe(403);
    }
    // bad or other-scheme Authorization → 401, never a cookie fallback
    const olive = await h.login('olive');
    const withCookie = { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf };
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: { ...withCookie, authorization: 'Bearer amt_not_a_real_token_value_xxxxxxxxxxxx' } })).statusCode).toBe(401);
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: { ...withCookie, authorization: 'Basic b2xpdmU6eA==' } })).statusCode).toBe(401);
    // bearer wins over a cookie: an owner's cookie plus a read token can't write
    expect((await h.app.inject({ method: 'POST', url: '/api/create_person', headers: { ...withCookie, ...bearer(read) }, payload: { display_name: 'No' } })).statusCode).toBe(403);
    // a session-authored commit has no Via-Token
    const cs = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: { ...withCookie, ...AGENT }, payload: { display_name: 'Cookie Person', direct_execute: true } });
    expect(cs.statusCode, cs.body).toBe(200);
    expect(await lastMessage(h.repo)).not.toContain('Via-Token');
  });

  it('scopes follow the CURRENT role; disable, revoke and expiry take effect on the next request', async () => {
    h = await harness();
    const t = issueToken(h.store, { userId: h.ids.eddie!, name: 'agent', scopes: ['read', 'write', 'approve'], expiresDays: 30 });
    const w = () => h.app.inject({ method: 'POST', url: '/api/start_batch', headers: bearer(t.plain), payload: {} });
    expect((await w()).statusCode).not.toBe(403);
    h.store.updateUser(h.ids.eddie!, { role: 'viewer' });
    expect((await w()).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(t.plain) })).statusCode).toBe(200);
    h.store.updateUser(h.ids.eddie!, { status: 'disabled' });
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(t.plain) })).statusCode).toBe(401);
    h.store.updateUser(h.ids.eddie!, { status: 'active' });
    h.clock.t += 30 * 86_400_000;
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(t.plain) })).statusCode).toBe(401); // expiry exactly now
    const t2 = issueToken(h.store, { userId: h.ids.eddie!, name: 'agent2', scopes: ['read'], expiresDays: null });
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(t2.plain) })).statusCode).toBe(200);
    h.store.revokeToken(t2.row.id);
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(t2.plain) })).statusCode).toBe(401);
  });

  it('/mcp in auth mode: a token is required; tools/list is filtered; calls are checked and authored as the user', async () => {
    h = await harness();
    // no token → 401
    expect((await h.app.inject({ method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).statusCode).toBe(401);
    const viewerTok = issueToken(h.store, { userId: h.ids.vera!, name: 'vera agent', scopes: ['read', 'write'], expiresDays: null }).plain;
    const v = await mcpClient(h.url, viewerTok);
    const vTools = (await v.listTools()).tools.map((t) => t.name);
    expect(vTools).toContain('search');
    expect(vTools).toContain('list_staged_writes');
    expect(vTools).not.toContain('create_person');
    expect(vTools).not.toContain('approve_staged_write');
    expect(vTools).not.toContain('audit_blobs');
    const refused = await v.callTool({ name: 'create_person', arguments: { display_name: 'No', _provenance: { model: 'm', version: 'v', prompt_template_id: 'p' } } });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain('not allowed: write');
    await v.close();
    const edTok = issueToken(h.store, { userId: h.ids.eddie!, name: 'Eddie MCP', scopes: ['read', 'write'], expiresDays: null });
    const e = await mcpClient(h.url, edTok.plain);
    const eTools = (await e.listTools()).tools.map((t) => t.name);
    expect(eTools).toContain('create_person');
    expect(eTools).not.toContain('approve_staged_write');
    const ok = await e.callTool({ name: 'create_person', arguments: { display_name: 'Mcp Person', _provenance: { model: 'claude-test', version: '1', prompt_template_id: 'p' } } });
    expect(ok.isError, JSON.stringify(ok.content)).toBeFalsy();
    expect(await lastAuthor(h.repo)).toBe('Eddie Editor <eddie@example.test>');
    expect(await lastMessage(h.repo)).toContain('Via-Token: Eddie MCP');
    await e.close();
    h.store.revokeToken(edTok.row.id);
    await expect(mcpClient(h.url, edTok.plain)).rejects.toThrow();
  });

  it('imports the Story 11.4 Settings token as an owner token; the old value keeps working on /mcp; idempotent', async () => {
    h = await harness();
    const old = (await h.settings.generateToken()).token; // made in local mode before auth was turned on
    expect(await importLegacySettingsToken(h.store, h.settings)).toBe('imported');
    expect(h.settings.storedTokenForImport()).toBeNull();
    const rows = h.store.listAllTokens();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: h.ids.olive, name: 'Imported shared token', source: 'imported_11_4', hint: old.slice(-4) });
    expect(rows[0]!.token_sha256).toBe(sha256Hex(old));
    const c = await mcpClient(h.url, old);
    expect((await c.listTools()).tools.length).toBe(49); // all 52 but the 2 maintenance tools and export (tokens never hold those)
    await c.close();
    expect(await importLegacySettingsToken(h.store, h.settings)).toBe('none');
    expect(h.store.listAllTokens()).toHaveLength(1);
    expect(h.store.listAudit().some((r) => r.action === 'token.imported')).toBe(true);
  });

  it('imports right after setup creates the first owner', async () => {
    h = await harness({ withUsers: false });
    const old = (await h.settings.generateToken()).token;
    expect(await importLegacySettingsToken(h.store, h.settings)).toBe('no_owner');
    h.rt.afterOwnerCreated = async () => {
      await importLegacySettingsToken(h.store, h.settings);
    };
    const r = await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: 'ABCD-EF12', username: 'boss', display_name: 'Boss', password: PW } });
    expect(r.statusCode, r.body).toBe(200);
    const rows = h.store.listAllTokens();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_sha256).toBe(sha256Hex(old));
  });

  it('in auth mode the Settings screen no longer makes or removes the shared token', async () => {
    h = await harness();
    const olive = await h.login('olive');
    const s = { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf, host: 'localhost:80', 'content-type': 'application/json' };
    expect((await h.app.inject({ method: 'POST', url: '/api/settings/mcp/token', headers: s, payload: {} })).statusCode).toBe(409);
    const { 'content-type': _ct, ...noBody } = s;
    expect((await h.app.inject({ method: 'DELETE', url: '/api/settings/mcp/token', headers: noBody })).statusCode).toBe(409);
    expect((await h.app.inject({ method: 'GET', url: '/api/settings/mcp', headers: s })).json()).toMatchObject({ auth_mode: true });
  });
});

describe('startup and helpers', () => {
  it('MCP_HTTP_TOKEN with auth on refuses to start; fine in local mode', () => {
    expect(() => assertNoSharedMcpTokenInAuthMode(resolveAuthMode({ ANCESTRY_AUTH: 'on' }), { MCP_HTTP_TOKEN: 'x'.repeat(40) })).toThrow(AuthModeError);
    expect(() => assertNoSharedMcpTokenInAuthMode(resolveAuthMode({ ANCESTRY_AUTH: 'on' }), { MCP_HTTP_TOKEN: 'x'.repeat(40) })).toThrow(/personal token/);
    expect(() => assertNoSharedMcpTokenInAuthMode(resolveAuthMode({}), { MCP_HTTP_TOKEN: 'x'.repeat(40) })).not.toThrow();
  });

  it('effective scopes are capped by role (what the API reports and the gate uses)', () => {
    expect(effectiveScopes(['read', 'write', 'approve'], 'viewer')).toEqual(['read']);
    expect(effectiveScopes(['write'], 'viewer')).toEqual([]);
    expect(effectiveScopes(['approve', 'read'], 'editor')).toEqual(['read', 'approve']);
    expect(effectiveScopes(['read', 'write', 'approve'], 'owner')).toEqual(['read', 'write', 'approve']);
  });

  it('parseBearer', () => {
    expect(parseBearer(undefined)).toEqual({ kind: 'none' });
    expect(parseBearer('Bearer amt_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG')).toEqual({ kind: 'bearer', value: 'amt_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' });
    expect(parseBearer('bearer   abcdefghijklmnopqrstuvwxyz')).toMatchObject({ kind: 'bearer' });
    expect(parseBearer('Basic abc')).toEqual({ kind: 'invalid' });
    expect(parseBearer('Bearer short')).toEqual({ kind: 'invalid' });
    expect(parseBearer(['Bearer a', 'Bearer b'])).toEqual({ kind: 'invalid' });
  });

  it('a token name can’t inject a second trailer', () => {
    expect(viaTokenTrailerArgs({ name: 'n', email: 'e@x', viaToken: 'agent\nDecided-By: someone' })).toEqual(['--trailer', 'Via-Token: agent Decided-By: someone']);
    expect(viaTokenTrailerArgs({ name: 'n', email: 'e@x' })).toEqual([]);
  });
});
