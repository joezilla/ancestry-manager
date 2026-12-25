import {
  isValidId,
  readEntity,
  withTransaction,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  ERROR_TYPES,
  isProblemDetails,
  notFoundProblem,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { MAX_TEXT_LENGTH, parseSearchQuery } from '../routes/search.js';
import {
  DESCRIPTION_CONTROL_CHARS_PATTERN,
  SMART_GROUP_DESCRIPTION_MAX_LENGTH,
  SMART_GROUP_NAME_MAX_LENGTH,
} from './create-smart-group.js';
import { actingHumanProvenance, actingIdentityOpt } from '../auth/acting.js';

/**
 * Story 8.2 — `update_smart_group` operation (Task 5).
 *
 * Patches `name`, `description`, and/or `query.text`. At least one must be
 * present. Direct-execute; kind:'human'. Reads the existing entity, merges
 * the patch, re-writes via tx.writeEntity (which overwrites the file).
 */

const CONTROL_CHARS_PATTERN = /[\x00-\x1f]/;
const SMART_GROUP_ID_PATTERN = /^SG-[0-9A-HJKMNP-TV-Z]{26}$/;

export interface UpdateSmartGroupArgs {
  smart_group_id: string;
  name?: string | undefined;
  description?: string | undefined;
  query?: { text: string } | undefined;
}

export interface UpdateSmartGroupResult {
  smart_group_id: string;
  name: string;
  description?: string | undefined;
  query: { text: string };
  fields_changed: string[];
  commit_sha: string;
  replayed: boolean;
}

export function parseUpdateSmartGroupArgs(
  input: unknown,
  requestId: string,
): UpdateSmartGroupArgs | ProblemDetails {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return validationProblem(requestId, 'update_smart_group: args must be an object');
  }
  const v = input as Record<string, unknown>;

  for (const key of Object.keys(v)) {
    if (key !== 'smart_group_id' && key !== 'name' && key !== 'description' && key !== 'query') {
      return validationProblem(
        requestId,
        `update_smart_group: unknown arg '${key}' (allowed: smart_group_id, name, description, query)`,
      );
    }
  }

  if (typeof v.smart_group_id !== 'string' || !SMART_GROUP_ID_PATTERN.test(v.smart_group_id)) {
    return validationProblem(
      requestId,
      "update_smart_group: smart_group_id must match /^SG-[0-9A-HJKMNP-TV-Z]{26}$/",
    );
  }

  const out: UpdateSmartGroupArgs = { smart_group_id: v.smart_group_id };
  let anyFieldPresent = false;

  if (v.name !== undefined) {
    if (typeof v.name !== 'string') {
      return validationProblem(requestId, 'update_smart_group: name must be a string');
    }
    const trimmed = v.name.trim();
    if (trimmed.length === 0) {
      return validationProblem(requestId, 'update_smart_group: name must not be empty');
    }
    if (trimmed.length > SMART_GROUP_NAME_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_smart_group: name exceeds ${SMART_GROUP_NAME_MAX_LENGTH} chars`,
      );
    }
    if (CONTROL_CHARS_PATTERN.test(trimmed)) {
      return validationProblem(
        requestId,
        'update_smart_group: name must not contain NUL or control characters',
      );
    }
    out.name = trimmed;
    anyFieldPresent = true;
  }

  if (v.description !== undefined) {
    if (typeof v.description !== 'string') {
      return validationProblem(requestId, 'update_smart_group: description must be a string');
    }
    if (v.description.length > SMART_GROUP_DESCRIPTION_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_smart_group: description exceeds ${SMART_GROUP_DESCRIPTION_MAX_LENGTH} chars`,
      );
    }
    if (DESCRIPTION_CONTROL_CHARS_PATTERN.test(v.description)) {
      return validationProblem(
        requestId,
        'update_smart_group: description must not contain NUL or control characters (newlines and tabs allowed)',
      );
    }
    out.description = v.description;
    anyFieldPresent = true;
  }

  if (v.query !== undefined) {
    if (v.query === null || typeof v.query !== 'object' || Array.isArray(v.query)) {
      return validationProblem(requestId, 'update_smart_group: query must be an object');
    }
    const q = v.query as Record<string, unknown>;
    for (const key of Object.keys(q)) {
      if (key !== 'text') {
        return validationProblem(
          requestId,
          `update_smart_group: unknown query field '${key}' (only 'text' is supported in v1.0)`,
        );
      }
    }
    const parsed = parseSearchQuery(q.text, requestId);
    if (isProblemDetails(parsed)) {
      return validationProblem(
        requestId,
        `update_smart_group: query.text ${parsed.detail.replace(/^search: /, '')}`,
      );
    }
    if (parsed.text.length > MAX_TEXT_LENGTH) {
      return validationProblem(
        requestId,
        `update_smart_group: query.text exceeds ${MAX_TEXT_LENGTH} chars`,
      );
    }
    out.query = { text: parsed.text };
    anyFieldPresent = true;
  }

  if (!anyFieldPresent) {
    return validationProblem(
      requestId,
      'update_smart_group: at least one of name, description, query is required',
    );
  }

  // Defense-in-depth: confirm the SG- prefix check actually fires.
  if (!isValidId(out.smart_group_id, 'SG')) {
    return validationProblem(
      requestId,
      'update_smart_group: smart_group_id is not a valid SG- prefixed ULID',
    );
  }

  return out;
}

