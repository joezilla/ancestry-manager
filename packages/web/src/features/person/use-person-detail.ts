import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getBacklinks, getPersonById } from '../../api/entities';
import type { ApiResult } from '../../api';
import type { BacklinksResponse } from '../backlinks/types';
import type { PersonResponse } from './types';

export interface UsePersonDetailResult {
  entityQuery: UseQueryResult<ApiResult<PersonResponse>>;
  backlinksQuery: UseQueryResult<ApiResult<BacklinksResponse>>;
}

/**
 * Compose two parallel queries for the person detail page:
 *
 *   - `get_entity` — the Person frontmatter + body (display_name renders the
 *     moment this resolves; satisfies NFR2's 200ms p95 target).
 *   - `get_backlinks` — fires in parallel; its loading state is independent so
 *     the page doesn't wait on both before painting display_name.
 *
 * Components read each query's `isLoading` / `data` / `error` separately and
 * surface independent loading/error states (FactsPanel vs BacklinksPanel).
 */
export function usePersonDetail(id: string | undefined): UsePersonDetailResult {
  const entityQuery = useQuery({
    queryKey: ['person', id] as const,
    queryFn: () => getPersonById(id!),
    enabled: typeof id === 'string' && id.length > 0,
  });
  const backlinksQuery = useQuery({
    queryKey: ['person-backlinks', id] as const,
    queryFn: () => getBacklinks(id!),
    enabled: typeof id === 'string' && id.length > 0,
  });
  return { entityQuery, backlinksQuery };
}
