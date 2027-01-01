import { branchKey, incrementBatchWriteCount, withTransaction, type AgentProvenance } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { ProvenanceEnvelope } from '../provenance/validate.js';
import { ERROR_TYPES, problem, validationProblem, type ProblemDetails } from '../problem-details.js';
import { actingHumanProvenance, actingIdentityOpt, runWithWriteProvenance } from '../auth/acting.js';
import type { AnyOperationDefinition, OperationDefinition } from './types.js';
import type { StageOperationSuccess } from './execute.js';
import { idsOfDirectAnswer, otherPrincipal, otherPrincipalProblem, type AppliedLedgerData } from './direct-ledger.js';

/**
 * Story 29.5 (git-refs-spec §4, the routing rule) — a write on a branch is
 * applied at once instead of staged: one `withTransaction` on the branch's
 * checkout and index (the acting context), with the same provenance a staged
 * write carries (the agent's envelope, with `user` in auth mode; the web's
 * `human-ui` shim is the human). The branch is reviewed as a whole later
 * (29.6/29.7), so nothing is proposed here.
 *
 * Retries: the transaction stores the operation and the call's fingerprint,
 * so the same `request_id` with the same arguments answers the first result,
 * and other arguments are `409 request_id_reused`. The ledger is main's for
 * every branch (core `useLedger`), so a reuse on another branch is refused too.
 *
 * Batches: an applied write in an open batch counts toward it and is committed
 * at once (its commit carries its own provenance); the batch keeps the branch
 * open until `end_batch` (Story 29.4 pin).
 */
export interface ApplyOnBranchOptions {
  ctx: ServerContext;
  op: OperationDefinition<unknown, unknown> | AnyOperationDefinition;
  requestId: string;
  envelope: ProvenanceEnvelope;
  agentProvenance: AgentProvenance;
  payload: unknown;
  target: string | null;
  fingerprint: string;
  branch: string;
  /** The full ref, for the log key (names never reach logs, NFR21). */
  branchKey: string;
  batchId?: string;
  batchOpen: boolean;
  /** Review 29.5 — a web session's HTTP call: only then does `human-ui` stand for the person. */
  humanShim?: boolean;
  /** Review 35.10 — the payload field the person is stamped on (default `proposed_by`; create_person: `created_by`). */
  humanProvenanceField?: 'proposed_by' | 'created_by';
  /** Review 29.5 — the ledger already holds this request id (the transaction answers it). */
  replaying?: boolean;
  /** Review 35.4 — the caller's ledger principal (`ledgerPrincipalOf`): replays answer only them. */
  principal?: string;
}

type AppliedData = AppliedLedgerData;

export const HUMAN_UI_MODEL = 'human-ui';

