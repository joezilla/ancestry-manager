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

/**
 * Story 14.3 — full-text search over the `attachment_text` FTS5 virtual
 * table. Returns one hit per matching PAGE (not per attachment), enabling
 * page-deep-linked results in Story 14.6's search UI.
 *
 * `snippet()` arguments mirror entity_fts: column index 2 is `content` (the
 * only indexed column), 16-token context around the match, `<mark>` markers.
 */
export interface AttachmentHit {
  /** AT-<ULID> — joins to the Attachment entity. */
  attachmentId: string;
  /** 1-based page number within the source PDF (or transcript page, future). */
  pageNumber: number;
  /** Snippet with FTS5 `<mark>` markers around the matching token. */
  snippet: string;
  /** FTS5 relevance score; lower = more relevant. */
  rank: number;
  /** Joins to the Attachment entity's `extracted_text_sha256` frontmatter field. */
  sha256OfContent: string;
}

export interface SearchAttachmentsOptions {
  /** Limit number of results. Default 50, max 500. */
  limit?: number;
}

/**
 * Full-text search across `attachment_text`. Story 14.6 wires this into the
 * `/api/search` route + UI; until then it's a library-only function.
 *
 * The query string is passed through to FTS5's query syntax — supports
 * phrase matching `"exact phrase"`, boolean operators (AND, OR, NOT), and
 * prefix matching `john*`. See https://sqlite.org/fts5.html#full_text_query_syntax.
 *
 * Caller is responsible for sanitizing user input. Unbalanced quotes, lone
 * `*`, dangling `OR` / `NEAR` throw SQLite syntax errors that surface to
 * the user as a 500. Story 14.6's route layer should re-use whatever
 * sanitization `/api/search` (Story 8.1) applies.
 */
export function searchAttachments(
  idx: IndexDatabase,
  query: string,
  opts: SearchAttachmentsOptions = {},
): AttachmentHit[] {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 500);
  const rows = idx.db
    .prepare<unknown[], {
      attachment_id: string;
      page_number: number;
      snippet: string;
      rank: number;
      sha256_of_content: string;
    }>(`
      SELECT
        attachment_id,
        page_number,
        snippet(attachment_text, 2, '<mark>', '</mark>', '…', 16) AS snippet,
        rank,
        sha256_of_content
      FROM attachment_text
      WHERE attachment_text MATCH ?
      ORDER BY rank
      LIMIT ?
    `)
    .all(query, limit);

  return rows.map((r) => ({
    attachmentId: r.attachment_id,
    pageNumber: r.page_number,
    snippet: r.snippet,
    rank: r.rank,
    sha256OfContent: r.sha256_of_content,
  }));
}
