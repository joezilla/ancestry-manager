import { findStagedAttachmentInBatch, getEntityRow } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { OperationExecutionCtx } from './types.js';

/**
 * Story 21.5 — every AT- id put on a fact must be an existing Attachment, or
 * one being created (create_attachment) in the same _batch_id.
 */
export async function checkFactAttachments(
  op: string,
  ids: readonly string[] | undefined,
  ectx: OperationExecutionCtx,
): Promise<ProblemDetails | null> {
  for (const id of ids ?? []) {
    if (getEntityRow(ectx.ctx.index, id)?.type === 'attachment') continue;
    const staged = await findStagedAttachmentInBatch(ectx.ctx.dataRepoRoot, ectx.ctx.index, ectx.batchId, id, ectx.ctx.logger);
    if (!staged) {
      return validationProblem(
        ectx.requestId,
        `${op}: attachment ${id} does not exist (upload_attachment + create_attachment first, or in the same _batch_id)`,
      );
    }
  }
  return null;
}
