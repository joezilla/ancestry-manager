import { QueryClient } from '@tanstack/react-query';

/**
 * Singleton QueryClient for the SPA. Imported by `main.tsx` (production) and
 * may be referenced by integration tests; unit tests typically create a fresh
 * `new QueryClient()` per test to isolate cache state.
 *
 * Defaults rationale:
 *   - `retry: 1` (queries) — GETs are inherently HTTP-idempotent, so one
 *     retry safely recovers from transient network blips. NOTE: each retry
 *     calls `queryFn` again, which (in the common case `() => apiGet('/x')`)
 *     mints a fresh `request_id` per attempt. The server's `processed_requests`
 *     dedupe table therefore does NOT see the retry as a duplicate. If a
 *     query needs that semantic, the caller must thread a stable
 *     `request_id` through `opts.request_id` themselves.
 *   - `retry: 0` (mutations) — caller controls retry semantics. Auto-retrying
 *     a mutation that's already pending on the server is wasteful AND would
 *     mint a fresh `request_id` per attempt (defeating ULID-dedupe), so
 *     leaving this off forces the caller to make an explicit choice.
 *   - `refetchOnWindowFocus: false` — single-user desktop app, not a
 *     multi-tab collaborative tool. Window focus doesn't imply staleness.
 *   - `staleTime: 30_000` — avoid thrashing on rapid navigations; long enough
 *     that a back-button click returns cached data instantly. (`gcTime`
 *     stays at TanStack v5's default of 5 minutes; staleTime < gcTime so
 *     there's no infinite-refetch race.)
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
    mutations: {
      retry: 0,
    },
  },
});
