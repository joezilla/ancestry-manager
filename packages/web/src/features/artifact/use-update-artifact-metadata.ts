import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import {
  updateArtifactMetadata,
  type UpdateArtifactMetadataArgs,
  type StagedWriteResponse,
} from '../../api/entities';
import type { ApiError} from '../../api';
import { type ApiResult, type RequestId } from '../../api';
import { invalidateArtifactQueries } from './artifact-query-keys';

/**
 * Mutation hook for staging an Artifact metadata write.
 *
 * Partial-frontmatter
 * REPLACE-semantics, staged-write per FR60, narrow invalidation.
 */
export function useUpdateArtifactMetadata(): UseMutationResult<
  ApiResult<StagedWriteResponse>,
  ApiError,
  { args: UpdateArtifactMetadataArgs; requestId: RequestId }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ args, requestId }) => updateArtifactMetadata(args, requestId),
    onSuccess: (_data, { args }) => {
      invalidateArtifactQueries(qc, args.artifact_id);
    },
    retry: 0,
  });
}
