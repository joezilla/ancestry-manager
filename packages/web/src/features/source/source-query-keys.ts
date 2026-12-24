import type { QueryClient } from '@tanstack/react-query';

/**
 * Story 3.1 review P9 — Source query-key contract.
 *
 * All TanStack Query keys used by the source feature live here so a single
 * grep finds every cache surface a future Source-write story will need to
 * invalidate. The mutation hooks that ship in Stories 3.3 + 3.4 (region
 * attachments, metadata edits) MUST call `invalidateSourceQueries` on
 * success — forgetting one key leaves the UI showing stale data after an
 * approved write.
 *
 * `['source', id]` is intentionally shared with `useEvidenceRefs` in the
 * person feature — cross-navigation Person ↔ Source reuses the cache. The
 * comment is here so the contract is explicit, not folk knowledge.
 */
export const SOURCE_QUERY_KEYS = {
  /** List of sources (paginated). One key per page-size×offset combo. */
  list: ['sources-list'] as const,

  /** Single Source entity. Shared with use-evidence-refs (Story 2.5). */
  detail: (id: string) => ['source', id] as const,

  /** Backlinks targeting a Source. */
  backlinks: (id: string) => ['source-backlinks', id] as const,

  /** Recent-edits dashboard surface (cross-cutting, not Source-specific). */
  recentEdits: ['recent-edits'] as const,
} as const;

/**
 * Invalidate every Source-touching cache for the given id. Call this in the
 * `onSuccess` of any mutation that:
 *   - changes Source frontmatter (Story 3.4 metadata edits),
 *   - changes Source regions (Story 3.2 region edits),
 *   - changes Source region attachments (Story 3.3 transcription/claim/note),
 *   - approves or rejects a staged Source write.
 *
 * Also invalidates the paginated list + recent-edits, since both surface the
 * Source's display fields.
 */
/** Story 25.4: takes only `invalidateQueries`, so live coalescing can collect its filters. */
export function invalidateSourceQueries(qc: Pick<QueryClient, 'invalidateQueries'>, id: string): void {
  void qc.invalidateQueries({ queryKey: SOURCE_QUERY_KEYS.detail(id) });
  void qc.invalidateQueries({ queryKey: SOURCE_QUERY_KEYS.backlinks(id) });
  void qc.invalidateQueries({ queryKey: SOURCE_QUERY_KEYS.list });
  void qc.invalidateQueries({ queryKey: SOURCE_QUERY_KEYS.recentEdits });
  // Story 8.3 P-MED-2 review patch — Source metadata edits can add/remove
  // `category:` tags, so the sidebar + index page must refresh.
  void qc.invalidateQueries({ queryKey: ['categories'], exact: false });
}
