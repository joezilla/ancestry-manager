import type { Role, Scope } from '../auth/store.js';

/** Placeholder until Story 27.6 defines share scopes. */
export interface ShareScope {
  kind: 'person' | 'branch' | 'saved_view';
  target: string;
  ancestors?: number;
  descendants?: number;
}

export interface UserIdentityFields {
  userId: string;
  username: string;
  role: Role;
  commitEmail: string;
  displayName: string;
  /**
   * Story 29.9 — the user's effective workspace (`work/<username>/main`, an
   * editor with the owner's setting on), or absent. Their changes reach main
   * only through review.
   */
  workspace?: string | null;
}

/**
 * Story 27.3 — who a request acts as (ADR-P4 decision 3, spec §3).
 *
 *   local  auth off, or MCP over stdio (and /mcp with the Story 11.4 shared
 *          token in local mode): everything an owner can do, as before
 *   user   a logged-in person (session cookie)
 *   token  a user's personal token (27.4); `scopes` are the EFFECTIVE scopes
 *   share  an anonymous share-link holder (27.6)
 */
export type Principal =
  | { kind: 'local' }
  | ({ kind: 'user' } & UserIdentityFields)
  | ({ kind: 'token'; tokenId: string; tokenName: string; scopes: Scope[] } & UserIdentityFields)
  | { kind: 'share'; shareId: string; scope: ShareScope };

export const LOCAL_PRINCIPAL: Principal = Object.freeze({ kind: 'local' });

/** Only share links are redacted: every account holder and token sees everything (ADR-P4 section 7). */
export function readLevel(p: Principal): 'full' | 'redacted' {
  return p.kind === 'share' ? 'redacted' : 'full';
}

/** The username to record in provenance (`user`), or undefined for local and share principals. */
export function principalUsername(p: Principal | undefined): string | undefined {
  return p && (p.kind === 'user' || p.kind === 'token') ? p.username : undefined;
}
