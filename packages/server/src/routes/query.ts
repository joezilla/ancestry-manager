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

const ENTITY_TYPES: ReadonlyArray<EntityType> = ['person', 'source', 'artifact', 'place', 'event'];

interface QueryInput {
  type?: string;
  tags?: string[] | string;
  updated_since?: string;
  ancestry_record_id?: string;
  limit?: number;
  offset?: number;
  order_by?: string;
}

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
