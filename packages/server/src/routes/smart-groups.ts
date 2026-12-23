import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  countEntities,
  queryEntities,
  readEntity,
  slugifyDisplayName,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  ERROR_TYPES,
  isProblemDetails,
  notFoundProblem,
  problem,
  validationProblem,
} from '../problem-details.js';
import { sendProblem, sendBusyIfBusy } from '../plugins/error-handler.js';
import {
  executeCreateSmartGroup,
  parseCreateSmartGroupArgs,
} from '../operations/create-smart-group.js';
import {
  executeUpdateSmartGroup,
  parseUpdateSmartGroupArgs,
} from '../operations/update-smart-group.js';
import {
  executeDeleteSmartGroup,
  parseDeleteSmartGroupArgs,
} from '../operations/delete-smart-group.js';
import { parseFiniteIntInRange } from './numeric-input.js';

/**
 * Story 8.2 — Smart Groups HTTP routes (Task 7).
 *
 * Five routes:
 *   POST   /api/smart_groups       — create
 *   GET    /api/smart_groups       — list (paginated)
 *   GET    /api/smart_groups/:id   — read one
 *   PATCH  /api/smart_groups/:id   — update (name | description | query)
 *   DELETE /api/smart_groups/:id   — delete
 *
 * Direct-execute, kind:'human'. Smart Groups are NOT MCP tools — user-config
 * authored from the SPA, not part of the AI-peer staging surface (AC23).
 */

const SMART_GROUP_ID_PATTERN = /^SG-[0-9A-HJKMNP-TV-Z]{26}$/;

// Story 8.5 — slug filter input pattern. Mirrors Story 5.3's
// slugifyDisplayName output (the canonical slug form: lowercase alphanumeric
// + hyphens, no leading/trailing hyphen). Used to reject malformed slug
// query-string values before any I/O.
const SMART_GROUP_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SMART_GROUP_SLUG_MAX_LENGTH = 200;

// Story 8.5 — defensive cap on the per-request iteration. Solo-user MVP
// expects N <= 50 smart groups; the cap prevents a runaway from blowing the
// log line / response. Mirrors the 500 cap in `list_categories` (Story 8.3),
// tighter because smart groups are user-curated, not tag-derived.
const SMART_GROUP_SLUG_MAX_ITER = 200;

interface SmartGroupSummary {
  id: string;
  name: string;
  description?: string | undefined;
  query: { text: string };
  created: string;
  updated: string;
}

async function loadSmartGroupSummary(
  ctx: ServerContext,
  id: string,
): Promise<SmartGroupSummary | null> {
  try {
    const file = await readEntity(ctx.dataRepoRoot, 'smart_group', id);
    const fm = file.frontmatter as Record<string, unknown>;
    const name = typeof fm.name === 'string' ? fm.name : '';
    const description = typeof fm.description === 'string' ? fm.description : undefined;
    const queryObj = fm.query as { text: string } | undefined;
    const text =
      queryObj && typeof queryObj.text === 'string' ? queryObj.text : '';
    return {
      id,
      name,
      ...(description !== undefined ? { description } : {}),
      query: { text },
      created: typeof fm.created === 'string' ? fm.created : '',
      updated: typeof fm.updated === 'string' ? fm.updated : '',
    };
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') return null;
    throw err;
  }
}

