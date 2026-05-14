import {
  bulkApprove as coreBulkApprove,
  BULK_MAX_ITEMS,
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

export async function executeBulkApproveStagedWrites(
  ctx: ServerContext,
  registry: OperationRegistry,
  requestId: string,
  args: BulkApproveStagedWritesArgs,
): Promise<BulkApproveResult | ProblemDetails> {
  void requestId;
  const bulkRequestId = args.bulk_request_id ?? newRequestId();

  const result = await coreBulkApprove({
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    ...(ctx.identity ? { identity: ctx.identity } : {}),
    now: ctx.now,
    applyFnFactory: (operation: string) => {
      const op = registry.get(operation);
      if (!op) return undefined;
      return async (tx: TransactionContext, payload: unknown) => {
        await op.apply(tx, payload, ctx);
      };
    },
    args: {
      stagedRequestIds: args.staged_request_ids,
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
