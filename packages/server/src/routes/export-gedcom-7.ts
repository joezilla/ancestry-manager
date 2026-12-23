import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ServerContext } from '../context.js';
import {
  executeExportGedcom7,
  parseExportGedcom7Args,
} from '../operations/export-gedcom-7.js';
import {
  ERROR_TYPES,
  isProblemDetails,
  problem,
} from '../problem-details.js';
import { sendProblem, sendBusyIfBusy } from '../plugins/error-handler.js';

/**
 * Story 7.7 — `POST /api/export_gedcom_7`.
 *
 * Direct-execute write (no AI-provenance envelope; mirrors approve_staged_write
 * / start_batch HTTP path). Body: `{ output_relative_path? }`. Returns
 * `ExportGedcom7Result` JSON on success, Problem-Details on failure.
 *
 * Idempotency, atomic commit, and fidelity-report co-commit are enforced
 * inside `core.emitGedcom7()` via `withTransaction`. The route's job is to
 * shape args and never throw past the Fastify handler.
 */
export function registerExportGedcom7Route(
  app: FastifyInstance,
  ctx: ServerContext,
): void {
  app.post(
    '/api/export_gedcom_7',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = parseExportGedcom7Args(request.body, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      try {
        const result = await executeExportGedcom7(ctx, request.requestId, parsed);
        if (isProblemDetails(result)) {
          sendProblem(reply, result);
          return;
        }
        return result;
      } catch (err) {
        if (sendBusyIfBusy(request, reply, err)) return; // Story 25.2 review
        // Top-10 Rule "Never throw past a handler". Surface as 500 with a
        // safe detail — never leak internal paths or stack traces. Strip the
        // data repo root from any embedded path in the error message; fs
        // errors (ENOENT, EACCES, …) routinely embed absolute paths mid-string.
        const rawMessage = (err as Error).message ?? 'internal error';
        const safeMessage = rawMessage.split(ctx.dataRepoRoot).join('<data-repo>');
        request.log.error(
          {
            msg: 'export_gedcom_7_failed',
            request_id: request.requestId,
            error_count: 1,
            err,
          },
          'export_gedcom_7_failed',
        );
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.internal,
            title: 'GEDCOM 7 export failed',
            status: 500,
            detail: `export_gedcom_7: ${safeMessage}`,
            requestId: request.requestId,
          }),
        );
        return;
      }
    },
  );
}
