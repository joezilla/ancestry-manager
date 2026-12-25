import { describe, expect, it } from 'vitest';
import { AuthModeError, resolveAuthMode } from './mode.js';
import { generateSetupCode } from './startup.js';
import { interimAllowed } from './interim-roles.js';
import { clientKey, SlidingWindow } from './throttle.js';

/** Story 27.2 — auth mode rules (spec §1), setup code, interim roles, throttle. */

describe('resolveAuthMode', () => {
  it('defaults: off, 7/30 days, no proxy', () => {
    expect(resolveAuthMode({})).toEqual({ enabled: false, trustProxy: [], publicOrigin: null, sessionIdleMs: 7 * 86_400_000, sessionMaxMs: 30 * 86_400_000 });
  });

  it('env wins over toml; empty env counts as unset', () => {
    const toml = '[auth]\nenabled = true\nsession_idle_days = 2\n';
    expect(resolveAuthMode({}, toml).enabled).toBe(true);
    expect(resolveAuthMode({ ANCESTRY_AUTH: 'off' }, toml).enabled).toBe(false);
    expect(resolveAuthMode({ ANCESTRY_AUTH: '' }, toml).enabled).toBe(true);
    expect(resolveAuthMode({}, toml).sessionIdleMs).toBe(2 * 86_400_000);
    expect(resolveAuthMode({ ANCESTRY_AUTH: 'ON' }).enabled).toBe(true);
  });

  it('rejects bad values with a message naming the setting', () => {
    expect(() => resolveAuthMode({ ANCESTRY_AUTH: 'maybe' })).toThrow(/ANCESTRY_AUTH/);
    expect(() => resolveAuthMode({ ANCESTRY_AUTH: 'on', ANCESTRY_TRUST_PROXY: '10.0.0.0/33', ANCESTRY_PUBLIC_ORIGIN: 'https://x.test' })).toThrow(/TRUST_PROXY/);
    expect(() => resolveAuthMode({ ANCESTRY_AUTH: 'on', ANCESTRY_TRUST_PROXY: 'proxy.local', ANCESTRY_PUBLIC_ORIGIN: 'https://x.test' })).toThrow(/TRUST_PROXY/);
    expect(() => resolveAuthMode({ ANCESTRY_SESSION_IDLE_DAYS: '0' })).toThrow(/IDLE_DAYS/);
    expect(() => resolveAuthMode({ ANCESTRY_SESSION_IDLE_DAYS: '1.5' })).toThrow(/IDLE_DAYS/);
    expect(() => resolveAuthMode({ ANCESTRY_SESSION_IDLE_DAYS: '40' })).toThrow(/must not be longer/);
    expect(() => resolveAuthMode({ ANCESTRY_PUBLIC_ORIGIN: 'http://tree.example.com' })).toThrow(/https/);
    expect(() => resolveAuthMode({ ANCESTRY_PUBLIC_ORIGIN: 'https://tree.example.com/app' })).toThrow(/origin only/);
    expect(() => resolveAuthMode({ ANCESTRY_PUBLIC_ORIGIN: 'not a url' })).toThrow(AuthModeError);
    expect(() => resolveAuthMode({}, '[auth]\nenabled = [true]\n')).toThrow(/\[auth\] line 2/);
  });

  it('a proxy needs auth, and auth with a proxy needs a public origin', () => {
    expect(() => resolveAuthMode({ ANCESTRY_TRUST_PROXY: '127.0.0.1' })).toThrow('a proxy needs auth: set ANCESTRY_AUTH=on');
    expect(() => resolveAuthMode({ ANCESTRY_AUTH: 'on', ANCESTRY_TRUST_PROXY: '127.0.0.1' })).toThrow(/PUBLIC_ORIGIN is required/);
    const m = resolveAuthMode({ ANCESTRY_AUTH: 'on', ANCESTRY_TRUST_PROXY: '127.0.0.1, 10.0.0.0/8 ,::1', ANCESTRY_PUBLIC_ORIGIN: 'https://tree.example.com/' });
    expect(m.trustProxy).toEqual(['127.0.0.1', '10.0.0.0/8', '::1']);
    expect(m.publicOrigin).toBe('https://tree.example.com');
  });

  it('plain http public origin only for loopback', () => {
    expect(resolveAuthMode({ ANCESTRY_PUBLIC_ORIGIN: 'http://localhost:3000' }).publicOrigin).toBe('http://localhost:3000');
    expect(resolveAuthMode({ ANCESTRY_PUBLIC_ORIGIN: 'http://127.0.0.1:3000' }).publicOrigin).toBe('http://127.0.0.1:3000');
    expect(resolveAuthMode({ ANCESTRY_PUBLIC_ORIGIN: 'http://[::1]:3000' }).publicOrigin).toBe('http://[::1]:3000');
  });
});

