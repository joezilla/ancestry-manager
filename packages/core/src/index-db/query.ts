import type { IndexDatabase } from './database.js';
import type { EntityType } from '../types/id.js';
import { slugifyDisplayName } from '../slug/index.js';

/**
 * Row returned by the entities table. Mirrors the columns in schema.sql plus
 * two Story 3.1 additions surfaced via JOIN/projection — `source_type` (only
 * non-null for `type='source'`) and `tags` (aggregated from `entity_tags`).
 *
 * `tags` is always a real array — never null — so SPA code never branches on
 * the empty case for chip-rendering.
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
  source_type: string | null;
  tags: string[];
}

/** Raw row shape as SQLite returns it — tags arrive as a JSON string. */
interface RawEntityRow {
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
  source_type: string | null;
  /** JSON-encoded `string[]` from `json_group_array`, or null when no tags. */
  tags_json: string | null;
}

/**
 * Story 3.1: shared SELECT clause + LEFT JOIN that aggregates per-entity tags
 * into a JSON array. SQLite's `json_group_array` is FTS5/JSON1-built-in (the
 * extension is enabled by default in better-sqlite3 builds we ship). Returning
 * an aggregate column from a non-grouped SELECT requires `GROUP BY entities.id`
 * — included below.
 */
const SELECT_WITH_TAGS = `
  SELECT
    entities.id, entities.type, entities.schema_version, entities.display_name,
    entities.visibility, entities.created, entities.updated,
    entities.created_by_kind, entities.created_by_agent,
    entities.updated_by_kind, entities.updated_by_agent,
    entities.ancestry_record_id, entities.file_path, entities.source_type,
    json_group_array(entity_tags.tag) FILTER (WHERE entity_tags.tag IS NOT NULL) AS tags_json
  FROM entities
  LEFT JOIN entity_tags ON entity_tags.entity_id = entities.id
`;

/** Decode the raw row's `tags_json` string into a real `EntityRow`. */
function decodeRow(raw: RawEntityRow): EntityRow {
  let tags: string[] = [];
  if (raw.tags_json !== null) {
    try {
      const parsed: unknown = JSON.parse(raw.tags_json);
      if (Array.isArray(parsed)) {
        tags = parsed.filter((t): t is string => typeof t === 'string');
      }
    } catch {
      // FILTER (WHERE …) excludes NULLs; a literal "[]" string is the
      // expected no-tags shape and parses cleanly. Anything malformed here
      // means the DB is corrupt; treat as empty rather than fail-the-query.
    }
  }
  const { tags_json: _drop, ...rest } = raw;
  return { ...rest, tags };
}

/**
 * Fetch a single entity row by stable ID. Includes `source_type` and `tags`.
 */
export function getEntityRow(idx: IndexDatabase, id: string): EntityRow | undefined {
  const raw = idx.db
    .prepare<[string], RawEntityRow>(`${SELECT_WITH_TAGS} WHERE entities.id = ? GROUP BY entities.id`)
    .get(id);
  return raw ? decodeRow(raw) : undefined;
}

export type QueryOrderBy =
  | 'updated_desc'
  | 'updated_asc'
  | 'created_desc'
  | 'created_asc'
  | 'id'
  | 'display_name_asc'
  | 'display_name_desc';

export interface QueryFilter {
  type?: EntityType;
  /** Match by tag (entity must have at least one of these tags). */
  tags?: string[];
  /** Updated on or after this timestamp (ISO 8601). */
  updatedSince?: string;
  /** Original Ancestry record ID match (FR31). */
  ancestryRecordId?: string;
  /**
   * Story 5.3 — match entities whose `slugifyDisplayName(display_name)`
   * equals this value. The filter applies AFTER SQLite row selection (no
   * SQL function available); it's intended for the disambiguation flow
   * which expects ≤O(matching-names) rows.
   */
  slug?: string;
  limit?: number;
  offset?: number;
  /** Sort order. */
  orderBy?: QueryOrderBy;
}

/**
 * Build the WHERE clauses + params from a QueryFilter. Shared by
 * `queryEntities` and `countEntities` so both honor the same predicate.
 */
function buildWhere(filter: QueryFilter): { sql: string; params: unknown[] } {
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

  const sql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return { sql, params };
}

/**
 * Structured query over the entities table. Returns rows; full-entity loading
 * (re-reading the markdown file) is the caller's responsibility.
 *
 * Story 5.3: when `filter.slug` is set, the SQL still matches by the other
 * filters (type/tags/etc.) and rows are post-filtered in JS by comparing
 * `slugifyDisplayName(display_name) === filter.slug`. We don't ship a SQLite
 * function for slugification (would need shared C between TS and SQLite); the
 * disambiguation flow expects a small bounded result set per name.
 */
