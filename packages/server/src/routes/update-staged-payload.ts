import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  extractSuretyFromPayload,
  notifyCommitted,
  loadStagingFile,
  StagedWriteDecidedError,
  serializeStagingFile,
  upsertStagedWriteRow,
  validateBatchId,
  withRepoWriteLock,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  ERROR_TYPES,
  isProblemDetails,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { validateTagsArray } from '../operations/create-source.js';
import { actingHumanProvenance } from '../auth/acting.js';

/**
 * Story 6.3 — `POST /api/update_staged_payload`.
 *
 * Mutates a still-`proposed` staged write's `payload` in-place. v0.5 ships
 * a single use case: appending/replacing `tags` on a staged `create_source`,
 * driven by the inbox bulk-tag flow.
 *
 * This is NOT itself a staged write. The user is approving the bulk-tag
 * action by clicking Apply in the UI — staging it would require a second
 * approval step, which is the wrong UX. Instead, the route mutates the
 * targeted staging file directly and returns the updated staging row.
 *
 * Auditability: the underlying staged write's `updated` and `updated_by`
 * frontmatter fields are refreshed on every successful call, capturing the
 * human who initiated the mutation. The original `proposed_by` (the AI
 * peer that staged the create) is preserved.
 *
 * v0.5 constraints:
 *   - Only `create_source` writes are patchable.
 *   - Only `tags` is whitelisted in the patch.
 *   - The target must be in `proposed` state — approved/rejected → HTTP 409.
 *   - Last-writer-wins on concurrent calls for the same target_request_id
 *     (single-user MVP).
 */

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

const PATCH_WHITELIST: Record<string, ReadonlySet<string>> = {
  create_source: new Set(['tags']),
};

interface UpdateStagedPayloadBody {
  staged_request_id?: unknown;
  op?: unknown;
  patch?: unknown;
  _batch_id?: unknown;
}