describe('setup code', () => {
  it('is XXXX-XXXX in Crockford base32 and random', () => {
    const codes = new Set(Array.from({ length: 100 }, generateSetupCode));
    for (const c of codes) expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(codes.size).toBe(100);
  });
});

describe('interim roles (replaced by 27.3)', () => {
  it.each([
    ['viewer', 'GET', '/api/stats', true],
    ['viewer', 'HEAD', '/api/stats', true],
    ['viewer', 'GET', '/api/list_staged_writes', true],
    ['viewer', 'POST', '/api/search', true],
    ['viewer', 'POST', '/api/tree_neighborhood', true],
    ['viewer', 'POST', '/api/get_entity', true],
    ['viewer', 'POST', '/api/quality/scores', true],
    ['viewer', 'POST', '/api/quality/todos', false],
    ['editor', 'GET', '/api/settings', false],
    ['viewer', 'POST', '/api/create_person', false],
    ['viewer', 'POST', '/api/auth/password', true],
    ['viewer', 'POST', '/api/auth/logout_all', true],
    ['editor', 'POST', '/api/create_person', true],
    ['editor', 'POST', '/api/approve_staged_write', true],
    ['editor', 'GET', '/api/users', false],
    ['editor', 'GET', '/api/blobs/audit', false],
    ['editor', 'GET', '/api/perf_stats', false],
    ['editor', 'PUT', '/api/settings/mcp', false],
    ['editor', 'GET', '/api/audit', false],
    ['owner', 'GET', '/api/users', true],
    ['owner', 'DELETE', '/api/users/U-1', true],
    ['owner', 'POST', '/api/blobs/delete_unreferenced', true],
  ] as const)('%s %s %s → %s', (role, method, p, ok) => {
    expect(interimAllowed(role, method, p)).toBe(ok);
  });
});

describe('clientKey', () => {
  it('IPv4 as is, IPv4-mapped unwrapped, IPv6 by /64', () => {
    expect(clientKey('203.0.113.7')).toBe('203.0.113.7');
    expect(clientKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(clientKey('2001:db8:1:2:bbbb:cccc:dddd:eeee')).toBe('2001:db8:1:2::/64');
    expect(clientKey('2001:db8::5')).toBe('2001:db8:0:0::/64');
    expect(clientKey(undefined)).toBe('unknown');
  });
});

describe('SlidingWindow', () => {
  it('allows `limit` hits per window, then reports the wait', () => {
    let t = 0;
    const w = new SlidingWindow(3, 1000, () => t);
    expect([w.hit('a'), w.hit('a'), w.hit('a')]).toEqual([0, 0, 0]);
    expect(w.hit('a')).toBe(1);
    expect(w.hit('b')).toBe(0);
    t = 1001;
    expect(w.hit('a')).toBe(0);
  });

  it('stays bounded when flooded with live keys', () => {
    const w = new SlidingWindow(5, 60_000, () => 0);
    for (let i = 0; i < 12_000; i++) w.hit(`k${i}`);
    expect((w as unknown as { hits: Map<string, number[]> }).hits.size).toBeLessThanOrEqual(10_001);
  });
});
