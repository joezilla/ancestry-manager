// @otlet/core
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

// Old `ANCESTRY_*` environment names become `OTLET_*` before any module reads
// them: this import must stay the first one.
import './config/apply-env-names.js';

export const CORE_VERSION = '2.0.2' as const;

// === perf instrumentation (opt-in, OTLET_PERF=1) ===
export * from './perf/index.js';

export * from './ids/index.js';
export * from './canonical-store/index.js';
export * from './git/index.js';
// Kept out of git/index.js: merge.ts uses withTransaction, which imports git/index.js.
export { planMerge, mergeBranch, updateBranchFromMain, undoMerge, listMerges, parseMergeMessage, decisionTrailers, MergeError, MERGE_REASONING_MAX, MERGE_ENTITY_REASONING_MAX, MERGE_DECISIONS_INLINE_MAX, type MergePlan, type MergePlanEntry, type MergePreview, type MergeResult, type MergeBranchOptions, type MergeDecision, type MergeDecisionLine, type UpdateBranchOptions, type UpdateResult, type UndoMergeOptions, type UndoResult, type ParsedMerge, type MergeInfo } from './git/merge.js';

export * from './schema-validation/index.js';

export * from './index-db/index.js';

export * from './transaction/index.js';

export * from './gedcom/index.js';

export * from './staging/index.js';

export * from './slug/index.js';

export * from './relations/reciprocal.js';

// DateValue boundary validation.
export * from './dates/validate-date-value.js';

// === Attachments Foundation ===
export * from './attachments/index.js';

// Full export and import (verified backup and restore).
export * from './backup/index.js';

// Blob store (interface, keys, streams, drivers).
export * from './blobs/index.js';

// Identity store (auth.db), passwords, and the small TOML table reader.
export * from './auth/index.js';
export * from './config/index.js';
// Principals (who a request acts as).
export * from './access/index.js';
// Redaction for logs, 5xx bodies and CLI failure output.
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

// === Attachments Migration ===
export type {
  Migration,
  MigrationOptions,
  MigrationReport,
  MigrationCounts,
  MigrationSkip,
} from './migrations/index.js';
export { migration_2026_05_18_attachments_as_entities } from './migrations/index.js';
// === one-time migration to the blob store and buckets ===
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
// ProblemDetails shape carried in bulk-op per-item results.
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
