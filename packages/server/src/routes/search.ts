import type { FastifyInstance, FastifyRequest } from 'fastify';
import { search } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

interface SearchInput {
  text?: string;
  limit?: number;
}

export async function executeSearch(
  ctx: ServerContext,
  requestId: string,
  input: SearchInput,
): Promise<{ hits: unknown[] } | ReturnType<typeof validationProblem>> {
  if (typeof input.text !== 'string' || input.text.length === 0) {
    return validationProblem(requestId, 'search: text is required (non-empty string)');
  }
  const limit =
    input.limit !== undefined
      ? Math.min(Math.max(Number(input.limit) || 50, 1), 500)
      : 50;
  // F9: escape FTS5 operators by wrapping the user text in phrase-match
  // quotes. FTS5 inside `"..."` treats the contents as a literal phrase;
  // embedded `"` are escaped by doubling. Without this, callers can use
  // FTS5 operators (AND/OR/NEAR/*/parens) to alter query semantics or
  // crash the engine with malformed grammar.
  const escapedText = `"${input.text.replace(/"/g, '""')}"`;
  const hits = search(ctx.index, escapedText, { limit });
  return { hits };
}

export function registerSearchRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post('/api/search', async (request: FastifyRequest<{ Body: SearchInput }>, reply) => {
    const result = await executeSearch(ctx, request.requestId, request.body ?? {});
    if (isProblemDetails(result)) {
      sendProblem(reply, result);
      return;
    }
    return result;
  });
  app.get('/api/search', async (request: FastifyRequest<{ Querystring: SearchInput }>, reply) => {
    const result = await executeSearch(ctx, request.requestId, request.query ?? {});
    if (isProblemDetails(result)) {
      sendProblem(reply, result);
      return;
    }
    return result;
  });
}
