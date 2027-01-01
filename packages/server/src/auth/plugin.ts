import { randomBytes, timingSafeEqual } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { effectiveWorkspace, sha256Hex, type AuthStore, type Principal, type Role } from '@ancestry-manager/core';
import { ERROR_TYPES, problem, type ProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { MCP_HTTP_PATH } from '../transport/streamable-http.js';
import { allowed, capabilityFor } from './permissions.js';
import type { AuthMode } from './mode.js';
import {
  LOGIN_ATTEMPTS_PER_IP,
  LOGIN_IP_WINDOW_MS,
  SETUP_ATTEMPTS_PER_IP,
  SETUP_WINDOW_MS,
  SlidingWindow,
  clientKey,
} from './throttle.js';
import { registerAuthRoutes } from './routes.js';
import { parseBearer, tokenPrincipal } from './tokens.js';

/**
 * Story 27.2 — auth mode (ADR-P4, spec §1, §5, §10, §11). Registered by
 * buildApp ONLY when auth is on: in local mode none of this runs.
 *
 * One onRequest hook, in order. Every decision uses the MATCHED ROUTE PATTERN
 * (`request.routeOptions.url`), not the raw URL: the router decodes
 * percent-encoding, so `/%61pi/users` reaches `/api/users` (27.2 review).
 *   1. /mcp keeps its own token check; on a network bind without an MCP token,
 *      only this machine may use it;
 *   2. no active owner yet → 503 setup-required (except setup, session, health, SPA);
 *   3. the session cookie → request.authUser (expired, deleted or disabled → none);
 *   4. no user → 401; must change password → 403 (except session/password/logout);
 *   5. the permission table (permissions.ts) → 403;
 *   6. writes: same-origin proof, and the CSRF token for cookie sessions;
 *   7. renew the session at most once an hour.
 */

export const SESSION_COOKIE = 'amt_session';
const RENEW_AFTER_MS = 60 * 60_000;

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  mustChangePassword: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Story 27.2 — the logged-in user (auth mode only). */
    authUser?: AuthUser;
    /** Story 27.2 — the current session's hash and CSRF token (auth mode only). */
    authSession?: { idSha256: string; csrfToken: string };
    /**
     * Story 27.3 — who the request acts as: always `local` with auth off; in auth
     * mode the logged-in user, or null when unauthenticated.
     */
    principal: Principal | null;
  }
}

export interface AuthLogger {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
}

/** Everything the auth plugin and routes share. */
export interface AuthRuntime {
  store: AuthStore;
  mode: AuthMode;
  logger: AuthLogger;
  /** The one-time setup code while no users exist (null once an owner exists). */
  setupCode: () => string | null;
  /** Commit email for the first owner (today's git identity), if configured. */
  ownerCommitEmail?: string;
  /** Milliseconds clock, for throttling (tests inject a fake). */
  nowMs: () => number;
  loginLimiter: SlidingWindow;
  setupLimiter: SlidingWindow;
  /** Story 27.4: run after setup creates the first owner (imports the 11.4 token). */
  afterOwnerCreated?: () => Promise<void>;
  /**
   * Review 29.9 — how many `work/<username>/…` branches exist (any letter case);
   * set by buildApp from the data repo. A new account can't take a username
   * whose workspace is still there.
   */
  workspaceBranchCount?: (username: string) => Promise<number>;
}

export function createAuthRuntime(args: {
  store: AuthStore;
  mode: AuthMode;
  logger: AuthLogger;
  setupCode: () => string | null;
  ownerCommitEmail?: string;
  nowMs?: () => number;
  afterOwnerCreated?: () => Promise<void>;
}): AuthRuntime {
  const nowMs = args.nowMs ?? (() => args.store.now().getTime());
  return {
    ...args,
    nowMs,
    loginLimiter: new SlidingWindow(LOGIN_ATTEMPTS_PER_IP, LOGIN_IP_WINDOW_MS, nowMs),
    setupLimiter: new SlidingWindow(SETUP_ATTEMPTS_PER_IP, SETUP_WINDOW_MS, nowMs),
  };
}

/** Public: no session needed. */
/** Still reachable while no owner exists. */
const SETUP_PHASE = new Set(['GET /api/health', 'HEAD /api/health', 'GET /api/auth/session', 'GET /api/auth/setup', 'POST /api/auth/setup']);
/** Reachable while the user must change their password. */
const MUST_CHANGE_OK = new Set(['GET /api/auth/session', 'POST /api/auth/password', 'POST /api/auth/logout', 'POST /api/auth/logout_all']);

