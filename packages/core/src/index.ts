// @ancestry-manager/core
//
// Data-access library for the canonical store. This is the ONLY package that
// reads or writes the canonical markdown files, the git history, and the
// derived SQLite index. All higher layers (server HTTP routes, MCP tool
// handlers) call into the exports here.
//
// See _bmad-output/project-context.md > "Single-Write-Path Discipline" (Top 10
// Rule 1) — never bypass core/withTransaction() for any write.
//
// Public surface is fleshed out across Stories 1.3 through 1.8.

export const CORE_VERSION = '2.0.2' as const;

// === Story 25.1 — perf instrumentation (opt-in, ANCESTRY_PERF=1) ===
export * from './perf/index.js';

// === Story 1.3 ===
export * from './ids/index.js';
export * from './canonical-store/index.js';
export * from './git/index.js';
// Story 29.6 — kept out of git/index.js: merge.ts uses withTransaction, which imports git/index.js.
export { planMerge, mergeBranch, updateBranchFromMain, undoMerge, listMerges, parseMergeMessage, decisionTrailers, MergeError, MERGE_REASONING_MAX, MERGE_ENTITY_REASONING_MAX, MERGE_DECISIONS_INLINE_MAX, type MergePlan, type MergePlanEntry, type MergePreview, type MergeResult, type MergeBranchOptions, type MergeDecision, type MergeDecisionLine, type UpdateBranchOptions, type UpdateResult, type UndoMergeOptions, type UndoResult, type ParsedMerge, type MergeInfo } from './git/merge.js';

// === Story 1.4 ===
export * from './schema-validation/index.js';

// === Story 1.5 ===
export * from './index-db/index.js';

// === Story 1.6 ===
export * from './transaction/index.js';

// === Story 1.7 ===
export * from './gedcom/index.js';

// === Story 1.8 ===
export * from './staging/index.js';

// === Story 5.3 ===
export * from './slug/index.js';

// === Story 12.4 ===
export * from './relations/reciprocal.js';

// Story 20.2 — DateValue boundary validation.
export * from './dates/validate-date-value.js';

// === Story 13.1 (Attachments Foundation) ===
export * from './attachments/index.js';

// Story 26.8 — full export and import (verified backup and restore).
export * from './backup/index.js';

// Story 26.2 — blob store (interface, keys, streams, drivers).
export * from './blobs/index.js';

// Story 27.2 — identity store (auth.db), passwords, and the small TOML table reader.
export * from './auth/index.js';
export * from './config/index.js';
// Story 27.3 — principals (who a request acts as).
export * from './access/index.js';
// Story 35.6 — redaction for logs, 5xx bodies and CLI failure output.
export * from './redact/index.js';
export type {
  AttachmentRole,
  AttachmentRef,
  AttachmentFrontmatter,
} from './types/attachment.js';
export { isAttachment } from './types/attachment.js';
export {
  checkDualAttachmentWrite,
  type DualWriteWarning,
} from './schema-validation/dual-write-check.js';

// === Story 13.2 (Attachments Migration) ===
export type {
  Migration,
  MigrationOptions,
  MigrationReport,
  MigrationCounts,
  MigrationSkip,
} from './migrations/index.js';
export { migration_2026_05_18_attachments_as_entities } from './migrations/index.js';
// === Story 26.7 (one-time migration to the blob store and buckets) ===
export {
  blobStageA,
  blobStageB,
  blobStageC,
  blobStageD,
  checkFreshExport,
  verifyBlobsStored,
  verifyStageB,
  legacyLeftovers,
  nonRenameEntries,
  parseNameStatus,
  undoInterruptedStage,
  pathKey,
  REWRITE_PATHS,
  stageDExit,
  assertCleanTree,
  MigrationRefusedError,
  BINARY_KINDS,
  UNREFERENCED_DIR,
  type StageContext,
  type StageAReport,
  type StageBReport,
  type StageCReport,
  type StageDReport,
  type ExportCheck,
  type UndoInterruptedResult,
} from './migrations/index.js';

// === Story 7.1 ===
export {
  StagedWritesEventHub,
  type StagedWriteEvent,
  type ChangedEvent,
  type StagedWriteEventListener,
  type StagedWritesEventHubOptions,
} from './events/staged-writes-hub.js';

export type {
  FrontmatterBase,
  Provenance,
  HumanProvenance,
  AgentProvenance,
  EntityFile,
} from './types/frontmatter.js';
// Story 7.5 — ProblemDetails shape carried in bulk-op per-item results.
export type { ProblemDetails } from './types/problem-details.js';

export type {
  PersonId,
  SourceId,
  ArtifactId,
  PlaceId,
  EventId,
  SmartGroupId,
  AttachmentId,
  SavedViewId,
  EvidenceId,
  ConclusionId,
  RegionId,
  NoteId,
  RequestId,
  BatchId,
  EntityType,
  EntityId,
} from './types/id.js';
