import {
  approve as coreApprove,
  reject as coreReject,
  getProcessedRequest,
  getStagedWriteRow,
  loadStagingFile,
  newRequestId,
  StagedWriteDecidedError,
  type TransactionContext,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from './registry.js';
import {
  ERROR_TYPES,
  isProblemDetails,
  notFoundProblem,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { actingIdentityOpt, decidedByOpt } from '../auth/acting.js';
import { flushBatchesOf } from './flush-batch.js';

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Story 7.4 — per-operation edit-approve handler registry.
 *
 * The dialog submits a flat subset of editable fields (e.g.
 * `{title: 'new title'}` for a `create_source`). The server is responsible
 * for two things:
 *
 *   1. Validating that the user only edited fields permitted for that op
 *      (mirrors the dialog's client-side `EDITABLE_OPERATIONS` whitelist,
 *      but server-authoritative).
 *
 *   2. Building a complete args-shape input that `op.parseArgs` can validate
 *      — this lets us reuse the op's existing invariants (e.g. FR44 surety
 *      check for `create_evidence`, EDITABLE_FIELD_SET check for
 *      `update_*_metadata`).
 *
 *   3. Producing the apply-time payload (payload shape, with system fields
 *      from the staged payload preserved) that core's `applyFn` will use.
 *
 * Two shapes:
 *   - "flat" ops (create_*, update_conclusion): args ≈ payload minus system
 *     fields; merge edits at the top level.
 *   - "envelope" ops (update_*_metadata): args is `{<id>, frontmatter:
 *     {...editable...}}`; merge edits into the `frontmatter` sub-object.
 */
interface EditApproveHandler {
  readonly editableFields: ReadonlySet<string>;
  /** Build the args-shape input to feed `op.parseArgs` for validation. */
  buildArgsForValidation(
    staged: Record<string, unknown>,
    edits: Record<string, unknown>,
  ): Record<string, unknown>;
  /** Build the apply-time payload (payload shape; preserves staged system fields). */
  buildPayloadForApply(
    staged: Record<string, unknown>,
    edits: Record<string, unknown>,
  ): Record<string, unknown>;
}

function flatHandler(
  editable: readonly string[],
  argsFields: readonly string[],
): EditApproveHandler {
  const editableSet = new Set<string>(editable);
  const argsSet = new Set<string>(argsFields);
  return {
    editableFields: editableSet,
    buildArgsForValidation(staged, edits) {
      const out: Record<string, unknown> = {};
      // Carry args-shape fields from staged payload (skip system fields).
      for (const k of Object.keys(staged)) {
        if (argsSet.has(k)) out[k] = staged[k];
      }
      // Overlay user edits (already filtered to editable fields).
      for (const k of Object.keys(edits)) {
        if (editableSet.has(k)) out[k] = edits[k];
      }
      return out;
    },
    buildPayloadForApply(staged, edits) {
      const out: Record<string, unknown> = { ...staged };
      for (const k of Object.keys(edits)) {
        if (editableSet.has(k)) out[k] = edits[k];
      }
      return out;
    },
  };
}

function envelopeHandler(
  idField: string,
  frontmatterFields: readonly string[],
): EditApproveHandler {
  const editableSet = new Set<string>(frontmatterFields);
  return {
    editableFields: editableSet,
    buildArgsForValidation(staged, edits) {
      const stagedFm =
        staged.frontmatter !== null &&
        typeof staged.frontmatter === 'object' &&
        !Array.isArray(staged.frontmatter)
          ? (staged.frontmatter as Record<string, unknown>)
          : {};
      const newFm: Record<string, unknown> = { ...stagedFm };
      for (const k of Object.keys(edits)) {
        if (editableSet.has(k)) newFm[k] = edits[k];
      }
      return { [idField]: staged[idField], frontmatter: newFm };
    },
    buildPayloadForApply(staged, edits) {
      const stagedFm =
        staged.frontmatter !== null &&
        typeof staged.frontmatter === 'object' &&
        !Array.isArray(staged.frontmatter)
          ? (staged.frontmatter as Record<string, unknown>)
          : {};
      const newFm: Record<string, unknown> = { ...stagedFm };
      for (const k of Object.keys(edits)) {
        if (editableSet.has(k)) newFm[k] = edits[k];
      }
      return { ...staged, frontmatter: newFm };
    },
  };
}

const EDIT_APPROVE_HANDLERS: Record<string, EditApproveHandler> = {
  create_source: flatHandler(
    ['title', 'source_type', 'author', 'tags'],
    [
      'title',
      'source_type',
      'author',
      'tags',
      'external_image_url',
      'image_local_path',
      'ancestry_source_id',
      'exif',
    ],
  ),
  create_evidence: flatHandler(
    ['statement', 'surety', 'reasoning_note', 'subject_refs'],
    [
      'target_source_id',
      'evidence_id',
      'statement',
      'subject_refs',
      'surety',
      'reasoning_note',
    ],
  ),
  create_note: flatHandler(['body', 'target_id'], ['target_id', 'body']),
  update_conclusion: flatHandler(
    ['reasoning'],
    ['entity_id', 'conclusion_id', 'reasoning'],
  ),
  update_source_metadata: envelopeHandler('source_id', [
    'title',
    'source_type',
    'author',
  ]),
  update_artifact_metadata: envelopeHandler('artifact_id', [
    'display_name',
    'kind',
    'description',
  ]),
  update_place_metadata: envelopeHandler('place_id', [
    'display_name',
    'tags',
    'visibility',
  ]),
};

export interface ApproveStagedWriteArgs {
  staged_request_id: string;
  human_reasoning: string;
  approval_request_id?: string; // optional override
  /**
   * Story 7.4 — optional human-supplied payload override. When present:
   *   1. The route validates it is a plain object (not array/null/string).
   *   2. The executor passes it through `op.parseArgs(...)` — the SAME
   *      validator the original stage call used — so op-specific invariants
   *      (e.g. `surety !== 'certain'` for `create_evidence`, FR44) hold.
   *   3. Core's `approve()` substitutes it for both the staging-file
   *      `frontmatter.payload` and the canonical `applyFn` input.
   */
  edit_payload?: Record<string, unknown>;
}

export interface RejectStagedWriteArgs {
  staged_request_id: string;
  human_reasoning: string;
  rejection_request_id?: string; // optional override
}

export interface ApprovalSuccess {
  request_id: string;
  status: 'approved';
  commit_sha: string | undefined;
}

export interface RejectionSuccess {
  request_id: string;
  status: 'rejected';
  commit_sha: string | undefined;
}

export function parseApproveArgs(
  input: unknown,
  requestId: string,
): ApproveStagedWriteArgs | ProblemDetails {
  if (!input || typeof input !== 'object') {
    return validationProblem(requestId, 'approve_staged_write: args must be an object');
  }
  const v = input as Record<string, unknown>;
  if (typeof v.staged_request_id !== 'string' || !ULID_PATTERN.test(v.staged_request_id)) {
    return validationProblem(
      requestId,
      'approve_staged_write: staged_request_id must be a 26-char Crockford ULID',
    );
  }
  if (typeof v.human_reasoning !== 'string' || v.human_reasoning.length === 0) {
    return validationProblem(
      requestId,
      'approve_staged_write: human_reasoning is required (non-empty string)',
    );
  }
  let approval_request_id: string | undefined;
  if (v.approval_request_id !== undefined) {
    if (typeof v.approval_request_id !== 'string' || !ULID_PATTERN.test(v.approval_request_id)) {
      return validationProblem(
        requestId,
        'approve_staged_write: approval_request_id must be a 26-char Crockford ULID',
      );
    }
    approval_request_id = v.approval_request_id;
  }
  // Story 7.4 AC8: bare validation — must be a plain object. Per-op
  // validation runs later in the executor via `op.parseArgs(edit_payload)`.
  let edit_payload: Record<string, unknown> | undefined;
  if (v.edit_payload !== undefined) {
    if (
      v.edit_payload === null ||
      typeof v.edit_payload !== 'object' ||
      Array.isArray(v.edit_payload)
    ) {
      return validationProblem(
        requestId,
        'approve_staged_write: edit_payload must be a plain object',
      );
    }
    edit_payload = v.edit_payload as Record<string, unknown>;
  }
  return {
    staged_request_id: v.staged_request_id,
    human_reasoning: v.human_reasoning,
    ...(approval_request_id !== undefined ? { approval_request_id } : {}),
    ...(edit_payload !== undefined ? { edit_payload } : {}),
  };
}

export function parseRejectArgs(
  input: unknown,
  requestId: string,
): RejectStagedWriteArgs | ProblemDetails {
  if (!input || typeof input !== 'object') {
    return validationProblem(requestId, 'reject_staged_write: args must be an object');
  }
  const v = input as Record<string, unknown>;
  if (typeof v.staged_request_id !== 'string' || !ULID_PATTERN.test(v.staged_request_id)) {
    return validationProblem(
      requestId,
      'reject_staged_write: staged_request_id must be a 26-char Crockford ULID',
    );
  }
  if (typeof v.human_reasoning !== 'string' || v.human_reasoning.length === 0) {
    return validationProblem(
      requestId,
      'reject_staged_write: human_reasoning is required (non-empty string)',
    );
  }
  let rejection_request_id: string | undefined;
  if (v.rejection_request_id !== undefined) {
    if (
      typeof v.rejection_request_id !== 'string' ||
      !ULID_PATTERN.test(v.rejection_request_id)
    ) {
      return validationProblem(
        requestId,
        'reject_staged_write: rejection_request_id must be a 26-char Crockford ULID',
      );
    }
    rejection_request_id = v.rejection_request_id;
  }
  return {
    staged_request_id: v.staged_request_id,
    human_reasoning: v.human_reasoning,
    ...(rejection_request_id !== undefined ? { rejection_request_id } : {}),
  };
}

export async function executeApproveStagedWrite(
  ctx: ServerContext,
  registry: OperationRegistry,
  requestId: string,
  args: ApproveStagedWriteArgs,
): Promise<ApprovalSuccess | ProblemDetails> {
  const row = getStagedWriteRow(ctx.index, args.staged_request_id);
  if (!row) {
    return notFoundProblem(
      requestId,
      `approve_staged_write: no staging row for ${args.staged_request_id}`,
    );
  }
  const op = registry.get(row.operation);
  if (!op) {
    // AC9: explicit spec-literal title for the unknown-operation case.
    return problem({
      type: ERROR_TYPES.validation,
      title: 'Unknown operation for approval',
      status: 400,
      detail: `approve_staged_write: unknown operation '${row.operation}' on staged row`,
      requestId,
      extras: {
        staged_request_id: args.staged_request_id,
        operation: row.operation,
      },
    });
  }

  // Story 7.4 — when `edit_payload` is supplied, validate + merge it via
  // the per-op handler. The dialog submits a flat editable subset; the
  // server reconstructs the args shape from the staged payload (for
  // `op.parseArgs` to validate FR44 / EDITABLE_FIELD_SET / etc.) AND
  // builds the apply-time payload that preserves system fields.
  //
  // HIGH-replay fix: when `approval_request_id` is already known in
  // `processed_requests`, return the stored result without re-validating
  // — a transient retry where the user edited differently must replay
  // the original commit, not 400.
  let editPayloadForCore: unknown;
  const approvalRequestId = args.approval_request_id ?? newRequestId();
  if (args.edit_payload !== undefined) {
    // Replay short-circuit: if this approval_request_id was already
    // processed, return the original result (matches core's idempotency
    // semantics) — don't validate the new edit_payload, which may now be
    // invalid even though the underlying commit succeeded.
    //
    // The stored shape is `TransactionResult<ApproveResult>`:
    //   { ok, commitSha?, data: { stagedRequestId, approvalRequestId } }
    // — `commitSha` is on the outer object, `stagedRequestId` is on `data`.
    const stored = getProcessedRequest(ctx.index, approvalRequestId);
    if (stored !== null) {
      const storedTyped = stored as {
        ok: boolean;
        commitSha?: string;
        data?: { stagedRequestId?: string };
      };
      if (
        storedTyped.ok &&
        storedTyped.data &&
        storedTyped.data.stagedRequestId === args.staged_request_id
      ) {
        return {
          request_id: approvalRequestId,
          status: 'approved',
          commit_sha: storedTyped.commitSha,
        };
      }
      // Mismatched stagedRequestId falls through to core's loud rejection.
    }

    const handler = EDIT_APPROVE_HANDLERS[row.operation];
    if (!handler) {
      return validationProblem(
        requestId,
        `approve_staged_write: edit_payload is not supported for operation '${row.operation}' in v0.5`,
      );
    }
    // Reject unknown editable fields up-front.
    for (const k of Object.keys(args.edit_payload)) {
      if (!handler.editableFields.has(k)) {
        return validationProblem(
          requestId,
          `approve_staged_write: field '${k}' is not editable for operation '${row.operation}' ` +
            `(allowed: ${[...handler.editableFields].join(', ')})`,
        );
      }
    }
    // Load the staged payload. HIGH-fix: typed try/catch instead of letting
    // the rejection bubble to Fastify's generic 500.
    let loaded;
    try {
      loaded = await loadStagingFile(ctx.index, ctx.dataRepoRoot, args.staged_request_id);
    } catch (err) {
      // Story 26.9: decided → the same terminal response core gives.
      if (err instanceof StagedWriteDecidedError) {
        return validationProblem(requestId, `/status: ${err.message}`, {
          errors: [{ path: '/status', message: err.message }],
        });
      }
      return notFoundProblem(
        requestId,
        `approve_staged_write: failed to load staging file for ${args.staged_request_id}: ${(err as Error).message}`,
      );
    }
    const stagedPayload = loaded.frontmatter.payload;
    if (
      stagedPayload === null ||
      typeof stagedPayload !== 'object' ||
      Array.isArray(stagedPayload)
    ) {
      return validationProblem(
        requestId,
        'approve_staged_write: staged payload is not editable (not a plain object)',
      );
    }
    const staged = stagedPayload as Record<string, unknown>;
    // Validate through op.parseArgs using the reconstructed args shape.
    const argsForValidation = handler.buildArgsForValidation(staged, args.edit_payload);
    const parsed = op.parseArgs(argsForValidation, requestId);
    if (isProblemDetails(parsed)) {
      return parsed;
    }
    // Build the apply-time payload (payload shape; system fields preserved).
    editPayloadForCore = handler.buildPayloadForApply(staged, args.edit_payload);
  }

  // Story 25.2 review: expensive preparation (hashing, metadata, text
  // extraction) runs before the approval takes the repo write lock.
  if (op?.prepareApply) {
    const payloadForPrepare =
      editPayloadForCore ??
      (await loadStagingFile(ctx.index, ctx.dataRepoRoot, args.staged_request_id)
        .then((l) => l.frontmatter.payload as unknown)
        .catch(() => undefined));
    if (payloadForPrepare !== undefined && payloadForPrepare !== null) {
      await op.prepareApply(payloadForPrepare, ctx);
    }
  }

  // 27.3 review: commit this proposal's waiting batch as its proposer first.
  await flushBatchesOf(ctx, [getStagedWriteRow(ctx.index, args.staged_request_id)?.batch_id]);
  const result = await coreApprove({
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    ...actingIdentityOpt(ctx),
    ...decidedByOpt(),
    now: ctx.now,
    args: {
      stagedRequestId: args.staged_request_id,
      approvalRequestId,
      humanReasoning: args.human_reasoning,
      // `core/staging.approve` awaits `applyFn` (Story 1.9 review patch
      // — `withTransaction` now awaits its user fn). Async applies that
      // `await readEntity(...)` before calling `tx.writeEntity(...)` work
      // correctly because the await happens INSIDE the transaction's
      // collect-actions phase.
      applyFn: async (tx: TransactionContext, payload: unknown) => {
        await op.apply(tx, payload, ctx);
      },
      ...(editPayloadForCore !== undefined ? { editPayload: editPayloadForCore } : {}),
    },
  });

  if (!result.ok) {
    return validationProblem(
      requestId,
      result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ??
        'approve_staged_write: core/approve failed',
      { errors: result.errors },
    );
  }

  // AC6: operation-scoped log on successful approval. Story 7.4: surface
  // `edit_payload_applied: true` so audit-log consumers can distinguish
  // edit-approve from plain approve.
  ctx.logger.info(
    {
      msg: 'approved',
      operation: row.operation,
      entity_id: row.target_entity ?? undefined,
      provenance: 'human',
      batch_id: row.batch_id,
      request_id: approvalRequestId,
      staged_request_id: args.staged_request_id,
      commit_sha: result.commitSha,
      ...(args.edit_payload !== undefined ? { edit_payload_applied: true } : {}),
    },
    'approved',
  );

  return {
    request_id: approvalRequestId,
    status: 'approved',
    commit_sha: result.commitSha,
  };
}

export async function executeRejectStagedWrite(
  ctx: ServerContext,
  requestId: string,
  args: RejectStagedWriteArgs,
): Promise<RejectionSuccess | ProblemDetails> {
  const row = getStagedWriteRow(ctx.index, args.staged_request_id);
  if (!row) {
    return notFoundProblem(
      requestId,
      `reject_staged_write: no staging row for ${args.staged_request_id}`,
    );
  }
  const rejectionRequestId = args.rejection_request_id ?? newRequestId();
  // 27.3 review: commit this proposal's waiting batch as its proposer first.
  await flushBatchesOf(ctx, [row.batch_id]);

  const result = await coreReject({
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    ...actingIdentityOpt(ctx),
    ...decidedByOpt(),
    now: ctx.now,
    args: {
      stagedRequestId: args.staged_request_id,
      rejectionRequestId,
      humanReasoning: args.human_reasoning,
    },
  });

  if (!result.ok) {
    return validationProblem(
      requestId,
      result.errors?.map((e) => `${e.path}: ${e.message}`).join('; ') ??
        'reject_staged_write: core/reject failed',
      { errors: result.errors },
    );
  }

  // AC6: operation-scoped log on successful rejection.
  ctx.logger.info(
    {
      msg: 'rejected',
      operation: row.operation,
      entity_id: row.target_entity ?? undefined,
      provenance: 'human',
      batch_id: row.batch_id,
      request_id: rejectionRequestId,
      staged_request_id: args.staged_request_id,
      commit_sha: result.commitSha,
    },
    'rejected',
  );

  return {
    request_id: rejectionRequestId,
    status: 'rejected',
    commit_sha: result.commitSha,
  };
}
