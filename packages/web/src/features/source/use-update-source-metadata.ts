import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import {
  updateSourceMetadata,
  type UpdateSourceMetadataArgs,
  type StagedWriteResponse,
} from '../../api/entities';
import type { ApiError} from '../../api';
import { type ApiResult, type RequestId } from '../../api';
import { invalidateSourceQueries } from './source-query-keys';

/**
 * Story 3.4 — mutation hook for staging a Source metadata write.
 *
 * Invalidation surface (wider than `useUpdateSourceRegions`):
 *   - `['source', id]` — the Source detail refetches
 *   - `['sources-list']` — the list view shows changes to title / source_type
 *   - `['recent-edits']` — dashboard reflects the new edit
 *
 * Optimistic UI is OFF (per project-context.md Top-10 Rule 6 — only surety
 * changes and approve/reject decisions get optimistic updates; metadata
 * edits stage server-side and the user approves via the PendingReviewChip).
 *
 * `retry: 0` — surface failures via `ProblemDetailsDisplay`.
 */
export function useUpdateSourceMetadata(): UseMutationResult<
  ApiResult<StagedWriteResponse>,
  ApiError,
  { args: UpdateSourceMetadataArgs; requestId: RequestId }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ args, requestId }) => updateSourceMetadata(args, requestId),
    onSuccess: (_data, { args }) => {
      invalidateSourceQueries(qc, args.source_id);
    },
    retry: 0,
  });
}
