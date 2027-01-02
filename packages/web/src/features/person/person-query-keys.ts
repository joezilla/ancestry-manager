import type { QueryClient } from '@tanstack/react-query';

/**
 * Person query-key contract.
 *
 * Mirrors `features/source/source-query-keys.ts`. Centralizes the keys the
 * Person feature consumes so the polymorphic approve/reject hook can
 * dispatch to the right invalidator without each mutation site re-deriving
 * the set.
 *
 * Future stories that mutate Person entities (metadata, relations,
 * conclusion edits) MUST call `invalidatePersonQueries` on success.
 */
export const PERSON_QUERY_KEYS = {
  /** Paginated People list. */
  list: ['people-list'] as const,

  /** Single Person entity. Shared by useEvidenceRefs + usePersonDetail. */
  detail: (id: string) => ['person', id] as const,

  /** Backlinks targeting a Person. */
  backlinks: (id: string) => ['person-backlinks', id] as const,

  /** Per-Person staged-writes surface. */
  stagedWrites: (id: string) => ['staged-writes', id] as const,
  /** The person's Gallery tab. */
  gallery: (id: string) => ['person-gallery', id] as const,

  /** Recent-edits dashboard surface (cross-cutting, not Person-specific). */
  recentEdits: ['recent-edits'] as const,
} as const;

/**
 * Invalidate every Person-touching cache for the given id. Call this in the
 * `onSuccess` of any mutation that:
 *   - changes Person frontmatter or Conclusion edits,
 *   - approves or rejects a staged Person write.
 */
/** Takes only `invalidateQueries`, so live coalescing can collect its filters. */
export function invalidatePersonQueries(qc: Pick<QueryClient, 'invalidateQueries'>, id: string): void {
  void qc.invalidateQueries({ queryKey: PERSON_QUERY_KEYS.detail(id) });
  void qc.invalidateQueries({ queryKey: PERSON_QUERY_KEYS.backlinks(id) });
  void qc.invalidateQueries({ queryKey: PERSON_QUERY_KEYS.stagedWrites(id) });
  void qc.invalidateQueries({ queryKey: PERSON_QUERY_KEYS.gallery(id) });
  void qc.invalidateQueries({ queryKey: PERSON_QUERY_KEYS.list });
  void qc.invalidateQueries({ queryKey: PERSON_QUERY_KEYS.recentEdits });
}
