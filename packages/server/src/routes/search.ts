import type { FastifyInstance, FastifyRequest } from 'fastify';
import { search } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

interface SearchInput {
  text?: string;
  limit?: number;
}

/** Story 8.1 — FTS5 query length cap. Exported in Story 8.2 so the
 * `create_smart_group` validator can use the same number when checking
 * `query.text` saved on a Smart Group entity. */
export const MAX_TEXT_LENGTH = 1024;

/**
 * Story 8.1 AC1 — parse and validate raw user search input.
 *
 * Replaces the prior force-quote behaviour (which broke FTS5 operators per
 * AC4). The trimmed text is passed straight through to FTS5 so phrase
 * (`"…"`), boolean (`AND`/`OR`/`NOT`), prefix (`*`), and grouping (`()`)
 * all work as users expect. The helper only enforces safety floors:
 * non-empty, no NUL byte, length cap, and an unbalanced-quote degradation
 * to phrase mode (so a stray `"unclosed` doesn't blow up the FTS5 parser).
 */
export function parseSearchQuery(
  rawText: unknown,
  requestId: string,
): { text: string } | ProblemDetails {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    return validationProblem(requestId, 'search: text is required (non-empty string)');
  }
  if (rawText.includes('\0')) {
    return validationProblem(requestId, 'search: text must not contain a NUL byte');
  }
  if (rawText.length > MAX_TEXT_LENGTH) {
    return validationProblem(
      requestId,
      `search: text must be ${MAX_TEXT_LENGTH} chars or fewer`,
    );
  }
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return validationProblem(requestId, 'search: text is required (non-empty string)');
  }

  // AC1 unbalanced-quote rule: an odd number of unescaped `"` makes FTS5's
  // parser throw. Rather than reject, degrade to phrase-mode: escape internal
  // `"` to `""` and wrap the whole string in `"…"`. This treats the malformed
  // input as a literal phrase match — strictly more permissive than rejecting.
  const quoteCount = (trimmed.match(/"/g) ?? []).length;
  if (quoteCount % 2 === 1) {
    const escaped = trimmed.replace(/"/g, '""');
    return { text: `"${escaped}"` };
  }

  return { text: trimmed };
}

function isFts5SyntaxError(err: unknown): boolean {
  if (err === null || typeof err !== 'object') return false;
  const message = (err as { message?: unknown }).message;
  return typeof message === 'string' && message.startsWith('fts5: ');
}

export async function executeSearch(
  ctx: ServerContext,
  requestId: string,
  input: SearchInput,
): Promise<{ hits: unknown[] } | ProblemDetails> {
  // Story 8.1 AC19 — logs flow through ctx.logger (not request.log) so tests
  // can attach a `vi.spyOn(ctx.logger, 'info' | 'warn')` to verify the field
  // shape. Each line carries `request_id` explicitly, matching the structured-
  // field discipline used elsewhere in the project.
  const log = ctx.logger;
  const inputTextLength = typeof input.text === 'string' ? input.text.length : 0;

  const parsed = parseSearchQuery(input.text, requestId);
  if (isProblemDetails(parsed)) {
    log.warn(
      {
        msg: 'search_invalid_query',
        request_id: requestId,
        text_length: inputTextLength,
        error_class: 'validation',
      },
      'search_invalid_query',
    );
    return parsed;
  }
  const limit =
    input.limit !== undefined
      ? Math.min(Math.max(Number(input.limit) || 50, 1), 500)
      : 50;

  const started = performance.now();
  let hits: unknown[];
  try {
    hits = search(ctx.index, parsed.text, { limit });
  } catch (err) {
    if (isFts5SyntaxError(err)) {
      log.warn(
        {
          msg: 'search_invalid_query',
          request_id: requestId,
          text_length: inputTextLength,
          error_class: 'fts5_syntax',
        },
        'search_invalid_query',
      );
      return validationProblem(
        requestId,
        'search: invalid FTS5 query syntax — see https://sqlite.org/fts5.html#full_text_query_syntax',
      );
    }
    throw err;
  }

  const durationMs = performance.now() - started;
  log.info(
    {
      msg: 'search',
      request_id: requestId,
      text_length: inputTextLength,
      hit_count: hits.length,
      duration_ms: durationMs,
    },
    'search',
  );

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
