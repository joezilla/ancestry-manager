/**
 * Rootline 2.0, Story 32.4 — POST /api/resolve_names {ids}: names for up to
 * 200 records at once, so the web app never shows a bare ID where a name is
 * known (docs/ui/ui-rules.md §3.5) and never asks one ID at a time.
 * Unknown or nameless IDs are simply left out of the answer.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ServerContext } from '../context.js';
import { validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { isRecordId, namesFor } from '../names.js';

export const RESOLVE_NAMES_MAX = 200;

export function registerResolveNamesRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post(
    '/api/resolve_names',
    async (request: FastifyRequest<{ Body: { ids?: unknown } }>, reply) => {
      const ids = request.body?.ids;
      if (!Array.isArray(ids))
        return sendProblem(
          reply,
          validationProblem(request.requestId, 'resolve_names: ids must be an array of record IDs'),
        );
      if (ids.length > RESOLVE_NAMES_MAX)
        return sendProblem(
          reply,
          validationProblem(
            request.requestId,
            `resolve_names: at most ${RESOLVE_NAMES_MAX} ids per call`,
          ),
        );
      return { names: namesFor(ctx, ids.filter(isRecordId)) };
    },
  );
}
