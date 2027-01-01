/**
 * Story 7.1 — in-process event hub for AI-peer batch lifecycle and
 * staged-write notifications.
 *
 * The hub is the EVENT SOURCE — it knows about three transitions:
 *   - `batch_started`: a new batch row was inserted.
 *   - `batch_finished`: a batch row's finished_at was set.
 *   - `staged`: a write tool produced a new staging row.
 *
 * Story 7.6 will subscribe a `text/event-stream` HTTP endpoint to the hub
 * to deliver these events to the SPA's review queue. For Story 7.1, the
 * hub is built but not yet consumed over the wire.
 *
 * Design choices:
 *   - Plain `Set<Listener>` (not Node's `EventEmitter`) — fewer leak
 *     semantics to reason about, easier to test, and the API surface is
 *     trivially typed.
 *   - `subscribe()` returns an unsubscribe thunk for ergonomics; multiple
 *     calls of the same thunk are no-ops.
 *   - `publish()` calls each listener inside try/catch — one slow or
 *     throwing listener MUST NOT block other listeners or abort the
 *     publishing write path. Errors flow to `onListenerError` if supplied.
 *   - `close()` clears the listener set and marks the hub closed;
 *     subsequent `publish` calls are no-ops. Used by graceful shutdown.
 */

export type StagedWriteEvent =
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
  | ChangedEvent;

/**
 * Story 21.2 — something in the archive changed (any committed write: a
 * proposal, an approval, a direct edit, extraction). Ids only, no content.
 * The UI uses it to refresh what's affected.
 */
export interface ChangedEvent {
  type: 'changed';
  at: string;
  request_id: string;
  /** The write's operation name, e.g. 'staged', 'approve', 'approve_bulk_chunk'. */
  operation: string;
  /** Who made it: an AI agent (label = model) or a person (label 'you'). */
  actor: { kind: 'human' | 'agent'; label: string };
  entities: Array<{ type: string; id: string; op: 'upsert' | 'delete' }>;
  staged: Array<{ request_id: string; status: string; target_entity: string | null; operation: string | null }>;
  /** Story 29.4 — the branch the write landed on; absent means main. */
  branch?: string;
}

export type StagedWriteEventListener = (event: StagedWriteEvent) => void;

export interface StagedWritesEventHubOptions {
  /**
   * Called whenever a listener throws while handling `publish()`. If not
   * supplied, the error is swallowed silently (test ergonomics). The
   * server wires this to its pino logger.
   */
  onListenerError?: (err: unknown, event: StagedWriteEvent) => void;
}

export class StagedWritesEventHub {
  private readonly listeners = new Set<StagedWriteEventListener>();
  private readonly onListenerError: ((err: unknown, event: StagedWriteEvent) => void) | undefined;
  private closed = false;

  constructor(options: StagedWritesEventHubOptions = {}) {
    this.onListenerError = options.onListenerError;
  }

  /**
   * Register a listener. Returns an idempotent unsubscribe thunk.
   * Subscribing a closed hub is a no-op (listener will never fire).
   */
  subscribe(listener: StagedWriteEventListener): () => void {
    if (this.closed) {
      // Return a no-op unsubscribe so callers don't need to special-case.
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Synchronously fan out the event to all listeners. Listener throws
   * are isolated — one bad listener does not stop the others, and the
   * publisher (write path) never sees the throw.
   *
   * P10 review patch: snapshot the listener set at the top so subscribe/
   * unsubscribe during iteration has well-defined semantics:
   *   - A listener that subscribes a NEW listener mid-publish: the new
   *     listener does NOT see the in-flight event (sees subsequent only).
   *   - A listener that unsubscribes a peer mid-publish: the peer still
   *     fires for the in-flight event (already snapshotted).
   * Without the snapshot, JS Set iteration would include new listeners
   * and skip just-removed ones — both surprising debugging hazards.
   */
  publish(event: StagedWriteEvent): void {
    if (this.closed) return;
    const snapshot = [...this.listeners];
    for (const listener of snapshot) {
      try {
        listener(event);
      } catch (err) {
        if (this.onListenerError) {
          try {
            this.onListenerError(err, event);
          } catch {
            // Defensive: the error reporter itself throws → drop on the
            // floor. The publishing write path is the priority.
          }
        }
      }
    }
  }

  /**
   * Stop accepting subscriptions and clear the listener set. Subsequent
   * publishes are no-ops. Used during server shutdown.
   */
  close(): void {
    this.closed = true;
    this.listeners.clear();
  }

  /** Test-only / introspection. */
  listenerCount(): number {
    return this.listeners.size;
  }

  isClosed(): boolean {
    return this.closed;
  }
}
