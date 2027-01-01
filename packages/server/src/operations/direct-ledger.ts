import { getStagedWriteRow, type IndexDatabase } from '@ancestry-manager/core';
import { ERROR_TYPES, problem, type ProblemDetails } from '../problem-details.js';

/**
 * Story 35.4 — what a direct write (`direct_execute`, applied at once on
 * main) records in the request ledger: its operation, the fingerprint of its
 * arguments and the answer it gave, so a retry with the same `_request_id`
 * answers exactly that (the first call's ids, never ones minted by the retry).
 *
 * A retry whose write mode changed between the call and the retry (a token
 * gained or lost `approve`, a workspace was turned on or off) is refused with
 * `409 request_mode_changed`: the first call was staged and nothing was
 * applied, or it was applied and the retry would only be a proposal.
 */
export interface DirectLedgerData {
  mode: 'direct';
  operation: string;
  fingerprint: string;
  answer: Record<string, unknown>;
}

export function directLedgerData(operation: string, fingerprint: string, answer: Record<string, unknown>): DirectLedgerData {
  return { mode: 'direct', operation, fingerprint, answer };
}

function directDataOf(prior: unknown): DirectLedgerData | null {
  const data = (prior as { data?: unknown } | null)?.data as Partial<DirectLedgerData> | undefined;
  if (!data || data.mode !== 'direct' || typeof data.operation !== 'string' || typeof data.fingerprint !== 'string' || !data.answer || typeof data.answer !== 'object') return null;
  return data as DirectLedgerData;
}

function reusedProblem(requestId: string, usedFor: string | null, sameOperation: boolean): ProblemDetails {
  return {
    ...problem({
      type: ERROR_TYPES.conflict,
      title: 'Request id reused',
      status: 409,
      detail: `request_id_reused: _request_id ${requestId} was already used for ${usedFor ?? 'another call'}${sameOperation ? ' with different arguments' : ''}; reuse a request id only to retry the identical call`,
      requestId,
    }),
    code: 'request_id_reused',
  } as ProblemDetails;
}

function modeChangedProblem(requestId: string, detail: string): ProblemDetails {
  return {
    ...problem({ type: ERROR_TYPES.conflict, title: 'Request id used in another write mode', status: 409, detail: `request_mode_changed: ${detail}`, requestId }),
    code: 'request_mode_changed',
  } as ProblemDetails;
}

/**
 * A direct call whose request id is already in the ledger (`prior` is the
 * stored transaction result): the first answer for the identical direct
 * call, else a 409 that says what happened the first time.
 */
export function directReplay(index: IndexDatabase, requestId: string, operation: string, fingerprint: string, prior: unknown): { answer: Record<string, unknown> } | ProblemDetails {
  const data = directDataOf(prior);
  if (data) {
    if (data.operation === operation && data.fingerprint === fingerprint) return { answer: data.answer };
    return reusedProblem(requestId, data.operation, data.operation === operation);
  }
  const staged = getStagedWriteRow(index, requestId);
  if (staged) {
    return modeChangedProblem(
      requestId,
      `_request_id ${requestId} was staged for review the first time (${staged.operation}), so nothing was applied; see the Review queue, or mint a fresh ULID to make the change directly`,
    );
  }
  // A row without the direct marker: another kind of write (an approval, a to-do) or a direct write from before 35.4.
  return reusedProblem(requestId, null, false);
}

/**
 * A call that is staged now, whose request id was applied directly the first
 * time: `409 request_mode_changed` (same operation) or `request_id_reused`;
 * null when the first call was not a direct write.
 */
export function stagedRetryOfDirect(requestId: string, operation: string, fingerprint: string, prior: unknown): ProblemDetails | null {
  const data = directDataOf(prior);
  if (!data) return null;
  if (data.operation !== operation || data.fingerprint !== fingerprint) return reusedProblem(requestId, data.operation, data.operation === operation);
  return modeChangedProblem(
    requestId,
    `_request_id ${requestId} was applied directly the first time (${data.operation}); this retry would only be staged for review. The change is already made; mint a fresh ULID for a new call`,
  );
}
