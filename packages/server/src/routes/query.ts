import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  countEntities,
  queryEntities,
  type EntityType,
  type QueryOrderBy,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { parseFiniteIntInRange } from './numeric-input.js';

const ENTITY_TYPES: ReadonlyArray<EntityType> = ['person', 'source', 'artifact', 'place', 'event', 'smart_group', 'attachment'];

interface QueryInput {
  type?: string;
  tags?: string[] | string;
  updated_since?: string;
  ancestry_record_id?: string;
  /** Story 5.3 — slug filter for the disambiguation flow. */
  slug?: string;
  /**
   * Story 8.3 — `category:`-prefixed tag matching (exact + nested via `/`).
   * Must start with `category:`; rejects SQL wildcards and control chars.
   */
  category_prefix?: string;
  limit?: number;
  offset?: number;
  order_by?: string;
}

const SLUG_MAX_LENGTH = 200;
const SLUG_PATTERN = /^[a-z0-9-]+$/;

const CATEGORY_PREFIX_MAX_LENGTH = 200;
// Story 8.3 review P-HIGH-1 — `%` and `_` are legitimate in tag values
// (frontmatter `tags: ['category:family_reppot']` is legal per the schema).
// The SQL `buildWhere` layer escapes them via `.replace(/%/g, '\\%')` and
// `.replace(/_/g, '\\_')` before binding, so wildcards are neutralized
// downstream. The validator only rejects NUL/control chars + backslash
// (SQL ESCAPE char — would mis-escape if passed through verbatim).
const CATEGORY_PREFIX_FORBIDDEN = /[\x00-\x1f\\]/;

const VALID_ORDER_BY: ReadonlyArray<QueryOrderBy> = [
  'updated_desc',
  'updated_asc',
  'created_desc',
  'created_asc',
  'id',
  'display_name_asc',
  'display_name_desc',
];

