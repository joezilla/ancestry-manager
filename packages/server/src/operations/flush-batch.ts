import { flushBatchCommits } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';

/**
 * Story 27.3 review — flush one batch's pending staged files. Each entry is
 * committed as the identity recorded when it was staged; an entry without one
 * gets the CONFIGURED identity, never the identity of whoever triggered the
 * flush. Every commit is logged (`batch_chunk_flushed`).
 */
export async function flushBatch(ctx: ServerContext, batchId: string, trigger: string): Promise<void> {
  if (ctx.batchCommitBuffer.pendingFor(batchId).length === 0) return;
  await flushBatchCommits(
    {
      dataRepoRoot: ctx.dataRepoRoot,
      buffer: ctx.batchCommitBuffer,
      ...(ctx.identity ? { identity: ctx.identity } : {}),
      onFlush: (info) => {
        ctx.logger.info(
          {
            msg: 'batch_chunk_flushed',
            batch_id: info.batch_id,
            chunk_index: info.chunk_index,
            chunk_size: info.chunk_size,
            commit_sha: info.commit_sha,
            request_ids: info.request_ids,
            trigger,
          },
          'batch_chunk_flushed',
        );
      },
    },
    batchId,
  );
}

/**
 * Before a decision: commit the decided proposals' batches still waiting in the
 * buffer, so each proposal is committed as its proposer (27.3 review), not by
 * the decision's "commit unrecorded proposals first" step as the decider.
 */
export async function flushBatchesOf(ctx: ServerContext, batchIds: Iterable<string | null | undefined>): Promise<void> {
  for (const id of new Set([...batchIds].filter((b): b is string => typeof b === 'string' && b !== ''))) {
    await flushBatch(ctx, id, 'pre_decision');
  }
}
