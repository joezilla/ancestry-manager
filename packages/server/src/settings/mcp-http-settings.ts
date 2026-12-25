/**
 * MCP over HTTP — runtime settings (the Settings screen), layered over the
 * environment (transport/http-exposure.ts).
 *
 * Stored in `<data repo>/.ancestry-manager-state/mcp-http.json` (mode 0600):
 * app configuration, not research data, so it lives in the untracked state
 * directory and is never committed. That directory gets its own `.gitignore`
 * (`*`) so a stray `git add -A` in the data repo can't pick it up either.
 *
 * The token itself is NEVER stored: only its SHA-256, a 4-character hint, and
 * when it was created. The plain token is returned once, when generated.
 *
 * Precedence: MCP_TRANSPORT=streamable-http|both forces the endpoint on and
 * MCP_HTTP_TOKEN supplies the token; the screen shows those as set by the
 * environment and can't change them.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { STATE_DIR_GITIGNORE } from '@ancestry-manager/core';
import { hostAllowed, type HttpExposure } from '../transport/http-exposure.js';

export const STATE_DIR_NAME = '.ancestry-manager-state';
export const MCP_SETTINGS_FILE = 'mcp-http.json';

interface Stored {
  enabled: boolean;
  token_sha256: string | null;
  token_hint: string | null;
  token_created_at: string | null;
}
const EMPTY: Stored = { enabled: false, token_sha256: null, token_hint: null, token_created_at: null };

export interface McpHttpStatus {
  http: {
    enabled: boolean;
    /** True when MCP_TRANSPORT forces the endpoint on (the switch is locked). */
    locked_by_environment: boolean;
    path: '/mcp';
    host: string;
    port: number;
    network_exposed: boolean;
  };
  token: {
    configured: boolean;
    source: 'environment' | 'settings' | null;
    /** Last 4 characters, to recognise which token a client holds. */
    hint: string | null;
    created_at: string | null;
  };
  stdio: { enabled: boolean };
}

export type AuthResult = 'ok' | 'unauthorized' | 'bad_host';

