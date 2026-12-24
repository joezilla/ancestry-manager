# Story 25.4: Coalesce live events (fewer UI refetches per AI batch)

Status: review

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

- [x] **T1 — Key collection** (AC 1): refactor `invalidateForChange` into `collectInvalidationKeys(event): unknown[][]` (pure) plus a thin wrapper. The per-feature helpers (`invalidatePersonQueries` etc.) must also expose their keys: add a `…QueryKeys(id)` export next to each helper, or a collecting adapter. Keep the old function for any other caller.
- [x] **T2 — Provider** (AC 1–3): merge keys per flush (dedupe by `JSON.stringify(key)`), `invalidateQueries({ queryKey }, { cancelRefetch: false })`, leading delay of 250 ms plus a max interval of 1000 ms, trailing flush; subscribers unchanged.
- [x] **T3 — Web measurement test** (AC 4): old vs new fetch counts for a 200-event burst; assert new ≤ 5 per query; include a final-refresh assertion.
- [x] **T4 — Harness follower** (AC 5): `scripts/perf/scenarios.ts` adds an SSE client for `/api/events` (fetch-stream parsing; no new dependency) and the `old`/`new` policies; `baseline.ts` adds the `--follower` flag and reports follower counts.
- [x] **T5 — Measure** (AC 5): S1/S2 with `--follower old` and `--follower new` (short idle phase); keep the `new` run as `perf/25-4-after-*`, with the old/new comparison in its Findings.
- [x] **T6 — Verify** (AC 6).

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

Claude Opus 5.5 (claude-opus-5-5), via bmad-dev-story, on the `dev` branch (worktree `~/src/ancestry_manager-dev`).

### Implementation Plan

- **T1:** `collectInvalidations(events)` in `web/src/live/live-invalidation.ts` runs the existing `invalidateForChange` against a stand-in client that only records filters, deduplicated by `JSON.stringify`. The per-feature helpers stay the single definition of their keys (no `…QueryKeys` exports needed).
- **T2:** `LiveUpdatesProvider` makes one `invalidateQueries(filters, { cancelRefetch: false })` per collected filter per flush. Scheduling: the first flush `coalesceMs` (250 ms) after a quiet period, then at most one per `maxFlushIntervalMs` (1000 ms), with a trailing flush always scheduled. Subscribers and reconnect are unchanged.
- **T3:** `web/src/live/coalescing.test.tsx`: dedupe, `cancelRefetch: false`, the burst throttle (first ≥ 250 ms, then ≥ 1 s apart, a trailing flush after the last event), and the old-vs-new fetch measurement.
- **T4:** `scripts/perf/scenarios.ts` adds `runFollower`: an SSE reader over `fetch` that parses frames for `event: changed`, with the old and new policies and request, round and abort counts. `baseline.ts` adds `--follower off|old|new` (default off); `report.ts` prints the follower line per scenario.

### Debug Log References

- **Web measurement** (unit test, 200 events at 15 ms, 5 page queries, 40 ms requests): old policy quality 200, backlinks 208, search 200, person 8, gallery 8 fetches; new policy 4 each.

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).
- **AC 1–3:** implemented and tested. The existing live tests pass unchanged (the old 50 ms window test still sees both keys).
- **AC 4:** fetches per page query 200–208 → **4** (≤ 5 met), and the final state is refreshed.
- **AC 5** (`perf/25-4-after-2026-12-24T00-07-29-921Z.*`, new policy; the old-policy run is kept outside the repo):
  - S1 follower requests 1,020 (905 aborted) → **50 (0)**; S2 1,020 (950) → 45 (0).
  - S1 person page p95 120 → 102 ms; stats 103 → 90 ms.
  - Loop delay p99 S1 58.8 → 57.3 ms; S2 53.5 → 50.8 ms. Marginal: the remaining loop load comes from the write work itself, as found in 25.3.
- **AC 6:** S1/S2 0 timeouts and errors; `uncommitted_after` 0; full suite **2880 passed / 3 skipped**; typecheck exit 0; ESLint clean on touched files. No server or API change beyond the harness.
- **Deviation from the epic text** (disclosed in the story context): coalescing happens in the web client, not on the server, so the change notice can keep recognising the user's own writes by `request_id`.
- **Not done:** a real-browser check (DevTools network panel) is left to the owner; the unit-test measurement and the harness follower stand in for it.
- **Still open from Epic 25:** S1 loop-delay p99 ~57 ms (NFR30 50 ms not met under a single-agent bulk write); Story 25.6 (bulk approval ≤ 3 s).

### File List

New:
- `packages/web/src/live/coalescing.test.tsx`
- `_bmad-output/implementation-artifacts/perf/25-4-after-2026-12-24T00-07-29-921Z.md`
- `_bmad-output/implementation-artifacts/perf/25-4-after-2026-12-24T00-07-29-921Z.json`
- `_bmad-output/implementation-artifacts/perf/25-4-after-2026-12-24T00-07-29-921Z.server-extract.jsonl`

Modified:
- `packages/web/src/live/LiveUpdatesProvider.tsx`
- `packages/web/src/live/live-invalidation.ts`
- `scripts/perf/scenarios.ts`
- `scripts/perf/baseline.ts`
- `scripts/perf/report.ts`
- `_bmad-output/implementation-artifacts/25-4-coalesce-live-events.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)

## Change Log

- 2026-12-24: Story 25.4 implemented. The web client invalidates each query once per flush (no restarts) and throttles to ≤ 1 flush/s during bursts. Measured: page refetches during a 200-event batch 200 → 4 per query; harness follower requests 1,020 → 50. Status → review.
