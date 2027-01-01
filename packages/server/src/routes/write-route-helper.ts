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
import { actingIdentityOpt, runWithWriteProvenance } from '../auth/acting.js';
import { directExecutionProvenance, directWriteProvenance } from '../auth/direct-write-policy.js';
import { writeModeOf } from '../auth/branch-write-policy.js';
import { LOCAL_PRINCIPAL } from '@ancestry-manager/core';

export interface WriteRouteOptions {
  /**
   * Epic 24 — accept `direct_execute: true` from the web app: parse,
   * validate, then apply at once in one transaction with human provenance
   * instead of staging (the user's own edit, not an AI proposal). Route-only:
   * MCP callers always stage. Returns `{status: 'applied', ...ids}` where ids
   * are the payload's `*_id` fields (e.g. a created photo_id) and the face
   * ids minted for `people_add`.
   *
   * Story 35.2 — a personal token may write directly only with `approve`
   * (recorded as the token, agent provenance + user); a write-only token's
   * `direct_execute` call is staged like its MCP write (`mayWriteMainDirectly`).
   * Story 35.3 — the branch-write policy decides (app.ts wrapper, `request.writeDecision`).
   */
  allowDirect?: boolean;
  /**
   * Story 35.10 — how a direct write's payload, commit and answer look for
   * routes whose answer predates the generic one (create_person,
   * attach_portrait_to_person). Defaults: `proposed_by`, the target entity,
   * `{status: 'applied', ...ids}`.
   */
  direct?: DirectWriteShape;
}

/** Story 35.10 — the per-route shape of a direct write (see `WriteRouteOptions.direct`). */
export interface DirectWriteShape {
  /**
   * The payload field the direct write's provenance is stamped on (default `proposed_by`).
   * Review 35.10: also the field a person's staged call applied on a branch is stamped on.
   */
  provenanceField?: 'proposed_by' | 'created_by';
  /** The commit summary (default: the operation's target entity, else its name). */
  summary?: (payload: Record<string, unknown>) => string;
  /**
   * The answer, stored in the ledger and replayed on a retry (default `{status: 'applied', ...ids}`).
   * Not used when the operation's `existing` check short-circuits (`{status, detail, ...ids}`);
   * neither create_person nor attach_portrait_to_person defines one (deferred-work, review 35.10).
   */
  answer?: (payload: Record<string, unknown>) => Record<string, unknown>;
}

/**
 * Register a single write route — `POST /api/<op>`.
 *
 * Pulls AI-provenance from `x-ai-*` headers, validates fail-closed, then
 * calls `stageOperation` against the OperationRegistry entry.
 *
 * Body shape: the operation's args object directly (no envelope). Optional
 * `_batch_id` field can override the default batch id.
 */
