import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  queryEntitiesByCategory,
  type EntityQueryResponse,
} from '../../api/categories';
import type { ApiError } from '../../api';

const STALE_TIME_MS = 30_000;
const BROWSE_LIMIT = 200;

/**
 * Story 8.3 — fetch entities tagged with the given `category:`-prefix.
 * Powers the `/categories/:tag` browse page.
 */
export function useCategoryBrowse(
  tag: string | undefined,
): UseQueryResult<EntityQueryResponse, ApiError> {
  return useQuery<EntityQueryResponse, ApiError>({
    queryKey: ['categories', 'browse', tag ?? ''],
    queryFn: async ({ signal }) => {
      if (!tag) throw new Error('useCategoryBrowse: tag is required');
      const r = await queryEntitiesByCategory(
        { category_prefix: tag, limit: BROWSE_LIMIT },
        { signal },
      );
      return r.data;
    },
    enabled: typeof tag === 'string' && tag.length > 0,
    staleTime: STALE_TIME_MS,
  });
}
