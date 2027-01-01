import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { connectStagedWritesStream, type ChangedEvent, type StagedWriteEvent, type StagedWritesStreamOptions } from '../api/sse';
import type { InvalidateQueryFilters } from '@tanstack/react-query';
import { collectInvalidations, filterKey, mergeFilters } from './live-invalidation';
import { useSession } from '../auth/session-store';
import { MAIN_BRANCH, viewedBranch } from '../branch/branch-store';
import { existingQueryClient } from '../api/query-client';

/**
 * Story 21.3 — one live connection to the server for the whole app.
 *
 * Every committed write (Claude over MCP, an API call, an approval in another
 * tab) arrives as a `changed` event; the provider refreshes what's affected
 * (coalesced, since a bulk approval sends many) and fans events out to
 * subscribers (the Review queue, the change notice). After a dropped
 * connection it refetches everything on screen, in case it missed events.
 */

type Listener = (event: StagedWriteEvent) => void;

interface LiveUpdates {
  subscribe: (listener: Listener) => () => void;
}

const LiveUpdatesContext = createContext<LiveUpdates | null>(null);

/** Subscribe to live server events, when a provider is mounted (null otherwise). */
export function useLiveUpdates(): LiveUpdates | null {
  return useContext(LiveUpdatesContext);
}

export interface LiveUpdatesProviderProps {
  children: ReactNode;
  /** Batch window for refreshing after the first change of a quiet period. */
  coalesceMs?: number;
  /** Story 25.4 — during a burst, refresh at most this often. */
  maxFlushIntervalMs?: number;
  /** Test injection. */
  connect?: (opts: StagedWritesStreamOptions) => { close: () => void };
}

/** Largest delay `setTimeout` accepts; larger values fire after ~1 ms. */
const MAX_TIMEOUT_MS = 2_147_483_647;
const windowMs = (v: number, fallback: number): number =>
  Number.isFinite(v) && v >= 0 ? Math.min(v, MAX_TIMEOUT_MS) : fallback;
/** A query still fetching at flush time is refreshed again at most this many times. */
const MAX_CARRY_ROUNDS = 5;

export function LiveUpdatesProvider({
  children,
  coalesceMs = 250,
  maxFlushIntervalMs = 1000,
  connect = connectStagedWritesStream,
}: LiveUpdatesProviderProps) {
  const qc = useQueryClient();
  const listeners = useRef(new Set<Listener>());
  const connectRef = useRef(connect);
  // Story 25.4 review: windows live in a ref, so changing them never tears
  // down the connection (and never drops pending events).
  const windows = useRef({ coalesce: 250, max: 1000 });
  windows.current = { coalesce: windowMs(coalesceMs, 250), max: windowMs(maxFlushIntervalMs, 1000) };

  // Story 27.7: stream only once the mode is known — always in local mode;
  // in auth mode only for a signed-in user who isn't held on the password
  // screen (the stream would get 401/403 and reconnect forever).
  const canStream = useSession(
    (s) => s.mode === 'local' || (s.mode === 'auth' && s.user !== null && !s.loggedOut && !s.user.must_change_password),
  );
  useEffect(() => {
    if (!canStream) return;
    // Monotonic clock: a wall-clock jump must not stall live updates.
    const now = () => performance.now();
    let pending: ChangedEvent[] = [];
    /** Filters whose queries were mid-fetch at the last flush (fetch may predate the change). */
    let carried: Array<{ filters: InvalidateQueryFilters; rounds: number }> = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastFlushAt = -Infinity;
    let lastEventAt = -Infinity;

    // Story 25.4: one invalidation per filter per flush (an AI batch sends
    // hundreds of events), reusing a fetch already in flight instead of
    // restarting it. A query that WAS fetching may return data read before
    // the change, so it gets one more refresh once that request settles.
    const flush = () => {
      timer = null;
      lastFlushAt = now();
      const batch = pending;
      pending = [];
      const prevCarried = carried;
      carried = [];
      const previous = new Map(prevCarried.map((c) => [filterKey(c.filters) ?? '', c.rounds]));
      let filters: InvalidateQueryFilters[] = [];
      try {
        filters = mergeFilters(collectInvalidations(batch), prevCarried.map((c) => c.filters));
      } catch {
        filters = [];
      }
      for (const f of filters) {
        try {
          if (qc.isFetching(f) > 0) {
            const rounds = (previous.get(filterKey(f) ?? '') ?? 0) + 1;
            if (rounds <= MAX_CARRY_ROUNDS) carried.push({ filters: f, rounds });
          }
          void qc.invalidateQueries(f, { cancelRefetch: false });
        } catch {
          // One failing invalidation must not stop the others.
        }
      }
      if (carried.length > 0) schedule(false);
    };

    // After a quiet period (no event for ≥ max window) the first refresh
    // comes `coalesce` after the first event; during a burst at most one per
    // `max`; a final one always follows the last event.
    const schedule = (quiet: boolean) => {
      if (timer !== null) return;
      const { coalesce, max } = windows.current;
      const t = now();
      const delay = quiet ? coalesce : Math.min(Math.max(coalesce, lastFlushAt + max - t), Math.max(coalesce, max));
      timer = setTimeout(flush, delay);
    };

    const handle = connectRef.current({
      url: '/api/events',
      onEvent: (event) => {
        // Story 29.4 — one stream for every branch: an event on a branch not
        // viewed reaches no subscriber; a write there only marks that branch's
        // cache stale (if it has one).
        const branch = event.branch ?? MAIN_BRANCH;
        if (branch !== viewedBranch()) {
          if (event.type === 'changed') existingQueryClient(branch)?.invalidateQueries({ refetchType: 'none' }).catch(() => undefined);
          return;
        }
        for (const l of [...listeners.current]) {
          try {
            l(event);
          } catch {
            // A subscriber's bug must not stop live updates.
          }
        }
        if (event.type === 'changed') {
          const t = now();
          const quiet = t - lastEventAt >= windows.current.max;
          lastEventAt = t;
          pending.push(event);
          schedule(quiet);
        }
      },
      onReconnect: () => {
        void qc.invalidateQueries({ type: 'active' });
      },
    });
    return () => {
      handle.close();
      if (timer !== null) clearTimeout(timer);
      // Story 25.4 review: apply what was announced but not yet refreshed.
      if (pending.length > 0 || carried.length > 0) flush();
      if (timer !== null) clearTimeout(timer);
    };
  }, [qc, canStream]);

  const value = useMemo<LiveUpdates>(
    () => ({
      subscribe: (listener) => {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    }),
    [],
  );

  return <LiveUpdatesContext.Provider value={value}>{children}</LiveUpdatesContext.Provider>;
}
