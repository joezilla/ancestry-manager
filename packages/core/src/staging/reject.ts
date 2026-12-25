import {
  withTransaction,
  type TransactionResult,
} from '../transaction/with-transaction.js';
import { getProcessedRequest } from '../transaction/idempotency.js';
import { getStagedWriteRow, upsertStagedWriteRow } from '../index-db/staged-writes.js';
import type { IndexDatabase } from '../index-db/database.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import { loadStagingFile, StagedWriteDecidedError } from './load-staging-file.js';
import { commitUntrackedProposals, removeEmptyBatchFolders } from './decide-helpers.js';
import { encodeTrailerJson } from './history.js';
import { extractSuretyFromPayload } from './stage.js';
import {
  proposedByAgentString,
  validateRequestId,
} from './types.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { USERNAME_RE } from '../auth/store.js';
import type { CommitIdentity } from '../git/identity.js';

export interface RejectArgs {
  stagedRequestId: string;
  rejectionRequestId: string;
  humanReasoning: string;
}

export interface RejectOptions {
  dataRepoRoot: string;
  index: IndexDatabase;
  validator: SchemaValidator;
  identity?: CommitIdentity;
  /** Story 27.3 — the deciding user's username (auth mode): recorded as a `decided_by` trailer. */
  decidedBy?: string;
  now?: () => string;
  args: RejectArgs;
}

export interface RejectResult {
  stagedRequestId: string;
  rejectionRequestId: string;
}

/**
 * Reject a previously-staged write. Marks the staging file `status: rejected`
 * in a SEPARATE commit; the canonical store is unchanged.
 *
 * Idempotent via `withTransaction`'s `processed_requests` table keyed off
 * `rejectionRequestId`. Terminal-state guard reads the staging file (AC5).
 */
export function reject(opts: RejectOptions): Promise<TransactionResult<RejectResult>> {
  // Story 25.2 review: the status check and the write run under the repo
  // write lock (see approve).
  return withRepoWriteLock(opts.dataRepoRoot, 'reject', () => rejectLocked(opts));
}

async function rejectLocked(opts: RejectOptions): Promise<TransactionResult<RejectResult>> {
  const { args } = opts;

  const reqErr = validateRequestId(args.stagedRequestId);
  if (reqErr) {
    return { ok: false, errors: [{ path: '/staged_request_id', message: reqErr }] };
  }
  const rejErr = validateRequestId(args.rejectionRequestId);
  if (rejErr) {
    return { ok: false, errors: [{ path: '/rejection_request_id', message: rejErr }] };
  }

  // Idempotent replay short-circuit (with arg-mismatch defense — see
  // approve.ts for the parallel discussion).
  const stored = getProcessedRequest(opts.index, args.rejectionRequestId);
  if (stored !== null) {
    const storedTyped = stored as TransactionResult<RejectResult>;
    if (
      storedTyped.ok &&
      storedTyped.data &&
      storedTyped.data.stagedRequestId !== args.stagedRequestId
    ) {
      return {
        ok: false,
        errors: [
          {
            path: '/rejection_request_id',
            message: `rejection_request_id reused for a different staged_request_id (original: ${storedTyped.data.stagedRequestId}, attempted: ${args.stagedRequestId})`,
          },
        ],
      };
    }
    return { ...storedTyped, replayed: true };
  }

  let loaded: Awaited<ReturnType<typeof loadStagingFile>>;
  try {
    loaded = await loadStagingFile(opts.index, opts.dataRepoRoot, args.stagedRequestId);
  } catch (err) {
    const e = err as Error;
    // Story 26.9: the terminal check comes from the index row (the decided
    // file is gone); same response as before.
    if (e instanceof StagedWriteDecidedError) {
      return { ok: false, errors: [{ path: '/status', message: e.message }] };
    }
    return { ok: false, errors: [{ path: '/staged_request_id', message: e.message }] };
  }
  if (loaded.frontmatter.status !== 'proposed') {
    return {
      ok: false,
      errors: [
        {
          path: '/status',
          message: `staging row is already ${loaded.frontmatter.status}; terminal`,
        },
      ],
    };
  }

  const operation = loaded.rowOperation;
  const target = loaded.rowTargetEntity;
  const decidedAt = opts.now?.() ?? new Date().toISOString();
  // Story 26.9 review: the terminal check reads the row, so a decision that
  // fails after the index update (e.g. the git commit) must put the row back,
  // or every retry would answer "already decided".
  const originalRow = getStagedWriteRow(opts.index, args.stagedRequestId);

  // Story 26.9: commit an unrecorded proposal before its decision (see approve).
  try {
    await commitUntrackedProposals(opts.dataRepoRoot, [loaded.relativePath], opts.identity);
  } catch (err) {
    return { ok: false, errors: [{ path: '/', message: `could not commit the proposal before its decision: ${(err as Error).message}` }] };
  }

  const result = await withTransaction<RejectResult>(
    {
      dataRepoRoot: opts.dataRepoRoot,
      index: opts.index,
      validator: opts.validator,
      meta: {
        operation: 'rejected',
        scope: operation,
        summary: `reject ${operation}${target ? ' on ' + target : ''}`,
        requestId: args.rejectionRequestId,
        batchId: loaded.rowBatchId,
        provenance: { kind: 'human' },
        reasoning: `staged_request_id: ${args.stagedRequestId}; ${args.humanReasoning}`,
        trailers: [
          ['staged_decision', 'reject'],
          ['staged_request_id', args.stagedRequestId],
          ['decided_at', decidedAt],
          ...(opts.decidedBy && USERNAME_RE.test(opts.decidedBy) ? ([['decided_by', opts.decidedBy]] as const) : []),
          // Story 26.9 review: the exact reasoning (git's message cleanup
          // trims whitespace in the readable `reasoning:` block).
          ['reasoning_json', encodeTrailerJson(args.humanReasoning)],
        ],
      },
      ...(opts.identity ? { identity: opts.identity } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    },
    (tx) => {
      // Story 26.9: the decision commit deletes the staged file.
      tx.deleteFile(loaded.relativePath);
      tx.upsertStagedWrite({
        request_id: args.stagedRequestId,
        batch_id: loaded.rowBatchId,
        status: 'rejected',
        proposed_by_agent: proposedByAgentString(loaded.frontmatter.proposed_by),
        proposed_at: loaded.frontmatter.proposed_at,
        target_entity: target,
        operation,
        file_path: loaded.relativePath,
        // Story 7.3: preserve surety across status flips.
        surety: extractSuretyFromPayload(loaded.frontmatter.payload),
      });
      return {
        stagedRequestId: args.stagedRequestId,
        rejectionRequestId: args.rejectionRequestId,
      };
    },
  );
  if (!result.ok && originalRow) upsertStagedWriteRow(opts.index, originalRow);
  if (result.ok && !result.replayed) await removeEmptyBatchFolders(opts.dataRepoRoot, [loaded.relativePath]);
  return result;
}
