import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveHttpExposure } from '../transport/http-exposure.js';
import { McpHttpSettings, MCP_SETTINGS_FILE, STATE_DIR_NAME } from './mcp-http-settings.js';

const ENV_TOKEN = 'env-token-0123456789abcdef0123456789abcdef';

describe('McpHttpSettings', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-mcp-settings-'));
  });
  afterEach(async () => rm(root, { recursive: true, force: true }));
  const load = (env: Record<string, string> = {}) =>
    McpHttpSettings.load({ dataRepoRoot: root, exposure: resolveHttpExposure(env), port: 3000, now: () => '2026-12-19T12:00:00.000Z' });

  it('starts switched off with no token, and makes its state directory ignore itself in git', async () => {
    const s = await load();
    expect(s.isEnabled()).toBe(false);
    expect(s.status()).toMatchObject({ http: { enabled: false, locked_by_environment: false, port: 3000 }, token: { configured: false, source: null } });
    expect(await readFile(path.join(root, STATE_DIR_NAME, '.gitignore'), 'utf8')).toMatch(/^\*$/m);
  });

  it('switching on persists across restarts', async () => {
    await (await load()).setEnabled(true);
    expect((await load()).isEnabled()).toBe(true);
  });

  it('stores only a hash of the generated token (file mode 0600); the plain token is returned once', async () => {
    const s = await load();
    const { token, status } = await s.generateToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(status.token).toEqual({ configured: true, source: 'settings', hint: token.slice(-4), created_at: '2026-12-19T12:00:00.000Z' });
    const file = path.join(root, STATE_DIR_NAME, MCP_SETTINGS_FILE);
    const raw = await readFile(file, 'utf8');
    expect(raw).not.toContain(token);
    expect(JSON.parse(raw).token_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(status)).not.toContain(token);
  });

  it('authorizes the bearer token; rotating invalidates the old one', async () => {
    const s = await load();
    const { token } = await s.generateToken();
    expect(s.authorize(`Bearer ${token}`, 'evil.example')).toBe('ok'); // a token replaces the Host check
    expect(s.authorize(undefined, 'localhost:3000')).toBe('unauthorized');
    const { token: next } = await s.generateToken();
    expect(s.authorize(`Bearer ${token}`, 'localhost')).toBe('unauthorized');
    expect((await load()).authorize(`Bearer ${next}`, 'localhost')).toBe('ok'); // survives restart
  });

  it('without a token, only loopback Host names pass', async () => {
    const s = await load();
    expect(s.authorize(undefined, '127.0.0.1:3000')).toBe('ok');
    expect(s.authorize(undefined, 'evil.example:3000')).toBe('bad_host');
  });

  it('removing the token returns to the Host check', async () => {
    const s = await load();
    await s.generateToken();
    await s.clearToken();
    expect(s.status().token.configured).toBe(false);
    expect(s.authorize(undefined, 'localhost')).toBe('ok');
  });

  it('the environment wins and locks the controls', async () => {
    const s = await load({ MCP_TRANSPORT: 'streamable-http', MCP_HTTP_TOKEN: ENV_TOKEN });
    expect(s.status()).toMatchObject({ http: { enabled: true, locked_by_environment: true }, token: { source: 'environment', hint: ENV_TOKEN.slice(-4) } });
    await expect(s.setEnabled(false)).rejects.toThrow(/MCP_TRANSPORT/);
    await expect(s.generateToken()).rejects.toThrow(/MCP_HTTP_TOKEN/);
    await expect(s.clearToken()).rejects.toThrow(/MCP_HTTP_TOKEN/);
    expect(s.authorize(`Bearer ${ENV_TOKEN}`, 'x')).toBe('ok');
  });

  it('refuses to remove the token while the server is reachable from the network', async () => {
    const first = await load();
    await first.generateToken();
    const exposed = await load({ HOST: '0.0.0.0' });
    await expect(exposed.clearToken()).rejects.toThrow(/reachable from the network/);
  });
});
