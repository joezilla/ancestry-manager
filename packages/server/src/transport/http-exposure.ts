/**
 * Story 11.4 — how the server is exposed over the network, from environment
 * variables. Pure, so the security rules are unit-tested.
 *
 *   MCP_TRANSPORT      stdio (default) | streamable-http | both
 *                      streamable-http / both mount the MCP server at /mcp on
 *                      the Fastify port; stdio / both attach the stdio transport.
 *   HOST               bind address (default 127.0.0.1). Anything that is not a
 *                      loopback address exposes the port to the network.
 *   MCP_HTTP_TOKEN     bearer token for /mcp. REQUIRED when HOST is not loopback
 *                      (the server refuses to start without it), optional on
 *                      loopback. At least 32 characters.
 *   MCP_ALLOWED_HOSTS  extra host names accepted by /mcp when no token is
 *                      configured (comma separated; "mybox.local" matches any
 *                      port, "mybox.local:3000" only that one).
 *
 * Security model (FR65 / NFR16 keep the app local by default):
 *   - Default: loopback only, exactly as before.
 *   - Network bind: only /mcp is reachable from non-loopback clients, and only
 *     with the bearer token; the REST API and the web app answer 403 to them.
 *   - Without a token, /mcp checks the Host header against loopback names so a
 *     web page can't reach it through DNS rebinding. With a token the token is
 *     the protection (a browser page can't attach it).
 */

export type McpTransportMode = 'stdio' | 'streamable-http' | 'both';

export interface HttpExposure {
  host: string;
  /** True when the bind address is reachable from other machines. */
  networkExposed: boolean;
  mcpStdio: boolean;
  mcpHttp: boolean;
  /** Bearer token required on /mcp, or null for none. */
  token: string | null;
  /**
   * Host names /mcp accepts when there is no token (null = no check). An entry
   * without a port matches the name on any port (DNS rebinding works through
   * the attacker's host NAME; the port is irrelevant to it).
   */
  allowedHosts: string[] | null;
}

export const MCP_TOKEN_MIN_LENGTH = 32;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.toLowerCase()) || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** A client address (Fastify `request.ip`) that is this machine. */
export function isLoopbackIp(ip: string | undefined): boolean {
  if (!ip) return false;
  const v = ip.toLowerCase();
  return v === '::1' || /^127\./.test(v) || /^::ffff:127\./.test(v);
}

export class HttpExposureError extends Error {}

export function resolveHttpExposure(env: Record<string, string | undefined>): HttpExposure {
  const rawMode = (env.MCP_TRANSPORT ?? 'stdio').trim();
  const mode = rawMode === 'http' ? 'streamable-http' : rawMode;
  if (mode !== 'stdio' && mode !== 'streamable-http' && mode !== 'both') {
    throw new HttpExposureError(`MCP_TRANSPORT must be stdio, streamable-http or both (got "${rawMode}")`);
  }
  const host = (env.HOST ?? '127.0.0.1').trim() || '127.0.0.1';
  const networkExposed = !isLoopbackHost(host);
  const tokenRaw = env.MCP_HTTP_TOKEN?.trim() ?? '';
  const token = tokenRaw.length > 0 ? tokenRaw : null;

  if (token !== null && token.length < MCP_TOKEN_MIN_LENGTH) {
    throw new HttpExposureError(
      `MCP_HTTP_TOKEN must be at least ${MCP_TOKEN_MIN_LENGTH} characters (generate one with: openssl rand -hex 32)`,
    );
  }
  if (networkExposed && token === null) {
    throw new HttpExposureError(
      `HOST=${host} exposes the server to the network; set MCP_HTTP_TOKEN (openssl rand -hex 32) or bind to 127.0.0.1`,
    );
  }
  if (networkExposed && mode === 'stdio') {
    throw new HttpExposureError(
      `HOST=${host} only makes sense with MCP_TRANSPORT=streamable-http or both: the REST API and web app stay local-only`,
    );
  }

  const extra = (env.MCP_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const allowedHosts = token === null ? ['localhost', '127.0.0.1', '[::1]', ...extra] : null;

  return {
    host,
    networkExposed,
    mcpStdio: mode === 'stdio' || mode === 'both',
    mcpHttp: mode === 'streamable-http' || mode === 'both',
    token,
    allowedHosts,
  };
}

/** Does a request's Host header match the allow-list? (see HttpExposure.allowedHosts) */
export function hostAllowed(hostHeader: string | undefined, allowed: string[]): boolean {
  const host = (hostHeader ?? '').trim().toLowerCase();
  if (!host) return false;
  const withPort = (h: string) => /:\d+$/.test(h) && !h.endsWith(']');
  // "[::1]:3000" -> "[::1]", "localhost:3000" -> "localhost"
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.replace(/:\d+$/, '');
  return allowed.some((entry) => (withPort(entry) ? entry === host : entry === name));
}
