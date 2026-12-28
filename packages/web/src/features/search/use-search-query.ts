import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { searchEntities, type SearchHitsResponse } from '../../api/search';
import type { ApiError } from '../../api';

const SEARCH_LIMIT = 50;
const STALE_TIME_MS = 30_000;

/**
 * Story 8.1 — fetch search hits for the given query string.
 *
 * The hook is disabled for empty/whitespace queries (no wasted server call).
 * `staleTime: 30s` is the v1.0 baseline; finer cache invalidation after
 * writes is deferred per AC16.
 *
 * The `signal` argument from TanStack's `queryFn` is plumbed through to
 * `apiGet` so a fast follow-up query aborts the in-flight slow request
 * (AC11).
 */
export function useSearchQuery(
  q: string,
  includeAttachments = false,
): UseQueryResult<SearchHitsResponse, ApiError> {
  const trimmed = q.trim();
  return useQuery<SearchHitsResponse, ApiError>({
    // Story 14.6 — `includeAttachments` is part of the queryKey so toggling
    // it refetches (and TanStack caches the two variants separately).
    queryKey: ['search', trimmed, { include_attachments: includeAttachments }],
    queryFn: async ({ signal }) => {
      const result = await searchEntities(
        {
          text: trimmed,
          limit: SEARCH_LIMIT,
          ...(includeAttachments ? { include_attachments: true } : {}),
        },
        { signal },
      );
      return result.data;
    },
    enabled: trimmed.length > 0,
    staleTime: STALE_TIME_MS,
  });
}
