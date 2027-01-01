import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AuthStoreError,
  checkPasswordPolicy,
  effectiveWorkspace,
  normalizePassword,
  generateTemporaryPassword,
  hashPassword,
  needsRehash,
  PasswordPolicyError,
  ROLES,
  verifyDummy,
  verifyPassword,
  type Role,
  type UserPatch,
  type UserStatus,
} from '@ancestry-manager/core';
import { ERROR_TYPES, notFoundProblem, problem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { audit, authProblem, clearSessionCookie, safeEqual, startSession, type AuthRuntime } from './plugin.js';
import { clientKey, LOGIN_FAILURE_WINDOW_MS, LOGIN_FAILURES_PER_USER, LOGIN_LOCK_MS } from './throttle.js';
import { cleanTokenName, effectiveScopes, issueToken, parseExpiryDays, parseScopes as parseTokenScopes, tokenRecord } from '@ancestry-manager/core';
import { allowed } from './permissions.js';

/**
 * Story 27.2 — auth routes (spec §12). Registered only in auth mode, behind the
 * hook in plugin.ts (which handles login-required, roles, CSRF and origin).
 */

const LOGIN_FAILED = 'Username or password is wrong.';
const USER_ID_RE = /^U-[0-9A-HJKMNP-TV-Z]{26}$/;
/** 27.3 review: no whitespace, control characters, quotes or angle brackets (git idents). */
// eslint-disable-next-line no-control-regex
const EMAIL_RE = /^[^\s@<>"\x00-\x1F\x7F]{1,64}@[^\s@<>"\x00-\x1F\x7F]{1,190}$/;

type Body = Record<string, unknown>;

/** Strict body check: an object with only `allowed` keys and the `required` ones present. */
function readBody(request: FastifyRequest, allowed: readonly string[], required: readonly string[]): Body | string {
  const b = request.body;
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return 'body must be a JSON object';
  for (const k of Object.keys(b)) if (!allowed.includes(k)) return `unknown field "${k}"`;
  for (const k of required) if ((b as Body)[k] === undefined) return `"${k}" is required`;
  return b as Body;
}

function str(b: Body, k: string, max: number, opts: { min?: number } = {}): string | undefined | Error {
  const v = b[k];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') return new Error(`"${k}" must be text`);
  if (v.length > max || v.length < (opts.min ?? 0)) return new Error(`"${k}" must be ${opts.min ?? 0}–${max} characters`);
  return v;
}

function bad(request: FastifyRequest, reply: FastifyReply, detail: string): FastifyReply {
  sendProblem(reply, validationProblem(request.requestId, detail));
  return reply;
}

function storeError(request: FastifyRequest, reply: FastifyReply, err: unknown): FastifyReply {
  if (err instanceof AuthStoreError) {
    if (err.code === 'last_owner') sendProblem(reply, authProblem(request, 'last_owner', err.message));
    else if (err.code === 'not_found') sendProblem(reply, notFoundProblem(request.requestId, err.message));
    else if (err.code === 'username_taken' || err.code === 'not_empty')
      sendProblem(reply, problem({ type: ERROR_TYPES.conflict, title: 'Conflict', status: 409, detail: err.message, requestId: request.requestId }));
    else sendProblem(reply, validationProblem(request.requestId, err.message));
    return reply;
  }
  if (err instanceof PasswordPolicyError) return bad(request, reply, err.message);
  throw err;
}

function rateLimited(request: FastifyRequest, reply: FastifyReply, retryAfter: number): FastifyReply {
  reply.header('retry-after', String(retryAfter));
  sendProblem(reply, authProblem(request, 'rate_limited', `Too many attempts; try again in ${retryAfter} s.`));
  return reply;
}

/**
 * Run password checks for one username one at a time (27.2 review): otherwise
 * N parallel guesses all pass the lock check before the first failure is
 * recorded, and the lock allows N guesses instead of 5.
 */
class PerKeyQueue {
  private readonly tails = new Map<string, Promise<unknown>>();
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return next;
  }
}

