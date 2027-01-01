import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCAL_HOSTS, fetchSiteForeign, isOwnOrigin, localHostAllowed, localRequestRefusal, originAllowed, routerPath } from './local-origin-guard.js';
import { DEFAULT_LOCAL_HOSTS as EXPOSURE_DEFAULTS, resolveHttpExposure } from './http-exposure.js';

const req = (url: string, headers: Record<string, string>, method = 'GET') => ({ method, url, headers });
const hosts = [...DEFAULT_LOCAL_HOSTS, 'mybox.local'];

describe('originAllowed (Story 35.1)', () => {
  it('accepts an absent Origin and this machine’s names on any port', () => {
    expect(originAllowed(undefined, hosts)).toBe(true);
    expect(originAllowed('http://localhost:3000', hosts)).toBe(true);
    expect(originAllowed('http://127.0.0.1:5173', hosts)).toBe(true);
    expect(originAllowed('http://[::1]:3000', hosts)).toBe(true);
    expect(originAllowed('http://mybox.local:3000', hosts)).toBe(true);
  });
  it('refuses another site, garbage and null (unless allowed)', () => {
    expect(originAllowed('http://evil.example', hosts)).toBe(false);
    expect(originAllowed('http://localhost.evil.example', hosts)).toBe(false);
    expect(originAllowed('not a url', hosts)).toBe(false);
    expect(originAllowed('null', hosts)).toBe(false);
    expect(originAllowed('null', hosts, { allowNull: true })).toBe(true);
  });
});