export async function executeUpdateSmartGroup(
  ctx: ServerContext,
  requestId: string,
  args: UpdateSmartGroupArgs,
): Promise<UpdateSmartGroupResult | ProblemDetails> {
  const start = Date.now();

  // P4 review patch: pre-flight read for the 404 path only. The
  // authoritative read happens INSIDE the transaction closure to close the
  // TOCTOU window where two concurrent PATCHes against the same SG could
  // see stale views of each other and silently clobber.
  try {
    await readEntity(ctx.dataRepoRoot, 'smart_group', args.smart_group_id);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') {
      return notFoundProblem(
        requestId,
        `update_smart_group: no Smart Group with id ${args.smart_group_id}`,
      );
    }
    return problem({
      type: ERROR_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: `update_smart_group: failed to read entity (${e.message})`,
      requestId,
    });
  }

  const fields_changed: string[] = [];
  // Track which fields the caller asked to change so the response and log
  // line surface the correct list even though the merge happens inside the
  // closure.
  if (args.name !== undefined) fields_changed.push('name');
  if (args.description !== undefined) fields_changed.push('description');
  if (args.query !== undefined) fields_changed.push('query');

  const txOpts: Parameters<typeof withTransaction>[0] = {
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    meta: {
      operation: 'update_smart_group',
      scope: 'smart_group',
      summary: `${args.smart_group_id} (${fields_changed.join(', ')})`,
      requestId,
      provenance: actingHumanProvenance(),
      reasoning: `update smart group ${fields_changed.join(', ')}`,
    },
    now: ctx.now,
  };
  Object.assign(txOpts, actingIdentityOpt(ctx));

  const result = await withTransaction(txOpts, async (tx) => {
    // Authoritative read inside the transaction. The git+SQLite atomic
    // boundary serializes against other transactions, so this view is
    // current at apply time.
    const existing = await readEntity(
      ctx.dataRepoRoot,
      'smart_group',
      args.smart_group_id,
    );
    const existingFm = existing.frontmatter as Record<string, unknown>;
    const mergedName = args.name !== undefined ? args.name : (existingFm.name as string);
    let mergedDescription: string | undefined;
    if (args.description !== undefined) {
      mergedDescription = args.description;
    } else if (typeof existingFm.description === 'string') {
      mergedDescription = existingFm.description;
    }
    const existingQuery = existingFm.query as { text: string } | undefined;
    const mergedQuery =
      args.query !== undefined ? args.query : existingQuery ?? { text: '' };

    tx.writeEntity('smart_group', {
      frontmatter: {
        ...existing.frontmatter,
        name: mergedName,
        ...(mergedDescription !== undefined ? { description: mergedDescription } : {}),
        query: mergedQuery,
        updated: ctx.now(),
        updated_by: actingHumanProvenance(),
      },
      body: existing.body,
    });

    return { mergedName, mergedDescription, mergedQuery };
  });

  if (!result.ok) {
    const firstError = result.errors?.[0]?.message ?? 'unknown error';
    // P12 review patch: schema-validation failures from `validator.validate`
    // surface with paths starting with the entity id, whereas internal/git
    // failures use literal '/' path. Branch the error_class accordingly so
    // downstream log-search can distinguish.
    const firstPath = result.errors?.[0]?.path ?? '';
    const error_class = firstPath === '/' ? 'internal' : 'validation';
    const status = error_class === 'validation' ? 400 : 500;
    const type = error_class === 'validation' ? ERROR_TYPES.validation : ERROR_TYPES.internal;
    const title = error_class === 'validation' ? 'Validation failed' : 'Internal server error';
    ctx.logger.warn(
      {
        msg: 'update_smart_group_failed',
        request_id: requestId,
        smart_group_id: args.smart_group_id,
        fields_changed,
        error_class,
      },
      'update_smart_group_failed',
    );
    return problem({
      type,
      title,
      status,
      detail: `update_smart_group: ${firstError}`,
      requestId,
    });
  }

  if (!result.commitSha) {
    return problem({
      type: ERROR_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: 'update_smart_group: transaction returned success without a commit_sha',
      requestId,
    });
  }

  const merged = result.data as
    | { mergedName: string; mergedDescription: string | undefined; mergedQuery: { text: string } }
    | undefined;
  if (!merged) {
    return problem({
      type: ERROR_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: 'update_smart_group: transaction succeeded but did not return merge result',
      requestId,
    });
  }

  const duration_ms = Date.now() - start;
  ctx.logger.info(
    {
      msg: 'update_smart_group',
      request_id: requestId,
      smart_group_id: args.smart_group_id,
      fields_changed,
      duration_ms,
      replayed: result.replayed === true,
    },
    'update_smart_group',
  );

  return {
    smart_group_id: args.smart_group_id,
    name: merged.mergedName,
    ...(merged.mergedDescription !== undefined ? { description: merged.mergedDescription } : {}),
    query: merged.mergedQuery,
    fields_changed,
    commit_sha: result.commitSha,
    replayed: result.replayed === true,
  };
}
