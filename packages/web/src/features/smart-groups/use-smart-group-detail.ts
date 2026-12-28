import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getSmartGroup, type SmartGroupDetail } from '../../api/smart-groups';
import type { ApiError } from '../../api';

const STALE_TIME_MS = 30_000;

/**
 * Story 8.2 — fetch one saved Smart Group by id. Powers `/smart-groups/:id`.
 * The query results (results of the saved FTS5 query) live in a separate
 * `useSearchQuery` call so the two states render independently.
 */
export function useSmartGroupDetail(
  id: string | undefined,
): UseQueryResult<SmartGroupDetail, ApiError> {
  return useQuery<SmartGroupDetail, ApiError>({
    queryKey: ['smart-groups', 'detail', id ?? ''],
    queryFn: async ({ signal }) => {
      if (!id) throw new Error('useSmartGroupDetail: id is required');
      const r = await getSmartGroup(id, { signal });
      return r.data;
    },
    enabled: typeof id === 'string' && id.length > 0,
    staleTime: STALE_TIME_MS,
  });
}
