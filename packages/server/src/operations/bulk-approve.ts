import {
  bulkApprove as coreBulkApprove,
  BULK_MAX_ITEMS,
  getStagedWriteRow,
  loadStagingFile,
  newRequestId,
  type BulkApproveResult,
  type TransactionContext,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from './registry.js';
import {
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { actingIdentityOpt, decidedByOpt } from '../auth/acting.js';
import { flushBatchesOf } from './flush-batch.js';

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_REASONING_CHARS = 4000;

export interface BulkApproveStagedWritesArgs {
  staged_request_ids: string[];
  human_reasoning: string;
  bulk_request_id?: string;
}

export function parseBulkApproveArgs(
  input: unknown,
  requestId: string,
): BulkApproveStagedWritesArgs | ProblemDetails {
  if (!input || typeof input !== 'object') {
    return validationProblem(requestId, 'bulk_approve_staged_writes: args must be an object');
  }
  const v = input as Record<string, unknown>;

  if (!Array.isArray(v.staged_request_ids)) {
    return validationProblem(
      requestId,
      'bulk_approve_staged_writes: staged_request_ids must be an array',
    );
  }
  if (v.staged_request_ids.length === 0) {
    return validationProblem(
      requestId,
      'bulk_approve_staged_writes: staged_request_ids must contain at least 1 item',
    );
  }
  if (v.staged_request_ids.length > BULK_MAX_ITEMS) {
    return validationProblem(
      requestId,
      `bulk_approve_staged_writes: staged_request_ids exceeds limit (${BULK_MAX_ITEMS})`,
    );
  }
  for (const id of v.staged_request_ids) {
    if (typeof id !== 'string' || !ULID_PATTERN.test(id)) {
      return validationProblem(
        requestId,
        `bulk_approve_staged_writes: invalid staged_request_id '${String(id)}' (must be 26-char Crockford ULID)`,
      );
    }
  }
  // Reject duplicates so the bulk operation can never approve the same
  // staged_request_id twice within one call.
  const idSet = new Set(v.staged_request_ids as string[]);
  if (idSet.size !== v.staged_request_ids.length) {
    return validationProblem(
      requestId,
      'bulk_approve_staged_writes: duplicate staged_request_ids in input',
    );
  }

  if (typeof v.human_reasoning !== 'string' || v.human_reasoning.trim().length === 0) {
    return validationProblem(
      requestId,
      'bulk_approve_staged_writes: human_reasoning is required (non-empty after trim)',
    );
  }
  if (v.human_reasoning.length > MAX_REASONING_CHARS) {
    return validationProblem(
      requestId,
      `bulk_approve_staged_writes: human_reasoning exceeds ${MAX_REASONING_CHARS} chars`,
    );
  }

  let bulk_request_id: string | undefined;
  if (v.bulk_request_id !== undefined) {
    if (typeof v.bulk_request_id !== 'string' || !ULID_PATTERN.test(v.bulk_request_id)) {
      return validationProblem(
        requestId,
        'bulk_approve_staged_writes: bulk_request_id must be a 26-char Crockford ULID',
      );
    }
    bulk_request_id = v.bulk_request_id;
  }

  return {
    staged_request_ids: v.staged_request_ids as string[],
    human_reasoning: v.human_reasoning,
    ...(bulk_request_id !== undefined ? { bulk_request_id } : {}),
  };
}

/**
 * Story 13.6 AC #4 — operation priority for chained-batch ordering.
 *
 * Within a single `batch_id`, `create_attachment` MUST apply before
 * `attach_to_entity` (which references the Attachment by `attachment_id`).
 * Other operations have no dependency relationship; they keep priority 0
 * and are sorted via stable ordering.
 *
 * Cross-batch ordering is preserved: the comparator returns 0 when batch_ids
 * differ, and `Array.prototype.sort` in V8 is stable.
 */
// Story 20.5: negative so the attachment chain applies BEFORE the other
// writes of its batch (evidence and regions can now cite an attachment that
// the same batch attaches to their Source). Everything else stays at 0, in
// proposal order.
// Story 26.4b: `create_source` sits between them — the inbox's blob flow
// batches create_attachment + create_source + attach_to_entity (the attach
// targets the Source the same batch creates).
const OPERATION_PRIORITY: Record<string, number> = {
  create_attachment: -2,
  create_source: -1.5,
  attach_to_entity: -1,
};

/**
 * Story 13.6 AC #4 — reorder the input staged_request_ids so that within
 * each batch, `create_attachment` ops apply before `attach_to_entity` ops.
 * IDs that can't be resolved to a staged_writes row (legacy or already
 * rejected/approved) keep their original position via priority 0.
 */
/** @internal Exported for tests (Story 26.4b review). */
export function reorderForChainedFlow(
  ctx: ServerContext,
  stagedRequestIds: string[],
): string[] {
  // Story 13.6 review P4: unresolved rows (legacy IDs, already-rejected,
  // races) MUST NOT collapse into a single empty-string cohort and then
  // get reordered against each other by operation priority. Each unresolved
  // row gets a UNIQUE sentinel batch_id so the comparator's "different
  // batch → preserve originalIndex" branch fires for every pair.
  const rows = stagedRequestIds.map((id) => ({
    id,
    row: getStagedWriteRow(ctx.index, id),
  }));
  return [...rows]
    .map((entry, originalIndex) => ({
      id: entry.id,
      batchId: entry.row?.batch_id ?? `__unresolved-${originalIndex}__`,
      priority: entry.row ? (OPERATION_PRIORITY[entry.row.operation] ?? 0) : 0,
      originalIndex,
    }))
    .sort((a, b) => {
      if (a.batchId !== b.batchId) return a.originalIndex - b.originalIndex;
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.originalIndex - b.originalIndex;
    })
    .map((entry) => entry.id);
}

export async function executeBulkApproveStagedWrites(
  ctx: ServerContext,
  registry: OperationRegistry,
  requestId: string,
  args: BulkApproveStagedWritesArgs,
): Promise<BulkApproveResult | ProblemDetails> {
  void requestId;
  const bulkRequestId = args.bulk_request_id ?? newRequestId();

  // Story 13.6 AC #4: reorder the staged_request_ids so chained Attachment
  // dependencies apply in the correct order (create_attachment before
  // attach_to_entity within the same batch). Cross-batch order preserved.
  const orderedIds = reorderForChainedFlow(ctx, args.staged_request_ids);

  // Story 25.2 review: expensive preparation (hashing, metadata, text
  // extraction) runs before any chunk takes the repo write lock.
  for (const id of orderedIds) {
    const row = getStagedWriteRow(ctx.index, id);
    const op = row && row.status === 'proposed' ? registry.get(row.operation) : undefined;
    if (!op?.prepareApply) continue;
    const payload = await loadStagingFile(ctx.index, ctx.dataRepoRoot, id)
      .then((l) => l.frontmatter.payload as unknown)
      .catch(() => undefined);
    if (payload !== undefined && payload !== null) await op.prepareApply(payload, ctx);
  }

  // 27.3 review: commit the proposals' waiting batches as their proposers first.
  await flushBatchesOf(ctx, orderedIds.map((id) => getStagedWriteRow(ctx.index, id)?.batch_id));
  const result = await coreBulkApprove({
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    ...actingIdentityOpt(ctx),
    ...decidedByOpt(),
    now: ctx.now,
    applyFnFactory: (operation: string) => {
      const op = registry.get(operation);
      if (!op) return undefined;
      return async (tx: TransactionContext, payload: unknown) => {
        await op.apply(tx, payload, ctx);
      };
    },
    args: {
      stagedRequestIds: orderedIds,
      humanReasoning: args.human_reasoning,
      bulkRequestId,
    },
  });

  ctx.logger.info(
    {
      msg: 'bulk_approved',
      provenance: 'human',
      bulk_request_id: result.bulk_request_id,
      total: result.total,
      succeeded: result.succeeded,
      failed: result.failed,
      skipped_terminal: result.skipped_terminal,
      chunks: result.chunks,
      human_reasoning_chars: args.human_reasoning.length,
    },
    'bulk_approved',
  );

  return result;
}
