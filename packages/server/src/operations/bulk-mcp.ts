import {
  BULK_MAX_ITEMS,
  getProposedStagedWriteIdsByBatch,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from './registry.js';
import { executeBulkApproveStagedWrites, parseBulkApproveArgs } from './bulk-approve.js';
import { executeBulkRejectStagedWrites, parseBulkRejectArgs } from './bulk-reject.js';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';

/**
 * Story 20.3 — bulk approve / reject as MCP tools.
 *
 * Wraps the Story 13.6 bulk core (the same code the Review screen's bulk
 * actions use) and adds selection by `batch_id`: every still-`proposed`
 * write in the batch, applied in the order it was proposed, so a write that
 * names an entity created earlier in the batch lands after it. Batches
 * larger than the 500-item bulk cap run as consecutive chunks of one call.
 *
 * Retry safety: selecting by batch is naturally idempotent (a retry finds
 * only what is still proposed); explicit id lists take `bulk_request_id`.
 *
 * The user decided (2026-12-19) that agents may approve whole batches with
 * no extra gate.
 */

const BATCH_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

export type BulkKind = 'approve' | 'reject';

const ITEM_SCHEMA = {
  type: 'string',
  pattern: '^[0-9A-HJKMNP-TV-Z]{26}$',
} as const;

function toolSchema(kind: BulkKind): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      batch_id: {
        type: 'string',
        pattern: BATCH_ID_PATTERN.source,
        description: `${kind === 'approve' ? 'Approve' : 'Reject'} every still-proposed write in this batch (the _batch_id / start_batch id they were staged with), in the order they were proposed. Any size; runs in chunks of ${BULK_MAX_ITEMS}.`,
      },
      staged_request_ids: {
        type: 'array',
        items: ITEM_SCHEMA,
        minItems: 1,
        maxItems: BULK_MAX_ITEMS,
        uniqueItems: true,
        description: `Or: these staged writes (1–${BULK_MAX_ITEMS}). Give batch_id or staged_request_ids, not both.`,
      },
      human_reasoning: {
        type: 'string',
        minLength: 1,
        maxLength: 4000,
        description: `Why these writes are being ${kind === 'approve' ? 'approved' : 'rejected'}; recorded in the commit.`,
      },
      bulk_request_id: {
        ...ITEM_SCHEMA,
        description:
          'Optional idempotency key (fresh ULID) for a staged_request_ids call: a retry with the same key returns the stored result. Not used with batch_id, where a retry simply finds nothing left to do.',
      },
    },
    required: ['human_reasoning'],
    additionalProperties: false,
  };
}

export const BULK_TOOL_DEFS = [
  {
    name: 'bulk_approve_staged_writes',
    description:
      'Approve many staged writes in one call: a whole batch (batch_id) or a list of staged_request_ids. ' +
      'Writes apply in the order they were proposed; within a batch, create_attachment applies before attach_to_entity. ' +
      'Returns counts and a per-item status (approved, failed with a problem, or skipped_terminal if already approved/rejected). ' +
      'A failed item does not stop the others.',
    inputSchema: toolSchema('approve'),
  },
  {
    name: 'bulk_reject_staged_writes',
    description:
      'Reject many staged writes in one call: a whole batch (batch_id) or a list of staged_request_ids. ' +
      'The canonical store is unchanged; rejected create_attachment uploads have their stored binary removed. ' +
      'Returns counts and a per-item status.',
    inputSchema: toolSchema('reject'),
  },
] as const;

interface BulkSummary {
  bulk_request_id: string;
  batch_id?: string;
  total: number;
  succeeded: number;
  failed: number;
  skipped_terminal: number;
  chunks: number;
  per_item: unknown[];
}

export async function executeMcpBulk(
  kind: BulkKind,
  ctx: ServerContext,
  registry: OperationRegistry,
  requestId: string,
  args: Record<string, unknown>,
): Promise<BulkSummary | ProblemDetails> {
  const tool = kind === 'approve' ? 'bulk_approve_staged_writes' : 'bulk_reject_staged_writes';
  const hasBatch = args.batch_id !== undefined;
  const hasIds = args.staged_request_ids !== undefined;
  if (hasBatch === hasIds) {
    return validationProblem(requestId, `${tool}: give exactly one of batch_id or staged_request_ids`);
  }

  const run = async (ids: string[], bulkRequestId?: string) => {
    const input = {
      staged_request_ids: ids,
      human_reasoning: args.human_reasoning,
      ...(bulkRequestId !== undefined ? { bulk_request_id: bulkRequestId } : {}),
    };
    if (kind === 'approve') {
      const parsed = parseBulkApproveArgs(input, requestId);
      if (isProblemDetails(parsed)) return parsed;
      return executeBulkApproveStagedWrites(ctx, registry, requestId, parsed);
    }
    const parsed = parseBulkRejectArgs(input, requestId);
    if (isProblemDetails(parsed)) return parsed;
    return executeBulkRejectStagedWrites(ctx, requestId, parsed);
  };

  if (hasIds) {
    const bulkRequestId = args.bulk_request_id;
    if (bulkRequestId !== undefined && typeof bulkRequestId !== 'string') {
      return validationProblem(requestId, `${tool}: bulk_request_id must be a 26-char Crockford ULID`);
    }
    return run(args.staged_request_ids as string[], bulkRequestId);
  }

  // Selection by batch.
  if (typeof args.batch_id !== 'string' || !BATCH_ID_PATTERN.test(args.batch_id)) {
    return validationProblem(requestId, `${tool}: batch_id must match ${BATCH_ID_PATTERN.source}`);
  }
  if (args.bulk_request_id !== undefined) {
    return validationProblem(
      requestId,
      `${tool}: bulk_request_id is only for staged_request_ids calls; with batch_id a retry finds nothing left to do`,
    );
  }
  if (typeof args.human_reasoning !== 'string' || args.human_reasoning.trim().length === 0) {
    return validationProblem(requestId, `${tool}: human_reasoning is required (non-empty after trim)`);
  }
  const batchId = args.batch_id;
  const ids = getProposedStagedWriteIdsByBatch(ctx.index, batchId);
  const summary: BulkSummary = {
    bulk_request_id: '',
    batch_id: batchId,
    total: 0,
    succeeded: 0,
    failed: 0,
    skipped_terminal: 0,
    chunks: 0,
    per_item: [],
  };
  if (ids.length === 0) {
    return { ...summary, bulk_request_id: requestId };
  }
  for (let i = 0; i < ids.length; i += BULK_MAX_ITEMS) {
    const result = await run(ids.slice(i, i + BULK_MAX_ITEMS));
    if (isProblemDetails(result)) return result;
    if (summary.bulk_request_id === '') summary.bulk_request_id = result.bulk_request_id;
    summary.total += result.total;
    summary.succeeded += result.succeeded;
    summary.failed += result.failed;
    summary.skipped_terminal += result.skipped_terminal;
    summary.chunks += result.chunks;
    summary.per_item.push(...result.per_item);
  }
  return summary;
}
