import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { connectStagedWritesStream, type ChangedEvent, type StagedWriteEvent, type StagedWritesStreamOptions } from '../api/sse';
import { collectInvalidations } from './live-invalidation';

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

export function LiveUpdatesProvider({
  children,
  coalesceMs = 250,
  maxFlushIntervalMs = 1000,
  connect = connectStagedWritesStream,
}: LiveUpdatesProviderProps) {
  const qc = useQueryClient();
  const listeners = useRef(new Set<Listener>());
  const connectRef = useRef(connect);

  useEffect(() => {
    let pending: ChangedEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastFlushAt = -Infinity;
    // Story 25.4: one invalidation per query key per flush (an AI batch
    // sends hundreds of events), never restarting a fetch already in flight.
    const flush = () => {
      timer = null;
      lastFlushAt = Date.now();
      const batch = pending;
      pending = [];
      for (const filters of collectInvalidations(batch)) {
        void qc.invalidateQueries(filters, { cancelRefetch: false });
      }
    };
    // First refresh coalesceMs after a quiet period; during a burst at most
    // one per maxFlushIntervalMs; always a final one after the last event.
    const schedule = () => {
      if (timer !== null) return;
      const delay = Math.max(coalesceMs, lastFlushAt + maxFlushIntervalMs - Date.now());
      timer = setTimeout(flush, delay);
    };
    const handle = connectRef.current({
      url: '/api/events',
      onEvent: (event) => {
        for (const l of [...listeners.current]) {
          try {
            l(event);
          } catch {
            // A subscriber's bug must not stop live updates.
          }
        }
        if (event.type === 'changed') {
          pending.push(event);
          schedule();
        }
      },
      onReconnect: () => {
        void qc.invalidateQueries({ type: 'active' });
      },
    });
    return () => {
      handle.close();
      if (timer !== null) clearTimeout(timer);
    };
  }, [qc, coalesceMs, maxFlushIntervalMs]);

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
