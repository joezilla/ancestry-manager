import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  getProcessedRequestRow,
  newRequestId,
  validateBatchId,
  withTransaction,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { stageOperation } from '../operations/execute.js';
import {
  envelopeFromHeaders,
  validateProvenanceEnvelope,
} from '../provenance/validate.js';
import { isProblemDetails, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { actingIdentityOpt, runWithWriteProvenance } from '../auth/acting.js';
import { TOKEN_DIRECT_STAGED_DETAIL, directExecutionProvenance, directWriteProvenance, mayWriteMainDirectly } from '../auth/direct-write-policy.js';
import { actingBranchOf } from '../branch/acting-branch.js';
import { branchWriteRefusal } from './branches.js';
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
   */
  allowDirect?: boolean;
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
  app.post(`/api/${opName}`, async (request: FastifyRequest, reply: FastifyReply) => {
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

    // Review 29.5 — another principal's ai/ branch needs approve (spec §4), for direct writes too.
    const onBranch = actingBranchOf(ctx);
    if (onBranch) {
      const refused = branchWriteRefusal(onBranch.name, request.requestId);
      if (refused) {
        sendProblem(reply, refused);
        return;
      }
    }

    const wantsDirect = options.allowDirect === true && body?.direct_execute === true;
    const principal = request.principal ?? LOCAL_PRINCIPAL;
    // Story 35.2 — a write-only token's direct write is staged for review (below).
    const tokenStaged = wantsDirect && !mayWriteMainDirectly(principal);
    if (wantsDirect && !tokenStaged) {
      const parsed = op.parseArgs(args, request.requestId);
      if (isProblemDetails(parsed)) {
        sendProblem(reply, parsed);
        return;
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
      const payload = { ...(op.buildPayload(parsed, ectx) as Record<string, unknown>), proposed_by: provenance };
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
            summary: op.targetEntity(parsed) ?? opName,
          },
          now: ctx.now,
        },
        async (tx) => {
          await op.apply(tx, payload, ctx);
        },
      );
      const result = provenance.kind === 'agent' ? await runWithWriteProvenance(provenance, write) : await write();
      if (!result.ok) {
        const msg = result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ?? 'unknown error';
        sendProblem(reply, validationProblem(request.requestId, `${opName}: ${msg}`));
        return;
      }
      if (result.replayed) reply.header('x-replayed', 'true');
      return { status: 'applied' as const, ...directResultIds(payload) };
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
    if (tokenStaged && result.status === 'staged') return { ...result, detail: TOKEN_DIRECT_STAGED_DETAIL };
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

/** Mint a fresh request_id (used when handlers need a fresh one mid-flow). */
export const mintRequestId = newRequestId;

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
