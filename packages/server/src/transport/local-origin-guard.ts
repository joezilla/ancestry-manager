/**
 * Story 35.1 — the local-mode Host/Origin guard (architecture review 2027-01-01, I-1).
 *
 * Local mode has no sign-in: anything that reaches the server acts as the owner.
 * The loopback bind keeps other machines out, but not a web page in the owner's
 * own browser:
 *   - DNS rebinding: a page on evil.example re-points its name at 127.0.0.1 and
 *     then reads the archive "same-origin". Its requests carry `Host: evil.example`.
 *   - Cross-site requests: a multipart form POST is a CORS "simple request", so a
 *     page on any site could store files or drive writes without a preflight.
 *     Browsers mark those with `Sec-Fetch-Site: cross-site` and an `Origin`.
 *   - Another program's page on this machine (another port: a dev server, a
 *     notebook) is "same-site" to the browser, since ports don't count for sites.
 *   - Framing (clickjacking) and local proxies or tunnels that hand other devices
 *     a loopback connection.
 *
 * So, in local mode, every request:
 *   - must be addressed to one of this machine's names (`HttpExposure.allowedHosts`:
 *     localhost, 127.0.0.1, [::1] plus MCP_ALLOWED_HOSTS; any loopback IP literal
 *     too). Names match on any port (rebinding works through the NAME; see hostAllowed);
 *   - must not be marked by the browser as coming from anywhere but this origin
 *     (`Sec-Fetch-Site` other than `same-origin` / `none` is refused);
 *   - if it carries an `Origin`, that must be the request's own origin: same name
 *     and port as its `Host` (review 35.1: not merely "a name of this machine on
 *     any port"). The Vite dev proxy forwards `Host: localhost:5173` with
 *     `Origin: http://localhost:5173`, so it passes;
 *   - must not carry forwarding headers (`Forwarded`, `X-Forwarded-For`, ...): a
 *     proxy or tunnel on this machine would otherwise give other devices the
 *     unauthenticated app. Use auth mode for that;
 *   - gets `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'`.
 *
 * Exceptions:
 *   - `/mcp` skips the Host and forwarding checks: it has its own (token, or Host
 *     when no token; McpHttpSettings.authorize), and a LAN client with the token
 *     on a network bind addresses it by the machine's LAN name. `Origin: null`
 *     is accepted there for non-browser tools, but only on requests a browser
 *     can't send without a preflight (e.g. a JSON POST), which this server never
 *     approves (no CORS).
 *   - A top-level navigation (GET/HEAD, `Sec-Fetch-Mode: navigate`,
 *     `Sec-Fetch-Dest: document`) from another site to the web app is allowed, so
 *     links into the app from mail or the docs open; the linking page can't read
 *     the result. Frames are not navigations here.
 *
 * Paths are classified the way the router sees them (percent-decoded, dot
 * segments and repeated slashes resolved, absolute-form targets reduced to their
 * path), so `/%61pi/...` counts as the API.
 *
 * Auth mode doesn't use this: sign-in, same-origin and CSRF checks
 * (auth/plugin.ts) cover it there.
 */
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ERROR_TYPES, problem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { DEFAULT_LOCAL_HOSTS, hostAllowed } from './http-exposure.js';
import { MCP_HTTP_PATH } from './streamable-http.js';

export { DEFAULT_LOCAL_HOSTS };

/** Headers a proxy adds; a local-mode request carrying one came through a proxy or tunnel. */
export const FORWARDING_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip'] as const;

type Headers = FastifyRequest['headers'];

/** Did the browser mark this request as coming from another site? (blob maintenance, auth mode) */
export function isCrossSite(headers: Headers): boolean {
  return headers['sec-fetch-site'] === 'cross-site';
}

/**
 * Local mode: does Fetch Metadata say the request came from anywhere but this
 * origin or the user (typed URL, bookmark)? Absent (older browsers, non-browser
 * clients) is not foreign; `cross-site`, `same-site` (another port of this
 * machine), unknown and repeated values are.
 */
export function fetchSiteForeign(headers: Headers): boolean {
  const v = headers['sec-fetch-site'];
  if (v === undefined) return false;
  if (typeof v !== 'string') return true;
  const t = v.trim().toLowerCase();
  return t !== 'same-origin' && t !== 'none';
}

/**
 * Is this Origin header one of this machine's names (any port)? An absent Origin
 * passes. `null` and unparseable values fail unless `allowNull`. Blob
 * maintenance uses it; the global guard uses the stricter `isOwnOrigin`.
 */
export function originAllowed(origin: string | undefined, allowedHosts: readonly string[], opts: { allowNull?: boolean } = {}): boolean {
  if (origin === undefined) return true;
  if (origin === 'null') return opts.allowNull === true;
  let host = '';
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  return host !== '' && hostAllowed(host, [...allowedHosts]);
}

/** The name part of a Host value ("[::1]:3000" -> "[::1]", "localhost:3000" -> "localhost"). */
function hostName(host: string): string {
  return host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.replace(/:\d+$/, '');
}

/** A loopback IP literal: always this machine, whatever the name list says. */
function isLoopbackLiteral(name: string): boolean {
  return (
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name) ||
    name === '[::1]' ||
    /^\[::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3}\]$/.test(name) ||
    /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(name)
  );
}

