import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  getProcessedRequest,
  getStagedWriteRow,
  LOCAL_PRINCIPAL,
  updateStagedPayload,
  validateBatchId,
  type UpdateStagedPayloadResult,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  ERROR_TYPES,
  isProblemDetails,
  markLogged,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { validateTagsArray } from '../operations/create-source.js';
import { actingHumanProvenance, actingIdentityOpt } from '../auth/acting.js';
import { directLedgerData, directReplay, ledgerPrincipalOf, oneDirectCallAtATime } from '../operations/direct-ledger.js';
import { requestFingerprint } from '../operations/execute.js';
import { flushBatchesOf } from '../operations/flush-batch.js';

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
 * Story 35.7 (review 2027-01-01 Top 10 #7): the edit is one committed write
 * (core `updateStagedPayload`, through `withTransaction`): the staging file
 * and its row change in one git commit, so the checkout is never left dirty.
 * It is attributed like any change of the acting principal (35.2):
 * `updated_by` and the commit's provenance are the person, or the token's
 * agent provenance; the commit author is the acting identity. The original
 * `proposed_by` (the AI peer that staged the create) is preserved.
 *
 * Retries: the request id (`x-request-id`) is a ledger key (35.4 direct
 * ledger shape): the identical retry answers the first answer with
 * `x-replayed: true`; other arguments or another principal are 409
 * `request_id_reused`.
 *
 * Constraints:
 *   - Only `create_source` writes are patchable.
 *   - Only `tags` is whitelisted in the patch.
 *   - The target must be in `proposed` state — approved/rejected → HTTP 409.
 *   - Review 35.7: a patch that leaves the payload as it was answers
 *     `status: 'unchanged'` and commits nothing.
 *   - An approval and an edit of the same proposal run one after the other
 *     (repo write lock): the approval applies the edit, or the edit is 409.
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
    async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const parsed = parseBody(request.body, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
      }
      const requestId = request.requestId;
      const principal = ledgerPrincipalOf(request.principal ?? LOCAL_PRINCIPAL);
      // Story 35.7 — the fingerprint covers what the edit does; `_batch_id` is
      // informational and left out (as for direct writes, 35.4).
      const fingerprint = requestFingerprint(OPERATION, {
        staged_request_id: parsed.staged_request_id,
        op: parsed.op,
        patch: parsed.patch,
      });
      const answerWith = (status: 'updated' | 'unchanged'): Record<string, unknown> => ({
        request_id: requestId,
        staged_request_id: parsed.staged_request_id,
        status,
        ...(parsed.batch_id !== undefined ? { batch_id: parsed.batch_id } : {}),
      });
      const answer = answerWith('updated');
      const sendReplay = (prior: unknown): void => {
        const replay = directReplay(ctx.index, requestId, OPERATION, fingerprint, principal, prior);
        if (isProblemDetails(replay)) {
          sendProblem(reply, replay);
          return;
        }
        reply.header('x-replayed', 'true');
        void reply.code(200).header('content-type', 'application/json; charset=utf-8').send(replay.answer);
      };

      // Review 35.4 pattern: calls with one request id run one after the other,
      // so a retry sent during the first call answers from the ledger.
      await oneDirectCallAtATime(requestId, async () => {
        const prior = getProcessedRequest(ctx.index, requestId);
        if (prior !== null) {
          sendReplay(prior);
          return;
        }
        // Commit the proposal's waiting batch as its proposer first (27.3
        // review), so the edit's commit holds only the edit. Review 35.7: only
        // for an open proposal of this operation — a refused edit (unknown,
        // decided, other op) must not commit someone's open batch early.
        const row = getStagedWriteRow(ctx.index, parsed.staged_request_id);
        if (row && row.status === 'proposed' && row.operation === parsed.op) await flushBatchesOf(ctx, [row.batch_id]);

        // Story 35.7 — one write, one commit, through withTransaction (core).
        // Story 35.2: the person, or the token's agent provenance for a token.
        const provenance = actingHumanProvenance();
        const result = await updateStagedPayload({
          dataRepoRoot: ctx.dataRepoRoot,
          index: ctx.index,
          validator: ctx.validator,
          ...actingIdentityOpt(ctx),
          now: ctx.now,
          requestId,
          stagedRequestId: parsed.staged_request_id,
          operation: parsed.op,
          provenance,
          summary: Object.keys(parsed.patch).join(', '),
          fields: [...PATCH_WHITELIST[parsed.op]!],
          // Review 35.7 — core replays only the identical call of this principal.
          replayMatches: (stored) => !isProblemDetails(directReplay(ctx.index, requestId, OPERATION, fingerprint, principal, stored)),
          patch: (payload) => {
            const next = { ...payload };
            // Replace tags entirely with the supplied array (including [] to
            // clear). The client computed the full new set.
            if (parsed.patch.tags !== undefined) next.tags = [...parsed.patch.tags];
            return next;
          },
          ledgerData: directLedgerData(OPERATION, fingerprint, answer, principal),
        });

        if (!result.ok) {
          if (result.code === 'request_id_reused' && result.stored) {
            sendReplay(result.stored);
            return;
          }
          if (result.code === 'failed') {
            // Review 35.7 — the body stays generic (35.6); the cause goes to
            // the log (redacted by the logger) under this request id.
            request.log.error(
              { msg: 'update_staged_payload_failed', request_id: requestId, staged_request_id: parsed.staged_request_id, err: result.message },
              'update_staged_payload_failed',
            );
            sendProblem(reply, markLogged(problemFor(result, parsed, requestId)));
            return;
          }
          sendProblem(reply, problemFor(result, parsed, requestId));
          return;
        }
        if (result.unchanged) {
          // Review 35.7 — the patch changes nothing: no commit, answered as other writes do.
          void reply.code(200).header('content-type', 'application/json; charset=utf-8').send(answerWith('unchanged'));
          return;
        }
        if (result.replayed) {
          sendReplay(result);
          return;
        }
        if (parsed.batch_id !== undefined) {
          // Log the bulk-apply correlation id alongside the request for ops
          // visibility.
          request.log.info(
            { batch_id: parsed.batch_id, staged_request_id: parsed.staged_request_id },
            'update_staged_payload: bulk-apply correlation',
          );
        }
        void reply.code(200).header('content-type', 'application/json; charset=utf-8').send(answer);
      });
    },
  );
}

