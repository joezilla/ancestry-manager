import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import {
  approveStagedWrite,
  rejectStagedWrite,
  type ApproveStagedWriteArgs,
  type RejectStagedWriteArgs,
} from '../../api/entities';
import { invalidatePersonQueries } from '../person/person-query-keys';
import { invalidateSourceQueries } from '../source/source-query-keys';
import { invalidatePlaceQueries } from '../place/place-query-keys';
import { invalidateArtifactQueries } from '../artifact/artifact-query-keys';
import type { ApiError, ApiResult } from '../../api';

/**
 * Story 3.2 review D1 — Polymorphic approve/reject hooks.
 *
 * The staged-write resolution surface (`PendingReviewChip`) is shared between
 * entity types. Per Story 2.6 it lived in `features/person/` and hard-coded
 * Person-cache invalidation; Story 3.2 added a Source-write caller that had
 * to compensate via an `onResolved` callback. This module replaces the
 * Person-only hooks with `{ entityType, entityId }`-aware variants that
 * dispatch to the right invalidator, removing the foot-gun.
 *
 * Future entity types (artifact, place, event) extend `StagedWriteScope`
 * here + add their own invalidate function — one place to touch.
 */

export type StagedWriteScope =
  | { entityType: 'person'; entityId: string }
  | { entityType: 'source'; entityId: string }
  | { entityType: 'place'; entityId: string }
  | { entityType: 'artifact'; entityId: string };

type StagedResolutionResponse = { request_id: string; status: string };

function invalidateForScope(
  qc: ReturnType<typeof useQueryClient>,
  scope: StagedWriteScope,
): void {
  switch (scope.entityType) {
    case 'person':
      invalidatePersonQueries(qc, scope.entityId);
      return;
    case 'source':
      invalidateSourceQueries(qc, scope.entityId);
      return;
    case 'place':
      invalidatePlaceQueries(qc, scope.entityId);
      return;
    case 'artifact':
      invalidateArtifactQueries(qc, scope.entityId);
      return;
  }
}

/**
 * Approve a staged write. Caller passes the entity scope so the right cache
 * family is invalidated on success.
 *
 * Story 3.2 review D2: callers should pass `approval_request_id` (a stable
 * ULID per-chip-mount) for retry-after-disconnect idempotency. The server
 * mints one if omitted — fine for the happy path, fragile on flaky networks.
 */
export function useApproveStagedWrite(
  scope: StagedWriteScope,
): UseMutationResult<ApiResult<StagedResolutionResponse>, ApiError, ApproveStagedWriteArgs> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: ApproveStagedWriteArgs) => approveStagedWrite(args),
    onSuccess: () => invalidateForScope(qc, scope),
  });
}

/**
 * Reject a staged write. Symmetric with `useApproveStagedWrite`.
 *
 * Story 3.2 review D2: callers should pass `rejection_request_id` (a stable
 * ULID per-chip-mount) for retry-after-disconnect idempotency.
 */
export function useRejectStagedWrite(
  scope: StagedWriteScope,
): UseMutationResult<ApiResult<StagedResolutionResponse>, ApiError, RejectStagedWriteArgs> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: RejectStagedWriteArgs) => rejectStagedWrite(args),
    onSuccess: () => invalidateForScope(qc, scope),
  });
}
