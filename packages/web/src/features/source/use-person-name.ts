import { useQuery } from '@tanstack/react-query';
import { getPersonById } from '../../api/entities';

/**
 * Story 3.1 review P17 — resolve a Person's `display_name` from a stable id.
 *
 * Used by `SourceMetadata` when the Source's `author` field is a
 * `[[person:P-...]]` reference: the UI should show "Otto Reppot", not the
 * bare 28-character ULID. Shares the `['person', id]` query cache with
 * `usePersonDetail`, so navigating Person ↔ Source costs no extra network
 * request once either page has cached the entity.
 *
 * Returns `null` while loading or on error — callers fall back to the id.
 * Deliberately no error surface here: this is a UX enhancement, not a
 * load-bearing data dependency. (The `EntityLink` still navigates correctly
 * regardless of whether the name resolves.)
 *
 * Disabled when `id` is missing so the hook is safe to call at the top of a
 * component before the optional ref has been detected.
 */
export function usePersonName(id: string | undefined): string | null {
  const query = useQuery({
    queryKey: ['person', id] as const,
    queryFn: () => getPersonById(id!),
    enabled: typeof id === 'string' && id.length > 0,
    // 5 min — names rarely change; staleness here is benign UX.
    staleTime: 5 * 60 * 1000,
  });
  return query.data?.data.frontmatter.display_name ?? null;
}
