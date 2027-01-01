import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCAL_HOSTS, localRequestRefusal, originAllowed } from './local-origin-guard.js';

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
    expect(localRequestRefusal(req('/people/x', { ...cross, 'sec-fetch-mode': 'navigate' }), hosts)).toBeNull();
    expect(localRequestRefusal(req('/api/query', { host: 'localhost:3000', 'sec-fetch-site': 'same-origin' }), hosts)).toBeNull();
    expect(localRequestRefusal(req('/api/query', { host: 'localhost:3000', 'sec-fetch-site': 'same-site' }), hosts)).toBeNull();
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
    expect(localRequestRefusal(req('/mcp', { host: 'localhost:3000', origin: 'null' }, 'POST'), hosts)).toBeNull();
    expect(localRequestRefusal(req('/mcp', { host: 'localhost:3000', origin: 'http://localhost:6274' }, 'POST'), hosts)).toBeNull();
    expect(localRequestRefusal(req('/mcp', { host: 'localhost:3000', origin: 'http://evil.example' }, 'POST'), hosts)).toBe('sent from another origin');
    expect(localRequestRefusal(req('/mcp', { host: 'localhost:3000', 'sec-fetch-site': 'cross-site' }, 'POST'), hosts)).toBe('sent from another site');
  });
});
