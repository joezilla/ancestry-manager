import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  newRequestId,
  parseStagingFile,
  sha256Hex,
  viaTokenTrailerArgs,
} from '@otlet/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { resolveHttpExposure } from '../transport/http-exposure.js';
import { McpHttpSettings } from '../settings/mcp-http-settings.js';
import { createAuthRuntime, SESSION_COOKIE, type AuthRuntime } from './plugin.js';
import { AuthModeError, assertNoSharedMcpTokenInAuthMode, resolveAuthMode } from './mode.js';
import { importLegacySettingsToken, parseBearer, wireLegacyTokenImport } from './tokens.js';
import { MCP_PERMISSIONS } from './permissions.js';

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
  const rt = createAuthRuntime({ store, mode: resolveAuthMode({ OTLET_AUTH: 'on' }), logger, setupCode: () => (store.countActiveOwners() === 0 ? 'ABCD-EF12' : null) });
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
    const created = await h.app.inject({ method: 'POST', url: '/api/tokens', headers: s, payload: { name: 'Claude Desktop', scopes: ['read', 'write'], expires_days: 30, current_password: PW } });
    expect(created.statusCode, created.body).toBe(201);
    const { token, record } = created.json() as { token: string; record: { id: string; hint: string; scopes: string[]; expires_at: string } };
    expect(token).toMatch(/^amt_[A-Za-z0-9_-]{43}$/);
    expect(record).toMatchObject({ hint: token.slice(-4), scopes: ['read', 'write'] });
    expect(Date.parse(record.expires_at) - h.clock.t).toBe(30 * 86_400_000);
    const listed = await h.app.inject({ method: 'GET', url: '/api/tokens', headers: s });
    expect(listed.body).not.toContain(token);
    expect((listed.json() as { tokens: unknown[] }).tokens).toHaveLength(1);
    const post = (payload: object, headers = s) => h.app.inject({ method: 'POST', url: '/api/tokens', headers, payload });
    expect((await post({ name: 'x', scopes: ['admin'], current_password: PW })).statusCode).toBe(400);
    expect((await post({ name: 'x', scopes: ['read'], expires_days: 7, current_password: PW })).statusCode).toBe(400);
    expect((await post({ name: 'bad\nname', scopes: ['read'], current_password: PW })).statusCode).toBe(400);
    expect((await post({ name: 'rtl\u202Ename', scopes: ['read'], current_password: PW })).statusCode).toBe(400);
    // owner's decisions: the password is re-checked; only owners get "no expiry"
    expect((await post({ name: 'x', scopes: ['read'] })).statusCode).toBe(400);
    expect((await post({ name: 'x', scopes: ['read'], current_password: 'not my password' })).statusCode).toBe(400);
    expect(h.store.listAudit({ limit: 200 }).some((r) => r.action === 'token.create_failed')).toBe(true);
    expect((await post({ name: 'x', scopes: ['read'], expires_days: 'none', current_password: PW })).json()).toMatchObject({ detail: expect.stringMatching(/only an owner/) });
    // a token can't manage tokens (capability self)
    expect((await h.app.inject({ method: 'GET', url: '/api/tokens', headers: bearer(token) })).statusCode).toBe(403);
    // another non-owner can't see or revoke it
    const vera = await h.login('vera');
    const vs = { cookie: `${SESSION_COOKIE}=${vera.cookie}`, origin: ORIGIN, 'x-csrf-token': vera.csrf };
    // ADR-P4: a viewer may create read tokens only (nothing dormant until a promotion)
    expect((await post({ name: 'v', scopes: ['read', 'write'], current_password: PW }, vs)).json()).toMatchObject({ detail: expect.stringMatching(/at most: read/) });
    expect((await post({ name: 'v', scopes: ['read'], current_password: PW }, vs)).statusCode).toBe(201);
    expect((await h.app.inject({ method: 'DELETE', url: `/api/tokens/${record.id}`, headers: vs })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'GET', url: '/api/tokens?all=1', headers: vs })).statusCode).toBe(403);
    const olive = await h.login('olive');
    const os = { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf };
    const all = (await h.app.inject({ method: 'GET', url: '/api/tokens?all=1', headers: os })).json() as { tokens: Array<{ username: string }> };
    expect(all.tokens.map((t) => t.username).sort()).toEqual(['eddie', 'vera']);
    expect((await post({ name: 'forever', scopes: ['read', 'write', 'approve'], expires_days: 'none', current_password: PW }, os)).statusCode).toBe(201);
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
    expect(await lastMessage(h.repo)).toMatch(/Via-Token: Eddie agent \(TK-[0-9A-HJKMNP-TV-Z]{26}\)/);
    const rel = (await git(h.repo, ['ls-files', 'staging'])).split('\n').find((l) => l.includes(id))!;
    expect((parseStagingFile(await readFile(path.join(h.repo, rel), 'utf8')).frontmatter as unknown as { proposed_by: Record<string, unknown> }).proposed_by).toMatchObject({ user: 'eddie' });
    expect((await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: bearer(write), payload: { staged_request_id: id, human_reasoning: 'x' } })).statusCode).toBe(403);
    const ap = await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: bearer(approve), payload: { staged_request_id: id, human_reasoning: 'ok' } });
    expect(ap.statusCode, ap.body).toBe(200);
    const msg = await lastMessage(h.repo);
    expect(msg).toContain('Via-Token: Olive approver (TK-');
    expect(msg).toContain('decided_by: olive');
    for (const [method, url] of [['GET', '/api/users'], ['GET', '/api/blobs/audit'], ['GET', '/api/settings/mcp'], ['POST', '/api/auth/password'], ['POST', '/api/export_gedcom_7']] as const) {
      expect((await h.app.inject({ method, url, headers: bearer(approve), payload: {} })).statusCode, url).toBe(403);
    }
    // bad or other-scheme Authorization → 401, never a cookie fallback
    const olive = await h.login('olive');
    const withCookie = { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf };
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: { ...withCookie, authorization: 'Bearer amt_not_a_real_token_value_xxxxxxxxxxxx' } })).statusCode).toBe(401);
    // owner's decision: another scheme (a proxy's Basic login) is ignored; the cookie applies
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: { ...withCookie, authorization: 'Basic b2xpdmU6eA==' } })).statusCode).toBe(200);
    // a bad bearer on a PUBLIC route doesn't fall back to the cookie: anonymous
    const sess = await h.app.inject({ method: 'GET', url: '/api/auth/session', headers: { ...withCookie, authorization: 'Bearer amt_not_a_real_token_value_xxxxxxxxxxxx' } });
    expect(sess.json()).not.toHaveProperty('user');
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
    expect(await lastMessage(h.repo)).toContain(`Via-Token: Eddie MCP (${edTok.row.id})`);
    const staged = (await git(h.repo, ['ls-files', 'staging'])).trim().split('\n');
    const mine = staged.map((p) => parseStagingFile(readFileSync(path.join(h.repo, p), 'utf8')).frontmatter as unknown as { proposed_by: { user?: string }; operation: string }).find((f) => f.operation === 'create_person');
    expect(mine?.proposed_by.user).toBe('eddie');
    await e.close();
    h.store.revokeToken(edTok.row.id);
    await expect(mcpClient(h.url, edTok.plain)).rejects.toThrow();
    const raw = await h.app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${edTok.plain}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(raw.statusCode).toBe(401);
    expect(h.store.listAudit({ limit: 200 }).some((r) => r.action === 'token.rejected')).toBe(true);
  });

  // Claude Desktop's Connect button looks for OAuth metadata after a 401. Otlet offers no OAuth:
  // the 401 names no resource_metadata, and the discovery paths answer a JSON 404 without a login.
  it('/mcp 401 offers no OAuth, and OAuth discovery paths answer a JSON 404 without a login', async () => {
    const spa = await mkdtemp(path.join(tmpdir(), 'otlet-tok-spa-'));
    await writeFile(path.join(spa, 'index.html'), '<!doctype html><title>spa</title>');
    vi.stubEnv('STATIC_SPA_ROOT', spa);
    try {
      h = await harness();
      for (const authorization of [undefined, 'Bearer amt_not_a_real_token_value_xxxxxxxxxxxx']) {
        const r = await h.app.inject({ method: 'POST', url: '/mcp', headers: authorization ? { authorization } : {}, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
        expect(r.statusCode).toBe(401);
        expect(r.headers['www-authenticate']).toBe('Bearer realm="otlet-mcp"');
      }
      const probes: Array<[string, string]> = [
        ['GET', '/.well-known/oauth-protected-resource'],
        ['GET', '/.well-known/oauth-protected-resource/mcp'],
        ['GET', '/.well-known/oauth-authorization-server'],
        ['GET', '/.well-known/openid-configuration'],
        ['GET', '/mcp/.well-known/oauth-protected-resource'],
        ['GET', '/mcp/'],
        ['POST', '/mcp/'],
        ['GET', '/authorize'],
        ['POST', '/token'],
        ['POST', '/register'],
      ];
      for (const authorization of [undefined, 'Bearer amt_not_a_real_token_value_xxxxxxxxxxxx']) {
        for (const [method, url] of probes) {
          const r = await h.app.inject({ method: method as 'GET', url, headers: authorization ? { authorization } : {}, ...(method === 'POST' ? { payload: { client_name: 'Claude' } } : {}) });
          expect(r.statusCode, `${method} ${url}`).toBe(404);
          expect(r.headers['content-type'], url).toContain('application/problem+json');
          expect(r.json(), url).toMatchObject({ type: 'https://ancestry-manager.dev/errors/not-found' });
        }
      }
      // The web app itself still loads without a login (it shows the sign-in page).
      expect((await h.app.inject({ method: 'GET', url: '/people' })).headers['content-type']).toContain('text/html');
    } finally {
      vi.unstubAllEnvs();
      await rm(spa, { recursive: true, force: true });
    }
  });

  it('imports the Story 11.4 Settings token as an owner token; the old value keeps working on /mcp; idempotent', async () => {
    h = await harness();
    const old = (await h.settings.generateToken()).token; // made in local mode before auth was turned on
    expect(await importLegacySettingsToken(h.store, h.settings)).toBe('imported');
    // the hash stays in mcp-http.json (local mode keeps working if auth is turned off)
    expect(h.settings.storedTokenForImport()?.sha256).toBe(sha256Hex(old));
    const rows = h.store.listAllTokens();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: h.ids.olive, name: 'Imported shared token', source: 'imported_11_4', hint: old.slice(-4) });
    expect(rows[0]!.token_sha256).toBe(sha256Hex(old));
    const c = await mcpClient(h.url, old);
    const expected = Object.entries(MCP_PERMISSIONS).filter(([, cap]) => ['read', 'review', 'write', 'approve'].includes(cap)).length;
    expect((await c.listTools()).tools.length).toBe(expected); // tokens never hold maintenance or export
    await c.close();
    expect(await importLegacySettingsToken(h.store, h.settings)).toBe('already'); // no duplicate
    expect(h.store.listAllTokens()).toHaveLength(1);
    expect(h.store.listAudit().some((r) => r.action === 'token.imported')).toBe(true);
  });

  it('imports right after setup creates the first owner (real wiring)', async () => {
    h = await harness({ withUsers: false });
    const old = (await h.settings.generateToken()).token;
    const warn: string[] = [];
    await wireLegacyTokenImport(h.rt, h.settings, { info: () => undefined, warn: (_o, m) => warn.push(String(m)) })(); // no owner yet: nothing
    const r = await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: 'ABCD-EF12', username: 'boss', display_name: 'Boss', password: PW } });
    expect(r.statusCode, r.body).toBe(200);
    const rows = h.store.listAllTokens();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_sha256).toBe(sha256Hex(old));
    expect(warn.join(' ')).toMatch(/OWNER token/);
  });

  it('import also runs when an owner is re-enabled; a token that wasn’t imported is refused on /mcp', async () => {
    h = await harness();
    h.store.db.prepare("UPDATE users SET role = 'editor' WHERE id = ?").run(h.ids.olive!); // simulate: no active owner at startup
    const old = (await h.settings.generateToken()).token;
    await wireLegacyTokenImport(h.rt, h.settings, { info: () => undefined, warn: () => undefined })();
    expect(h.store.listAllTokens()).toHaveLength(0);
    const r = await h.app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${old}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(r.statusCode).toBe(401);
    // the owner comes back through the users API → the import runs
    h.store.createUser({ username: 'temp', display_name: 'T', role: 'owner', password_hash: await hashPassword(PW) });
    const t = await h.login('temp');
    const back = await h.app.inject({ method: 'PATCH', url: `/api/users/${h.ids.olive}`, headers: { cookie: `${SESSION_COOKIE}=${t.cookie}`, origin: ORIGIN, 'x-csrf-token': t.csrf }, payload: { role: 'owner' } });
    expect(back.statusCode, back.body).toBe(200);
    expect(h.store.listAllTokens().map((x) => x.source)).toEqual(['imported_11_4']);
  });

  it('a password reset revokes the user’s tokens; tokens pause while a temporary password is pending', async () => {
    h = await harness();
    const t = issueToken(h.store, { userId: h.ids.eddie!, name: 'agent', scopes: ['read'], expiresDays: 30 });
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(t.plain) })).statusCode).toBe(200);
    h.store.setPassword(h.ids.eddie!, await hashPassword('temporary pass phrase'), true); // pending temporary password
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(t.plain) })).statusCode).toBe(401);
    h.store.setPassword(h.ids.eddie!, await hashPassword(PW), false);
    expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: bearer(t.plain) })).statusCode).toBe(200);
    const olive = await h.login('olive');
    const rs = await h.app.inject({ method: 'POST', url: `/api/users/${h.ids.eddie}/reset_password`, headers: { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf } });
    expect(rs.statusCode).toBe(200);
    expect(h.store.getToken(t.row.id)!.revoked_at).not.toBeNull();
  });

  // Story 35.2 (owner's decision 2027-01-01) — a token's `approve` is the switch for direct writes.
  // This case replaces the 27.4 pin that let a write-only token change main directly as the person.
  it('35.2: a write-only token’s direct write is staged for review, attributed to the token', async () => {
    h = await harness();
    const t = issueToken(h.store, { userId: h.ids.eddie!, name: 'direct agent', scopes: ['read', 'write'], expiresDays: 30 });
    const r = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: bearer(t.plain), payload: { display_name: 'Direct Tok', direct_execute: true } });
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json() as { status: string; request_id: string; detail?: string; person_id?: string };
    expect(body).toMatchObject({ status: 'staged', detail: expect.stringMatching(/staged for review/) });
    expect(body.person_id).toBeUndefined();
    expect(await lastMessage(h.repo)).toContain(`Via-Token: direct agent (${t.row.id})`);
    expect(await lastAuthor(h.repo)).toBe('Eddie Editor <eddie@example.test>');
    expect((await git(h.repo, ['ls-files', 'people'])).trim()).toBe(''); // main unchanged
    const rel = (await git(h.repo, ['ls-files', 'staging'])).split('\n').find((l) => l.includes(body.request_id))!;
    const fm = parseStagingFile(await readFile(path.join(h.repo, rel), 'utf8')).frontmatter as unknown as { proposed_by: Record<string, unknown> };
    expect(fm.proposed_by).toEqual({ kind: 'agent', model: 'claude-test', version: '2026-12-25', prompt_template_id: 'tok-v1', user: 'eddie' });
    // an `allowDirect` route (registerWriteRoute) and the portrait route follow the same rule
    const al = await h.app.inject({ method: 'POST', url: '/api/create_album', headers: bearer(t.plain), payload: { title: 'Picnic 1921', direct_execute: true } });
    expect(al.json(), al.body).toMatchObject({ status: 'staged', detail: expect.stringMatching(/can't approve/) });
    expect((await git(h.repo, ['ls-files', 'albums'])).trim()).toBe('');
    const pt = await h.app.inject({ method: 'POST', url: '/api/attach_portrait_to_person', headers: bearer(t.plain), payload: { person_id: 'P-01JAAAAAAAAAAAAAAAAAAAAAAA', attachment_id: 'portrait.jpg', direct_execute: true } });
    expect(pt.json(), pt.body).toMatchObject({ status: 'staged' });
    // the same token without direct_execute answers the same way (one rule for HTTP and MCP)
    const plain = await h.app.inject({ method: 'POST', url: '/api/create_album', headers: bearer(t.plain), payload: { title: 'Harvest 1922' } });
    expect(plain.json()).toMatchObject({ status: 'staged' });
    // …and the web app's human-ui shim from a token is still the agent, never the person
    const shim = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: { authorization: `Bearer ${t.plain}`, 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'web' }, payload: { display_name: 'Shim Tok', direct_execute: true } });
    expect(shim.json()).toMatchObject({ status: 'staged' });
    const shimRel = (await git(h.repo, ['ls-files', 'staging'])).split('\n').find((l) => l.includes((shim.json() as { request_id: string }).request_id))!;
    expect((parseStagingFile(await readFile(path.join(h.repo, shimRel), 'utf8')).frontmatter as unknown as { proposed_by: { kind: string } }).proposed_by.kind).toBe('agent');
  });

  it('35.2: a token with approve writes main directly, recorded as the token (agent + user, Via-Token), never as a person', async () => {
    h = await harness();
    const t = issueToken(h.store, { userId: h.ids.eddie!, name: 'trusted agent', scopes: ['read', 'write', 'approve'], expiresDays: 30 });
    const agentProv = { kind: 'agent', model: 'claude-test', version: '2026-12-25', prompt_template_id: 'tok-v1', user: 'eddie' };
    const r = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: bearer(t.plain), payload: { display_name: 'Direct Tok', direct_execute: true } });
    expect(r.statusCode, r.body).toBe(200);
    const { person_id, status } = r.json() as { person_id: string; status: string };
    expect(status).toBe('created');
    expect(await lastMessage(h.repo)).toContain(`Via-Token: trusted agent (${t.row.id})`);
    expect(await lastAuthor(h.repo)).toBe('Eddie Editor <eddie@example.test>');
    const person = await readFile(path.join(h.repo, 'people', `${person_id}.md`), 'utf8');
    expect(person).not.toMatch(/kind: human/);
    expect(person).toMatch(/model: claude-test/);
    // an `allowDirect` route
    const al = await h.app.inject({ method: 'POST', url: '/api/create_album', headers: bearer(t.plain), payload: { title: 'Picnic 1921', direct_execute: true } });
    expect(al.json(), al.body).toMatchObject({ status: 'applied', album_id: expect.stringMatching(/^AL-/) });
    const album = await readFile(path.join(h.repo, 'albums', `${(al.json() as { album_id: string }).album_id}.md`), 'utf8');
    expect(album).not.toMatch(/kind: human/);
    // the portrait route: its apply stamps updated_by, which must be the token's too
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(path.join(h.repo, 'attachments', 'img'), { recursive: true });
    await writeFile(path.join(h.repo, 'attachments', 'img', 'portrait.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const pt = await h.app.inject({ method: 'POST', url: '/api/attach_portrait_to_person', headers: bearer(t.plain), payload: { person_id, attachment_id: 'portrait.jpg', direct_execute: true } });
    expect(pt.json(), pt.body).toMatchObject({ status: 'attached' });
    const { parseFrontmatter } = await import('@otlet/core');
    const fm = parseFrontmatter(await readFile(path.join(h.repo, 'people', `${person_id}.md`), 'utf8')).frontmatter as Record<string, unknown>;
    expect(fm.created_by).toEqual(agentProv);
    expect(fm.updated_by).toEqual(agentProv);
    expect(await lastMessage(h.repo)).toContain(`Via-Token: trusted agent (${t.row.id})`);
  });

  // Story 35.7 — an edit of a staged payload is committed and attributed like any change: the person for a
  // session, the token (agent + user, Via-Token) for a token; a request id is only replayed to its principal.
  it('35.7: update_staged_payload commits the edit as the person or the token, and replays only to its principal', async () => {
    h = await harness();
    const writer = issueToken(h.store, { userId: h.ids.eddie!, name: 'writer', scopes: ['read', 'write'], expiresDays: 30 });
    const trusted = issueToken(h.store, { userId: h.ids.eddie!, name: 'trusted', scopes: ['read', 'write', 'approve'], expiresDays: 30 });
    const staged = await h.app.inject({ method: 'POST', url: '/api/create_source', headers: bearer(writer.plain), payload: { image_local_path: 'attachments/img/letter.jpg' } });
    expect(staged.json(), staged.body).toMatchObject({ status: 'staged' });
    const stagedId = (staged.json() as { request_id: string }).request_id;
    const rel = (await git(h.repo, ['ls-files', 'staging'])).split('\n').find((l) => l.includes(stagedId))!;
    const atHead = async () => parseStagingFile(await git(h.repo, ['show', `HEAD:${rel}`])).frontmatter as unknown as Record<string, unknown>;
    const HUMAN_UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'web' };

    // a session: the person
    const olive = await h.login('olive');
    const os = { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf, ...HUMAN_UI };
    const rid = newRequestId();
    const edit = await h.app.inject({ method: 'POST', url: '/api/update_staged_payload', headers: { ...os, 'x-request-id': rid }, payload: { staged_request_id: stagedId, op: 'create_source', patch: { tags: ['letters'] } } });
    expect(edit.statusCode, edit.body).toBe(200);
    expect(await git(h.repo, ['status', '--porcelain'])).toBe('');
    expect(await lastAuthor(h.repo)).toBe('Olive Owner <olive@example.test>');
    expect((await atHead()).updated_by).toEqual({ kind: 'human', user: 'olive' });
    expect(await lastMessage(h.repo)).toMatch(/^provenance: human$/m);
    expect((await atHead()).proposed_by).toMatchObject({ kind: 'agent', model: 'claude-test' });

    // another principal retrying that request id: refused, nothing replayed
    const theirs = await h.app.inject({ method: 'POST', url: '/api/update_staged_payload', headers: { ...bearer(trusted.plain), 'x-request-id': rid }, payload: { staged_request_id: stagedId, op: 'create_source', patch: { tags: ['letters'] } } });
    expect(theirs.statusCode).toBe(409);
    expect(theirs.json()).toMatchObject({ code: 'request_id_reused' });

    // a token: the agent provenance with its user, Via-Token
    const byToken = await h.app.inject({ method: 'POST', url: '/api/update_staged_payload', headers: bearer(trusted.plain), payload: { staged_request_id: stagedId, op: 'create_source', patch: { tags: ['letters', 'family'] } } });
    expect(byToken.statusCode, byToken.body).toBe(200);
    expect(await lastMessage(h.repo)).toContain(`Via-Token: trusted (${trusted.row.id})`);
    expect(await lastMessage(h.repo)).toMatch(/^provenance: agent:claude-test@2026-12-25\/tok-v1$/m);
    expect(await lastAuthor(h.repo)).toBe('Eddie Editor <eddie@example.test>');
    expect((await atHead()).updated_by).toEqual({ kind: 'agent', model: 'claude-test', version: '2026-12-25', prompt_template_id: 'tok-v1', user: 'eddie' });
    expect(((await atHead()).payload as { tags: string[] }).tags).toEqual(['letters', 'family']);
  });

  // Story 35.4 — a `_request_id` retry answers what happened the first time; a retry whose write mode
  // changed (the token's approve, here two tokens of one account with one request id) is 409.
  it('35.4: a direct retry answers the first ids; a retry that flips between staged and direct is 409', async () => {
    h = await harness();
    const writer = issueToken(h.store, { userId: h.ids.eddie!, name: 'writer', scopes: ['read', 'write'], expiresDays: 30 });
    const trusted = issueToken(h.store, { userId: h.ids.eddie!, name: 'trusted', scopes: ['read', 'write', 'approve'], expiresDays: 30 });
    const rid = () => newRequestId();
    const post = (token: string, requestId: string, payload: Record<string, unknown>, url = '/api/create_album') =>
      h.app.inject({ method: 'POST', url, headers: { ...bearer(token), 'x-request-id': requestId }, payload });
    const files = async (dir: string) => (await git(h.repo, ['ls-files', dir])).split('\n').filter(Boolean);

    // direct → direct: the first call's album id, nothing applied twice
    const r1 = rid();
    const first = await post(trusted.plain, r1, { title: 'Picnic 1921', direct_execute: true });
    expect(first.json(), first.body).toMatchObject({ status: 'applied', album_id: expect.stringMatching(/^AL-/) });
    const again = await post(trusted.plain, r1, { title: 'Picnic 1921', direct_execute: true });
    expect(again.headers['x-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(await files('albums')).toHaveLength(1);
    // the same id with other arguments
    const other = await post(trusted.plain, r1, { title: 'Harvest 1922', direct_execute: true });
    expect(other.statusCode).toBe(409);
    expect(other.json()).toMatchObject({ code: 'request_id_reused' });
    // direct → staged (the retry comes from a token that can't approve): 409, nothing staged
    const flipped = await post(writer.plain, r1, { title: 'Picnic 1921', direct_execute: true });
    expect(flipped.statusCode, flipped.body).toBe(409);
    expect(flipped.json()).toMatchObject({ code: 'request_mode_changed', detail: expect.stringMatching(/applied directly the first time/) });
    expect(await files('staging')).toHaveLength(0);

    // staged → direct (the retry comes from a token that can approve): 409, nothing applied
    const r2 = rid();
    const staged = await post(writer.plain, r2, { title: 'Wedding 1930', direct_execute: true });
    expect(staged.json(), staged.body).toMatchObject({ status: 'staged' });
    const toDirect = await post(trusted.plain, r2, { title: 'Wedding 1930', direct_execute: true });
    expect(toDirect.statusCode, toDirect.body).toBe(409);
    expect(toDirect.json()).toMatchObject({ code: 'request_mode_changed', detail: expect.stringMatching(/staged for review the first time/) });
    expect(await files('albums')).toHaveLength(1);
    // …and the staged retry still answers staged
    expect((await post(writer.plain, r2, { title: 'Wedding 1930', direct_execute: true })).json()).toMatchObject({ status: 'staged' });

    // create_person's own direct route: the first person_id; staged → direct is 409 there too
    const r3 = rid();
    const p1 = await post(trusted.plain, r3, { display_name: 'Reppot, Ida', direct_execute: true }, '/api/create_person');
    expect(p1.json(), p1.body).toMatchObject({ status: 'created', person_id: expect.stringMatching(/^P-/) });
    const p2 = await post(trusted.plain, r3, { display_name: 'Reppot, Ida', direct_execute: true }, '/api/create_person');
    expect(p2.json()).toEqual(p1.json());
    expect(await files('people')).toHaveLength(1);
    const r4 = rid();
    expect((await post(writer.plain, r4, { display_name: 'Reppot, Emil', direct_execute: true }, '/api/create_person')).json()).toMatchObject({ status: 'staged' });
    const p4 = await post(trusted.plain, r4, { display_name: 'Reppot, Emil', direct_execute: true }, '/api/create_person');
    expect(p4.json(), p4.body).toMatchObject({ code: 'request_mode_changed' });
    expect(await files('people')).toHaveLength(1);
  });

  it('review 35.4: replays go only to the principal that made the call; a staged call is known after review; a concurrent retry waits', async () => {
    h = await harness();
    const writer = issueToken(h.store, { userId: h.ids.eddie!, name: 'writer', scopes: ['read', 'write'], expiresDays: 30 });
    const trusted = issueToken(h.store, { userId: h.ids.eddie!, name: 'trusted', scopes: ['read', 'write', 'approve'], expiresDays: 30 });
    const olive = issueToken(h.store, { userId: h.ids.olive!, name: 'olive', scopes: ['read', 'write', 'approve'], expiresDays: 30 });
    const oliveWriter = issueToken(h.store, { userId: h.ids.olive!, name: 'olive writer', scopes: ['read', 'write'], expiresDays: 30 });
    const post = (token: string, requestId: string, payload: Record<string, unknown>) =>
      h.app.inject({ method: 'POST', url: '/api/create_album', headers: { ...bearer(token), 'x-request-id': requestId }, payload });
    const albums = async () => (await git(h.repo, ['ls-files', 'albums'])).split('\n').filter(Boolean).length;

    // Another account's request id: refused, without naming what it was used for, and nothing replayed or applied.
    const r1 = newRequestId();
    const first = await post(trusted.plain, r1, { title: 'Picnic 1921', direct_execute: true });
    expect(first.json(), first.body).toMatchObject({ status: 'applied' });
    const other = await post(olive.plain, r1, { title: 'Picnic 1921', direct_execute: true });
    expect(other.statusCode, other.body).toBe(409);
    expect(other.json()).toMatchObject({ code: 'request_id_reused' });
    expect(other.body).not.toContain('create_album');
    expect(other.body).not.toContain(String(first.json().album_id));
    // …also when that account's call is staged now.
    const otherStaged = await post(oliveWriter.plain, r1, { title: 'Picnic 1921', direct_execute: true });
    expect(otherStaged.statusCode, otherStaged.body).toBe(409);
    expect(otherStaged.json()).toMatchObject({ code: 'request_id_reused' });
    expect(otherStaged.body).not.toContain('create_album');
    expect(await albums()).toBe(1);

    // Staged, then reviewed (its staged-write row is gone), then retried directly: still "was staged".
    const r2 = newRequestId();
    expect((await post(writer.plain, r2, { title: 'Wedding 1930', direct_execute: true })).json()).toMatchObject({ status: 'staged' });
    const ap = await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: bearer(trusted.plain), payload: { staged_request_id: r2, human_reasoning: 'ok' } });
    expect(ap.statusCode, ap.body).toBe(200);
    const afterReview = await post(trusted.plain, r2, { title: 'Wedding 1930', direct_execute: true });
    expect(afterReview.statusCode, afterReview.body).toBe(409);
    expect(afterReview.json()).toMatchObject({ code: 'request_mode_changed', detail: expect.stringMatching(/staged for review the first time/) });
    expect(await albums()).toBe(2);

    // Staged, then a direct call with other arguments under the same id: another call, not a mode change.
    const r3 = newRequestId();
    expect((await post(writer.plain, r3, { title: 'Harvest 1922', direct_execute: true })).json()).toMatchObject({ status: 'staged' });
    const otherArgs = await post(trusted.plain, r3, { title: 'Christening 1923', direct_execute: true });
    expect(otherArgs.statusCode, otherArgs.body).toBe(409);
    expect(otherArgs.json()).toMatchObject({ code: 'request_id_reused' });
    expect(await albums()).toBe(2);

    // A retry sent while the first call still runs: the same answer, one album.
    const r4 = newRequestId();
    const [a, b] = await Promise.all([post(trusted.plain, r4, { title: 'Summer 1925', direct_execute: true }), post(trusted.plain, r4, { title: 'Summer 1925', direct_execute: true })]);
    expect(a.json(), a.body).toMatchObject({ status: 'applied' });
    expect(b.json()).toEqual(a.json());
    expect(await albums()).toBe(3);
  });

  it('35.2: a person’s session still applies at once, recorded as the person', async () => {
    h = await harness();
    const olive = await h.login('olive');
    const s = { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf, 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'web' };
    const r = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: s, payload: { display_name: 'Session Person', direct_execute: true } });
    expect(r.json(), r.body).toMatchObject({ status: 'created' });
    const { parseFrontmatter } = await import('@otlet/core');
    const fm = parseFrontmatter(await readFile(path.join(h.repo, 'people', `${(r.json() as { person_id: string }).person_id}.md`), 'utf8')).frontmatter as Record<string, unknown>;
    expect(fm.created_by).toEqual({ kind: 'human', user: 'olive' });
    expect(await lastMessage(h.repo)).not.toContain('Via-Token');
    const al = await h.app.inject({ method: 'POST', url: '/api/create_album', headers: s, payload: { title: 'Session Album', direct_execute: true } });
    expect(al.json(), al.body).toMatchObject({ status: 'applied' });
  });

  // Review 35.2 — the owner's rule on writes with no staged form, approvals and buildPayload provenance.
  it('35.2 review: deleting records needs a token that can approve; the delete is recorded as the token', async () => {
    h = await harness();
    const trusted = issueToken(h.store, { userId: h.ids.eddie!, name: 'trusted agent', scopes: ['read', 'write', 'approve'], expiresDays: 30 });
    const writer = issueToken(h.store, { userId: h.ids.eddie!, name: 'writer agent', scopes: ['read', 'write'], expiresDays: 30 });
    const al = await h.app.inject({ method: 'POST', url: '/api/create_album', headers: bearer(trusted.plain), payload: { title: 'Picnic 1921', direct_execute: true } });
    const albumId = (al.json() as { album_id: string }).album_id;
    const co = await h.app.inject({ method: 'POST', url: '/api/create_collection', headers: bearer(trusted.plain), payload: { title: 'Letters', direct_execute: true } });
    const collectionId = (co.json() as { collection_id: string }).collection_id;
    for (const url of [`/api/albums/${albumId}`, `/api/collections/${collectionId}`, '/api/photos/PH-01JAAAAAAAAAAAAAAAAAAAAAAA']) {
      const r = await h.app.inject({ method: 'DELETE', url, headers: bearer(writer.plain) });
      expect(r.statusCode, r.body).toBe(403);
      expect((r.json() as { detail: string }).detail).toMatch(/can't approve, so it can't delete records/);
    }
    expect((await git(h.repo, ['ls-files', 'albums'])).trim()).not.toBe('');
    // saved views are lists, not records: a write-only token still removes its own
    const sv = await h.app.inject({ method: 'DELETE', url: '/api/saved_views/TV-01JAAAAAAAAAAAAAAAAAAAAAAA', headers: bearer(writer.plain) });
    expect(sv.statusCode).not.toBe(403);
    // a token that can approve deletes, attributed to the token
    const del = await h.app.inject({ method: 'DELETE', url: `/api/albums/${albumId}`, headers: bearer(trusted.plain) });
    expect(del.statusCode, del.body).toBeLessThan(300);
    expect((await git(h.repo, ['ls-files', 'albums'])).trim()).toBe('');
    expect(await lastMessage(h.repo)).toContain(`Via-Token: trusted agent (${trusted.row.id})`);
    expect(await lastMessage(h.repo)).not.toMatch(/^Provenance: human/m);
  });

  it('35.2 review: to-dos and uploads stay direct for tokens, recorded as the token (the call’s agent, else the token)', async () => {
    h = await harness();
    const olive = await h.login('olive');
    const s = { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf, 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'web' };
    const person_id = ((await h.app.inject({ method: 'POST', url: '/api/create_person', headers: s, payload: { display_name: 'Vogt, Ida', direct_execute: true } })).json() as { person_id: string }).person_id;
    const writer = issueToken(h.store, { userId: h.ids.eddie!, name: 'writer agent', scopes: ['read', 'write'], expiresDays: 30 });
    const { parseFrontmatter } = await import('@otlet/core');
    const todoBy = async (id: string) => (parseFrontmatter(await readFile(path.join(h.repo, 'todos', `${id}.md`), 'utf8')).frontmatter as Record<string, unknown>).created_by;
    const a = await h.app.inject({ method: 'POST', url: '/api/todos', headers: bearer(writer.plain), payload: { subject: person_id, title: 'Find the birth record', kind: 'missing' } });
    expect(a.statusCode, a.body).toBe(201);
    expect(await todoBy((a.json() as { todo: { id: string } }).todo.id)).toEqual({ kind: 'agent', model: 'claude-test', version: '2026-12-25', prompt_template_id: 'tok-v1', user: 'eddie' });
    const b = await h.app.inject({ method: 'POST', url: '/api/todos', headers: { authorization: `Bearer ${writer.plain}` }, payload: { subject: person_id, title: 'Find the marriage record', kind: 'missing' } });
    expect(b.statusCode, b.body).toBe(201);
    expect(await todoBy((b.json() as { todo: { id: string } }).todo.id)).toEqual({ kind: 'agent', model: 'personal-token', version: '1', prompt_template_id: 'personal-token-v1', user: 'eddie' });
    expect(await lastMessage(h.repo)).toContain(`Via-Token: writer agent (${writer.row.id})`);
    // the web app's own to-do stays the person
    const c = await h.app.inject({ method: 'POST', url: '/api/todos', headers: s, payload: { subject: person_id, title: 'Check the census', kind: 'missing' } });
    expect(await todoBy((c.json() as { todo: { id: string } }).todo.id)).toEqual({ kind: 'human', user: 'olive' });
  });

  it('35.2 review: a token’s approval stamps the records it changes as the token, over HTTP and MCP', async () => {
    h = await harness();
    const olive = await h.login('olive');
    const s = { cookie: `${SESSION_COOKIE}=${olive.cookie}`, origin: ORIGIN, 'x-csrf-token': olive.csrf, 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'web' };
    const person_id = ((await h.app.inject({ method: 'POST', url: '/api/create_person', headers: s, payload: { display_name: 'Vogt, Ida', direct_execute: true } })).json() as { person_id: string }).person_id;
    const writer = issueToken(h.store, { userId: h.ids.eddie!, name: 'writer agent', scopes: ['read', 'write'], expiresDays: 30 });
    const trusted = issueToken(h.store, { userId: h.ids.eddie!, name: 'trusted agent', scopes: ['read', 'write', 'approve'], expiresDays: 30 });
    const { parseFrontmatter } = await import('@otlet/core');
    const personFile = async () => readFile(path.join(h.repo, 'people', `${person_id}.md`), 'utf8');
    const stage = async (tag: string) => ((await h.app.inject({ method: 'POST', url: '/api/update_person_metadata', headers: bearer(writer.plain), payload: { entity_id: person_id, frontmatter: { tags: [tag] } } })).json() as { request_id: string }).request_id;
    // HTTP, no x-ai-* headers on the approval: the token's own provenance
    const r1 = await stage('first');
    const ok = await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: { authorization: `Bearer ${trusted.plain}` }, payload: { staged_request_id: r1, human_reasoning: 'ok' } });
    expect(ok.statusCode, ok.body).toBe(200);
    const f1 = await personFile();
    expect(parseFrontmatter(f1).frontmatter.updated_by).toEqual({ kind: 'agent', model: 'personal-token', version: '1', prompt_template_id: 'personal-token-v1', user: 'eddie' });
    expect(f1).not.toMatch(/&ref|\*ref/);
    // MCP approval
    const r2 = await stage('second');
    const m = await mcpClient(h.url, trusted.plain);
    const res = await m.callTool({ name: 'approve_staged_write', arguments: { staged_request_id: r2, human_reasoning: 'ok' } });
    expect(res.isError, JSON.stringify(res.content)).toBeFalsy();
    await m.close();
    const fm2 = parseFrontmatter(await personFile()).frontmatter as Record<string, unknown>;
    expect(fm2.tags).toEqual(['second']);
    expect(fm2.updated_by).toMatchObject({ kind: 'agent', user: 'eddie' });
    // a person's approval is still the person
    const r3 = await stage('third');
    const byOlive = await h.app.inject({ method: 'POST', url: '/api/approve_staged_write', headers: s, payload: { staged_request_id: r3, human_reasoning: 'ok' } });
    expect(byOlive.statusCode, byOlive.body).toBe(200);
    expect(parseFrontmatter(await personFile()).frontmatter.updated_by).toEqual({ kind: 'human', user: 'olive' });
  });

  it('35.2 review: an approve token’s direct create_attachment records created_by with its user; human-ui from a token is never the person', async () => {
    h = await harness();
    const trusted = issueToken(h.store, { userId: h.ids.eddie!, name: 'trusted agent', scopes: ['read', 'write', 'approve'], expiresDays: 30 });
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082', 'hex');
    const m = await mcpClient(h.url, trusted.plain);
    const up = await m.callTool({ name: 'upload_attachment', arguments: { filename: 'scan.png', content_base64: png.toString('base64') } });
    expect(up.isError, JSON.stringify(up.content)).toBeFalsy();
    await m.close();
    const u = JSON.parse((up.content as Array<{ text: string }>)[0]!.text) as Record<string, unknown>;
    const { attachment_id, kind, mime, local_path, sha256, size_bytes } = u;
    const ca = await h.app.inject({ method: 'POST', url: '/api/create_attachment', headers: bearer(trusted.plain), payload: { attachment_id, kind, mime, local_path, sha256, size_bytes, direct_execute: true } });
    expect(ca.json(), ca.body).toMatchObject({ status: 'applied' });
    const { parseFrontmatter, readEntity } = await import('@otlet/core');
    const att = (await readEntity(h.repo, 'attachment', String(attachment_id))).frontmatter as Record<string, unknown>;
    expect(att.created_by).toEqual({ kind: 'agent', model: 'claude-test', version: '2026-12-25', prompt_template_id: 'tok-v1', user: 'eddie' });
    // the web app's human-ui shim sent by a token: recorded as the token, never as "you"
    const shim = { authorization: `Bearer ${trusted.plain}`, 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'web' };
    const r = await h.app.inject({ method: 'POST', url: '/api/create_person', headers: shim, payload: { display_name: 'Shim Tok', direct_execute: true } });
    const fm = parseFrontmatter(await readFile(path.join(h.repo, 'people', `${(r.json() as { person_id: string }).person_id}.md`), 'utf8')).frontmatter as Record<string, unknown>;
    expect(fm.created_by).toEqual({ kind: 'agent', model: 'personal-token', version: '1', prompt_template_id: 'personal-token-v1', user: 'eddie' });
    expect(await lastMessage(h.repo)).not.toContain('human-ui');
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

  it('owner-only screens answer when the server is opened by its LAN address (Docker on Unraid)', async () => {
    h = await harness();
    const lan = { host: '192.168.1.20:3000' };
    const olive = await h.login('olive');
    const owner = { ...lan, cookie: `${SESSION_COOKIE}=${olive.cookie}` };
    const mcp = await h.app.inject({ method: 'GET', url: '/api/settings/mcp', headers: owner });
    expect(mcp.statusCode, mcp.body).toBe(200);
    expect(mcp.json()).toMatchObject({ auth_mode: true });
    // Storage maintenance: no host refusal (this harness has no blob store, hence 404)
    const audit = await h.app.inject({ method: 'GET', url: '/api/blobs/audit', headers: { ...owner, 'x-forwarded-for': '192.168.1.5' } });
    expect(audit.statusCode, audit.body).toBe(404);
    expect(audit.body).toContain('no blob store');
    // still owner-only
    const vera = await h.login('vera');
    const viewer = { ...lan, cookie: `${SESSION_COOKIE}=${vera.cookie}` };
    expect((await h.app.inject({ method: 'GET', url: '/api/settings/mcp', headers: viewer })).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'GET', url: '/api/blobs/audit', headers: viewer })).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'GET', url: '/api/settings/mcp', headers: lan })).statusCode).toBe(401);
    // a cross-site page still can't drive the maintenance routes
    expect((await h.app.inject({ method: 'GET', url: '/api/blobs/audit', headers: { ...owner, 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403);
  });
});