export class McpSettingsError extends Error {
  constructor(
    message: string,
    readonly status: 409 | 400,
  ) {
    super(message);
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Write the state directory's own .gitignore so nothing in it is ever committed. */
export async function ensureStateDir(dataRepoRoot: string): Promise<string> {
  const dir = path.join(dataRepoRoot, STATE_DIR_NAME);
  await mkdir(dir, { recursive: true });
  const gi = path.join(dir, '.gitignore');
  const want = STATE_DIR_GITIGNORE;
  const have = await readFile(gi, 'utf8').catch(() => null);
  if (have !== want) await writeFile(gi, want, 'utf8');
  return dir;
}

export class McpHttpSettings {
  private stored: Stored;
  private readonly envTokenSha: string | null;

  private constructor(
    private readonly file: string,
    private readonly exposure: HttpExposure,
    private readonly port: number,
    private readonly now: () => string,
    stored: Stored,
  ) {
    this.stored = stored;
    this.envTokenSha = exposure.token ? sha256(exposure.token) : null;
  }

  static async load(opts: { dataRepoRoot: string; exposure: HttpExposure; port: number; now?: () => string }): Promise<McpHttpSettings> {
    const dir = await ensureStateDir(opts.dataRepoRoot);
    const file = path.join(dir, MCP_SETTINGS_FILE);
    let stored = { ...EMPTY };
    try {
      const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<Stored>;
      stored = {
        enabled: raw.enabled === true,
        token_sha256: typeof raw.token_sha256 === 'string' && /^[0-9a-f]{64}$/.test(raw.token_sha256) ? raw.token_sha256 : null,
        token_hint: typeof raw.token_hint === 'string' ? raw.token_hint : null,
        token_created_at: typeof raw.token_created_at === 'string' ? raw.token_created_at : null,
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    return new McpHttpSettings(file, opts.exposure, opts.port, opts.now ?? (() => new Date().toISOString()), stored);
  }

  /** A token from either source exists (startup check for network binds). */
  get hasToken(): boolean {
    return this.envTokenSha !== null || this.stored.token_sha256 !== null;
  }

  isEnabled(): boolean {
    return this.exposure.mcpHttp || this.stored.enabled;
  }

  /** May this /mcp request proceed? */
  authorize(authorization: string | undefined, host: string | undefined): AuthResult {
    const expected = this.envTokenSha ?? this.stored.token_sha256;
    if (expected !== null) {
      const m = /^Bearer\s+(.+)$/i.exec(authorization ?? '');
      if (!m) return 'unauthorized';
      const got = Buffer.from(sha256(m[1]!.trim()), 'hex');
      return timingSafeEqual(got, Buffer.from(expected, 'hex')) ? 'ok' : 'unauthorized';
    }
    return hostAllowed(host, this.exposure.allowedHosts) ? 'ok' : 'bad_host';
  }

  /** The settings API only answers requests addressed to this machine's own names. */
  hostIsLocal(host: string | undefined): boolean {
    return hostAllowed(host, this.exposure.allowedHosts);
  }

  status(): McpHttpStatus {
    const source = this.envTokenSha ? 'environment' : this.stored.token_sha256 ? 'settings' : null;
    return {
      http: {
        enabled: this.isEnabled(),
        locked_by_environment: this.exposure.mcpHttp,
        path: '/mcp',
        host: this.exposure.host,
        port: this.port,
        network_exposed: this.exposure.networkExposed,
      },
      token: {
        configured: source !== null,
        source,
        hint: source === 'environment' ? this.exposure.token!.slice(-4) : this.stored.token_hint,
        created_at: source === 'settings' ? this.stored.token_created_at : null,
      },
      stdio: { enabled: this.exposure.mcpStdio },
    };
  }

  async setEnabled(enabled: boolean): Promise<McpHttpStatus> {
    if (this.exposure.mcpHttp && !enabled) {
      throw new McpSettingsError('The MCP endpoint is switched on by MCP_TRANSPORT; change the environment and restart to turn it off', 409);
    }
    await this.save({ ...this.stored, enabled });
    return this.status();
  }

  /** Create (or replace) the Settings-screen token. Returns the plain token: the only time it exists outside the client. */
  async generateToken(): Promise<{ token: string; status: McpHttpStatus }> {
    if (this.envTokenSha) {
      throw new McpSettingsError('The token is set by MCP_HTTP_TOKEN; change the environment and restart to replace it', 409);
    }
    const token = randomBytes(32).toString('base64url'); // 43 chars, 256 bits
    await this.save({ ...this.stored, token_sha256: sha256(token), token_hint: token.slice(-4), token_created_at: this.now() });
    return { token, status: this.status() };
  }

  async clearToken(): Promise<McpHttpStatus> {
    if (this.envTokenSha) {
      throw new McpSettingsError('The token is set by MCP_HTTP_TOKEN; change the environment and restart to remove it', 409);
    }
    if (this.exposure.networkExposed) {
      throw new McpSettingsError(
        `The server is reachable from the network (HOST=${this.exposure.host}); it needs a token. Rotate it instead, or bind to 127.0.0.1 and restart`,
        409,
      );
    }
    await this.save({ ...this.stored, token_sha256: null, token_hint: null, token_created_at: null });
    return this.status();
  }

  /** Story 27.4 — the stored Settings-screen token (hash only), for import into auth mode. */
  storedTokenForImport(): { sha256: string; hint: string; createdAt: string | null } | null {
    const s = this.stored;
    return s.token_sha256 ? { sha256: s.token_sha256, hint: s.token_hint ?? '????', createdAt: s.token_created_at } : null;
  }

  /** Story 27.4 — drop the stored token after its import (auth mode checks personal tokens instead). */
  async forgetStoredToken(): Promise<void> {
    await this.save({ ...this.stored, token_sha256: null, token_hint: null, token_created_at: null });
  }

  private async save(next: Stored): Promise<void> {
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, this.file);
    this.stored = next;
  }
}