/** Is this Host value one of this machine's names? (allowedHosts, or any loopback IP literal) */
export function localHostAllowed(hostHeader: string | undefined, allowedHosts: readonly string[]): boolean {
  const host = (hostHeader ?? '').trim().toLowerCase();
  if (!host) return false;
  return hostAllowed(host, [...allowedHosts]) || isLoopbackLiteral(hostName(host));
}

/**
 * Is this Origin the request's own origin: an http(s) origin on one of this
 * machine's names, with the same name and port as the request's Host? An absent
 * Origin passes; `null` and anything unparseable fail.
 */
export function isOwnOrigin(origin: string | undefined, hostHeader: string | undefined, allowedHosts: readonly string[]): boolean {
  if (origin === undefined) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (!localHostAllowed(url.host, allowedHosts)) return false;
  const host = (hostHeader ?? '').trim().toLowerCase();
  if (!host) return false;
  const defaultPort = url.protocol === 'https:' ? '443' : '80';
  const name = hostName(host);
  const port = host.slice(name.length).replace(/^:/, '') || defaultPort;
  return url.hostname.toLowerCase() === name && (url.port || defaultPort) === port;
}

/** The request target's path as sent (absolute-form reduced to its path; no decoding). */
function rawPath(url: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    try {
      return new URL(url).pathname;
    } catch {
      return '';
    }
  }
  return url.split(/[?#]/)[0] ?? '';
}

/**
 * The path the way the router matches it (percent-decoded, dot segments and
 * repeated slashes resolved), lower-cased; null when it doesn't decode.
 */
export function routerPath(url: string): string | null {
  let p = rawPath(url);
  try {
    p = decodeURIComponent(p);
  } catch {
    return null;
  }
  return path.posix.normalize(p).toLowerCase();
}

const SIMPLE_CONTENT_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain']);

/** Could a browser send this request cross-origin without a CORS preflight? */
export function isCorsSimple(method: string, headers: Headers): boolean {
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') return false;
  if (headers.authorization !== undefined || headers['mcp-session-id'] !== undefined || headers['last-event-id'] !== undefined) return false;
  const ct = headers['content-type'];
  if (ct === undefined) return true;
  const mime = String(ct).split(';')[0]!.trim().toLowerCase();
  return SIMPLE_CONTENT_TYPES.has(mime);
}

export type LocalRefusal =
  | 'not addressed to this machine'
  | 'sent from another site'
  | 'sent from another origin'
  | 'forwarded through a proxy';

/** Why a local-mode request is refused, or null when it may proceed. */
export function localRequestRefusal(request: Pick<FastifyRequest, 'method' | 'url' | 'headers'>, allowedHosts: readonly string[]): LocalRefusal | null {
  const h = request.headers;
  // Skipping the Host check needs the exact /mcp route; every variant is checked like any other path.
  const isMcp = rawPath(request.url) === MCP_HTTP_PATH;
  const routed = routerPath(request.url);
  if (!isMcp) {
    if (!localHostAllowed(h.host, allowedHosts)) return 'not addressed to this machine';
    if (FORWARDING_HEADERS.some((name) => h[name] !== undefined)) return 'forwarded through a proxy';
  }
  if (fetchSiteForeign(h)) {
    const site = h['sec-fetch-site'];
    const navigation =
      (site === 'cross-site' || site === 'same-site') &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      h['sec-fetch-mode'] === 'navigate' &&
      h['sec-fetch-dest'] === 'document';
    const apiOrMcp = routed === null || routed === '/api' || routed.startsWith('/api/') || routed === '/mcp' || routed.startsWith('/mcp/');
    if (!navigation || apiOrMcp || isMcp) return 'sent from another site';
  }
  if (h.origin === 'null') {
    // Non-browser tools may send `null` to /mcp; a browser page (sandboxed frame) only gets there with a preflight.
    if (!isMcp || isCorsSimple(request.method, h)) return 'sent from another origin';
  } else if (!isOwnOrigin(h.origin, h.host, allowedHosts)) {
    return 'sent from another origin';
  }
  return null;
}

const clip = (v: unknown): string | undefined => (typeof v === 'string' ? v.slice(0, 120) : undefined);

/** Register the guard as an onRequest hook (local mode only; see app.ts). */
export function registerLocalOriginGuard(app: FastifyInstance, opts: { allowedHosts?: readonly string[] | undefined } = {}): void {
  const allowedHosts = [...(opts.allowedHosts ?? DEFAULT_LOCAL_HOSTS)];
  app.addHook('onRequest', async (request, reply) => {
    const why = localRequestRefusal(request, allowedHosts);
    if (!why) {
      // No other site may frame the app (clickjacking the review queue or deletes).
      reply.header('x-frame-options', 'SAMEORIGIN');
      reply.header('content-security-policy', "frame-ancestors 'self'");
      return;
    }
    // Host and Origin name machines, not family data; the route pattern, not the URL (which may hold record ids).
    request.log.warn(
      { msg: 'local_request_refused', reason: why, method: request.method, host: clip(request.headers.host), origin: clip(request.headers.origin), route: request.routeOptions?.url },
      'local_request_refused',
    );
    sendProblem(
      reply,
      problem({
        type: ERROR_TYPES.forbidden,
        title: 'Forbidden',
        status: 403,
        detail: `Refused: ${why}. Local mode answers only this machine's own pages: open the app on this machine at localhost or 127.0.0.1 (the server's port), or list another name of this machine in MCP_ALLOWED_HOSTS. For other devices, use auth mode.`,
        requestId: request.requestId,
      }),
    );
    return reply;
  });
}
