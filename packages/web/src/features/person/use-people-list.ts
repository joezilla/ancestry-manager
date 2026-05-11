import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getPeopleList } from '../../api/entities';
import type { ApiResult } from '../../api';
import type { QueryResponse } from './types';

export interface UsePeopleListArgs {
  page: number; // 1-indexed
  pageSize: number;
}

export interface UsePeopleListResult {
  query: UseQueryResult<ApiResult<QueryResponse>>;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

/**
 * Fetches a paginated, alphabetically-sorted page of Person entities.
 *
 * The hook owns ONLY the data; pagination state (`page`) belongs to the
 * caller (a route component reading `useSearchParams`) so URLs like
 * `/people?page=3` are shareable.
 */
export function usePeopleList(args: UsePeopleListArgs): UsePeopleListResult {
  const { page, pageSize } = args;
  const offset = (page - 1) * pageSize;
  const query = useQuery({
    queryKey: ['people-list', page, pageSize] as const,
    queryFn: () =>
      getPeopleList({ limit: pageSize, offset, order_by: 'display_name_asc' }),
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
