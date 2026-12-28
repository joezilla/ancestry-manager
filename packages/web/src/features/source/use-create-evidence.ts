import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import {
  createEvidence,
  type CreateEvidenceArgs,
  type StagedWriteResponse,
} from '../../api/entities';
import type { ApiError} from '../../api';
import { type ApiResult, type RequestId } from '../../api';
import { SOURCE_QUERY_KEYS } from './source-query-keys';
import { invalidatePersonQueries } from '../person/person-query-keys';

/**
 * Story 3.3 — mutation hook for staging a `create_evidence` write.
 *
 * Pairs with `useUpdateSourceRegions` for the two-step claim attachment
 * flow:
 *   1. SPA mints `evidence_id` client-side (`EV-<ULID>`).
 *   2. `useCreateEvidence` stages the Evidence on the Source (this hook).
 *   3. `useUpdateSourceRegions` stages the region's
 *      `attachment = { kind: 'claim', evidence_id }`.
 *
 * Both writes carry the same `evidence_id` so the audit trail links them
 * even though v0.5 treats them as separate staged commits. (Batching into
 * one logical operation is Epic 7.)
 *
 * Invalidation surface:
 *   - `['source', sourceId]` — the Source detail refetches so the new
 *     Evidence shows up in any Evidence-list view inside SourceView.
 *   - Each subject_ref Person's caches — when subject_refs include
 *     `P-<ULID>`s, those Persons' backlinks need to refresh so the new
 *     Evidence surfaces on their pages once approved.
 *
 * `retry: 0` — surface failures via `ProblemDetailsDisplay`. The first
 * step of the two-step flow failing must NOT silently retry while step 2
 * also proceeds.
 */
export function useCreateEvidence(): UseMutationResult<
  ApiResult<StagedWriteResponse>,
  ApiError,
  { args: CreateEvidenceArgs; requestId: RequestId }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ args, requestId }) => createEvidence(args, requestId),
    onSuccess: (_data, { args }) => {
      void qc.invalidateQueries({ queryKey: SOURCE_QUERY_KEYS.detail(args.target_source_id) });
      for (const ref of args.subject_refs ?? []) {
        if (ref.startsWith('P-')) invalidatePersonQueries(qc, ref);
      }
    },
    retry: 0,
  });
}
