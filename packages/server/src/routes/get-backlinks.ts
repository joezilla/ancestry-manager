import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getBacklinksWithDisplayNames } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { validationProblem, isProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { ENTITY_ID_PATTERN, ENTITY_ID_PREFIX_HELP } from './id-pattern.js';

interface GetBacklinksInput {
  id?: string;
}

interface BacklinksResponse {
  backlinks: Array<{
    source_id: string;
    link_kind: 'explicit' | 'tag_match';
    /**
     * Source entity's display_name when available (JOIN'd at query time).
     * Null when the source has no display_name OR no entities-table row
     * (dangling backlink — defensive, theoretically impossible). Story 2.4
     * added this so the SPA's `EntityLink` can render friendly names
     * without N+1 fetches.
     */
    display_name: string | null;
    /**
     * Story 6.4: tag_match rows only — the source's full tag set (sorted),
     * used by the SPA's Promote-to-Evidence dialog to render the source's
     * canonical tags. Empty array on `'explicit'` rows.
     */
    source_tags: string[];
    /**
     * Story 6.4: tag_match rows only — the intersection of the source's
     * tags with the target entity's tags (categories excluded). Server-
     * computed so the dialog renders honest "Matched on tag(s): …" copy
     * even if the target's tag set has rotated between page load and
     * dialog open. Empty array on `'explicit'` rows.
     */
    matched_tags: string[];
  }>;
}

/**
 * Shared handler. Returns the backlinks list (possibly empty) on success or a
 * Problem-Details on validation failure. Unlike `get_entity`, an unknown-but-
 * grammar-valid ID returns an EMPTY backlinks list (NOT 404) — `getBacklinks`
 * is a derived-index query that legitimately returns 0 results for any ID.
 */
export function executeGetBacklinks(
  ctx: ServerContext,
  requestId: string,
  input: GetBacklinksInput,
): BacklinksResponse | ReturnType<typeof validationProblem> {
  if (typeof input.id !== 'string' || !ENTITY_ID_PATTERN.test(input.id)) {
    return validationProblem(
      requestId,
      `get_backlinks: id must be a valid entity ID (${ENTITY_ID_PREFIX_HELP})`,
    );
  }
  const rows = getBacklinksWithDisplayNames(ctx.index, input.id);
  return {
    backlinks: rows.map((r) => ({
      source_id: r.sourceId,
      link_kind: r.linkKind,
      display_name: r.displayName,
      source_tags: r.sourceTags,
      matched_tags: r.matchedTags,
    })),
  };
}

export function registerGetBacklinksRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post(
    '/api/get_backlinks',
    async (request: FastifyRequest<{ Body: GetBacklinksInput }>, reply) => {
      const result = executeGetBacklinks(ctx, request.requestId, request.body ?? {});
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
  app.get(
    '/api/get_backlinks',
    async (request: FastifyRequest<{ Querystring: GetBacklinksInput }>, reply) => {
      const result = executeGetBacklinks(ctx, request.requestId, request.query ?? {});
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
}
