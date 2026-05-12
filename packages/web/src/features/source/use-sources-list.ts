import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getSourcesList } from '../../api/entities';
import type { ApiResult } from '../../api';
import type { QueryResponse } from '../person/types';

export interface UseSourcesListArgs {
  page: number; // 1-indexed
  pageSize: number;
}

export interface UseSourcesListResult {
  query: UseQueryResult<ApiResult<QueryResponse>>;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

/**
 * Story 3.1 — Sources list page data.
 *
 * Mirrors usePeopleList: stateless data fetcher; pagination lives on the
 * caller (route component reads ?page=N from useSearchParams so the URL
 * stays shareable). Default sort is created_desc (Sources stay ordered by
 * when they were first added — not by the most-recent edit).
 */
export function useSourcesList(args: UseSourcesListArgs): UseSourcesListResult {
  const { page, pageSize } = args;
  const offset = (page - 1) * pageSize;
  const query = useQuery({
    queryKey: ['sources-list', page, pageSize] as const,
    queryFn: () =>
      getSourcesList({ limit: pageSize, offset, order_by: 'created_desc' }),
  });

  const total = query.data?.data.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return {
    query,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
}
