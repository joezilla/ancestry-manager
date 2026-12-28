import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import {
  updateSourceRegions,
  type UpdateSourceRegionsArgs,
  type StagedWriteResponse,
} from '../../api/entities';
import type { ApiError} from '../../api';
import { type ApiResult, type RequestId } from '../../api';
import { SOURCE_QUERY_KEYS } from './source-query-keys';

/**
 * Story 3.2 — mutation hook for staging a regions write.
 *
 * Returns a TanStack mutation. The caller provides `request_id` per debounce
 * window (Top-10 Rule 8 idempotency); rapid Annotorious edits within the
 * same debounce window reuse it so the server's `processed_requests` dedupe
 * table coalesces retries.
 *
 * Story 3.2 review P13: staged-write invalidation is narrow — only
 * `['source', id]` so the chip + region overlay refresh when the chip is
 * resolved. The list + recent-edits caches don't need to invalidate per-save
 * because the staged write doesn't change visible Source frontmatter (FR60);
 * only approval mutates the canonical store, and the chip's approve/reject
 * hooks already handle the full-set invalidation via `invalidateSourceQueries`.
 * Saves N times per session → N narrow invalidations instead of N×4.
 *
 * `retry: 0` — surface failures via `ProblemDetailsDisplay` instead of silent
 * background retries. The user can re-trigger by editing again.
 */
export function useUpdateSourceRegions(): UseMutationResult<
  ApiResult<StagedWriteResponse>,
  ApiError,
  { args: UpdateSourceRegionsArgs; requestId: RequestId }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ args, requestId }) => updateSourceRegions(args, requestId),
    onSuccess: (_data, { args }) => {
      void qc.invalidateQueries({ queryKey: SOURCE_QUERY_KEYS.detail(args.entity_id) });
    },
    retry: 0,
  });
}