export function registerSmartGroupsRoutes(
  app: FastifyInstance,
  ctx: ServerContext,
): void {
  // ===== POST /api/smart_groups (create) =====
  app.post(
    '/api/smart_groups',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = parseCreateSmartGroupArgs(request.body, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      try {
        const result = await executeCreateSmartGroup(ctx, request.requestId, parsed);
        if (isProblemDetails(result)) {
          sendProblem(reply, result);
          return;
        }
        reply.code(201);
        return result;
      } catch (err) {
        return handleUnexpected(request, reply, ctx, 'create_smart_group', err);
      }
    },
  );

  // ===== GET /api/smart_groups (list, or slug-filter when `?slug=` is set) =====
  app.get(
    '/api/smart_groups',
    async (
      request: FastifyRequest<{
        Querystring: { limit?: unknown; offset?: unknown; slug?: unknown };
      }>,
      reply: FastifyReply,
    ) => {
      // Story 8.5 — slug-filter branch. Resolves a slug to its Smart Group(s)
      // by computing slugifyDisplayName(name) over the canonical list. Returns
      // `{ rows, match_count }` so the caller can distinguish:
      //   match_count === 0  → embed not_found
      //   match_count === 1  → embed found
      //   match_count >= 2   → embed ambiguous (multiple SGs share the slug)
      // Per AC #2, all three are HTTP 200 (the endpoint exists; the slug just
      // didn't resolve uniquely — 404 is reserved for "no such endpoint").
      if (request.query.slug !== undefined) {
        const start = performance.now();
        // Story 8.5 review patch P8: `?slug=a&slug=b` becomes a string[] per
        // Fastify's default qs parser. Surface this explicitly so the user
        // gets an honest "single value" error instead of the generic
        // "must be a string" branch (which incidentally fires because
        // `typeof Array === 'object'`).
        if (Array.isArray(request.query.slug)) {
          sendProblem(
            reply,
            validationProblem(
              request.requestId,
              'smart_groups: slug must be a single value (got an array)',
            ),
          );
          return;
        }
        if (typeof request.query.slug !== 'string') {
          sendProblem(
            reply,
            validationProblem(
              request.requestId,
              'smart_groups: slug must be a string',
            ),
          );
          return;
        }
        const slug = request.query.slug;
        if (slug.length === 0) {
          sendProblem(
            reply,
            validationProblem(
              request.requestId,
              'smart_groups: slug must be non-empty',
            ),
          );
          return;
        }
        if (slug.length > SMART_GROUP_SLUG_MAX_LENGTH) {
          sendProblem(
            reply,
            validationProblem(
              request.requestId,
              `smart_groups: slug exceeds ${SMART_GROUP_SLUG_MAX_LENGTH} chars`,
            ),
          );
          return;
        }
        if (!SMART_GROUP_SLUG_PATTERN.test(slug)) {
          sendProblem(
            reply,
            validationProblem(
              request.requestId,
              "smart_groups: slug must match /^[a-z0-9]+(-[a-z0-9]+)*$/ (client pre-normalizes via slugifyDisplayName)",
            ),
          );
          return;
        }
        try {
          // Use queryEntities' built-in `slug` filter (Story 5.3 — does the
          // slugifyDisplayName match in JS over `display_name`). Cap at
          // SMART_GROUP_SLUG_MAX_ITER defensively.
          // Story 8.5 review patch P7: `queryEntities`' built-in slug filter
          // (Story 5.3) removes the SQL `LIMIT` when `filter.slug` is set —
          // it fetches ALL rows of the type, then JS-filters by slug. That
          // defeats the SMART_GROUP_SLUG_MAX_ITER cap at scale. Split into
          // two steps so the SQL stays bounded at the cap:
          //   1. SQL: fetch up to SMART_GROUP_SLUG_MAX_ITER smart_group rows
          //      (no slug filter — pure type+order+limit).
          //   2. JS: filter by `slugifyDisplayName(display_name) === slug`.
          // At the documented solo-user expected N (<=50) this is identical;
          // at corrupted/scale-test N (>200) the SQL is now bounded too.
          const allTypeRows = queryEntities(ctx.index, {
            type: 'smart_group',
            limit: SMART_GROUP_SLUG_MAX_ITER,
            offset: 0,
            orderBy: 'updated_desc',
          });
          const indexRows = allTypeRows.filter(
            (r) => r.display_name !== null && slugifyDisplayName(r.display_name) === slug,
          );
          const matches: SmartGroupSummary[] = [];
          let corruptCount = 0;
          for (const row of indexRows) {
            try {
              const summary = await loadSmartGroupSummary(ctx, row.id);
              if (summary !== null) matches.push(summary);
            } catch (err) {
              corruptCount += 1;
              request.log.warn(
                {
                  msg: 'smart_group_by_slug_skipped_corrupt',
                  request_id: request.requestId,
                  smart_group_id: row.id,
                  error_class: 'corrupt_smart_group',
                  err,
                },
                'smart_group_by_slug: skipping corrupt entity file',
              );
            }
          }
          const durationMs = Math.round(performance.now() - start);
          // Per privacy floor: log the slug (public, derived from name) but
          // NOT the SG's `query.text` (may contain PII like "Otto Reppot").
          request.log.info(
            {
              msg: 'smart_group_by_slug',
              request_id: request.requestId,
              slug,
              match_count: matches.length,
              duration_ms: durationMs,
              corrupt_skipped: corruptCount,
            },
            'smart_group_by_slug',
          );
          return { rows: matches, match_count: matches.length };
        } catch (err) {
          return handleUnexpected(request, reply, ctx, 'smart_group_by_slug', err);
        }
      }

      const limitResult = parseFiniteIntInRange(
        request.query.limit,
        'smart_groups.limit',
        request.requestId,
        1,
        500,
      );
      if (isProblemDetails(limitResult)) {
        request.log.warn(
          {
            msg: 'list_smart_groups_invalid_args',
            request_id: request.requestId,
            error_class: 'validation',
            field: 'limit',
          },
          'list_smart_groups: invalid args',
        );
        sendProblem(reply, limitResult);
        return;
      }
      const offsetResult = parseFiniteIntInRange(
        request.query.offset,
        'smart_groups.offset',
        request.requestId,
        0,
        Number.MAX_SAFE_INTEGER,
      );
      if (isProblemDetails(offsetResult)) {
        request.log.warn(
          {
            msg: 'list_smart_groups_invalid_args',
            request_id: request.requestId,
            error_class: 'validation',
            field: 'offset',
          },
          'list_smart_groups: invalid args',
        );
        sendProblem(reply, offsetResult);
        return;
      }
      const limit = limitResult ?? 100;
      const offset = offsetResult ?? 0;

      try {
        const rows = queryEntities(ctx.index, {
          type: 'smart_group',
          limit,
          offset,
          orderBy: 'updated_desc',
        });
        // Per-row file read to surface `query.text`. Solo user; expected
        // N <= 50; acceptable for v1.0. Future optimization: denormalize
        // `query.text` into a column.
        // P9 review patch: corrupt SG files were 500-ing the whole list.
        // Now we try/catch per row, log a warn, and skip the bad file so the
        // rest of the list still renders.
        const summaries: SmartGroupSummary[] = [];
        let corruptCount = 0;
        for (const row of rows) {
          try {
            const summary = await loadSmartGroupSummary(ctx, row.id);
            if (summary !== null) summaries.push(summary);
          } catch (err) {
            corruptCount += 1;
            request.log.warn(
              {
                msg: 'list_smart_groups_skipped_corrupt',
                request_id: request.requestId,
                smart_group_id: row.id,
                error_class: 'corrupt_smart_group',
                err,
              },
              'list_smart_groups: skipping corrupt entity file',
            );
          }
        }
        // P5 review patch: count via `countEntities` (a pure COUNT(*) query)
        // instead of `queryEntities(...).length`, which was capped at the
        // default LIMIT 200 and gave a wrong `total` once SG count > 200.
        const total = countEntities(ctx.index, { type: 'smart_group' });
        request.log.info(
          {
            msg: 'list_smart_groups',
            request_id: request.requestId,
            returned: summaries.length,
            total,
            corrupt_skipped: corruptCount,
          },
          'list_smart_groups',
        );
        return { rows: summaries, total };
      } catch (err) {
        return handleUnexpected(request, reply, ctx, 'list_smart_groups', err);
      }
    },
  );

  // ===== GET /api/smart_groups/:id (detail) =====
  app.get(
    '/api/smart_groups/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const id = request.params.id;
      if (!SMART_GROUP_ID_PATTERN.test(id)) {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'get_smart_group: id must match /^SG-[0-9A-HJKMNP-TV-Z]{26}$/',
          ),
        );
        return;
      }
      try {
        const summary = await loadSmartGroupSummary(ctx, id);
        if (summary === null) {
          sendProblem(
            reply,
            notFoundProblem(request.requestId, `get_smart_group: no Smart Group with id ${id}`),
          );
          return;
        }
        return summary;
      } catch (err) {
        return handleUnexpected(request, reply, ctx, 'get_smart_group', err);
      }
    },
  );

  // ===== PATCH /api/smart_groups/:id (update) =====
  app.patch(
    '/api/smart_groups/:id',
    async (
      request: FastifyRequest<{ Params: { id: string }; Body: unknown }>,
      reply: FastifyReply,
    ) => {
      const id = request.params.id;
      const bodyObj =
        request.body !== null && typeof request.body === 'object' && !Array.isArray(request.body)
          ? (request.body as Record<string, unknown>)
          : {};
      const parsed = parseUpdateSmartGroupArgs(
        { ...bodyObj, smart_group_id: id },
        request.requestId,
      );
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      try {
        const result = await executeUpdateSmartGroup(ctx, request.requestId, parsed);
        if (isProblemDetails(result)) {
          sendProblem(reply, result);
          return;
        }
        return result;
      } catch (err) {
        return handleUnexpected(request, reply, ctx, 'update_smart_group', err);
      }
    },
  );

  // ===== DELETE /api/smart_groups/:id =====
  app.delete(
    '/api/smart_groups/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const id = request.params.id;
      const parsed = parseDeleteSmartGroupArgs({ smart_group_id: id }, request.requestId);
      if (isProblemDetails(parsed)) {
        // P13 review patch: emit a warn log on parse-time validation
        // failures so log-search can surface bad-id rates.
        request.log.warn(
          {
            msg: 'delete_smart_group_invalid_args',
            request_id: request.requestId,
            error_class: 'validation',
          },
          'delete_smart_group: invalid args',
        );
        sendProblem(reply, parsed);
        return;
      }
      try {
        const result = await executeDeleteSmartGroup(ctx, request.requestId, parsed);
        if (isProblemDetails(result)) {
          sendProblem(reply, result);
          return;
        }
        return result;
      } catch (err) {
        return handleUnexpected(request, reply, ctx, 'delete_smart_group', err);
      }
    },
  );
}

function handleUnexpected(
  request: FastifyRequest,
  reply: FastifyReply,
  ctx: ServerContext,
  op: string,
  err: unknown,
): void {
  if (sendBusyIfBusy(request, reply, err)) return; // Story 25.2 review
  // P7 review patch: `(err as Error).message` crashed if anything other than
  // an Error was thrown (e.g., `throw null`). The TS `as` is a no-op at
  // runtime. Guard with `instanceof Error` first.
  const rawMessage = err instanceof Error ? err.message : 'internal error';
  const safeMessage = rawMessage.split(ctx.dataRepoRoot).join('<data-repo>');
  request.log.error(
    { msg: `${op}_failed`, request_id: request.requestId, err },
    `${op}_failed`,
  );
  sendProblem(
    reply,
    problem({
      type: ERROR_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: `${op}: ${safeMessage}`,
      requestId: request.requestId,
    }),
  );
}