describe('localRequestRefusal (Story 35.1)', () => {
  it('refuses a rebinding Host, a missing Host, and allows this machine’s names', () => {
    expect(localRequestRefusal(req('/api/query', { host: 'evil.example:3000' }), hosts)).toBe('not addressed to this machine');
    expect(localRequestRefusal(req('/', {}), hosts)).toBe('not addressed to this machine');
    for (const host of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000', 'mybox.local:3000', 'LOCALHOST:3997']) {
      expect(localRequestRefusal(req('/api/query', { host }), hosts), host).toBeNull();
    }
  });
  it('refuses cross-site requests except a navigation to the web app', () => {
    const cross = { host: 'localhost:3000', 'sec-fetch-site': 'cross-site' };
    expect(localRequestRefusal(req('/api/query', cross), hosts)).toBe('sent from another site');
    expect(localRequestRefusal(req('/api/upload_attachment', { ...cross, 'sec-fetch-mode': 'navigate' }, 'POST'), hosts)).toBe('sent from another site');
    expect(localRequestRefusal(req('/api/query', { ...cross, 'sec-fetch-mode': 'navigate' }), hosts)).toBe('sent from another site');
    expect(localRequestRefusal(req('/people/x', { ...cross, 'sec-fetch-mode': 'no-cors' }), hosts)).toBe('sent from another site');
    expect(localRequestRefusal(req('/people/x', { ...cross, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }), hosts)).toBeNull();
    expect(localRequestRefusal(req('/api/query', { host: 'localhost:3000', 'sec-fetch-site': 'same-origin' }), hosts)).toBeNull();
    expect(localRequestRefusal(req('/api/query', { host: 'localhost:3000', 'sec-fetch-site': 'none' }), hosts)).toBeNull();
  });
  it('refuses a foreign or null Origin outside /mcp', () => {
    expect(localRequestRefusal(req('/api/x', { host: 'localhost:3000', origin: 'http://evil.example' }, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/api/x', { host: 'localhost:3000', origin: 'null' }, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/api/x', { host: 'localhost:5173', origin: 'http://localhost:5173' }, 'POST'), hosts)).toBeNull();
  });
  it('/mcp: no Host check (its own rule), Origin null allowed, foreign Origin and cross-site refused', () => {
    expect(localRequestRefusal(req('/mcp', { host: '192.168.1.20:3000' }, 'POST'), hosts)).toBeNull();
    expect(localRequestRefusal(req('/mcp?x=1', { host: 'evil.example' }, 'POST'), hosts)).toBeNull();
    expect(localRequestRefusal(req('/mcp', { host: 'localhost:3000', origin: 'null', 'content-type': 'application/json' }, 'POST'), hosts)).toBeNull();
    // Review 35.1: another port's page is another origin (a browser there could never get past the preflight anyway).
    expect(localRequestRefusal(req('/mcp', { host: 'localhost:3000', origin: 'http://localhost:6274', 'content-type': 'application/json' }, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/mcp', { host: 'localhost:3000', origin: 'http://evil.example' }, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/mcp', { host: 'localhost:3000', 'sec-fetch-site': 'cross-site' }, 'POST'), hosts)).toBe('sent from another site');
  });
});

describe('review 35.1 patches', () => {
  it('P1: a page on another port of this machine is another origin, and same-site / unknown Sec-Fetch-Site are foreign', () => {
    const base = { host: 'localhost:3000' };
    expect(localRequestRefusal(req('/api/upload_attachment', { ...base, origin: 'http://localhost:8888' }, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/api/query', { ...base, origin: 'http://127.0.0.1:3000' }, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/api/query', { ...base, 'sec-fetch-site': 'same-site' }, 'POST'), hosts)).toBe('sent from another site');
    expect(localRequestRefusal(req('/api/query', { ...base, 'sec-fetch-site': 'cross-site, cross-site' }, 'POST'), hosts)).toBe('sent from another site');
    expect(localRequestRefusal(req('/api/query', { ...base, 'sec-fetch-site': 'bogus' }), hosts)).toBe('sent from another site');
    expect(fetchSiteForeign({ 'sec-fetch-site': ['same-origin', 'same-origin'] } as never)).toBe(true);
    expect(fetchSiteForeign({ 'sec-fetch-site': 'Same-Origin' })).toBe(false);
    expect(fetchSiteForeign({})).toBe(false);
    // Own origin: same name and port, default ports understood.
    expect(isOwnOrigin('http://localhost:3000', 'localhost:3000', hosts)).toBe(true);
    expect(isOwnOrigin('http://localhost', 'localhost:80', hosts)).toBe(true);
    expect(isOwnOrigin('https://mybox.local', 'mybox.local', hosts)).toBe(true);
    expect(isOwnOrigin('http://[::1]:3000', '[::1]:3000', hosts)).toBe(true);
    expect(isOwnOrigin('http://localhost:3001', 'localhost:3000', hosts)).toBe(false);
    expect(isOwnOrigin('https://localhost:3000', 'localhost:3000', hosts)).toBe(true);
    expect(isOwnOrigin('http://evil.example:3000', 'evil.example:3000', hosts)).toBe(false);
    expect(isOwnOrigin('chrome-extension://abc', 'localhost:3000', hosts)).toBe(false);
    expect(isOwnOrigin('http://localhost:3000', undefined, hosts)).toBe(false);
  });

  it('P2: a cross-site frame is not a navigation', () => {
    const cross = { host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' };
    for (const dest of ['iframe', 'frame', 'embed', 'object']) {
      expect(localRequestRefusal(req('/review', { ...cross, 'sec-fetch-dest': dest }), hosts), dest).toBe('sent from another site');
    }
    expect(localRequestRefusal(req('/review', cross), hosts)).toBe('sent from another site');
    expect(localRequestRefusal(req('/review', { ...cross, 'sec-fetch-dest': 'document' }), hosts)).toBeNull();
    expect(localRequestRefusal(req('/review', { ...cross, 'sec-fetch-site': 'same-site', 'sec-fetch-dest': 'document' }), hosts)).toBeNull();
  });

  it('P3: paths are classified as the router sees them (encoded, doubled slashes, dot segments, absolute-form)', () => {
    const nav = { host: 'localhost:3000', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
    for (const url of ['/%61pi/server/sync', '/%41PI/query', '//api/query', '/people/../api/query', '/api', '/%6dcp', '/mcp/', 'http://localhost:3000/api/query', '/%E0%A4%A']) {
      expect(localRequestRefusal(req(url, nav), hosts), url).toBe('sent from another site');
    }
    expect(routerPath('/%61pi/x?y=1')).toBe('/api/x');
    expect(routerPath('http://localhost:3000//api/./x')).toBe('/api/x');
    expect(routerPath('/%E0%A4%A')).toBeNull();
    // Absolute-form /mcp is still /mcp; an encoded variant is not (so its Host is checked).
    expect(localRequestRefusal(req('http://localhost:3000/mcp', { host: '192.168.1.20:3000' }, 'POST'), hosts)).toBeNull();
    expect(localRequestRefusal(req('/%6dcp', { host: 'evil.example' }, 'POST'), hosts)).toBe('not addressed to this machine');
    expect(localRequestRefusal(req('/MCP', { host: 'evil.example' }), hosts)).toBe('not addressed to this machine');
  });

  it('P4: requests through a local proxy or tunnel are refused, except on /mcp', () => {
    for (const name of ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip']) {
      expect(localRequestRefusal(req('/api/health', { host: 'localhost:3000', [name]: '203.0.113.9' }), hosts), name).toBe('forwarded through a proxy');
      expect(localRequestRefusal(req('/people', { host: 'mybox.local', [name]: '203.0.113.9' }), hosts), name).toBe('forwarded through a proxy');
    }
    expect(localRequestRefusal(req('/mcp', { host: 'localhost:3000', 'x-forwarded-for': '203.0.113.9' }, 'POST'), hosts)).toBeNull();
  });

  it('P6: any loopback IP literal is this machine; look-alike names are not', () => {
    for (const host of ['127.0.0.2:3000', '127.1.2.3', '[::ffff:127.0.0.1]:3000', '[::ffff:7f00:1]:3000']) {
      expect(localHostAllowed(host, DEFAULT_LOCAL_HOSTS), host).toBe(true);
      expect(localRequestRefusal(req('/api/health', { host }), DEFAULT_LOCAL_HOSTS), host).toBeNull();
    }
    for (const host of ['127.0.0.2.evil.example', '127.0.0.1.nip.io:3000', '[::2]:3000', '0.0.0.0:3000', '']) {
      expect(localHostAllowed(host, DEFAULT_LOCAL_HOSTS), host).toBe(false);
    }
    expect(localRequestRefusal(req('/api/health', { host: '127.0.0.2:3000', origin: 'http://127.0.0.2:3000' }, 'POST'), DEFAULT_LOCAL_HOSTS)).toBeNull();
  });

  it('P8: one loopback list, shared by the exposure config, the guard and blob maintenance', () => {
    expect(DEFAULT_LOCAL_HOSTS).toBe(EXPOSURE_DEFAULTS);
    expect(resolveHttpExposure({}).allowedHosts).toEqual([...DEFAULT_LOCAL_HOSTS]);
    expect(resolveHttpExposure({ MCP_ALLOWED_HOSTS: 'MyBox.local' }).allowedHosts).toEqual([...DEFAULT_LOCAL_HOSTS, 'mybox.local']);
  });

  it('P9: Origin null on /mcp only on requests a browser would need a preflight for', () => {
    const base = { host: 'localhost:3000', origin: 'null' };
    expect(localRequestRefusal(req('/mcp', { ...base, 'content-type': 'application/json' }, 'POST'), hosts)).toBeNull();
    expect(localRequestRefusal(req('/mcp', { ...base, 'content-type': 'text/plain;charset=UTF-8' }, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/mcp', { ...base, 'content-type': 'multipart/form-data; boundary=x' }, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/mcp', base, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/mcp', base), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/mcp', { ...base, 'mcp-session-id': 's1' }), hosts)).toBeNull();
    expect(localRequestRefusal(req('/mcp', { ...base, 'mcp-session-id': 's1' }, 'DELETE'), hosts)).toBeNull();
  });
});
