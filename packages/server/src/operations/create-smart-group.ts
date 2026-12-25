import {
  newFrontmatterBase,
  newSmartGroupId,
  withTransaction,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  ERROR_TYPES,
  isProblemDetails,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { MAX_TEXT_LENGTH, parseSearchQuery } from '../routes/search.js';
import { actingHumanProvenance, actingIdentityOpt } from '../auth/acting.js';

/**
 * Story 8.2 — `create_smart_group` operation (Task 4).
 *
 * Direct-execute write (mirrors export_gedcom_7 / approve_staged_write — NOT a
 * staged op). Smart Groups are user-config authored through the SPA; they are
 * not part of the AI-peer staging surface (Story 8.2 AC23). The git commit is
 * attributed `kind: 'human'`.
 *
 * Re-uses `parseSearchQuery` from Story 8.1's search route so the saved
 * `query.text` is validated against the EXACT same FTS5 rules the live search
 * applies (phrase, boolean, prefix, unbalanced-quote degradation). This
 * guarantees that any saved query will run cleanly at open time.
 */

export const SMART_GROUP_NAME_MAX_LENGTH = 200;
export const SMART_GROUP_DESCRIPTION_MAX_LENGTH = 2000;

/**
 * Reject NUL + non-whitespace C0 control chars. Used for single-line fields
 * (name) where newlines / tabs do not belong.
 */
const CONTROL_CHARS_PATTERN = /[\x00-\x1f]/;

/**
 * P3 review patch: description is a multi-line `&lt;TextField multiline&gt;`,
 * so `\n` (0x0A), `\r` (0x0D), and `\t` (0x09) are valid user input. Reject
 * only NUL + the C0 control chars that aren't `\n`/`\r`/`\t`.
 */
export const DESCRIPTION_CONTROL_CHARS_PATTERN = /[\x00-\x08\x0b\x0c\x0e-\x1f]/;

export interface CreateSmartGroupArgs {
  name: string;
  description?: string | undefined;
  query: { text: string };
}

export interface CreateSmartGroupResult {
  smart_group_id: string;
  name: string;
  description?: string | undefined;
  query: { text: string };
  commit_sha: string;
  replayed: boolean;
}

export function parseCreateSmartGroupArgs(
  input: unknown,
  requestId: string,
): CreateSmartGroupArgs | ProblemDetails {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return validationProblem(requestId, 'create_smart_group: args must be an object');
  }
  const v = input as Record<string, unknown>;

  // Reject unknown top-level keys at the boundary so callers don't sneak
  // `id`, `created`, `tags`, etc. through (P14 lesson, Story 2.6).
  for (const key of Object.keys(v)) {
    if (key !== 'name' && key !== 'description' && key !== 'query') {
      return validationProblem(
        requestId,
        `create_smart_group: unknown arg '${key}' (allowed: name, description, query)`,
      );
    }
  }

  // --- name ---
  if (typeof v.name !== 'string') {
    return validationProblem(requestId, 'create_smart_group: name is required (non-empty string)');
  }
  const name = v.name.trim();
  if (name.length === 0) {
    return validationProblem(requestId, 'create_smart_group: name is required (non-empty string)');
  }
  if (name.length > SMART_GROUP_NAME_MAX_LENGTH) {
    return validationProblem(
      requestId,
      `create_smart_group: name exceeds ${SMART_GROUP_NAME_MAX_LENGTH} chars`,
    );
  }
  if (CONTROL_CHARS_PATTERN.test(name)) {
    return validationProblem(
      requestId,
      'create_smart_group: name must not contain NUL or control characters',
    );
  }

  // --- description (optional) ---
  let description: string | undefined;
  if (v.description !== undefined) {
    if (typeof v.description !== 'string') {
      return validationProblem(requestId, 'create_smart_group: description must be a string');
    }
    if (v.description.length > SMART_GROUP_DESCRIPTION_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `create_smart_group: description exceeds ${SMART_GROUP_DESCRIPTION_MAX_LENGTH} chars`,
      );
    }
    if (DESCRIPTION_CONTROL_CHARS_PATTERN.test(v.description)) {
      return validationProblem(
        requestId,
        'create_smart_group: description must not contain NUL or control characters (newlines and tabs allowed)',
      );
    }
    description = v.description;
  }

  // --- query.text ---
  if (v.query === null || typeof v.query !== 'object' || Array.isArray(v.query)) {
    return validationProblem(requestId, 'create_smart_group: query must be an object');
  }
  const queryObj = v.query as Record<string, unknown>;
  for (const key of Object.keys(queryObj)) {
    if (key !== 'text') {
      return validationProblem(
        requestId,
        `create_smart_group: unknown query field '${key}' (only 'text' is supported in v1.0)`,
      );
    }
  }
  // Reuse Story 8.1's parseSearchQuery — same validation rules as live search.
  const parsedQuery = parseSearchQuery(queryObj.text, requestId);
  if (isProblemDetails(parsedQuery)) {
    // Translate the search-prefixed message to a smart_group-prefixed one so
    // callers see a coherent ProblemDetails.detail.
    return validationProblem(
      requestId,
      `create_smart_group: query.text ${parsedQuery.detail.replace(/^search: /, '')}`,
    );
  }
  if (parsedQuery.text.length > MAX_TEXT_LENGTH) {
    return validationProblem(
      requestId,
      `create_smart_group: query.text exceeds ${MAX_TEXT_LENGTH} chars`,
    );
  }

  return {
    name,
    ...(description !== undefined ? { description } : {}),
    query: { text: parsedQuery.text },
  };
}

