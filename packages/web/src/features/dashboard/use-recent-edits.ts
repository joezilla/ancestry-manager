import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getRecentEdits } from '../../api/entities';
import type { ApiResult } from '../../api';
import type { QueryResponse } from '../person/types';

/**
 * Story 2.7 — fetch the 20 most-recently-edited entities for the dashboard
 * landing page. Stale-while-revalidate via TanStack Query's defaults (30s
 * stale time from query-client.ts).
 */
export function useRecentEdits(): UseQueryResult<ApiResult<QueryResponse>> {
  return useQuery({
    queryKey: ['recent-edits'] as const,
    queryFn: () => getRecentEdits(20),
  });
}
