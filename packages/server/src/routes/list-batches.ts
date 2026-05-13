import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ServerContext } from '../context.js';
import {
  executeListBatches,
  parseListBatchesArgs,
} from '../operations/batch-lifecycle.js';
import { isProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

/**
 * Story 7.1 — `POST /api/list_batches` and `GET /api/list_batches`.
 *
 * Read tool — no provenance required. Args:
 * `{ status?: 'open' | 'closed' | 'all', limit?, offset? }`.
 */
export function registerListBatchesRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post(
    '/api/list_batches',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = parseListBatchesArgs(request.body, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      return executeListBatches(ctx, parsed);
    },
  );
  app.get(
    '/api/list_batches',
    async (request: FastifyRequest, reply: FastifyReply) => {
      // GET query strings arrive as strings — coerce limit/offset.
      // P9 review patch: use `Number()` instead of `parseInt()`. parseInt
      // is lenient: `parseInt("3abc", 10) === 3`, `parseInt("0.5", 10) === 0`.
      // `Number("3abc")` returns NaN; `Number("0.5")` returns 0.5 (caught
      // by the Number.isInteger check). Strict.
      const q = request.query as Record<string, string | undefined>;
      const coerced: Record<string, unknown> = {};
      if (q.status !== undefined) coerced.status = q.status;
      if (q.limit !== undefined) coerced.limit = Number(q.limit);
      if (q.offset !== undefined) coerced.offset = Number(q.offset);
      const parsed = parseListBatchesArgs(coerced, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      return executeListBatches(ctx, parsed);
    },
  );
}