export async function executeQuery(
  ctx: ServerContext,
  requestId: string,
  input: QueryInput,
): Promise<{ rows: unknown[]; total: number } | ReturnType<typeof validationProblem>> {
  let type: EntityType | undefined;
  if (input.type !== undefined) {
    if (typeof input.type !== 'string' || !ENTITY_TYPES.includes(input.type as EntityType)) {
      return validationProblem(
        requestId,
        `query: type must be one of ${ENTITY_TYPES.join(', ')}`,
      );
    }
    type = input.type as EntityType;
  }

  // tags can come as JSON array OR comma-separated string (from query-string).
  let tags: string[] | undefined;
  if (input.tags !== undefined) {
    if (typeof input.tags === 'string') {
      tags = input.tags.split(',').map((t) => t.trim()).filter(Boolean);
    } else if (Array.isArray(input.tags)) {
      tags = input.tags.map((t) => String(t));
    } else {
      return validationProblem(requestId, 'query: tags must be an array or comma-separated string');
    }
  }

  const order = input.order_by;
  if (order !== undefined && !VALID_ORDER_BY.includes(order as QueryOrderBy)) {
    return validationProblem(requestId, `query: order_by '${order}' is not a valid sort`);
  }

  // Story 5.3 — slug filter validation. Slug is client-pre-normalized; the
  // server only accepts the strict shape (lowercase / digits / hyphens), not
  // raw display-name input. Empty and overlong slugs reject at the boundary.
  let slug: string | undefined;
  if (input.slug !== undefined) {
    if (typeof input.slug !== 'string') {
      return validationProblem(requestId, 'query: slug must be a string');
    }
    if (input.slug.length === 0) {
      return validationProblem(requestId, 'query: slug must be non-empty');
    }
    if (input.slug.length > SLUG_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `query: slug exceeds ${SLUG_MAX_LENGTH} chars`,
      );
    }
    if (!SLUG_PATTERN.test(input.slug)) {
      return validationProblem(
        requestId,
        'query: slug must match /^[a-z0-9-]+$/ (client pre-normalizes via slugifyDisplayName)',
      );
    }
    slug = input.slug;
  }

  // Story 8.3 — category_prefix filter (validation matches AC3).
  let categoryPrefix: string | undefined;
  if (input.category_prefix !== undefined) {
    if (typeof input.category_prefix !== 'string') {
      return validationProblem(requestId, 'query: category_prefix must be a string');
    }
    if (input.category_prefix.length === 0) {
      return validationProblem(requestId, 'query: category_prefix must be non-empty');
    }
    if (input.category_prefix.length > CATEGORY_PREFIX_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `query: category_prefix exceeds ${CATEGORY_PREFIX_MAX_LENGTH} chars`,
      );
    }
    // Story 8.3 P-LOW review patch — SQLite's `LIKE` is ASCII-case-
    // insensitive by default, so `listCategories` can surface tags like
    // `Category:Family`. Match the prefix case-insensitively at the
    // boundary; the SQL `tag = ?` exact-match clause is case-sensitive but
    // the `tag LIKE ? || '/%'` descendant clause is case-insensitive (same
    // SQLite default), so callers can navigate to whatever-case the chip
    // surfaced.
    if (!input.category_prefix.toLowerCase().startsWith('category:')) {
      return validationProblem(
        requestId,
        "query: category_prefix must start with 'category:'",
      );
    }
    // Story 8.3 review P-HIGH-3: require at least one char AFTER `category:`.
    // Otherwise the LIKE clause becomes `'category:/%'` which matches any
    // `category:/foo` tag — almost certainly unintended. Aligns with the MCP
    // tool's `minLength: 'category:'.length + 1`.
    if (input.category_prefix.length <= 'category:'.length) {
      return validationProblem(
        requestId,
        "query: category_prefix must have at least one character after 'category:'",
      );
    }
    if (CATEGORY_PREFIX_FORBIDDEN.test(input.category_prefix)) {
      return validationProblem(
        requestId,
        "query: category_prefix must not contain NUL, control chars, or backslash",
      );
    }
    categoryPrefix = input.category_prefix;
  }

  // F7: validate numeric inputs (HTTP GET strings like ?limit=foo would
  // otherwise yield NaN, which crashes the SQLite bind).
  const limitResult = parseFiniteIntInRange(input.limit, 'query.limit', requestId, 1, 500);
  if (isProblemDetails(limitResult)) return limitResult;
  const offsetResult = parseFiniteIntInRange(input.offset, 'query.offset', requestId, 0, Number.MAX_SAFE_INTEGER);
  if (isProblemDetails(offsetResult)) return offsetResult;
  const limit = limitResult;
  const offset = offsetResult;

  const baseFilter = {
    ...(type !== undefined ? { type } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(input.updated_since !== undefined ? { updatedSince: input.updated_since } : {}),
    ...(input.ancestry_record_id !== undefined
      ? { ancestryRecordId: input.ancestry_record_id }
      : {}),
    ...(slug !== undefined ? { slug } : {}),
    ...(categoryPrefix !== undefined ? { categoryPrefix } : {}),
  };

  // Count over the WHERE clause only (no LIMIT/OFFSET) so the UI can render
  // "showing 51–100 of 4,328" and decide whether Next is enabled.
  const total = countEntities(ctx.index, baseFilter);

  const rows = queryEntities(ctx.index, {
    ...baseFilter,
    ...(limit !== undefined ? { limit } : {}),
    ...(offset !== undefined ? { offset } : {}),
    ...(order !== undefined ? { orderBy: order as QueryOrderBy } : {}),
  });
  return { rows, total };
}

export function registerQueryRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post('/api/query', async (request: FastifyRequest<{ Body: QueryInput }>, reply) => {
    const result = await executeQuery(ctx, request.requestId, request.body ?? {});
    if (isProblemDetails(result)) {
      sendProblem(reply, result);
      return;
    }
    return result;
  });
  app.get('/api/query', async (request: FastifyRequest<{ Querystring: QueryInput }>, reply) => {
    const result = await executeQuery(ctx, request.requestId, request.query ?? {});
    if (isProblemDetails(result)) {
      sendProblem(reply, result);
      return;
    }
    return result;
  });
}
