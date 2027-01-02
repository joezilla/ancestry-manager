import { isIP } from 'node:net';
import { parseTomlTable } from '@otlet/core';
import { isLoopbackHost } from '../transport/http-exposure.js';

/**
 * Auth mode from the environment and `[auth]` in
 * `.otlet.toml` (spec §1). Pure, so the rules are unit-tested.
 *
 *   OTLET_AUTH=on|off              [auth] enabled = true|false     default off
 *   OTLET_TRUST_PROXY=<cidr>,…     [auth] trust_proxy = "<cidr>,…" default none
 *   OTLET_PUBLIC_ORIGIN=https://…  [auth] public_origin = "…"      required with a proxy
 *   OTLET_SESSION_IDLE_DAYS=7      [auth] session_idle_days = 7
 *   OTLET_SESSION_MAX_DAYS=30      [auth] session_max_days = 30
 *
 * The environment wins; an empty variable counts as unset. A proxy without
 * auth is refused: behind a proxy every request comes from loopback.
 */

export interface AuthMode {
  enabled: boolean;
  /** Trusted proxy hops (IPs or CIDRs) for Fastify's trustProxy; empty = none. */
  trustProxy: string[];
  /** e.g. https://tree.example.com (no path); null = the request's own Host. */
  publicOrigin: string | null;
  sessionIdleMs: number;
  sessionMaxMs: number;
}

export class AuthModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthModeError';
  }
}

const DAY = 86_400_000;
export const DEFAULT_SESSION_IDLE_DAYS = 7;
export const DEFAULT_SESSION_MAX_DAYS = 30;

const ENV_TO_TOML = {
  OTLET_AUTH: 'enabled',
  OTLET_TRUST_PROXY: 'trust_proxy',
  OTLET_PUBLIC_ORIGIN: 'public_origin',
  OTLET_SESSION_IDLE_DAYS: 'session_idle_days',
  OTLET_SESSION_MAX_DAYS: 'session_max_days',
} as const;

function validCidr(entry: string): boolean {
  const [addr, prefix, extra] = entry.split('/');
  if (extra !== undefined || !addr) return false;
  const kind = isIP(addr);
  if (kind === 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  const n = Number(prefix);
  return n >= 0 && n <= (kind === 4 ? 32 : 128);
}

function parseDays(raw: string | undefined, name: string, dflt: number): number {
  if (raw === undefined) return dflt;
  if (!/^\d{1,4}$/.test(raw) || Number(raw) < 1) throw new AuthModeError(`${name} must be a whole number of days, at least 1`);
  return Number(raw);
}

/** In auth mode /mcp takes personal tokens; an MCP_HTTP_TOKEN would be a shared back door. */
export function assertNoSharedMcpTokenInAuthMode(mode: AuthMode, env: Record<string, string | undefined>): void {
  if (mode.enabled && (env.MCP_HTTP_TOKEN ?? '').trim() !== '') {
    throw new AuthModeError(
      "MCP_HTTP_TOKEN can't be used with OTLET_AUTH=on: create a personal token (POST /api/tokens, or pnpm auth:create-token) and use it instead",
    );
  }
}

export function resolveAuthMode(env: Record<string, string | undefined>, tomlText?: string): AuthMode {
  const toml = tomlText ? parseTomlTable(tomlText, 'auth', (m) => new AuthModeError(m)) : {};
  const get = (k: keyof typeof ENV_TO_TOML): string | undefined => {
    const e = env[k];
    const v = e !== undefined && e.trim() !== '' ? e.trim() : toml[ENV_TO_TOML[k]]?.trim();
    return v === '' ? undefined : v;
  };

  const rawAuth = (get('OTLET_AUTH') ?? 'off').toLowerCase();
  const enabled = rawAuth === 'on' || rawAuth === 'true' ? true : rawAuth === 'off' || rawAuth === 'false' ? false : null;
  if (enabled === null) throw new AuthModeError(`OTLET_AUTH must be on or off (got "${rawAuth}")`);

  const trustProxy = (get('OTLET_TRUST_PROXY') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const entry of trustProxy) {
    if (!validCidr(entry)) throw new AuthModeError(`OTLET_TRUST_PROXY: "${entry}" is not an IP address or CIDR (e.g. 10.0.0.0/8)`);
  }
  if (!enabled && trustProxy.length > 0) throw new AuthModeError('a proxy needs auth: set OTLET_AUTH=on');

  let publicOrigin: string | null = null;
  const rawOrigin = get('OTLET_PUBLIC_ORIGIN');
  if (rawOrigin !== undefined) {
    let u: URL;
    try {
      u = new URL(rawOrigin);
    } catch {
      throw new AuthModeError('OTLET_PUBLIC_ORIGIN must be a URL such as https://tree.example.com');
    }
    if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || u.username || u.password) {
      throw new AuthModeError('OTLET_PUBLIC_ORIGIN must be an origin only (scheme, host and optional port, no path)');
    }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopbackHost(u.hostname))) {
      throw new AuthModeError('OTLET_PUBLIC_ORIGIN must use https (plain http only for localhost)');
    }
    publicOrigin = u.origin;
  }
  if (enabled && trustProxy.length > 0 && publicOrigin === null) {
    throw new AuthModeError('OTLET_PUBLIC_ORIGIN is required with OTLET_TRUST_PROXY (the address people use, e.g. https://tree.example.com)');
  }

  const idleDays = parseDays(get('OTLET_SESSION_IDLE_DAYS'), 'OTLET_SESSION_IDLE_DAYS', DEFAULT_SESSION_IDLE_DAYS);
  const maxDays = parseDays(get('OTLET_SESSION_MAX_DAYS'), 'OTLET_SESSION_MAX_DAYS', DEFAULT_SESSION_MAX_DAYS);
  if (idleDays > maxDays) throw new AuthModeError('OTLET_SESSION_IDLE_DAYS must not be longer than OTLET_SESSION_MAX_DAYS');

  return { enabled, trustProxy, publicOrigin, sessionIdleMs: idleDays * DAY, sessionMaxMs: maxDays * DAY };
}