interface ParsedArgs {
  staged_request_id: string;
  op: 'create_source';
  patch: { tags?: string[] };
  /**
   * Story 6.3 review P1: caller-supplied batch_id grouping the bulk
   * operation. Informational only in v0.5 — the underlying staging row's
   * `batch_id` stays at its original value (the inbox-upload session's
   * batch). When Story 7.3 ships the review-queue grouping surface, it
   * can index this id via a separate audit log. Today: logged + echoed in
   * the response for client correlation.
   */
  batch_id?: string;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// Allowed top-level body fields. `_batch_id` is informational (the SPA
// bulk-tag flow forwards one shared id across all N per-item calls so the
// review-queue can group them when Story 7.3 lands). P1 review patch: this
// used to be missing from the allow-list, which silently 400'd every
// bulk-apply call and `Promise.allSettled` swallowed the failures.
const ALLOWED_BODY_FIELDS = new Set([
  'staged_request_id',
  'op',
  'patch',
  '_batch_id',
]);

function parseBody(body: unknown, requestId: string): ParsedArgs | ProblemDetails {
  if (!isPlainObject(body)) {
    return validationProblem(requestId, 'update_staged_payload: body must be an object');
  }
  const v = body as UpdateStagedPayloadBody;
  for (const k of Object.keys(v)) {
    if (!ALLOWED_BODY_FIELDS.has(k)) {
      return validationProblem(
        requestId,
        `update_staged_payload: unexpected property '${k}' (allowed: ${[...ALLOWED_BODY_FIELDS].join(', ')})`,
      );
    }
  }
  if (typeof v.staged_request_id !== 'string' || !ULID_PATTERN.test(v.staged_request_id)) {
    return validationProblem(
      requestId,
      'update_staged_payload: staged_request_id must be a 26-char Crockford-base32 ULID',
    );
  }
  if (v.op !== 'create_source') {
    return validationProblem(
      requestId,
      `update_staged_payload: op must be 'create_source' (got '${String(v.op)}'); other ops are not yet supported`,
    );
  }
  if (!isPlainObject(v.patch)) {
    return validationProblem(requestId, 'update_staged_payload: patch must be an object');
  }
  const whitelist = PATCH_WHITELIST['create_source'];
  for (const k of Object.keys(v.patch)) {
    if (!whitelist!.has(k)) {
      return validationProblem(
        requestId,
        `update_staged_payload: patch field '${k}' is not whitelisted for op 'create_source' (allowed: ${[...whitelist!].join(', ')})`,
      );
    }
  }
  const patchOut: { tags?: string[] } = {};
  if ((v.patch as Record<string, unknown>).tags !== undefined) {
    const tags = (v.patch as Record<string, unknown>).tags;
    const err = validateTagsArray(tags);
    if (err !== null) {
      return validationProblem(requestId, `update_staged_payload: patch.${err}`);
    }
    patchOut.tags = tags as string[];
  }
  let batchId: string | undefined;
  if (v._batch_id !== undefined) {
    if (typeof v._batch_id !== 'string') {
      return validationProblem(requestId, 'update_staged_payload: _batch_id must be a string');
    }
    const batchErr = validateBatchId(v._batch_id);
    if (batchErr) {
      return validationProblem(requestId, `update_staged_payload: _batch_id ${batchErr}`);
    }
    batchId = v._batch_id;
  }
  return {
    staged_request_id: v.staged_request_id,
    op: 'create_source',
    patch: patchOut,
    ...(batchId !== undefined ? { batch_id: batchId } : {}),
  };
}

function conflictProblem(requestId: string, detail: string): ProblemDetails {
  return problem({
    type: ERROR_TYPES.conflict,
    title: 'Staged write is in a terminal state',
    status: 409,
    detail,
    requestId,
  });
}

function notFoundStaging(requestId: string, detail: string): ProblemDetails {
  return problem({
    type: ERROR_TYPES.not_found,
    title: 'Staged write not found',
    status: 404,
    detail,
    requestId,
  });
}

export function registerUpdateStagedPayloadRoute(
  app: FastifyInstance,
  ctx: ServerContext,
): void {
  app.post(
    '/api/update_staged_payload',
    // Story 25.2: load → patch → write of the staging file runs under the repo
    // write lock, so an approval or flush can't interleave with it.
    async (request: FastifyRequest, reply: FastifyReply): Promise<void> =>
      withRepoWriteLock(ctx.dataRepoRoot, 'staged_payload', async (): Promise<void> => {
      const parsed = parseBody(request.body, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }

      // Load the targeted staged write. Throws when no index row exists for
      // the request_id — caller saw the wrong id, or the staged write was
      // rejected/cleaned up.
      let loaded: Awaited<ReturnType<typeof loadStagingFile>>;
      try {
        loaded = await loadStagingFile(ctx.index, ctx.dataRepoRoot, parsed.staged_request_id);
      } catch (err) {
        // Story 26.9: a decided write's file is gone; the terminal check
        // comes from its index row — still a 409, as before.
        if (err instanceof StagedWriteDecidedError) {
          sendProblem(
            reply,
            conflictProblem(
              request.requestId,
              `update_staged_payload: cannot modify a ${err.status} staged write (request_id=${parsed.staged_request_id})`,
            ),
          );
          return;
        }
        sendProblem(
          reply,
          notFoundStaging(
            request.requestId,
            `update_staged_payload: no staged write found for staged_request_id '${parsed.staged_request_id}'`,
          ),
        );
        void err;
        return;
      }

      if (loaded.frontmatter.status !== 'proposed') {
        sendProblem(
          reply,
          conflictProblem(
            request.requestId,
            `update_staged_payload: cannot modify a ${loaded.frontmatter.status} staged write (request_id=${parsed.staged_request_id})`,
          ),
        );
        return;
      }
      if (loaded.frontmatter.operation !== parsed.op) {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            `update_staged_payload: op mismatch — staged write operation is '${loaded.frontmatter.operation}', patch op is '${parsed.op}'`,
          ),
        );
        return;
      }

      const original = loaded.frontmatter.payload as Record<string, unknown> | null;
      if (!isPlainObject(original)) {
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.internal,
            title: 'Staged write has a non-object payload',
            status: 500,
            detail: `update_staged_payload: staged write ${parsed.staged_request_id} has a non-object payload; cannot patch`,
            requestId: request.requestId,
          }),
        );
        return;
      }

      const nextPayload: Record<string, unknown> = { ...original };
      if (parsed.patch.tags !== undefined) {
        // Replace tags entirely with the supplied array (including [] to
        // clear). The client computed the full new set.
        nextPayload.tags = [...parsed.patch.tags];
      }

      const nowIso = ctx.now();
      // Provenance for the mutation. The route is called from the SPA via the
      // human-UI provenance headers (validated by the provenance plugin at
      // an earlier hook); for the staging-file metadata we record a plain
      // HumanProvenance. The original `proposed_by` (the AI peer) is left
      // untouched.
      const nextFrontmatter = {
        ...loaded.frontmatter,
        payload: nextPayload,
        updated: nowIso,
        updated_by: { kind: 'human' as const },
      };
      const nextRaw = serializeStagingFile(nextFrontmatter, loaded.body);
      const absPath = path.join(ctx.dataRepoRoot, loaded.relativePath);
      try {
        await writeFile(absPath, nextRaw, 'utf8');
      } catch (err) {
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.internal,
            title: 'Staging file write failed',
            status: 500,
            detail: `update_staged_payload: write failed (${(err as Error).message})`,
            requestId: request.requestId,
          }),
        );
        return;
      }
      // Touch the staged_writes row so the proposed_at reflects the latest
      // mutation. Status, target_entity, operation, file_path don't change.
      upsertStagedWriteRow(ctx.index, {
        request_id: parsed.staged_request_id,
        batch_id: loaded.rowBatchId,
        status: 'proposed',
        proposed_by_agent: loaded.frontmatter.proposed_by
          ? `${loaded.frontmatter.proposed_by.model}@${loaded.frontmatter.proposed_by.version}/${loaded.frontmatter.proposed_by.prompt_template_id}`
          : 'human',
        proposed_at: nowIso,
        target_entity: loaded.rowTargetEntity,
        operation: loaded.rowOperation,
        file_path: loaded.relativePath,
        // Story 7.3: re-extract surety from the patched payload — caller
        // could have updated surety via the staged-payload mutation path.
        surety: extractSuretyFromPayload(nextPayload),
      });
      // Story 21.2: this write doesn't go through withTransaction, so report
      // it to the live-update listeners directly.
      notifyCommitted(ctx.dataRepoRoot, {
        changes: [],
        stagedWrites: [
          {
            request_id: parsed.staged_request_id,
            status: 'proposed',
            target_entity: loaded.rowTargetEntity,
            operation: loaded.rowOperation,
          },
        ],
        operation: 'update_staged_payload',
        requestId: request.requestId,
        provenance: actingHumanProvenance(),
      });

      if (parsed.batch_id !== undefined) {
        // Log the bulk-apply correlation id alongside the request for ops
        // visibility. Story 7.3 will surface it in the review queue.
        request.log.info(
          { batch_id: parsed.batch_id, staged_request_id: parsed.staged_request_id },
          'update_staged_payload: bulk-apply correlation',
        );
      }
      reply.code(200);
      reply.header('content-type', 'application/json; charset=utf-8');
      return reply.send({
        request_id: request.requestId,
        staged_request_id: parsed.staged_request_id,
        status: 'updated',
        ...(parsed.batch_id !== undefined ? { batch_id: parsed.batch_id } : {}),
      });
    }),
  );
}
