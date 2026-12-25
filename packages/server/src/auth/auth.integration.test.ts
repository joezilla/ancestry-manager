import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { AuthStore, BatchCommitBuffer, IndexDatabase, SchemaValidator, StagedWritesEventHub, gitInit, hashPassword, initializeDataRepo } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { createAuthRuntime, SESSION_COOKIE, type AuthRuntime } from './plugin.js';
import { resolveAuthMode, type AuthMode } from './mode.js';

/**
 * Story 27.2 — auth mode end to end through buildApp + inject: setup, login,
 * sessions, CSRF, throttling, interim roles, users API, audit, and that no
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
  const mode = { ...resolveAuthMode({ ANCESTRY_AUTH: 'on' }), ...opts.mode };
  const rt = createAuthRuntime({ store, mode, logger, setupCode: () => (store.countUsers() === 0 ? SETUP_CODE : null), ownerCommitEmail: 'owner@example.test' });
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

async function login(h: Harness, username: string, password: string): Promise<{ cookie: string; csrf: string; res: LightMyRequestResponse }> {
  const res = await h.app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { username, password } });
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

    it('interim role rule: everyone reads; viewers can’t write; only the owner manages users and maintenance', async () => {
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
});