export function registerWriteRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
  opName: string,
  options: WriteRouteOptions = {},
): void {
  app.post(`/api/${opName}`, { config: { allowDirect: options.allowDirect === true } }, async (request: FastifyRequest, reply: FastifyReply) => {
    const op = registry.get(opName);
    if (!op) {
      // Should never happen — registry built statically — but defend.
      throw new Error(`server misconfigured: operation '${opName}' is not registered`);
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

    const body = request.body as Record<string, unknown> | undefined;
    let batchId: string | undefined;
    if (body && typeof body._batch_id === 'string') {
      // F8: validate caller-supplied _batch_id at the boundary, not after
      // buildPayload has minted ULIDs only to have core/staging reject them.
      const batchErr = validateBatchId(body._batch_id);
      if (batchErr) {
        sendProblem(reply, validationProblem(request.requestId, `_batch_id: ${batchErr}`));
        return;
      }
      batchId = body._batch_id;
    }
    // Strip server-extension fields before handing to the operation.
    const args = body ? omit(body, ['_batch_id', '_provenance', 'direct_execute']) : {};

    // Story 35.3 — the branch-write policy (app.ts wrapper) decided whether a direct call
    // applies at once or is staged (35.2: a token that can't change main directly).
    const wantsDirect = options.allowDirect === true && body?.direct_execute === true;
    const principal = request.principal ?? LOCAL_PRINCIPAL;
    const mode = writeModeOf(request.writeDecision, wantsDirect);
    if (mode.direct) {
      // Review 35.4 — a retry sent while the first call still runs waits for it, then answers from the ledger.
      return oneDirectCallAtATime(request.requestId, async () => {
        const parsed = op.parseArgs(args, request.requestId);
        if (isProblemDetails(parsed)) {
          sendProblem(reply, parsed);
          return;
        }
        // Story 35.4 — a retry answers from the ledger before `existing` or `buildPayload` run: the
        // first call's answer for the identical direct call, else 409 (another call, or the first was staged).
        const fingerprint = requestFingerprint(opName, args);
        const prior = getProcessedRequest(ctx.index, request.requestId);
        if (prior !== null) {
          const replay = directReplay(ctx.index, request.requestId, opName, fingerprint, ledgerPrincipalOf(principal), prior);
          if (isProblemDetails(replay)) {
            sendProblem(reply, replay);
            return;
          }
          reply.header('x-replayed', 'true');
          return replay.answer;
        }
        // Review 35.2 — a token's buildPayload provenance (created_by) carries its user, as on the staged path.
        const ectx = { ctx, requestId: request.requestId, provenance: directExecutionProvenance(principal, envelope), batchId: request.requestId, principal };
        if (op.validateAsync) {
          const bad = await op.validateAsync(parsed, ectx);
          if (bad) {
            sendProblem(reply, bad);
            return;
          }
        }
        if (op.existing) {
          const found = await op.existing(parsed, ectx, { direct: true });
          if (found) return { status: found.status, detail: found.detail, ...(found.ids ?? {}) };
        }
        // Story 35.2 — the person for a session; the token (agent + user) for a token with approve.
        const provenance = directWriteProvenance(principal, envelope);
        // Story 35.10 — create_person stamps `created_by` (the person, not the web's `human-ui` shim).
        const shape = options.direct ?? {};
        const payload = { ...(op.buildPayload(parsed, ectx) as Record<string, unknown>), [shape.provenanceField ?? 'proposed_by']: provenance };
        const answer = shape.answer ? shape.answer(payload) : { status: 'applied' as const, ...directResultIds(payload) };
        const write = () => withTransaction(
          {
            dataRepoRoot: ctx.dataRepoRoot,
            index: ctx.index,
            validator: ctx.validator,
            ...actingIdentityOpt(ctx),
            meta: {
              requestId: request.requestId,
              provenance,
              operation: opName,
              summary: shape.summary ? shape.summary(payload) : (op.targetEntity(parsed) ?? opName),
            },
            now: ctx.now,
          },
          async (tx) => {
            await op.apply(tx, payload, ctx);
            return directLedgerData(opName, fingerprint, answer, ledgerPrincipalOf(principal));
          },
        );
        const result = provenance.kind === 'agent' ? await runWithWriteProvenance(provenance, write) : await write();
        if (!result.ok) {
          const msg = result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ?? 'unknown error';
          sendProblem(reply, validationProblem(request.requestId, `${opName}: ${msg}`));
          return;
        }
        if (result.replayed) {
          // A retry that waited for the first call's lock: the same checks, on the stored result.
          const replay = directReplay(ctx.index, request.requestId, opName, fingerprint, ledgerPrincipalOf(principal), result);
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

    // Story 7.2: detect idempotent replays. If this request_id was
    // already processed, `stageOperation` short-circuits (no counter
    // bump, no event publish, returns the original response shape).
    // Set `x-replayed: true` so the AI peer can detect dedup without
    // parsing the body. Probe the processed_requests row BEFORE the
    // call so we know with certainty whether the stage is a replay.
    const priorRow = getProcessedRequestRow(ctx.index, request.requestId);
    const isReplay = priorRow !== null;

    const result = await stageOperation({
      ctx,
      op,
      requestId: request.requestId,
      provenance: envelope,
      rawArgs: args,
      ...(batchId !== undefined ? { batchId } : {}),
      // Review 29.5 — the web app's `human-ui` shim is the person only for a session, not a token.
      humanShim: request.principal?.kind !== 'token',
      // Review 35.10 — on a branch a person's create_person stamps `created_by`, as its direct write does.
      ...(options.direct?.provenanceField !== undefined ? { humanProvenanceField: options.direct.provenanceField } : {}),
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
          operation: opName,
        },
        'idempotent_replay',
      );
    }
    if (mode.stagedDetail && result.status === 'staged') return { ...result, detail: mode.stagedDetail };
    return result;
  });
}

function omit<T extends Record<string, unknown>>(obj: T, keys: string[]): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) {
    if (!keys.includes(k)) out[k] = obj[k];
  }
  return out as Partial<T>;
}

/** The ids a direct write minted or touched, for the caller (e.g. a new photo_id). */
function directResultIds(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (k.endsWith('_id') && typeof v === 'string') out[k] = v;
  }
  const faces = payload['people_add'] ?? payload['people'];
  if (Array.isArray(faces)) out['face_ids'] = faces.map((f) => (f as { id?: string }).id).filter(Boolean);
  return out;
}