const isRead = (m: string): boolean => m === 'GET' || m === 'HEAD';

/**
 * The path the hook decides on: the matched route pattern when a route matched
 * (the router has already decoded the URL), else the decoded, slash-collapsed
 * request path. A path that can't be decoded is treated as an API path (gated).
 */
export function decisionPath(request: FastifyRequest): string {
  const pattern = request.routeOptions?.url;
  if (typeof pattern === 'string' && pattern !== '') return pattern;
  const raw = (request.url.split('?')[0] ?? request.url).replace(/\/{2,}/g, '/');
  try {
    return decodeURIComponent(raw);
  } catch {
    return '/api/<undecodable>';
  }
}

const isApiPath = (p: string): boolean => p === '/api' || p.startsWith('/api/') || p === MCP_HTTP_PATH;

/** The decoded, slash-collapsed request path (never the route pattern). */
function decodedRequestPath(request: FastifyRequest): string {
  const raw = (request.url.split('?')[0] ?? request.url).replace(/\/{2,}/g, '/');
  try {
    return decodeURIComponent(raw);
  } catch {
    return '/api/<undecodable>';
  }
}

/**
 * SPA static files and client routes: a read whose route pattern AND decoded
 * request path are both outside /api and /mcp. (27.3 review: with the SPA
 * built, `GET /api/<unknown>` matches the `/*` wildcard; it must still be
 * treated as an API path, so it needs a login.)
 */
const isSpaRequest = (request: FastifyRequest, method: string, path: string): boolean =>
  isRead(method) && !isApiPath(path) && !isApiPath(decodedRequestPath(request));

export function authProblem(request: FastifyRequest, kind: 'unauthenticated' | 'forbidden' | 'csrf' | 'password_change_required' | 'setup_required' | 'rate_limited' | 'last_owner', detail: string): ProblemDetails {
  const map = {
    unauthenticated: { type: ERROR_TYPES.unauthenticated, title: 'Login required', status: 401, extras: { login: '/login' } },
    forbidden: { type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403 },
    csrf: { type: ERROR_TYPES.csrf, title: 'Request not allowed', status: 403 },
    password_change_required: { type: ERROR_TYPES.password_change_required, title: 'Password change required', status: 403 },
    setup_required: { type: ERROR_TYPES.setup_required, title: 'Setup required', status: 503, extras: { setup: '/setup' } },
    rate_limited: { type: ERROR_TYPES.rate_limited, title: 'Too many attempts', status: 429 },
    last_owner: { type: ERROR_TYPES.last_owner, title: 'At least one owner is required', status: 409 },
  } as const;
  const m = map[kind];
  return problem({ type: m.type, title: m.title, status: m.status, detail, requestId: request.requestId, ...('extras' in m ? { extras: m.extras } : {}) });
}

/** Constant-time string compare (false on length mismatch, without early exit on content). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

/** Origin the browser must be on: the configured public origin, else this request's own. */
export function expectedOrigin(request: FastifyRequest, mode: AuthMode): string {
  return mode.publicOrigin ?? `${request.protocol}://${request.headers.host ?? ''}`;
}

/** Same-origin proof for a write: Origin equals ours, else Sec-Fetch-Site same-origin. */
export function sameOrigin(request: FastifyRequest, mode: AuthMode): boolean {
  const origin = request.headers.origin;
  if (typeof origin === 'string' && origin !== 'null') return origin === expectedOrigin(request, mode);
  return request.headers['sec-fetch-site'] === 'same-origin';
}

export function cookieSecure(request: FastifyRequest, mode: AuthMode): boolean {
  return request.protocol === 'https' || (mode.publicOrigin?.startsWith('https:') ?? false);
}

/** Create a session for `userId`, set the cookie, and return the CSRF token. */
export function startSession(rt: AuthRuntime, request: FastifyRequest, reply: FastifyReply, userId: string): { csrfToken: string } {
  const raw = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  const now = rt.store.now().getTime();
  const expires = new Date(now + Math.min(rt.mode.sessionIdleMs, rt.mode.sessionMaxMs));
  const ua = request.headers['user-agent'];
  rt.store.createSession({
    id_sha256: sha256Hex(raw),
    user_id: userId,
    csrf_token: csrfToken,
    expires_at: expires.toISOString(),
    ip: request.ip ?? null,
    user_agent: typeof ua === 'string' ? ua.slice(0, 200) : null,
  });
  setSessionCookie(rt, request, reply, raw, expires.getTime() - now);
  request.authSession = { idSha256: sha256Hex(raw), csrfToken };
  return { csrfToken };
}

