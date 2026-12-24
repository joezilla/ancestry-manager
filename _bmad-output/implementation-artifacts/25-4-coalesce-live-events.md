# Story 25.4: Coalesce live events (fewer UI refetches per AI batch)

Status: ready-for-dev

<!-- Created 2026-12-23 by bmad-create-story. Epic 25 (rescoped 2026-12-23, moved up). Sprint plan S1. -->

## Story

As the owner of the archive, with a person page open while an AI agent writes in bulk,
I want the page to refresh a few times during the batch instead of once per write,
so that the browser and the server aren't flooded with refetches, and pages stay responsive during AI batches (the "pages hang" part of the original report).

## Context

- **The server** publishes one `changed` event per committed write (`server/src/live-events.ts`): 204 for a 200-write batch with approval (25.1–25.3 reports).
- **The web app** (`web/src/live/LiveUpdatesProvider.tsx`, Story 21.3) collects events for 250 ms, then calls `invalidateForChange` **once per event** in the batch (`web/src/live/live-invalidation.ts`). Each call invalidates ~15–25 query prefixes:
  - entity, quality, person queries, tree, backlinks ×4, lists ×4, search, recent edits, categories;
  - review queue ×4 plus one per staged write.
- `invalidateQueries` refetches active queries and, by default, **cancels and restarts** a refetch that is already in flight. So a batch of 12 events restarts each on-screen query up to 12 times, and the server still does the work for aborted requests.
- During S1 (200 writes in ~4 s) that is ~16 refresh rounds, each restarted many times.
- **Why not merge on the server:** `LiveChangeNotice` hides the user's own writes by matching each event's `request_id` (`isOwnWrite`). A merged server event would lose that and show "Someone updated…" for the user's own edits. Coalescing belongs where both the refetches and the notice live: in the web app. (This deviates from the epic text, which said "on the server"; the intent, far fewer refetches per batch, is the same.)
- The perf harness has no browser, so its readers don't react to live events. An optional "page follower" makes the refetch amplification measurable on the server.

## Acceptance Criteria

1. **One invalidation per query key per flush.** The provider merges a flush's events into one set of query keys: the union of what `invalidateForChange` would invalidate for each event, deduplicated. Each key is invalidated **once**, with `cancelRefetch: false`, so an in-flight fetch is reused, not restarted. The keys and their mapping are unchanged (same `live-invalidation` rules).
2. **Throttle during bursts.**
   - The first flush still happens 250 ms after the first event of a quiet period.
   - While events keep arriving, flushes happen **at most once per 1000 ms**.
   - A final flush always follows the last event (no event left unapplied).
   - Window lengths are props (`coalesceMs`, `maxFlushIntervalMs`) for tests.
3. **Subscribers are unchanged.** `LiveChangeNotice`, the review-queue stream and any `subscribe` listener still receive **every** event immediately, unbatched, with its own `request_id`. The reconnect behaviour (refetch everything active) is unchanged.
4. **Measured in the web app.** A web test with a person page's active queries (entity, backlinks, gallery, quality, search) feeds a burst of 200 `changed` events at ~15 ms intervals (fake timers) and counts actual fetches per query.
   - Old behaviour (kept as a reference function in the test): one invalidation per event per 250 ms window.
   - New behaviour: **≤ 5 fetches per query** for the 3 s burst, with no event left unapplied (the final state is refreshed).
   - The test reports both numbers.
5. **Measured on the server (harness).**
   - `perf:baseline` gains `--follower off|old|new` (default `off`, so existing comparisons stay valid).
   - When on, the harness subscribes to `/api/events` and, like an open person page, refetches a fixed set of person-page requests:
     - `old`: per event in a 250 ms window, aborting the previous round;
     - `new`: once per flush with the AC 2 throttle.
   - The report adds follower request counts and their effect on read p95 and loop delay in S1 and S2.
   - Run S1/S2 with `old` and with `new` and compare.
6. **No regressions.**
   - The existing live tests stay green (adjust only timing-dependent expectations, and say which).
   - Full suite, typecheck and lint pass.
   - No server or API change apart from the harness.

## Tasks / Subtasks

- [ ] **T1 — Key collection** (AC 1): refactor `invalidateForChange` into `collectInvalidationKeys(event): unknown[][]` (pure) plus a thin wrapper. The per-feature helpers (`invalidatePersonQueries` etc.) must also expose their keys: add a `…QueryKeys(id)` export next to each helper, or a collecting adapter. Keep the old function for any other caller.
- [ ] **T2 — Provider** (AC 1–3): merge keys per flush (dedupe by `JSON.stringify(key)`), `invalidateQueries({ queryKey }, { cancelRefetch: false })`, leading delay of 250 ms plus a max interval of 1000 ms, trailing flush; subscribers unchanged.
- [ ] **T3 — Web measurement test** (AC 4): old vs new fetch counts for a 200-event burst; assert new ≤ 5 per query; include a final-refresh assertion.
- [ ] **T4 — Harness follower** (AC 5): `scripts/perf/scenarios.ts` adds an SSE client for `/api/events` (fetch-stream parsing; no new dependency) and the `old`/`new` policies; `baseline.ts` adds the `--follower` flag and reports follower counts.
- [ ] **T5 — Measure** (AC 5): S1/S2 with `--follower old` and `--follower new` (short idle phase); keep the `new` run as `perf/25-4-after-*`, with the old/new comparison in its Findings.
- [ ] **T6 — Verify** (AC 6).

## Dev Notes

- **Files:**
  - `web/src/live/LiveUpdatesProvider.tsx`, `web/src/live/live-invalidation.ts` (+ tests);
  - `web/src/features/{person,source,artifact,place}/*-query-keys.ts` (key exports);
  - `scripts/perf/{scenarios,baseline,report}.ts`.
- **TanStack Query v5:** `invalidateQueries(filters, options)`; with `{ cancelRefetch: false }`, an already running fetch is reused. Only `type: 'active'` queries refetch (that is the default refetchType).
- **SSE wire format:** `event: <type>\ndata: <json>\nid: …\n\n`, with heartbeat comments (`server/src/routes/staged-writes-stream.ts`). The endpoint is `/api/events`.
- **Don't** change the server event shape or the `subscribe` API.

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).

### File List
