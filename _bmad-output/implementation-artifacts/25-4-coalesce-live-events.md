# Story 25.4: Coalesce live events (fewer UI refetches per AI batch)

Status: done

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
- **Why in the web client, not on the server:** the refetches happen in the client, and the client also owns the change notice. `LiveChangeNotice` recognises the user's own writes by each event's `request_id` (`isOwnWrite`, with a time-window fallback for human actors). A naive server merge would lose that.
  - *(Corrected in code review: a server merge that kept every `request_id`, or that merged only agent events, would also work; client-side coalescing is a choice, not a necessity.)*
  - This deviates from the epic text ("on the server"); the intent, far fewer refetches per batch, is the same.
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

### Review Findings

<!-- Code review 2026-12-24 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 0 decision-needed, 12 patch, 0 defer, 1 dismissed. -->

- [x] [Review][Patch] A fetch that started before the last write can join the final flush (`cancelRefetch: false`) and leave pre-change data on screen with no later refresh. Fix: filters whose queries are still fetching at flush time are carried into one more flush after the in-flight fetch; add a test with slow (1.5 s) requests asserting a fetch starts after the last event [LiveUpdatesProvider.tsx]
- [x] [Review][Patch] One bad event, or a helper calling a client method the stand-in lacks, drops the whole batch (up to 1 s of events). Fix: try/catch per event when collecting and around the flush; helpers typed `Pick<QueryClient, 'invalidateQueries'>`, so a new method fails to compile instead of failing at runtime [live-invalidation.ts, *-query-keys.ts]
- [x] [Review][Patch] Dedupe by `JSON.stringify(filters)` merges filters that differ only by a `predicate` function, and keeps equivalent filters written differently. Fix: a canonical key (queryKey, exact, type, refetchType); filters with function values are never deduped [live-invalidation.ts]
- [x] [Review][Patch] The throttle uses `Date.now()` (a backwards clock jump stalls live updates for that long), and props aren't validated (`Infinity`/`NaN` turn throttling off). Fix: `performance.now()`, finite and clamped windows [LiveUpdatesProvider.tsx]
- [x] [Review][Patch] The interval is enforced even after a short quiet gap (the first flush comes 700 ms after a 300 ms gap, not 250 ms). Fix: define a quiet period (no event for ≥ `maxFlushIntervalMs`), after which the first flush comes `coalesceMs` after the first event; test both cases [LiveUpdatesProvider.tsx]
- [x] [Review][Patch] Effect re-run or unmount drops pending events. Fix: the cleanup flushes pending events synchronously; window values are read from refs, so prop changes don't re-run the effect [LiveUpdatesProvider.tsx]
- [x] [Review][Patch] Follower robustness: CRLF / `event:changed` parsing; `res.ok` and a null body checked, with SSE errors and early closes recorded in the stats; a per-request timeout; a stop flag so late events start no rounds after return; wait for the SSE connection before the scenario writes [scripts/perf/scenarios.ts, baseline.ts]
- [x] [Review][Patch] Follower fidelity: the old policy aborted rounds in the same tick (no server load) and refetched every URL for every event; the new policy restarted URLs still in flight. Fix: model which page requests each event invalidates (from the event JSON); old aborts only the requests whose real queries pass `signal`; new reuses in-flight requests and follows up after them; report requests that reached the server separately from aborted ones [scripts/perf/scenarios.ts]
- [x] [Review][Patch] The follower's 1.3 s tail is counted in the scenario duration and server stats; unknown `--follower` values silently mean off, and the policy isn't recorded in settings. Fix: take the duration and stats before awaiting the follower; reject unknown values; record the policy in `settings` [baseline.ts, report.ts]
- [x] [Review][Patch] Test gaps and weaknesses:
  - the stale in-flight fetch case (covered by the first patch);
  - exact flush times (250 / 1250 / 2250 / 3250 ms);
  - the quiet-period reset;
  - unmount flushes pending events;
  - a predicate filter is not merged;
  - the measurement asserts a fetch after the last event (not just ≥ 1);
  - a tighter dedupe bound;
  - the test file renamed to `LiveUpdatesProvider.coalescing.test.tsx`;
  - the real surname fixture replaced with a synthetic one;
  - the stdout write removed (numbers recorded in the story instead).

  [web/src/live/*.test.tsx]
- [x] [Review][Patch] The old-vs-new numbers have no evidence (the old run was deleted) and come from runs with different idle settings; the read-latency gain is within run-to-run noise. Fix: re-run both policies with identical settings, keep both runs in the repo, and claim only what clears the noise (state the noise level) [perf reports]
- [x] [Review][Patch] Story wording: the client-vs-server justification is overstated (agent events are never "own writes"; a server merge that kept `request_id` arrays would work); dedupe is per filter, not per key; T1 shape. Fix: correct the story context and the Completion Notes [story file]
- [x] [Review][Dismiss] The stand-in drops the options argument of the helpers' `invalidateQueries` calls — no helper passes options (checked all four).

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
- **AC 1–3:** implemented and tested.
  - One invalidation per **filter** per flush, with canonical keys. Filters that hold a function are never merged; equivalent prefix filters remain, harmless with `cancelRefetch: false`.
  - **Carry-over:** a query mid-fetch at a flush is refreshed once more after that request settles (at most 5 rounds). This closes the stale-in-flight gap found in review; the test fails without it.
  - Monotonic clock; clamped windows; quiet-period reset (no event for ≥ 1 s → first flush at 250 ms).
  - Windows are read from refs; a flush runs on unmount; per-event and per-invalidation error isolation.
  - Rule helpers are typed `Pick<QueryClient, 'invalidateQueries'>`.
- **AC 4 (unit test):** 200 entity events, open person page. Refetches per query (backlinks, quality, search) 200–208 → **4**. A fetch starts after the last event (asserted). Exact flush times are asserted (250, 1250, 2250, 3250 ms).
- **AC 5 (harness):** four runs with identical settings (old, new, old, new), all kept in `perf/25-4-follower/` (see its README). With a faithful follower model, **the person page shows no refetch storm in the stage-then-bulk-approve workload under either policy**: staging events carry no entities, and both policies send ~17 requests. Read latency and loop delay show no difference beyond run-to-run noise (~25 ms in person p95 for the same policy).
  - **The first report's "1,020 → 50 requests" was an artifact of an unfaithful model and is withdrawn.** That report was removed.
  - 25.4 matters where each write touches entities (agents approving one at a time, direct writes) and for the review queue during staging. The latter is not modelled.
- **AC 6:** S1/S2 0 timeouts and errors; `uncommitted_after` 0; full suite **2889 passed / 3 skipped**; typecheck exit 0; ESLint clean on touched files. No server or API change beyond the harness.
- **Not done:** a real-browser check (DevTools network panel) is left to the owner.
- **Epic 25:**
  - The original symptom (two concurrent agents → timeouts) is fixed.
  - Still open: S1 loop-delay p99 ~57–61 ms (NFR30 50 ms not met), which comes from the write work itself; Story 25.6 (bulk approval ≤ 3 s).

### File List

New:
- `packages/web/src/live/LiveUpdatesProvider.coalescing.test.tsx` (the first version was named `coalescing.test.tsx`)
- `scripts/perf/follower.test.ts`
- `_bmad-output/implementation-artifacts/perf/25-4-follower/` (README plus four runs)

Modified:
- `packages/web/src/live/LiveUpdatesProvider.tsx`
- `packages/web/src/live/live-invalidation.ts`
- `packages/web/src/features/{person,source,artifact,place}/*-query-keys.ts` (helper parameter type)
- `scripts/perf/scenarios.ts`
- `scripts/perf/baseline.ts`
- `scripts/perf/report.ts`
- `_bmad-output/implementation-artifacts/25-4-coalesce-live-events.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)

Removed:
- `_bmad-output/implementation-artifacts/perf/25-4-after-2026-12-24T00-07-29-921Z.*` (unfaithful follower model)

## Change Log

- 2026-12-24: Story 25.4 implemented. The web client invalidates each query once per flush (no restarts) and throttles to ≤ 1 flush/s during bursts. Measured: page refetches during a 200-event batch 200 → 4 per query; harness follower requests 1,020 → 50. Status → review.
- 2026-12-24: Code review: 12 patches (stale in-flight carry-over, robustness, quiet period, faithful and robust follower, evidence re-run). Measurement corrected: no person-page refetch storm in the stage-then-bulk-approve workload; the earlier request numbers are withdrawn. Status → done.
