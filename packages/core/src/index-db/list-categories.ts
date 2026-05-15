import type { IndexDatabase } from './database.js';

/**
 * Story 8.3 — distinct `category:`-prefixed tags currently in use across
 * the corpus, with the count of entities carrying each one.
 *
 * Queries `entity_tags` directly (already indexed by `idx_entity_tags_tag`).
 * Results are sorted ascending by tag for stable UI rendering.
 *
 * Solo-user N (≤ ~50 categories in practice); cap defensively at 500 rows.
 * P-MED-1 review patch: `total` is computed via a separate `COUNT(DISTINCT)`
 * so the SPA can surface a "+ more hidden" hint when the limit truncates.
 */

export interface CategoryRow {
  /** Full tag including the `category:` prefix. */
  tag: string;
  /** User-facing label with the `category:` prefix stripped. */
  label: string;
  /** Number of entities currently carrying this tag. */
  count: number;
}

export interface CategoryListResult {
  rows: CategoryRow[];
  /**
   * Total count of distinct category tags in the corpus. May exceed
   * `rows.length` when the limit truncates.
   */
  total: number;
}

const CATEGORY_LIMIT = 500;

export function listCategories(idx: IndexDatabase): CategoryListResult {
  const rows = idx.db
    .prepare<[number], { tag: string; count: number }>(
      `SELECT tag, COUNT(*) as count
       FROM entity_tags
       WHERE tag LIKE 'category:%'
       GROUP BY tag
       ORDER BY tag ASC
       LIMIT ?`,
    )
    .all(CATEGORY_LIMIT);
  const totalRow = idx.db
    .prepare<[], { total: number }>(
      `SELECT COUNT(DISTINCT tag) AS total FROM entity_tags WHERE tag LIKE 'category:%'`,
    )
    .get();
  return {
    rows: rows.map((r) => ({
      tag: r.tag,
      label: r.tag.slice('category:'.length),
      count: r.count,
    })),
    total: totalRow?.total ?? 0,
  };
}
