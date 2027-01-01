export { apiDelete, apiGet, apiPatch, apiPost, type ApiOptions, type ApiResult } from './client';
export { queryClient } from './query-client';
export {
  ERROR_TYPES,
  isProblemDetails,
  type ProblemDetails,
} from './problem-details';
export { ApiError, newRequestId, type RequestId } from './types';
export {
  exportGedcom7,
  type ExportGedcom7Args,
  type ExportGedcom7Result,
  type ExportGedcom7EntityCounts,
} from './export-gedcom-7';
export {
  searchEntities,
  type SearchHit,
  type SearchHitsResponse,
  type SearchArgs,
} from './search';
export {
  createSmartGroup,
  deleteSmartGroup,
  getSmartGroup,
  listSmartGroups,
  updateSmartGroup,
  type CreateSmartGroupArgs,
  type CreateSmartGroupResponse,
  type DeleteSmartGroupResponse,
  type ListSmartGroupsArgs,
  type ListSmartGroupsResponse,
  type SmartGroupDetail,
  type SmartGroupSummary,
  type UpdateSmartGroupArgs,
  type UpdateSmartGroupResponse,
} from './smart-groups';
export {
  listCategories,
  queryEntitiesByCategory,
  type CategoriesResponse,
  type CategoryRow,
  type EntityQueryResponse,
  type EntityQueryRow,
  type QueryEntitiesByCategoryArgs,
} from './categories';
// Story 29.3 — per-record diff between two points of the archive.
export {
  getBranchChanges,
  getEntityDiff,
  type BranchChanges,
  type ChangeKind,
  type EntityChange,
  type EntityDiffResult,
  type FieldChange,
} from './diff';
