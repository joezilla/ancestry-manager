import { lazy, type ComponentType } from 'react';

/**
 * Story 35.14 review — a screen's code that fails to load.
 *
 * Chunk names carry a content hash and a rebuild (a new Docker image, a `main`
 * rebuild, run.sh's watch build) empties `dist/`. A tab opened before it still
 * asks for the old names and gets a 404, so `import()` rejects. `React.lazy`
 * keeps that rejection: every later visit to the screen would fail the same
 * way until a full reload. So the first failure reloads the page once (the URL
 * is already the target's, so the reload opens the screen asked for with the
 * new build). A second failure within RELOAD_WINDOW_MS, or any failure while
 * offline, is rethrown to the shell's ErrorBoundary (its Reload button) — no
 * reload loop.
 */
export const STALE_CHUNK_RELOAD_KEY = 'rootline:stale-chunk-reload';
export const RELOAD_WINDOW_MS = 30_000;

export interface ReloadDeps {
  now?: number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  online?: boolean;
  reload?: () => void;
}

function sessionStore(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null; // storage blocked: behave as if a reload just happened (no reload)
  }
}

/** Reloads the page once per RELOAD_WINDOW_MS; true when a reload was started. */
export function reloadOnceForStaleChunk(deps: ReloadDeps = {}): boolean {
  const online = deps.online ?? (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  if (!online) return false;
  const storage = deps.storage === undefined ? sessionStore() : deps.storage;
  if (!storage) return false;
  const now = deps.now ?? Date.now();
  try {
    const stored = storage.getItem(STALE_CHUNK_RELOAD_KEY);
    const last = stored === null ? Number.NaN : Number(stored);
    if (Number.isFinite(last) && now - last < RELOAD_WINDOW_MS) return false;
    storage.setItem(STALE_CHUNK_RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  (deps.reload ?? (() => window.location.reload()))();
  return true;
}

/** `React.lazy` for a route screen, with the one-time reload above. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound as React.lazy's
export function lazyScreen<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
  deps?: () => ReloadDeps,
) {
  return lazy(() =>
    load().catch((err: unknown) => {
      // While the reload happens, keep the old screen (never settle).
      if (reloadOnceForStaleChunk(deps?.())) return new Promise<{ default: T }>(() => {});
      throw err;
    }),
  );
}
