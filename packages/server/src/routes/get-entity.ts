import type { FastifyInstance, FastifyRequest } from 'fastify';
import { readEntity } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  notFoundProblem,
  validationProblem,
  isProblemDetails,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import {
  ENTITY_ID_PATTERN,
  ENTITY_ID_PREFIX_HELP,
  entityTypeFromId,
} from './id-pattern.js';

interface GetEntityInput {
  id?: string;
}

/**
 * Shared handler used by both POST and GET. Returns the entity's
 * frontmatter+body or a ProblemDetails.
 */
const TODO_ID_PATTERN = /^TD-[0-9A-HJKMNP-TV-Z]{26}$/;

export async function executeGetEntity(
  ctx: ServerContext,
  requestId: string,
  input: GetEntityInput,
): Promise<{ frontmatter: unknown; body: string } | ReturnType<typeof validationProblem>> {
  // Story 22.1: to-dos (TD-) are readable here too — only here, so other
  // routes sharing ENTITY_ID_PATTERN can't target them.
  const isTodo = typeof input.id === 'string' && TODO_ID_PATTERN.test(input.id);
  if (typeof input.id !== 'string' || (!isTodo && !ENTITY_ID_PATTERN.test(input.id))) {
    return validationProblem(
      requestId,
      `get_entity: id must be a valid entity ID (${ENTITY_ID_PREFIX_HELP}, or TD- for a to-do)`,
    );
  }
  const type = isTodo ? 'todo' : entityTypeFromId(input.id);
  if (!type) {
    return validationProblem(requestId, `get_entity: unknown entity prefix in ${input.id}`);
  }
  try {
    const entity = await readEntity(ctx.dataRepoRoot, type, input.id);
    return entity;
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') {
      return notFoundProblem(requestId, `get_entity: no entity found for id ${input.id}`);
    }
    throw err;
  }
}

export function registerGetEntityRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post(
    '/api/get_entity',
    async (request: FastifyRequest<{ Body: GetEntityInput }>, reply) => {
      const result = await executeGetEntity(ctx, request.requestId, request.body ?? {});
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
  app.get(
    '/api/get_entity',
    async (request: FastifyRequest<{ Querystring: GetEntityInput }>, reply) => {
      const result = await executeGetEntity(ctx, request.requestId, request.query ?? {});
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    },
  );
}
