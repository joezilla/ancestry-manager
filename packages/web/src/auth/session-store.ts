import { create } from 'zustand';
import { fetchSession, type SessionInfo, type SessionUser } from '../api/auth';
import { setAuthHooks } from '../api/auth-hooks';

/**
 * Story 27.7 — the browser's view of auth mode. Loaded once at start from
 * `GET /api/auth/session` (404 → local mode, where nothing about the app
 * changes). The CSRF token lives here, in memory only.
 */
export type Mode = 'unknown' | 'local' | 'auth';

export interface SessionState {
  mode: Mode;
  user: SessionUser | null;
  csrfToken: string | null;
  setupRequired: boolean;
  /** Set by a 401 from any call: the router shows the login screen. */
  loggedOut: boolean;
  /** True when the user chose Log out (go to plain /login, not back to the page). */
  loggedOutByUser: boolean;
  load(): Promise<void>;
  apply(info: SessionInfo): void;
  signedIn(user: SessionUser, csrfToken: string): void;
  signedOut(byUser?: boolean): void;
}

export const useSession = create<SessionState>((set, get) => ({
  mode: 'unknown',
  user: null,
  csrfToken: null,
  setupRequired: false,
  loggedOut: false,
  loggedOutByUser: false,
  async load() {
    try {
      get().apply(await fetchSession());
    } catch {
      // Server unreachable: behave as before (local), never block the app.
      if (get().mode === 'unknown') set({ mode: 'local' });
    }
  },
  apply(info) {
    set({
      mode: info.mode,
      user: info.user,
      csrfToken: info.csrf_token,
      setupRequired: info.setup_required,
      loggedOut: info.mode === 'auth' && !info.setup_required && info.user === null,
    });
  },
  signedIn(user, csrfToken) {
    set({ mode: 'auth', user, csrfToken, setupRequired: false, loggedOut: false, loggedOutByUser: false });
  },
  signedOut(byUser = false) {
    set({ user: null, csrfToken: null, loggedOut: true, loggedOutByUser: byUser });
  },
}));

/** Register the client's auth hooks (api/auth-hooks.ts) against this store. */
export function installAuthHooks(): void {
  setAuthHooks({
    csrfToken: () => useSession.getState().csrfToken,
    refreshSession: () => useSession.getState().load(),
    onAuthError: (kind) => {
      const s = useSession.getState();
      if (s.mode !== 'auth') {
        // A 401 means the server is in auth mode after all (e.g. switched on).
        if (kind === 'unauthenticated') useSession.setState({ mode: 'auth', user: null, csrfToken: null, loggedOut: true });
        if (kind === 'setup_required') useSession.setState({ mode: 'auth', setupRequired: true });
        return;
      }
      if (kind === 'unauthenticated') s.signedOut();
      else if (kind === 'setup_required') useSession.setState({ setupRequired: true });
      else if (kind === 'password_change_required' && s.user) useSession.setState({ user: { ...s.user, must_change_password: true } });
    },
  });
}

/** Initials for the account button ("Ada Lovelace" → "AL"). */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length >= 2 ? [parts[0]![0], parts[parts.length - 1]![0]] : [parts[0]?.[0], parts[0]?.[1]];
  return letters.filter(Boolean).join('').toUpperCase() || '?';
}
