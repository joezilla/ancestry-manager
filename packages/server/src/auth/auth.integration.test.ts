import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { AuthStore, BatchCommitBuffer, IndexDatabase, SchemaValidator, StagedWritesEventHub, gitInit, hashPassword, initializeDataRepo, issueToken, type Principal } from '@otlet/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { createAuthRuntime, SESSION_COOKIE, type AuthRuntime } from './plugin.js';
import { startAuth } from './startup.js';
import { resolveAuthMode, type AuthMode } from './mode.js';
import { allowed, capabilityFor } from './permissions.js';

/**
 * Story 27.2 — auth mode end to end through buildApp + inject: setup, login,
 * sessions, CSRF, throttling, roles, users API, audit, and that no
 * secret reaches a log line or the audit table.
 */

const ORIGIN = 'http://localhost:80';
const OWNER_PW = 'owner pass phrase 1';
const SETUP_CODE = 'ABCD-EF12';

interface Harness {
  app: FastifyInstance;
  rt: AuthRuntime;
  store: AuthStore;
  logs: string[];
  clock: { t: number };
  cleanup: () => Promise<void>;
}

async function harness(opts: { mode?: Partial<AuthMode>; withOwner?: boolean } = {}): Promise<Harness> {
  const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-auth-int-'));
  await initializeDataRepo(dataRepoRoot);
  await gitInit(dataRepoRoot);
  const index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  const logs: string[] = [];
  const logger = pino({ level: 'info' }, { write: (s: string) => logs.push(s) });
  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    logger,
    identity: { name: 'Test', email: 'owner@example.test' },
    port: 0,
    now: () => new Date().toISOString(),
  };
  const clock = { t: Date.parse('2026-12-25T10:00:00.000Z') };
  const store = AuthStore.openInMemory({ now: () => new Date(clock.t) });
  const mode = { ...resolveAuthMode({ OTLET_AUTH: 'on' }), ...opts.mode };
  const rt = createAuthRuntime({ store, mode, logger, setupCode: () => (store.countActiveOwners() === 0 ? SETUP_CODE : null), ownerCommitEmail: 'owner@example.test' });
  if (opts.withOwner !== false) store.createUser({ username: 'owner', display_name: 'Owner', role: 'owner', password_hash: await hashPassword(OWNER_PW) });
  const app = await buildApp({ ctx, registry: buildDefaultRegistry(), auth: rt });
  return {
    app,
    rt,
    store,
    logs,
    clock,
    cleanup: async () => {
      await app.close();
      store.close();
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    },
  };
}

function cookieOf(res: LightMyRequestResponse): string | undefined {
  const c = res.cookies.find((x) => x.name === SESSION_COOKIE);
  return c?.value;
}

async function login(h: Harness, username: string, password: string, remoteAddress = '127.0.0.1'): Promise<{ cookie: string; csrf: string; res: LightMyRequestResponse }> {
  const res = await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { username, password }, remoteAddress });
  const body = res.json() as { csrf_token: string };
  return { cookie: cookieOf(res) ?? '', csrf: body.csrf_token, res };
}

const authed = (cookie: string, csrf?: string, extra: Record<string, string> = {}) => ({
  cookie: `${SESSION_COOKIE}=${cookie}`,
  origin: ORIGIN,
  ...(csrf ? { 'x-csrf-token': csrf } : {}),
  ...extra,
});

