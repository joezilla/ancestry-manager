import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  type ApiOptions,
  type ApiResult,
} from './client';

/**
 * Story 8.2 — typed wrapper for the Smart Groups HTTP routes.
 *
 * Wire shape uses `snake_case` (server convention; FR boundary discipline per
 * project-context.md Top-10 Rule 4). The SPA refers to fields by their wire
 * names verbatim — no camelCase translation.
 */

export interface SmartGroupSummary {
  id: string;
  name: string;
  description?: string | undefined;
  query: { text: string };
  created: string;
  updated: string;
}

export interface SmartGroupDetail extends SmartGroupSummary {}

export interface CreateSmartGroupArgs {
  name: string;
  description?: string | undefined;
  query: { text: string };
}

export interface UpdateSmartGroupArgs {
  name?: string | undefined;
  description?: string | undefined;
  query?: { text: string } | undefined;
}

export interface CreateSmartGroupResponse {
  smart_group_id: string;
  name: string;
  description?: string | undefined;
  query: { text: string };
  commit_sha: string;
  replayed: boolean;
}

export interface UpdateSmartGroupResponse {
  smart_group_id: string;
  name: string;
  description?: string | undefined;
  query: { text: string };
  fields_changed: string[];
  commit_sha: string;
  replayed: boolean;
}

export interface DeleteSmartGroupResponse {
  deleted: true;
  smart_group_id: string;
  commit_sha: string;
  replayed: boolean;
}

export interface ListSmartGroupsResponse {
  rows: SmartGroupSummary[];
  total: number;
}

export interface ListSmartGroupsArgs {
  limit?: number | undefined;
  offset?: number | undefined;
}

export function listSmartGroups(
  args: ListSmartGroupsArgs = {},
  opts?: ApiOptions,
): Promise<ApiResult<ListSmartGroupsResponse>> {
  const params = new URLSearchParams();
  if (args.limit !== undefined) params.set('limit', String(args.limit));
  if (args.offset !== undefined) params.set('offset', String(args.offset));
  const qs = params.toString();
  return apiGet<ListSmartGroupsResponse>(
    qs.length > 0 ? `/api/smart_groups?${qs}` : '/api/smart_groups',
    opts,
  );
}

export function getSmartGroup(
  id: string,
  opts?: ApiOptions,
): Promise<ApiResult<SmartGroupDetail>> {
  return apiGet<SmartGroupDetail>(`/api/smart_groups/${encodeURIComponent(id)}`, opts);
}

export function createSmartGroup(
  args: CreateSmartGroupArgs,
  opts?: ApiOptions,
): Promise<ApiResult<CreateSmartGroupResponse>> {
  return apiPost<CreateSmartGroupArgs, CreateSmartGroupResponse>('/api/smart_groups', args, opts);
}

export function updateSmartGroup(
  id: string,
  args: UpdateSmartGroupArgs,
  opts?: ApiOptions,
): Promise<ApiResult<UpdateSmartGroupResponse>> {
  return apiPatch<UpdateSmartGroupArgs, UpdateSmartGroupResponse>(
    `/api/smart_groups/${encodeURIComponent(id)}`,
    args,
    opts,
  );
}

export function deleteSmartGroup(
  id: string,
  opts?: ApiOptions,
): Promise<ApiResult<DeleteSmartGroupResponse>> {
  return apiDelete<DeleteSmartGroupResponse>(
    `/api/smart_groups/${encodeURIComponent(id)}`,
    opts,
  );
}

// Story 8.5 — slug-resolution response shape from
// GET /api/smart_groups?slug=…. Returns rows[] + match_count so the caller
// can distinguish unique-match (count=1), not-found (count=0), and ambiguous
// (count>=2) without three separate endpoints. Mirrors the server route's
// 200-OK-for-all-three contract (AC #2).
export interface SmartGroupsBySlugResponse {
  rows: SmartGroupDetail[];
  match_count: number;
}

/**
 * Story 8.5 — resolve a slug to its Smart Group(s). The slug is the canonical
 * `slugifyDisplayName(smart_group.name)` form (lowercase a-z0-9 + hyphens).
 *
 * The server uses `queryEntities`' built-in slug filter (Story 5.3) and
 * returns `{ rows, match_count }`:
 *   - match_count === 0  → embed not_found  → render inline Alert
 *   - match_count === 1  → embed found      → render results inline
 *   - match_count >= 2   → embed ambiguous  → render inline Alert with count
 *
 * 400 with ProblemDetails on malformed slug (caught by `apiGet`'s error path).
 */
export function getSmartGroupBySlug(
  slug: string,
  opts?: ApiOptions,
): Promise<ApiResult<SmartGroupsBySlugResponse>> {
  return apiGet<SmartGroupsBySlugResponse>(
    `/api/smart_groups?slug=${encodeURIComponent(slug)}`,
    opts,
  );
}
