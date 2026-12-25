import { AuthStore, AuthStoreError, effectiveScopes, sha256Hex, type Principal } from '@ancestry-manager/core';

/**
 * Story 27.4 — server side of personal tokens: reading the bearer header,
 * turning a token into a principal (scopes capped by the user's CURRENT role),
 * and importing the Story 11.4 Settings token. Format, scopes and issuing live
 * in core (`core/src/auth/tokens.ts`), shared with the CLI. The 11.4 token (43
 * characters, no prefix) is imported by hash and keeps working, so any
 * well-formed bearer value is looked up by hash.
 */

export type BearerResult = { kind: 'none' } | { kind: 'bearer'; value: string } | { kind: 'invalid' };

/** Parse an Authorization header: none, a bearer value, or something malformed / another scheme. */
export function parseBearer(header: string | string[] | undefined): BearerResult {
  if (header === undefined) return { kind: 'none' };
  if (typeof header !== 'string') return { kind: 'invalid' };
  const m = /^Bearer[ ]+([A-Za-z0-9_-]{20,200})[ ]*$/i.exec(header);
  return m ? { kind: 'bearer', value: m[1]! } : { kind: 'invalid' };
}

/** A usable token's principal (effective scopes), or null. Records use at most once a minute. */
export function tokenPrincipal(store: AuthStore, value: string): Principal | null {
  const hit = store.getActiveTokenByHash(sha256Hex(value));
  if (!hit) return null;
  store.touchTokenLastUsed(hit.token.id);
  return {
    kind: 'token',
    tokenId: hit.token.id,
    tokenName: hit.token.name,
    scopes: effectiveScopes(AuthStore.parseScopes(hit.token.scopes), hit.user.role),
    userId: hit.user.id,
    username: hit.user.username,
    role: hit.user.role,
    commitEmail: hit.user.commit_email,
    displayName: hit.user.display_name,
  };
}

/**
 * Story 27.4 — import the Story 11.4 Settings token as an owner token (spec
 * §6.5), once an active owner exists. Idempotent: an existing row with the same
 * hash counts as imported. Returns what happened, for the log.
 */
export async function importLegacySettingsToken(
  store: AuthStore,
  settings: { storedTokenForImport(): { sha256: string; hint: string; createdAt: string | null } | null; forgetStoredToken(): Promise<void> },
): Promise<'none' | 'no_owner' | 'imported' | 'already'> {
  const legacy = settings.storedTokenForImport();
  if (!legacy) return 'none';
  const owner = store.listUsers().find((u) => u.role === 'owner' && u.status === 'active');
  if (!owner) return 'no_owner';
  let outcome: 'imported' | 'already' = 'imported';
  try {
    store.createToken(
      { userId: owner.id, name: 'Imported shared token', scopes: ['approve', 'read', 'write'], sha256: legacy.sha256, hint: legacy.hint, expiresAt: null, source: 'imported_11_4', ...(legacy.createdAt ? { createdAt: legacy.createdAt } : {}) },
      Number.MAX_SAFE_INTEGER,
    );
    store.audit({ action: 'token.imported', actor: 'system', target: owner.id, detail: { hint: legacy.hint } });
  } catch (err) {
    if (!(err instanceof AuthStoreError && err.code === 'username_taken')) throw err;
    outcome = 'already';
  }
  await settings.forgetStoredToken();
  return outcome;
}
