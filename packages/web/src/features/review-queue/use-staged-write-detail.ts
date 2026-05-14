import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getStagedWrite, type StagedWriteDetailDto } from '../../api/entities';
import type { ApiResult } from '../../api';

/**
 * Story 7.4 — TanStack Query hook for the single staged-write detail.
 *
 * Cache key shape `['staged-write', requestId]` is the canonical helper used
 * by approve/reject dialogs to invalidate after a successful mutation. Use
 * `stagedWriteQueryKey(id)` rather than re-deriving it inline so the key
 * shape stays consistent across the codebase.
 */

export const STAGED_WRITE_QUERY_KEY = 'staged-write' as const;

export function stagedWriteQueryKey(requestId: string): readonly [typeof STAGED_WRITE_QUERY_KEY, string] {
  return [STAGED_WRITE_QUERY_KEY, requestId];
}

// Distinct sentinel key for the disabled branch (when `requestId` is
// undefined / empty). `['staged-write', '']` would collide with a real
// future caller passing an empty string.
const DISABLED_KEY = ['staged-write', '__disabled__'] as const;

export function useStagedWriteDetail(
  requestId: string | undefined,
): UseQueryResult<ApiResult<StagedWriteDetailDto>> {
  const enabled = typeof requestId === 'string' && requestId.length > 0;
  return useQuery({
    queryKey: enabled ? stagedWriteQueryKey(requestId as string) : DISABLED_KEY,
    queryFn: () => getStagedWrite(requestId as string),
    enabled,
    // 30s — the detail page is per-click; refetching after navigating away
    // and back keeps the cache from going stale during a longer session.
    staleTime: 30_000,
  });
}
