import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { DuplicateBatchError } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  executeStartBatch,
  parseStartBatchArgs,
} from '../operations/batch-lifecycle.js';
import {
  envelopeFromHeaders,
  validateProvenanceEnvelope,
} from '../provenance/validate.js';
import { ERROR_TYPES, isProblemDetails, problem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

/**
 * Story 7.1 — `POST /api/start_batch`.
 *
 * Requires AI provenance via `x-ai-*` headers (Top-10 Rule 2). Body:
 * `{ description?: string }`. Returns `{ batch_id, started_at, description }`.
 */
export function registerStartBatchRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post('/api/start_batch', async (request: FastifyRequest, reply: FastifyReply) => {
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
    const parsed = parseStartBatchArgs(request.body, request.requestId);
    if (isProblemDetails(parsed)) {
      sendProblem(reply, parsed);
      return;
    }
    // P6 review patch: surface DuplicateBatchError as 409. Astronomically
    // improbable with server-minted ULIDs, but a clock-rollback or a
    // generator bug shouldn't return 500.
    try {
      return executeStartBatch(ctx, parsed, envelope);
    } catch (err) {
      if (err instanceof DuplicateBatchError) {
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.conflict,
            title: 'Duplicate batch_id',
            status: 409,
            detail: `start_batch: a batch with id ${err.batchId} already exists`,
            requestId: request.requestId,
          }),
        );
        return;
      }
      throw err;
    }
  });
}
