import type { FastifyInstance, FastifyRequest } from 'fastify';
import { readEntity } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  notFoundProblem,
  validationProblem,
  isProblemDetails,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

const ENTITY_ID_PATTERN = /^(P|S|A|E|PL)-[0-9A-HJKMNP-TV-Z]{26}$/;
const PREFIX_TO_TYPE: Record<string, 'person' | 'source' | 'artifact' | 'event' | 'place'> = {
  P: 'person',
  S: 'source',
  A: 'artifact',
  E: 'event',
  PL: 'place',
};

interface GetEntityInput {
  id?: string;
}

/**
 * Shared handler used by both POST and GET. Returns the entity's
 * frontmatter+body or a ProblemDetails.
 */
export async function executeGetEntity(
  ctx: ServerContext,
  requestId: string,
  input: GetEntityInput,
): Promise<{ frontmatter: unknown; body: string } | ReturnType<typeof validationProblem>> {
  if (typeof input.id !== 'string' || !ENTITY_ID_PATTERN.test(input.id)) {
    return validationProblem(
      requestId,
      'get_entity: id must be a valid entity ID (P-, S-, A-, E-, PL- prefix)',
    );
  }
  const prefix = input.id.split('-', 1)[0];
  const type = prefix !== undefined ? PREFIX_TO_TYPE[prefix] : undefined;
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
