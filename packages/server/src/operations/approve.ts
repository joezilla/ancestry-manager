import {
  approve as coreApprove,
  reject as coreReject,
  getStagedWriteRow,
  newRequestId,
  type TransactionContext,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from './registry.js';
import {
  ERROR_TYPES,
  notFoundProblem,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export interface ApproveStagedWriteArgs {
  staged_request_id: string;
  human_reasoning: string;
  approval_request_id?: string; // optional override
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
  return {
    staged_request_id: v.staged_request_id,
    human_reasoning: v.human_reasoning,
    ...(approval_request_id !== undefined ? { approval_request_id } : {}),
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

  const approvalRequestId = args.approval_request_id ?? newRequestId();

  const result = await coreApprove({
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    ...(ctx.identity ? { identity: ctx.identity } : {}),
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

  // AC6: operation-scoped log on successful approval.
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

  const result = await coreReject({
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    ...(ctx.identity ? { identity: ctx.identity } : {}),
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
