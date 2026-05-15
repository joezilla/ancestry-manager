import { apiGet, type ApiOptions, type ApiResult } from './client';

/**
 * Story 8.3 — typed wrapper for `GET /api/categories`.
 *
 * Returns distinct `category:`-prefixed tags in use, with counts. The
 * `label` field is the user-facing tag with the prefix stripped (e.g.,
 * `family/reppot` for `category:family/reppot`).
 */

export interface CategoryRow {
  tag: string;
  label: string;
  count: number;
}

export interface CategoriesResponse {
  rows: CategoryRow[];
  total: number;
}

export function listCategories(
  opts?: ApiOptions,
): Promise<ApiResult<CategoriesResponse>> {
  return apiGet<CategoriesResponse>('/api/categories', opts);
}

/**
 * Story 8.3 — wrapper for the existing `GET /api/query` with the new
 * `category_prefix` filter. Returns matching entities; the SPA's category
 * browse page renders them as `<EntityLink>` rows grouped by type.
 */

export interface QueryEntitiesByCategoryArgs {
  category_prefix: string;
  limit?: number | undefined;
  offset?: number | undefined;
}

export interface EntityQueryRow {
  id: string;
  type: 'person' | 'source' | 'artifact' | 'place' | 'event' | 'smart_group';
  display_name: string | null;
  visibility: 'private' | 'family_only' | 'public';
  created: string;
  updated: string;
  tags: string[];
}

export interface EntityQueryResponse {
  rows: EntityQueryRow[];
  total: number;
}

export function queryEntitiesByCategory(
  args: QueryEntitiesByCategoryArgs,
  opts?: ApiOptions,
): Promise<ApiResult<EntityQueryResponse>> {
  const params = new URLSearchParams();
  params.set('category_prefix', args.category_prefix);
  if (args.limit !== undefined) params.set('limit', String(args.limit));
  if (args.offset !== undefined) params.set('offset', String(args.offset));
  return apiGet<EntityQueryResponse>(`/api/query?${params.toString()}`, opts);
}
