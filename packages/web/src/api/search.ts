import { apiGet, type ApiOptions, type ApiResult } from './client';

/**
 * Story 8.1 — typed wrapper for `GET /api/search`.
 *
 * Mirrors the core/index-db/search.ts return shape verbatim — `displayName`
 * is camelCase on the wire (pre-snake_case-discipline; see Dev Notes /
 * Completion Notes for the rationale). If/when the wire shape is normalized
 * to snake_case, this file becomes a one-line rename plus the core wrapper.
 */

export interface SearchHit {
  id: string;
  type: 'person' | 'source' | 'artifact' | 'place' | 'event' | 'smart_group';
  displayName: string | null;
  /** FTS5 snippet around the matched text; contains `<mark>…</mark>` highlights. */
  snippet: string;
  /** FTS5 relevance score; lower = more relevant by default ranking. */
  rank: number;
}

export interface SearchHitsResponse {
  hits: SearchHit[];
}

export interface SearchArgs {
  text: string;
  limit?: number | undefined;
}

/**
 * Fire one search request. `opts.signal` is plumbed through to `apiGet` so
 * TanStack Query's stale-query cancellation (Story 8.1 AC11) actually aborts
 * the underlying `fetch`.
 */
export function searchEntities(
  args: SearchArgs,
  opts?: ApiOptions,
): Promise<ApiResult<SearchHitsResponse>> {
  const params = new URLSearchParams({ text: args.text });
  if (args.limit !== undefined) params.set('limit', String(args.limit));
  return apiGet<SearchHitsResponse>(`/api/search?${params.toString()}`, opts);
}
