import { describe, expect, it } from 'vitest';
import { assertNetworkBindHasToken, hostAllowed, HttpExposureError, isLoopbackHost, isLoopbackIp, MCP_TOKEN_MIN_LENGTH, resolveHttpExposure } from './http-exposure.js';

const TOKEN = 'a'.repeat(MCP_TOKEN_MIN_LENGTH);

describe('resolveHttpExposure (Story 11.4)', () => {
  it('defaults to stdio on loopback, exactly as before', () => {
    expect(resolveHttpExposure({})).toMatchObject({
      host: '127.0.0.1',
      networkExposed: false,
      mcpStdio: true,
      mcpHttp: false,
      token: null,
    });
  });

  it.each([
    ['streamable-http', false, true],
    ['http', false, true],
    ['both', true, true],
    ['stdio', true, false],
  ])('MCP_TRANSPORT=%s -> stdio %s, http %s', (mode, stdio, http) => {
    const e = resolveHttpExposure({ MCP_TRANSPORT: mode });
    expect([e.mcpStdio, e.mcpHttp]).toEqual([stdio, http]);
  });

  it('rejects an unknown transport', () => {
    expect(() => resolveHttpExposure({ MCP_TRANSPORT: 'sse' })).toThrow(HttpExposureError);
  });

  it('without a token, /mcp only accepts loopback Host headers (DNS-rebinding guard) plus MCP_ALLOWED_HOSTS', () => {
    const e = resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http', MCP_ALLOWED_HOSTS: 'mybox.local:3000, Other' });
    expect(e.allowedHosts).toEqual(['localhost', '127.0.0.1', '[::1]', 'mybox.local:3000', 'other']);
  });

  it('hostAllowed: a name matches on any port; an entry with a port only on that port', () => {
    const allowed = ['localhost', '127.0.0.1', '[::1]', 'mybox.local:3000'];
    for (const h of ['localhost:3000', 'LOCALHOST:5173', '127.0.0.1:41234', '[::1]:3000', 'localhost', 'mybox.local:3000']) {
      expect(hostAllowed(h, allowed)).toBe(true);
    }
    for (const h of ['evil.example', 'evil.example:3000', 'mybox.local:4000', 'localhost.evil.example', '127.0.0.1.nip.io:3000', '', undefined]) {
      expect(hostAllowed(h, allowed)).toBe(false);
    }
  });

  it('a network bind needs a token from the environment or the Settings screen (checked at startup)', () => {
    const bare = resolveHttpExposure({ HOST: '0.0.0.0' });
    expect(() => assertNetworkBindHasToken(bare, false)).toThrow(/MCP_HTTP_TOKEN.*Settings screen/);
    expect(() => assertNetworkBindHasToken(bare, true)).not.toThrow();
    expect(() => assertNetworkBindHasToken(resolveHttpExposure({ HOST: '0.0.0.0', MCP_HTTP_TOKEN: TOKEN }), false)).not.toThrow();
    expect(() => assertNetworkBindHasToken(resolveHttpExposure({}), false)).not.toThrow(); // loopback
  });

  it('refuses a short token', () => {
    expect(() => resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http', MCP_HTTP_TOKEN: 'short' })).toThrow(/at least 32/);
  });

  it('accepts a network bind with a token', () => {
    expect(resolveHttpExposure({ MCP_TRANSPORT: 'streamable-http', HOST: '0.0.0.0', MCP_HTTP_TOKEN: TOKEN })).toMatchObject({
      host: '0.0.0.0',
      networkExposed: true,
      token: TOKEN,
    });
  });

  it('recognises loopback hosts and client IPs', () => {
    for (const h of ['127.0.0.1', 'localhost', '::1', '127.0.0.2']) expect(isLoopbackHost(h)).toBe(true);
    for (const h of ['0.0.0.0', '192.168.1.5', 'mybox.local']) expect(isLoopbackHost(h)).toBe(false);
    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(isLoopbackIp(ip)).toBe(true);
    for (const ip of ['10.0.0.5', '::ffff:10.0.0.5', undefined]) expect(isLoopbackIp(ip)).toBe(false);
  });
});
