import type { IndexDatabase } from '../index-db/database.js';

/**
 * Idempotency table operations.
 *
 * Every withTransaction() invocation records its request_id + response in
 * processed_requests. A duplicate call with the same request_id returns the
 * stored response without re-applying the operation.
 *
 * The table is bounded: by default the last MAX_PROCESSED entries are kept;
 * older entries age out. Older retries are extremely unlikely in practice
 * (AI clients don't replay days-old requests).
 *
 * Story 29.5 (git-refs-spec §4) — one ledger for every branch: a branch
 * context's index is registered with `useLedger(branchIndex, mainIndex,
 * branch)`, and every lookup and record on it goes to main's
 * `processed_requests` with the branch. A request id already used on another
 * branch throws `RequestIdReusedError` (409 `request_id_reused`). Call sites
 * keep passing "their" index; unregistered indexes are main.
 */

const DEFAULT_MAX_PROCESSED = 10_000;
const MAIN = 'main';

export interface ProcessedRequestRow {
  request_id: string;
  processed_at: string;
  result_json: string;
  /** Story 29.5 — the branch the request ran on ('main' for rows before 29.5). */
  branch?: string;
}

/** Story 29.5 — a request id used on one branch, replayed on another. */
export class RequestIdReusedError extends Error {
  readonly code = 'request_id_reused';
  readonly status = 409;
  constructor(
    readonly requestId: string,
    readonly branch: string,
    readonly usedOn: string,
  ) {
    super(`_request_id ${requestId} was already used on another branch; mint a fresh ULID for a new call`);
    this.name = 'RequestIdReusedError';
  }
}

const ledgers = new WeakMap<IndexDatabase, { ledger: IndexDatabase; branch: string }>();

/** Story 29.5 — route a branch index's ledger to main's index, recorded with the branch. */
export function useLedger(branchIndex: IndexDatabase, mainIndex: IndexDatabase, branch: string): void {
  if (branchIndex === mainIndex) return;
  ledgers.set(branchIndex, { ledger: mainIndex, branch });
}

export function forgetLedger(branchIndex: IndexDatabase): void {
  ledgers.delete(branchIndex);
}

/** The ledger index and branch for an index (itself and 'main' unless registered). */
export function ledgerOf(idx: IndexDatabase): { ledger: IndexDatabase; branch: string } {
  return ledgers.get(idx) ?? { ledger: idx, branch: MAIN };
}

function rowOf(idx: IndexDatabase, requestId: string): ProcessedRequestRow | null {
  const { ledger, branch } = ledgerOf(idx);
  const row = ledger.db
    .prepare<[string], ProcessedRequestRow>('SELECT * FROM processed_requests WHERE request_id = ?')
    .get(requestId);
  if (!row) return null;
  const usedOn = row.branch ?? MAIN;
  if (usedOn !== branch) throw new RequestIdReusedError(requestId, branch, usedOn);
  return row;
}

/**
 * Look up a previously-processed request. Returns the stored response or null.
 * Throws `RequestIdReusedError` when the id was used on another branch.
 */
export function getProcessedRequest(
  idx: IndexDatabase,
  requestId: string,
): unknown | null {
  const row = rowOf(idx, requestId);
  if (!row) return null;
  return JSON.parse(row.result_json) as unknown;
}

/**
 * Story 7.2: same lookup but returns the row metadata too (no JSON parse).
 * Used by the `onReplay` observability hook in `withTransaction` to
 * surface `processed_at` to the caller without doing a second SELECT.
 */
export function getProcessedRequestRow(
  idx: IndexDatabase,
  requestId: string,
): ProcessedRequestRow | null {
  return rowOf(idx, requestId);
}

/**
 * Record a processed request. Called at the end of every successful
 * withTransaction() invocation. Trims old entries when above the cap.
 */
export function recordProcessedRequest(
  idx: IndexDatabase,
  requestId: string,
  response: unknown,
  opts: { maxKept?: number; now?: string } = {},
): void {
  const maxKept = opts.maxKept ?? DEFAULT_MAX_PROCESSED;
  const processedAt = opts.now ?? new Date().toISOString();
  const { ledger, branch } = ledgerOf(idx);

  ledger.db
    .prepare(
      'INSERT OR REPLACE INTO processed_requests (request_id, processed_at, result_json, branch) VALUES (?, ?, ?, ?)',
    )
    .run(requestId, processedAt, JSON.stringify(response), branch);

  // Bounded retention: keep most recent maxKept entries.
  ledger.db
    .prepare(
      `DELETE FROM processed_requests WHERE request_id IN (
         SELECT request_id FROM processed_requests
         ORDER BY processed_at DESC
         LIMIT -1 OFFSET ?
       )`,
    )
    .run(maxKept);
}
