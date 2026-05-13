import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ServerContext } from '../context.js';
import {
  executeEndBatch,
  parseEndBatchArgs,
} from '../operations/batch-lifecycle.js';
import {
  envelopeFromHeaders,
  validateProvenanceEnvelope,
} from '../provenance/validate.js';
import { isProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

/**
 * Story 7.1 — `POST /api/end_batch`.
 *
 * Requires AI provenance via `x-ai-*` headers. Body: `{ batch_id }`.
 * Returns `{ batch_id, finished_at, total_writes }`. 404 if batch missing,
 * 409 if already closed.
 */
export function registerEndBatchRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post('/api/end_batch', async (request: FastifyRequest, reply: FastifyReply) => {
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
    const parsed = parseEndBatchArgs(request.body, request.requestId);
    if (isProblemDetails(parsed)) {
      sendProblem(reply, parsed);
      return;
    }
    const result = await executeEndBatch(ctx, request.requestId, parsed);
    if (isProblemDetails(result)) {
      sendProblem(reply, result);
      return;
    }
    return result;
  });
}
