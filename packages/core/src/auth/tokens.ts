import { randomBytes } from 'node:crypto';
import { AuthStore, sha256Hex, type Role, type Scope, type TokenRow } from './store.js';

/**
 * Story 27.4 — personal tokens: format, scopes, expiry, issuing (ADR-P4
 * decision 6, spec §6). In core so the server and the `auth:*` CLI share it.
 * A token is `amt_` + 43 base64url characters; only its SHA-256 is stored,
 * with the last 4 characters as a hint.
 */

export const TOKEN_PREFIX = 'amt_';
export const MAX_ACTIVE_TOKENS = 20;
export const TOKEN_EXPIRY_DAYS = [30, 90, 365] as const;
export const DEFAULT_TOKEN_EXPIRY_DAYS = 90;
const SCOPES: readonly Scope[] = ['read', 'write', 'approve'];

export function newTokenValue(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export const tokenHint = (value: string): string => value.slice(-4);

/** granted ∩ cap(role): owner/editor → all three, viewer → read (spec §6.3). */
export function effectiveScopes(granted: readonly Scope[], role: Role): Scope[] {
  const cap: readonly Scope[] = role === 'viewer' ? ['read'] : SCOPES;
  return SCOPES.filter((s) => granted.includes(s) && cap.includes(s));
}

/** A token name: 1–64 characters after trimming, no control characters. */
export function cleanTokenName(name: unknown): string | Error {
  if (typeof name !== 'string') return new Error('"name" must be text');
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1F\x7F-\x9F\u200E\u200F\u202A-\u202E\u2066-\u2069]/.test(name)) return new Error('"name" must not contain control or text-direction characters');
  const n = name.trim();
  return n.length >= 1 && n.length <= 64 ? n : new Error('"name" must be 1–64 characters');
}

export function parseScopes(raw: unknown): Scope[] | Error {
  if (!Array.isArray(raw) || raw.length === 0) return new Error('"scopes" must be a non-empty list of read, write, approve');
  for (const s of raw) if (!SCOPES.includes(s as Scope)) return new Error(`"scopes": unknown scope ${JSON.stringify(s)}`);
  return [...new Set(raw as Scope[])].sort();
}

/** `none` or one of 30/90/365 days. */
export function parseExpiryDays(raw: unknown): number | null | Error {
  if (raw === undefined) return DEFAULT_TOKEN_EXPIRY_DAYS;
  if (raw === null || raw === 'none') return null;
  if (typeof raw === 'number' && (TOKEN_EXPIRY_DAYS as readonly number[]).includes(raw)) return raw;
  return new Error('"expires_days" must be 30, 90, 365 or "none"');
}

/** Create a token; returns the plain value (shown once) and the stored row. */
export function issueToken(store: AuthStore, a: { userId: string; name: string; scopes: Scope[]; expiresDays: number | null }): { plain: string; row: TokenRow } {
  const plain = newTokenValue();
  const expiresAt = a.expiresDays === null ? null : new Date(store.now().getTime() + a.expiresDays * 86_400_000).toISOString();
  const row = store.createToken({ userId: a.userId, name: a.name, scopes: a.scopes, sha256: sha256Hex(plain), hint: tokenHint(plain), expiresAt }, MAX_ACTIVE_TOKENS);
  return { plain, row };
}

/** The API shape of a token (never the hash). */
export function tokenRecord(row: TokenRow, role: Role | undefined, username?: string) {
  const granted = AuthStore.parseScopes(row.scopes);
  return {
    id: row.id,
    name: row.name,
    hint: row.hint,
    scopes: granted,
    effective_scopes: role ? effectiveScopes(granted, role) : [],
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    expires_at: row.expires_at,
    revoked_at: row.revoked_at,
    source: row.source,
    ...(username !== undefined ? { username } : {}),
  };
}