describe('local mode (auth off) is unchanged', () => {
  it('no auth routes, same route list as an app built without auth', async () => {
    const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-auth-off-'));
    await initializeDataRepo(dataRepoRoot);
    await gitInit(dataRepoRoot);
    const index = await IndexDatabase.openInMemory();
    const validator = new SchemaValidator();
    await validator.init();
    const ctx = { dataRepoRoot, index, validator, eventHub: new StagedWritesEventHub(), batchCommitBuffer: new BatchCommitBuffer(), logger: pino({ level: 'silent' }), port: 0, now: () => new Date().toISOString() } as ServerContext;
    const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
    await app.ready();
    const routes = app.printRoutes({ commonPrefix: false });
    // AC 2: exactly today's route list (local-mode-routes.txt was taken before
    // Story 27.2). A new local-mode route must update the fixture on purpose.
    expect(routes).toBe(readFileSync(new URL('./local-mode-routes.txt', import.meta.url), 'utf8'));
    expect(routes).not.toContain('/api/auth');
    expect(routes).not.toContain('/api/users');
    expect((await app.inject({ method: 'GET', url: '/api/auth/session' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/stats' })).statusCode).toBe(200);
    await app.close();

    const h = await harness();
    await h.app.ready();
    const authRoutes = h.app.printRoutes({ commonPrefix: false });
    // Auth mode adds only its own routes: every local-mode route is still there.
    for (const line of routes.split('\n').map((l) => l.replace(/^[│├└─ ]+/, '').trim()).filter(Boolean)) {
      if (line.startsWith('/') || line.startsWith('*')) expect(authRoutes).toContain(line.split(' (')[0]!);
    }
    await h.cleanup();
    index.close();
    await rm(dataRepoRoot, { recursive: true, force: true });
  });
});

describe('auth mode', () => {
  let h: Harness;
  afterEach(async () => h?.cleanup());

  describe('first owner setup', () => {
    beforeEach(async () => {
      h = await harness({ withOwner: false });
    });

    it('everything but setup answers 503 until an owner exists; SPA files are still served', async () => {
      const r = await h.app.inject({ method: 'GET', url: '/api/stats' });
      expect(r.statusCode).toBe(503);
      expect(r.json()).toMatchObject({ type: expect.stringContaining('setup-required') });
      expect((await h.app.inject({ method: 'GET', url: '/api/auth/session' })).json()).toMatchObject({ mode: 'auth', setup_required: true });
      expect((await h.app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
      expect((await h.app.inject({ method: 'GET', url: '/people' })).statusCode).not.toBe(503);
    });

    it('a wrong code is refused; the right one creates the owner and logs them in; a second setup is refused', async () => {
      const bad = await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: 'ZZZZ-ZZZZ', username: 'joe', display_name: 'Joe', password: OWNER_PW } });
      expect(bad.statusCode).toBe(400);
      const ok = await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: 'abcd ef12', username: 'Joe', display_name: 'Joe', password: OWNER_PW } });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ user: { username: 'joe', role: 'owner', commit_email: 'owner@example.test' } });
      const cookie = cookieOf(ok)!;
      expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(cookie) })).statusCode).toBe(200);
      const again = await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: SETUP_CODE, username: 'x2', display_name: 'X', password: OWNER_PW } });
      expect(again.statusCode).toBe(409);
      expect(h.store.listAudit().map((r) => r.action)).toEqual(expect.arrayContaining(['setup.failed', 'setup.done']));
    });

    it('two concurrent setups create exactly one owner', async () => {
      const p = (u: string) => h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: SETUP_CODE, username: u, display_name: u, password: OWNER_PW } });
      const [a, b] = await Promise.all([p('first'), p('second')]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
      expect(h.store.countUsers()).toBe(1);
    });

    it('setup applies the password policy and the origin check', async () => {
      expect((await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: SETUP_CODE, username: 'joe', display_name: 'Joe', password: 'short' } })).statusCode).toBe(400);
      expect((await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: 'https://evil.test' }, payload: { code: SETUP_CODE, username: 'joe', display_name: 'Joe', password: OWNER_PW } })).statusCode).toBe(403);
      expect(h.store.countUsers()).toBe(0);
    });
  });

  describe('login, sessions and the gate', () => {
    beforeEach(async () => {
      h = await harness();
    });

    it('no session → 401 on API routes, including SSE and attachments; public and SPA routes pass', async () => {
      for (const url of ['/api/stats', '/api/events', '/api/staged-writes/stream', '/api/serve_attachment/AT-01J0000000000000000000000A', '/api/users']) {
        const r = await h.app.inject({ method: 'GET', url });
        expect(r.statusCode, url).toBe(401);
        expect(r.json()).toMatchObject({ type: expect.stringContaining('unauthenticated'), login: '/login' });
      }
      expect((await h.app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
      expect((await h.app.inject({ method: 'GET', url: '/api/auth/session' })).json()).toEqual({ mode: 'auth', setup_required: false });
      expect((await h.app.inject({ method: 'GET', url: '/tree' })).statusCode).not.toBe(401);
      expect((await h.app.inject({ method: 'POST', url: '/mcp', headers: { origin: ORIGIN } })).statusCode).not.toBe(401);
    });

    it('login works; wrong password and unknown user get the same message; session shows the user and CSRF token', async () => {
      const wrong = await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { username: 'owner', password: 'nope nope nope' } });
      const unknown = await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { username: 'nobody', password: 'nope nope nope' } });
      expect(wrong.statusCode).toBe(401);
      expect(unknown.statusCode).toBe(401);
      expect((wrong.json() as { detail: string }).detail).toBe((unknown.json() as { detail: string }).detail);
      const { cookie, csrf, res } = await login(h, 'OWNER', OWNER_PW);
      expect(res.statusCode).toBe(200);
      const c = res.cookies.find((x) => x.name === SESSION_COOKIE)!;
      expect(c).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
      expect(c.secure).toBeFalsy(); // plain http on loopback
      expect(c.maxAge).toBe(7 * 86_400);
      const s = (await h.app.inject({ method: 'GET', url: '/api/auth/session', headers: authed(cookie) })).json();
      expect(s).toMatchObject({ user: { username: 'owner', role: 'owner' }, csrf_token: csrf });
      expect(h.store.listAudit().map((r) => r.action)).toEqual(expect.arrayContaining(['login.failed', 'login.ok']));
    });

    it('Story 35.1: the local-mode Host/Origin guard is not registered in auth mode (the LAN name and the public origin work)', async () => {
      await h.cleanup();
      h = await harness({ mode: { publicOrigin: 'https://tree.example.test' } });
      const health = await h.app.inject({ method: 'GET', url: '/api/health', headers: { host: 'tree.example.test' } });
      expect(health.statusCode).toBe(200);
      const res = await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { host: 'tree.example.test', origin: 'https://tree.example.test' }, payload: { username: 'owner', password: OWNER_PW } });
      expect(res.statusCode).toBe(200);
    });

    it('the cookie is Secure behind an https public origin', async () => {
      await h.cleanup();
      h = await harness({ mode: { publicOrigin: 'https://tree.example.test' } });
      const res = await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: 'https://tree.example.test' }, payload: { username: 'owner', password: OWNER_PW } });
      expect(res.statusCode).toBe(200);
      expect(res.cookies.find((x) => x.name === SESSION_COOKIE)?.secure).toBe(true);
      // The configured public origin is the only accepted one.
      expect((await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { username: 'owner', password: OWNER_PW } })).statusCode).toBe(403);
    });

    it('five wrong passwords lock the account (generic message), the owner can unlock', async () => {
      const own = await login(h, 'owner', OWNER_PW);
      const created = await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username: 'vera', display_name: 'Vera', role: 'viewer' } });
      expect(created.statusCode).toBe(201);
      const { user, temporary_password } = created.json() as { user: { id: string }; temporary_password: string };
      for (let i = 0; i < 5; i++) expect((await login(h, 'vera', 'wrong wrong wrong')).res.statusCode).toBe(401);
      expect((await login(h, 'vera', temporary_password)).res.statusCode).toBe(401); // locked
      expect(h.store.listAudit().some((r) => r.action === 'login.locked')).toBe(true);
      expect((await h.app.inject({ method: 'POST', url: `/api/users/${user.id}/unlock`, headers: authed(own.cookie, own.csrf) })).statusCode).toBe(200);
      expect((await login(h, 'vera', temporary_password)).res.statusCode).toBe(200);
    });

    it('20 login attempts per IP per 15 minutes, then 429 with Retry-After', async () => {
      for (let i = 0; i < 20; i++) await login(h, 'nobody', 'x'.repeat(12));
      const r = (await login(h, 'owner', OWNER_PW)).res;
      expect(r.statusCode).toBe(429);
      expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
      h.clock.t += 15 * 60_000 + 1;
      expect((await login(h, 'owner', OWNER_PW)).res.statusCode).toBe(200);
    });

    it('X-Forwarded-For counts only through a trusted proxy', async () => {
      // Untrusted: varying XFF doesn't escape the per-IP limit.
      for (let i = 0; i < 20; i++) await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN, 'x-forwarded-for': `203.0.113.${i}` }, payload: { username: 'nobody', password: 'x'.repeat(12) } });
      expect((await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN, 'x-forwarded-for': '198.51.100.1' }, payload: { username: 'owner', password: OWNER_PW } })).statusCode).toBe(429);
      await h.cleanup();
      // Trusted loopback proxy: each client address has its own budget.
      h = await harness({ mode: { trustProxy: ['127.0.0.1'], publicOrigin: 'https://tree.example.test' } });
      for (let i = 0; i < 25; i++) await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: 'https://tree.example.test', 'x-forwarded-for': `203.0.113.${i}`, 'x-forwarded-proto': 'https' }, payload: { username: 'nobody', password: 'x'.repeat(12) } });
      const ok = await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: 'https://tree.example.test', 'x-forwarded-for': '198.51.100.1', 'x-forwarded-proto': 'https' }, payload: { username: 'owner', password: OWNER_PW } });
      expect(ok.statusCode).toBe(200);
      expect(ok.cookies.find((x) => x.name === SESSION_COOKIE)?.secure).toBe(true);
    });

    it('CSRF: token and same-origin proof are both required on cookie writes', async () => {
      const { cookie, csrf } = await login(h, 'owner', OWNER_PW);
      const post = (headers: Record<string, string>) => h.app.inject({ method: 'POST', url: '/api/auth/logout_all', headers: { cookie: `${SESSION_COOKIE}=${cookie}`, ...headers } });
      expect((await post({ origin: ORIGIN })).json()).toMatchObject({ type: expect.stringContaining('csrf') });
      expect((await post({ origin: ORIGIN, 'x-csrf-token': 'wrong' })).statusCode).toBe(403);
      expect((await post({ origin: 'https://evil.test', 'x-csrf-token': csrf })).statusCode).toBe(403);
      expect((await post({ 'x-csrf-token': csrf })).statusCode).toBe(403);
      expect((await post({ 'x-csrf-token': csrf, 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
      expect((await post({ 'x-csrf-token': csrf, 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200);
    });

    it('sessions renew at most hourly, expire when idle or too old, and stale cookies are cleared', async () => {
      const { cookie } = await login(h, 'owner', OWNER_PW);
      const get = () => h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(cookie) });
      h.clock.t += 30 * 60_000;
      expect((await get()).cookies.find((x) => x.name === SESSION_COOKIE)).toBeUndefined(); // no renewal yet
      h.clock.t += 31 * 60_000;
      const renewed = await get();
      expect(renewed.statusCode).toBe(200);
      expect(renewed.cookies.find((x) => x.name === SESSION_COOKIE)?.value).toBe(cookie);
      // idle: 7 days without use
      h.clock.t += 7 * 86_400_000 + 1000;
      const expired = await get();
      expect(expired.statusCode).toBe(401);
      expect(expired.cookies.find((x) => x.name === SESSION_COOKIE)?.value).toBe('');
    });

    it('the absolute limit holds even with daily use', async () => {
      const { cookie } = await login(h, 'owner', OWNER_PW);
      for (let d = 0; d < 29; d++) {
        h.clock.t += 86_400_000;
        expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(cookie) })).statusCode).toBe(200);
      }
      h.clock.t += 86_400_000 + 1000;
      expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(cookie) })).statusCode).toBe(401);
    });

    it('logout ends one session; logout_all ends every session of the user', async () => {
      const a = await login(h, 'owner', OWNER_PW);
      const b = await login(h, 'owner', OWNER_PW);
      expect((await h.app.inject({ method: 'POST', url: '/api/auth/logout', headers: authed(a.cookie, a.csrf) })).statusCode).toBe(200);
      expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(a.cookie) })).statusCode).toBe(401);
      expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(b.cookie) })).statusCode).toBe(200);
      const c = await login(h, 'owner', OWNER_PW);
      expect((await h.app.inject({ method: 'POST', url: '/api/auth/logout_all', headers: authed(c.cookie, c.csrf) })).statusCode).toBe(200);
      expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(b.cookie) })).statusCode).toBe(401);
    });
  });

  describe('roles, users and passwords', () => {
    let own: { cookie: string; csrf: string };
    const mkUser = async (username: string, role: string) => {
      const r = await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username, display_name: username, role } });
      expect(r.statusCode).toBe(201);
      const { user, temporary_password } = r.json() as { user: { id: string }; temporary_password: string };
      // First login must change the temporary password.
      const first = await login(h, username, temporary_password);
      const blocked = await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(first.cookie) });
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json()).toMatchObject({ type: expect.stringContaining('password-change-required') });
      const pw = `${username} new pass phrase`;
      const changed = await h.app.inject({ method: 'POST', url: '/api/auth/password', headers: authed(first.cookie, first.csrf), payload: { current_password: temporary_password, new_password: pw } });
      expect(changed.statusCode).toBe(200);
      const after = changed.json() as { csrf_token: string };
      const cookie = cookieOf(changed)!;
      expect(cookie).not.toBe(first.cookie); // re-issued with a new id
      expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(first.cookie) })).statusCode).toBe(401);
      return { id: user.id, cookie, csrf: after.csrf_token, pw };
    };

    beforeEach(async () => {
      h = await harness();
      own = await login(h, 'owner', OWNER_PW);
    });

    it('roles: everyone reads; viewers can’t write; only the owner manages users and maintenance', async () => {
      const viewer = await mkUser('vic', 'viewer');
      const editor = await mkUser('eddie', 'editor');
      expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(viewer.cookie) })).statusCode).toBe(200);
      expect((await h.app.inject({ method: 'GET', url: '/api/list_staged_writes', headers: authed(viewer.cookie) })).statusCode).toBe(200);
      const vw = await h.app.inject({ method: 'POST', url: '/api/start_batch', headers: authed(viewer.cookie, viewer.csrf), payload: {} });
      expect(vw.statusCode).toBe(403);
      expect(vw.json()).toMatchObject({ type: expect.stringContaining('forbidden') });
      const ew = await h.app.inject({ method: 'POST', url: '/api/start_batch', headers: authed(editor.cookie, editor.csrf), payload: {} });
      expect(ew.statusCode).not.toBe(403);
      expect(ew.statusCode).not.toBe(401);
      expect((await h.app.inject({ method: 'GET', url: '/api/users', headers: authed(editor.cookie) })).statusCode).toBe(403);
      expect((await h.app.inject({ method: 'GET', url: '/api/blobs/audit', headers: authed(editor.cookie) })).statusCode).toBe(403);
      expect((await h.app.inject({ method: 'GET', url: '/api/users', headers: authed(own.cookie) })).statusCode).toBe(200);
      expect(h.store.listAudit().some((r) => r.action === 'access.denied')).toBe(true);
    });

    it('users API: duplicate names, validation, role change ends sessions, disable, reset, delete, last owner', async () => {
      const e = await mkUser('erin', 'editor');
      expect((await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username: 'ERIN', display_name: 'x', role: 'viewer' } })).statusCode).toBe(409);
      expect((await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username: 'zed', display_name: 'x', role: 'admin' } })).statusCode).toBe(400);
      expect((await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username: 'zed', display_name: 'x', role: 'viewer', extra: 1 } })).statusCode).toBe(400);

      const demote = await h.app.inject({ method: 'PATCH', url: `/api/users/${e.id}`, headers: authed(own.cookie, own.csrf), payload: { role: 'viewer' } });
      expect(demote.json()).toMatchObject({ user: { role: 'viewer' } });
      expect((await h.app.inject({ method: 'GET', url: '/api/stats', headers: authed(e.cookie) })).statusCode).toBe(401);

      await h.app.inject({ method: 'PATCH', url: `/api/users/${e.id}`, headers: authed(own.cookie, own.csrf), payload: { status: 'disabled' } });
      expect((await login(h, 'erin', e.pw)).res.statusCode).toBe(401);

      const reset = await h.app.inject({ method: 'POST', url: `/api/users/${e.id}/reset_password`, headers: authed(own.cookie, own.csrf) });
      expect(reset.json()).toMatchObject({ temporary_password: expect.stringMatching(/^.{16}$/) });

      const ownerId = h.store.getUserByUsername('owner')!.id;
      const last = await h.app.inject({ method: 'PATCH', url: `/api/users/${ownerId}`, headers: authed(own.cookie, own.csrf), payload: { role: 'editor' } });
      expect(last.statusCode).toBe(409);
      expect(last.json()).toMatchObject({ type: expect.stringContaining('last-owner') });
      expect((await h.app.inject({ method: 'DELETE', url: `/api/users/${ownerId}`, headers: authed(own.cookie, own.csrf) })).statusCode).toBe(409);

      expect((await h.app.inject({ method: 'DELETE', url: `/api/users/${e.id}`, headers: authed(own.cookie, own.csrf) })).statusCode).toBe(200);
      expect((await h.app.inject({ method: 'DELETE', url: `/api/users/${e.id}`, headers: authed(own.cookie, own.csrf) })).statusCode).toBe(404);

      const audit = (await h.app.inject({ method: 'GET', url: '/api/audit?limit=200', headers: authed(own.cookie) })).json() as { rows: Array<{ action: string }> };
      expect(audit.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['user.created', 'user.role_changed', 'user.disabled', 'password.reset', 'user.deleted', 'password.changed']));
    });

    it('password change: wrong current, policy, same password are refused', async () => {
      const p = (payload: object) => h.app.inject({ method: 'POST', url: '/api/auth/password', headers: authed(own.cookie, own.csrf), payload });
      expect((await p({ current_password: 'wrong wrong wrong', new_password: 'brand new phrase 2' })).statusCode).toBe(400);
      expect((await p({ current_password: OWNER_PW, new_password: 'short' })).statusCode).toBe(400);
      expect((await p({ current_password: OWNER_PW, new_password: OWNER_PW })).statusCode).toBe(400);
      expect((await p({ current_password: OWNER_PW, new_password: '123qweasdzxc' })).statusCode).toBe(400);
    });

    it('no secret reaches a log line or the audit table', async () => {
      const v = await mkUser('val', 'viewer');
      const reset = (await h.app.inject({ method: 'POST', url: `/api/users/${v.id}/reset_password`, headers: authed(own.cookie, own.csrf) })).json() as { temporary_password: string };
      await login(h, 'owner', 'a wrong password here');
      const all = h.logs.join('\n') + JSON.stringify(h.store.listAudit({ limit: 200 }));
      for (const secret of [OWNER_PW, v.pw, reset.temporary_password, own.cookie, own.csrf, v.cookie, v.csrf, SETUP_CODE, 'a wrong password here']) {
        expect(all, 'a secret leaked').not.toContain(secret);
      }
      expect(h.logs.some((l) => l.includes('"audit":"login.ok"'))).toBe(true);
    });
  });
  describe('review fixes (27.2 code review)', () => {
    beforeEach(async () => {
      h = await harness();
    });

    it('percent-encoded paths are gated like the decoded route', async () => {
      // unauthenticated: an encoded /api path is not an SPA file
      expect((await h.app.inject({ method: 'GET', url: '/%61pi/users' })).statusCode).toBe(401);
      expect((await h.app.inject({ method: 'GET', url: '/%61pi/stats' })).statusCode).toBe(401);
      expect((await h.app.inject({ method: 'GET', url: '//api/stats' })).statusCode).not.toBe(200);
      // an editor can't reach owner-only routes through an encoding
      const own = await login(h, 'owner', OWNER_PW);
      const mk = await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username: 'ed', display_name: 'Ed', role: 'editor' } });
      const tmp = (mk.json() as { temporary_password: string }).temporary_password;
      const first = await login(h, 'ed', tmp);
      const ch = await h.app.inject({ method: 'POST', url: '/api/auth/password', headers: authed(first.cookie, first.csrf), payload: { current_password: tmp, new_password: 'ed new pass phrase' } });
      const ed = { cookie: cookieOf(ch)!, csrf: (ch.json() as { csrf_token: string }).csrf_token };
      const esc = await h.app.inject({ method: 'POST', url: '/api/%75sers', headers: authed(ed.cookie, ed.csrf), payload: { username: 'boss2', display_name: 'B', role: 'owner' } });
      expect(esc.statusCode).toBe(403);
      expect((await h.app.inject({ method: 'GET', url: '/%61pi/%61udit', headers: authed(ed.cookie) })).statusCode).toBe(403);
      expect(h.store.getUserByUsername('boss2')).toBeUndefined();
    });

    it('a lock applies to one address only; concurrent guesses are serialised', async () => {
      const own = await login(h, 'owner', OWNER_PW);
      const mk = await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username: 'lou', display_name: 'Lou', role: 'viewer' } });
      const tmp = (mk.json() as { temporary_password: string }).temporary_password;
      // 8 wrong guesses at once from one address: the lock still holds after 5
      await Promise.all(Array.from({ length: 8 }, () => login(h, 'lou', 'wrong wrong wrong', '203.0.113.5')));
      expect((await login(h, 'lou', tmp, '203.0.113.5')).res.statusCode).toBe(401);
      const failures = h.store.listAudit({ limit: 200 }).filter((r) => r.action === 'login.failed' && r.detail?.includes('"password"'));
      expect(failures.length).toBe(5); // only 5 real password checks; the rest hit the lock
      // the same user from another address is not locked out
      expect((await login(h, 'lou', tmp, '198.51.100.7')).res.statusCode).toBe(200);
    });

    it('wrong current-password guesses are limited and lock after 5', async () => {
      const own = await login(h, 'owner', OWNER_PW);
      const p = () => h.app.inject({ method: 'POST', url: '/api/auth/password', headers: authed(own.cookie, own.csrf), payload: { current_password: 'not my password', new_password: 'another long phrase' } });
      for (let i = 0; i < 5; i++) expect((await p()).statusCode).toBe(400);
      expect((await p()).statusCode).toBe(429);
      expect(h.store.listAudit({ limit: 200 }).filter((r) => r.action === 'password.change_failed')).toHaveLength(5);
    });

    it('viewers can use read-only POST routes and HEAD; owner-only routes stay closed to them', async () => {
      const own = await login(h, 'owner', OWNER_PW);
      const mk = await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username: 'vio', display_name: 'Vio', role: 'viewer' } });
      const tmp = (mk.json() as { temporary_password: string }).temporary_password;
      const first = await login(h, 'vio', tmp);
      // logout_all is allowed while the password must still be changed
      expect((await h.app.inject({ method: 'POST', url: '/api/auth/logout_all', headers: authed(first.cookie, first.csrf) })).statusCode).toBe(200);
      const again = await login(h, 'vio', tmp);
      const ch = await h.app.inject({ method: 'POST', url: '/api/auth/password', headers: authed(again.cookie, again.csrf), payload: { current_password: tmp, new_password: 'vio new pass phrase' } });
      const v = { cookie: cookieOf(ch)!, csrf: (ch.json() as { csrf_token: string }).csrf_token };
      for (const url of ['/api/search', '/api/query', '/api/get_entity', '/api/tree_neighborhood']) {
        const r = await h.app.inject({ method: 'POST', url, headers: authed(v.cookie, v.csrf), payload: {} });
        expect([401, 403], url).not.toContain(r.statusCode);
      }
      expect((await h.app.inject({ method: 'HEAD', url: '/api/stats', headers: authed(v.cookie) })).statusCode).toBe(200);
      for (const [method, url] of [['GET', '/api/users'], ['GET', '/api/audit'], ['GET', '/api/perf_stats'], ['GET', '/api/blobs/audit']] as const) {
        expect((await h.app.inject({ method, url, headers: authed(v.cookie, v.csrf), payload: {} })).statusCode, url).toBe(403);
      }
    });

    it('a disabled user’s open session stops working even if its row survives', async () => {
      const own = await login(h, 'owner', OWNER_PW);
      const mk = await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username: 'dan', display_name: 'Dan', role: 'editor' } });
      const { user, temporary_password } = mk.json() as { user: { id: string }; temporary_password: string };
      const d = await login(h, 'dan', temporary_password);
      h.store.db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(user.id); // sessions not deleted
      expect((await h.app.inject({ method: 'GET', url: '/api/auth/session', headers: authed(d.cookie) })).json()).not.toHaveProperty('user');
      const en = await h.app.inject({ method: 'PATCH', url: `/api/users/${user.id}`, headers: authed(own.cookie, own.csrf), payload: { status: 'active' } });
      expect(en.statusCode).toBe(200);
      expect(h.store.listAudit({ limit: 200 }).some((r) => r.action === 'user.enabled')).toBe(true);
    });

    it('new password equal to the current one in another Unicode form is refused', async () => {
      await h.cleanup();
      h = await harness({ withOwner: false });
      const pw = 'Caf\u00e9 au lait phrase';
      await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: SETUP_CODE, username: 'joe', display_name: 'Joe', password: pw } });
      const s = await login(h, 'joe', pw);
      const r = await h.app.inject({ method: 'POST', url: '/api/auth/password', headers: authed(s.cookie, s.csrf), payload: { current_password: pw, new_password: 'Cafe\u0301 au lait phrase' } });
      expect(r.statusCode).toBe(400);
      expect((r.json() as { detail: string }).detail).toMatch(/must differ/);
    });
  });

  describe('setup edge cases', () => {
    beforeEach(async () => {
      h = await harness({ withOwner: false });
    });

    it('GET /api/auth/setup reports the state; setup works when only a non-owner exists', async () => {
      h.store.createUser({ username: 'early', display_name: 'E', role: 'editor', password_hash: 'h' });
      expect((await h.app.inject({ method: 'GET', url: '/api/auth/setup' })).json()).toEqual({ setup_required: true });
      expect((await h.app.inject({ method: 'GET', url: '/api/stats' })).statusCode).toBe(503);
      const ok = await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: SETUP_CODE, username: 'boss', display_name: 'Boss', password: OWNER_PW } });
      expect(ok.statusCode).toBe(200);
      expect((await h.app.inject({ method: 'GET', url: '/api/auth/setup' })).json()).toEqual({ setup_required: false });
    });

    it('the setup code allows 10 attempts per address per hour', async () => {
      for (let i = 0; i < 10; i++) {
        expect((await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: 'ZZZZ-ZZZZ', username: 'x1', display_name: 'X', password: OWNER_PW } })).statusCode).toBe(400);
      }
      const r = await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: SETUP_CODE, username: 'x1', display_name: 'X', password: OWNER_PW } });
      expect(r.statusCode).toBe(429);
    });

    it('secrets: setup code, passwords, cookies and CSRF tokens never reach logs or the audit table', async () => {
      const setup = await h.app.inject({ method: 'POST', url: '/api/auth/setup', headers: { origin: ORIGIN }, payload: { code: SETUP_CODE, username: 'joe', display_name: 'Joe', password: OWNER_PW } });
      const own = { cookie: cookieOf(setup)!, csrf: (setup.json() as { csrf_token: string }).csrf_token };
      const mk = await h.app.inject({ method: 'POST', url: '/api/users', headers: authed(own.cookie, own.csrf), payload: { username: 'val', display_name: 'Val', role: 'viewer' } });
      const { user, temporary_password } = mk.json() as { user: { id: string }; temporary_password: string };
      const v = await login(h, 'val', temporary_password);
      const ch = await h.app.inject({ method: 'POST', url: '/api/auth/password', headers: authed(v.cookie, v.csrf), payload: { current_password: temporary_password, new_password: 'val secret phrase 9' } });
      const reset = (await h.app.inject({ method: 'POST', url: `/api/users/${user.id}/reset_password`, headers: authed(own.cookie, own.csrf) })).json() as { temporary_password: string };
      await login(h, 'joe', 'a wrong password here');
      const all = h.logs.join('\n') + JSON.stringify(h.store.listAudit({ limit: 200 }));
      for (const secret of [SETUP_CODE, SETUP_CODE.replace('-', ''), OWNER_PW, temporary_password, 'val secret phrase 9', reset.temporary_password, own.cookie, own.csrf, v.cookie, v.csrf, cookieOf(ch)!, 'a wrong password here']) {
        expect(all, 'a secret leaked').not.toContain(secret);
      }
    });
  });
});

