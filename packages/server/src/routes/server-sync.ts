import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, problem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

/**
 * Story 28.5 — the push scheduler's status and controls (server-deployment-spec §7).
 *
 *   GET  /api/server/sync          → status (owner: capability `settings`)
 *   POST /api/server/sync          → 202, runs now (409 while a run is in progress)
 *   POST /api/server/sync/resume   → clears a conflict/blocked stop and runs
 *
 * Registered in every mode so the permission table stays one table; in local
 * mode (no scheduler) they answer 404. Push status never goes in /api/health.
 */
export function registerServerSyncRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const scheduler = (request: FastifyRequest, reply: FastifyReply) => {
    if (ctx.gitSync) return ctx.gitSync;
    sendProblem(reply, problem({ type: ERROR_TYPES.not_found, title: 'Not Found', status: 404, detail: 'not-server-mode: scheduled sync runs only in server mode', requestId: request.requestId }));
    return null;
  };

  app.get('/api/server/sync', async (request, reply) => {
    const s = scheduler(request, reply);
    if (!s) return reply;
    return s.getStatus();
  });

  app.post('/api/server/sync', async (request, reply) => {
    const s = scheduler(request, reply);
    if (!s) return reply;
    if (s.isRunning()) {
      sendProblem(reply, problem({ type: ERROR_TYPES.conflict, title: 'Conflict', status: 409, detail: 'a sync is already running', requestId: request.requestId }));
      return reply;
    }
    void s.runNow({ manual: true }).catch(() => undefined);
    reply.code(202);
    return s.getStatus();
  });

  app.post('/api/server/sync/resume', async (request, reply) => {
    const s = scheduler(request, reply);
    if (!s) return reply;
    void s.resume().catch(() => undefined);
    reply.code(202);
    return s.getStatus();
  });
}
