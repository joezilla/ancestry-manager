import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { listCategories, type CategoriesResponse } from '../../api/categories';
import type { ApiError } from '../../api';

const STALE_TIME_MS = 30_000;

/**
 * Story 8.3 — fetch the distinct `category:` tags currently in use.
 * Powers the `<CategorySidebar>` and `/categories` index page.
 */
export function useCategories(): UseQueryResult<CategoriesResponse, ApiError> {
  return useQuery<CategoriesResponse, ApiError>({
    queryKey: ['categories', 'list'],
    queryFn: async ({ signal }) => {
      const r = await listCategories({ signal });
      return r.data;
    },
    staleTime: STALE_TIME_MS,
  });
}
