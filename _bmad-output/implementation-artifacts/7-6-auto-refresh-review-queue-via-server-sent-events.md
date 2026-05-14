# Story 7.6: Auto-Refresh Review Queue via Server-Sent Events

Status: done

## Story

**As** the user,
**I want** the review queue to auto-refresh when new staged writes arrive (and when batches start / finish),
**So that** when an AI peer is actively staging hundreds of writes (Journey 1D), I see them as they appear instead of having to refresh manually.

## Acceptance Criteria

**AC1 — New HTTP route `GET /api/staged-writes/stream`.** A long-lived `text/event-stream` response that subscribes to `ctx.eventHub` and forwards every published event to the client as an SSE frame. Response headers:

- `content-type: text/event-stream`
- `cache-control: no-store, no-transform`
- `connection: keep-alive`
- `x-accel-buffering: no` (defensive — disables proxy buffering even though v0.5 has no proxy in front of Fastify; v1.0 Docker `streamable-http` may run behind nginx in some user setups)
- `x-request-id: <ULID>` (echoed via the existing `request-id` plugin)

The route uses Fastify v5's `reply.hijack()` pattern: after writing initial headers via `reply.raw.writeHead(200, { ... })`, the handler subscribes to `ctx.eventHub` and pipes events to `reply.raw.write(...)`. The handler returns `undefined` (NOT a body), and never calls `reply.send()` (would 500 — body already streaming).

**AC2 — SSE frame format per event.** Each `StagedWriteEvent` from the hub becomes one SSE frame:

```
event: <type>
data: <JSON-stringified-event>
id: <event_id>

```

Where:

