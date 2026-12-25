import { describe, expect, it } from 'vitest';
import { AuthModeError, resolveAuthMode } from './mode.js';
import { generateSetupCode } from './startup.js';
import { allowed, capabilityFor } from './permissions.js';
import type { Principal } from '@ancestry-manager/core';
import { clientKey, SlidingWindow } from './throttle.js';

/** Story 27.2 — auth mode rules (spec §1), setup code, throttle; Story 27.3 — the role cases of the old interim rule, now against the permission table. */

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

describe('permission table by role (the 27.2 interim cases, now spec §4)', () => {
  const as = (role: 'owner' | 'editor' | 'viewer'): Principal => ({ kind: 'user', userId: 'U-1', username: 'u1', role, commitEmail: 'u@x.test', displayName: 'U' });
  it.each([
    ['viewer', 'GET', '/api/stats', true],
    ['viewer', 'HEAD', '/api/stats', true],
    ['viewer', 'GET', '/api/list_staged_writes', true],
    ['viewer', 'POST', '/api/search', true],
    ['viewer', 'POST', '/api/tree_neighborhood', true],
    ['viewer', 'POST', '/api/get_entity', true],
    ['viewer', 'POST', '/api/quality/scores', true],
    ['viewer', 'POST', '/api/quality/todos', false],
    ['viewer', 'POST', '/api/create_person', false],
    ['viewer', 'POST', '/api/auth/password', true],
    ['viewer', 'POST', '/api/auth/logout_all', true],
    ['viewer', 'POST', '/api/export_gedcom_7', false],
    ['viewer', 'GET', '/api/blob_queue', true],
    ['editor', 'POST', '/api/create_person', true],
    ['editor', 'POST', '/api/approve_staged_write', true],
    ['editor', 'POST', '/api/export_gedcom_7', true],
    ['editor', 'GET', '/api/users', false],
    ['editor', 'GET', '/api/blobs/audit', false],
    ['editor', 'GET', '/api/perf_stats', false],
    ['editor', 'PUT', '/api/settings/mcp', false],
    ['editor', 'GET', '/api/audit', false],
    ['owner', 'GET', '/api/users', true],
    ['owner', 'DELETE', '/api/users/:id', true],
    ['owner', 'POST', '/api/blobs/delete_unreferenced', true],
    ['owner', 'POST', '/mcp', false], // /mcp needs a token principal (27.4) or local
  ] as const)('%s %s %s → %s', (role, method, p, ok) => {
    const cap = capabilityFor(method, p);
    expect(cap, `${method} ${p} has an entry`).toBeDefined();
    expect(allowed(as(role), cap!)).toBe(ok);
  });

  it('local holds everything except self and share_read; share holds only share_read; tokens follow scopes', () => {
    const local: Principal = { kind: 'local' };
    expect(allowed(local, 'users')).toBe(true);
    expect(allowed(local, 'token')).toBe(true);
    expect(allowed(local, 'self')).toBe(false);
    expect(allowed(local, 'share_read')).toBe(false);
    const share: Principal = { kind: 'share', shareId: 'SL-1', scope: { kind: 'person', target: 'P-1' } };
    expect(allowed(share, 'share_read')).toBe(true);
    expect(allowed(share, 'read')).toBe(false);
    const tok = (scopes: Array<'read' | 'write' | 'approve'>): Principal => ({ kind: 'token', tokenId: 'TK-1', tokenName: 't', scopes, userId: 'U-1', username: 'u1', role: 'owner', commitEmail: 'u@x.test', displayName: 'U' });
    expect(allowed(tok(['read']), 'review')).toBe(true);
    expect(allowed(tok(['read']), 'write')).toBe(false);
    expect(allowed(tok(['read', 'write', 'approve']), 'approve')).toBe(true);
    for (const c of ['users', 'self', 'shares', 'settings', 'maintenance', 'export'] as const) expect(allowed(tok(['read', 'write', 'approve']), c), c).toBe(false);
    expect(allowed(undefined, 'read')).toBe(false);
    expect(allowed(undefined, 'public')).toBe(true);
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
