import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { listCategories, type CategoryRow } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  ERROR_TYPES,
  problem,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

/**
 * Story 8.3 — `GET /api/categories`.
 *
 * Returns the distinct `category:`-prefixed tags currently in use, with
 * counts. Drives the `<CategorySidebar>` + `/categories` index page.
 *
 * Read-only; no AI-provenance envelope; no body. NEVER logs raw tag values
 * (NFR21 privacy floor) — count-shape only.
 */

interface CategoriesResponse {
  rows: CategoryRow[];
  total: number;
}

export function registerListCategoriesRoute(
  app: FastifyInstance,
  ctx: ServerContext,
): void {
  app.get(
    '/api/categories',
    async (request: FastifyRequest, reply: FastifyReply): Promise<CategoriesResponse | void> => {
      const start = Date.now();
      try {
        const result = listCategories(ctx.index);
        const duration_ms = Date.now() - start;
        // P-LOW-3 review patch: use request.log for consistency with the
        // error path (rather than ctx.logger). P-MED-1: surface true total
        // separately from rows.length so SPA can detect truncation.
        request.log.info(
          {
            msg: 'list_categories',
            request_id: request.requestId,
            returned: result.rows.length,
            total: result.total,
            duration_ms,
          },
          'list_categories',
        );
        return { rows: result.rows, total: result.total };
      } catch (err) {
        const rawMessage = err instanceof Error ? err.message : 'internal error';
        const safeMessage = rawMessage.split(ctx.dataRepoRoot).join('<data-repo>');
        request.log.error(
          { msg: 'list_categories_failed', request_id: request.requestId, err },
          'list_categories_failed',
        );
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.internal,
            title: 'Internal server error',
            status: 500,
            detail: `list_categories: ${safeMessage}`,
            requestId: request.requestId,
          }),
        );
        return;
      }
    },
  );
}
