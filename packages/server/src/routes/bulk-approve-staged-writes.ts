import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import {
  executeBulkApproveStagedWrites,
  parseBulkApproveArgs,
} from '../operations/bulk-approve.js';
import { isProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

export function registerBulkApproveStagedWritesRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  app.post(
    '/api/bulk_approve_staged_writes',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = parseBulkApproveArgs(request.body, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      const result = await executeBulkApproveStagedWrites(ctx, registry, request.requestId, parsed);
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
}