describe('startAuth (real auth.db)', () => {
  it('prints the setup code once, only through print(), never to the logger; no code once an owner exists', async () => {
    const repo = await mkdtemp(path.join(tmpdir(), 'ancestry-auth-start-'));
    await initializeDataRepo(repo);
    await gitInit(repo);
    const printed: string[] = [];
    const lines: string[] = [];
    const logger = pino({ level: 'info' }, { write: (s: string) => lines.push(s) });
    const mode = resolveAuthMode({ OTLET_AUTH: 'on' });
    const a = startAuth({ dataRepoRoot: repo, mode, logger, print: (l) => printed.push(l) });
    const code = a.runtime.setupCode()!;
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(printed.join('')).toContain(`enter code ${code}`);
    expect(printed).toHaveLength(1);
    expect(lines.join('')).not.toContain(code);
    a.runtime.store.createUser({ username: 'oo', display_name: 'O', role: 'owner', password_hash: 'h' });
    expect(a.runtime.setupCode()).toBeNull();
    a.close();
    const printed2: string[] = [];
    const b = startAuth({ dataRepoRoot: repo, mode, logger, print: (l) => printed2.push(l) });
    expect(printed2).toHaveLength(0);
    b.close();
    await rm(repo, { recursive: true, force: true });
  });
});

