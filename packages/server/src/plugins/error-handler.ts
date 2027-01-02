import type { FastifyInstance, FastifyError, FastifyRequest, FastifyReply } from 'fastify';
import {
  BLOB_RETRY_AFTER_SECONDS,
  BUSY_RETRY_AFTER_SECONDS,
  ERROR_TYPES,
  internalProblem,
  isLogged,
  isProblemDetails,
  markLogged,
  problem,
  type ProblemDetails,
  safeServerProblem,
  serverErrorLogLevel,
  validationProblem,
} from '../problem-details.js';
import { thrownProblem } from '../problem-mapper.js';

/**
 * `error-handler` plugin.
 *
 * Registers Fastify's `setErrorHandler`. Maps any thrown error to a
 * ProblemDetails response with the request's `request_id` stamped into
 * `instance`. Sets `Content-Type: application/problem+json` per RFC 9457.
 *
 * Discipline: NEVER include raw entity bodies in `detail` (NFR21). Field
 * names and Ajv-style validator messages are safe; arbitrary `err.message`
 * is treated as opaque (we don't truncate, but route handlers should
 * construct ProblemDetails themselves with safe `detail` text).
 */
export async function registerErrorHandlerPlugin(app: FastifyInstance): Promise<void> {
  // Story 35.6 — every 5xx Problem body, whichever route built it, leaves
  // through `safeServerProblem` (generic `internal` detail, other 5xx details
  // redacted); the original detail goes to the log (redacted) under the request id.
  app.addHook('preSerialization', async (request: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    if (!isProblemDetails(payload) || !(payload.status >= 500 || reply.statusCode >= 500)) return payload;
    const pd = payload.status >= 500 ? payload : { ...payload, status: reply.statusCode };
    // Review 35.6 — once per request: not again when the error was logged with it (unhandled throw, busy);
    // `warn` for retryable answers, nothing for the first-run setup 503s.
    const level = isLogged(pd) ? null : serverErrorLogLevel(pd);
    if (level) request.log[level]({ request_id: request.requestId, type: pd.type, status: pd.status, detail: pd.detail, ...(typeof pd.code === 'string' ? { code: pd.code } : {}) }, 'server_error_response');
    return safeServerProblem(pd);
  });

  app.setErrorHandler((err: FastifyError | Error, request: FastifyRequest, reply: FastifyReply) => {
    const requestId = request.requestId ?? 'unknown';

    // If a handler already returned a ProblemDetails, just respect it.
    if (isProblemDetails(err)) {
      sendProblem(reply, err);
      return;
    }

    // Fastify validation errors (schema-based) — surface as 400.
    const fastifyErr = err as FastifyError;
    if (
      fastifyErr.validation ||
      fastifyErr.statusCode === 400 ||
      fastifyErr.code === 'FST_ERR_VALIDATION'
    ) {
      const pd = validationProblem(
        requestId,
        fastifyErr.message ?? 'invalid request',
        fastifyErr.validation
          ? { validation_errors: fastifyErr.validation }
          : undefined,
      );
      sendProblem(reply, pd);
      return;
    }

    // Fastify 4xx with explicit statusCode → respect it.
    if (
      typeof fastifyErr.statusCode === 'number' &&
      fastifyErr.statusCode >= 400 &&
      fastifyErr.statusCode < 500
    ) {
      const pd = problem({
        type: `https://ancestry-manager.dev/errors/http-${fastifyErr.statusCode}`,
        title: fastifyErr.name ?? 'Request error',
        status: fastifyErr.statusCode,
        detail: fastifyErr.message ?? 'request error',
        requestId,
      });
      sendProblem(reply, pd);
      return;
    }

    // Story 25.2 — a write that waited too long for the repo write lock:
    // 503 busy with Retry-After, never a 500.
    if (sendBusyIfBusy(request, reply, err)) return;

    // Anything else: 500 internal. Log with the error attached (redacted by
    // the logger, Story 35.6) so the operator can diagnose; the body is generic.
    request.log.error({ err, request_id: requestId }, 'unhandled server error');
    const pd = markLogged(internalProblem(requestId, 'internal error'));
    sendProblem(reply, pd);
  });
}

/** Send a ProblemDetails with the RFC 9457 content type. */
export function sendProblem(reply: FastifyReply, pd: ProblemDetails): void {
  // Story 25.2 review: every busy (503) response carries Retry-After,
  // whichever route sends it.
  if (pd.type === ERROR_TYPES.busy) reply.header('retry-after', String(BUSY_RETRY_AFTER_SECONDS));
  // Story 26.3 — likewise for an unreachable blob store.
  if (pd.type === ERROR_TYPES.blob_unavailable) reply.header('retry-after', String(BLOB_RETRY_AFTER_SECONDS));
  reply
    .status(pd.status)
    .header('content-type', 'application/problem+json; charset=utf-8')
    .send(pd);
}

/**
 * If `err` is one of the expected thrown errors (write-lock timeout, blob store
 * unreachable, blob missing or damaged, attachment content, request id reused),
 * send its Problem (the shared mapper, `problem-mapper.ts`) and return true.
 * Route-level catch-alls call this first, so a busy write never turns into a 500.
 */
export function sendBusyIfBusy(request: FastifyRequest, reply: FastifyReply, err: unknown): boolean {
  const pd = thrownProblem(err, request.requestId ?? 'unknown', request.log);
  if (pd === null) return false;
  sendProblem(reply, pd);
  return true;
}

export { requestIdReusedProblem } from '../problem-mapper.js';
