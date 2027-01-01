import { AsyncLocalStorage } from 'node:async_hooks';
import { principalUsername, type AgentProvenance, type Principal } from '@ancestry-manager/core';

/**
 * Story 27.3 — who is acting, for writes: the git author and the `user` in
 * provenance (spec §6.6).
 *
 * In auth mode every route handler runs inside `runAs(request.principal)`
 * (wrapped once at registration by the onRoute hook in app.ts), so any write
 * started by the request, however deep, can ask `actingIdentity(ctx)` without
 * threading a parameter through every call. In local mode nothing is wrapped:
 * `actingIdentity(ctx)` is `ctx.identity`, exactly as before.
 *
 * Background work gets `ctx.identity` too: startup, recovery and shutdown run
 * outside any request, and work a request merely QUEUES (the extraction queue)
 * is started inside `outsideRequest(…)`, so it never inherits the request's
 * user (27.3 review: a promise chain or timer created inside `runAs` would).
 */

const store = new AsyncLocalStorage<Principal>();

/**
 * Story 35.2 — the provenance of the write in progress when it is not the
 * person's: a personal token's direct write on main, or an agent's (or
 * token's) write applied at once on a branch. Operations stamp
 * `updated_by: actingHumanProvenance()` inside `apply`; within
 * `runWithWriteProvenance` that answers this agent provenance instead, so a
 * token write is never recorded as a person. Review 35.2: every request and
 * tool call a token makes runs inside it (`runAsTokenWrite` in
 * direct-write-policy.ts), approvals included; a person's never do.
 */
const writeProvenance = new AsyncLocalStorage<AgentProvenance>();

export function runWithWriteProvenance<T>(provenance: AgentProvenance, fn: () => T): T {
  return writeProvenance.run(provenance, fn);
}

export function runAs<T>(principal: Principal, fn: () => T): T {
  return store.run(principal, fn);
}

export function actingPrincipal(): Principal | undefined {
  return store.getStore();
}

export type GitIdentity = { name: string; email: string; viaToken?: string };

/** Run `fn` outside any request context: work it starts is attributed to the configured identity. */
export function outsideRequest<T>(fn: () => T): T {
  // Review 35.2 — nor the token's write provenance (work a token's request queues is not the token's).
  return store.exit(() => writeProvenance.exit(fn));
}

/**
 * Make a display name safe for `git -c user.name=…`. Git refuses `<`, `>` and
 * newlines, and trims (and rejects a name made only of) `.,:;<>"\'` and
 * whitespace at the ends (27.3 review). Returns '' when nothing usable is left.
 */
export function gitSafeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[<>\x00-\x1F\x7F]/g, '').replace(/^[\s.,:;"'\\]+|[\s.,:;"'\\]+$/g, '');
}

/** A commit email git accepts: no <, >, whitespace or control characters, one @; else ''. */
export function gitSafeEmail(email: string): string {
  // eslint-disable-next-line no-control-regex
  const e = email.replace(/[<>\s\x00-\x1F\x7F]/g, '');
  return /^[^@]+@[^@]+$/.test(e) ? e : '';
}

/** The commit identity for the current request's principal, else the configured one. */
export function actingIdentity(ctx: { identity?: GitIdentity }): GitIdentity | undefined {
  const p = store.getStore();
  if (p && (p.kind === 'user' || p.kind === 'token')) {
    return {
      name: gitSafeName(p.displayName) || p.username,
      email: gitSafeEmail(p.commitEmail) || `${p.username}@users.noreply.invalid`,
      // Story 27.4: commits made with a personal token name it (Via-Token trailer).
      ...(p.kind === 'token' ? { viaToken: `${p.tokenName} (${p.tokenId})` } : {}),
    };
  }
  return ctx.identity;
}

/**
 * Story 27.3 review (owner's decision) — the provenance of a direct human
 * change: `{ kind: 'human', user }` in auth mode, `{ kind: 'human' }` in local mode.
 * Story 35.2: inside `runWithWriteProvenance` (a token's direct write, an
 * agent's branch write) it answers that agent provenance instead.
 */
export function actingHumanProvenance(): { kind: 'human'; user?: string } | AgentProvenance {
  const override = writeProvenance.getStore();
  // Review 35.2 — a fresh object per call: one shared object in two fields would be written as a YAML alias.
  if (override) return { ...override };
  const u = actingUsername();
  return u ? { kind: 'human', user: u } : { kind: 'human' };
}

/** `{ identity }` for spreading into option objects, or `{}` when there is none. */
export function actingIdentityOpt(ctx: { identity?: GitIdentity }): { identity?: GitIdentity } {
  const id = actingIdentity(ctx);
  return id ? { identity: id } : {};
}

/** The acting username for provenance (`user`), or undefined in local mode. */
export function actingUsername(): string | undefined {
  return principalUsername(store.getStore());
}

/** `{ decidedBy }` for decision options in auth mode, or `{}` (local mode). */
export function decidedByOpt(): { decidedBy?: string } {
  const u = actingUsername();
  return u ? { decidedBy: u } : {};
}
