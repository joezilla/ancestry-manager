import type { Statement } from 'better-sqlite3';
import type { IndexDatabase } from './database.js';

/**
 * Direct row shape for the staged_writes table (schema.sql lines 81–95).
 * Used by core/staging/{stage,approve,reject,rebuild,list} and by the
 * tx.upsertStagedWrite extension on TransactionContext.
 */
export interface StagedWriteRow {
  request_id: string;
  batch_id: string;
  status: 'proposed' | 'approved' | 'rejected';
  proposed_by_agent: string;
  proposed_at: string;
  target_entity: string | null;
  operation: string;
  file_path: string;
  /**
   * Story 7.3: denormalized from `payload.surety` at stage time for review-
   * queue filtering. NULL for operations without a surety field (e.g.,
   * create_source, update_*_metadata). Populated by stage() in the staging
   * pipeline; not user-settable directly on the row.
   */
  surety: string | null;
}

/**
 * Upsert a single row into staged_writes. Caller is responsible for opening
 * a SQLite transaction if multiple writes must share an atomic boundary
 * (withTransaction does this via tx.upsertStagedWrite).
 */
/**
 * The upsert statement, prepared once per database: a rebuild writes tens of
 * thousands of rows, and a fresh native statement per row piled up native
 * memory until GC got round to the wrappers.
 */
const upsertStatements = new WeakMap<object, Statement<unknown[]>>();

export function upsertStagedWriteRow(idx: IndexDatabase, row: StagedWriteRow): void {
  let stmt = upsertStatements.get(idx.db);
  if (!stmt) {
    stmt = idx.db.prepare<unknown[]>(
      `INSERT INTO staged_writes (
         request_id, batch_id, status, proposed_by_agent, proposed_at,
         target_entity, operation, file_path, surety
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(request_id) DO UPDATE SET
         batch_id = excluded.batch_id,
         status = excluded.status,
         proposed_by_agent = excluded.proposed_by_agent,
         proposed_at = excluded.proposed_at,
         target_entity = excluded.target_entity,
         operation = excluded.operation,
         file_path = excluded.file_path,
         surety = excluded.surety`,
    );
    upsertStatements.set(idx.db, stmt);
  }
  stmt.run(
    row.request_id,
    row.batch_id,
    row.status,
    row.proposed_by_agent,
    row.proposed_at,
    row.target_entity,
    row.operation,
    row.file_path,
    row.surety,
  );
}

/** Delete a row by request_id. No-op if the row does not exist. */
export function deleteStagedWriteRow(idx: IndexDatabase, requestId: string): void {
  idx.db.prepare('DELETE FROM staged_writes WHERE request_id = ?').run(requestId);
}

/** Fetch a single staged_writes row by request_id. */
export function getStagedWriteRow(
  idx: IndexDatabase,
  requestId: string,
): StagedWriteRow | undefined {
  return idx.db
    .prepare<[string], StagedWriteRow>('SELECT * FROM staged_writes WHERE request_id = ?')
    .get(requestId);
}

/**
 * Story 13.6 — fetch all staged_writes rows for a given batch + operation.
 * Used by `attach_to_entity.validateAsync` to detect a sibling
 * `create_attachment` proposal in the same batch (so a chained
 * upload → create_attachment → attach_to_entity flow can validate
 * before the Attachment is in the canonical store). Also used by
 * bulk-reject to find binary-cleanup targets and orphan-risk siblings.
 *
 * Story 13.6 review P8: optional `status` filter pushed into the SQL so
 * callers that want only `proposed` rows don't pay for terminal-status
 * row reads + their staged-file follow-ups.
 */
export function getStagedWritesByBatchAndOperation(
  idx: IndexDatabase,
  batchId: string,
  operation: string,
  status?: 'proposed' | 'approved' | 'rejected',
): StagedWriteRow[] {
  if (status !== undefined) {
    return idx.db
      .prepare<[string, string, string], StagedWriteRow>(
        'SELECT * FROM staged_writes WHERE batch_id = ? AND operation = ? AND status = ?',
      )
      .all(batchId, operation, status);
  }
  return idx.db
    .prepare<[string, string], StagedWriteRow>(
      'SELECT * FROM staged_writes WHERE batch_id = ? AND operation = ?',
    )
    .all(batchId, operation);
}

/** Clear the entire staged_writes table. Used by rebuild(). */
/**
 * Story 20.3 — request ids of every still-`proposed` write in a batch, in the
 * order they were proposed (rowid breaks timestamp ties). Bulk approval of a
 * whole batch applies them in this order, so a write that depends on an
 * earlier one (create_person, then update_person_relations naming it) lands
 * after it.
 */
export function getProposedStagedWriteIdsByBatch(idx: IndexDatabase, batchId: string): string[] {
  return idx.db
    .prepare<[string], { request_id: string }>(
      "SELECT request_id FROM staged_writes WHERE batch_id = ? AND status = 'proposed' ORDER BY proposed_at, rowid",
    )
    .all(batchId)
    .map((r) => r.request_id);
}

export function clearStagedWrites(idx: IndexDatabase): void {
  idx.db.prepare('DELETE FROM staged_writes').run();
}
