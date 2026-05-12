import { stage, newBatchId, type TransactionResult } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  envelopeToAgentProvenance,
  type ProvenanceEnvelope,
} from '../provenance/validate.js';
import {
  isProblemDetails,
  validationProblem,
  internalProblem,
  type ProblemDetails,
} from '../problem-details.js';
import type { AnyOperationDefinition, OperationDefinition } from './types.js';

export interface StageOperationOptions {
  ctx: ServerContext;
  op: OperationDefinition<unknown, unknown> | AnyOperationDefinition;
  requestId: string;
  provenance: ProvenanceEnvelope;
  rawArgs: unknown;
  batchId?: string;
}

export interface StageOperationSuccess {
  request_id: string;
  status: 'staged';
}

/**
 * Standard wrapper that runs an operation's parseArgs → buildPayload → stage()
 * sequence and returns either the typed `{request_id, status: "staged"}`
 * response or a ProblemDetails.
 *
 * Shared by every HTTP write route AND every MCP write tool. AC10 — one
 * implementation per transport.
 */
export async function stageOperation(
  options: StageOperationOptions,
): Promise<StageOperationSuccess | ProblemDetails> {
  const { ctx, op, requestId, provenance, rawArgs } = options;

  const parsed = op.parseArgs(rawArgs, requestId);
  if (isProblemDetails(parsed)) return parsed;

  const agentProvenance = envelopeToAgentProvenance(provenance);
  const batchId = options.batchId ?? defaultBatchId(ctx);
  const ectx = {
    ctx,
    requestId,
    provenance: agentProvenance,
    batchId,
  };

  let payload: unknown;
  try {
    payload = op.buildPayload(parsed, ectx);
  } catch (err) {
    return internalProblem(requestId, (err as Error).message);
  }
  const target = op.targetEntity(parsed);

  const result: TransactionResult<unknown> = await stage({
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    ...(ctx.identity ? { identity: ctx.identity } : {}),
    now: ctx.now,
    args: {
      requestId,
      batchId,
      proposedBy: agentProvenance,
      targetEntity: target,
      operation: op.name,
      payload,
    },
  });

  if (!result.ok) {
    return validationProblem(
      requestId,
      result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ?? 'stage() failed',
      { errors: result.errors },
    );
  }
  // AC6: emit an info-level log with the operation-scoped fields per
  // architecture.md > Logging table.
  ctx.logger.info(
    {
      msg: 'staged',
      operation: op.name,
      entity_id: target ?? undefined,
      provenance: `agent:${provenance.model}@${provenance.version}/${provenance.prompt_template_id}`,
      batch_id: batchId,
      request_id: requestId,
    },
    'staged',
  );
  // Story 6.1 patch D1: surface the target entity id so the SPA can render an
  // EntityLink for newly-staged Sources (and other entities) without waiting
  // for the review-queue approval. `target` may be undefined for write ops
  // that don't have a single entity target (e.g., approve_staged_write).
  return {
    request_id: requestId,
    status: 'staged',
    ...(target !== undefined && target !== null ? { target_entity: target } : {}),
  };
}

/**
 * Default batch_id when the caller doesn't supply one. F6: one batch per
 * REQUEST in v0.1 — the date prefix is a human-readable convenience, not a
 * grouping mechanism. Story 7.1 introduces caller-driven
 * `start_batch`/`end_batch` for true cross-request batching; until then,
 * any caller that wants multiple writes in the same batch must pass an
 * explicit `_batch_id`.
 */
export function defaultBatchId(ctx: ServerContext): string {
  const isoDate = ctx.now().slice(0, 10).replace(/-/g, '');
  return `batch-default-${isoDate}-${newBatchId().slice(0, 6).toLowerCase()}`;
}