export async function executeCreateSmartGroup(
  ctx: ServerContext,
  requestId: string,
  args: CreateSmartGroupArgs,
): Promise<CreateSmartGroupResult | ProblemDetails> {
  const start = Date.now();

  const txOpts: Parameters<typeof withTransaction>[0] = {
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    meta: {
      operation: 'create_smart_group',
      scope: 'smart_group',
      summary: args.name,
      requestId,
      provenance: actingHumanProvenance(),
      reasoning: 'create smart group from search query',
    },
    now: ctx.now,
  };
  Object.assign(txOpts, actingIdentityOpt(ctx));

  // P1 review patch: id MUST be generated inside the transaction closure so
  // idempotent replays return the original id from the cached result rather
  // than a fresh ULID minted on every call. Earlier code generated `id`
  // outside the closure; on replay the cache short-circuited and the response
  // advertised a non-existent SG id.
  const result = await withTransaction(txOpts, (tx) => {
    const id = newSmartGroupId();
    const fm = newFrontmatterBase({
      id,
      type: 'smart_group',
      schemaVersion: 1,
      now: ctx.now(),
      by: actingHumanProvenance(),
    });
    tx.writeEntity('smart_group', {
      frontmatter: {
        ...fm,
        name: args.name,
        ...(args.description !== undefined ? { description: args.description } : {}),
        query: { text: args.query.text },
      },
      body: '',
    });
    return { id, name: args.name, query: args.query };
  });

  if (!result.ok) {
    const firstError = result.errors?.[0]?.message ?? 'unknown error';
    ctx.logger.warn(
      {
        msg: 'create_smart_group_failed',
        request_id: requestId,
        name_length: args.name.length,
        query_text_length: args.query.text.length,
        error_class: 'validation',
      },
      'create_smart_group_failed',
    );
    return problem({
      type: ERROR_TYPES.validation,
      title: 'Validation failed',
      status: 400,
      detail: `create_smart_group: ${firstError}`,
      requestId,
    });
  }

  if (!result.commitSha) {
    ctx.logger.error(
      { msg: 'create_smart_group_failed', request_id: requestId, error_class: 'internal' },
      'create_smart_group_failed: missing commit_sha',
    );
    return problem({
      type: ERROR_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: 'create_smart_group: transaction returned success without a commit_sha',
      requestId,
    });
  }

  const duration_ms = Date.now() - start;
  // The id is the one the transaction closure generated (or the one from
  // the cached replay result), NOT a fresh ULID per call.
  const persistedId = (result.data as { id: string } | undefined)?.id;
  if (!persistedId) {
    return problem({
      type: ERROR_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: 'create_smart_group: transaction succeeded but did not return an id',
      requestId,
    });
  }
  ctx.logger.info(
    {
      msg: 'create_smart_group',
      request_id: requestId,
      smart_group_id: persistedId,
      name_length: args.name.length,
      query_text_length: args.query.text.length,
      duration_ms,
      replayed: result.replayed === true,
    },
    'create_smart_group',
  );

  return {
    smart_group_id: persistedId,
    name: args.name,
    ...(args.description !== undefined ? { description: args.description } : {}),
    query: args.query,
    commit_sha: result.commitSha,
    replayed: result.replayed === true,
  };
}
