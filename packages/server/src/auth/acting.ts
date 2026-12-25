import { AsyncLocalStorage } from 'node:async_hooks';
import { principalUsername, type Principal } from '@ancestry-manager/core';

/**
 * Story 27.3 — who is acting, for writes: the git author and the `user` in
 * provenance (spec §6.6).
 *
 * In auth mode every route handler runs inside `runAs(request.principal)`
 * (wrapped once at registration by the onRoute hook in app.ts), so any write
 * started by the request, however deep, can ask `actingIdentity(ctx)` without
 * threading a parameter through every call. In local mode nothing is wrapped:
 * `actingIdentity(ctx)` is `ctx.identity`, exactly as before. Background work
 * (startup, recovery, shutdown flushes, the extraction queue) runs outside any
 * request and also gets `ctx.identity`.
 */

const store = new AsyncLocalStorage<Principal>();

export function runAs<T>(principal: Principal, fn: () => T): T {
  return store.run(principal, fn);
}

export function actingPrincipal(): Principal | undefined {
  return store.getStore();
}

export type GitIdentity = { name: string; email: string };

/** Make a display name safe for `git -c user.name=…`: no <, >, newlines or control characters. */
export function gitSafeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[<>\x00-\x1F\x7F]/g, '').trim();
}

/** The commit identity for the current request's principal, else the configured one. */
export function actingIdentity(ctx: { identity?: GitIdentity }): GitIdentity | undefined {
  const p = store.getStore();
  if (p && (p.kind === 'user' || p.kind === 'token')) {
    return { name: gitSafeName(p.displayName) || p.username, email: p.commitEmail };
  }
  return ctx.identity;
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
