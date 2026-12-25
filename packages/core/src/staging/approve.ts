import {
  withTransaction,
  type TransactionContext,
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

export interface ApproveArgs {
  /** ULID of the original staged write to approve. */
  stagedRequestId: string;
  /** Fresh ULID for the approval transaction itself (idempotency key). */
  approvalRequestId: string;
  /** Human's free-text reasoning for approving. Recorded in the staging frontmatter + commit. */
  humanReasoning: string;
  /**
   * Dispatcher supplied by the caller (Story 1.9 wires real handlers).
   * Receives the parsed YAML payload and the transaction context; must
   * perform canonical entity writes via `tx.writeEntity`.
   *
   * May be async — `withTransaction` awaits the user function as of the
   * Story 1.9 review patch (so read-modify-write operations that
   * `await readEntity(...)` before calling `tx.writeEntity(...)` work
   * correctly).
   */
  applyFn: (tx: TransactionContext, payload: unknown) => void | Promise<void>;
  /**
   * Story 7.4 — optional human-supplied payload override applied at approve
   * time. When set: (1) the staging file's `frontmatter.payload` is replaced
   * with this value before the approved-state write so the staged file's
   * permanent record reflects the edit, AND (2) `applyFn` receives this value
   * instead of the original payload so the canonical-store write reflects the
   * edit. Both happen inside the same `withTransaction` boundary — one git
   * commit covers the canonical change AND the updated staging file
   * (Top-10 Rule 5: atomic at the logical-operation boundary).
   *
   * Server-side validation lives at the operation boundary
   * (`op.parseArgs(editPayload)`); core does not re-validate, it just
   * substitutes.
   */
  editPayload?: unknown;
}

export interface ApproveOptions {
  dataRepoRoot: string;
  index: IndexDatabase;
  validator: SchemaValidator;
  identity?: CommitIdentity;
  /** Story 27.3 — the deciding user's username (auth mode): recorded as a `decided_by` trailer. */
  decidedBy?: string;
  now?: () => string;
  args: ApproveArgs;
}

export interface ApproveResult {
  stagedRequestId: string;
  approvalRequestId: string;
}

/**
 * Approve a previously-staged write: apply the proposed canonical change
 * AND flip the staging file to `status: approved`, both in a single git
 * commit.
 *
 * Idempotent via `withTransaction`'s `processed_requests` table keyed off
 * `approvalRequestId`. Terminal-state guard reads the staging file (AC5) —
 * approving an already-approved (or rejected) staging file fails fast.
 */
export function approve(opts: ApproveOptions): Promise<TransactionResult<ApproveResult>> {
  // Story 25.2 review: load → status check → payload build → transaction all
  // run under the repo write lock, so two decisions on the same staged write
  // can't both pass the "still proposed" check.
  return withRepoWriteLock(opts.dataRepoRoot, 'approve', () => approveLocked(opts));
}

async function approveLocked(opts: ApproveOptions): Promise<TransactionResult<ApproveResult>> {
  const { args } = opts;

  const reqErr = validateRequestId(args.stagedRequestId);
  if (reqErr) {
    return { ok: false, errors: [{ path: '/staged_request_id', message: reqErr }] };
  }
  const apprErr = validateRequestId(args.approvalRequestId);
  if (apprErr) {
    return { ok: false, errors: [{ path: '/approval_request_id', message: apprErr }] };
  }

  // Idempotent replay short-circuit: if we already processed this
  // approvalRequestId, return the stored response *before* the terminal-state
  // check fires (the file is in `approved` state precisely because we already
  // ran this approval).
  //
  // Defense against approvalRequestId reuse with a different stagedRequestId:
  // if the stored result's stagedRequestId doesn't match the new args, the
  // caller is misusing the idempotency key — fail loudly rather than return
  // a misleading response.
  const stored = getProcessedRequest(opts.index, args.approvalRequestId);
  if (stored !== null) {
    const storedTyped = stored as TransactionResult<ApproveResult>;
    if (
      storedTyped.ok &&
      storedTyped.data &&
      storedTyped.data.stagedRequestId !== args.stagedRequestId
    ) {
      return {
        ok: false,
        errors: [
          {
            path: '/approval_request_id',
            message: `approval_request_id reused for a different staged_request_id (original: ${storedTyped.data.stagedRequestId}, attempted: ${args.stagedRequestId})`,
          },
        ],
      };
    }
    return { ...storedTyped, replayed: true };
  }

  // Load + terminal-state check (source of truth is the staging file).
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

  // Story 7.4 — when the caller supplies `editPayload`, substitute it for
  // both (1) the staging file's permanent record AND (2) the canonical
  // applyFn input. The `payload` local thus reflects what's about to be
  // applied, and the staging frontmatter records what the human edited to.
  const editApplied = args.editPayload !== undefined;
  const payload = editApplied ? args.editPayload : loaded.frontmatter.payload;
  const operation = loaded.rowOperation;
  const target = loaded.rowTargetEntity;
  const decidedAt = opts.now?.() ?? new Date().toISOString();
  // Story 26.9 review: the terminal check reads the row, so a decision that
  // fails after the index update (e.g. the git commit) must put the row back,
  // or every retry would answer "already decided".
  const originalRow = getStagedWriteRow(opts.index, args.stagedRequestId);

  // Story 26.9: a proposal git has not recorded yet (an unflushed batched
  // write) is committed first, so its decided row can be rebuilt from history.
  try {
    await commitUntrackedProposals(opts.dataRepoRoot, [loaded.relativePath], opts.identity);
  } catch (err) {
    return { ok: false, errors: [{ path: '/', message: `could not commit the proposal before its decision: ${(err as Error).message}` }] };
  }

  const result = await withTransaction<ApproveResult>(
    {
      dataRepoRoot: opts.dataRepoRoot,
      index: opts.index,
      validator: opts.validator,
      meta: {
        operation: 'approved',
        scope: operation,
        summary: `apply ${operation}${target ? ' on ' + target : ''}`,
        requestId: args.approvalRequestId,
        batchId: loaded.rowBatchId,
        provenance: { kind: 'human' },
        reasoning: `staged_request_id: ${args.stagedRequestId}; ${args.humanReasoning}`,
        // Story 26.9: the decision, machine-readable (the staged file is
        // deleted by this commit; a rebuild reads these trailers).
        trailers: [
          ['staged_decision', 'approve'],
          ['staged_request_id', args.stagedRequestId],
          ['decided_at', decidedAt],
          ...(opts.decidedBy && USERNAME_RE.test(opts.decidedBy) ? ([['decided_by', opts.decidedBy]] as const) : []),
          // Story 26.9 review: the exact reasoning (git's message cleanup
          // trims whitespace in the readable `reasoning:` block).
          ['reasoning_json', encodeTrailerJson(args.humanReasoning)],
          ...(editApplied ? ([['edited_payload', encodeTrailerJson(payload)]] as const) : []),
        ],
      },
      ...(opts.identity ? { identity: opts.identity } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    },
    async (tx) => {
      await args.applyFn(tx, payload);
      // Story 26.9: decided proposals leave staging/ in the decision commit;
      // the review history is recovered from git.
      tx.deleteFile(loaded.relativePath);
      tx.upsertStagedWrite({
        request_id: args.stagedRequestId,
        batch_id: loaded.rowBatchId,
        status: 'approved',
        proposed_by_agent: proposedByAgentString(loaded.frontmatter.proposed_by),
        proposed_at: loaded.frontmatter.proposed_at,
        target_entity: target,
        operation,
        file_path: loaded.relativePath,
        // Story 7.3: preserve surety across status flips. Story 7.4: when an
        // edit_payload was supplied, the index row reflects the edited
        // surety (consistent with the canonical-store write).
        surety: extractSuretyFromPayload(payload),
      });
      return {
        stagedRequestId: args.stagedRequestId,
        approvalRequestId: args.approvalRequestId,
      };
    },
  );
  if (!result.ok && originalRow) upsertStagedWriteRow(opts.index, originalRow);
  if (result.ok && !result.replayed) await removeEmptyBatchFolders(opts.dataRepoRoot, [loaded.relativePath]);
  return result;
}
