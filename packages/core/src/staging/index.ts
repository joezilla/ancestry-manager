// Public surface of the core/staging module (Story 1.8).
//
// AI-peer staged writes live as markdown files at
// `staging/<batch-id>/<request-id>.md` in the data repo, mirrored in the
// SQLite `staged_writes` table for fast review-queue queries.
// Story 26.9: only OPEN proposals stay in staging/; a decision deletes the
// file in its commit, and rebuild recovers decided rows from git history.
//
// All four entry points (stage / approve / reject / rebuild) ride through
// `core/withTransaction()` so the staging-file write, the index row, and
// (where applicable) the canonical entity writes share atomic boundaries.

export {
  stage,
  // Story 7.3: surety extractor shared by stage/approve/reject/rebuild +
  // update_staged_payload's payload mutation path.
  extractSuretyFromPayload,
  type StageArgs,
  type StageOptions,
  type StageResult,
} from './stage.js';
export {
  approve,
  type ApproveArgs,
  type ApproveOptions,
  type ApproveResult,
} from './approve.js';
export {
  reject,
  type RejectArgs,
  type RejectOptions,
  type RejectResult,
} from './reject.js';
// Story 35.7 — edit an open proposal's payload as one committed write.
export {
  updateStagedPayload,
  type UpdateStagedPayloadOptions,
  type UpdateStagedPayloadResult,
  type UpdateStagedPayloadErrorCode,
} from './update-payload.js';
export { rebuild, resyncStagedWriteRows, refreshStagedWritesForRange, type RebuildOptions, type RebuildResult, type RangeRefreshResult } from './rebuild.js';
export { list, type ListFilter, type ListResult } from './list.js';
export {
  validateBatchId,
  validateRequestId,
  stagingFilePath,
  serializeAgentProvenance,
  proposedByAgentString,
  type StagedWriteFrontmatter,
  type StagedWriteRow,
  type StagedWriteStatus,
} from './types.js';
export {
  buildStagingBody,
  parseStagingFile,
  serializeStagingFile,
  validateStagedWriteFrontmatter,
} from './serialize.js';
export { loadStagingFile, StagedWriteDecidedError } from './load-staging-file.js';
// Story 26.9 — decided proposals live in git history.
export {
  decidedFromHistory,
  forEachDecidedFromHistory,
  readDecidedStagedWrite,
  readStagedWriteAnyStatus,
  catFileBatch,
  parseDecisionTrailers,
  encodeTrailerJson,
  type DecidedFromHistory,
  type DecisionTrailer,
  type CommitRange,
  type HistoryWalkOptions,
} from './history.js';
export { commitUntrackedProposals, removeEmptyBatchFolders } from './decide-helpers.js';
export {
  archiveDecidedStagingFiles,
  type ArchiveDecidedOptions,
  type ArchiveDecidedResult,
} from './archive.js';

// Story 13.6 — same-batch staged-Attachment detection for chained
// upload → create_attachment → attach_to_entity flow.
export {
  findStagedAttachmentInBatch,
  findStagedAttachToEntityInBatch,
  findStagedPayloadInBatch,
} from './find-staged.js';

// Story 7.2 — chunked-commit infrastructure.
export {
  BatchCommitBuffer,
  type AppendResult,
  type BatchCommitBufferOptions,
  type PendingStagingEntry,
} from './batch-commit-buffer.js';
export {
  flushBatchCommits,
  buildChunkCommitMessage,
  type FlushBatchCommitsOptions,
  type FlushSuccessInfo,
} from './flush-batch-commits.js';

// Story 7.5 — bulk-approve / bulk-reject (chunked git commits).
export {
  bulkApprove,
  buildBulkChunkCommitMessage,
  BULK_CHUNK_SIZE,
  BULK_MAX_ITEMS,
  type BulkApproveArgs,
  type BulkApproveOptions,
  type BulkApproveResult,
  type BulkApprovePerItem,
  type BulkApprovePerItemStatus,
} from './bulk-approve.js';
export {
  bulkReject,
  type BulkRejectArgs,
  type BulkRejectOptions,
  type BulkRejectResult,
  type BulkRejectPerItem,
  type BulkRejectPerItemStatus,
} from './bulk-reject.js';
