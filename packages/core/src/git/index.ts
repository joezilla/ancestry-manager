export { git, configureGitPerformance, gitPerformanceArgs, GitError, gitErrorFrom, type GitPerformanceSettings } from './exec.js';
export {
  formatCommitMessage,
  withCommitMessageFile,
  gitInit,
  gitAdd,
  gitCommit,
  gitCommitEmpty,
  committablePaths,
  snapshotPaths,
  restoreSnapshot,
  type PathSnapshot,
  gitStatus,
  type CommitMeta,
} from './commit.js';
export { gitLog, type GitLogEntry } from './log.js';
export { upstreamStatus, upstreamName, aheadBehind, notLevelMessage, noUpstreamMessage, UpstreamFetchError, UPSTREAM_FETCH_TIMEOUT_MS, type UpstreamStatus } from './upstream.js';
export { identityConfigArgs, viaTokenTrailerArgs, viaTokenTrailerLine, type CommitIdentity } from './identity.js';
export { syncWithRemote, revParse, SYNC_OPERATION, type IndexRefreshResult, refreshIndexForPaths, catchUpIndex, readIndexHead, writeIndexHead, clearIndexHead, classifyGitNetworkError, isGitWorkTree, type StateFolderOption, type SyncOutcome, type SyncResult, type SyncOptions } from './sync.js';
export { syncRefs, readPushedRefs, pushedRefsKey, pushedRefsFor, pushedRefKnown, parsePushPorcelain, PUSHED_REFS_FILE, type RefsSyncResult, type RefsSyncOptions } from './sync-refs.js';
export { prepareDataRepo, testRemoteAccess, validateRemoteUrl, isEmptyFolder, PrepareRepoError, type PrepareRepoOptions, type PrepareProgress, type RemoteAccess } from './prepare.js';
export { MAIN_BRANCH, BranchError, branchStatus, currentBranch, validBranchName, isBranchNameShape, BRANCH_NAME_INPUT_MAX, createBranch, discardBranch, ensureMainCheckout, migrateDiscardedRefs, listDiscardedBranches, workingTreeProblem, catchUpLocalIndex, notOnMainReason, type BranchInfo, type BranchStatus, type DiscardOptions, type DiscardedBranch } from './branches.js';
export { openBranch, requestBranchReview, readBranchMeta, listBranchesWithMeta, countBranchProposals, kindOfName, HYPOTHESIS_PREFIX, WORK_PREFIX, workspaceUserOf, principalSlug, agentBranchPrefix, BRANCH_TITLE_MAX, BRANCH_PURPOSE_MAX, BRANCH_SUMMARY_MAX, OPEN_SUBJECT, REVIEW_SUBJECT, UPDATE_SUBJECT, type BranchKind, type OpenBranchOptions, type OpenedBranch, type RequestReviewOptions, type BranchMeta, type BranchReview, type BranchListItem } from './branch-open.js';
export { BranchPool, branchKey, refOf, DEFAULT_MAX_OPEN_BRANCHES, DEFAULT_BRANCH_IDLE_MS, type BranchContext, type BranchLease, type BranchPoolOptions } from './branch-context.js';
export { diffRefs, diffBranch, diffDiscarded, diffEntity, diffFrontmatter, resolveDiffRef, resolveBranchTip, mergeBase, entityTypeOfId, DIFF_PAGE_DEFAULT, DIFF_PAGE_MAX, DIFF_ENTITY_TYPES, DIFF_STATUS_KINDS, type ChangeKind, type ChangeStatus, type FieldChange, type EntityChange, type UnchangedEntity, type DiffCounts, type DiffSummary, type DiffPage, type DiffRefsOptions } from './diff.js';
export { unifiedLineDiff, LINE_DIFF_MAX_LINES, type LineDiff } from './line-diff.js';
export { createSnapshot, deleteSnapshot, listSnapshots, snapshotSlug, isSnapshotName, assertSnapshotName, countShadowedSnapshotBranches, SNAPSHOT_PREFIX, SNAPSHOT_SLUG_PATTERN, SNAPSHOT_TITLE_MAX, SNAPSHOT_REASONING_MAX, type SnapshotInfo, type SnapshotProvenance, type CreateSnapshotOptions } from './snapshots.js';
export { merge3, mergeFile, sameDoc, isResolution, BODY_PATH, ENTITY_PATH, FILE_PATH_PREFIX, type Resolution, type Resolutions, type MergeConflict, type MergeDoc, type Merge3Options, type Merge3Result } from './merge-engine.js';
export { validateMergeGraph, referencedIds, GRAPH_PROBLEMS_MAX, type GraphItem, type GraphProblem, type GraphProblemCode } from './merge-graph.js';
