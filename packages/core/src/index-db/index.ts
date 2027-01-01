export { IndexDatabase, STATE_DIR_GITIGNORE, indexDatabasePath } from './database.js';
export { upsertEntity, deleteEntity, pickDisplayName, type UpsertArgs } from './upsert.js';
export {
  countByType,
  countEntities,
  findAttachmentParents,
  getBacklinks,
  getBacklinksWithDisplayNames,
  getEntityRow,
  queryEntities,
  type AttachmentParent,
  type EntityRow,
  type QueryFilter,
  type QueryOrderBy,
} from './query.js';
export {
  search,
  searchAttachments,
  type SearchHit,
  type SearchOptions,
  type AttachmentHit,
  type SearchAttachmentsOptions,
} from './search.js';
export { listCategories, type CategoryListResult, type CategoryRow } from './list-categories.js';
export { rebuildIndex, removeEntity } from './rebuild.js';
export {
  clearStagedWrites,
  deleteStagedWriteRow,
  getStagedWriteRow,
  getStagedWritesByBatchAndOperation,
  getProposedStagedWriteIdsByBatch,
  upsertStagedWriteRow,
  type StagedWriteRow,
} from './staged-writes.js';
export {
  clearBatches,
  createBatch,
  DuplicateBatchError,
  finishBatch,
  getBatch,
  incrementBatchWriteCount,
  listBatches,
  type BatchRow,
  type CreateBatchArgs,
  type ListBatchesArgs,
  type ListBatchesResult,
} from './batches.js';
export { listTodos, countOpenTodos, openTodoIndex, type TodoRow, type ListTodosFilter } from './todos.js';
export {
  listAlbumTree,
  getAlbumRow,
  albumPhotos,
  getPhotoRow,
  photoAlbums,
  isAlbumWithin,
  findPhotos,
  type AlbumTreeRow,
  type PhotoRow,
  type FindPhotosFilter,
} from './photos.js';
export {
  SOURCE_ROLES,
  type SourceRole,
  dateSortKey,
  sourceDocumentDate,
  sourcePeopleOf,
  backfillCollectionTables,
  listCollectionTree,
  getCollectionRow,
  isCollectionWithin,
  collectionDescendants,
  collectionSources,
  sourceCollections,
  sourcePeopleRows,
  personDocuments,
  type DateSortKey,
  type CollectionTreeRow,
  type CollectionSourceRow,
  type CollectionSourcesFilter,
  type PersonDocumentRow,
} from './collections.js';

// Story 32.7 — attachments named by their file name (one-time re-index of older indexes).
export { backfillAttachmentNames, markAttachmentNamesBackfillDone } from './attachment-names.js';

// Story 35.8 — PDF text survives an index rebuild (text cache + restore).
export {
  ATTACHMENT_TEXT_CACHE_DIR,
  attachmentTextCacheDir,
  attachmentTextRows,
  attachmentTextRowSha,
  backfillAttachmentTextSources,
  markAttachmentTextRestoreFailed,
  noteAttachmentTextRestoreAttempt,
  pruneAttachmentTextCache,
  MAX_TEXT_RESTORE_ATTEMPTS,
  readAttachmentTextCache,
  replaceAttachmentTextRows,
  restoreAttachmentText,
  saveAttachmentTextToCache,
  seedAttachmentTextCache,
  writeAttachmentTextCache,
  type AttachmentTextCacheEntry,
  type AttachmentTextPage,
  type MissingAttachmentText,
  type RestoreAttachmentTextResult,
} from './attachment-text.js';
export type { RebuildAttachmentTextSummary } from './rebuild.js';
