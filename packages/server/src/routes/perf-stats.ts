import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ERROR_TYPES, problem } from '../problem-details.js';
import { isLoopbackIp } from '../transport/http-exposure.js';
import type { PerfAggregator } from '../perf/aggregator.js';

/**
 * Story 25.1 — diagnostic perf routes.
 *
 *   GET  /api/perf_stats  aggregated spans, SQL fingerprints, counters, loop delay
 *   POST /api/perf_reset  clear the aggregates (the load test calls it per scenario)
 *
 * Diagnostic only: deliberately NOT published as MCP tools. They answer 404
 * unless perf mode is on (ANCESTRY_PERF=1) and 403 to any non-loopback client.
 */
export function registerPerfRoutes(app: FastifyInstance, perf: PerfAggregator | null): void {
  const guard = (request: FastifyRequest, reply: FastifyReply): boolean => {
    if (!perf) {
      reply
        .code(404)
        .type('application/problem+json')
        .send(
          problem({
            type: ERROR_TYPES.not_found,
            title: 'Not Found',
            status: 404,
            detail: 'Perf mode is off. Start the server with ANCESTRY_PERF=1 to enable /api/perf_stats.',
            requestId: request.requestId,
          }),
        );
      return false;
    }
    if (!isLoopbackIp(request.ip)) {
      reply
        .code(403)
        .type('application/problem+json')
        .send(
          problem({
            type: ERROR_TYPES.forbidden,
            title: 'Forbidden',
            status: 403,
            detail: 'Perf diagnostics are only available from this machine.',
            requestId: request.requestId,
          }),
        );
      return false;
    }
    return true;
  };

  app.get('/api/perf_stats', async (request, reply) => {
    if (!guard(request, reply) || !perf) return reply;
    return reply.send(perf.snapshot());
  });

  app.post('/api/perf_reset', async (request, reply) => {
    if (!guard(request, reply) || !perf) return reply;
    // Require JSON: a cross-site "simple" POST (text/plain, form) from a page
    // in the developer's browser can't send it without a CORS preflight.
    if (!(request.headers['content-type'] ?? '').startsWith('application/json')) {
      reply
        .code(415)
        .type('application/problem+json')
        .send(
          problem({
            type: ERROR_TYPES.validation,
            title: 'Unsupported Media Type',
            status: 415,
            detail: 'perf_reset requires content-type: application/json.',
            requestId: request.requestId,
          }),
        );
      return reply;
    }
    perf.reset();
    return reply.send({ ok: true, since: perf.snapshot().since });
  });
}
