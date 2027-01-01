import {
  BlobUnavailableError,
  getBatch,
  getProcessedRequest,
  MAIN_BRANCH,
  getStagedWriteRow,
  gitAdd,
  git,
  incrementBatchWriteCount,
  newBatchId,
  stage,
  type TransactionResult,
  withRepoWriteLock,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  envelopeToAgentProvenance,
  type ProvenanceEnvelope,
} from '../provenance/validate.js';
import {
  blobUnavailableProblem,
  ERROR_TYPES,
  isProblemDetails,
  problem,
  validationProblem,
  internalProblem,
  type ProblemDetails,
} from '../problem-details.js';
import type { AnyOperationDefinition, OperationDefinition } from './types.js';
import { createHash } from 'node:crypto';
import { actingIdentity, actingIdentityOpt, actingPrincipal, actingUsername } from '../auth/acting.js';
import { batchBranchOf, flushBatch } from './flush-batch.js';
import { actingBranchName, actingBranchOf } from '../branch/acting-branch.js';
import { applyOnBranch } from './apply-on-branch.js';
import { ledgerPrincipalOf, stagedRetryOfDirect } from './direct-ledger.js';
import { tokenWriteProvenance } from '../auth/direct-write-policy.js';
import { LOCAL_PRINCIPAL } from '@ancestry-manager/core';
import { identityConfigArgs, viaTokenTrailerArgs } from '@ancestry-manager/core';

/**
 * Story 20.1 — stable digest of an operation call. Keys are sorted at every
 * level so `{a,b}` and `{b,a}` hash the same. Used to tell a genuine retry
 * (same request id, same arguments) from a reused request id.
 */
export function requestFingerprint(operation: string, args: unknown): string {
  return createHash('sha256').update(stableJson({ operation, args })).digest('hex');
}

function stableJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(',')}}`;
}

export interface StageOperationOptions {
  ctx: ServerContext;
  op: OperationDefinition<unknown, unknown> | AnyOperationDefinition;
  requestId: string;
  provenance: ProvenanceEnvelope;
  rawArgs: unknown;
  batchId?: string;
  /**
   * Review 29.5 — the call came from the web app over HTTP with a session (not
   * a token, not MCP), so its `human-ui` provenance shim may stand for the
   * person. Anyone else sending `human-ui` is recorded as the agent it is.
   */
  humanShim?: boolean;
  /**
   * Review 35.10 — the payload field a person's write on a branch is stamped on
   * (default `proposed_by`); create_person's is `created_by`, as on its direct path.
   */
  humanProvenanceField?: 'proposed_by' | 'created_by';
}

export interface StageOperationSuccess {
  request_id: string;
  /** Story 29.5 — `applied` on a branch (spec §4): writes there apply at once. */
  status: 'staged' | 'unchanged' | 'exists' | 'already_proposed' | 'applied';
  /** Story 29.5 — the branch an applied write landed on. */
  branch?: string;
}

/**
 * Standard wrapper that runs an operation's parseArgs → buildPayload → stage()
 * sequence and returns either the typed `{request_id, status: "staged"}`
 * response or a ProblemDetails.
 *
 * Shared by every HTTP write route AND every MCP write tool. AC10 — one
 * implementation per transport.
 */
export async function stageOperation(
  options: StageOperationOptions,
): Promise<StageOperationSuccess | ProblemDetails> {
  const { ctx, op, requestId, provenance, rawArgs } = options;

  const parsed = op.parseArgs(rawArgs, requestId);
  if (isProblemDetails(parsed)) return parsed;
  const fingerprint = requestFingerprint(op.name, rawArgs);

  // Story 27.3: in auth mode the proposal records the account it came from.
  const proposer = actingUsername();
  // Story 35.3 — a token's proposal or branch write is the token's: its `human-ui` shim (or
  // no envelope) records the token's own provenance, never "you" (direct-write-policy.ts).
  const acting = actingPrincipal();
  const agentProvenance =
    acting?.kind === 'token' ? tokenWriteProvenance(provenance, acting) : { ...envelopeToAgentProvenance(provenance), ...(proposer ? { user: proposer } : {}) };
  const batchId = options.batchId ?? defaultBatchId(ctx);
  // Story 29.5 (git-refs-spec §4) — on a branch nothing is staged: the write
  // applies at once with its provenance, and the branch is reviewed as a whole.
  const branch = actingBranchOf(ctx);

  // Who may write on this ref (main, a branch, someone's ai/ or work/ branch) was decided
  // by the branch-write policy before this call (app.ts wrapper, MCP dispatcher; Story 35.3).

  // Story 7.1 AC5: if `batchId` matches an existing row in the `batches`
  // table AND that row is closed, reject with 409. If the id is unknown
  // (free-form / legacy `_batch_id` from F6/F8 / Story 6.3 bulk-tag flow),
  // ACCEPT — the batches table is opt-in, not gating.
  // Story 29.4 — a batch takes writes only on the branch it was started on.
  let batchBranch = batchBranchOf(ctx, batchId);
  // Review 29.5 — a batch started on main (not remembered after a restart) is
  // still main's: its row is in main's index, which a branch never writes.
  if (batchBranch === undefined && branch !== undefined && options.batchId !== undefined && ctx.main && getBatch(ctx.main.index, batchId)) {
    batchBranch = MAIN_BRANCH;
  }
  if (batchBranch !== undefined && batchBranch !== actingBranchName()) {
    return problem({
      type: ERROR_TYPES.conflict,
      title: 'Batch is on another branch',
      status: 409,
      detail: `batch_branch_mismatch: batch ${batchId} was started on branch "${batchBranch}", not "${actingBranchName()}"; pass the same branch or start a batch on this one`,
      requestId,
    });
  }
  const batchRow = getBatch(ctx.index, batchId);
  if (batchRow && batchRow.finished_at !== null) {
    return problem({
      type: ERROR_TYPES.conflict,
      title: 'Batch is closed',
      status: 409,
      detail: `batch ${batchId} is closed (finished_at=${batchRow.finished_at}) — cannot stage new writes against it`,
      requestId,
    });
  }
  // Story 7.2: chunked-commit grouping is opt-in via the `batches` table.
  // An OPEN lifecycle-managed batch row → defer this stage's git commit.
  // Free-form `_batch_id` ids (no `batches` row) keep commit-per-write
  // behavior for backwards compatibility with Story 6.3's bulk-tag flow.
  const useBatchedFlush = batchRow !== undefined && batchRow.finished_at === null;

  const ectx = {
    ctx,
    requestId,
    provenance: agentProvenance,
    batchId,
    principal: actingPrincipal() ?? LOCAL_PRINCIPAL,
  };

  // Story 35.4 — on main, a retry whose first call was applied directly (the token has since
  // lost `approve`, or a workspace was turned on) is 409, before `existing` could answer `unchanged`.
  // Review 35.4: before `validateAsync` too, which could refuse what the first call already made.
  if (branch === undefined) {
    const modeChanged = stagedRetryOfDirect(requestId, op.name, fingerprint, ledgerPrincipalOf(ectx.principal), getProcessedRequest(ctx.index, requestId));
    if (modeChanged) return modeChanged;
  }

  // Story 13.4 — optional async validation hook (file I/O, SHA-256, etc.).
  // Existing ops leave `validateAsync` undefined and skip this entirely.
  if (op.validateAsync) {
    try {
      const asyncProblem = await op.validateAsync(parsed, ectx);
      if (asyncProblem !== null) return asyncProblem;
    } catch (err) {
      // Story 26.4 — the blob store being unreachable is retryable (503), not a validation failure.
      if (err instanceof BlobUnavailableError) {
        ctx.logger.warn({ operation: op.name, request_id: requestId, err: err.message }, 'validateAsync: blob store unavailable');
        return blobUnavailableProblem(requestId, err.message);
      }
      // Story 13.4 review P8: log the raw error for forensics but do NOT
      // leak the stderr-style message to the client. The op-level mapFsError
      // helper already converts common errno codes to 4xx; anything reaching
      // here is genuinely unexpected.
      ctx.logger.error(
        {
          err,
          operation: op.name,
          request_id: requestId,
        },
        'validateAsync_unhandled_throw',
      );
      return internalProblem(requestId, `${op.name}: validation failed`);
    }
  }

  // Review 29.5 — on a branch a retry answers from the ledger (the first
  // result, or 409 for other arguments or another branch) before `existing`
  // could answer `exists`/`unchanged` without the ids the first call minted.
  // A request id used on another branch throws RequestIdReusedError (409).
  const replaying = branch !== undefined && getProcessedRequest(ctx.index, requestId) !== null;

  // A re-run of a change that is already in place (or already waiting for
  // review) answers so instead of staging a duplicate proposal.
  if (op.existing && !replaying) {
    const found = await op.existing(parsed, ectx, { direct: branch !== undefined });
    if (found) {
      ctx.logger.info({ msg: 'stage_skipped', operation: op.name, request_id: requestId, outcome: found.status }, 'stage_skipped');
      return {
        request_id: found.request_id ?? requestId,
        status: found.status,
        detail: found.detail,
        ...(found.target_entity ? { target_entity: found.target_entity } : {}),
        ...(found.ids ?? {}),
      } as StageOperationSuccess;
    }
  }

  let payload: unknown;
  try {
    payload = op.buildPayload(parsed, ectx);
  } catch (err) {
    return internalProblem(requestId, (err as Error).message);
  }
  const target = op.targetEntity(parsed);

  if (branch !== undefined) {
    return applyOnBranch({
      ctx,
      op,
      requestId,
      envelope: provenance,
      agentProvenance,
      payload,
      target,
      fingerprint,
      branch: branch.name,
      branchKey: branch.ref,
      ...(options.batchId !== undefined ? { batchId: options.batchId } : {}),
      batchOpen: useBatchedFlush,
      humanShim: options.humanShim === true,
      ...(options.humanProvenanceField !== undefined ? { humanProvenanceField: options.humanProvenanceField } : {}),
      replaying,
      principal: ledgerPrincipalOf(ectx.principal),
    });
  }

  // P4 review patch: pin `proposedAt` ONCE up front and thread it through
  // both `stage()` (which honors `args.proposedAt` and uses it for the
  // staging row's frontmatter) AND the event payload. Without this, the
  // event's proposed_at was a fresh `ctx.now()` call AFTER stage() and
  // didn't match the staging row's timestamp — Story 7.6 SSE consumers
  // would have seen drift.
  const proposedAt = ctx.now();

  const result: TransactionResult<{ requestId: string; filePath: string; status: 'staged' }> =
    await stage({
      dataRepoRoot: ctx.dataRepoRoot,
      index: ctx.index,
      validator: ctx.validator,
      ...actingIdentityOpt(ctx),
      now: ctx.now,
      args: {
        requestId,
        batchId,
        proposedBy: agentProvenance,
        targetEntity: target,
        operation: op.name,
        payload,
        proposedAt,
        fingerprint,
      },
      // Story 7.2: defer the git commit when this stage belongs to an
      // open lifecycle batch. The chunk-flush trigger below handles the
      // commit.
      flushStrategy: useBatchedFlush ? 'batched' : 'immediate',
    });

  if (!result.ok) {
    return validationProblem(
      requestId,
      result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ?? 'stage() failed',
      { errors: result.errors },
    );
  }

  // Story 7.2 AC1 + AC10: on idempotent replay, short-circuit. The
  // staging row already exists, was already counted on the original
  // call, and an event was already published. Re-running any of those
  // would double-count and emit duplicate SSE notifications. Just emit
  // the replay log and return the original response shape.
  if (result.replayed) {
    // Story 20.1: a replay is only safe when it is the SAME call. The
    // request id may have been used for a different operation, different
    // arguments, or a non-staging write (an approval) — refuse those.
    const originalRow = getStagedWriteRow(ctx.index, requestId);
    const stored = result.data as Partial<{ fingerprint: string; status: string }> | undefined;
    const sameCall =
      originalRow !== undefined &&
      originalRow.operation === op.name &&
      (stored?.fingerprint === undefined || stored.fingerprint === fingerprint);
    if (!sameCall) {
      return problem({
        type: ERROR_TYPES.conflict,
        title: 'Request id reused',
        status: 409,
        detail:
          originalRow === undefined
            ? `_request_id ${requestId} was already used for a different kind of write; mint a fresh ULID for a new call`
            : `_request_id ${requestId} was already used for ${originalRow.operation} with different arguments; reuse a request id only to retry the identical call`,
        requestId,
      });
    }
    // P13 review patch: forensics — surface BOTH the original batch_id
    // (from the persisted staged_writes row) and the request's batch_id.
    // An AI peer retrying with a different `_batch_id` should be
    // detectable from the log; we don't trust the current request's
    // batch context blindly.
    ctx.logger.info(
      {
        msg: 'idempotent_replay',
        operation: op.name,
        request_id: requestId,
        batch_id_request: batchId,
        batch_id_original: originalRow?.batch_id,
      },
      'idempotent_replay',
    );
    return {
      request_id: requestId,
      status: 'staged',
      ...(target !== undefined && target !== null ? { target_entity: target } : {}),
    };
  }

  // AC6: emit an info-level log with the operation-scoped fields per
  // architecture.md > Logging table.
  ctx.logger.info(
    {
      msg: 'staged',
      operation: op.name,
      entity_id: target ?? undefined,
      provenance: `agent:${provenance.model}@${provenance.version}/${provenance.prompt_template_id}`,
      batch_id: batchId,
      request_id: requestId,
    },
    'staged',
  );

  // P3 review patch: publish the `staged` event BEFORE attempting the
  // batches counter UPDATE. If the increment throws (SQLITE_BUSY, schema
  // drift, etc.), we still want Story 7.6 SSE consumers to learn about
  // the durable staging row. Ordering: event first → counter second.
  ctx.eventHub.publish({
    type: 'staged',
    request_id: requestId,
    target_entity: target ?? undefined,
    operation: op.name,
    batch_id: batchId,
    proposed_by_agent: `${provenance.model}@${provenance.version}/${provenance.prompt_template_id}`,
    proposed_at: proposedAt,
  });

  // P3 review patch: counter UPDATE wrapped in try/catch. A failed
  // increment must NOT propagate as 500 — the stage already succeeded
  // durably (file + git + index commit + processed_requests row), and
  // returning 500 would mislead the client into retrying. P1 review
  // patch: the underlying UPDATE now filters `finished_at IS NULL` so
  // in-flight stages that beat end_batch can no longer bump closed
  // batches' counters — 0-rows-affected is the soft signal.
  try {
    const changes = incrementBatchWriteCount(ctx.index, batchId);
    if (changes === 0) {
      // Could be: legacy free-form batch_id (no row, by design) OR a
      // lifecycle batch that closed between our open-check and the
      // increment. We can't distinguish cheaply; log warn only when a
      // batches row exists for the id.
      const stillExists = getBatch(ctx.index, batchId);
      if (stillExists && stillExists.finished_at !== null) {
        ctx.logger.warn(
          { batch_id: batchId, request_id: requestId },
          'staged write committed but batch was closed concurrently — total_writes unchanged',
        );
      }
    }
  } catch (err) {
    ctx.logger.warn(
      { err, batch_id: batchId, request_id: requestId },
      'incrementBatchWriteCount failed; staging row is durable, counter may drift',
    );
  }

  // Story 7.2: append to the per-batch commit buffer + maybe flush. Only
  // when this stage opted into batched mode (open lifecycle batch). The
  // staging file path comes from `stage()`'s data payload. A failed
  // append/flush must NOT propagate as 500 — the file is durable; the
  // recovery hook on next startup will commit it.
  if (useBatchedFlush && result.data) {
    try {
      // Story 25.2 review: the post-stage batch re-check, the append and the
      // flush run under the repo write lock, so end_batch (which flushes,
      // drops the buffer and closes the batch under the same lock) can't
      // interleave and orphan this file.
      const stagedFilePath = result.data.filePath;
      await withRepoWriteLock(ctx.dataRepoRoot, 'stage_batch', async () => {
        // P2 review patch: re-check the batch state AFTER stage() returns.
        // If `end_batch` landed between our up-front open-check and now,
        // appending to the buffer would orphan the file (the batch's
        // buffer was drained + removed; no future flush will pick it up).
        // Force an immediate single-file commit instead.
        const postBatchRow = getBatch(ctx.index, batchId);
        const batchClosedDuringStage =
          postBatchRow === undefined || postBatchRow.finished_at !== null;
        if (batchClosedDuringStage) {
          ctx.logger.warn(
            { batch_id: batchId, request_id: requestId },
            'batch closed during in-flight stage — forcing single-file commit to prevent orphan',
          );
          // Story 25.2: under the repo write lock, committing only this file.
          const filePath = stagedFilePath;
          await withRepoWriteLock(ctx.dataRepoRoot, 'stage_post_close', async () => {
            await gitAdd(ctx.dataRepoRoot, [filePath]);
            const actingId = actingIdentity(ctx);
            const args = [...identityConfigArgs(actingId), 'commit', '-m', `stage: ${op.name} (post-close recovery)\n\nrequest_id: ${requestId}\nbatch_id: ${batchId}\nrecovery: stage-after-close`, ...viaTokenTrailerArgs(actingId)];
            args.push('--', filePath);
            await git(ctx.dataRepoRoot, args);
          });
        } else {
          // Story 27.3: remember who staged it, so the flush commits it as them.
          const stagedBy = actingIdentity(ctx);
          const { shouldFlush } = ctx.batchCommitBuffer.appendPending(batchId, {
            relPath: stagedFilePath,
            requestId,
            operation: op.name,
            ...(stagedBy ? { identity: stagedBy } : {}),
          });
          if (shouldFlush) await flushBatch(ctx, batchId, 'chunk_full');
        }
      });
    } catch (err) {
      ctx.logger.warn(
        { err, batch_id: batchId, request_id: requestId },
        'batched flush failed; staging file durable but uncommitted — recovery hook on next start',
      );
    }
  }

  // Story 6.1 patch D1: surface the target entity id so the SPA can render an
  // EntityLink for newly-staged Sources (and other entities) without waiting
  // for the review-queue approval. `target` may be undefined for write ops
  // that don't have a single entity target (e.g., approve_staged_write).
  return {
    request_id: requestId,
    status: 'staged',
    ...(target !== undefined && target !== null ? { target_entity: target } : {}),
  };
}

/**
 * Default batch_id when the caller doesn't supply one. F6: one batch per
 * REQUEST in v0.1 — the date prefix is a human-readable convenience, not a
 * grouping mechanism. Story 7.1 introduces caller-driven
 * `start_batch`/`end_batch` for true cross-request batching; until then,
 * any caller that wants multiple writes in the same batch must pass an
 * explicit `_batch_id`.
 */
export function defaultBatchId(ctx: ServerContext): string {
  const isoDate = ctx.now().slice(0, 10).replace(/-/g, '');
  return `batch-default-${isoDate}-${newBatchId().slice(0, 6).toLowerCase()}`;
}
