import type { IndexDatabase } from './database.js';
import type { EntityType } from '../types/id.js';

/**
 * Row returned by the entities table. Mirrors the columns in schema.sql.
 */
export interface EntityRow {
  id: string;
  type: EntityType;
  schema_version: number;
  display_name: string | null;
  visibility: 'private' | 'family_only' | 'public';
  created: string;
  updated: string;
  created_by_kind: 'human' | 'agent';
  created_by_agent: string | null;
  updated_by_kind: 'human' | 'agent';
  updated_by_agent: string | null;
  ancestry_record_id: string | null;
  file_path: string;
}

/**
 * Fetch a single entity row by stable ID.
 */
export function getEntityRow(idx: IndexDatabase, id: string): EntityRow | undefined {
  return idx.db
    .prepare<[string], EntityRow>('SELECT * FROM entities WHERE id = ?')
    .get(id);
}

export interface QueryFilter {
  type?: EntityType;
  /** Match by tag (entity must have at least one of these tags). */
  tags?: string[];
  /** Updated on or after this timestamp (ISO 8601). */
  updatedSince?: string;
  /** Original Ancestry record ID match (FR31). */
  ancestryRecordId?: string;
  limit?: number;
  offset?: number;
  /** Sort order. */
  orderBy?: 'updated_desc' | 'updated_asc' | 'created_desc' | 'created_asc' | 'id';
}

/**
 * Structured query over the entities table. Returns rows; full-entity loading
 * (re-reading the markdown file) is the caller's responsibility.
 */
export function queryEntities(idx: IndexDatabase, filter: QueryFilter = {}): EntityRow[] {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filter.type) {
    clauses.push('entities.type = ?');
    params.push(filter.type);
  }
  if (filter.updatedSince) {
    clauses.push('entities.updated >= ?');
    params.push(filter.updatedSince);
  }
  if (filter.ancestryRecordId) {
    clauses.push('entities.ancestry_record_id = ?');
    params.push(filter.ancestryRecordId);
  }
  if (filter.tags && filter.tags.length > 0) {
    const placeholders = filter.tags.map(() => '?').join(',');
    clauses.push(
      `entities.id IN (SELECT entity_id FROM entity_tags WHERE tag IN (${placeholders}))`,
    );
    params.push(...filter.tags);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const order = orderClause(filter.orderBy ?? 'updated_desc');
  const limit = filter.limit ? `LIMIT ${Math.floor(filter.limit)}` : 'LIMIT 200';
  const offset = filter.offset ? `OFFSET ${Math.floor(filter.offset)}` : '';

  const sql = `SELECT * FROM entities ${where} ${order} ${limit} ${offset}`;
  return idx.db.prepare<unknown[], EntityRow>(sql).all(...params);
}

function orderClause(order: NonNullable<QueryFilter['orderBy']>): string {
  switch (order) {
    case 'updated_desc':
      return 'ORDER BY entities.updated DESC';
    case 'updated_asc':
      return 'ORDER BY entities.updated ASC';
    case 'created_desc':
      return 'ORDER BY entities.created DESC';
    case 'created_asc':
      return 'ORDER BY entities.created ASC';
    case 'id':
      return 'ORDER BY entities.id ASC';
  }
}

/**
 * Return all entities that reference the given entity via explicit
 * `[[type:ID]]` syntax or tag-match.
 */
export function getBacklinks(
  idx: IndexDatabase,
  targetId: string,
): Array<{ sourceId: string; linkKind: 'explicit' | 'tag_match' }> {
  return idx.db
    .prepare<[string], { source_id: string; link_kind: 'explicit' | 'tag_match' }>(
      'SELECT source_id, link_kind FROM entity_backlinks WHERE target_id = ? ORDER BY source_id',
    )
    .all(targetId)
    .map((r) => ({ sourceId: r.source_id, linkKind: r.link_kind }));
}

/**
 * Count entities by type. Useful for the dashboard's triage queue surface.
 */
export function countByType(idx: IndexDatabase): Record<EntityType, number> {
  const rows = idx.db
    .prepare<[], { type: EntityType; count: number }>(
      'SELECT type, COUNT(*) as count FROM entities GROUP BY type',
    )
    .all();
  const result: Record<EntityType, number> = {
    person: 0,
    source: 0,
    artifact: 0,
    place: 0,
    event: 0,
  };
  for (const row of rows) {
    result[row.type] = row.count;
  }
  return result;
}
