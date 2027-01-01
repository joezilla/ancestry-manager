/**
 * Story 7.6 — Server-Sent Events client for `/api/staged-writes/stream`.
 *
 * This file is the SINGLE place in the SPA where `new EventSource(...)`
 * may be instantiated (mirroring the `client.ts` no-direct-fetch rule).
 * The `no-direct-fetch.test.ts` allowlist is extended to include this
 * file; consumers go through `connectStagedWritesStream(...)`.
 *
 * Reconnect strategy (AC10):
 *
 * The browser's native `EventSource` already retries on socket-drop at its
 * default ~3s. On top of that, we layer an explicit exponential backoff
 * to handle the case where the server is HARD-down (`onerror` with
 * `readyState === CLOSED`) — in that case the default would hammer the
 * dead endpoint at 3s forever. Our `backoffMs(attempt)` curve goes
 * 250ms → 500ms → 1s → 2s → 4s → 8s → 16s → 30s cap, with jitter.
 *
 * `attempt` resets to 0 on receipt of ANY event (i.e., the connection
 * proved itself by delivering data).
 */

/**
 * The event union mirrors `core`'s `StagedWriteEvent` shape. We don't import
 * it from `@ancestry-manager/core` because the web package only depends on
 * the schema package's TS types — not core's runtime — and a re-typed copy
 * keeps the dependency boundary clean.
 */
export type StagedWriteEvent =
  | {
      type: 'staged';
      request_id: string;
      target_entity: string | undefined;
      operation: string;
      batch_id: string;
      proposed_by_agent: string;
      proposed_at: string;
      /** Story 29.4 — the branch; absent means main. */
      branch?: string;
    }
  | {
      type: 'batch_started';
      batch_id: string;
      started_at: string;
      started_by_agent: string;
      description: string | null;
      /** Story 29.4 — the branch; absent means main. */
      branch?: string;
    }
  | {
      type: 'batch_finished';
      batch_id: string;
      finished_at: string;
      total_writes: number;
      /** Story 29.4 — the branch; absent means main. */
      branch?: string;
    }
  | ChangedEvent;

/**
 * Story 21.2 — a committed write (proposal, approval, direct edit,
 * extraction). Mirrors core's ChangedEvent. Ids only, no content.
 */
export interface ChangedEvent {
  type: 'changed';
  at: string;
  request_id: string;
  operation: string;
  actor: { kind: 'human' | 'agent'; label: string };
  entities: Array<{ type: string; id: string; op: 'upsert' | 'delete' }>;
  staged: Array<{ request_id: string; status: string; target_entity: string | null; operation: string | null }>;
  /** Story 29.4 — the branch the write landed on; absent means main. */
  branch?: string;
}

export interface StagedWritesStreamOptions {
  onEvent: (event: StagedWriteEvent) => void;
  /** Called when a frame fails to parse or the connection errors permanently. */
  onError?: (err: Error) => void;
  /** Override the exponential-backoff curve in tests. */
  backoffMs?: (attempt: number) => number;
  /** Test injection — supply a fake EventSource constructor. */
  EventSourceCtor?: typeof EventSource;
  /** Override the URL (default `/api/staged-writes/stream`). */
  url?: string;
  /**
   * Story 21.3: called when the stream re-opens after a drop, so callers can
   * refetch whatever changed while disconnected. Not called on first connect.
   */
  onReconnect?: () => void;
}

/** Stream handle returned by `connectStagedWritesStream`. */
export interface StagedWritesStreamHandle {
  /** Permanently close the stream; subsequent reconnect attempts are cancelled. */
  close: () => void;
}

const DEFAULT_URL = '/api/staged-writes/stream';
const MAX_BACKOFF_MS = 30_000;
const BASE_BACKOFF_MS = 250;

function defaultBackoffMs(attempt: number): number {
  // 250 * 2^attempt + jitter, capped at 30s.
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt);
  const jitter = Math.random() * 250;
  return base + jitter;
}

/**
 * Open an SSE connection to `/api/staged-writes/stream` and forward each
 * named event to `onEvent`. Auto-reconnects with exponential backoff on
 * hard failures.
 */
export function connectStagedWritesStream(
  opts: StagedWritesStreamOptions,
): StagedWritesStreamHandle {
  const url = opts.url ?? DEFAULT_URL;
  const backoffMs = opts.backoffMs ?? defaultBackoffMs;
  const EventSourceCtor =
    opts.EventSourceCtor ?? (typeof EventSource !== 'undefined' ? EventSource : undefined);

  if (EventSourceCtor === undefined) {
    const err = new Error('EventSource is not available in this environment');
    opts.onError?.(err);
    return { close: () => {} };
  }

  let closed = false;
  let attempt = 0;
  let currentEs: EventSource | null = null;
  let hasConnected = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const dispatchEvent = (rawEvent: MessageEvent): void => {
    if (closed) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawEvent.data);
    } catch (err) {
      // AC9 — malformed JSON is non-fatal; signal via onError, don't
      // tear down the connection.
      opts.onError?.(err as Error);
      return;
    }
    // AC10 — successful delivery resets the backoff curve.
    attempt = 0;
    opts.onEvent(parsed as StagedWriteEvent);
  };

  const connect = (): void => {
    if (closed) return;
    const es = new EventSourceCtor(url);
    currentEs = es;

    es.addEventListener('staged', dispatchEvent as EventListener);
    es.addEventListener('batch_started', dispatchEvent as EventListener);
    es.addEventListener('batch_finished', dispatchEvent as EventListener);
    es.addEventListener('changed', dispatchEvent as EventListener);
    es.onopen = () => {
      if (es !== currentEs || closed) return;
      if (hasConnected) opts.onReconnect?.();
      hasConnected = true;
    };

    es.onerror = () => {
      // F14 fix: ignore errors from a stale instance. After a reconnect,
      // a deferred `onerror` from the previous EventSource could mutate
      // the shared `attempt` counter even though the new instance is healthy.
      if (es !== currentEs) return;
      // AC10: only escalate to manual backoff when the connection is
      // PERMANENTLY closed (readyState === 2). For transient drops
      // (readyState === CONNECTING), let EventSource retry natively.
      if (es.readyState !== EventSourceCtor.CLOSED) return;
      if (closed) return;

      // F14 fix: defensively close the dead instance before scheduling a
      // reconnect. Native EventSource already cleans up on CLOSED, but
      // belt-and-braces close prevents listener retention in polyfills/fakes.
      try {
        es.close();
      } catch {
        // already closed
      }

      const delay = backoffMs(attempt);
      attempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };
  };

  connect();

  return {
    close: () => {
      closed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (currentEs !== null) {
        currentEs.close();
        currentEs = null;
      }
    },
  };
}
