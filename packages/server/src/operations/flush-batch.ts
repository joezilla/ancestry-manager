import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MAIN_BRANCH, flushBatchCommits } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { actingBranchName, withBranch } from '../branch/acting-branch.js';

/**
 * Story 29.4 — a batch belongs to the branch it was started on: its row is in
 * that branch's index and its files in that branch's checkout. The branch is
 * remembered here, the branch context is pinned open while the batch is open
 * (in this process), and every flush runs in the batch's branch, whoever
 * triggers it (a chunk, end_batch, a decision, shutdown).
 *
 * Review patch: batches on branches other than main are also written to
 * `batch-branches.json` in main's state folder, so after a restart a write to
 * an open batch still goes to (or is refused for) the right branch. Pins are
 * not restored: they only keep a context from closing, and a restart closes
 * every context anyway.
 */
const FILE = 'batch-branches.json';
const batchBranches = new WeakMap<object, Map<string, string>>();

function fileOf(ctx: ServerContext): string | null {
  return ctx.main?.stateFolder ? path.join(ctx.main.stateFolder, FILE) : null;
}

const branchesOf = (ctx: ServerContext): Map<string, string> => {
  let m = batchBranches.get(ctx);
  if (!m) {
    m = new Map();
    const file = fileOf(ctx);
    if (file) {
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
        for (const [id, b] of Object.entries(saved)) if (typeof b === 'string' && b) m.set(id, b);
      } catch {
        // no file yet, or unreadable: start empty
      }
    }
    batchBranches.set(ctx, m);
  }
  return m;
};

function save(ctx: ServerContext): void {
  const file = fileOf(ctx);
  if (!file) return;
  const out: Record<string, string> = {};
  for (const [id, b] of branchesOf(ctx)) if (b !== MAIN_BRANCH) out[id] = b;
  try {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, file);
  } catch (err) {
    ctx.logger.warn({ err: (err as Error).message }, 'batch_branches: could not save which branch each open batch is on');
  }
}

/** Remember that a batch was started on the acting branch (and keep that branch open). */
export function noteBatchBranch(ctx: ServerContext, batchId: string): void {
  const name = actingBranchName();
  branchesOf(ctx).set(batchId, name);
  if (name !== MAIN_BRANCH) {
    ctx.branches?.pin(name, `batch:${batchId}`);
    save(ctx);
  }
}

/** The branch a known batch belongs to, or undefined (free-form or unknown ids). */
export function batchBranchOf(ctx: ServerContext, batchId: string): string | undefined {
  return branchesOf(ctx).get(batchId);
}

/** The batch is closed: forget it and let its branch close when idle. */
export function forgetBatchBranch(ctx: ServerContext, batchId: string): void {
  const name = branchesOf(ctx).get(batchId);
  branchesOf(ctx).delete(batchId);
  if (name && name !== MAIN_BRANCH) {
    ctx.branches?.unpin(name, `batch:${batchId}`);
    save(ctx);
  }
}

/** A branch was discarded: its batches are gone with it. */
export function forgetBranchBatches(ctx: ServerContext, branch: string): void {
  const m = branchesOf(ctx);
  let changed = false;
  for (const [id, b] of m) {
    if (b === branch) {
      m.delete(id);
      changed = true;
    }
  }
  if (changed) save(ctx);
}

/**
 * Story 27.3 review — flush one batch's pending staged files. Each entry is
 * committed as the identity recorded when it was staged; an entry without one
 * gets the CONFIGURED identity, never the identity of whoever triggered the
 * flush. Every commit is logged (`batch_chunk_flushed`).
 */
export async function flushBatch(ctx: ServerContext, batchId: string, trigger: string): Promise<void> {
  if (ctx.batchCommitBuffer.pendingFor(batchId).length === 0) return;
  const owner = batchBranchOf(ctx, batchId);
  if (owner !== undefined && owner !== actingBranchName() && ctx.branches) {
    return withBranch(ctx.branches, owner, () => flushInPlace(ctx, batchId, trigger));
  }
  return flushInPlace(ctx, batchId, trigger);
}

async function flushInPlace(ctx: ServerContext, batchId: string, trigger: string): Promise<void> {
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