const OPERATION = 'update_staged_payload';

function problemFor(
  result: Extract<UpdateStagedPayloadResult<unknown>, { ok: false }>,
  parsed: ParsedArgs,
  requestId: string,
): ProblemDetails {
  switch (result.code) {
    case 'decided':
      return conflictProblem(
        requestId,
        `update_staged_payload: cannot modify a ${result.status ?? 'decided'} staged write (request_id=${parsed.staged_request_id})`,
      );
    case 'not_found':
      return notFoundStaging(
        requestId,
        `update_staged_payload: no staged write found for staged_request_id '${parsed.staged_request_id}'`,
      );
    case 'operation_mismatch':
      return validationProblem(
        requestId,
        `update_staged_payload: op mismatch — staged write operation is '${result.actualOperation ?? '?'}', patch op is '${parsed.op}'`,
      );
    case 'invalid':
      return validationProblem(requestId, `update_staged_payload: ${result.message}`);
    case 'not_object':
      return problem({
        type: ERROR_TYPES.internal,
        title: 'Staged write has a non-object payload',
        status: 500,
        detail: `update_staged_payload: staged write ${parsed.staged_request_id} has a non-object payload; cannot patch`,
        requestId,
      });
    default:
      return problem({
        type: ERROR_TYPES.internal,
        title: 'Staged payload update failed',
        status: 500,
        detail: 'update_staged_payload: the edit could not be committed',
        requestId,
      });
  }
}