describe('startup and helpers', () => {
  it('MCP_HTTP_TOKEN with auth on refuses to start; fine in local mode', () => {
    expect(() => assertNoSharedMcpTokenInAuthMode(resolveAuthMode({ OTLET_AUTH: 'on' }), { MCP_HTTP_TOKEN: 'x'.repeat(40) })).toThrow(AuthModeError);
    expect(() => assertNoSharedMcpTokenInAuthMode(resolveAuthMode({ OTLET_AUTH: 'on' }), { MCP_HTTP_TOKEN: 'x'.repeat(40) })).toThrow(/personal token/);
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
    expect(parseBearer('Basic abc')).toEqual({ kind: 'none' }); // other schemes are ignored (owner's decision)
    expect(parseBearer('Bearer short')).toEqual({ kind: 'invalid' });
    expect(parseBearer('Bearer')).toEqual({ kind: 'invalid' });
    expect(parseBearer(['Bearer a', 'Bearer b'])).toEqual({ kind: 'invalid' });
    expect(parseBearer(['Basic a', 'Basic b'])).toEqual({ kind: 'none' });
  });

  it('a token name can’t inject a second trailer or hide behind direction marks', () => {
    expect(viaTokenTrailerArgs({ name: 'n', email: 'e@x', viaToken: 'agent\nDecided-By: someone' })).toEqual(['--trailer', 'Via-Token: agent Decided-By: someone']);
    expect(viaTokenTrailerArgs({ name: 'n', email: 'e@x', viaToken: 'a\u202Eb' })).toEqual(['--trailer', 'Via-Token: a b']);
    expect(viaTokenTrailerArgs({ name: 'n', email: 'e@x' })).toEqual([]);
  });
});
