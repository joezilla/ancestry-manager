import type { QueryClient } from '@tanstack/react-query';

/**
 * Story 4.1 — Artifact query-key contract.
 *
 * Mirrors `SOURCE_QUERY_KEYS` / `PLACE_QUERY_KEYS`. Every cache surface
 * touched by Artifact reads or writes is enumerated here so future stories
 * (4.2 custody chain, 4.3 acquisition records) know what to invalidate
 * without grepping.
 */
export const ARTIFACT_QUERY_KEYS = {
  detail: (id: string) => ['artifact', id] as const,
  backlinks: (id: string) => ['artifact-backlinks', id] as const,
  list: ['artifacts-list'] as const,
  /** Cross-cutting recent-edits panel. */
  recentEdits: ['recent-edits'] as const,
} as const;

/** Story 25.4: takes only `invalidateQueries`, so live coalescing can collect its filters. */
export function invalidateArtifactQueries(qc: Pick<QueryClient, 'invalidateQueries'>, id: string): void {
  void qc.invalidateQueries({ queryKey: ARTIFACT_QUERY_KEYS.detail(id) });
  void qc.invalidateQueries({ queryKey: ARTIFACT_QUERY_KEYS.backlinks(id) });
  void qc.invalidateQueries({ queryKey: ARTIFACT_QUERY_KEYS.list });
  void qc.invalidateQueries({ queryKey: ARTIFACT_QUERY_KEYS.recentEdits });
}
