import type { FastifyInstance, FastifyRequest } from 'fastify';
import { list, type StagedWriteStatus } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { parseFiniteIntInRange } from './numeric-input.js';

const STATUSES: ReadonlyArray<StagedWriteStatus> = ['proposed', 'approved', 'rejected'];

interface ListStagedInput {
  status?: string | string[];
  batch_id?: string;
  target_entity?: string;
  limit?: number;
  offset?: number;
}

export async function executeListStagedWrites(
  ctx: ServerContext,
  requestId: string,
  input: ListStagedInput,
): Promise<
  | { rows: unknown[]; total: number }
  | ReturnType<typeof validationProblem>
> {
  let status: StagedWriteStatus | StagedWriteStatus[] | undefined;
  if (input.status !== undefined) {
    const arr = Array.isArray(input.status)
      ? input.status
      : typeof input.status === 'string'
        ? input.status.split(',').map((s) => s.trim()).filter(Boolean)
        : null;
    if (!arr) {
      return validationProblem(requestId, 'list_staged_writes: status must be a string or array');
    }
    for (const s of arr) {
      if (!STATUSES.includes(s as StagedWriteStatus)) {
        return validationProblem(
          requestId,
          `list_staged_writes: invalid status '${s}' (allowed: ${STATUSES.join(', ')})`,
        );
      }
    }
    // F27 (deferred companion): an empty array after split-and-filter means
    // the caller passed `?status=` literally. Treat that as "no status
    // filter" rather than passing an empty IN clause to SQLite.
    if (arr.length === 0) {
      status = undefined;
    } else {
      status = arr.length === 1 ? (arr[0] as StagedWriteStatus) : (arr as StagedWriteStatus[]);
    }
  }

  // F7: validate numeric inputs (HTTP GET strings would otherwise yield NaN).
  const limitResult = parseFiniteIntInRange(input.limit, 'list_staged_writes.limit', requestId, 1, 500);
  if (isProblemDetails(limitResult)) return limitResult;
  const offsetResult = parseFiniteIntInRange(input.offset, 'list_staged_writes.offset', requestId, 0, Number.MAX_SAFE_INTEGER);
  if (isProblemDetails(offsetResult)) return offsetResult;

  const result = list(ctx.index, {
    ...(status !== undefined ? { status } : {}),
    ...(input.batch_id !== undefined ? { batchId: input.batch_id } : {}),
    ...(input.target_entity !== undefined ? { targetEntity: input.target_entity } : {}),
    ...(limitResult !== undefined ? { limit: limitResult } : {}),
    ...(offsetResult !== undefined ? { offset: offsetResult } : {}),
  });
  return { rows: result.rows, total: result.total };
}

export function registerListStagedWritesRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post(
    '/api/list_staged_writes',
    async (request: FastifyRequest<{ Body: ListStagedInput }>, reply) => {
      const result = await executeListStagedWrites(ctx, request.requestId, request.body ?? {});
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
  app.get(
    '/api/list_staged_writes',
    async (request: FastifyRequest<{ Querystring: ListStagedInput }>, reply) => {
      const result = await executeListStagedWrites(ctx, request.requestId, request.query ?? {});
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
}
