import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import {
  markDisambiguationRelation,
  type MarkDisambiguationRelationArgs,
  type StagedWriteResponse,
} from '../../api/entities';
import type { ApiError} from '../../api';
import { type ApiResult, type RequestId } from '../../api';
import { invalidatePersonQueries } from '../person/person-query-keys';

/**
 * Story 5.3 — mutation hook for staging a disambiguation-relation write.
 *
 * Invalidates BOTH Persons' caches on success because the relation marker
 * is symmetric on the canonical store (the server writes to both Person
 * files atomically inside one transaction). The chip surface that surfaces
 * the staged write to the user attaches to entity_id_a (the "primary"
 * target per the op's targetEntity contract); approval cascades both
 * file edits and invalidates the wider cache when the canonical store
 * mutates.
 */
export function useMarkDisambiguationRelation(): UseMutationResult<
  ApiResult<StagedWriteResponse>,
  ApiError,
  { args: MarkDisambiguationRelationArgs; requestId: RequestId }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ args, requestId }) => markDisambiguationRelation(args, requestId),
    onSuccess: (_data, { args }) => {
      invalidatePersonQueries(qc, args.entity_id_a);
      invalidatePersonQueries(qc, args.entity_id_b);
    },
    retry: 0,
  });
}
