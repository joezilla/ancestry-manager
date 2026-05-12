import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  updateConclusion,
  type UpdateConclusionArgs,
} from '../../api/entities';
import type { RequestId } from '../../api';
import { invalidatePersonQueries } from './person-query-keys';

/**
 * Args shape for `mutate(...)` — wraps `UpdateConclusionArgs` with an
 * optional caller-provided `requestId` (Story 2.6 review patch P11).
 * Passing the same `requestId` across retries lets the server's
 * `processed_requests` dedupe table short-circuit duplicates.
 */
export interface UpdateConclusionMutateArgs extends UpdateConclusionArgs {
  requestId?: RequestId;
}

/**
 * Story 2.6 — mutation hook for the reasoning-note edit path.
 *
 * On success, calls `invalidatePersonQueries(qc, entity_id)` which invalidates
 * `['person', id]`, `['person-backlinks', id]`, `['staged-writes', id]`,
 * `['people-list']`, and `['recent-edits']`. The centralized helper is
 * Story 3.2 review D1 — the symmetric `invalidateSourceQueries` was already
 * in place; this brings the Person side under the same contract so future
 * Person-write surfaces have one place to call.
 *
 * The hook is parameterless; `mutate(args)` takes the full payload.
 */
export function useUpdateConclusion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, ...args }: UpdateConclusionMutateArgs) =>
      updateConclusion(args, requestId),
    onSuccess: (_data, variables) => invalidatePersonQueries(queryClient, variables.entity_id),
  });
}

/**
 * Story 3.2 review D1: approve/reject hooks moved to
 * `features/staging/use-staged-write-resolution.ts` and generalized to
 * accept an entity-scope discriminator. Re-exporting here for callers that
 * import directly from this module via the older Story 2.6 path.
 */
export {
  useApproveStagedWrite,
  useRejectStagedWrite,
  type StagedWriteScope,
} from '../staging/use-staged-write-resolution';

export type { UpdateConclusionArgs };
