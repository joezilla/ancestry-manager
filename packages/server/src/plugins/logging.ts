import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';

/**
 * `logging` plugin.
 *
 * Emits a single `request` log on arrival and a single `response` log on
 * completion. Pino's defaults already include `time` and `level`; we add
 * `request_id`, `method`, `url`, and (on response) `status` + `duration_ms`.
 *
 * NEVER logs request bodies. NEVER logs response bodies. Per project-context
 * NFR21 (privacy floor) — canonical-store content stays out of logs.
 */
export async function registerLoggingPlugin(app: FastifyInstance): Promise<void> {
  // Suppress Fastify's default per-request log so we have one log per request.
  // Default: `info`-level `incoming request` + `request completed` lines.
  // We replace those with our own structured pair below.
  app.addHook('onRequest', async (request: FastifyRequest) => {
    request.log.info(
      {
        msg: 'request',
        method: request.method,
        url: request.url,
        request_id: request.requestId,
      },
      'request',
    );
  });

  app.addHook('onResponse', async (request: FastifyRequest, reply: FastifyReply) => {
    request.log.info(
      {
        msg: 'response',
        method: request.method,
        url: request.url,
        // Story 25.1 — the route template (e.g. /api/photos/:id) so timings
        // aggregate per endpoint.
        // Unmatched paths (404s, scanners) share one value instead of
        // putting arbitrary paths into the field.
        route: request.routeOptions?.url ?? '<not_found>',
        status: reply.statusCode,
        duration_ms: reply.elapsedTime,
        request_id: request.requestId,
      },
      'response',
    );
  });
}
