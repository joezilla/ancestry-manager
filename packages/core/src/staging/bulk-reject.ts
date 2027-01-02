import { newRequestId } from '../ids/index.js';
import { git } from '../git/exec.js';
import { committablePaths, gitAdd, withCommitMessageFile } from '../git/commit.js';
import { countEvent, timeSpan } from '../perf/index.js';
import type { IndexDatabase } from '../index-db/database.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import { getStagedWriteRow } from '../index-db/staged-writes.js';
import { getProcessedRequest, recordProcessedRequest } from '../transaction/idempotency.js';
import {
  withTransaction,
} from '../transaction/with-transaction.js';
import type { ProblemDetails } from '../types/problem-details.js';
import { buildBulkChunkCommitMessage, resolveChunkSize, BULK_CHUNK_SIZE, BULK_MAX_ITEMS } from './bulk-approve.js';
import { loadStagingFile } from './load-staging-file.js';
import { mapLimit } from '../util/map-limit.js';
import { resyncStagedWriteRows } from './rebuild.js';
import { isRepoBusyError, withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { advanceIndexHead, headCommit } from '../git/index-head.js';
import { writesCoverCommit } from '../git/index-coverage.js';
import { commitUntrackedProposals, removeEmptyBatchFolders } from './decide-helpers.js';
import { extractSuretyFromPayload } from './stage.js';
import {
  proposedByAgentString,
  validateRequestId,
} from './types.js';
import { identityConfigArgs, viaTokenTrailerArgs, type CommitIdentity } from '../git/identity.js';

export { BULK_CHUNK_SIZE, BULK_MAX_ITEMS };

/**
 * Bulk-reject a set of staged writes via chunked git commits.
 * Mirrors `bulkApprove` minus the canonical-store write. The staging file
 * is flipped to `status: rejected`; the canonical store stays untouched.
 */

export interface BulkRejectArgs {
  stagedRequestIds: string[];
  /** Required shared reasoning note. Non-empty (trim). */
  humanReasoning: string;
  bulkRequestId: string;
}

export interface BulkRejectOptions {
  dataRepoRoot: string;
  index: IndexDatabase;
  validator: SchemaValidator;
  identity?: CommitIdentity;
  /** The deciding user's username (auth mode): recorded as a `decided_by` trailer. */
  decidedBy?: string;
  now?: () => string;
  /**
   * Items per chunk commit, for tests that split a few items into several
   * chunks (see {@link resolveChunkSize}: capped at {@link BULK_CHUNK_SIZE},
   * invalid values mean the default). Never set from request arguments.
   */
  chunkSize?: number;
  args: BulkRejectArgs;
}

export type BulkRejectPerItemStatus = 'rejected' | 'failed' | 'skipped_terminal';

export interface BulkRejectPerItem {
  staged_request_id: string;
  status: BulkRejectPerItemStatus;
  rejection_request_id?: string;
  commit_sha?: string;
  problem?: ProblemDetails;
}

export interface BulkRejectResult {
  bulk_request_id: string;
  total: number;
  succeeded: number;
  failed: number;
  skipped_terminal: number;
  chunks: number;
  per_item: BulkRejectPerItem[];
}

interface PreflightClassification {
  stagedRequestId: string;
  kind: 'eligible' | 'skipped_terminal' | 'failed_preflight';
  cachedRow?:
    | {
        operation: string;
        batch_id: string;
        target_entity: string | null;
        /** The staging path (for the pre-decision commit). */
        file_path: string;
      }
    | undefined;
  problem?: ProblemDetails | undefined;
}

const PROBLEM_TYPE_NOT_FOUND =
  'https://ancestry-manager.dev/errors/not-found';
const PROBLEM_TYPE_VALIDATION =
  'https://ancestry-manager.dev/errors/validation';
const PROBLEM_TYPE_BUSY = 'https://ancestry-manager.dev/errors/busy';
const PROBLEM_TYPE_INTERNAL =
  'https://ancestry-manager.dev/errors/internal';

function makeProblem(
  status: number,
  title: string,
  detail: string,
  type: string,
): ProblemDetails {
  return {
    type,
    title,
    status,
    detail,
  };
}

export async function bulkReject(
  opts: BulkRejectOptions,
): Promise<BulkRejectResult> {
  const { args } = opts;

  // Bulk-level idempotency short-circuit.
  const cached = getProcessedRequest(opts.index, args.bulkRequestId);
  if (cached !== null) {
    return cached as BulkRejectResult;
  }

  const perItem: BulkRejectPerItem[] = [];
  const classifications: PreflightClassification[] = [];

  for (const id of args.stagedRequestIds) {
    const idErr = validateRequestId(id);
    if (idErr) {
      const problem = makeProblem(
        400,
        'Validation failed',
        idErr,
        PROBLEM_TYPE_VALIDATION,
      );
      classifications.push({ stagedRequestId: id, kind: 'failed_preflight', problem });
      perItem.push({ staged_request_id: id, status: 'failed', problem });
      continue;
    }
    const row = getStagedWriteRow(opts.index, id);
    if (!row) {
      const problem = makeProblem(
        404,
        'Not found',
        `no staged_writes row for ${id}`,
        PROBLEM_TYPE_NOT_FOUND,
      );
      classifications.push({ stagedRequestId: id, kind: 'failed_preflight', problem });
      perItem.push({ staged_request_id: id, status: 'failed', problem });
      continue;
    }
    if (row.status !== 'proposed') {
      classifications.push({ stagedRequestId: id, kind: 'skipped_terminal' });
      perItem.push({ staged_request_id: id, status: 'skipped_terminal' });
      continue;
    }
    // Note: reject does not need an applyFn (no canonical-store write), so
    // we don't check the registry — unknown ops are fine to reject because
    // we never run their handler.
    classifications.push({
      stagedRequestId: id,
      kind: 'eligible',
      cachedRow: {
        operation: row.operation,
        batch_id: row.batch_id,
        target_entity: row.target_entity,
        file_path: row.file_path,
      },
    });
  }

  const eligible = classifications.filter((c) => c.kind === 'eligible');

  let chunkCount = 0;
  let hadChunkFailure = false;
  const chunkSize = resolveChunkSize(opts.chunkSize);
  for (let cursor = 0; cursor < eligible.length; cursor += chunkSize) {
    const chunkClassifications = eligible.slice(cursor, cursor + chunkSize);
    const chunkIndex = chunkCount;
    chunkCount += 1;
    let r: { ok: boolean };
    try {
      r = await processChunk(opts, chunkClassifications, chunkIndex, perItem);
    } catch (err) {
      // This chunk waited too long for the write lock.
      // Earlier chunks are committed, so return a partial result: this
      // chunk's items fail as "busy" (retryable), and the next chunk tries
      // again with its own wait.
      if (!isRepoBusyError(err)) throw err;
      const problem = makeProblem(
        503,
        'Write queue busy',
        `${err.message}; this chunk was not written — retry these items`,
        PROBLEM_TYPE_BUSY,
      );
      for (const c of chunkClassifications) {
        perItem.push({ staged_request_id: c.stagedRequestId, status: 'failed', problem });
      }
      r = { ok: false };
    }
    if (!r.ok) hadChunkFailure = true;
  }

  const succeeded = perItem.filter((p) => p.status === 'rejected').length;
  const failed = perItem.filter((p) => p.status === 'failed').length;
  const skippedTerminal = perItem.filter((p) => p.status === 'skipped_terminal').length;

  const result: BulkRejectResult = {
    bulk_request_id: args.bulkRequestId,
    total: args.stagedRequestIds.length,
    succeeded,
    failed,
    skipped_terminal: skippedTerminal,
    chunks: chunkCount,
    per_item: perItem,
  };

  // Skip caching the aggregate if any chunk failed — retries with the same
  // bulk_request_id should re-attempt the failed chunks rather than return
  // a cached failure.
  if (!hadChunkFailure) {
    recordProcessedRequest(
      opts.index,
      args.bulkRequestId,
      result,
      opts.now ? { now: opts.now() } : {},
    );
  }

  return result;
}

/**
 * Each chunk (transaction + commit + recovery) runs under the
 * repo write lock, so other writers can interleave between chunks but never
 * inside one. The single-item retry inside re-enters the lock.
 */
function processChunk(
  opts: BulkRejectOptions,
  chunkClassifications: PreflightClassification[],
  chunkIndex: number,
  perItem: BulkRejectPerItem[],
): Promise<{ ok: boolean }> {
  return withRepoWriteLock(opts.dataRepoRoot, 'bulk_reject', () =>
    processChunkLocked(opts, chunkClassifications, chunkIndex, perItem),
  );
}

async function processChunkLocked(
  opts: BulkRejectOptions,
  chunkClassifications: PreflightClassification[],
  chunkIndex: number,
  perItem: BulkRejectPerItem[],
): Promise<{ ok: boolean }> {
  const { args } = opts;
  const chunkSize = chunkClassifications.length;

  const batchIds = new Set<string>();
  for (const c of chunkClassifications) {
    if (c.cachedRow) batchIds.add(c.cachedRow.batch_id);
  }
  const batchIdForMessage: string =
    batchIds.size === 1 ? [...batchIds][0] ?? '(mixed)' : '(mixed)';

  const perItemRejectionIds = new Map<string, string>();
  for (const c of chunkClassifications) {
    perItemRejectionIds.set(c.stagedRequestId, newRequestId());
  }

  // Load the chunk's staging files concurrently up front (still
  // under the chunk's lock, read-only). The loop below uses them; a failed
  // load is retried there so the item fails with the same error as before.
  type Prefetched = Awaited<ReturnType<typeof loadStagingFile>>;
  const prefetched = new Map<string, Prefetched>();
  await timeSpan('bulk.prefetch', () =>
    mapLimit(chunkClassifications, 16, async (c) => {
      try {
        prefetched.set(c.stagedRequestId, await loadStagingFile(opts.index, opts.dataRepoRoot, c.stagedRequestId));
      } catch {
        // not prefetched — the loop loads it again and reports the error
      }
    }),
  );
  // Proposals git has not recorded yet are committed before the
  // decision deletes them (an error fails the chunk below, as a load would).
  let precommitError: Error | null = null;
  try {
    // Every item of the chunk (not only the prefetched ones: an item loaded
    // again inside the transaction must be committed too).
    await commitUntrackedProposals(
      opts.dataRepoRoot,
      chunkClassifications.flatMap((c) => (c.cachedRow ? [c.cachedRow.file_path] : [])),
      opts.identity,
      opts.index,
    );
  } catch (err) {
    precommitError = err as Error;
  }

  // The decision time is taken once, before the chunk's
  // transaction (recorded as `decided_at`).
  const decidedAt = opts.now?.() ?? new Date().toISOString();
  const chunkTransactionRequestId = newRequestId();
  const txResult = await withTransaction<{
    perItem: Array<{ stagedRequestId: string; rejectionRequestId: string }>;
  }>(
    {
      dataRepoRoot: opts.dataRepoRoot,
      index: opts.index,
      validator: opts.validator,
      meta: {
        operation: 'reject_bulk_chunk',
        scope: `chunk-${chunkIndex}`,
        summary: `bulk-reject chunk ${chunkIndex} (${chunkSize} writes)`,
        requestId: chunkTransactionRequestId,
        provenance: { kind: 'human' },
        reasoning: args.humanReasoning,
        ...(batchIdForMessage !== '(mixed)' ? { batchId: batchIdForMessage } : {}),
      },
      ...(opts.identity ? { identity: opts.identity } : {}),
      ...(opts.now ? { now: opts.now } : {}),
      skipGitCommit: true,
    },
    async (tx) => {
      if (precommitError) throw new Error(`could not commit proposals before their decision: ${precommitError.message}`);
      const perItemDone: Array<{ stagedRequestId: string; rejectionRequestId: string }> = [];
      for (const c of chunkClassifications) {
        const loaded =
          prefetched.get(c.stagedRequestId) ??
          (await loadStagingFile(opts.index, opts.dataRepoRoot, c.stagedRequestId));
        if (loaded.frontmatter.status !== 'proposed') {
          throw new Error(
            `staging row ${c.stagedRequestId} is already ${loaded.frontmatter.status}; terminal`,
          );
        }
        // The decision commit deletes the staged file.
        tx.deleteFile(loaded.relativePath);
        tx.upsertStagedWrite({
          request_id: c.stagedRequestId,
          batch_id: loaded.rowBatchId,
          status: 'rejected',
          proposed_by_agent: proposedByAgentString(loaded.frontmatter.proposed_by),
          proposed_at: loaded.frontmatter.proposed_at,
          target_entity: loaded.rowTargetEntity,
          operation: loaded.rowOperation,
          file_path: loaded.relativePath,
          surety: extractSuretyFromPayload(loaded.frontmatter.payload),
        });

        perItemDone.push({
          stagedRequestId: c.stagedRequestId,
          rejectionRequestId: perItemRejectionIds.get(c.stagedRequestId)!,
        });
      }
      return { perItem: perItemDone };
    },
  );

  if (!txResult.ok) {
    const detail =
      txResult.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ??
      'bulk-chunk transaction failed';
    const problem = makeProblem(
      500,
      'Bulk-chunk transaction failed',
      detail,
      PROBLEM_TYPE_INTERNAL,
    );
    for (const c of chunkClassifications) {
      perItem.push({
        staged_request_id: c.stagedRequestId,
        status: 'failed',
        problem,
      });
    }
    return { ok: false };
  }

  const stagedRequestIds = chunkClassifications.map((c) => c.stagedRequestId);
  const message = buildBulkChunkCommitMessage({
    scope: 'reject',
    bulkRequestId: args.bulkRequestId,
    chunkIndex,
    chunkSize,
    batchId: batchIdForMessage,
    humanReasoning: args.humanReasoning,
    stagedRequestIds,
    decidedAt,
    ...(opts.decidedBy ? { decidedBy: opts.decidedBy } : {}),
  });

  // Only paths git can commit.
  const chunkPaths = await committablePaths(opts.dataRepoRoot, txResult.writtenPaths ?? []);
  let commitSha: string | undefined;
  try {
    // Stage exactly what this chunk's transaction wrote (never
    // `git add -A`, which swept in other batches' pending staging files).
    await gitAdd(opts.dataRepoRoot, chunkPaths);
    // The message goes in a file (a long reasoning must
    // not exceed the per-argument limit).
    await withCommitMessageFile(message, async (messageArgs) => {
    const commitArgs = [...identityConfigArgs(opts.identity), 'commit', ...messageArgs, ...viaTokenTrailerArgs(opts.identity)];
    // A pathspec-less commit would take everything staged — never allow it.
    if (chunkPaths.length === 0) throw new Error('bulk chunk transaction reported no written paths');
    commitArgs.push('--', ...chunkPaths);
    await git(opts.dataRepoRoot, commitArgs);
    });
    const commit = await headCommit(opts.dataRepoRoot);
    commitSha = commit.sha;
    // The chunk's transaction indexed what this commit records: index-head moves
    // with it, only when the commit records exactly that (I-13).
    const indexed = txResult.indexed;
    await advanceIndexHead(opts.dataRepoRoot, commit, { index: opts.index, covers: (changes) => indexed !== undefined && writesCoverCommit(indexed, changes) });
  } catch (err) {
    // Mirrors bulk-approve's recovery path: capture every step's error so
    // problem.detail surfaces the full picture instead of silently leaving
    // a zombie staging row (SQLite=rejected, file=proposed) that pre-flight
    // would skip as terminal on retry.
    const recoveryErrors: Array<{ step: string; message: string }> = [];
    countEvent('tx.rollback_restore', { reason: 'bulk_reject' });
    try {
      // Put this chunk's paths back exactly as they were before
      // the transaction (contents and index); nothing else is touched.
      if (!txResult.rollback) throw new Error('transaction result has no rollback');
      await txResult.rollback();
    } catch (resetErr) {
      recoveryErrors.push({
        step: 'restoreSnapshot',
        message: (resetErr as Error).message,
      });
    }
    try {
      const stmt = opts.index.db.prepare(
        "UPDATE staged_writes SET status = 'proposed' WHERE request_id = ?",
      );
      opts.index.transaction(() => {
        for (const c of chunkClassifications) {
          stmt.run(c.stagedRequestId);
        }
      });
    } catch (sqlErr) {
      recoveryErrors.push({
        step: 'sqliteRevert',
        message: (sqlErr as Error).message,
      });
    }
    if (recoveryErrors.length > 0) {
      try {
        // Resync only this chunk's staging rows. A full rebuild
        // (~36k files on the real repo) took minutes under load — the hung
        // approval of the 25.1 baseline.
        await resyncStagedWriteRows(
          opts.index,
          opts.dataRepoRoot,
          chunkPaths.filter((p) => p.startsWith('staging/')),
        );
      } catch (rebuildErr) {
        recoveryErrors.push({
          step: 'resyncStagedWriteRows',
          message: (rebuildErr as Error).message,
        });
      }
    }
    const detailParts = [`git commit failed: ${(err as Error).message}`];
    if (recoveryErrors.length > 0) {
      detailParts.push(
        `recovery errors: ${recoveryErrors
          .map((r) => `${r.step}: ${r.message}`)
          .join('; ')}`,
      );
    }
    const detail = detailParts.join(' | ');
    const problem = makeProblem(
      500,
      'Bulk-chunk commit failed',
      detail,
      PROBLEM_TYPE_INTERNAL,
    );
    for (const c of chunkClassifications) {
      perItem.push({
        staged_request_id: c.stagedRequestId,
        status: 'failed',
        problem,
      });
    }
    return { ok: false };
  }

  for (const c of chunkClassifications) {
    const rejectionRequestId = perItemRejectionIds.get(c.stagedRequestId)!;
    perItem.push({
      staged_request_id: c.stagedRequestId,
      status: 'rejected',
      rejection_request_id: rejectionRequestId,
      ...(commitSha ? { commit_sha: commitSha } : {}),
    });
  }

  await removeEmptyBatchFolders(opts.dataRepoRoot, chunkPaths);
  return { ok: true };
}
