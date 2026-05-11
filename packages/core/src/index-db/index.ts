export { IndexDatabase, indexDatabasePath } from './database.js';
export { upsertEntity, deleteEntity, type UpsertArgs } from './upsert.js';
export {
  countByType,
  countEntities,
  getBacklinks,
  getBacklinksWithDisplayNames,
  getEntityRow,
  queryEntities,
  type EntityRow,
  type QueryFilter,
  type QueryOrderBy,
} from './query.js';
export { search, type SearchHit, type SearchOptions } from './search.js';
export { rebuildIndex, removeEntity } from './rebuild.js';
export {
  clearStagedWrites,
  deleteStagedWriteRow,
  getStagedWriteRow,
  upsertStagedWriteRow,
  type StagedWriteRow,
} from './staged-writes.js';
