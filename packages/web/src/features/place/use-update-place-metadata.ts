import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import {
  updatePlaceMetadata,
  type UpdatePlaceMetadataArgs,
  type StagedWriteResponse,
} from '../../api/entities';
import type { ApiError} from '../../api';
import { type ApiResult, type RequestId } from '../../api';
import { invalidatePlaceQueries } from './place-query-keys';

/**
 * Mutation hook for staging a Place metadata write.
 *
 * Partial-frontmatter
 * REPLACE-semantics, staged-write per FR60, narrow invalidation.
 *
 * `retry: 0` — surface failures via `ProblemDetailsDisplay`.
 */
export function useUpdatePlaceMetadata(): UseMutationResult<
  ApiResult<StagedWriteResponse>,
  ApiError,
  { args: UpdatePlaceMetadataArgs; requestId: RequestId }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ args, requestId }) => updatePlaceMetadata(args, requestId),
    onSuccess: (_data, { args }) => {
      invalidatePlaceQueries(qc, args.place_id);
    },
    retry: 0,
  });
}
