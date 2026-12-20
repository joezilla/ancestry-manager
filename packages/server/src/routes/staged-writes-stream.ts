import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ServerResponse } from 'node:http';
import { newRequestId, type StagedWriteEvent } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';

/**
 * Story 7.6 — Server-Sent Events stream for the review queue.
 *
 * `GET /api/staged-writes/stream` subscribes to `ctx.eventHub` and forwards
 * every `staged` / `batch_started` / `batch_finished` event to the connected
 * SPA as an SSE frame. The SPA's `useStagedWritesStream` hook invalidates
 * TanStack Query caches in response, which triggers a refetch of the
 * currently-rendered review-queue filter view.
 *
 * Wire format (per AC2):
 *
 *   event: <type>
 *   data: <JSON-stringified event>
 *   id: <fresh ULID per frame>
 *
 * Heartbeat (per AC3): every 15s, write a comment line `: heartbeat\n\n`
 * to keep intermediaries warm. Comment lines are not delivered to the
 * client's `onEvent` handler — `EventSource` parses and discards them.
 *
 * HTTP-only (per AC8): no MCP tool counterpart. The AI peer that staged a
 * write already knows it staged the write; SSE is purely for the human's
 * web UI.
 */

export const HEARTBEAT_INTERVAL_MS = 15_000;

export interface StagedWritesStreamOptions {
  /**
   * Override the 15s heartbeat interval. Tests use a small value (e.g. 25ms)
   * to assert heartbeat behavior without `vi.useFakeTimers()` (which fights
   * with the real HTTP socket).
   */
  heartbeatIntervalMs?: number;
}

/**
 * Module-scoped registry of live SSE writers (AC5). Maps each writer to the
 * connection's `cleanup` thunk so `closeAllStreams()` can run cleanup
 * synchronously — unsubscribing from the hub and clearing the heartbeat
 * BEFORE `end()` is called. That ordering prevents the TOCTOU window where
 * the hub keeps publishing onto an already-ended socket and emits spurious
 * `sse_write_failed` warn logs on every clean shutdown.
 */
const activeStreams = new Map<ServerResponse, () => void>();

/**
 * End every live SSE stream. Called by the bootstrap shutdown handler
 * between buffer-drain and `app.close()`. Each connection's cleanup runs
 * synchronously and self-removes from the map.
 */
export function closeAllStreams(): void {
  // Snapshot first — each cleanup self-removes from the map, so iterating
  // the live map would skip entries.
  const cleanups = Array.from(activeStreams.values());
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch {
      // already torn down; nothing to do
    }
  }
}

/** Test-only — introspection of the active stream count. */
export function activeStreamCount(): number {
  return activeStreams.size;
}

/**
 * Format a single `StagedWriteEvent` as one SSE frame. Each frame includes
 * a fresh per-frame ULID id (AC2) — the event's own `request_id` is NOT
 * re-used as the SSE id because (a) `batch_started`/`batch_finished` events
 * have no `request_id`, and (b) sharing the id with the staging row would
 * let EventSource's `Last-Event-ID` reconnect semantics confuse the client.
 */
function formatFrame(event: StagedWriteEvent): string {
  const id = newRequestId();
  const data = JSON.stringify(event);
  // Trailing `\n\n` is the SSE frame terminator. NEVER `\r\n\r\n` — keeps
  // raw-byte parsing identical across Node http and the browser parser.
  return `event: ${event.type}\ndata: ${data}\nid: ${id}\n\n`;
}

