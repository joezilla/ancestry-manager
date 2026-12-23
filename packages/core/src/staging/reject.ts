import {
  withTransaction,
  type TransactionResult,
} from '../transaction/with-transaction.js';
import { getProcessedRequest } from '../transaction/idempotency.js';
import type { IndexDatabase } from '../index-db/database.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import { serializeStagingFile } from './serialize.js';
import { loadStagingFile } from './load-staging-file.js';
import { extractSuretyFromPayload } from './stage.js';
import {
  proposedByAgentString,
  validateRequestId,
  type StagedWriteFrontmatter,
} from './types.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';

export interface RejectArgs {
  stagedRequestId: string;
  rejectionRequestId: string;
  humanReasoning: string;
}

export interface RejectOptions {
  dataRepoRoot: string;
  index: IndexDatabase;
  validator: SchemaValidator;
  identity?: { name: string; email: string };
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

  const now = opts.now?.() ?? new Date().toISOString();
  const operation = loaded.rowOperation;
  const target = loaded.rowTargetEntity;

  const updatedFrontmatter: StagedWriteFrontmatter = {
    ...loaded.frontmatter,
    status: 'rejected',
    human_decision: 'reject',
    human_reasoning: args.humanReasoning,
    updated: now,
    updated_by: { kind: 'human' },
  };
  const updatedRaw = serializeStagingFile(updatedFrontmatter, loaded.body);

  return withTransaction<RejectResult>(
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
      },
      ...(opts.identity ? { identity: opts.identity } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    },
    (tx) => {
      tx.writeFile(loaded.relativePath, updatedRaw);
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
}