export async function applyOnBranch(o: ApplyOnBranchOptions): Promise<StageOperationSuccess | ProblemDetails> {
  const { ctx, op, requestId } = o;
  // Review 29.5 — `human-ui` is the person only for the web app's own calls;
  // an MCP caller or a token that sends it stays the agent it is.
  const human = o.humanShim === true && o.envelope.model === HUMAN_UI_MODEL;
  const provenance = human ? actingHumanProvenance() : o.agentProvenance;
  let payload = o.payload;
  if (human && payload !== null && typeof payload === 'object' && !Array.isArray(payload)) {
    // As the web's direct writes do: the record's author is the person.
    payload = { ...(payload as Record<string, unknown>), [o.humanProvenanceField ?? 'proposed_by']: provenance };
  }
  const ids = appliedIds(payload);
  const about = o.target ?? createdIdOf(op.name, ids);

  if (op.prepareApply && !o.replaying) {
    try {
      await op.prepareApply(payload, ctx);
    } catch (err) {
      ctx.logger.warn({ operation: op.name, request_id: requestId, err: (err as Error).message }, 'apply_on_branch: preparation failed; apply recomputes');
    }
  }

  const write = () => withTransaction(
    {
      dataRepoRoot: ctx.dataRepoRoot,
      index: ctx.index,
      validator: ctx.validator,
      ...actingIdentityOpt(ctx),
      meta: {
        requestId,
        provenance,
        operation: op.name,
        summary: about ?? op.name,
        ...(o.batchId !== undefined ? { batchId: o.batchId } : {}),
      },
      now: ctx.now,
    },
    async (tx): Promise<AppliedData> => {
      await op.apply(tx, payload, ctx);
      return { operation: op.name, fingerprint: o.fingerprint, ids, ...(o.principal !== undefined ? { principal: o.principal } : {}) };
    },
  );
  // Story 35.2 — an agent's (or token's) write is the agent's also where the
  // operation's apply stamps `updated_by` itself; only the web's session shim is the person.
  const result = human ? await write() : await runWithWriteProvenance(o.agentProvenance, write);

  if (!result.ok) {
    return validationProblem(requestId, result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ?? `${op.name}: the write was not applied`, { errors: result.errors });
  }

  const answer: StageOperationSuccess = {
    request_id: requestId,
    status: 'applied',
    branch: o.branch,
    ...(o.target !== null && o.target !== undefined ? { target_entity: o.target } : {}),
  };

  if (result.replayed) {
    const raw = result.data as (Partial<AppliedData> & { mode?: unknown; answer?: Record<string, unknown> }) | undefined;
    // Review 35.4 — the first call may have been a direct write on this branch: its ids are in its answer.
    const stored: Partial<AppliedData> | undefined = raw?.mode === 'direct' ? { ...raw, ids: idsOfDirectAnswer(raw.answer ?? {}) } : raw;
    // Review 35.4 — another principal's request id: refused, without naming what it was used for.
    if (stored && o.principal !== undefined && otherPrincipal(stored.principal, o.principal)) return otherPrincipalProblem(requestId);
    if (!stored || stored.operation !== op.name || stored.fingerprint !== o.fingerprint) {
      return {
        ...problem({
          type: ERROR_TYPES.conflict,
          title: 'Request id reused',
          status: 409,
          detail: `request_id_reused: _request_id ${requestId} was already used for ${stored?.operation ?? 'another call'}${stored?.operation === op.name ? ' with different arguments' : ''}; reuse a request id only to retry the identical call`,
          requestId,
        }),
        code: 'request_id_reused',
      } as ProblemDetails;
    }
    ctx.logger.info({ msg: 'idempotent_replay', operation: op.name, request_id: requestId, branch_key: branchKey(o.branchKey) }, 'idempotent_replay');
    return { ...answer, ...(stored.ids ?? {}) } as StageOperationSuccess;
  }

  if (o.batchOpen && o.batchId !== undefined) {
    try {
      incrementBatchWriteCount(ctx.index, o.batchId);
    } catch (err) {
      ctx.logger.warn({ err, batch_id: o.batchId, request_id: requestId }, 'incrementBatchWriteCount failed; the write is applied, the counter may drift');
    }
  }

  ctx.logger.info(
    {
      msg: 'applied_on_branch',
      operation: op.name,
      entity_id: about ?? undefined,
      provenance: human ? 'human' : `agent:${o.envelope.model}@${o.envelope.version}/${o.envelope.prompt_template_id}`,
      ...(o.batchId !== undefined ? { batch_id: o.batchId } : {}),
      request_id: requestId,
      commit_sha: result.commitSha,
      branch_key: branchKey(o.branchKey),
    },
    'applied_on_branch',
  );
  return { ...answer, ...ids } as StageOperationSuccess;
}

const ID_PATTERN = /^[A-Z]{1,3}-[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The record a create is about, for the commit summary and the log. Review
 * 29.5: the id under the created type's own key first (`create_evidence` →
 * `evidence_id`), so a referenced record (`source_id`) is not named instead;
 * else the first id-shaped value.
 */
export function createdIdOf(operation: string, ids: Record<string, unknown>): string | null {
  const own = operation.startsWith('create_') ? ids[`${operation.slice('create_'.length)}_id`] : undefined;
  if (typeof own === 'string' && ID_PATTERN.test(own)) return own;
  return (Object.values(ids).find((v) => typeof v === 'string' && ID_PATTERN.test(v)) as string | undefined) ?? null;
}

/** The ids an applied write minted or touched, as the web's direct writes answer them. */
function appliedIds(payload: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return out;
  for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
    if (k.endsWith('_id') && typeof v === 'string') out[k] = v;
  }
  const faces = (payload as Record<string, unknown>)['people_add'] ?? (payload as Record<string, unknown>)['people'];
  if (Array.isArray(faces)) {
    const ids = faces.map((f) => (f as { id?: string } | null)?.id).filter((x): x is string => typeof x === 'string');
    if (ids.length) out['face_ids'] = ids;
  }
  return out;
}

