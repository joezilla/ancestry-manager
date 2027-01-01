import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  getProcessedRequest,
  getProcessedRequestRow,
  newPersonId,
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
import { createPersonOperation, type CreatePersonPayload } from '../operations/create-person.js';
import { actingIdentityOpt, runWithWriteProvenance } from '../auth/acting.js';
import { directWriteProvenance } from '../auth/direct-write-policy.js';
import { writeModeOf } from '../auth/branch-write-policy.js';

/**
 * Story 12.4 Task 4 — POST /api/create_person with dual-mode dispatch.
 *
 * Standard mode (default): body is the operation's args → stages via
 * `stageOperation` (same as every other write route). Returns
 * `{request_id, status: 'staged'}`.
 *
 * Direct-execute mode: body includes `direct_execute: true` → bypasses
 * staging, calls the operation's `apply` inside its own `withTransaction`,
 * and commits with `kind: 'human'` provenance. Returns
 * `{person_id, status: 'created'}`. This path exists for the
 * `AddRelativeModal` "Create new" flow (Story 12.7) where the chained
 * `update_person_relations(action:'add')` needs the new person_id back
 * immediately.
 *
 * `direct_execute` is route-only — it is NOT in the operation's argsSchema,
 * so MCP callers cannot trigger the direct-execute path (MCP always stages).
 */
export function registerCreatePersonRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  app.post('/api/create_person', { config: { allowDirect: true } }, async (request: FastifyRequest, reply: FastifyReply) => {
    const op = registry.get('create_person');
    if (!op) {
      throw new Error("server misconfigured: operation 'create_person' is not registered");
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
    const { direct_execute: _ignored, _batch_id: _ignored2, _provenance: _ignored3, ...args } =
      body;

    if (directExecute) {
      // Review 35.4 — a retry sent while the first call still runs waits for it, then answers from the ledger.
      return oneDirectCallAtATime(request.requestId, async () => {
        // Direct-execute path: skip staging, write the entity immediately
        // with HumanProvenance. The route still requires AI-provenance
        // headers (SPA sends the human-ui shim); we just don't propagate
        // them into the commit's `kind` field.
        const parsed = createPersonOperation.parseArgs(args, request.requestId);
        if (isProblemDetails(parsed)) {
          sendProblem(reply, parsed);
          return;
        }
        // Story 35.4 — a retry answers the first call's answer (its person_id), or 409 when the
        // request id was used for another call or the first call was staged.
        const fingerprint = requestFingerprint('create_person', args);
        const prior = getProcessedRequest(ctx.index, request.requestId);
        if (prior !== null) {
          const replay = directReplay(ctx.index, request.requestId, 'create_person', fingerprint, ledgerPrincipalOf(request.principal), prior);
          if (isProblemDetails(replay)) {
            sendProblem(reply, replay);
            return;
          }
          reply.header('x-replayed', 'true');
          return replay.answer;
        }
        // Build a payload locally with HumanProvenance — `buildPayload` always
        // returns AgentProvenance because OperationExecutionCtx is typed that
        // way; mint the person_id here.
        //
        // Review patch (H7): wrap the mint in a closure so withTransaction's
        // idempotency replay can return the ORIGINAL person_id via
        // `result.data` instead of overwriting it with this call's freshly
        // minted id. On replay, withTransaction short-circuits and the closure
        // never runs.
        // Story 35.2 — the person for a session; the token (agent + user) for a token with approve.
        const provenance = directWriteProvenance(request.principal, envelope);
        const payload: CreatePersonPayload = {
          person_id: newPersonId(),
          display_name: parsed.display_name,
          ...(parsed.sex !== undefined ? { sex: parsed.sex } : {}),
          ...(parsed.ancestry_record_id !== undefined
            ? { ancestry_record_id: parsed.ancestry_record_id }
            : {}),
          ...(parsed.visibility !== undefined ? { visibility: parsed.visibility } : {}),
          ...(parsed.tags !== undefined ? { tags: [...parsed.tags] } : {}),
          ...(parsed.living !== undefined ? { living: parsed.living } : {}),
          created_by: provenance,
          created_at: ctx.now(),
        };
        const answer = { person_id: payload.person_id, status: 'created' as const };
        const write = () => withTransaction(
          {
            dataRepoRoot: ctx.dataRepoRoot,
            index: ctx.index,
            validator: ctx.validator,
            ...actingIdentityOpt(ctx),
            meta: {
              requestId: request.requestId,
              provenance,
              operation: 'create_person',
              summary: payload.display_name,
            },
            now: ctx.now,
          },
          async (tx) => {
            await createPersonOperation.apply(tx, payload, ctx);
            return directLedgerData('create_person', fingerprint, answer, ledgerPrincipalOf(request.principal));
          },
        );
        const result = provenance.kind === 'agent' ? await runWithWriteProvenance(provenance, write) : await write();
        if (!result.ok) {
          sendProblem(
            reply,
            validationProblem(
              request.requestId,
              `create_person.direct_execute: ${
                result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ?? 'unknown error'
              }`,
            ),
          );
          return;
        }
        if (result.replayed) {
          // Review patch (H7), Story 35.4: a retry that waited for the first call's lock answers the
          // stored answer (the original person_id), never this call's freshly minted one.
          const replay = directReplay(ctx.index, request.requestId, 'create_person', fingerprint, ledgerPrincipalOf(request.principal), result);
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
          operation: 'create_person',
        },
        'idempotent_replay',
      );
    }
    if (mode.stagedDetail && result.status === 'staged') return { ...result, detail: mode.stagedDetail };
    return result;
  });
}
