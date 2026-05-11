import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import {
  executeApproveStagedWrite,
  parseApproveArgs,
} from '../operations/approve.js';
import { isProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

export function registerApproveStagedWriteRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  app.post(
    '/api/approve_staged_write',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = parseApproveArgs(request.body, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      const result = await executeApproveStagedWrite(ctx, registry, request.requestId, parsed);
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
}
