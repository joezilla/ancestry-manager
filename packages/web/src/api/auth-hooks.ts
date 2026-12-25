/**
 * Story 27.7 — the seam between the API client and the auth state. The client
 * (api/client.ts) asks here for the CSRF token and reports auth errors; the
 * session store registers the handlers at start. Kept free of React and of
 * network code, so `client.ts` stays the only place that calls fetch.
 */
export type AuthErrorKind = 'unauthenticated' | 'setup_required' | 'password_change_required';

export interface AuthHooks {
  /** The current session's CSRF token, or null (local mode, logged out). */
  csrfToken(): string | null;
  /** Re-read the session (after a `403 csrf`); resolves when done. */
  refreshSession(): Promise<void>;
  /** A 401 / 503 setup-required / 403 password-change-required arrived. */
  onAuthError(kind: AuthErrorKind): void;
}

const NOOP: AuthHooks = {
  csrfToken: () => null,
  refreshSession: async () => undefined,
  onAuthError: () => undefined,
};

let hooks: AuthHooks = NOOP;

export function setAuthHooks(next: AuthHooks | null): void {
  hooks = next ?? NOOP;
}

export function authHooks(): AuthHooks {
  return hooks;
}

const ERR = 'https://ancestry-manager.dev/errors/';
export const AUTH_ERROR_TYPES = {
  unauthenticated: `${ERR}unauthenticated`,
  forbidden: `${ERR}forbidden`,
  csrf: `${ERR}csrf`,
  password_change_required: `${ERR}password-change-required`,
  setup_required: `${ERR}setup-required`,
  rate_limited: `${ERR}rate-limited`,
  last_owner: `${ERR}last-owner`,
} as const;
