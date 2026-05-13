import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  getProcessedRequestRow,
  newRequestId,
  validateBatchId,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { stageOperation } from '../operations/execute.js';
import {
  envelopeFromHeaders,
  validateProvenanceEnvelope,
} from '../provenance/validate.js';
import { isProblemDetails, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

/**
 * Register a single write route — `POST /api/<op>`.
 *
 * Pulls AI-provenance from `x-ai-*` headers, validates fail-closed, then
 * calls `stageOperation` against the OperationRegistry entry.
 *
 * Body shape: the operation's args object directly (no envelope). Optional
 * `_batch_id` field can override the default batch id.
 */
export function registerWriteRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
  opName: string,
): void {
  app.post(`/api/${opName}`, async (request: FastifyRequest, reply: FastifyReply) => {
    const op = registry.get(opName);
    if (!op) {
      // Should never happen — registry built statically — but defend.
      throw new Error(`server misconfigured: operation '${opName}' is not registered`);
    }
    const rawEnvelope = envelopeFromHeaders(
      request.headers as Record<string, string | string[] | undefined>,
      request.requestId,
    );
    if (isProblemDetails(rawEnvelope)) {
      sendProblem(reply, rawEnvelope);
      return;
    }
    const envelope = validateProvenanceEnvelope(rawEnvelope, request.requestId);
    if (isProblemDetails(envelope)) {
      sendProblem(reply, envelope);
      return;
    }

    const body = request.body as Record<string, unknown> | undefined;
    let batchId: string | undefined;
    if (body && typeof body._batch_id === 'string') {
      // F8: validate caller-supplied _batch_id at the boundary, not after
      // buildPayload has minted ULIDs only to have core/staging reject them.
      const batchErr = validateBatchId(body._batch_id);
      if (batchErr) {
        sendProblem(reply, validationProblem(request.requestId, `_batch_id: ${batchErr}`));
        return;
      }
      batchId = body._batch_id;
    }
    // Strip server-extension fields before handing to the operation.
    const args = body ? omit(body, ['_batch_id', '_provenance']) : {};

    // Story 7.2: detect idempotent replays. If this request_id was
    // already processed, `stageOperation` short-circuits (no counter
    // bump, no event publish, returns the original response shape).
    // Set `x-replayed: true` so the AI peer can detect dedup without
    // parsing the body. Probe the processed_requests row BEFORE the
    // call so we know with certainty whether the stage is a replay.
    const priorRow = getProcessedRequestRow(ctx.index, request.requestId);
    const isReplay = priorRow !== null;

    const result = await stageOperation({
      ctx,
      op,
      requestId: request.requestId,
      provenance: envelope,
      rawArgs: args,
      ...(batchId !== undefined ? { batchId } : {}),
    });
    if (isProblemDetails(result)) {
      sendProblem(reply, result);
      return;
    }
    if (isReplay) {
      reply.header('x-replayed', 'true');
      request.log.info(
        {
          msg: 'idempotent_replay',
          request_id: request.requestId,
          original_processed_at: priorRow?.processed_at,
          operation: opName,
        },
        'idempotent_replay',
      );
    }
    return result;
  });
}

function omit<T extends Record<string, unknown>>(obj: T, keys: string[]): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) {
    if (!keys.includes(k)) out[k] = obj[k];
  }
  return out as Partial<T>;
}

/** Mint a fresh request_id (used when handlers need a fresh one mid-flow). */
export const mintRequestId = newRequestId;
