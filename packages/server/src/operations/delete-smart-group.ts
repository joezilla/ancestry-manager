import { isValidId, readEntity, withTransaction } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  ERROR_TYPES,
  notFoundProblem,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { actingIdentity } from '../auth/acting.js';

/**
 * Story 8.2 — `delete_smart_group` operation (Task 6).
 *
 * Direct-execute; kind:'human'. Removes the canonical-store file AND the
 * derived-index row in one atomic git commit. The git history IS the audit
 * trail (project-context.md Top-10 Rule 10) — `git log smart-groups/` is the
 * audit query.
 *
 * Uses the already-existing `tx.deleteEntity()` primitive on `TransactionContext`
 * (with-transaction.ts:39, 186–188, 241–245, 270–272).
 */

const SMART_GROUP_ID_PATTERN = /^SG-[0-9A-HJKMNP-TV-Z]{26}$/;

export interface DeleteSmartGroupArgs {
  smart_group_id: string;
}

export interface DeleteSmartGroupResult {
  deleted: true;
  smart_group_id: string;
  commit_sha: string;
  replayed: boolean;
}

export function parseDeleteSmartGroupArgs(
  input: unknown,
  requestId: string,
): DeleteSmartGroupArgs | ProblemDetails {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return validationProblem(requestId, 'delete_smart_group: args must be an object');
  }
  const v = input as Record<string, unknown>;
  for (const key of Object.keys(v)) {
    if (key !== 'smart_group_id') {
      return validationProblem(
        requestId,
        `delete_smart_group: unknown arg '${key}' (allowed: smart_group_id)`,
      );
    }
  }
  if (typeof v.smart_group_id !== 'string' || !SMART_GROUP_ID_PATTERN.test(v.smart_group_id)) {
    return validationProblem(
      requestId,
      "delete_smart_group: smart_group_id must match /^SG-[0-9A-HJKMNP-TV-Z]{26}$/",
    );
  }
  if (!isValidId(v.smart_group_id, 'SG')) {
    return validationProblem(
      requestId,
      'delete_smart_group: smart_group_id is not a valid SG- prefixed ULID',
    );
  }
  return { smart_group_id: v.smart_group_id };
}

export async function executeDeleteSmartGroup(
  ctx: ServerContext,
  requestId: string,
  args: DeleteSmartGroupArgs,
): Promise<DeleteSmartGroupResult | ProblemDetails> {
  const start = Date.now();

  // Pre-flight read so a missing file maps to a clean 404 rather than a
  // transaction-level validation error.
  try {
    await readEntity(ctx.dataRepoRoot, 'smart_group', args.smart_group_id);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') {
      return notFoundProblem(
        requestId,
        `delete_smart_group: no Smart Group with id ${args.smart_group_id}`,
      );
    }
    return problem({
      type: ERROR_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: `delete_smart_group: failed to read entity (${e.message})`,
      requestId,
    });
  }

  const txOpts: Parameters<typeof withTransaction>[0] = {
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    meta: {
      operation: 'delete_smart_group',
      scope: 'smart_group',
      summary: args.smart_group_id,
      requestId,
      provenance: { kind: 'human' },
      reasoning: 'delete smart group',
    },
    now: ctx.now,
  };
  { const actingId = actingIdentity(ctx); if (actingId) txOpts.identity = actingId; }

  const result = await withTransaction(txOpts, (tx) => {
    tx.deleteEntity('smart_group', args.smart_group_id);
  });

  if (!result.ok) {
    const firstError = result.errors?.[0]?.message ?? 'unknown error';
    // P15 review patch: align error_class with create/update — branch on
    // whether the error path string indicates a schema-validation failure
    // (per-entity path) vs a generic internal failure (`/`).
    const firstPath = result.errors?.[0]?.path ?? '';
    const error_class = firstPath === '/' ? 'internal' : 'validation';
    const status = error_class === 'validation' ? 400 : 500;
    const type = error_class === 'validation' ? ERROR_TYPES.validation : ERROR_TYPES.internal;
    const title = error_class === 'validation' ? 'Validation failed' : 'Internal server error';
    ctx.logger.warn(
      {
        msg: 'delete_smart_group_failed',
        request_id: requestId,
        smart_group_id: args.smart_group_id,
        error_class,
      },
      'delete_smart_group_failed',
    );
    return problem({
      type,
      title,
      status,
      detail: `delete_smart_group: ${firstError}`,
      requestId,
    });
  }

  if (!result.commitSha) {
    return problem({
      type: ERROR_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: 'delete_smart_group: transaction returned success without a commit_sha',
      requestId,
    });
  }

  const duration_ms = Date.now() - start;
  ctx.logger.info(
    {
      msg: 'delete_smart_group',
      request_id: requestId,
      smart_group_id: args.smart_group_id,
      duration_ms,
      replayed: result.replayed === true,
    },
    'delete_smart_group',
  );

  return {
    deleted: true,
    smart_group_id: args.smart_group_id,
    commit_sha: result.commitSha,
    replayed: result.replayed === true,
  };
}
