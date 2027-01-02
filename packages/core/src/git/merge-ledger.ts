/**
 * The merge and update ledger: a retry with the same `_request_id` answers
 * the first call's result; the same id for another call is refused.
 */
import type { IndexDatabase } from '../index-db/database.js';
import { dropProcessedRequest, getProcessedRequest } from '../transaction/idempotency.js';
import { MergeError } from './merge-plan.js';

// ─── Ledger (retries) ──────────────────────────────────────────────────────

export interface LedgerEntry {
  operation: string;
  fingerprint: string;
  result: Record<string, unknown>;
}

/** A retry of the same call answers its first result; the same id for another call is 409 `request_id_reused`. */
export function replayOf(index: IndexDatabase, requestId: string, operation: string, fingerprint: string): Record<string, unknown> | null {
  const prior = getProcessedRequest(index, requestId) as (Partial<LedgerEntry> & { ok?: boolean; commitSha?: string; data?: Partial<LedgerEntry> }) | null;
  if (prior === null) return null;
  // A finished call, or one whose transaction committed but whose last step didn't record (the transaction's own row).
  const commitKey = operation === 'merge_branch' ? 'merge_commit' : 'commit';
  // I-5 — an update's transaction row without a commit (recorded before 35.4, ahead of
  // its `commit-tree`) says nothing was committed: the retry runs the update again.
  if (!prior.operation && !prior.commitSha && prior.data?.operation === 'update_branch_from_main' && operation === 'update_branch_from_main' && prior.data.fingerprint === fingerprint) {
    dropProcessedRequest(index, requestId);
    return null;
  }
  const entry = prior.operation ? prior : prior.data?.operation ? { ...prior.data, result: { ...(prior.data.result ?? {}), ...(prior.commitSha ? { [commitKey]: prior.commitSha } : {}) } } : null;
  if (entry && entry.operation === operation && entry.fingerprint === fingerprint) return (entry.result ?? {}) as Record<string, unknown>;
  throw new MergeError(`_request_id ${requestId} was already used for another call; reuse a request id only to retry the identical call`, 409, 'request_id_reused');
}
