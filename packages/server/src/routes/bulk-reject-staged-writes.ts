import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ServerContext } from '../context.js';
import {
  executeBulkRejectStagedWrites,
  parseBulkRejectArgs,
} from '../operations/bulk-reject.js';
import { isProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

export function registerBulkRejectStagedWritesRoute(
  app: FastifyInstance,
  ctx: ServerContext,
): void {
  app.post(
    '/api/bulk_reject_staged_writes',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = parseBulkRejectArgs(request.body, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      const result = await executeBulkRejectStagedWrites(ctx, request.requestId, parsed);
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
}
