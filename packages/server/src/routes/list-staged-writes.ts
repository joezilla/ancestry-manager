import type { FastifyInstance, FastifyRequest } from 'fastify';
import { list, type StagedWriteStatus } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { nameOf } from '../names.js';
import { parseFiniteIntInRange } from './numeric-input.js';

const STATUSES: ReadonlyArray<StagedWriteStatus> = ['proposed', 'approved', 'rejected'];
// Story 7.3: AC2 surety filter — `'certain'` rejected per FR44 (Conclusion-
// level surety can't surface on AI-staged writes), so the route exposes
// only the four selectable values to the SPA.
const SURETIES: ReadonlyArray<string> = ['negligible', 'low', 'medium', 'high'];
// Story 8.2 AC23: `smart_group` is intentionally NOT included here.
// Smart Groups are direct-execute writes (user-config from the SPA), not part
// of the AI-peer staging surface — they never appear as `target_entity` in
// the staged_writes table, so filtering by them would always return zero.
const ENTITY_TYPES: ReadonlyArray<string> = ['person', 'source', 'artifact', 'place', 'event'];

interface ListStagedInput {
  status?: string | string[];
  batch_id?: string;
  target_entity?: string;
  /** Story 7.3: substring match on `proposed_by_agent`. */
  proposed_by_agent?: string;
  /** Story 7.3: translates to `target_entity LIKE '<prefix>-%'`. */
  entity_type?: string;
  /** Story 7.3: exact match on the denormalized surety column. */
  surety?: string;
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

  // Story 7.3: validate the three new filter fields.
  if (input.entity_type !== undefined) {
    if (typeof input.entity_type !== 'string' || !ENTITY_TYPES.includes(input.entity_type)) {
      return validationProblem(
        requestId,
        `list_staged_writes: entity_type must be one of ${ENTITY_TYPES.join(', ')}`,
      );
    }
  }
  if (input.surety !== undefined) {
    if (typeof input.surety !== 'string' || !SURETIES.includes(input.surety)) {
      return validationProblem(
        requestId,
        `list_staged_writes: surety must be one of ${SURETIES.join(', ')}`,
      );
    }
  }
  if (input.proposed_by_agent !== undefined && typeof input.proposed_by_agent !== 'string') {
    return validationProblem(
      requestId,
      'list_staged_writes: proposed_by_agent must be a string',
    );
  }

  const result = list(ctx.index, {
    ...(status !== undefined ? { status } : {}),
    ...(input.batch_id !== undefined ? { batchId: input.batch_id } : {}),
    ...(input.target_entity !== undefined ? { targetEntity: input.target_entity } : {}),
    ...(input.proposed_by_agent !== undefined ? { proposedByAgent: input.proposed_by_agent } : {}),
    ...(input.entity_type !== undefined
      ? { entityType: input.entity_type as 'person' | 'source' | 'artifact' | 'place' | 'event' }
      : {}),
    ...(input.surety !== undefined
      ? { surety: input.surety as 'negligible' | 'low' | 'medium' | 'high' }
      : {}),
    ...(limitResult !== undefined ? { limit: limitResult } : {}),
    ...(offsetResult !== undefined ? { offset: offsetResult } : {}),
  });
  // Story 32.4: each row names its target, so lists show names, not bare IDs.
  return { rows: result.rows.map((r) => ({ ...r, target_name: nameOf(ctx, r.target_entity) })), total: result.total };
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