describe('display preferences (GET/PATCH /api/me/preferences)', () => {
  let h: Harness;
  afterEach(async () => h?.cleanup());

  it('auth mode: per person, for a session and the person\'s own token; validated; CSRF; signed out refused', async () => {
    h = await harness();
    const viewer = h.store.createUser({ username: 'vera', display_name: 'Vera', role: 'viewer', password_hash: await hashPassword('viewer pass phrase 1') });
    const owner = await login(h, 'owner', OWNER_PW);
    const vera = await login(h, 'vera', 'viewer pass phrase 1');
    const get = async (headers: Record<string, string>) => h.app.inject({ method: 'GET', url: '/api/me/preferences', headers });
    const patch = async (headers: Record<string, string>, payload: unknown) => h.app.inject({ method: 'PATCH', url: '/api/me/preferences', headers, payload: payload as Record<string, unknown> });

    expect((await get(authed(owner.cookie))).json()).toEqual({ preferences: {} });
    const saved = await patch(authed(owner.cookie, owner.csrf), { color_mode: 'dark', show_branch_markers: false });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toEqual({ preferences: { color_mode: 'dark', show_branch_markers: false } });
    expect(saved.headers['cache-control']).toBe('no-store');
    // Another person's preferences are their own.
    expect((await get(authed(vera.cookie))).json()).toEqual({ preferences: {} });
    expect((await patch(authed(vera.cookie, vera.csrf), { show_branch_markers: true })).statusCode).toBe(200);
    expect(h.store.getPreferences(viewer.id)).toEqual({ show_branch_markers: true });
    // Null clears a key; unknown keys and bad values are 400.
    expect((await patch(authed(owner.cookie, owner.csrf), { color_mode: null })).json()).toEqual({ preferences: { show_branch_markers: false } });
    const unknown = await patch(authed(owner.cookie, owner.csrf), { font: 'big' });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.body).toMatch(/unknown preference/);
    expect((await patch(authed(owner.cookie, owner.csrf), { color_mode: 'purple' })).statusCode).toBe(400);
    // A session's change needs its CSRF token.
    expect((await patch(authed(owner.cookie), { color_mode: 'light' })).statusCode).toBe(403);
    // The person's own token (read scope) reads and saves the same record.
    const ownerId = h.store.getUserByUsername('owner')!.id;
    const token = issueToken(h.store, { userId: ownerId, name: 'reader', scopes: ['read'], expiresDays: null }).plain;
    const viaToken = await get({ authorization: `Bearer ${token}` });
    expect(viaToken.statusCode, viaToken.body).toBe(200);
    expect(viaToken.json()).toEqual({ preferences: { show_branch_markers: false } });
    expect((await patch({ authorization: `Bearer ${token}` }, { color_mode: 'system' })).json()).toEqual({ preferences: { show_branch_markers: false, color_mode: 'system' } });
    // Signed out: 401.
    expect((await get({ origin: ORIGIN })).statusCode).toBe(401);
  });

  it('a share link reaches neither route (share links hold only share_read)', () => {
    const share = { kind: 'share', shareId: 'SH-1', scope: { kind: 'tree' } } as unknown as Principal;
    for (const method of ['GET', 'PATCH']) {
      const cap = capabilityFor(method, '/api/me/preferences');
      expect(cap, method).toBe('read');
      expect(allowed(share, cap!), method).toBe(false);
    }
  });
});