function setSessionCookie(rt: AuthRuntime, request: FastifyRequest, reply: FastifyReply, raw: string, maxAgeMs: number): void {
  reply.setCookie(SESSION_COOKIE, raw, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: cookieSecure(request, rt.mode),
    maxAge: Math.max(1, Math.floor(maxAgeMs / 1000)),
  });
}

export function clearSessionCookie(rt: AuthRuntime, request: FastifyRequest, reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: cookieSecure(request, rt.mode) });
}

/** Write an audit row and an info log line (never secrets). */
export function audit(rt: AuthRuntime, request: FastifyRequest | null, action: string, fields: { actor?: string | null; target?: string | null; detail?: Record<string, unknown> } = {}): void {
  const ua = request?.headers['user-agent'];
  rt.store.audit({
    action,
    actor: fields.actor ?? null,
    target: fields.target ?? null,
    ip: request?.ip ?? null,
    user_agent: typeof ua === 'string' ? ua.slice(0, 200) : null,
    detail: fields.detail ?? null,
  });
  rt.logger.info({ audit: action, actor: fields.actor ?? null, target: fields.target ?? null }, 'audit');
}

const rejectedAt = new WeakMap<AuthRuntime, Map<string, number>>();

/**
 * Audit a rejected token at most once a minute per client address (27.4 review:
 * keyed by the caller-chosen hint, a flood of guesses grew memory and the audit
 * log without limit). Used by the API hook and by /mcp.
 */
export function recordRejectedToken(rt: AuthRuntime, request: FastifyRequest, hint: string): void {
  let seen = rejectedAt.get(rt);
  if (!seen) rejectedAt.set(rt, (seen = new Map()));
  const key = clientKey(request.ip);
  const t = rt.nowMs();
  if ((seen.get(key) ?? 0) >= t - 60_000) return;
  if (seen.size >= 5_000) seen.clear();
  seen.set(key, t);
  audit(rt, request, 'token.rejected', { detail: { hint } });
}

