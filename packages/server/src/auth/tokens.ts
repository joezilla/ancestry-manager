import { AuthStore, AuthStoreError, effectiveScopes, effectiveWorkspace, sha256Hex, type Principal } from '@ancestry-manager/core';

/**
 * Story 27.4 — server side of personal tokens: reading the bearer header,
 * turning a token into a principal (scopes capped by the user's CURRENT role),
 * and importing the Story 11.4 Settings token. Format, scopes and issuing live
 * in core (`core/src/auth/tokens.ts`), shared with the CLI. The 11.4 token (43
 * characters, no prefix) is imported by hash and keeps working, so any
 * well-formed bearer value is looked up by hash.
 */

export type BearerResult = { kind: 'none' } | { kind: 'bearer'; value: string } | { kind: 'invalid' };

/**
 * Parse an Authorization header. Only the Bearer scheme is a token credential
 * (27.4 review, owner's decision): another scheme — such as a reverse proxy's
 * HTTP Basic login — is ignored, so the session cookie applies. A Bearer header
 * with a malformed value is `invalid` (401).
 */
export function parseBearer(header: string | string[] | undefined): BearerResult {
  if (header === undefined) return { kind: 'none' };
  if (typeof header !== 'string') return /bearer/i.test(header.join(' ')) ? { kind: 'invalid' } : { kind: 'none' };
  if (!/^\s*bearer(\s|$)/i.test(header)) return { kind: 'none' };
  const m = /^\s*Bearer[ ]+([A-Za-z0-9_-]{20,200})[ ]*$/i.exec(header);
  return m ? { kind: 'bearer', value: m[1]! } : { kind: 'invalid' };
}

/** A usable token's principal (effective scopes), or null. Records use at most once a minute. */
export function tokenPrincipal(store: AuthStore, value: string): Principal | null {
  const hit = store.getActiveTokenByHash(sha256Hex(value));
  // 27.4 review (owner's decision): while a temporary password is pending, the
  // user's tokens don't work either.
  if (!hit || hit.user.must_change_password === 1) return null;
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
    // Story 29.9 — a workspace user's tokens are held to the same review as the user.
    workspace: effectiveWorkspace(hit.user),
  };
}

/**
 * Story 27.4 — import the Story 11.4 Settings token as an owner token (spec
 * §6.5), once an active owner exists. Idempotent: a row with the same hash
 * means "already imported". The hash STAYS in `mcp-http.json` (27.4 review):
 * auth mode never reads it, and local mode keeps working if auth is turned off
 * again; nothing is rewritten, so an unwritable file can't block startup.
 */
export async function importLegacySettingsToken(
  store: AuthStore,
  settings: { storedTokenForImport(): { sha256: string; hint: string; createdAt: string | null } | null },
): Promise<'none' | 'no_owner' | 'imported' | 'already'> {
  const legacy = settings.storedTokenForImport();
  if (!legacy) return 'none';
  const owner = store.listUsers().find((u) => u.role === 'owner' && u.status === 'active');
  if (!owner) return 'no_owner';
  try {
    store.createToken(
      { userId: owner.id, name: 'Imported shared token', scopes: ['approve', 'read', 'write'], sha256: legacy.sha256, hint: legacy.hint, expiresAt: null, source: 'imported_11_4', ...(legacy.createdAt ? { createdAt: legacy.createdAt } : {}) },
      Number.MAX_SAFE_INTEGER,
    );
  } catch (err) {
    if (err instanceof AuthStoreError && err.code === 'username_taken') return 'already';
    throw err;
  }
  store.audit({ action: 'token.imported', actor: 'system', target: owner.id, detail: { hint: legacy.hint } });
  return 'imported';
}

/**
 * Story 27.4 — run the 11.4 import now and whenever an owner appears later
 * (after setup, or an owner re-enabled). Failures are warnings, never fatal.
 */
export function wireLegacyTokenImport(
  rt: { store: AuthStore; afterOwnerCreated?: () => Promise<void> },
  settings: { storedTokenForImport(): { sha256: string; hint: string; createdAt: string | null } | null },
  logger: { info(o: Record<string, unknown>, m?: string): void; warn(o: Record<string, unknown>, m?: string): void },
): () => Promise<void> {
  const run = async (): Promise<void> => {
    try {
      const outcome = await importLegacySettingsToken(rt.store, settings);
      if (outcome === 'imported') {
        logger.warn(
          { outcome },
          'auth: the shared MCP token from the Settings screen is now an OWNER token ("Imported shared token": read, write and approve, no expiry). Anyone holding it acts as that owner; replace it with a personal token and revoke it (auth:list-tokens / auth:revoke-token).',
        );
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'auth: importing the shared MCP token failed; /mcp needs a personal token');
    }
  };
  rt.afterOwnerCreated = run;
  return run;
}
