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
  type TransactionContext,
} from '../transaction/with-transaction.js';
import type { ProblemDetails } from '../types/problem-details.js';
import { loadStagingFile } from './load-staging-file.js';
import { mapLimit } from '../util/map-limit.js';
import { resyncStagedWriteRows } from './rebuild.js';
import { isRepoBusyError, withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { advanceIndexHead, headCommit } from '../git/index-head.js';
import { writesCoverCommit } from '../git/index-coverage.js';
import { commitUntrackedProposals, removeEmptyBatchFolders } from './decide-helpers.js';
import { encodeTrailerJson } from './history.js';
import { extractSuretyFromPayload } from './stage.js';
import {
  proposedByAgentString,
  validateRequestId,
} from './types.js';
import { USERNAME_RE } from '../auth/store.js';
import { identityConfigArgs, viaTokenTrailerArgs, type CommitIdentity } from '../git/identity.js';

/**
 * Bulk-approve a set of staged writes via chunked git commits.
 *
 * Each chunk runs inside one `withTransaction` (skipGitCommit) — N canonical
 * writes + N staging-file flips + N index updates land atomically — and is
 * then sealed with ONE git commit carrying a structured bulk-chunk message.
 *
 * Idempotency lives at the BULK level: `bulkRequestId` is the cache key.
 * Per-item `approvalRequestId`s are returned for audit-trail clarity but are
 * NOT individually idempotency-keyed (a bulk replay returns the original
 * aggregate without re-running anything). The aggregate is only cached when
 * EVERY chunk succeeded; if any chunk failed, the cache is skipped so a
 * retry with the same bulkRequestId re-attempts the failed work.
 */

/** Tunable chunk size — matches the `flushBatchCommits` ceiling. */
export const BULK_CHUNK_SIZE = 50;

/**
 * The items per chunk commit for a `chunkSize` option: a positive integer up
 * to {@link BULK_CHUNK_SIZE} (larger values are capped there, so one commit
 * never exceeds the ceiling); anything else, or nothing, is the default.
 */
export function resolveChunkSize(chunkSize: number | undefined): number {
  return chunkSize !== undefined && Number.isSafeInteger(chunkSize) && chunkSize > 0 ? Math.min(chunkSize, BULK_CHUNK_SIZE) : BULK_CHUNK_SIZE;
}

/** Hard upper bound on a single bulk-approve call (NFR7). */
export const BULK_MAX_ITEMS = 500;

export interface BulkApproveArgs {
  /** 1..BULK_MAX_ITEMS ULIDs of the staged writes to approve. */
  stagedRequestIds: string[];
  /** Shared reasoning note applied to every approved write. Non-empty (trim). */
  humanReasoning: string;
  /** Bulk-level idempotency key. Server mints if absent at the route layer. */
  bulkRequestId: string;
}

export interface BulkApproveOptions {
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
  args: BulkApproveArgs;
  /**
   * Factory supplied by the server layer. Given an operation name, returns
   * the applyFn dispatcher (the per-operation handler from
   * `OperationRegistry`). Returns `undefined` when the operation is unknown
   * — pre-flight classifies that item as `failed_preflight`.
   */
  applyFnFactory: (
    operation: string,
  ) =>
    | ((tx: TransactionContext, payload: unknown) => void | Promise<void>)
    | undefined;
}

export type BulkApprovePerItemStatus = 'approved' | 'failed' | 'skipped_terminal';

export interface BulkApprovePerItem {
  staged_request_id: string;
  status: BulkApprovePerItemStatus;
  approval_request_id?: string;
  commit_sha?: string;
  problem?: ProblemDetails;
}

export interface BulkApproveResult {
  bulk_request_id: string;
  total: number;
  succeeded: number;
  failed: number;
  skipped_terminal: number;
  chunks: number;
  per_item: BulkApprovePerItem[];
}

interface PreflightClassification {
  stagedRequestId: string;
  kind: 'eligible' | 'skipped_terminal' | 'failed_preflight';
  /** Row metadata cached for the eligible path; saves a duplicate index lookup later. */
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

const PROBLEM_TYPE_NOT_FOUND =
  'https://ancestry-manager.dev/errors/not-found';
const PROBLEM_TYPE_VALIDATION =
  'https://ancestry-manager.dev/errors/validation';
const PROBLEM_TYPE_BUSY = 'https://ancestry-manager.dev/errors/busy';
const PROBLEM_TYPE_INTERNAL =
  'https://ancestry-manager.dev/errors/internal';

/**
 * Build the AC9 bulk-chunk commit message:
 *
 *   approve(bulk-chunk): N writes — bulk <bulk_request_id> chunk <chunk_index>
 *
 *   bulk_request_id: <ulid>
 *   chunk_index: <n>
 *   batch_id: <batch_id or "(mixed)">
 *   provenance: human
 *   reasoning: <human_reasoning>
 *   staged_request_ids: <id1>, <id2>, …
 */
export function buildBulkChunkCommitMessage(opts: {
  scope: 'approve' | 'reject';
  bulkRequestId: string;
  chunkIndex: number;
  chunkSize: number;
  batchId: string | '(mixed)';
  humanReasoning: string;
  stagedRequestIds: readonly string[];
  /** When the decision was made (ISO 8601). */
  decidedAt?: string;
  /** The deciding user's username (auth mode). */
  decidedBy?: string;
}): string {
  // Strip ALL control chars including \n and \r — embedding raw newlines lets
  // a user forge trailer lines (reasoning:, staged_request_ids:) in the
  // commit message. Downstream `gitLog` parses by `reasoning:` prefix.
  // eslint-disable-next-line no-control-regex
  const reasoning = opts.humanReasoning.replace(/[\x00-\x1F\x7F]/g, ' ');
  return [
    `${opts.scope}(bulk-chunk): ${opts.chunkSize} writes — bulk ${opts.bulkRequestId} chunk ${opts.chunkIndex}`,
    '',
    `bulk_request_id: ${opts.bulkRequestId}`,
    `chunk_index: ${opts.chunkIndex}`,
    `batch_id: ${opts.batchId}`,
    `provenance: human`,
    // The decision, machine-readable (the chunk's commit deletes
    // the staged files; a rebuild reads this and staged_request_ids).
    `staged_decision: ${opts.scope}`,
    // eslint-disable-next-line no-control-regex
    ...(opts.decidedAt && !/[\x00-\x1F\x7F]/.test(opts.decidedAt) ? [`decided_at: ${opts.decidedAt}`] : []),
    ...(opts.decidedBy && USERNAME_RE.test(opts.decidedBy) ? [`decided_by: ${opts.decidedBy}`] : []),
    // The exact reasoning (the readable line above has its
    // control characters, newlines included, replaced).
    `reasoning_json: ${encodeTrailerJson(opts.humanReasoning)}`,
    `reasoning: ${reasoning}`,
    `staged_request_ids: ${opts.stagedRequestIds.join(', ')}`,
  ].join('\n');
}

/**
 * Bulk-approve previously-staged writes. See module docstring.
 */
export async function bulkApprove(
  opts: BulkApproveOptions,
): Promise<BulkApproveResult> {
  const { args } = opts;

  // ── Bulk-level idempotency short-circuit ──────────────────────────────
  const cached = getProcessedRequest(opts.index, args.bulkRequestId);
  if (cached !== null) {
    return cached as BulkApproveResult;
  }

  // ── Pre-flight (no commits) ───────────────────────────────────────────
  const perItem: BulkApprovePerItem[] = [];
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
      classifications.push({
        stagedRequestId: id,
        kind: 'failed_preflight',
        problem,
      });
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
      classifications.push({
        stagedRequestId: id,
        kind: 'failed_preflight',
        problem,
      });
      perItem.push({ staged_request_id: id, status: 'failed', problem });
      continue;
    }
    if (row.status !== 'proposed') {
      classifications.push({
        stagedRequestId: id,
        kind: 'skipped_terminal',
      });
      perItem.push({ staged_request_id: id, status: 'skipped_terminal' });
      continue;
    }
    if (!opts.applyFnFactory(row.operation)) {
      const problem = makeProblem(
        400,
        'Unknown operation for approval',
        `operation '${row.operation}' is not registered`,
        PROBLEM_TYPE_VALIDATION,
      );
      classifications.push({
        stagedRequestId: id,
        kind: 'failed_preflight',
        problem,
      });
      perItem.push({ staged_request_id: id, status: 'failed', problem });
      continue;
    }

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

  // ── Chunk + commit ─────────────────────────────────────────────────────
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

  const succeeded = perItem.filter((p) => p.status === 'approved').length;
  const failed = perItem.filter((p) => p.status === 'failed').length;
  const skippedTerminal = perItem.filter((p) => p.status === 'skipped_terminal').length;

  const result: BulkApproveResult = {
    bulk_request_id: args.bulkRequestId,
    total: args.stagedRequestIds.length,
    succeeded,
    failed,
    skipped_terminal: skippedTerminal,
    chunks: chunkCount,
    per_item: perItem,
  };

  // ── Bulk-level idempotency record ─────────────────────────────────────
  // Cache aggregate so replays return the stored result. Skip caching the
  // aggregate if any chunk failed — retries with the same bulk_request_id
  // should re-attempt the failed chunks rather than return a cached failure.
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
  opts: BulkApproveOptions,
  chunkClassifications: PreflightClassification[],
  chunkIndex: number,
  perItem: BulkApprovePerItem[],
): Promise<{ ok: boolean }> {
  return withRepoWriteLock(opts.dataRepoRoot, 'bulk_approve', () =>
    processChunkLocked(opts, chunkClassifications, chunkIndex, perItem),
  );
}

async function processChunkLocked(
  opts: BulkApproveOptions,
  chunkClassifications: PreflightClassification[],
  chunkIndex: number,
  perItem: BulkApprovePerItem[],
): Promise<{ ok: boolean }> {
  const { args, applyFnFactory } = opts;
  const chunkSize = chunkClassifications.length;

  // Determine batch identity for the commit message.
  const batchIds = new Set<string>();
  for (const c of chunkClassifications) {
    if (c.cachedRow) batchIds.add(c.cachedRow.batch_id);
  }
  const batchIdForMessage: string =
    batchIds.size === 1
      ? [...batchIds][0] ?? '(mixed)'
      : '(mixed)';

  // Per-item approval_request_ids minted up-front so the per-item result
  // shape is deterministic regardless of where in the transaction we are.
  const perItemApprovalIds = new Map<string, string>();
  for (const c of chunkClassifications) {
    perItemApprovalIds.set(c.stagedRequestId, newRequestId());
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
    perItem: Array<{ stagedRequestId: string; approvalRequestId: string }>;
  }>(
    {
      dataRepoRoot: opts.dataRepoRoot,
      index: opts.index,
      validator: opts.validator,
      meta: {
        operation: 'approve_bulk_chunk',
        scope: `chunk-${chunkIndex}`,
        summary: `bulk-approve chunk ${chunkIndex} (${chunkSize} writes)`,
        requestId: chunkTransactionRequestId,
        provenance: { kind: 'human' },
        reasoning: args.humanReasoning,
        ...(batchIdForMessage !== '(mixed)' ? { batchId: batchIdForMessage } : {}),
      },
      ...(opts.identity ? { identity: opts.identity } : {}),
      ...(opts.now ? { now: opts.now } : {}),
      // We own the commit so we can stamp the bulk-chunk format
      // (AC9). withTransaction handles file writes + index atomicity; we
      // emit the git commit afterward.
      skipGitCommit: true,
    },
    async (tx) => {
      if (precommitError) throw new Error(`could not commit proposals before their decision: ${precommitError.message}`);
      const perItemDone: Array<{ stagedRequestId: string; approvalRequestId: string }> = [];
      for (const c of chunkClassifications) {
        const applyFn = applyFnFactory(c.cachedRow!.operation);
        if (!applyFn) {
          throw new Error(
            `applyFnFactory returned undefined for operation '${c.cachedRow!.operation}' (regressed since pre-flight)`,
          );
        }
        // Load + freshness check inside the transaction so concurrent
        // approvals can't double-commit the same staging file.
        const loaded =
          prefetched.get(c.stagedRequestId) ??
          (await loadStagingFile(opts.index, opts.dataRepoRoot, c.stagedRequestId));
        if (loaded.frontmatter.status !== 'proposed') {
          throw new Error(
            `staging row ${c.stagedRequestId} is already ${loaded.frontmatter.status}; terminal`,
          );
        }
        const payload = loaded.frontmatter.payload;
        await applyFn(tx, payload);

        // The decision commit deletes the staged file.
        tx.deleteFile(loaded.relativePath);
        tx.upsertStagedWrite({
          request_id: c.stagedRequestId,
          batch_id: loaded.rowBatchId,
          status: 'approved',
          proposed_by_agent: proposedByAgentString(loaded.frontmatter.proposed_by),
          proposed_at: loaded.frontmatter.proposed_at,
          target_entity: loaded.rowTargetEntity,
          operation: loaded.rowOperation,
          file_path: loaded.relativePath,
          surety: extractSuretyFromPayload(payload),
        });

        perItemDone.push({
          stagedRequestId: c.stagedRequestId,
          approvalRequestId: perItemApprovalIds.get(c.stagedRequestId)!,
        });
      }
      return { perItem: perItemDone };
    },
  );

  if (!txResult.ok && chunkClassifications.length > 1) {
    // The transaction is all-or-nothing, so one bad write used
    // to fail every write in its chunk (up to BULK_CHUNK_SIZE). Nothing was
    // written; retry the chunk one write at a time so only the bad one fails.
    let allOk = true;
    for (const c of chunkClassifications) {
      const r = await processChunk(opts, [c], chunkIndex, perItem);
      if (!r.ok) allOk = false;
    }
    return { ok: allOk };
  }

  if (!txResult.ok) {
    // Chunk failed — mark every item in this chunk as failed with the
    // transaction's error. Subsequent chunks continue.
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

  // ── Manual commit with bulk-chunk message (AC9) ────────────────────────
  const stagedRequestIds = chunkClassifications.map((c) => c.stagedRequestId);
  const message = buildBulkChunkCommitMessage({
    scope: 'approve',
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
    // Stage exactly what this chunk's transaction wrote. Never
    // `git add -A`: other batches' staging files wait uncommitted in the
    // working tree for their chunk flush, and must not land in this commit.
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
    // The withTransaction succeeded (files + index written, per-chunk
    // requestId recorded). Try to roll back the working-tree writes so a
    // retry doesn't double-stage. The SQLite per-chunk-requestId record
    // remains, but bulk-replay is keyed off bulkRequestId — which we
    // have not yet recorded.
    //
    // Capture every recovery-step error explicitly so the caller sees the
    // full picture in problem.detail. Prior silent swallowing left the
    // staging row terminal in SQLite while the file said 'proposed' —
    // an unrecoverable zombie because pre-flight skips terminal rows.
    const recoveryErrors: Array<{ step: string; message: string }> = [];
    countEvent('tx.rollback_restore', { reason: 'bulk_approve' });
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
    // If any recovery step failed, resync SQLite from staging files on
    // disk so the row's SQLite status matches its file. Without this, the
    // pre-flight check at the top of bulkApprove treats SQLite-side
    // terminal status as "skipped_terminal" and the row can never be
    // retried.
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

  // Per-item success records.
  for (const c of chunkClassifications) {
    const approvalRequestId = perItemApprovalIds.get(c.stagedRequestId)!;
    perItem.push({
      staged_request_id: c.stagedRequestId,
      status: 'approved',
      approval_request_id: approvalRequestId,
      ...(commitSha ? { commit_sha: commitSha } : {}),
    });
  }

  await removeEmptyBatchFolders(opts.dataRepoRoot, chunkPaths);
  return { ok: true };
}
