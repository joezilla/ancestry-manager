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
 *
 * So, in local mode, every request must be addressed to one of this machine's
 * names (`HttpExposure.allowedHosts`: localhost, 127.0.0.1, [::1] plus
 * MCP_ALLOWED_HOSTS), must not be cross-site, and any Origin it carries must be
 * one of those names. Names match on any port (rebinding works through the
 * NAME; see hostAllowed).
 *
 * Exceptions:
 *   - `/mcp` skips the Host check: it has its own (token, or Host when no token;
 *     McpHttpSettings.authorize), and a LAN client with the token on a network
 *     bind addresses it by the machine's LAN name. `Origin: null` is accepted
 *     there for non-browser tools; a browser can't POST JSON there without a
 *     preflight, which this server never approves (no CORS).
 *   - A cross-site top-level navigation (GET/HEAD, Sec-Fetch-Mode navigate) to
 *     the web app is allowed, so links into the app from mail or the docs open;
 *     the linking page can't read the result.
 *
 * Auth mode doesn't use this: sign-in, same-origin and CSRF checks
 * (auth/plugin.ts) cover it there.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ERROR_TYPES, problem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { hostAllowed } from './http-exposure.js';
import { MCP_HTTP_PATH } from './streamable-http.js';

/** This machine's names when no HttpExposure is given (tests, buildApp without exposure). */
export const DEFAULT_LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

type Headers = FastifyRequest['headers'];

/** Did the browser mark this request as coming from another site? */
export function isCrossSite(headers: Headers): boolean {
  return headers['sec-fetch-site'] === 'cross-site';
}

/**
 * Is this Origin header one of this machine's names? An absent Origin passes
 * (non-browser clients and same-origin GETs send none). `null` and unparseable
 * values fail unless `allowNull`.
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

export type LocalRefusal = 'not addressed to this machine' | 'sent from another site' | 'sent from another origin';

/** Why a local-mode request is refused, or null when it may proceed. */
export function localRequestRefusal(request: Pick<FastifyRequest, 'method' | 'url' | 'headers'>, allowedHosts: readonly string[]): LocalRefusal | null {
  const path = request.url.split('?')[0] ?? '';
  const isMcp = path === MCP_HTTP_PATH;
  const h = request.headers;
  if (!isMcp && !hostAllowed(h.host, [...allowedHosts])) return 'not addressed to this machine';
  if (isCrossSite(h)) {
    const navigation = (request.method === 'GET' || request.method === 'HEAD') && h['sec-fetch-mode'] === 'navigate';
    const api = path === '/api' || path.startsWith('/api/');
    if (!navigation || api || isMcp) return 'sent from another site';
  }
  if (!originAllowed(h.origin, allowedHosts, { allowNull: isMcp })) return 'sent from another origin';
  return null;
}

/** Register the guard as an onRequest hook (local mode only; see app.ts). */
export function registerLocalOriginGuard(app: FastifyInstance, opts: { allowedHosts?: readonly string[] | undefined } = {}): void {
  const allowedHosts = [...(opts.allowedHosts ?? DEFAULT_LOCAL_HOSTS)];
  app.addHook('onRequest', async (request, reply) => {
    const why = localRequestRefusal(request, allowedHosts);
    if (!why) return;
    request.log.warn({ msg: 'local_request_refused', reason: why, method: request.method }, 'local_request_refused');
    sendProblem(
      reply,
      problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: `Refused: ${why}. Open the app at http://localhost (or a name listed in MCP_ALLOWED_HOSTS).`, requestId: request.requestId }),
    );
    return reply;
  });
}
