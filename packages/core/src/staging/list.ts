import type { IndexDatabase } from '../index-db/database.js';
import type { StagedWriteRow } from '../index-db/staged-writes.js';
import type { StagedWriteStatus } from './types.js';

export interface ListFilter {
  /** Match one status or any of several. */
  status?: StagedWriteStatus | StagedWriteStatus[];
  batchId?: string;
  targetEntity?: string;
  /** Pagination — default 50, clamped to [1, 500]. */
  limit?: number;
  offset?: number;
}

export interface ListResult {
  rows: StagedWriteRow[];
  /** Total matching rows ignoring pagination. */
  total: number;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

/**
 * Query `staged_writes` filtered by status / batch / target_entity. Ordered
 * by `proposed_at DESC`. Used by Story 1.9's `list_staged_writes` MCP tool.
 */
export function list(index: IndexDatabase, filter: ListFilter = {}): ListResult {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filter.status) {
    const statuses = Array.isArray(filter.status) ? filter.status : [filter.status];
    if (statuses.length > 0) {
      const placeholders = statuses.map(() => '?').join(',');
      clauses.push(`status IN (${placeholders})`);
      params.push(...statuses);
    }
  }
  if (filter.batchId) {
    clauses.push('batch_id = ?');
    params.push(filter.batchId);
  }
  if (filter.targetEntity) {
    clauses.push('target_entity = ?');
    params.push(filter.targetEntity);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const total =
    index.db
      .prepare<unknown[], { c: number }>(`SELECT COUNT(*) AS c FROM staged_writes ${where}`)
      .get(...params)?.c ?? 0;

  const limit = clampLimit(filter.limit);
  const offset = Math.max(0, Math.floor(filter.offset ?? 0));

  const rows = index.db
    .prepare<unknown[], StagedWriteRow>(
      `SELECT * FROM staged_writes ${where} ORDER BY proposed_at DESC, request_id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset);

  return { rows, total };
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_LIMIT;
  const floored = Math.floor(limit);
  if (Number.isNaN(floored) || floored < 1) return 1;
  if (floored > MAX_LIMIT) return MAX_LIMIT;
  return floored;
}
