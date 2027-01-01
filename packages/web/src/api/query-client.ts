import { QueryClient } from '@tanstack/react-query';
import { useBranchStore, viewedBranch } from '../branch/branch-store';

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
function makeQueryClient(): QueryClient {
  return new QueryClient({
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
}

/** Main's client (the default; what most tests and callers use). */
export const queryClient = makeQueryClient();

/**
 * Story 29.4 — one cache per viewed branch, so every query key, prefix
 * invalidation and optimistic update keeps working unchanged: the provider in
 * main.tsx swaps the client when the viewed branch changes. Clients of
 * branches not viewed for 30 minutes are dropped.
 */
const clients = new Map<string, { client: QueryClient; lastUsed: number }>([['main', { client: queryClient, lastUsed: Date.now() }]]);
const DROP_AFTER_MS = 30 * 60_000;

export function getQueryClient(branch: string): QueryClient {
  const now = Date.now();
  for (const [name, c] of clients) {
    if (name !== 'main' && name !== branch && now - c.lastUsed > DROP_AFTER_MS) {
      c.client.clear();
      clients.delete(name);
    }
  }
  let c = clients.get(branch);
  if (!c) {
    c = { client: makeQueryClient(), lastUsed: now };
    clients.set(branch, c);
  }
  c.lastUsed = now;
  return c.client;
}

/** The client of a branch if one exists (live events for a branch not viewed). */
export function existingQueryClient(branch: string): QueryClient | undefined {
  return clients.get(branch)?.client;
}

function dropNow(branch: string): void {
  const c = clients.get(branch);
  if (!c) return;
  c.client.clear();
  clients.delete(branch);
}

/**
 * Review 35.9 — branches dropped while still viewed: dropped as soon as the
 * viewed branch changes (the navigation off a discarded branch may update the
 * branch store after the caller asked), never while the app renders them.
 */
const dropWhenLeft = new Set<string>();
useBranchStore.subscribe((s) => {
  for (const b of [...dropWhenLeft]) {
    if (b === s.viewed) continue;
    dropWhenLeft.delete(b);
    // After the provider has moved to the new branch's client.
    setTimeout(() => {
      if (b !== viewedBranch()) dropNow(b);
    }, 0);
  }
});

/**
 * A discarded (or deleted, or merged-and-closed) branch: drop its cache, so a
 * new branch of the same name starts empty. Story 35.9 (review #8) — never the
 * client the app renders now: the provider in main.tsx keeps it until the
 * viewed branch changes; review 35.9: a viewed branch is dropped once it is
 * left (nothing refetches a branch that is gone).
 */
export function dropQueryClient(branch: string): void {
  if (branch === 'main' || !clients.has(branch)) return;
  if (branch === viewedBranch()) {
    dropWhenLeft.add(branch);
    return;
  }
  dropNow(branch);
}

/**
 * Story 35.9 (review #8) — a branch whose records changed under it (*Update
 * from main*): the viewed branch's client is refreshed in place (active
 * queries refetch, the rest turn stale) and stays in the map, so live updates
 * keep reaching it; a branch not viewed is dropped.
 */
export function refreshQueryClient(branch: string): void {
  if (branch === 'main') return;
  const c = clients.get(branch);
  if (!c) return;
  if (branch === viewedBranch()) {
    void c.client.invalidateQueries().catch(() => undefined);
    return;
  }
  dropNow(branch);
}

/** Every branch's client (logout clears them all). */
export function allQueryClients(): QueryClient[] {
  return [...clients.values()].map((c) => c.client);
}
