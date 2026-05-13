import type { IndexDatabase } from './database.js';

/**
 * Story 7.1 — batches table CRUD.
 *
 * The `batches` table (defined in schema.sql at the "Story 7.1 reservation"
 * comment) tracks AI-peer batch lifecycle:
 *   - `start_batch` inserts a row with finished_at = NULL.
 *   - `end_batch` UPDATEs finished_at; the row becomes immutable thereafter.
 *   - `list_batches` reads paginated rows for the review queue UI.
 *
 * `total_writes` is a cached counter incremented in-transaction with each
 * staging-row write (Story 7.1 Task 7). It counts STAGES, not approvals —
 * approve/reject do not bump it.
 *
 * The `batches` table is OPT-IN. Callers passing a free-form `_batch_id`
 * (e.g., the Story 6.3 inbox bulk-tag flow's per-Apply ULID) never insert
 * here, and the open-batch invariant enforcement skips ids not present in
 * the table — preserving F6/F8 backwards compatibility.
 */
export interface BatchRow {
  batch_id: string;
  description: string | null;
  started_by_agent: string;
  started_at: string;
  finished_at: string | null;
  total_writes: number;
}

export interface CreateBatchArgs {
  batch_id: string;
  description: string | null;
  started_by_agent: string;
  started_at: string;
}

/**
 * Story 7.1 review P6: typed error for duplicate batch_id so HTTP routes
 * can map to 409 cleanly instead of an unhandled 500.
 */
export class DuplicateBatchError extends Error {
  constructor(public readonly batchId: string) {
    super(`batches: duplicate batch_id ${batchId}`);
    this.name = 'DuplicateBatchError';
  }
}

/**
 * Insert a new batches row. Throws `DuplicateBatchError` if `batch_id`
 * already exists (UNIQUE / PRIMARY KEY constraint).
 */
export function createBatch(idx: IndexDatabase, args: CreateBatchArgs): void {
  try {
    idx.db
      .prepare(
        `INSERT INTO batches (batch_id, description, started_by_agent, started_at, finished_at, total_writes)
         VALUES (?, ?, ?, ?, NULL, 0)`,
      )
      .run(args.batch_id, args.description, args.started_by_agent, args.started_at);
  } catch (err) {
    // P7 review patch: match any SQLITE_CONSTRAINT_* (PRIMARYKEY today;
    // UNIQUE if the schema ever changes shape). The narrow PRIMARYKEY-only
    // check would silently re-throw a raw SqliteError on a UNIQUE
    // collision after a future migration.
    const code = (err as { code?: string }).code;
    if (typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT_')) {
      throw new DuplicateBatchError(args.batch_id);
    }
    throw err;
  }
}

/**
 * Update `finished_at` IFF the batch exists AND is not already finished.
 * Returns true when a row was actually flipped; false otherwise.
 * The caller distinguishes 404 (no row) vs 409 (already finished) by
 * fetching the row before calling this — `finishBatch` alone cannot.
 */
export function finishBatch(
  idx: IndexDatabase,
  batchId: string,
  finishedAt: string,
): boolean {
  const result = idx.db
    .prepare('UPDATE batches SET finished_at = ? WHERE batch_id = ? AND finished_at IS NULL')
    .run(finishedAt, batchId);
  return result.changes > 0;
}

/** Fetch a single batches row by id. Returns undefined if not present. */
export function getBatch(idx: IndexDatabase, batchId: string): BatchRow | undefined {
  // P13 review patch: explicit columns matching listBatches' projection.
  // `SELECT *` is fragile to schema reorder / additive columns; both
  // readers must agree.
  return idx.db
    .prepare<[string], BatchRow>(
      `SELECT batch_id, description, started_by_agent, started_at, finished_at, total_writes
         FROM batches WHERE batch_id = ?`,
    )
    .get(batchId);
}

export interface ListBatchesArgs {
  status?: 'open' | 'closed' | 'all';
  limit?: number;
  offset?: number;
}

export interface ListBatchesResult {
  rows: BatchRow[];
  total: number;
}

/**
 * Paginated batch listing. Sorted by started_at DESC, batch_id DESC (the
 * secondary key guarantees stable pagination across ties).
 */
export function listBatches(idx: IndexDatabase, args: ListBatchesArgs = {}): ListBatchesResult {
  const status = args.status ?? 'all';
  const limit = args.limit ?? 50;
  const offset = args.offset ?? 0;

  const where =
    status === 'open'
      ? 'WHERE finished_at IS NULL'
      : status === 'closed'
        ? 'WHERE finished_at IS NOT NULL'
        : '';

  const rows = idx.db
    .prepare<[number, number], BatchRow>(
      `SELECT batch_id, description, started_by_agent, started_at, finished_at, total_writes
         FROM batches
         ${where}
        ORDER BY started_at DESC, batch_id DESC
        LIMIT ? OFFSET ?`,
    )
    .all(limit, offset);

  const totalRow = idx.db
    .prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM batches ${where}`)
    .get();

  return { rows, total: totalRow?.count ?? 0 };
}

/**
 * Increment `total_writes` for the matching OPEN row. Returns the number
 * of rows affected:
 *   - 1: the batch existed and was open; counter bumped.
 *   - 0: the batch didn't exist (legacy free-form `_batch_id`) OR was
 *     already closed. P1 review patch: the `finished_at IS NULL` guard
 *     prevents in-flight stages that passed the open-batch check from
 *     bumping a batch that closed in the interim. The 0-return is a
 *     soft signal — staging row is durable; the count is just an
 *     accounting line. Caller logs warn-level.
 *
 * The caller is responsible for transactional grouping with the staging
 * write — see Story 7.1 Task 7 and deferred-work entry D4.
 */
export function incrementBatchWriteCount(idx: IndexDatabase, batchId: string): number {
  const result = idx.db
    .prepare(
      'UPDATE batches SET total_writes = total_writes + 1 WHERE batch_id = ? AND finished_at IS NULL',
    )
    .run(batchId);
  return result.changes;
}

/** Clear all batches rows. Used by index rebuild / tests. */
export function clearBatches(idx: IndexDatabase): void {
  idx.db.prepare('DELETE FROM batches').run();
}
