import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import {
  executeRejectStagedWrite,
  parseRejectArgs,
} from '../operations/approve.js';
import { isProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

export function registerRejectStagedWriteRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  // Note: parseRejectArgs/executeReject don't need the registry (no applyFn
  // dispatch on rejection — the canonical store is untouched). The registry
  // is still passed so the signature parity with approve_staged_write holds
  // and future cleanups stay easy.
  void registry;
  app.post(
    '/api/reject_staged_write',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = parseRejectArgs(request.body, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      const result = await executeRejectStagedWrite(ctx, request.requestId, parsed);
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
}
