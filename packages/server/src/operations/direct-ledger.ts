import { getStagedWriteRow, type IndexDatabase, type Principal } from '@ancestry-manager/core';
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
 *
 * Review 35.4 — the row also names who made the call (`principal`, the
 * account: two tokens of one person are one principal). Another principal's
 * id is `409 request_id_reused` without saying what it was used for; an
 * answer is only ever replayed to the one who got it first.
 */
export interface DirectLedgerData {
  mode: 'direct';
  operation: string;
  fingerprint: string;
  answer: Record<string, unknown>;
  /** Review 35.4 — `ledgerPrincipalOf` of the caller (absent on rows written before the review). */
  principal?: string;
}

/**
 * Review 35.4 — who a ledger row belongs to: the account (a user and all of its tokens; unlike
 * `principalKey` in branch-write-policy, which tells tokens apart), local, or a share.
 */
export function ledgerPrincipalOf(p: Principal | null | undefined): string {
  if (!p || p.kind === 'local') return 'local';
  if (p.kind === 'share') return `share:${p.shareId}`;
  return `user:${p.userId}`;
}

export function directLedgerData(operation: string, fingerprint: string, answer: Record<string, unknown>, principal: string): DirectLedgerData {
  return { mode: 'direct', operation, fingerprint, answer, principal };
}

function dataOf(prior: unknown): Record<string, unknown> | null {
  const data = (prior as { data?: unknown } | null)?.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
}

function directDataOf(prior: unknown): DirectLedgerData | null {
  const data = dataOf(prior) as Partial<DirectLedgerData> | null;
  if (!data || data.mode !== 'direct' || typeof data.operation !== 'string' || typeof data.fingerprint !== 'string' || !data.answer || typeof data.answer !== 'object') return null;
  return data as DirectLedgerData;
}

/** Review 35.4 — a write applied on a branch (apply-on-branch: `{ operation, fingerprint, ids }`). */
export interface AppliedLedgerData {
  operation: string;
  fingerprint: string;
  ids: Record<string, unknown>;
  principal?: string;
}

function appliedDataOf(prior: unknown): AppliedLedgerData | null {
  const data = dataOf(prior) as Partial<AppliedLedgerData & { mode: unknown }> | null;
  if (!data || data.mode !== undefined || typeof data.operation !== 'string' || typeof data.fingerprint !== 'string' || !data.ids || typeof data.ids !== 'object') return null;
  return data as AppliedLedgerData;
}

/** The ids of a stored direct answer, for a branch write's replay (apply-on-branch's answer adds its own status). */
export function idsOfDirectAnswer(answer: Record<string, unknown>): Record<string, unknown> {
  const { status: _s, detail: _d, ...ids } = answer;
  return ids;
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

/** Review 35.4 — another principal's request id: refused, without naming what it was used for. */
export function otherPrincipalProblem(requestId: string): ProblemDetails {
  return reusedProblem(requestId, null, false);
}

function modeChangedProblem(requestId: string, detail: string): ProblemDetails {
  return {
    ...problem({ type: ERROR_TYPES.conflict, title: 'Request id used in another write mode', status: 409, detail: `request_mode_changed: ${detail}`, requestId }),
    code: 'request_mode_changed',
  } as ProblemDetails;
}

/** True when a row names a principal and it is not this one (rows from before the review name none). */
export const otherPrincipal = (stored: string | undefined, principal: string): boolean => stored !== undefined && stored !== principal;

/**
 * A direct call whose request id is already in the ledger (`prior` is the
 * stored transaction result): the first answer for the identical direct
 * call, else a 409 that says what happened the first time.
 */
export function directReplay(
  index: IndexDatabase,
  requestId: string,
  operation: string,
  fingerprint: string,
  principal: string,
  prior: unknown,
): { answer: Record<string, unknown> } | ProblemDetails {
  const data = directDataOf(prior);
  if (data) {
    if (otherPrincipal(data.principal, principal)) return otherPrincipalProblem(requestId);
    if (data.operation === operation && data.fingerprint === fingerprint) return { answer: data.answer };
    return reusedProblem(requestId, data.operation, data.operation === operation);
  }
  // Review 35.4 — on a branch a staged-form call applies too (apply-on-branch): the same call
  // answers what it applied, as a direct write answers.
  const applied = appliedDataOf(prior);
  if (applied) {
    if (otherPrincipal(applied.principal, principal)) return otherPrincipalProblem(requestId);
    if (applied.operation === operation && applied.fingerprint === fingerprint) return { answer: { status: 'applied', ...applied.ids } };
    return reusedProblem(requestId, applied.operation, applied.operation === operation);
  }
  // Review 35.4 — a staged call is known by its ledger row (`status: 'staged'`, with its fingerprint)
  // as well as by its staged-write row, which approving or rejecting the proposal removes.
  const stagedData = dataOf(prior);
  const staged = stagedData?.status === 'staged' ? stagedData : null;
  const row = getStagedWriteRow(index, requestId);
  if (staged || row) {
    const storedFingerprint = typeof staged?.fingerprint === 'string' ? staged.fingerprint : undefined;
    // The fingerprint covers the operation too; a row from before fingerprints were stored is matched by operation.
    const sameCall = (row === undefined || row.operation === operation) && (storedFingerprint !== undefined ? storedFingerprint === fingerprint : row !== undefined);
    if (!sameCall) return reusedProblem(requestId, null, false);
    return modeChangedProblem(
      requestId,
      `_request_id ${requestId} was staged for review the first time${row ? ` (${row.operation})` : ''}, so nothing was applied directly; see the Review queue${row ? '' : ' (it has been reviewed since)'}, or mint a fresh ULID to make the change directly`,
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
export function stagedRetryOfDirect(requestId: string, operation: string, fingerprint: string, principal: string, prior: unknown): ProblemDetails | null {
  const data = directDataOf(prior);
  if (!data) return null;
  if (otherPrincipal(data.principal, principal)) return otherPrincipalProblem(requestId);
  if (data.operation !== operation || data.fingerprint !== fingerprint) return reusedProblem(requestId, data.operation, data.operation === operation);
  return modeChangedProblem(
    requestId,
    `_request_id ${requestId} was applied directly the first time (${data.operation}); this retry would only be staged for review. The change is already made; mint a fresh ULID for a new call`,
  );
}

/**
 * Review 35.4 — direct calls with one request id run one after the other in
 * this process, so a retry sent while the first call is still running waits
 * for it and then answers from the ledger, instead of racing it through
 * `validateAsync`/`existing` (which would see the first call's change and
 * answer `unchanged`/`exists` or a validation error for a write that landed).
 */
const directInFlight = new Map<string, Promise<unknown>>();

export async function oneDirectCallAtATime<T>(requestId: string, fn: () => Promise<T>): Promise<T> {
  const before = directInFlight.get(requestId);
  const run = (async () => {
    if (before) await before;
    return fn();
  })();
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  directInFlight.set(requestId, settled);
  try {
    return await run;
  } finally {
    if (directInFlight.get(requestId) === settled) directInFlight.delete(requestId);
  }
}