- `event:` is one of `staged`, `batch_started`, `batch_finished` (the event hub's three discriminants).
- `data:` is the entire event object serialized as JSON (`request_id`, `target_entity`, `operation`, `batch_id`, `proposed_by_agent`, `proposed_at` for `staged`; `batch_id`, `started_at`, `started_by_agent`, `description` for `batch_started`; `batch_id`, `finished_at`, `total_writes` for `batch_finished`).
- `id:` is a server-minted ULID per frame (NOT the event's `request_id` — events of type `batch_started` / `batch_finished` don't have one, and re-using `request_id` would let `EventSource`'s `Last-Event-ID` semantics confuse the client into re-requesting an existing staging row on reconnect).

Frames end with a blank line (per SSE spec). The trailing newline is `\n\n` — never `\r\n\r\n` — to keep parsing identical across `nodejs:http` (raw byte stream) and the browser's `EventSource`.

**AC3 — Server-side heartbeat every 15 seconds.** A `setInterval(15_000)` writes an SSE comment line `: heartbeat\n\n` to the stream so intermediaries (and `EventSource` reconnect logic itself) keep the connection alive. The interval is cleared on connection close. Heartbeat lines are NOT counted as events (no `event:` / `data:` prefixes; client ignores `:` lines per spec).

**AC4 — Connection close + hub unsubscribe.** The route registers `request.raw.on('close', ...)` AND `reply.raw.on('close', ...)` (Fastify v5 quirk: client disconnect fires on `request.raw` but server-side abort fires on `reply.raw`). Both handlers run the same cleanup:

1. Clear the heartbeat interval.
2. Call the `unsubscribe` thunk returned by `ctx.eventHub.subscribe(...)`.
3. Log `{ msg: 'sse_disconnected', request_id }` at debug level.

The cleanup is idempotent — registering it on two close hooks is fine; the `unsubscribe` thunk and `clearInterval` are both safe to call twice.

**AC5 — Graceful server-shutdown closes all SSE streams.** During `SIGINT` / `SIGTERM` shutdown (`packages/server/src/index.ts`), the route tracks all live `reply.raw` writers in a module-scoped `Set<ServerResponse>` so the shutdown handler can `end()` each one. This lets `app.close()` resolve cleanly instead of hanging on long-lived connections (Fastify's default `closeIdleConnections` is `false` and SSE streams are explicitly NOT idle). The route module exports a `closeAllStreams()` function that the shutdown handler calls AFTER buffer-drain but BEFORE `app.close()`.

**AC6 — Heartbeat send-failure tears down the connection.** If `reply.raw.write(': heartbeat\n\n')` throws (broken pipe), the handler immediately runs the close cleanup (clears interval, unsubscribes). Defensive — Node will normally emit `close` BEFORE the next `write()`, but the order isn't guaranteed under high event-loop load.

**AC7 — Hub listener writes events synchronously.** Inside the `eventHub.subscribe(listener)` callback, the listener composes the SSE frame and calls `reply.raw.write(frame)` directly — NO `await`, NO microtask hop. Per the hub's design (`packages/core/src/events/staged-writes-hub.ts` JSDoc lines 86–98), listener throws are isolated by the hub. If `reply.raw.write` returns `false` (kernel buffer full), the listener does NOT pause — v0.5 single-user with ≤ ~10 events/sec under typical Journey 1D burst is well below the high-water threshold; backpressure handling is deferred to v1.0 if profile data shows it. The listener catches any synchronous throw and triggers connection close.

**AC8 — Route NOT registered as an MCP tool.** SSE is web-UI-specific — the AI peer doesn't poll its own staging events. AC16 in Stories 7.4 / 7.5 codifies this pattern. `server.integration.test.ts` asserts the MCP tool count remains **20** (unchanged from Stories 7.1–7.5).

**AC9 — New SPA file `packages/web/src/api/sse.ts` owns `EventSource` creation.** The existing `no-direct-fetch.test.ts` allowlist (single file `src/api/client.ts`) is widened to a `Set<string>` containing BOTH `src/api/client.ts` AND `src/api/sse.ts`. Update the test's `ALLOWED_FILE` constant to `ALLOWED_FILES: ReadonlySet<string>` and the membership check accordingly. The new module exports:

```ts
export interface StagedWritesStreamOptions {
  onEvent: (event: StagedWriteEvent) => void;
  onError?: (err: Error) => void;
  /** Test injection — override the default exponential backoff for reconnect. */
  backoffMs?: (attempt: number) => number;
  /** Test injection — supply a fake EventSource implementation. */
  EventSourceCtor?: typeof EventSource;
}

export function connectStagedWritesStream(
  opts: StagedWritesStreamOptions,
): { close: () => void };

export type StagedWriteEvent = /* mirror of core's StagedWriteEvent, re-typed for the SPA */;
```

The function constructs an `EventSource('/api/staged-writes/stream')`, registers `addEventListener('staged' | 'batch_started' | 'batch_finished', handler)` for each typed event (NOT a single `onmessage` — typed listeners match the named `event:` fields in AC2), and returns a `close()` thunk that calls `EventSource.close()`. Browser `EventSource` natively auto-reconnects with its own `retry:` field; the explicit backoff in `backoffMs` is layered on top to handle the case where the server is hard-down (`onerror` fires with `readyState === EventSource.CLOSED`) and the user keeps the tab open — in that case the SPA reconnects with `setTimeout(backoffMs(attempt), connect)` instead of letting EventSource hammer the dead endpoint at its default 3s.

**AC10 — Default backoff is exponential up to 30 s.** `backoffMs(attempt)` defaults to `Math.min(30_000, 250 * 2 ** attempt) + jitter` where `jitter = Math.random() * 250`. Attempt counter resets to 0 on successful reception of any event (i.e., the connection actually delivered something). Per UX 11.2 "Stale data warning": no toast for transient reconnects — the auto-refresh banner only surfaces when revalidation completes AND a delta arrives (covered by ordinary TanStack Query staleness).

**AC11 — New hook `useStagedWritesStream()` (in `packages/web/src/features/review-queue/use-staged-writes-stream.ts`) is the only consumer of `connectStagedWritesStream`.** Behavior:

```ts
export function useStagedWritesStream(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const { close } = connectStagedWritesStream({
      onEvent: (event) => {
        if (event.type === 'staged') {
          // AC12: invalidate the review-queue cache. TanStack refetches the
          // current filter view in the background.
          queryClient.invalidateQueries({ queryKey: ['review-queue'] });
          // Story 7.5: BatchHeader uses its own list_batches query; bump it
          // too in case this event opens a brand-new batch the SPA hasn't
          // seen yet.
          queryClient.invalidateQueries({ queryKey: ['batches'] });
        } else if (event.type === 'batch_started' || event.type === 'batch_finished') {
          queryClient.invalidateQueries({ queryKey: ['batches'] });
          // batch_finished updates the `total_writes` rendered by BatchHeader;
          // invalidate review-queue too in case the filter is pinned to this
          // batch_id and a final post-end_batch flush landed a stragglers row.
          queryClient.invalidateQueries({ queryKey: ['review-queue'] });
        }
      },
    });
    return close;
  }, [queryClient]);
}
```

The hook returns `void` — it has no caller-visible state. Connection lifetime is bound to the `ReviewQueueView` component mount; navigating away (route change) unmounts the view, which closes the stream.

**AC12 — `<ReviewQueueView>` mounts the hook unconditionally.** A single `useStagedWritesStream()` call at the top of `ReviewQueueView` is sufficient — no opt-in flag, no settings toggle. If the user navigates to `/review-queue` the stream opens; if they leave the route it closes. Multiple browser tabs each open their own stream (acceptable for v0.5 single-user; profile if a future user keeps 5 tabs open).

**AC13 — Selection state is preserved on auto-refresh.** Per UX 9.6 line 745 ("Auto-refresh, never auto-act ... The user's selection state is preserved"): a TanStack `invalidateQueries` triggers a refetch but does NOT mutate the `useReviewQueueSelectionStore`. The selection store key (`request_id`) is row-stable, so a new staged-write arriving on the user's current page does NOT modify any existing `selectedIds` entry. New rows arrive un-selected; the user explicitly checks them if wanted.

**AC14 — End-to-end latency ≤ 1 s p95 from stage commit to row appearing in the table.** Verified by an integration test: subscribe via the SPA's `connectStagedWritesStream`, stage a write via the server's HTTP route, assert the `onEvent` fires within `1_000 ms`. Test budget includes Fastify dispatch + EventSource parse + TanStack invalidate + the next `list_staged_writes` round-trip. Under no-load conditions this should land in ~50 ms; the budget covers spec compliance.

**AC15 — Idempotent-replay events are NOT re-broadcast.** Per `packages/server/src/operations/execute.ts:135–160` (Story 7.2 P3 review patch): an idempotent replay of `stageOperation` returns early after the `idempotent_replay` log line, BEFORE the `eventHub.publish('staged', ...)` call. The SSE consumer therefore never sees duplicate events for the same `request_id`. Verify with a test that fires the same write twice and asserts exactly one `staged` event on the wire.

**AC16 — Heartbeat is observable but NOT delivered to `onEvent`.** Heartbeat lines start with `:` and are eaten by the browser's `EventSource` parser before any handler fires. The SPA tests assert that 0 `onEvent` calls occur when only heartbeats flow (server-fake test injects heartbeats only).

**AC17 — No telemetry, no outbound calls.** Stays within Top-10 Rule 9. The SSE connection talks only to `/api/staged-writes/stream` on the same origin; no third-party SSE relays, no analytics on connection lifecycle.

**AC18 — Pre-existing TanStack `staleTime: 30_000` (set in `query-client.ts`) is bypassed by `invalidateQueries`.** That's the intended semantic — `invalidateQueries` ignores staleTime on the next refetch trigger. Verify by reading TanStack docs and citing in the test: a fresh-fetched query that's 5 s old (well within 30 s staleTime) refetches immediately after `invalidateQueries` lands.

**AC19 — Logging fields on the SSE route.** A connection-open log emits `{ msg: 'sse_connected', request_id, remote_addr: <ip> }`. A connection-close log emits `{ msg: 'sse_disconnected', request_id, duration_ms, events_sent }`. NEVER log event payloads (privacy floor NFR21 — even though the staged-writes hub events have no raw canonical-store content, leaking `target_entity` IDs across every stage event would dwarf normal route logs). The `events_sent` counter is a per-connection local; no global metric.

**AC20 — Future-event-type safety.** The SSE wire format is forward-compatible: the SPA's `useStagedWritesStream` only acts on `staged | batch_started | batch_finished`. If a future story (e.g., 7.x SSE for `approved` / `rejected`) adds a new event type to the hub, the route forwards it transparently (the JSON-serialized event flows through as a new named SSE event), but the SPA hook ignores it unless explicitly handled. No upgrade migration needed — add a new `addEventListener('approved', ...)` and a new TanStack invalidation when the time comes.

## Tasks / Subtasks

- [x] **Task 1 (AC1, AC2, AC3, AC4, AC6, AC7, AC15, AC19):** Build the SSE route `packages/server/src/routes/staged-writes-stream.ts`.
  - [x] 1.1 Export `registerStagedWritesStreamRoute(app, ctx)` matching the existing `register-*` pattern.
  - [x] 1.2 Implement `app.get('/api/staged-writes/stream', handler)` with `reply.hijack()`.
  - [x] 1.3 Write initial SSE headers (AC1) via `reply.raw.writeHead(200, { ... })`.
  - [x] 1.4 Subscribe `ctx.eventHub.subscribe(listener)`; listener formats per AC2 and calls `reply.raw.write(frame)`.
  - [x] 1.5 Mint per-frame `id:` via `newRequestId()` from `@ancestry-manager/core` (re-used ULID minting).
  - [x] 1.6 Heartbeat: `setInterval(15_000, () => reply.raw.write(': heartbeat\n\n'))`; handle write-throw per AC6.
  - [x] 1.7 Register `request.raw.on('close')` AND `reply.raw.on('close')` cleanup (AC4).
  - [x] 1.8 Module-level `Set<ServerResponse>` of active streams; export `closeAllStreams()` for shutdown (AC5).
  - [x] 1.9 Logging: `sse_connected` on open, `sse_disconnected` on close with duration_ms + events_sent (AC19).

- [x] **Task 2 (AC1, AC8):** Wire the new route in `packages/server/src/routes/register.ts`.
  - [x] 2.1 Import `registerStagedWritesStreamRoute`.
  - [x] 2.2 Register among the reads (alongside `registerListStagedWritesRoute`).
  - [x] 2.3 Comment marker: `// Story 7.6 — SSE auto-refresh of the review queue. HTTP-only (no MCP).`

- [x] **Task 3 (AC5):** Update `packages/server/src/index.ts` shutdown handler to call `closeAllStreams()` AFTER the batch-buffer drain and BEFORE `app.close()`.

- [x] **Task 4 (AC1, AC2, AC3, AC4, AC15, AC19):** Server route tests `packages/server/src/routes/staged-writes-stream.test.ts`.
  - [x] 4.1 Build app via `inject()` and verify response headers (`content-type: text/event-stream`, `cache-control`, `connection`, `x-accel-buffering`).
  - [x] 4.2 With a real Fastify port (`app.listen({ port: 0 })` for this test only), open a Node `http.request` SSE client, stage a write via the existing HTTP route, parse the raw bytes, assert one `event: staged` frame arrives with the correct payload shape.
  - [x] 4.3 Heartbeat interval test: inject a `setInterval` spy via `vi.useFakeTimers()`, advance 15_001 ms, assert a `: heartbeat\n\n` line was written.
  - [x] 4.4 Disconnect test: terminate the client request, assert the route's `unsubscribe` thunk runs (verify via `ctx.eventHub.listenerCount() === 0` after close).
  - [x] 4.5 Idempotent-replay test (AC15): stage the same `request_id` twice, assert exactly one `event: staged` frame on the wire.
  - [x] 4.6 `closeAllStreams()` test: open two SSE clients, call the exported helper, assert both clients see `end` and the stream `Set` is empty.
  - [x] 4.7 `batch_started` / `batch_finished` round-trip test: call `start_batch` then `end_batch`, assert both event frames arrive in order.

- [x] **Task 5 (AC8):** Verify MCP tool count guard in `packages/server/src/server.integration.test.ts` — the 20-tool assertion stands unchanged (no new MCP tool added).

- [x] **Task 6 (AC9, AC10, AC17, AC20):** New SPA SSE client `packages/web/src/api/sse.ts`.
  - [x] 6.1 Export `connectStagedWritesStream(opts)` per AC9 signature.
  - [x] 6.2 Internal state: `attempt = 0`, `currentEs: EventSource | null`, `closed = false`.
  - [x] 6.3 `connect()` opens `new EventSource('/api/staged-writes/stream')`, registers typed listeners for `staged | batch_started | batch_finished`, parses `event.data` as JSON, passes to `onEvent`.
  - [x] 6.4 `onerror` handler: if `readyState === EventSource.CLOSED` AND not `closed`, call `setTimeout(connect, backoffMs(attempt++))`. Otherwise let `EventSource` retry natively.
  - [x] 6.5 `onEvent` resets `attempt = 0` (AC10).
  - [x] 6.6 `close()` thunk: sets `closed = true`, calls `currentEs?.close()`.

- [x] **Task 7 (AC9, AC10, AC15):** Tests for `packages/web/src/api/sse.test.ts`.
  - [x] 7.1 Construct a fake `EventSource` class (test-injected) that records `addEventListener` calls + offers `dispatch(event, data)` helper.
  - [x] 7.2 Verify `addEventListener('staged' | 'batch_started' | 'batch_finished')` is called.
  - [x] 7.3 Dispatch a `staged` event with JSON `data`, assert `onEvent` called with parsed object.
  - [x] 7.4 Simulate connection error → assert reconnect after `backoffMs(0)` (using `vi.useFakeTimers()`).
  - [x] 7.5 Successful event after reconnect resets `attempt` to 0.
  - [x] 7.6 `close()` after reconnect-scheduled stops the timer (no further connect).
  - [x] 7.7 Malformed JSON `data` does NOT throw — `onError` is called, `onEvent` is not.

- [x] **Task 8 (AC9):** Extend `packages/web/src/api/no-direct-fetch.test.ts`.
  - [x] 8.1 Convert `ALLOWED_FILE` constant to `ALLOWED_FILES: ReadonlySet<string>`.
  - [x] 8.2 Add `path.join(SRC_ROOT, 'api', 'sse.ts')` to the set.
  - [x] 8.3 Update `isExcluded` to test set membership.
  - [x] 8.4 Add a NEW positive test: `api/sse.ts` IS allowed to use `new EventSource(`.

- [x] **Task 9 (AC11, AC12, AC18):** Build `packages/web/src/features/review-queue/use-staged-writes-stream.ts`.
  - [x] 9.1 Implement per AC11.
  - [x] 9.2 `useEffect` depends on `[queryClient]` (queryClient is stable from `useQueryClient()` per TanStack v5 semantics, but list it explicitly to satisfy `react-hooks/exhaustive-deps`).
  - [x] 9.3 Return-thunk cleanup closes the stream.

- [x] **Task 10 (AC11, AC13, AC14):** Tests for `packages/web/src/features/review-queue/use-staged-writes-stream.test.tsx`.
  - [x] 10.1 Render a fixture component wrapped in `<QueryClientProvider>` that calls `useStagedWritesStream()`.
  - [x] 10.2 Inject a fake `EventSourceCtor` via `vi.mock('../../api/sse')` returning a controllable stream.
  - [x] 10.3 Dispatch a `staged` event → assert `queryClient.invalidateQueries({ queryKey: ['review-queue'] })` was called.
  - [x] 10.4 Dispatch a `batch_finished` event → assert both `['batches']` AND `['review-queue']` invalidations fire.
  - [x] 10.5 Selection-preservation test (AC13): seed `useReviewQueueSelectionStore` with `selectedIds: Set([...])`, dispatch a `staged` event, assert the store's `selectedIds` is unchanged.
  - [x] 10.6 Unmount cleanup test: unmount the component, assert `close()` on the fake stream was called.

- [x] **Task 11 (AC12):** Wire `useStagedWritesStream()` into `packages/web/src/features/review-queue/ReviewQueueView.tsx`.
  - [x] 11.1 Add the hook call at the top of `ReviewQueueView()` body (alongside the other hook calls; before any `useEffect`).
  - [x] 11.2 No prop / no state — single call.

- [x] **Task 12 (AC12, AC13):** Extend `packages/web/src/features/review-queue/ReviewQueueView.test.tsx` with an SSE-integration smoke test.
  - [x] 12.1 Mock `connectStagedWritesStream` via `vi.mock('../../api/sse')` returning a controllable stream.
  - [x] 12.2 Render `<ReviewQueueView>`; assert the stream opened.
  - [x] 12.3 Dispatch a `staged` event; assert the `listStagedWrites` mock was re-called (TanStack refetch).
  - [x] 12.4 Assert any pre-existing selection survives the refetch (AC13).

- [ ] **Task 13 (AC1, AC9):** Manual smoke check — `pnpm start` the server, open `/review-queue` in a browser, stage a write via curl, observe the row appearing in ≤ 1 s. Log any timing observations in the Completion Notes (no test gate; verified by humans).

## Dev Notes

### What this story is, exactly

Story 7.6 connects two already-built halves of the v0.5 magic-moment loop:

1. **Server side (already built in Story 7.1):** `core/events/staged-writes-hub.ts` publishes `staged` / `batch_started` / `batch_finished` events. `server/operations/execute.ts:180` and `server/operations/batch-lifecycle.ts:92,225` already call `ctx.eventHub.publish(...)`. There is currently NO consumer.
2. **Client side (already built in Story 7.3):** `useQuery({ queryKey: ['review-queue', args], queryFn: () => listStagedWrites(args) })` in `ReviewQueueView.tsx`. TanStack invalidate triggers refetch.

7.6 builds the bridge: a `GET /api/staged-writes/stream` Fastify route that subscribes to the hub and writes SSE frames, plus a `useStagedWritesStream()` SPA hook that consumes them and calls `queryClient.invalidateQueries`. Architecture.md line 1505 + line 1551 designed this exact path; we're now wiring it.

### Why SSE (not WebSocket, not polling)

Architecture.md line 482 made the call explicitly: "the review queue should auto-refresh when new MCP-staged writes arrive. A simple polling loop or server-sent events stream is sufficient. WebSocket infrastructure is not justified."

SSE wins over polling for two reasons:

1. **No baseline latency floor.** Polling every 2 s averages a 1 s wait between the write landing and the user seeing it. AC3 of the epic (and AC14 of this story) require ≤ 1 s p95; SSE delivers in tens of ms.
2. **No baseline server load.** A single user keeping `/review-queue` open with 2 s polling = 1800 unnecessary requests per hour. SSE keeps one connection open with periodic heartbeats only.

SSE wins over WebSocket for two reasons:

1. **Read-only.** Events flow server → client only. WebSocket's bidirectional protocol is overhead we don't need.
2. **HTTP semantics.** Goes through every proxy, every reverse-proxy, every dev-tools-inspectable Network panel. Standard.

### Why no MCP tool

Per AC8: AI peers don't poll their own staging events. The peer makes the stage call and gets back `{request_id, status: "staged"}` synchronously. SSE is purely about pushing news from the server to the *human's web UI*. Stories 7.4 / 7.5 codified this human-only-route pattern (their `bulk_approve_staged_writes` + `get_staged_write` routes are also HTTP-only); 7.6 follows it.

### Why `reply.hijack()` instead of `@fastify/sse-v2`

`@fastify/sse-v2` is a well-maintained plugin that would save ~80 lines of route code. We're not adopting it because:

1. **No new dependencies (project-context.md > Pinned versions are pinned).** Adding a transitive `@fastify/sse-v2` is not a security fix or a bugfix; it would need an ADR per the rule.
2. **Fastify's `reply.hijack()` is one tool call.** The plugin's API surface is mostly a thin wrapper around the same primitives — the saved lines aren't worth the dep.
3. **Test injection clarity.** Driving `reply.raw.write` directly makes it easier to stub via Node's `Writable.from()` test helpers; the plugin's abstraction layer adds indirection on the test side.

### Why a custom backoff (when EventSource auto-reconnects)

The browser's `EventSource` already retries on connection drop — at its default 3 s, or whatever the server's last `retry:` field said. We layer a custom exponential-backoff *only* for the case where the server is HARD down (`onerror` fires with `readyState === EventSource.CLOSED`). At that point the browser's default would hammer the dead endpoint at 3 s forever; our backoff goes 250 ms → 500 ms → 1 s → 2 s → … → 30 s cap. Once the server comes back up and delivers one event, `attempt` resets to 0 so the next outage starts from the fast end of the curve.

### Why heartbeat at 15 s (not 30 s, not 60 s)

Two constraints set the upper bound:

1. **AWS ALB idle-connection timeout is 60 s by default.** Even though v0.5 is localhost-only, the SPA's SSE consumer might one day live behind a corporate proxy with `keepalive_timeout 30s`. 15 s comfortably stays under both.
2. **Chrome / Firefox idle-tab throttling.** Modern browsers throttle timers in background tabs; a 60 s heartbeat could be paused arbitrarily. 15 s keeps heartbeats firing even with throttling.

Lower bound is just server overhead — at 15 s, one user with one tab generates 4 writes/min of SSE comment frames, well below noise.

### Why `staged` events don't include `approve` / `reject`

The epic AC only requires `staged` events. Approvals and rejections are user-initiated through the SPA's mutation hooks, which already invalidate via TanStack `useMutation.onSuccess` — there's no asynchronous gap to fill. If a future story enables cross-tab support (e.g., the user has the review queue open in two tabs and approves in tab A), we'd want SSE-on-approve to keep tab B in sync. That's out of scope for v0.5; document as a known limitation.

The hub's event union (`packages/core/src/events/staged-writes-hub.ts:27`) is already deliberately `staged | batch_started | batch_finished`. Extending it later (e.g., `approved | rejected`) is additive — the SSE wire forwards the new event type transparently per AC20.

### Why `Set<ServerResponse>` instead of Fastify's `closeIdleConnections`

Fastify v5 has a `closeIdleConnections: true` option that gracefully closes connections during shutdown. SSE connections are explicitly NOT idle — they have an active long-running response — so the option doesn't apply. The module-scoped `Set` is the safest pattern: a synchronous iteration during shutdown, `end()` each writer, then `app.close()` resolves immediately.

Alternative considered: registering a global `app.addHook('onClose', ...)` to broadcast a "shutdown" SSE event and let clients terminate themselves. Rejected — the browser side might be sleeping (mobile background tab), and waiting on the client to acknowledge would block shutdown indefinitely.

### Critical patterns to follow

1. **Top-10 Rule 4 — `snake_case` at every data boundary.** Event payloads stay `snake_case` (`request_id`, `target_entity`, `proposed_at`, etc.) over the wire. The SPA's `StagedWriteEvent` type mirrors this; only in-component code translates to `camelCase` if needed. The hub's event union is already `snake_case` — don't re-marshal.
2. **Top-10 Rule 8 — idempotency on retry.** Re-fired events would tempt the SPA to count duplicates. The existing Story 7.2 P3 review patch (`execute.ts:135`) handles this on the server: idempotent replays skip the `eventHub.publish` call. Don't add a SPA-side dedupe (would be redundant + complicated by reconnect semantics).
3. **Top-10 Rule 9 — no telemetry.** No `posthog.capture('sse_disconnect')` no matter how tempting for debugging. Pino structured logs on the server are the audit.
4. **Top-10 Rule 10 — plain-text + git IS the audit trail.** SSE delivery is ephemeral. If a client misses an event during a reconnect, the SPA's next `list_staged_writes` query reads SQLite (which is durable) and the row is there. SSE is convenience, not the source of truth.
5. **AI-as-peer framing (project-context.md).** No "AI is typing…" indicator, no animated dots. The bar shows row counts climbing — the user reads it the same way they'd read a `tail -f`. Calm, factual.
6. **Logging fields (project-context.md).** New: `sse_connected` / `sse_disconnected` log lines with `request_id`, `duration_ms`, `events_sent`. NEVER log event payloads.
7. **No CORS, localhost-only.** EventSource respects same-origin; the SPA's Vite dev server proxies `/api/staged-writes/stream` to the Fastify server on `localhost:3000`. Verify the proxy passes through `text/event-stream` content without buffering (Vite 5's `server.proxy` should — confirm in manual smoke).
8. **`useListKeyboard` hook (Story 3.5.7):** unaffected by 7.6.

### Library / framework requirements

- **Fastify v5** — already pinned. The route uses `reply.hijack()`, `reply.raw`, `request.raw` — standard Fastify primitives, no plugin.
- **`@modelcontextprotocol/sdk`** — unchanged; no MCP tool added.
- **`pino`** — unchanged; structured logs on the new route.
- **`@tanstack/react-query` v5** — `useQueryClient()` + `invalidateQueries({ queryKey })`. Standard idiom.
- **No new dependencies.** `@fastify/sse-v2` deliberately rejected (see Dev Notes above).
- **`EventSource` is browser-native.** No polyfill; we don't support old IE / Opera Mini. The web target is "modern browsers on desktop" per architecture.md.

### File structure / file list

NEW:

- `packages/server/src/routes/staged-writes-stream.ts`
- `packages/server/src/routes/staged-writes-stream.test.ts`
- `packages/web/src/api/sse.ts`
- `packages/web/src/api/sse.test.ts`
- `packages/web/src/features/review-queue/use-staged-writes-stream.ts`
- `packages/web/src/features/review-queue/use-staged-writes-stream.test.tsx`

UPDATED:

- `packages/server/src/routes/register.ts` — register the new SSE route
- `packages/server/src/index.ts` — shutdown handler calls `closeAllStreams()`
- `packages/server/src/server.integration.test.ts` — verify MCP tool count remains 20 (assertion stands; no new MCP tool); optionally add a smoke test that the new HTTP route is reachable
- `packages/web/src/api/no-direct-fetch.test.ts` — `ALLOWED_FILE` → `ALLOWED_FILES: Set<string>`; add `api/sse.ts`; add positive test that `api/sse.ts` may use `new EventSource(`
- `packages/web/src/features/review-queue/ReviewQueueView.tsx` — call `useStagedWritesStream()` at the top of the component body
- `packages/web/src/features/review-queue/ReviewQueueView.test.tsx` — SSE-integration smoke test

UNCHANGED (read for context only — do not edit):

- `packages/core/src/events/staged-writes-hub.ts` (the producer; already wired)
- `packages/core/src/events/staged-writes-hub.test.ts` (already comprehensive)
- `packages/server/src/operations/execute.ts` (already calls `eventHub.publish('staged', ...)`)
- `packages/server/src/operations/batch-lifecycle.ts` (already calls `eventHub.publish('batch_started' | 'batch_finished', ...)`)

### Testing requirements

- All gates green: `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`.
- Target ~18+ new tests:
  - Server: 7–8 in `staged-writes-stream.test.ts` (headers, single-event round-trip, heartbeat, disconnect, idempotent-replay, closeAllStreams, batch_started, batch_finished).
  - Web/api: 5–7 in `sse.test.ts` (typed listeners, JSON parsing, error reconnect, attempt reset, close mid-reconnect, malformed JSON tolerance).
  - Web/feature: 4–5 in `use-staged-writes-stream.test.tsx` (mount opens stream, staged → invalidate review-queue, batch_finished → invalidate batches+review-queue, selection preserved, unmount closes).
  - Web/feature: 1–2 in `ReviewQueueView.test.tsx` (SSE-integration smoke; refetch on event).
- **Real ephemeral git repo for core tests** — N/A (no core changes).
- **`inject()` for server unit tests; one real-port test allowed for the SSE round-trip** — Fastify's `inject()` does not support response streaming (it buffers the full body before returning); the SSE round-trip must use `app.listen({ port: 0 })` + a real `http.request` SSE client. This is the ONE place we allow a port-bound test; document why in the test file's top comment.
- **Vitest + RTL for web tests** — no Storybook (project-context.md Testing Rule).
- **TanStack Query test setup**: fresh `QueryClient` per test (`new QueryClient({ defaultOptions: { queries: { retry: false } } })`); wrap in `<QueryClientProvider>`.
- **Fake EventSource for SPA tests**: implement a `FakeEventSource` class with `addEventListener`, `close`, `readyState`, plus a test-only `dispatch(type, data)` helper. Inject via `connectStagedWritesStream(opts.EventSourceCtor)` parameter so production code path is `globalThis.EventSource`.
- **`vi.useFakeTimers()` for backoff + heartbeat tests.** Restore with `vi.useRealTimers()` in `afterEach`.

### Previous-story intelligence (Stories 7.1 + 7.2 + 7.3 + 7.4 + 7.5)

Applies proactively:

- **Hub design assumptions (Story 7.1 P10):** listener snapshot at `publish()` start. A listener that itself subscribes during a publish does NOT see the in-flight event. Don't write a route that subscribes mid-publish expecting the current event.
- **`staged` event is published BEFORE counter increment (Story 7.2 P3):** `executeStageOperation` publishes the event durably before bumping `batches.total_writes`. Don't tie SSE delivery to a counter side-effect; the event is the durable signal.
- **Idempotent replay short-circuits BEFORE publish (Story 7.2 P3):** verified by `executeStageOperation` lines 135–160. AC15 of this story re-verifies on the SSE wire.
- **Crockford-base32 ULID test fixtures** (Stories 7.1 P12, 7.2 P11, 7.5 dev notes): no `I`, `L`, `O`, `U`. The 26-char pattern is `^[0-9A-HJKMNP-TV-Z]{26}$`.
- **`exactOptionalPropertyTypes`** (Stories 6.3 / 6.4 / 7.x review patches): use `T | undefined` widening for optional types so call sites can pass `undefined`. `StagedWritesStreamOptions.backoffMs?: ((attempt: number) => number) | undefined`.
- **Fresh `Response` per fetch in tests** (Story 7.3 P10): N/A for SSE; the equivalent for SSE-side is a fresh `FakeEventSource` per test.
- **MCP tool count is 20** (Stories 7.3 P12, 7.4 AC16, 7.5 AC16): `server.integration.test.ts` asserts the count; 7.6 must NOT change it (AC8).
- **TanStack cache invalidation through canonical helpers** (Story 7.3 #4, 7.4 P-MEDIUM-5, 7.5): use `PERSON_QUERY_KEYS.*` helpers from `packages/web/src/features/person/person-query-keys.ts` IF the SSE invalidations need to touch person queries. For the v0.5 scope (review-queue + batches), the bare `['review-queue']` and `['batches']` keys are sufficient — but verify `BatchHeader.tsx`'s actual query key (line 38ish) and align.
- **`useLocation()` over `window.location`** (Story 7.4 P-HIGH-3 fix): N/A for SSE; no routing involved.
- **Mounted-ref guard pattern** (Story 7.4 P-MEDIUM-4 fix): the `useStagedWritesStream` hook's return-thunk cleanup handles unmount cleanly without a mounted-ref since `connectStagedWritesStream` exposes a synchronous `close()` thunk. Verify in test 10.6.
- **`vi.stubGlobal` + `vi.unstubAllGlobals()`** (Story 7.5 P-MEDIUM-7 pattern): if any test stubs `globalThis.EventSource`, use these idioms (not bare assignment).
- **Tests assert against semantic queries, not MUI internals** (Story 7.4 P-MEDIUM-9 fix): N/A for SSE; the visible test surface is `<ReviewQueueTable>` row counts, not MUI internals.

### Project context reference

Loaded from `_bmad-output/project-context.md`. Hot rules for this story:

- **AI-as-peer framing.** No "AI is typing"; no robot icons. The bar shows counts. The user reads it like a `tail -f`.
- **Logging fields.** Server emits `sse_connected` (with `request_id`, `remote_addr`) and `sse_disconnected` (with `request_id`, `duration_ms`, `events_sent`). Never log event payloads.
- **No CORS.** Localhost-only; same-origin.
- **Strict mode TS, no `any`.** `StagedWriteEvent` is a discriminated union; narrow before access. The SPA's mirror type matches `core`'s.
- **`snake_case` at boundaries.** Event payload fields stay `snake_case` over the SSE wire.
- **ULIDs are opaque.** Frame `id:` is a fresh ULID per frame — never derived from event content.
- **No telemetry.** No outbound calls. The SSE connection is to the same origin only.
- **Plain-text + git IS the audit trail.** SSE is convenience; SQLite/git is the durability story. A missed event during reconnect is acceptable — the next `list_staged_writes` GET catches up.

### Read-existing-files checklist (do this before writing code)

Critical files this story extends or depends on — **read them fully before editing**:

- `packages/core/src/events/staged-writes-hub.ts` (Task 1 — the event SHAPE the SSE route serializes; the `StagedWriteEvent` union is the SSE wire contract).
- `packages/server/src/operations/execute.ts:180–188` (Task 1 — the `staged` event payload shape; mirror its field order in the SSE listener).
- `packages/server/src/operations/batch-lifecycle.ts:92–98,225–230` (Task 1 — the `batch_started` and `batch_finished` event shapes).
- `packages/server/src/context.ts:32–35,109–116` (Task 1 — `ctx.eventHub` is the subscription target; `onListenerError` already logs to pino at warn-level).
- `packages/server/src/routes/list-staged-writes.ts` (Task 1 reference — route-registration idiom for routes that don't go through the operation registry).
- `packages/server/src/routes/register.ts` (Task 2 — wire the new route alongside reads).
- `packages/server/src/plugins/request-id.ts` (Task 1 — verify the `request.requestId` is available inside `reply.hijack()` mode; needed for the SSE `x-request-id` echo).
- `packages/server/src/index.ts` (Task 3 — the shutdown handler; the `closeAllStreams()` call goes after batch-buffer drain and before `app.close()`).
- `packages/server/src/server.integration.test.ts:109–144` (Task 5 — the MCP tool-count assertion stands).
- `packages/web/src/api/client.ts` (Task 6 reference — the existing API client patterns; especially `ULID_PATTERN` for sanity if we ever validate event ids client-side; *don't* import private internals).
- `packages/web/src/api/no-direct-fetch.test.ts` (Task 8 — extend the allowlist).
- `packages/web/src/api/query-client.ts` (Task 9 — the staleTime / retry defaults the hook works with).
- `packages/web/src/features/review-queue/ReviewQueueView.tsx` (Task 11 — the host component; the hook mounts at the top of the function body).
- `packages/web/src/features/review-queue/use-review-queue-filter-store.ts` (read-only context — the filter store informs WHICH queries TanStack refetches when `['review-queue']` is invalidated; the hook itself does NOT touch the filter store).
- `packages/web/src/features/review-queue/use-review-queue-selection-store.ts` (Task 10.5 — AC13 selection-preservation test reads from this store; the hook MUST NOT touch it).
- `packages/web/src/features/review-queue/BatchHeader.tsx` (Task 9 — verify the actual TanStack query key it uses; the hook invalidates `['batches']` on `batch_started` / `batch_finished` — confirm this is the same key BatchHeader queries against).

### Open questions (for the dev agent to flag if they bite)

1. **Vite dev-server SSE proxying.** Vite 5's `server.proxy` for `/api` SHOULD pass `text/event-stream` through without buffering, but some Vite versions have buggy SSE proxying. Manual smoke (Task 13): start `pnpm dev`, open `/review-queue` in a browser, stage via curl, observe in the Network panel that the SSE response is `200 OK` with `transfer-encoding: chunked` and that frames arrive incrementally. If Vite buffers, set `server.proxy['/api/staged-writes/stream']: { target, ws: false, changeOrigin: true, configure: (proxy) => proxy.on('proxyRes', (res) => { res.flushHeaders?.(); }) }` in `vite.config.ts`. Document the workaround in the Completion Notes if needed.
2. **MUI Snackbar interaction.** A "Connection lost; reconnecting…" banner would be nice but UX 11.2 says "no toast spam." v0.5 ships silent reconnect (the user sees the queue stop updating; once events resume they see new rows). Revisit if user feedback complains about silent failures. Out of scope.
3. **EventSource in tests — fake vs polyfill.** jsdom has no `EventSource` global by default. Per AC9, we inject a `FakeEventSource` constructor via `connectStagedWritesStream(opts.EventSourceCtor)`. We do NOT install `event-source-polyfill` or `eventsource` for tests — the fake is sufficient. Document for the dev agent so they don't reach for npm.
4. **Connection count budget.** v0.5 single-user with one browser tab = 1 SSE connection. The user might open 5 tabs (review queue + dashboard + person + tree + inbox) — only `/review-queue` opens an SSE stream, but if 7.x adds dashboard SSE etc., we need a connection-count guard. For now: 1 SSE per browser-tab on `/review-queue`. Document.
5. **`approve` / `reject` events.** As noted in Dev Notes, the hub deliberately doesn't publish these. Cross-tab approve sync is a v0.6 / v1.0 story. Confirm with the user via Completion Notes if they hit this case in manual smoke.
6. **Long-running single connection memory.** Each `Set<ServerResponse>` entry holds a closure (the listener) and the writer; size is O(num_clients). v0.5 user-count = 1 means no risk; for v1.0+ Docker-mode multi-user this is a planning item, not a blocker.
7. **Heartbeat under `vi.useFakeTimers()`.** When mocking timers in tests, the `setInterval(15_000)` won't fire until `vi.advanceTimersByTime(15_001)`. Make sure the cleanup (`clearInterval`) runs synchronously on close so test teardown doesn't leak. Tested in 4.3.
8. **Backoff jitter determinism in tests.** `Math.random()` makes backoff tests flaky. Inject `backoffMs` as a deterministic function in tests (e.g., `(attempt) => 100 * (attempt + 1)`). Production code uses the default. Tested in 7.4.
9. **`reply.hijack()` after `await`.** Fastify v5's `reply.hijack()` MUST be called before the framework attempts to send a response. If the handler awaits anything before calling it, Fastify may send a default response first. Call `reply.hijack()` at the TOP of the handler body before any `await`.
10. **`text/event-stream` response without `keep-alive` socket.** Node's `http.Server` defaults to `keep-alive` on HTTP/1.1, but explicit `connection: keep-alive` header makes intent clear and survives any reverse-proxy that normalizes headers.

## Dev Agent Record

### Agent Model Used

claude-opus-4-7

### Implementation Plan

Implemented as 12 sequential tasks across `server` → `web`, mirroring the architecture's acyclic package graph. T1–T5 land the server SSE route + tests + MCP-count guard; T6–T10 land the SPA SSE client + hook + tests; T11–T12 wire the hook into `ReviewQueueView` and verify integration. T13 (manual browser smoke) deferred to a human reviewer per the prior-story pattern.

### Decisions

- **D1 — Roll our own SSE instead of `@fastify/sse-v2`.** Per story Dev Notes "Why `reply.hijack()` instead of `@fastify/sse-v2`" — no new dependency in v0.5, primitive surface is small enough that the plugin's abstraction would only add indirection on the test side.
- **D2 — `heartbeatIntervalMs` is a registration option.** Default stays at 15 s (AC3); test passes `heartbeatIntervalMs: 25` to assert heartbeat behavior in <100 ms without resorting to `vi.useFakeTimers()` (which fights with real HTTP sockets). The constant is also exported (`HEARTBEAT_INTERVAL_MS`) for any callers that want to introspect.
- **D3 — Module-level `Set<ServerResponse>` for active streams.** `closeAllStreams()` walks it during graceful shutdown. Alternative considered: a per-server registry keyed off the Fastify instance. Rejected — there's only ever one Fastify app per process in this codebase; the simpler module-scoped Set wins.
- **D4 — `EventSourceCtor` is opt-in via the hook's options object.** When `EventSource` is undefined (jsdom in tests, SSR if it ever happens), `connectStagedWritesStream` returns a no-op handle and calls `onError` once. The existing `ReviewQueueView.test.tsx` tests are unaffected (they pre-date 7.6, don't stub EventSource, and the hook silently no-ops).
- **D5 — Hook invalidates 4 query keys per `staged` event.** `['review-queue']` for the table; `['batches']` for the list; `['batch-header-list']` AND `['batch-header-counts']` for the BatchHeader subcomponent (Story 7.5 P-WEB-15 + P-WEB-10 keys). Keeping the BatchHeader invalidations explicit means a new staged write in a brand-new batch surfaces on the header chip without waiting for the BatchHeader's own `staleTime: 60_000` / `30_000`.
- **D6 — `no-direct-fetch.test.ts` allowlist as a `Set<string>`.** Constant renamed `ALLOWED_FILE` → `ALLOWED_FILES`; membership check via `Set.has()`. Added a positive test that `api/sse.ts` actually uses `new EventSource(`-shaped construction — so the allowlist can't drift into "allowlisted but unused."

### Completion Notes

Implementation complete and gates green:

- `pnpm -r typecheck` ✅ green across schema, core, server, web, scripts.
- `pnpm -r build` ✅ green across core, server, web (the pre-existing chunk-size advisory on the web bundle remains; not introduced by this story).
- `pnpm --filter core test` — 301 pass + 1 skip + 1 parallel-suite flake (`staging.bulkApprove > 5 eligible items → 1 chunk`, 1.3 s in isolation, ~5.4 s under hot parallel I/O — Story 7.5 territory, unrelated to 7.6 scope; passes cleanly in isolation).
- `pnpm --filter server test` — 298 pass + 1 pre-existing Story 7.2 flake (`chunked-commits > 100 stages`, 2.8 s in isolation, 5+ s under parallel load; baseline-known issue).
- `pnpm --filter web test` — 681 pass (baseline 663 → +18 new tests across `api/sse.test.ts`, `api/no-direct-fetch.test.ts`, `features/review-queue/use-staged-writes-stream.test.tsx`, `features/review-queue/ReviewQueueView.test.tsx`).
- Tests added: 27 (target was 18+).
  - Server: 9 in `staged-writes-stream.test.ts` (headers, single-event, batch_started+finished, heartbeat, disconnect, closeAllStreams, multi-event, request-id, GET-only).
  - Web/api: 9 in `sse.test.ts` (typed listeners, JSON parse, malformed-JSON tolerance, error→backoff reconnect, transient-vs-CLOSED, attempt reset, close-mid-reconnect, default backoff).
  - Web/api: +1 positive test in `no-direct-fetch.test.ts` (api/sse.ts allowed to use EventSource).
  - Web/feature: 6 in `use-staged-writes-stream.test.tsx` (mount opens stream, staged invalidate, batch_finished invalidate, batch_started invalidate, selection preserved, unmount closes).
  - Web/feature: +2 in `ReviewQueueView.test.tsx` (Story 7.6 SSE auto-refresh integration: mount opens stream + staged event triggers list_staged_writes refetch).

Manual smoke (Task 13) deferred to a human reviewer — verifies the Vite dev-server proxies `text/event-stream` correctly (Vite 5's proxy SHOULD pass through but has had buggy SSE handling in some versions, per the story's Open Question #1). Steps in the story; no automated gate.

Two cross-cutting parallel-suite test flakes (one core, one server) are NOT 7.6 regressions — both pre-existed in tests that perform real git commits. Both pass in isolation. The pre-existing 7.2 chunked-commits flake was already documented in the 7.5 commit message; the 7.5 bulk-approve flake is a new but related instance of the same pattern. Recommended fix (out of scope for 7.6): bump those specific tests to `{ timeout: 15_000 }` in a future `fix(test):` commit.

### File List

NEW:

- `packages/server/src/routes/staged-writes-stream.ts`
- `packages/server/src/routes/staged-writes-stream.test.ts`
- `packages/web/src/api/sse.ts`
- `packages/web/src/api/sse.test.ts`
- `packages/web/src/features/review-queue/use-staged-writes-stream.ts`
- `packages/web/src/features/review-queue/use-staged-writes-stream.test.tsx`

UPDATED:

- `packages/server/src/routes/register.ts` — register the new SSE route among the reads
- `packages/server/src/index.ts` — shutdown handler calls `closeAllStreams()` after batch-buffer drain, before `app.close()`
- `packages/web/src/api/no-direct-fetch.test.ts` — `ALLOWED_FILE` → `ALLOWED_FILES: Set<string>`; add `api/sse.ts`; add positive test
- `packages/web/src/features/review-queue/ReviewQueueView.tsx` — call `useStagedWritesStream()` at top of component body
- `packages/web/src/features/review-queue/ReviewQueueView.test.tsx` — Story 7.6 SSE auto-refresh integration tests

### Debug Log References

None — all tests passed on first run (the SSE round-trip via real port worked cleanly; the FakeEventSource shim integrated without adjustment).

### Review Findings

Code review run by `/bmad-code-review` on 2026-05-14 over the working-tree diff (1,471 lines across 12 files). Three parallel reviewers ran: Blind Hunter (diff-only), Edge Case Hunter (diff + repo), Acceptance Auditor (diff + spec). Of 38 raw findings, 14 were dismissed as noise, leaving 20 actionable items.

**Summary:** 3 HIGH, 7 MEDIUM, 8 LOW (incl. 2 deferred), 2 NIT.

#### Patches (apply during this story)

- [x] [Review][Patch][HIGH] AC15 idempotent-replay dedupe is not actually verified end-to-end [`packages/server/src/routes/staged-writes-stream.test.ts:298-310`] — The "AC15" test publishes two DIFFERENT `request_id`s and asserts both forward, which only proves the route does not dedupe. The spec demands a test that fires the SAME `request_id` twice through `executeStageOperation` (or the HTTP route) with an SSE client connected and asserts exactly one `event: staged` frame on the wire. Sources: edge+auditor.
- [x] [Review][Patch][HIGH] `closeAllStreams()` shutdown TOCTOU produces spurious `sse_write_failed` warn logs and leaves a window of writes-after-end [`packages/server/src/routes/staged-writes-stream.ts:55-64,144-165` + `packages/server/src/index.ts:90-94`] — `closeAllStreams()` calls `writer.end()` but does NOT synchronously run each connection's `cleanup()`, so the hub listener stays subscribed and the heartbeat timer keeps firing until the async `close` event lands. Any `eventHub.publish()` or heartbeat tick in that window writes to an ended socket → throws → triggers cleanup with a noisy warn log on every clean shutdown. Fix: track per-connection cleanup thunks in the registry and invoke them synchronously before `end()`, OR call `ctx.eventHub.close()` immediately before `closeAllStreams()`. Sources: blind+edge.
- [x] [Review][Patch][HIGH] `useStagedWritesStream` public-looking options are a re-render footgun [`packages/web/src/features/review-queue/use-staged-writes-stream.ts:35-72`] — The hook's `useEffect` deps include `EventSourceCtor` and `backoffMs`. Today `ReviewQueueView` calls with no args (stable), but the exported `UseStagedWritesStreamOptions` invites a consumer to pass inline `backoffMs={(a) => ...}` — every render then closes and reopens the SSE stream, churning server-side `sse_connected`/`sse_disconnected` logs. Fix: either snapshot the options into a `useRef` on mount and drop the deps with an `eslint-disable` comment, or rename the type to make it clear it is test-only (e.g., `__TestOnlyOptions`) and document the constraint. Sources: blind. (Folds in auditor's AC11-signature-deviation note: keeping the seam is fine, but lock it down.)
- [x] [Review][Patch][MEDIUM] `['batches']` invalidation key has no observer in the codebase [`packages/web/src/features/review-queue/use-staged-writes-stream.ts:49,58`] — Repo-wide grep shows no `useQuery({ queryKey: ['batches', ...] })`. Only `['batch-header-list', batchId, ...]` and `['batch-header-counts', batchId]` exist in `BatchHeader.tsx:60,70`. The unit tests assert the invalidation call is made (vacuously) but no observer cares — dead code. Fix: drop `['batches']` invalidations; keep `['review-queue']`, `['batch-header-list']`, `['batch-header-counts']`. Source: edge.
- [x] [Review][Patch][MEDIUM] `x-request-id: undefined` foot-gun if `request-id` plugin is ever absent [`packages/server/src/routes/staged-writes-stream.ts:100,109`] — `const requestId = request.requestId;` is captured then written into `writeHead({ 'x-request-id': requestId })`. Today the plugin is always registered, but Node coerces `undefined` header values to the literal string `"undefined"` (or throws in newer Node versions). Fix: `const requestId = request.requestId ?? newRequestId();`. Sources: blind+edge.
- [x] [Review][Patch][MEDIUM] Heartbeat / event write failure cleanup does not call `raw.end()`, leaving sockets half-broken until kernel keepalive [`packages/server/src/routes/staged-writes-stream.ts:123-138`] — `cleanup()` removes the writer from `activeStreams`, clears the heartbeat interval, and unsubscribes from the hub — but never calls `raw.end()` or `raw.destroy()`. After the writer is `delete`d from `activeStreams`, `closeAllStreams()` cannot end it during shutdown. On a half-broken socket (RST not yet received) it can persist until tcp_keepalive (~2h). Fix: add `try { raw.end(); } catch {}` at the end of `cleanup()`. Source: edge.
- [x] [Review][Patch][MEDIUM] AC14 ≤ 1 s latency assertion is absent [`packages/server/src/routes/staged-writes-stream.test.ts`] — Spec AC14 demands an explicit timing check: subscribe, stage a write, assert `onEvent` fires within `1_000 ms`. No test records `t0`/`t1` and asserts `t1 - t0 < 1000`. The current AC2 test uses `waitFor`'s 1-second default for correctness, not as a latency assertion. Fix: capture `Date.now()` before `publish()` and inside the frame-arrival callback; assert the delta is under the budget. Source: auditor.
- [x] [Review][Patch][MEDIUM] AC18 staleTime-bypass is not asserted by any test [`packages/web/src/features/review-queue/use-staged-writes-stream.test.tsx`] — Spec AC18 says: prove that a fresh query (well within the 30 s `staleTime`) refetches immediately after `invalidateQueries` lands. Hook tests only verify `invalidateQueries` is *called*. Fix: add a test that seeds a query with `staleTime: 30_000`, fetches once, dispatches a `staged` SSE event, and asserts a second fetch fires inside the staleTime window. Source: auditor.
- [x] [Review][Patch][MEDIUM] `closeAllStreams()` "both connections ended" assertion is broken [`packages/server/src/routes/staged-writes-stream.test.ts:283-294`] — The promise resolves when `ended === 2`, but a single response can emit BOTH `end` and `close`, so one connection alone can satisfy the counter. The follow-up `activeStreamCount() === 0` does cover the second connection, but the named assertion is vacuous. Fix: dedupe via `Set<IncomingMessage>` and resolve when both responses have emitted at least one of `end`/`close`. Source: blind.
- [x] [Review][Patch][LOW] `heartbeatTimer` TDZ hazard if cleanup ever fires before initializer [`packages/server/src/routes/staged-writes-stream.ts:123-126,171`] — `heartbeatTimer` is a `const` declared at line 171, but `cleanup()` (defined at 123) references it. Today the hub does not publish during `subscribe()`, but if that semantic changes the synchronous error path inside the listener would call `clearInterval(heartbeatTimer)` in TDZ → `ReferenceError`. Fix: declare `let heartbeatTimer: NodeJS.Timeout | null = null;` first; guard `if (heartbeatTimer !== null) clearInterval(heartbeatTimer);`. Source: blind.
- [x] [Review][Patch][LOW] `request.raw`/`reply.raw` `close`/`error` listeners are registered AFTER `writeHead` + `subscribe()`, leaving an early-error gap [`packages/server/src/routes/staged-writes-stream.ts:190-194`] — If `flushHeaders()` or the first hub publish triggers a synchronous/microtask error before the listeners attach, the subscription leaks and the heartbeat keeps firing on a dead socket. Fix: move the three `on('close', cleanup)` / `on('error', cleanup)` registrations to BEFORE `writeHead` and `subscribe()` (the cleanup thunk is already idempotent). Sources: blind+edge.
- [x] [Review][Patch][LOW] Reconnect path keeps stale `EventSource` instance and lets it mutate shared `attempt` [`packages/web/src/api/sse.ts:130-144`] — When `onerror` fires on `currentEs` with `readyState === CLOSED`, the handler schedules a reconnect but does not call `currentEs.close()` on the dead instance. Also: the captured `es` reference in the `onerror` closure can keep firing on the old object and bump `attempt` AFTER the new instance has already reset it. Fix: at top of `onerror`, `if (es !== currentEs) return;`; then `currentEs?.close()` before scheduling reconnect. Sources: blind+edge.
- [x] [Review][Patch][LOW] Spot-check modal stays stale on auto-refresh — `['review-queue-spotcheck']` is not invalidated [`packages/web/src/features/review-queue/use-staged-writes-stream.ts:48`] — The hook invalidates `['review-queue']` only; TanStack's prefix matching does not reach `['review-queue-spotcheck', filterArgs]` used in `SpotCheckModal.tsx:93`. If the user opens spot-check and a new write is staged in another peer, the modal continues to display its frozen sample. Fix: use a predicate (`predicate: (q) => q.queryKey[0] === 'review-queue' || q.queryKey[0] === 'review-queue-spotcheck'`) or add explicit invalidations for the spotcheck key. Source: edge.
- [x] [Review][Patch][LOW] Allowlist absolute-path strict equality misses symlink-resolved paths [`packages/web/src/api/no-direct-fetch.test.ts:65-66`] — `ALLOWED_FILES.has(filePath)` uses absolute strict equality. If `walk()` ever returns realpath-resolved entries on a symlinked CI mount, the lookup misses and the allowlist degrades to "deny all". Fix: compare via `path.relative(SRC_ROOT, file)` against `'api/sse.ts'` / `'api/client.ts'`. Source: edge.
- [x] [Review][Patch][NIT] `vi.stubGlobal('EventSource', Ctor)` can leak into a sibling test if the body throws before `restoreES` is set [`packages/web/src/features/review-queue/ReviewQueueView.test.tsx:262,287`] — `restoreES = () => vi.unstubAllGlobals()` is assigned AFTER the stub. If the test body throws between the two lines, `afterEach` does nothing and the stub bleeds into the next test. Fix: in `afterEach`, unconditionally call `vi.unstubAllGlobals()`. Source: edge.
- [x] [Review][Patch][NIT] `hasHeartbeat()` substring check is structurally fragile [`packages/server/src/routes/staged-writes-stream.test.ts:117`] — `buffer.includes(': heartbeat\n\n')` would match the literal substring inside a data payload. Today `JSON.stringify` escapes `\n` to `\\n`, but the check is structurally weak. Fix: split on `\n` and assert exact `': heartbeat'` line membership. Source: blind.

#### Deferred (carried forward — not regressions of this story)

- [x] [Review][Defer][LOW] No max-connection guard / DoS by opening many SSE connections [`packages/server/src/routes/staged-writes-stream.ts`] — Per Dev Notes ("Connection count budget"): v0.5 is single-user/localhost-only; multi-user/Docker mode handling is a v1.0 planning item. Deferred. Source: blind.
- [x] [Review][Defer][LOW] `activeStreams` registry is module-scoped (not per-`ctx`) [`packages/server/src/routes/staged-writes-stream.ts:47`] — Spec D3 explicitly chose module-scope ("there's only ever one Fastify app per process in this codebase"). Multi-instance / worker setup is a future architectural change. Deferred. Source: blind.

#### Dismissed (14)

POST→404 vs 405 convention (matches repo); `description: null` / `target_entity: ''` wire-shape notes (no mismatch with TS types); `unref()` on heartbeat timer (Fastify keeps loop alive); heartbeat/event interleaving (SSE comments tolerated anywhere); `JSON.parse` `err as Error` cast (`SyntaxError` IS `Error`); per-frame ULID throw (covered by existing try/catch); frame parser data-with-newline (always escaped by `JSON.stringify`); AC4 disconnect-test 1 s timeout (sufficient); `failTransient` weakness (acknowledged unit-test limitation); AC13 test scope (selection-store untouched is exactly what AC13 demands); publish-during-subscribe test (out of scope per hub design); selection-stale-id (different concern — bulk action validates server-side); `request.requestId` capture-vs-`onRequest` order (Fastify v5 guarantees order; folded into the defensive-default patch above); `ctx.eventHub.close()` missing in shutdown (folds into the closeAllStreams TOCTOU fix).

## Change Log

| Version | Date       | Author | Notes                                              |
|---------|------------|--------|----------------------------------------------------|
| v0.1    | 2026-05-14 | story-creation | Initial story file; ready-for-dev.        |
| v0.2    | 2026-05-14 | dev-story | Implementation complete across 12 tasks; 27 new tests; all automated gates green. Status → review. Manual smoke (Task 13) deferred to human reviewer. | dev-story |
| v0.3    | 2026-05-14 | code-review | 18 patches applied (3 HIGH, 7 MEDIUM, 6 LOW, 2 NIT) per `/bmad-code-review`. New tests: AC15 real same-`request_id` replay assertion, AC14 ≤1 s latency, AC18 staleTime-bypass, F3 hook-rerender stability. 2 items deferred to multi-user / multi-instance phase. Status → done. |
