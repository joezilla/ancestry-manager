import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import {
  createArtifact,
  type CreateArtifactArgs,
  type StagedWriteResponse,
} from '../../api/entities';
import type { ApiError} from '../../api';
import { type ApiResult, type RequestId } from '../../api';
import { ARTIFACT_QUERY_KEYS } from './artifact-query-keys';

/**
 * Story 4.1 — mutation hook for staging a `create_artifact` write.
 *
 * Invalidation surface: the list + the cross-cutting recent-edits panel.
 * No per-id invalidation here — the new artifact's id is only known on
 * apply (after human approval) and the SPA learns about it via the staged-
 * write surface or the next list refetch.
 *
 * `retry: 0` — surface failures via `ProblemDetailsDisplay`.
 */
export function useCreateArtifact(): UseMutationResult<
  ApiResult<StagedWriteResponse>,
  ApiError,
  { args: CreateArtifactArgs; requestId: RequestId }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ args, requestId }) => createArtifact(args, requestId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ARTIFACT_QUERY_KEYS.list });
      void qc.invalidateQueries({ queryKey: ARTIFACT_QUERY_KEYS.recentEdits });
    },
    retry: 0,
  });
}
