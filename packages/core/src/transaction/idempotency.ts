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
 */

const DEFAULT_MAX_PROCESSED = 10_000;

export interface ProcessedRequestRow {
  request_id: string;
  processed_at: string;
  result_json: string;
}

/**
 * Look up a previously-processed request. Returns the stored response or null.
 */
export function getProcessedRequest(
  idx: IndexDatabase,
  requestId: string,
): unknown | null {
  const row = idx.db
    .prepare<[string], ProcessedRequestRow>(
      'SELECT * FROM processed_requests WHERE request_id = ?',
    )
    .get(requestId);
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
  const row = idx.db
    .prepare<[string], ProcessedRequestRow>(
      'SELECT * FROM processed_requests WHERE request_id = ?',
    )
    .get(requestId);
  return row ?? null;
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

  idx.db
    .prepare(
      'INSERT OR REPLACE INTO processed_requests (request_id, processed_at, result_json) VALUES (?, ?, ?)',
    )
    .run(requestId, processedAt, JSON.stringify(response));

  // Bounded retention: keep most recent maxKept entries.
  idx.db
    .prepare(
      `DELETE FROM processed_requests WHERE request_id IN (
         SELECT request_id FROM processed_requests
         ORDER BY processed_at DESC
         LIMIT -1 OFFSET ?
       )`,
    )
    .run(maxKept);
}
