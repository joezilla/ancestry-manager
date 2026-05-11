import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  approveStagedWrite,
  rejectStagedWrite,
  updateConclusion,
  type UpdateConclusionArgs,
  type ApproveStagedWriteArgs,
  type RejectStagedWriteArgs,
} from '../../api/entities';
import type { RequestId } from '../../api';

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
 * On success, invalidates:
 *   - `['person', personId]` — so the Person page refetches and the
 *     pending-review chip / new reasoning surface (depending on approval).
 *   - `['people-list', ...]` — the Person's `updated` may have changed.
 *   - `['staged-writes', personId]` — the per-Person staged-write query
 *     `PendingReviewChip` consumes.
 *   - `['recent-edits']` — Story 2.6 review patch P1: Story 2.7's dashboard
 *     would otherwise show stale data for up to 30s (the project's
 *     staleTime) after every edit.
 *
 * The hook is parameterless; `mutate(args)` takes the full payload.
 */
export function useUpdateConclusion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, ...args }: UpdateConclusionMutateArgs) =>
      updateConclusion(args, requestId),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['person', variables.entity_id] });
      queryClient.invalidateQueries({ queryKey: ['people-list'] });
      queryClient.invalidateQueries({ queryKey: ['staged-writes', variables.entity_id] });
      queryClient.invalidateQueries({ queryKey: ['recent-edits'] });
    },
  });
}

/**
 * Story 2.6 — mutation hook for approving a staged write inline.
 * The caller passes the `personId` so the cache invalidation reaches the
 * right Person page.
 */
export function useApproveStagedWrite(personId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: ApproveStagedWriteArgs) => approveStagedWrite(args),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['person', personId] });
      queryClient.invalidateQueries({ queryKey: ['staged-writes', personId] });
      queryClient.invalidateQueries({ queryKey: ['people-list'] });
      queryClient.invalidateQueries({ queryKey: ['recent-edits'] });
    },
  });
}

/**
 * Story 2.6 review patches P2 + P15: symmetric with `useApproveStagedWrite`
 * — also invalidates `['people-list']` and `['recent-edits']` on success.
 * Arg type now uses `RejectStagedWriteArgs` (split from approve to prevent
 * future drift).
 */
export function useRejectStagedWrite(personId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: RejectStagedWriteArgs) => rejectStagedWrite(args),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['person', personId] });
      queryClient.invalidateQueries({ queryKey: ['staged-writes', personId] });
      queryClient.invalidateQueries({ queryKey: ['people-list'] });
      queryClient.invalidateQueries({ queryKey: ['recent-edits'] });
    },
  });
}

export type { UpdateConclusionArgs };