describe('display preferences in local mode', () => {
  it('one shared record in the state folder, same routes and rules', async () => {
    const dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-prefs-local-'));
    await initializeDataRepo(dataRepoRoot);
    await gitInit(dataRepoRoot);
    const index = await IndexDatabase.openInMemory();
    const validator = new SchemaValidator();
    await validator.init();
    const ctx = { dataRepoRoot, index, validator, eventHub: new StagedWritesEventHub(), batchCommitBuffer: new BatchCommitBuffer(), logger: pino({ level: 'silent' }), port: 0, now: () => new Date().toISOString() } as ServerContext;
    const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
    try {
      const headers = { host: 'localhost', origin: 'http://localhost' };
      expect((await app.inject({ method: 'GET', url: '/api/me/preferences', headers })).json()).toEqual({ preferences: {} });
      const saved = await app.inject({ method: 'PATCH', url: '/api/me/preferences', headers, payload: { show_branch_markers: false } });
      expect(saved.statusCode, saved.body).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/api/me/preferences', headers })).json()).toEqual({ preferences: { show_branch_markers: false } });
      expect((await app.inject({ method: 'PATCH', url: '/api/me/preferences', headers, payload: { nope: 1 } })).statusCode).toBe(400);
      // A fresh app over the same repo reads the same record (the state folder, not memory).
      const again = await buildApp({ ctx, registry: buildDefaultRegistry() });
      expect((await again.inject({ method: 'GET', url: '/api/me/preferences', headers })).json()).toEqual({ preferences: { show_branch_markers: false } });
      await again.close();
    } finally {
      await app.close();
      index.close();
      await rm(dataRepoRoot, { recursive: true, force: true });
    }
  });
});
