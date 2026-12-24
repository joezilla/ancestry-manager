# Story 25.4 — page-follower measurement (after code review)

Four `perf:baseline` runs with **identical settings** (10 s idle, 200 writes, 4 readers, default server settings), alternating the page-follower policy: old, new, old, new. All four runs (`.md`, `.json`, `.server-extract.jsonl`) are in this folder. The follower stands in for an open person page in the web app. It refreshes the page's five requests (detail, backlinks, gallery, quality, search) exactly when the web client's invalidation rules would:
- **old:** per event; a refresh aborts the previous request only for queries that pass `signal`.
- **new:** per flush; a request in flight is reused and refreshed after it settles.

| Run | Policy | S1 events → rounds | S1 requests (answered) | S1 person p95 | S1 stats / quality p95 | S1 loop p99 | S2 loop p99 |
|---|---|---|---|---|---|---|---|
| 1 | old | 204 → 204 | 17 (17) | 119.7 ms | 87.9 / 88.8 ms | 58.6 ms | 50.6 ms |
| 2 | new | 204 → 11 | 17 (17) | 114.9 ms | 87.5 / 91.7 ms | 57.2 ms | 56.6 ms |
| 3 | old | 204 → 204 | 17 (17) | 94.5 ms | 85.9 / 93.2 ms | 59.5 ms | 47.2 ms |
| 4 | new | 204 → 11 | 17 (17) | 91.7 ms | 90.2 / 100.5 ms | 60.7 ms | 52.0 ms |

All runs: 0 MCP timeouts or errors, `uncommitted_after` 0, SSE stream `ok`, no follower timeouts.

## Findings

- **In this workload the open person page has no refetch storm, under either policy.** The agent *stages* its 200 writes: those events carry no entities, so they don't touch the person page's queries (only the review-queue queries). Entities change only in the 4 bulk-approval chunk commits, so both policies send the same ~17 requests.
- **The earlier claim of "1,020 → 50 requests" (first 25.4 report) is withdrawn.** It came from a follower model that refreshed every page request for every event and aborted rounds in the same tick.
- **Run-to-run noise is larger than any policy effect.** The same policy differs by up to ~25 ms in person-page p95 (119.7 vs 94.5 ms for old). Read latency and loop delay show **no measurable difference** between the policies here.
- **Where 25.4 matters: workloads in which each write touches entities.** For example, an agent approving staged writes **one at a time** (`approve_staged_write` per item), or direct writes from the UI or `direct_execute`. The web unit test (`web/src/live/LiveUpdatesProvider.coalescing.test.tsx`; 200 entity events at 15 ms, 5 page queries) measured, for the backlinks, quality and search queries:
  - old: 200–208 refetches per query;
  - new: 4 refetches per query, with a refresh after the last event.

  The review queue page is also invalidated by every staged event, under both policies. Measuring that page would show the staging-phase effect; it is not modelled here.
