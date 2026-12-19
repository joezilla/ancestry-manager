/**
 * Epic 18 — tree explorer API: the graph query (Story 18.2) and saved views
 * (Story 18.3). Shapes mirror packages/server/src/tree/derive.ts and
 * packages/server/src/operations/saved-views.ts.
 */
import { apiDelete, apiGet, apiPatch, apiPost, type ApiOptions, type ApiResult } from './client';
import type { TreeData } from '../features/tree/model';

export interface TreeNeighborhoodResponse extends TreeData {
  /** Requested ids whose relatives are fully described. */
  complete: string[];
  /** Requested ids with no Person record (deleted since a view was saved). */
  missing: string[];
}

export function fetchTreeNeighborhood(ids: string[], opts?: ApiOptions): Promise<ApiResult<TreeNeighborhoodResponse>> {
  return apiPost<{ ids: string[] }, TreeNeighborhoodResponse>('/api/tree_neighborhood', { ids }, opts);
}

/** Server form of a view (snake_case, as stored in the data repo). */
export interface ViewStateDto {
  center: string;
  visible: string[];
  parent_choice: Record<string, string>;
  pinned: Record<string, number>;
  zoom: number;
}
export interface SavedViewDto {
  id: string;
  name: string;
  saved_at: string;
  created: string;
  view: ViewStateDto;
  notes: string;
}
interface SavedViewWrite {
  saved_view: SavedViewDto;
  commit_sha: string;
  replayed: boolean;
}

/**
 * The archive's first Person by id. Ids are time-ordered ULIDs and a GEDCOM
 * import creates people in file order, so for an imported tree this is the
 * first INDI record, which is the home person in an Ancestry export.
 */
export function fetchFirstPerson(opts?: ApiOptions): Promise<ApiResult<{ rows: Array<{ id: string; display_name: string | null }> }>> {
  return apiGet<{ rows: Array<{ id: string; display_name: string | null }> }>('/api/query?type=person&order_by=id&limit=1', opts);
}

export function listSavedViews(opts?: ApiOptions): Promise<ApiResult<{ rows: SavedViewDto[] }>> {
  return apiGet<{ rows: SavedViewDto[] }>('/api/saved_views', opts);
}
export function createSavedView(
  body: { name: string; view: ViewStateDto; notes: string },
  opts?: ApiOptions,
): Promise<ApiResult<SavedViewWrite>> {
  return apiPost<typeof body, SavedViewWrite>('/api/saved_views', body, opts);
}
export function updateSavedView(
  id: string,
  body: { name?: string; view?: ViewStateDto; notes?: string },
  opts?: ApiOptions,
): Promise<ApiResult<SavedViewWrite>> {
  return apiPatch<typeof body, SavedViewWrite>(`/api/saved_views/${encodeURIComponent(id)}`, body, opts);
}
export function deleteSavedView(id: string, opts?: ApiOptions): Promise<ApiResult<{ deleted: true; id: string }>> {
  return apiDelete<{ deleted: true; id: string }>(`/api/saved_views/${encodeURIComponent(id)}`, opts);
}
