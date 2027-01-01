import type { IndexDatabase } from '../index-db/database.js';
import type { StagedWriteRow } from '../index-db/staged-writes.js';
import type { StagedWriteStatus } from './types.js';
import { ARTIFACT_ID_PREFIXES } from '../ids/index.js';

export interface ListFilter {
  /** Match one status or any of several. */
  status?: StagedWriteStatus | StagedWriteStatus[];
  batchId?: string;
  targetEntity?: string;
  /**
   * Story 7.3: substring match on `proposed_by_agent` (the
   * `<model>@<version>/<prompt_template_id>` string). Case-sensitive —
   * agent identities are deterministic.
   */
  proposedByAgent?: string;
  /**
   * Story 7.3: translates to a `target_entity LIKE '<PREFIX>-%'` filter.
   * Prefix map: `person → P`, `source → S`, `artifact → A`, `place → PL`,
   * `event → E`.
   */
  entityType?: 'person' | 'source' | 'artifact' | 'place' | 'event';
  /**
   * Story 7.3: exact match on the denormalized `surety` column. Rows
   * without a surety in their payload (e.g., create_source) have NULL
   * here and are excluded when a non-null filter is supplied. Story 7.3
   * review patch P3: `'certain'` is no longer accepted — FR44 prohibits
   * AI peers from creating Conclusion-level surety.
   */
  surety?: 'negligible' | 'low' | 'medium' | 'high';
  /** Pagination — default 50, clamped to [1, 500]. */
  limit?: number;
  offset?: number;
}

/** Story 35.5: an artifact is `AR-` or the legacy `A-`; both are matched. */
const ENTITY_TYPE_PREFIXES: Record<NonNullable<ListFilter['entityType']>, readonly string[]> = {
  person: ['P'],
  source: ['S'],
  artifact: ARTIFACT_ID_PREFIXES,
  place: ['PL'],
  event: ['E'],
};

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
  // Story 7.3: new filters.
  if (filter.proposedByAgent) {
    // Story 7.3 review patch P5: escape LIKE wildcards (%, _, \) in the
    // user-typed substring so a user typing '%' doesn't match every row.
    const escaped = filter.proposedByAgent
      .replace(/\\/g, '\\\\')
      .replace(/%/g, '\\%')
      .replace(/_/g, '\\_');
    clauses.push("proposed_by_agent LIKE '%' || ? || '%' ESCAPE '\\'");
    params.push(escaped);
  }
  if (filter.entityType) {
    const prefixes = ENTITY_TYPE_PREFIXES[filter.entityType];
    // Story 7.3 review patch P6: GLOB is case-sensitive in SQLite; LIKE is
    // case-insensitive by default. Using GLOB protects against any
    // lowercase ULIDs ever leaking in via import/migration.
    clauses.push(`(${prefixes.map(() => "target_entity GLOB ? || '-*'").join(' OR ')})`);
    params.push(...prefixes);
  }
  if (filter.surety) {
    clauses.push('surety = ?');
    params.push(filter.surety);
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