export function registerStagedWritesStreamRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  options: StagedWritesStreamOptions = {},
): void {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
  // Story 21.2: `/api/events` is the general name now that the stream also
  // carries `changed` events; the original path stays for compatibility.
  app.get('/api/events', (request: FastifyRequest, reply: FastifyReply) => streamHandler(request, reply));
  app.get('/api/staged-writes/stream', (request: FastifyRequest, reply: FastifyReply) => streamHandler(request, reply));

  async function streamHandler(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    // AC1 + Open-Question #9: `reply.hijack()` must run BEFORE any await.
    reply.hijack();

    const raw = reply.raw;
    const startedAt = Date.now();
    let eventsSent = 0;
    let cleanedUp = false;
    // Defensive default: if the request-id plugin isn't registered (e.g.
    // route reused outside the in-tree app), still produce a valid ULID.
    const requestId = request.requestId ?? newRequestId();

    // F12 fix: declare `heartbeatTimer` and `unsubscribe` ahead of any
    // function that closes over them so `cleanup()` can be defined and
    // attached as a listener BEFORE the timer/subscribe are set up. The
    // null sentinels also make cleanup safe to run before either is
    // initialized (e.g., if the hub published synchronously during
    // `subscribe()` and tore us down in the catch).
    let heartbeatTimer: NodeJS.Timeout | null = null;
    let unsubscribe: () => void = () => {};

    // AC4 + AC6 — cleanup runs at most once: heartbeat-interval cleared,
    // hub subscription dropped, writer removed from the registry, socket
    // ended. Logged at info to match the AC19 close log shape.
    const cleanup = (): void => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
      unsubscribe();
      activeStreams.delete(raw);
      ctx.logger.info(
        {
          msg: 'sse_disconnected',
          request_id: requestId,
          duration_ms: Date.now() - startedAt,
          events_sent: eventsSent,
        },
        'sse_disconnected',
      );
      // F6 fix: ensure the socket is properly ended so half-broken
      // connections don't linger until tcp_keepalive timeout. Idempotent
      // on already-ended writers; the try/catch absorbs any state error.
      try {
        raw.end();
      } catch {
        // already half-closed
      }
    };

    // F13 fix: register close/error listeners BEFORE writeHead/subscribe so
    // an error during early setup still tears down. Fastify v5 quirk: client
    // disconnects fire on `request.raw`, server-side aborts fire on
    // `reply.raw`. Register on both. The cleanup is idempotent.
    request.raw.on('close', cleanup);
    raw.on('close', cleanup);
    raw.on('error', cleanup);

    // AC1 — SSE response headers. `x-request-id` mirrors what the
    // request-id plugin would have set on a normal reply.
    raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-request-id': requestId,
    });

    // Flush headers immediately so the EventSource transitions from
    // CONNECTING to OPEN as soon as possible (some intermediaries hold
    // the response until the first body byte otherwise).
    if (typeof raw.flushHeaders === 'function') raw.flushHeaders();

    // Track this writer + its cleanup for closeAllStreams() (AC5).
    activeStreams.set(raw, cleanup);

    // AC7 — hub listener runs synchronously inside `publish()`. Listener
    // throws are isolated by the hub (per its JSDoc); we add a local
    // try/catch around `raw.write()` so a broken-pipe error tears down
    // this connection without affecting other subscribers.
    unsubscribe = ctx.eventHub.subscribe((event) => {
      if (cleanedUp) return;
      try {
        const ok = raw.write(formatFrame(event));
        eventsSent += 1;
        // `ok === false` means the kernel buffer is full. v0.5 is single-
        // user; treat as informational. v1.0 backpressure handling lives
        // in a deferred story.
        if (!ok) {
          ctx.logger.debug(
            { request_id: requestId, event_type: event.type },
            'sse_writer_buffer_full',
          );
        }
      } catch (err) {
        ctx.logger.warn(
          { err, request_id: requestId, event_type: event.type },
          'sse_write_failed; tearing down connection',
        );
        cleanup();
      }
    });

    // AC3 — periodic heartbeat. SSE comment lines start with `:` and are
    // not delivered to the client's typed listeners (AC16). The interval
    // is unref()'d so a stuck SSE connection never blocks the Node event
    // loop from exiting in a test that forgot to close.
    heartbeatTimer = setInterval(() => {
      if (cleanedUp) return;
      try {
        raw.write(': heartbeat\n\n');
      } catch (err) {
        // AC6 — heartbeat write failure tears down the connection.
        ctx.logger.debug(
          { err, request_id: requestId },
          'sse_heartbeat_write_failed; tearing down connection',
        );
        cleanup();
      }
    }, heartbeatIntervalMs);
    // Unref so the interval doesn't keep Node's event loop alive on its own.
    if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();

    // AC19 — open log.
    ctx.logger.info(
      {
        msg: 'sse_connected',
        request_id: requestId,
        remote_addr: request.ip,
      },
      'sse_connected',
    );
  }
}
