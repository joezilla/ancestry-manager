import type { QueryClient } from '@tanstack/react-query';

/**
 * Story 5.1 — Place query-key contract.
 *
 * Mirrors `SOURCE_QUERY_KEYS` / `PERSON_QUERY_KEYS`. Every cache surface
 * touched by Place reads or writes is enumerated here so a future Place-
 * write story knows what to invalidate without grepping.
 */
export const PLACE_QUERY_KEYS = {
  detail: (id: string) => ['place', id] as const,
  /** Backlinks targeting a Place (post-MVP — placeholder until Story 8.4). */
  backlinks: (id: string) => ['place-backlinks', id] as const,
  list: ['places-list'] as const,
  /** Cross-cutting recent-edits panel. */
  recentEdits: ['recent-edits'] as const,
} as const;

/** Story 25.4: takes only `invalidateQueries`, so live coalescing can collect its filters. */
export function invalidatePlaceQueries(qc: Pick<QueryClient, 'invalidateQueries'>, id: string): void {
  void qc.invalidateQueries({ queryKey: PLACE_QUERY_KEYS.detail(id) });
  void qc.invalidateQueries({ queryKey: PLACE_QUERY_KEYS.backlinks(id) });
  void qc.invalidateQueries({ queryKey: PLACE_QUERY_KEYS.list });
  void qc.invalidateQueries({ queryKey: PLACE_QUERY_KEYS.recentEdits });
}
