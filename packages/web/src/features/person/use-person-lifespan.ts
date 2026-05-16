import { useQuery } from '@tanstack/react-query';
import { getPersonById } from '../../api/entities';
import { formatLifespan } from './format-lifespan';

/**
 * Story 12.3 — Resolve a Person's formatted lifespan string for use in
 * `<FamilyCard>` and other cross-reference surfaces. Reuses the shared
 * `['person', id]` TanStack cache key so a card rendering the same
 * relation across two pages costs zero extra fetches.
 *
 * Returns `null` while loading, on error, or when the conclusions
 * don't parse a born/died year. Matches the contract of `usePersonName`.
 */
export function usePersonLifespan(id: string | undefined): string | null {
  const query = useQuery({
    queryKey: ['person', id] as const,
    queryFn: () => getPersonById(id!),
    enabled: typeof id === 'string' && id.length > 0,
    staleTime: 5 * 60 * 1000,
  });
  const conclusions = query.data?.data.frontmatter.conclusions;
  if (!conclusions) return null;
  const lifespan = formatLifespan(conclusions);
  return lifespan.length > 0 ? lifespan : null;
}
