/**
 * Story 11.4 — how the server is exposed over the network, from environment
 * variables. Pure, so the security rules are unit-tested.
 *
 *   MCP_TRANSPORT      stdio (default) | streamable-http | both
 *                      streamable-http / both mount the MCP server at /mcp on
 *                      the Fastify port; stdio / both attach the stdio transport.
 *   HOST               bind address (default 127.0.0.1). Anything that is not a
 *                      loopback address exposes the port to the network.
 *   MCP_HTTP_TOKEN     bearer token for /mcp. At least 32 characters. A token can
 *                      also be generated on the Settings screen (stored hashed in
 *                      .ancestry-manager-state/); the environment wins. A network
 *                      bind REQUIRES one of the two (checked at startup).
 *   MCP_ALLOWED_HOSTS  other names of this machine (comma separated;
 *                      "mybox.local" matches any port, "mybox.local:3000" only
 *                      that one). Accepted by /mcp when no token is configured,
 *                      by the settings API, and (Story 35.1) by the local-mode
 *                      Host/Origin guard for the whole app
 *                      (local-origin-guard.ts).
 *
 * Security model (FR65 / NFR16 keep the app local by default):
 *   - Default: loopback only, MCP over stdio, /mcp switched off (it can be
 *     switched on at runtime from the Settings screen; see mcp-http-settings.ts).
 *   - Network bind: only /mcp is reachable from non-loopback clients, and only
 *     with the bearer token; the REST API and the web app answer 403 to them.
 *   - Without a token, /mcp checks the Host header against loopback names so a
 *     web page can't reach it through DNS rebinding. With a token the token is
 *     the protection (a browser page can't attach it).
 *   - Story 35.1: in local mode every other route requires a Host that is one
 *     of allowedHosts (or a loopback literal) and refuses cross-site and
 *     other-port requests, Origins other than the request's own, and proxied
 *     requests (transport/local-origin-guard.ts).
 */

export type McpTransportMode = 'stdio' | 'streamable-http' | 'both';

export interface HttpExposure {
  host: string;
  /** True when the bind address is reachable from other machines. */
  networkExposed: boolean;
  mcpStdio: boolean;
  mcpHttp: boolean;
  /** Bearer token from MCP_HTTP_TOKEN, or null (a Settings-screen token may still apply). */
  token: string | null;
  /**
   * Host names accepted when no token applies, and always by the settings API.
   * An entry without a port matches the name on any port (DNS rebinding works
   * through the attacker's host NAME; the port is irrelevant to it).
   */
  allowedHosts: string[];
}

export const MCP_TOKEN_MIN_LENGTH = 32;
/** This machine's loopback names, always in allowedHosts (the one list; review 35.1). */
export const DEFAULT_LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];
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
  // A network bind without any token is refused at startup by
  // assertNetworkBindHasToken(), once the Settings-screen token is known.

  const extra = (env.MCP_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const allowedHosts = [...DEFAULT_LOCAL_HOSTS, ...extra];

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

/** Startup rule: a network bind needs a token, from the environment or the Settings screen. */
export function assertNetworkBindHasToken(exposure: HttpExposure, settingsTokenPresent: boolean): void {
  if (exposure.networkExposed && exposure.token === null && !settingsTokenPresent) {
    throw new HttpExposureError(
      `HOST=${exposure.host} exposes the server to the network; set MCP_HTTP_TOKEN (openssl rand -hex 32), ` +
        'generate a token on the Settings screen first, or bind to 127.0.0.1',
    );
  }
}