export function registerAuthRoutes(app: FastifyInstance, rt: AuthRuntime): void {
  const { store } = rt;
  const pub = (id: string) => store.publicUser(store.getUser(id)!);
  const perUser = new PerKeyQueue();
  const setupRequired = (): boolean => store.countActiveOwners() === 0;

  /**
   * Re-check the caller's current password (password change, token creation).
   * Wrong guesses count like failed logins (27.2 review): per-address limit, and
   * 5 failures lock this user from this address. True when it matches, else the
   * reply that was sent.
   */
  const checkCurrentPassword = async (request: FastifyRequest, reply: FastifyReply, userId: string, password: string, failAction: string): Promise<true | FastifyReply> => {
    const row = store.getUser(userId)!;
    const addr = clientKey(request.ip);
    const wait = rt.loginLimiter.hit(addr);
    if (wait > 0) return rateLimited(request, reply, wait);
    const ok = await perUser.run(row.username, async () => {
      if (store.isLockedFor(userId, addr)) return 'locked' as const;
      if (await verifyPassword(row.password_hash, password)) return 'ok' as const;
      const locked = store.recordLoginFailure(userId, addr, LOGIN_FAILURES_PER_USER, LOGIN_LOCK_MS, LOGIN_FAILURE_WINDOW_MS);
      audit(rt, request, failAction, { actor: userId, target: userId });
      if (locked) audit(rt, request, 'login.locked', { target: userId });
      return 'wrong' as const;
    });
    if (ok === 'locked') return rateLimited(request, reply, Math.ceil(LOGIN_LOCK_MS / 1000));
    if (ok === 'wrong') return bad(request, reply, 'the current password is wrong');
    return true;
  };

  const workspaceOfSession = (request: FastifyRequest): string | null => {
    const p = request.principal;
    return p && (p.kind === 'user' || p.kind === 'token') ? (p.workspace ?? null) : null;
  };

  app.get('/api/auth/session', async (request) => {
    const u = request.authUser;
    return {
      mode: 'auth',
      setup_required: setupRequired(),
      ...(u
        ? {
            // Story 29.9 — the workspace the web views by default (null: main).
            user: { id: u.id, username: u.username, display_name: u.displayName, role: u.role, must_change_password: u.mustChangePassword, default_branch: workspaceOfSession(request) },
            csrf_token: request.authSession?.csrfToken,
          }
        : {}),
    };
  });

  app.post('/api/auth/login', async (request, reply) => {
    const addr = clientKey(request.ip);
    const wait = rt.loginLimiter.hit(addr);
    if (wait > 0) return rateLimited(request, reply, wait);
    const b = readBody(request, ['username', 'password'], ['username', 'password']);
    if (typeof b === 'string') return bad(request, reply, b);
    const username = str(b, 'username', 64);
    const password = str(b, 'password', 1024);
    if (username instanceof Error || password instanceof Error || username === undefined || password === undefined) return bad(request, reply, 'username and password must be text');

    const fail = (): FastifyReply => {
      sendProblem(reply, authProblem(request, 'unauthenticated', LOGIN_FAILED));
      return reply;
    };
    // Checks for one username run one at a time, so the lock is honoured.
    const verdict = await perUser.run(username.toLowerCase(), async (): Promise<string | null> => {
      const user = store.getUserByUsername(username);
      // A lock applies to this user FROM THIS ADDRESS only (owner's decision).
      if (!user || user.status !== 'active' || store.isLockedFor(user.id, addr)) {
        await verifyDummy(password);
        audit(rt, request, 'login.failed', { target: user?.id ?? null, detail: { reason: !user ? 'unknown' : user.status !== 'active' ? 'disabled' : 'locked' } });
        return null;
      }
      if (!(await verifyPassword(user.password_hash, password))) {
        const locked = store.recordLoginFailure(user.id, addr, LOGIN_FAILURES_PER_USER, LOGIN_LOCK_MS, LOGIN_FAILURE_WINDOW_MS);
        audit(rt, request, 'login.failed', { target: user.id, detail: { reason: 'password' } });
        if (locked) audit(rt, request, 'login.locked', { target: user.id });
        return null;
      }
      store.recordLoginSuccess(user.id, addr);
      return user.id;
    });
    if (verdict === null) return fail();
    const user = store.getUser(verdict)!;
    if (needsRehash(user.password_hash)) store.setPassword(user.id, await hashPassword(password), user.must_change_password === 1);
    if (request.authSession) store.deleteSession(request.authSession.idSha256);
    const { csrfToken } = startSession(rt, request, reply, user.id);
    audit(rt, request, 'login.ok', { actor: user.id });
    const p = pub(user.id);
    return { user: p, csrf_token: csrfToken, must_change_password: p.must_change_password };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.authSession) store.deleteSession(request.authSession.idSha256);
    clearSessionCookie(rt, request, reply);
    audit(rt, request, 'logout', { actor: request.authUser?.id ?? null });
    return { ok: true };
  });

  app.post('/api/auth/logout_all', async (request, reply) => {
    const u = request.authUser!;
    store.deleteSessionsForUser(u.id);
    clearSessionCookie(rt, request, reply);
    audit(rt, request, 'logout.all', { actor: u.id });
    return { ok: true };
  });

  app.post('/api/auth/password', async (request, reply) => {
    const u = request.authUser!;
    const b = readBody(request, ['current_password', 'new_password'], ['current_password', 'new_password']);
    if (typeof b === 'string') return bad(request, reply, b);
    const current = str(b, 'current_password', 1024);
    const next = str(b, 'new_password', 1024);
    if (current instanceof Error || next instanceof Error || current === undefined || next === undefined) return bad(request, reply, 'passwords must be text');
    const row = store.getUser(u.id)!;
    const checked = await checkCurrentPassword(request, reply, row.id, current, 'password.change_failed');
    if (checked !== true) return checked;
    try {
      checkPasswordPolicy(next, row.username);
    } catch (err) {
      return storeError(request, reply, err);
    }
    if (normalizePassword(current) === normalizePassword(next)) return bad(request, reply, 'the new password must differ from the current one');
    store.setPassword(u.id, await hashPassword(next), false);
    store.deleteSessionsForUser(u.id);
    const { csrfToken } = startSession(rt, request, reply, u.id);
    audit(rt, request, 'password.changed', { actor: u.id, target: u.id });
    return { user: pub(u.id), csrf_token: csrfToken };
  });

  app.get('/api/auth/setup', async () => ({ setup_required: setupRequired() }));

  app.post('/api/auth/setup', async (request, reply) => {
    const wait = rt.setupLimiter.hit(request.ip ?? 'unknown');
    if (wait > 0) return rateLimited(request, reply, wait);
    const b = readBody(request, ['code', 'username', 'display_name', 'password'], ['code', 'username', 'display_name', 'password']);
    if (typeof b === 'string') return bad(request, reply, b);
    const code = str(b, 'code', 32);
    const username = str(b, 'username', 32);
    const displayName = str(b, 'display_name', 100, { min: 1 });
    const password = str(b, 'password', 1024);
    for (const v of [code, username, displayName, password]) if (v instanceof Error) return bad(request, reply, v.message);
    const expected = rt.setupCode();
    if (!setupRequired() || expected === null) {
      sendProblem(reply, problem({ type: ERROR_TYPES.conflict, title: 'Conflict', status: 409, detail: 'setup is already done; log in instead', requestId: request.requestId }));
      return reply;
    }
    const norm = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (!safeEqual(norm(code as string), norm(expected))) {
      audit(rt, request, 'setup.failed');
      return bad(request, reply, 'the setup code is wrong (it is printed in the server log when the server starts)');
    }
    try {
      checkPasswordPolicy(password as string, username as string);
      const owner = store.createFirstOwner({
        username: username as string,
        display_name: displayName as string,
        password_hash: await hashPassword(password as string),
        ...(rt.ownerCommitEmail ? { commit_email: rt.ownerCommitEmail } : {}),
      });
      const { csrfToken } = startSession(rt, request, reply, owner.id);
      audit(rt, request, 'setup.done', { actor: owner.id, target: owner.id });
      // Story 27.4: the 11.4 shared MCP token (if any) becomes this owner's token.
      await rt.afterOwnerCreated?.().catch((err: unknown) => rt.logger.warn({ err: (err as Error).message }, 'auth: importing the shared MCP token after setup failed'));
      return { user: pub(owner.id), csrf_token: csrfToken };
    } catch (err) {
      return storeError(request, reply, err);
    }
  });

  /* ---------------- users (owner; the hook enforces it) ---------------- */

  app.get('/api/users', async () => ({ users: store.listUsers().map((u) => store.publicUser(u)) }));

  app.post('/api/users', async (request, reply) => {
    const b = readBody(request, ['username', 'display_name', 'role', 'email', 'commit_email'], ['username', 'display_name', 'role']);
    if (typeof b === 'string') return bad(request, reply, b);
    const email = str(b, 'email', 255);
    const commitEmail = str(b, 'commit_email', 255);
    if (email instanceof Error || commitEmail instanceof Error) return bad(request, reply, (email instanceof Error ? email : (commitEmail as Error)).message);
    if (email !== undefined && !EMAIL_RE.test(email)) return bad(request, reply, '"email" is not an email address');
    if (commitEmail !== undefined && !EMAIL_RE.test(commitEmail)) return bad(request, reply, '"commit_email" is not an email address');
    if (typeof b.username !== 'string' || typeof b.display_name !== 'string' || typeof b.role !== 'string') return bad(request, reply, 'username, display_name and role must be text');
    if (!ROLES.includes(b.role as Role)) return bad(request, reply, 'role must be owner, editor or viewer');
    // Review 29.9 (D8) — work/<username>/… belongs to whoever has that username: a new
    // account must not inherit a deleted person's workspace. Discard or merge it first.
    const left = rt.workspaceBranchCount ? await rt.workspaceBranchCount(b.username.trim().toLowerCase()) : 0;
    if (left > 0) {
      sendProblem(reply, {
        ...problem({
          type: ERROR_TYPES.conflict,
          title: 'User not added',
          status: 409,
          detail: `workspace_exists: ${left === 1 ? 'a workspace branch' : `${left} workspace branches`} under work/${b.username.trim().toLowerCase()}/ still exist from an earlier account; discard or merge ${left === 1 ? 'it' : 'them'} on the History screen first`,
          requestId: request.requestId,
        }),
        code: 'workspace_exists',
      } as never);
      return reply;
    }
    const temporary = generateTemporaryPassword();
    try {
      const u = store.createUser({
        username: b.username,
        display_name: b.display_name,
        role: b.role as Role,
        password_hash: await hashPassword(temporary),
        must_change_password: true,
        ...(email !== undefined ? { email } : {}),
        ...(commitEmail !== undefined ? { commit_email: commitEmail } : {}),
      });
      audit(rt, request, 'user.created', { actor: request.authUser!.id, target: u.id, detail: { role: u.role } });
      reply.code(201);
      return { user: store.publicUser(u), temporary_password: temporary };
    } catch (err) {
      return storeError(request, reply, err);
    }
  });

  app.patch<{ Params: { id: string } }>('/api/users/:id', async (request, reply) => {
    const { id } = request.params;
    if (!USER_ID_RE.test(id)) return bad(request, reply, 'id must be a user id (U-…)');
    const b = readBody(request, ['display_name', 'role', 'email', 'commit_email', 'status', 'default_branch'], []);
    if (typeof b === 'string') return bad(request, reply, b);
    const patch: UserPatch = {};
    if (b.display_name !== undefined) {
      if (typeof b.display_name !== 'string') return bad(request, reply, '"display_name" must be text');
      patch.display_name = b.display_name;
    }
    if (b.role !== undefined) {
      if (!ROLES.includes(b.role as Role)) return bad(request, reply, 'role must be owner, editor or viewer');
      patch.role = b.role as Role;
    }
    if (b.status !== undefined) {
      if (b.status !== 'active' && b.status !== 'disabled') return bad(request, reply, 'status must be active or disabled');
      patch.status = b.status as UserStatus;
    }
    if (b.email !== undefined) {
      if (b.email !== null && (typeof b.email !== 'string' || !EMAIL_RE.test(b.email))) return bad(request, reply, '"email" is not an email address');
      patch.email = b.email as string | null;
    }
    if (b.commit_email !== undefined) {
      if (typeof b.commit_email !== 'string' || !EMAIL_RE.test(b.commit_email)) return bad(request, reply, '"commit_email" is not an email address');
      patch.commit_email = b.commit_email;
    }
    // Story 29.9 — the user's workspace: `work/<username>/main` or null (the store checks the rest).
    if (b.default_branch !== undefined) {
      if (b.default_branch !== null && typeof b.default_branch !== 'string') return bad(request, reply, '"default_branch" must be work/<username>/main or null');
      patch.default_branch = b.default_branch as string | null;
    }
    const before = store.getUser(id);
    if (!before) {
      sendProblem(reply, notFoundProblem(request.requestId, 'no such user'));
      return reply;
    }
    try {
      const after = store.updateUser(id, patch);
      const actor = request.authUser!.id;
      if (after.role !== before.role) audit(rt, request, 'user.role_changed', { actor, target: id, detail: { from: before.role, to: after.role } });
      if (after.status !== before.status) audit(rt, request, after.status === 'disabled' ? 'user.disabled' : 'user.enabled', { actor, target: id });
      if (after.display_name !== before.display_name || after.email !== before.email || after.commit_email !== before.commit_email) audit(rt, request, 'user.updated', { actor, target: id });
      if ((after.default_branch ?? null) !== (before.default_branch ?? null)) audit(rt, request, after.default_branch ? 'user.workspace_on' : 'user.workspace_off', { actor, target: id });
      // Review 29.9 — a kept workspace starts or stops acting with a role change: audited too.
      else if (effectiveWorkspace(after) !== effectiveWorkspace(before)) audit(rt, request, effectiveWorkspace(after) ? 'user.workspace_on' : 'user.workspace_off', { actor, target: id, detail: { by: 'role' } });
      if (after.role !== before.role || after.status !== before.status) store.deleteSessionsForUser(id);
      // 27.4 review: an owner becoming active (re-enabled or promoted) may make
      // the pending 11.4 token import possible.
      if (after.role === 'owner' && after.status === 'active' && (before.role !== 'owner' || before.status !== 'active')) await rt.afterOwnerCreated?.();
      return { user: store.publicUser(after) };
    } catch (err) {
      return storeError(request, reply, err);
    }
  });

  app.delete<{ Params: { id: string } }>('/api/users/:id', async (request, reply) => {
    const { id } = request.params;
    if (!USER_ID_RE.test(id)) return bad(request, reply, 'id must be a user id (U-…)');
    try {
      store.deleteUser(id);
      audit(rt, request, 'user.deleted', { actor: request.authUser!.id, target: id });
      return { ok: true };
    } catch (err) {
      return storeError(request, reply, err);
    }
  });

  app.post<{ Params: { id: string } }>('/api/users/:id/reset_password', async (request, reply) => {
    const { id } = request.params;
    if (!USER_ID_RE.test(id) || !store.getUser(id)) {
      sendProblem(reply, notFoundProblem(request.requestId, 'no such user'));
      return reply;
    }
    const temporary = generateTemporaryPassword();
    try {
      store.setPassword(id, await hashPassword(temporary), true);
    } catch (err) {
      return storeError(request, reply, err); // deleted meanwhile → 404
    }
    store.deleteSessionsForUser(id);
    // Owner's decision (27.4 review): a reset ends the user's tokens too.
    const revoked = store.revokeAllTokens(id);
    audit(rt, request, 'password.reset', { actor: request.authUser!.id, target: id, detail: { tokens_revoked: revoked } });
    return { temporary_password: temporary };
  });

  app.post<{ Params: { id: string } }>('/api/users/:id/unlock', async (request, reply) => {
    const { id } = request.params;
    try {
      if (!USER_ID_RE.test(id)) throw new AuthStoreError('no such user', 'not_found');
      store.unlock(id);
      audit(rt, request, 'user.unlocked', { actor: request.authUser!.id, target: id });
      return { ok: true };
    } catch (err) {
      return storeError(request, reply, err);
    }
  });

  /* ---------------- personal tokens (Story 27.4; capability `self`) ---------------- */

  app.get<{ Querystring: { all?: string } }>('/api/tokens', async (request, reply) => {
    const me = request.authUser!;
    const all = request.query?.all;
    if (all !== undefined && all !== '1') return bad(request, reply, 'all must be 1');
    if (all === '1') {
      // Everyone's tokens: the table's `users` capability (owner), not a role check here.
      if (!allowed(request.principal ?? undefined, 'users')) {
        sendProblem(reply, authProblem(request, 'forbidden', 'only an owner can list every user’s tokens'));
        return reply;
      }
      const users = new Map(store.listUsers().map((u) => [u.id, u]));
      return { tokens: store.listAllTokens().map((r) => tokenRecord(r, users.get(r.user_id)?.role, users.get(r.user_id)?.username)) };
    }
    return { tokens: store.listTokens(me.id).map((r) => tokenRecord(r, me.role)) };
  });

  app.post('/api/tokens', async (request, reply) => {
    const me = request.authUser!;
    const b = readBody(request, ['name', 'scopes', 'expires_days', 'current_password'], ['name', 'scopes', 'current_password']);
    if (typeof b === 'string') return bad(request, reply, b);
    const name = cleanTokenName(b.name);
    if (name instanceof Error) return bad(request, reply, name.message);
    const scopes = parseTokenScopes(b.scopes);
    if (scopes instanceof Error) return bad(request, reply, scopes.message);
    const days = parseExpiryDays(b.expires_days);
    if (days instanceof Error) return bad(request, reply, days.message);
    // ADR-P4: a token may not be granted more than the user's role allows (a
    // viewer: read only), so nothing lies dormant until a promotion.
    const allowedScopes = effectiveScopes(scopes, me.role);
    if (allowedScopes.length !== scopes.length) return bad(request, reply, `your role (${me.role}) can grant at most: ${effectiveScopes(['read', 'write', 'approve'], me.role).join(', ')}`);
    // Owner's decision (27.4 review): only owners may create tokens that never expire.
    if (days === null && me.role !== 'owner') return bad(request, reply, '"expires_days": only an owner can create a token without expiry; choose 30, 90 or 365');
    // Owner's decision: creating a token re-checks the password (a hijacked
    // session must not become permanent access).
    if (typeof b.current_password !== 'string' || b.current_password.length > 1024) return bad(request, reply, '"current_password" must be text');
    const checked = await checkCurrentPassword(request, reply, me.id, b.current_password, 'token.create_failed');
    if (checked !== true) return checked;
    try {
      const { plain, row } = issueToken(store, { userId: me.id, name, scopes, expiresDays: days });
      audit(rt, request, 'token.created', { actor: me.id, target: row.id, detail: { name, scopes, hint: row.hint, expires_at: row.expires_at } });
      reply.code(201).header('cache-control', 'no-store');
      return { token: plain, record: tokenRecord(row, me.role) };
    } catch (err) {
      return storeError(request, reply, err);
    }
  });

  app.delete<{ Params: { id: string } }>('/api/tokens/:id', async (request, reply) => {
    const me = request.authUser!;
    const row = /^TK-[0-9A-HJKMNP-TV-Z]{26}$/.test(request.params.id) ? store.getToken(request.params.id) : undefined;
    // Your own token, or any token if you're an owner; otherwise it doesn't exist for you.
    if (!row || (row.user_id !== me.id && me.role !== 'owner')) {
      sendProblem(reply, notFoundProblem(request.requestId, 'no such token'));
      return reply;
    }
    const revoked = store.revokeToken(row.id);
    if (revoked) audit(rt, request, 'token.revoked', { actor: me.id, target: row.id, detail: { hint: row.hint, owner_id: row.user_id } });
    return { record: tokenRecord(store.getToken(row.id)!, store.getUser(row.user_id)?.role) };
  });

  app.get<{ Querystring: { before?: string; limit?: string } }>('/api/audit', async (request, reply) => {
    const { before, limit } = request.query ?? {};
    if (before !== undefined && !/^\d{1,15}$/.test(before)) return bad(request, reply, 'before must be an audit row id');
    if (limit !== undefined && (!/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > 200)) return bad(request, reply, 'limit must be 1–200');
    return {
      rows: store.listAudit({
        ...(before !== undefined ? { before: Number(before) } : {}),
        ...(limit !== undefined ? { limit: Number(limit) } : {}),
      }),
    };
  });
}
