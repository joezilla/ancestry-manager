import type { FastifyInstance, FastifyRequest } from 'fastify';
import { findAttachmentParents, readEntity, search, searchAttachments } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import {
  enrichAttachmentHits,
  type AttachmentHitWithParent,
} from './enrich-attachment-hits.js';

interface SearchInput {
  text?: string;
  limit?: number;
  /**
   * Story 14.6 — opt-in flag to include `attachmentHits` (matches from
   * inside PDF/transcript attachment bodies via the `attachment_text`
   * FTS5 table) in the response. Default `false` for Epic 8 back-compat;
   * existing consumers (Smart Groups, etc.) don't expect the new field.
   * GET query strings parse `'true'` / `'1'` as true; anything else false.
   */
  include_attachments?: boolean | string;
}

/**
 * Story 14.6 — parse the include_attachments flag from POST body OR GET
 * query-string. POST sends boolean; GET sends string.
 */
function parseIncludeAttachments(raw: unknown): boolean {
  if (raw === true) return true;
  if (typeof raw === 'string') {
    const v = raw.toLowerCase();
    return v === 'true' || v === '1';
  }
  return false;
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
): Promise<
  { hits: unknown[]; attachmentHits?: AttachmentHitWithParent[] } | ProblemDetails
> {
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

  const includeAttachments = parseIncludeAttachments(input.include_attachments);
  const started = performance.now();
  let hits: unknown[];
  let attachmentHitsRaw: ReturnType<typeof searchAttachments> = [];
  try {
    if (includeAttachments) {
      // Story 14.6 — parallel FTS5 calls. searchAttachments uses the same
      // FTS5 syntax (parsed.text already escapes unbalanced quotes for
      // phrase-mode degradation) so the same try/catch handles both.
      //
      // Review patch P4 — widen the attachment-side limit so the dedup
      // cap-per-attachment in enrichAttachmentHits has enough raw rows
      // to work with. Without this, a 200-page PDF dominating the top-50
      // FTS results means we'd return 3 page-hits for that PDF and miss
      // EVERY other matching attachment. Multiplying by the cap
      // (default 3) ensures every attachment that would otherwise have
      // hit the top-`limit` rank list still has its 3-per-attachment
      // window populated. Hard-clamped via SearchAttachmentsOptions's
      // own max=500 inside the core function.
      const ATTACHMENT_RAW_LIMIT_MULTIPLIER = 10;
      [hits, attachmentHitsRaw] = await Promise.all([
        Promise.resolve(search(ctx.index, parsed.text, { limit })),
        Promise.resolve(
          searchAttachments(ctx.index, parsed.text, {
            limit: limit * ATTACHMENT_RAW_LIMIT_MULTIPLIER,
          }),
        ),
      ]);
    } else {
      hits = search(ctx.index, parsed.text, { limit });
    }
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

  // Story 14.6 — enrich attachment hits with parents + Attachment metadata.
  // Dedup caps per-attachment at 3 page-hits so a 200-page PDF doesn't flood.
  hits = await describeDocumentHits(ctx, hits);

  let attachmentHits: AttachmentHitWithParent[] | undefined;
  if (includeAttachments) {
    attachmentHits = await enrichAttachmentHits(ctx, attachmentHitsRaw);
  }

  const durationMs = performance.now() - started;
  log.info(
    {
      msg: 'search',
      request_id: requestId,
      text_length: inputTextLength,
      hit_count: hits.length,
      ...(includeAttachments
        ? { attachment_hit_count: attachmentHits?.length ?? 0 }
        : {}),
      duration_ms: durationMs,
    },
    'search',
  );

  // Back-compat: when toggle is off, omit `attachmentHits` from the response
  // ENTIRELY (not `attachmentHits: []`) so Epic 8 consumers see the same
  // shape they always have.
  if (!includeAttachments) return { hits };
  return { hits, attachmentHits: attachmentHits ?? [] };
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

/**
 * A document (Attachment) matches as a whole record when its transcription
 * is indexed. Give such a hit a readable name and the record it belongs to,
 * so the result can open there: a source or artifact first (they deep-link
 * to the document), then a person.
 */
const PARENT_PREFERENCE = ['source', 'artifact', 'person'] as const;

async function describeDocumentHits(ctx: ServerContext, hits: unknown[]): Promise<unknown[]> {
  return Promise.all(
    hits.map(async (raw) => {
      const hit = raw as { id?: unknown; type?: unknown; displayName?: unknown };
      if (hit.type !== 'attachment' || typeof hit.id !== 'string') return raw;
      const parents = findAttachmentParents(ctx.index, hit.id).filter((p) => p.entity_type !== null);
      const parent =
        PARENT_PREFERENCE.map((t) => parents.find((p) => p.entity_type === t)).find((p) => p !== undefined) ?? null;
      let name: string | null = typeof hit.displayName === 'string' && hit.displayName ? hit.displayName : null;
      if (!name) {
        try {
          const fm = (await readEntity(ctx.dataRepoRoot, 'attachment', hit.id)).frontmatter as Record<string, unknown>;
          const pick = [fm.caption, fm.title, fm.original_filename].find((v) => typeof v === 'string' && v.trim());
          name = typeof pick === 'string' ? pick : null;
        } catch {
          // A missing or unreadable record still shows, by its id.
        }
      }
      return {
        ...hit,
        displayName: name,
        ...(parent ? { parent: { id: parent.entity_id, type: parent.entity_type, displayName: parent.display_name } } : {}),
      };
    }),
  );
}