export function queryEntities(idx: IndexDatabase, filter: QueryFilter = {}): EntityRow[] {
  const { sql: where, params } = buildWhere(filter);
  const order = orderClause(filter.orderBy ?? 'updated_desc');

  // Slug post-filter: hoist limit/offset out of SQL so we can apply them
  // AFTER the slug match (otherwise pagination would be over the wrong set).
  const slug = filter.slug;
  const sqlLimit = slug !== undefined
    ? '' // fetch all matching rows for the other predicates; slice in JS after slug filter
    : filter.limit !== undefined ? `LIMIT ${Math.floor(filter.limit)}` : 'LIMIT 200';
  const sqlOffset = slug !== undefined
    ? ''
    : filter.offset !== undefined ? `OFFSET ${Math.floor(filter.offset)}` : '';

  // Story 3.1: SELECT_WITH_TAGS joins entity_tags via LEFT JOIN + json_group_array.
  // The GROUP BY collapses the join rows back to one per entity. The ORDER BY
  // applies AFTER aggregation (correct for our pagination).
  const sql = `${SELECT_WITH_TAGS} ${where} GROUP BY entities.id ${order} ${sqlLimit} ${sqlOffset}`;
  const rows = idx.db
    .prepare<unknown[], RawEntityRow>(sql)
    .all(...params)
    .map(decodeRow);

  if (slug === undefined) return rows;

  const matching = rows.filter(
    (r) => r.display_name !== null && slugifyDisplayName(r.display_name) === slug,
  );
  const start = filter.offset !== undefined ? Math.floor(filter.offset) : 0;
  const end = filter.limit !== undefined ? start + Math.floor(filter.limit) : matching.length;
  return matching.slice(start, end);
}

/**
 * Count entities matching the same WHERE clause as `queryEntities`. Used by
 * the HTTP `/api/query` endpoint to return paginated totals without making the
 * UI fetch every row.
 *
 * Story 5.3: when `filter.slug` is set, count post-filters in JS the same way
 * `queryEntities` does — the total must reflect the slug match, not the broader
 * SQL predicate.
 */
export function countEntities(idx: IndexDatabase, filter: QueryFilter = {}): number {
  if (filter.slug !== undefined) {
    // Reuse queryEntities's slug post-filter by running it with limit
    // expanded to "all matching" — the JS filter is fast for our v0.5 scale.
    const { sql: where, params } = buildWhere(filter);
    const order = orderClause(filter.orderBy ?? 'updated_desc');
    const sql = `${SELECT_WITH_TAGS} ${where} GROUP BY entities.id ${order}`;
    const rows = idx.db.prepare<unknown[], RawEntityRow>(sql).all(...params).map(decodeRow);
    return rows.filter(
      (r) => r.display_name !== null && slugifyDisplayName(r.display_name) === filter.slug,
    ).length;
  }
  const { sql: where, params } = buildWhere(filter);
  const row = idx.db
    .prepare<unknown[], { count: number }>(`SELECT COUNT(*) AS count FROM entities ${where}`)
    .get(...params);
  return row?.count ?? 0;
}

function orderClause(order: QueryOrderBy): string {
  // Every variant appends `entities.id ASC` as a stable secondary sort so
  // rows with identical primary-sort values don't shuffle across pages
  // (which would cause pagination to duplicate or drop rows).
  switch (order) {
    case 'updated_desc':
      return 'ORDER BY entities.updated DESC, entities.id ASC';
    case 'updated_asc':
      return 'ORDER BY entities.updated ASC, entities.id ASC';
    case 'created_desc':
      return 'ORDER BY entities.created DESC, entities.id ASC';
    case 'created_asc':
      return 'ORDER BY entities.created ASC, entities.id ASC';
    case 'id':
      return 'ORDER BY entities.id ASC';
    case 'display_name_asc':
      // NULLs sort last in BOTH directions (predictable UX: unnamed entities
      // never appear at the top of the alphabetical list). NOCASE makes the
      // sort case-insensitive so 'Alice', 'bob', 'Charlie' interleave correctly.
      // ASCII-only — non-ASCII names sort by byte value (deferred).
      return 'ORDER BY entities.display_name IS NULL, entities.display_name COLLATE NOCASE ASC, entities.id ASC';
    case 'display_name_desc':
      return 'ORDER BY entities.display_name IS NULL, entities.display_name COLLATE NOCASE DESC, entities.id ASC';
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
 * Same as `getBacklinks` but JOINs `entities` to include the source entity's
 * `display_name`. Avoids the N+1 query the SPA would otherwise need to render
 * friendly entity names. `displayName` is null when the source entity has no
 * display_name OR when there's no `entities` row for the source_id (a
 * dangling backlink, theoretically impossible but defensively handled).
 *
 * Used by `GET /api/get_backlinks` (Story 2.4) to power the `EntityLink`
 * primitive's friendly-name rendering.
 */
export function getBacklinksWithDisplayNames(
  idx: IndexDatabase,
  targetId: string,
): Array<{ sourceId: string; linkKind: 'explicit' | 'tag_match'; displayName: string | null }> {
  return idx.db
    .prepare<
      [string],
      {
        source_id: string;
        link_kind: 'explicit' | 'tag_match';
        display_name: string | null;
      }
    >(
      `SELECT b.source_id, b.link_kind, e.display_name
         FROM entity_backlinks b
         LEFT JOIN entities e ON b.source_id = e.id
        WHERE b.target_id = ?
        ORDER BY b.source_id`,
    )
    .all(targetId)
    .map((r) => ({
      sourceId: r.source_id,
      linkKind: r.link_kind,
      displayName: r.display_name,
    }));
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
