import type { IndexDatabase } from './database.js';
import type { EntityType } from '../types/id.js';

export interface SearchHit {
  id: string;
  type: EntityType;
  displayName: string | null;
  /** Snippet around the matched text with `<mark>` highlights inserted by FTS5. */
  snippet: string;
  /** FTS5 relevance score; lower = more relevant by default ranking. */
  rank: number;
}

export interface SearchOptions {
  /** Limit number of results. Default 50. */
  limit?: number;
  /** Filter results by entity type. */
  type?: EntityType;
}

/**
 * Full-text search across entity bodies + display names using SQLite FTS5.
 *
 * The query string is passed through to FTS5's query syntax — supports
 * phrase matching `"exact phrase"`, boolean operators (AND, OR, NOT), and
 * prefix matching `john*`. See https://sqlite.org/fts5.html#full_text_query_syntax.
 *
 * Caller is responsible for sanitizing user input if the query string comes
 * from an untrusted source. For MVP (localhost-only, single-user), this is
 * the user typing their own query.
 */
export function search(idx: IndexDatabase, query: string, opts: SearchOptions = {}): SearchHit[] {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 500);
  const typeClause = opts.type ? 'AND entity_fts.type = ?' : '';
  const params: unknown[] = [query];
  if (opts.type) params.push(opts.type);
  params.push(limit);

  const rows = idx.db
    .prepare<unknown[], {
      id: string;
      type: EntityType;
      display_name: string | null;
      snippet: string;
      rank: number;
    }>(`
      SELECT
        entity_fts.id AS id,
        entity_fts.type AS type,
        entities.display_name AS display_name,
        snippet(entity_fts, 3, '<mark>', '</mark>', '…', 16) AS snippet,
        rank
      FROM entity_fts
      LEFT JOIN entities ON entity_fts.id = entities.id
      WHERE entity_fts MATCH ?
      ${typeClause}
      ORDER BY rank
      LIMIT ?
    `)
    .all(...params);

  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    displayName: r.display_name,
    snippet: r.snippet,
    rank: r.rank,
  }));
}
