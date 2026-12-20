import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { connectStagedWritesStream, type ChangedEvent, type StagedWriteEvent, type StagedWritesStreamOptions } from '../api/sse';
import { invalidateForChange } from './live-invalidation';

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
  /** Batch window for refreshing after a burst of changes. */
  coalesceMs?: number;
  /** Test injection. */
  connect?: (opts: StagedWritesStreamOptions) => { close: () => void };
}

export function LiveUpdatesProvider({
  children,
  coalesceMs = 250,
  connect = connectStagedWritesStream,
}: LiveUpdatesProviderProps) {
  const qc = useQueryClient();
  const listeners = useRef(new Set<Listener>());
  const connectRef = useRef(connect);

  useEffect(() => {
    let pending: ChangedEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = [];
      for (const e of batch) invalidateForChange(qc, e);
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
          if (timer === null) timer = setTimeout(flush, coalesceMs);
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
  }, [qc, coalesceMs]);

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