export async function registerAuth(app: FastifyInstance, rt: AuthRuntime): Promise<void> {
  await app.register(fastifyCookie);
  const deniedAt = new Map<string, number>();

  app.addHook('onRequest', async (request, reply) => {
    const method = request.method;
    const path = decisionPath(request);
    const key = `${method} ${path}`;

    // 1. /mcp checks its personal token itself (transport/streamable-http.ts,
    // Story 27.4), answering in JSON-RPC form as MCP clients expect.
    if (path === MCP_HTTP_PATH) return;
    const spa = isSpaRequest(request, method, path);
    // Public routes come from the permission table (27.3 review: one source).
    // The SPA wildcard (`/*`) counts as matched only for real SPA requests: an
    // unknown /api path that falls into it is treated as unmatched (login, then 404).
    const pattern = request.routeOptions?.url;
    const matched = typeof pattern === 'string' && pattern !== '' && (pattern !== '/*' || spa);
    const capability = matched ? capabilityFor(method, pattern) : undefined;
    const isPublic = spa || capability === 'public';

    // 2. No active owner yet: only setup is possible.
    if (rt.store.countActiveOwners() === 0 && !spa && !SETUP_PHASE.has(key)) {
      sendProblem(reply, authProblem(request, 'setup_required', 'Auth mode is on and no owner exists yet: open /setup and enter the code printed when the server started.'));
      return reply;
    }

    // 3a. A personal token (Story 27.4) wins over the cookie. A bearer header
    // that doesn't resolve is a 401 (never "try the cookie instead").
    const bearer = parseBearer(request.headers.authorization);
    let viaToken = false;
    if (bearer.kind !== 'none') {
      const p = bearer.kind === 'bearer' ? tokenPrincipal(rt.store, bearer.value) : null;
      if (p && p.kind === 'token') {
        viaToken = true;
        request.principal = p;
        request.authUser = { id: p.userId, username: p.username, displayName: p.displayName, role: p.role, mustChangePassword: false };
      } else if (!isPublic) {
        recordRejectedToken(rt, request, bearer.kind === 'bearer' ? bearer.value.slice(-4) : 'malformed');
        sendProblem(reply, authProblem(request, 'unauthenticated', 'The bearer token is invalid, revoked or expired.'));
        return reply;
      }
    }

    // 3b. Resolve the session cookie (also on public routes, for /api/auth/session).
    // A request that sent a bearer token is never upgraded by a cookie, even on a
    // public route where a bad token isn't refused (27.4 review): it stays anonymous.
    const raw = bearer.kind !== 'none' ? undefined : request.cookies?.[SESSION_COOKIE];
    let renew: { idSha256: string; raw: string } | null = null;
    if (typeof raw === 'string' && raw.length > 0) {
      const idSha256 = sha256Hex(raw);
      const s = rt.store.getSession(idSha256);
      const now = rt.store.now();
      const user = s ? rt.store.getUser(s.user_id) : undefined;
      if (s && user && user.status === 'active' && s.expires_at > now.toISOString()) {
        request.authUser = { id: user.id, username: user.username, displayName: user.display_name, role: user.role, mustChangePassword: user.must_change_password === 1 };
        request.principal = { kind: 'user', userId: user.id, username: user.username, role: user.role, commitEmail: user.commit_email, displayName: user.display_name, workspace: effectiveWorkspace(user) };
        request.authSession = { idSha256, csrfToken: s.csrf_token };
        if (now.getTime() - Date.parse(s.last_seen_at) > RENEW_AFTER_MS) renew = { idSha256, raw };
      } else {
        if (s) rt.store.deleteSession(idSha256);
        clearSessionCookie(rt, request, reply);
      }
    }

    // 6a. Every cookie or anonymous write, public ones included (login, setup),
    // must come from our origin. A bearer token can't be attached by another
    // site's page, so token requests skip it (and 6b).
    if (!isRead(method) && !viaToken && !sameOrigin(request, rt.mode)) {
      sendProblem(reply, authProblem(request, 'csrf', 'This request did not come from this site.'));
      return reply;
    }

    if (isPublic) return;

    // 4. Login required.
    const user = request.authUser;
    if (!user) {
      sendProblem(reply, authProblem(request, 'unauthenticated', 'Log in to continue.'));
      return reply;
    }
    if (user.mustChangePassword && !MUST_CHANGE_OK.has(key)) {
      sendProblem(reply, authProblem(request, 'password_change_required', 'Change your temporary password first.'));
      return reply;
    }

    // 5. The permission table (Story 27.3). A matched route always has an entry
    // (app.ts refuses to start otherwise); no matched route → let it 404.
    // Deny by default: a matched route without an entry is refused (app.ts
    // refuses to start with one, so this is a second line of defence).
    if (matched && (capability === undefined || !allowed(request.principal ?? undefined, capability))) {
      const dk = `${user.id} ${key}`;
      const t = rt.nowMs();
      if ((deniedAt.get(dk) ?? 0) < t - 60_000) {
        deniedAt.set(dk, t);
        if (deniedAt.size > 5_000) deniedAt.clear();
        audit(rt, request, 'access.denied', { actor: user.id, target: key });
      }
      sendProblem(
        reply,
        authProblem(request, 'forbidden', viaToken ? `This token can't do this (scopes: ${request.principal?.kind === 'token' ? request.principal.scopes.join(', ') || 'none' : ''}).` : `Your role (${user.role}) can't do this.`),
      );
      return reply;
    }

    // 6b. CSRF token on cookie-session writes.
    if (!isRead(method) && !viaToken) {
      const sent = request.headers['x-csrf-token'];
      if (typeof sent !== 'string' || !request.authSession || !safeEqual(sent, request.authSession.csrfToken)) {
        sendProblem(reply, authProblem(request, 'csrf', 'Missing or wrong CSRF token (X-CSRF-Token).'));
        return reply;
      }
    }

    // 7. Sliding renewal, at most once an hour.
    if (renew) {
      const s = rt.store.getSession(renew.idSha256);
      if (s) {
        const now = rt.store.now().getTime();
        const expires = Math.min(Date.parse(s.created_at) + rt.mode.sessionMaxMs, now + rt.mode.sessionIdleMs);
        rt.store.touchSession(renew.idSha256, new Date(now).toISOString(), new Date(expires).toISOString());
        setSessionCookie(rt, request, reply, renew.raw, expires - now);
      }
    }
  });

  registerAuthRoutes(app, rt);
}
