import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  getProcessedRequest,
  getProcessedRequestRow,
  validateBatchId,
  withTransaction,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { requestFingerprint, stageOperation } from '../operations/execute.js';
import { directLedgerData, directReplay, oneDirectCallAtATime, ledgerPrincipalOf } from '../operations/direct-ledger.js';
import {
  envelopeFromHeaders,
  validateProvenanceEnvelope,
} from '../provenance/validate.js';
import { isProblemDetails, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import {
  attachPortraitToPersonOperation,
  type AttachPortraitToPersonPayload,
} from '../operations/attach-portrait-to-person.js';
import { actingIdentityOpt, runWithWriteProvenance } from '../auth/acting.js';
import { directWriteProvenance } from '../auth/direct-write-policy.js';
import { writeModeOf } from '../auth/branch-write-policy.js';

/**
 * Story 12.7 portrait-fix — POST /api/attach_portrait_to_person with
 * dual-mode dispatch (mirrors create-person.ts's Story 12.4 Task 4 pattern).
 *
 * Standard mode (default): body is the operation's args → stages via
 * `stageOperation`. Returns `{request_id, status: 'staged'}`.
 *
 * Direct-execute mode: body includes `direct_execute: true` → bypasses
 * staging, calls the operation's `apply` inside its own `withTransaction`,
 * and commits with `kind: 'human'` provenance. Returns
 * `{status: 'attached'}` (no request_id since nothing was staged). The
 * SPA's PhotoUploadModal (Story 12.7) uses this path so the curator's
 * own portrait pick lands on the page immediately, not in the review
 * queue — it's a human action on a human-owned UI, not an AI-peer write
 * requiring human review.
 *
 * `direct_execute` is route-only — it is NOT in the operation's
 * argsSchema, so MCP callers cannot trigger the direct-execute path
 * (MCP always stages).
 */
export function registerAttachPortraitToPersonRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  app.post(
    '/api/attach_portrait_to_person',
    { config: { allowDirect: true } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const op = registry.get('attach_portrait_to_person');
      if (!op) {
        throw new Error(
          "server misconfigured: operation 'attach_portrait_to_person' is not registered",
        );
      }
      const rawEnvelope = envelopeFromHeaders(
        request.headers as Record<string, string | string[] | undefined>,
        request.requestId,
      );
      if (isProblemDetails(rawEnvelope)) {
        sendProblem(reply, rawEnvelope);
        return;
      }
      const envelope = validateProvenanceEnvelope(rawEnvelope, request.requestId);
      if (isProblemDetails(envelope)) {
        sendProblem(reply, envelope);
        return;
      }

      const body = (request.body as Record<string, unknown> | undefined) ?? {};
      // Story 35.3 — the branch-write policy (app.ts wrapper) decided: at once, or staged (35.2).
      const mode = writeModeOf(request.writeDecision, body.direct_execute === true);
      const directExecute = mode.direct;

      // Strip route-only and infrastructure fields before parseArgs.
      const {
        direct_execute: _ignored,
        _batch_id: _ignored2,
        _provenance: _ignored3,
        ...args
      } = body;

      if (directExecute) {
        // Review 35.4 — a retry sent while the first call still runs waits for it, then answers from the ledger.
        return oneDirectCallAtATime(request.requestId, async () => {
          // Direct-execute path: skip staging, write the entity immediately
          // with HumanProvenance. The route still requires AI-provenance
          // headers (SPA sends the human-ui shim); we just don't propagate
          // them into the commit's `kind` field.
          const parsed = attachPortraitToPersonOperation.parseArgs(args, request.requestId);
          if (isProblemDetails(parsed)) {
            sendProblem(reply, parsed);
            return;
          }
          // Story 35.2 — the person for a session; the token (agent + user) for a token with approve.
          const provenance = directWriteProvenance(request.principal, envelope);
          // Story 35.4 — a retry answers from the ledger: the first answer, or 409 (another call, or first staged).
          const fingerprint = requestFingerprint('attach_portrait_to_person', args);
          const prior = getProcessedRequest(ctx.index, request.requestId);
          if (prior !== null) {
            const replay = directReplay(ctx.index, request.requestId, 'attach_portrait_to_person', fingerprint, ledgerPrincipalOf(request.principal), prior);
            if (isProblemDetails(replay)) {
              sendProblem(reply, replay);
              return;
            }
            reply.header('x-replayed', 'true');
            return replay.answer;
          }
          const answer = { status: 'attached' as const };
          const payload: AttachPortraitToPersonPayload = {
            person_id: parsed.person_id,
            portrait_attachment_id: parsed.attachment_id,
            proposed_by: provenance,
            proposed_at: ctx.now(),
          };
          const write = () => withTransaction(
            {
              dataRepoRoot: ctx.dataRepoRoot,
              index: ctx.index,
              validator: ctx.validator,
              ...actingIdentityOpt(ctx),
              meta: {
                requestId: request.requestId,
                provenance,
                operation: 'attach_portrait_to_person',
                summary: parsed.attachment_id,
              },
              now: ctx.now,
            },
            async (tx) => {
              await attachPortraitToPersonOperation.apply(tx, payload, ctx);
              return directLedgerData('attach_portrait_to_person', fingerprint, answer, ledgerPrincipalOf(request.principal));
            },
          );
          const result = provenance.kind === 'agent' ? await runWithWriteProvenance(provenance, write) : await write();
          if (!result.ok) {
            sendProblem(
              reply,
              validationProblem(
                request.requestId,
                `attach_portrait_to_person.direct_execute: ${
                  result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ?? 'unknown error'
                }`,
              ),
            );
            return;
          }
          if (result.replayed) {
            const replay = directReplay(ctx.index, request.requestId, 'attach_portrait_to_person', fingerprint, ledgerPrincipalOf(request.principal), result);
            if (isProblemDetails(replay)) {
              sendProblem(reply, replay);
              return;
            }
            reply.header('x-replayed', 'true');
            return replay.answer;
          }
          return answer;
        });
      }

      // Standard staged path: mirrors registerWriteRoute's body verbatim.
      let batchId: string | undefined;
      if (typeof body._batch_id === 'string') {
        const batchErr = validateBatchId(body._batch_id);
        if (batchErr) {
          sendProblem(reply, validationProblem(request.requestId, `_batch_id: ${batchErr}`));
          return;
        }
        batchId = body._batch_id;
      }
      const priorRow = getProcessedRequestRow(ctx.index, request.requestId);
      const isReplay = priorRow !== null;
      const result = await stageOperation({
        ctx,
        op,
        requestId: request.requestId,
        provenance: envelope,
        rawArgs: args,
        ...(batchId !== undefined ? { batchId } : {}),
      });
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      if (isReplay) {
        reply.header('x-replayed', 'true');
        request.log.info(
          {
            msg: 'idempotent_replay',
            request_id: request.requestId,
            original_processed_at: priorRow?.processed_at,
            operation: 'attach_portrait_to_person',
          },
          'idempotent_replay',
        );
      }
      if (mode.stagedDetail && result.status === 'staged') return { ...result, detail: mode.stagedDetail };
      return result;
    },
  );
}
