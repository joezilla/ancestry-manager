import { committablePaths, gitAdd } from '../git/commit.js';
import { timeSpan } from '../perf/index.js';
import { advanceIndexHead, headCommit } from '../git/index-head.js';
import { proposalsCoverCommit } from './rebuild.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { git } from '../git/exec.js';
import type { BatchCommitBuffer, PendingStagingEntry } from './batch-commit-buffer.js';
import { identityConfigArgs, viaTokenTrailerArgs, type CommitIdentity } from '../git/identity.js';

/**
 * FlushBatchCommits: take the pending staging files for one
 * batch and produce ONE chunked git commit with a structured message.
 *
 * Triggered by:
 *   - The per-stage auto-flush hook when `appendPending` returns
 *     `shouldFlush=true`.
 *   - `end_batch` (final drain).
 *   - Server shutdown (best-effort).
 *
 * Concurrency: every flush runs under the repo write lock, so
 * flushes — of the same or different batches — and all other writers run
 * one at a time.
 *
 * Idempotency (AC8): once the buffer is drained, a subsequent call with
 * the same batch_id returns `null` (no-op).
 *
 * Crash-safety: writes-to-disk + index-update already happened in
 * `stage()`. If git commit fails here, the staging files exist on disk
 * but are uncommitted — recoverable on next stage's flush or on server
 * restart via the recovery hook (Task 8).
 */

export interface FlushBatchCommitsOptions {
  dataRepoRoot: string;
  buffer: BatchCommitBuffer;
  identity?: CommitIdentity;
  /**
   * Optional observability callback. If provided, called once per
   * successful commit with the chunk metadata.
   */
  onFlush?: (info: FlushSuccessInfo) => void;
}

export interface FlushSuccessInfo {
  batch_id: string;
  chunk_index: number;
  chunk_size: number;
  commit_sha: string;
  request_ids: string[];
}


export async function flushBatchCommits(
  opts: FlushBatchCommitsOptions,
  batchId: string,
): Promise<FlushSuccessInfo | null> {
  // The repo write lock serializes flushes (of every
  // batch) with all other writers; it replaces the old per-batch promise
  // chain, which could stall when a flush was requested from code already
  // holding the lock. A failed flush doesn't poison later ones: each call
  // re-reads the buffer. One span per chunk flush.
  return withRepoWriteLock(opts.dataRepoRoot, 'flush', async () => {
    // One commit per author among the entries pending NOW (usually
    // one author, so one commit as before). Entries appended meanwhile wait for
    // the next flush. `onFlush` reports every commit; the last one is returned.
    const authors = new Set(opts.buffer.pendingFor(batchId).map((e) => identityKey(e.identity ?? opts.identity)));
    let last: FlushSuccessInfo | null = null;
    for (let round = 0; round < authors.size; round++) {
      const r = await timeSpan('staging.flush', () => doFlush(opts, batchId));
      if (r.info) last = r.info;
      if (r.drained === 0) break; // nothing left for this snapshot
    }
    return last;
  });
}

const identityKey = (id: CommitIdentity | undefined): string => (id ? `${id.name}\u0000${id.email}\u0000${id.viaToken ?? ''}` : '');

async function doFlush(
  opts: FlushBatchCommitsOptions,
  batchId: string,
): Promise<{ info: FlushSuccessInfo | null; drained: number }> {
  const all = opts.buffer.pendingFor(batchId);
  if (all.length === 0) {
    // Idempotent no-op — buffer was already drained.
    return { info: null, drained: 0 };
  }
  // This commit takes every pending entry of the first entry's
  // author (first-seen order); the next round takes the next author.
  const author = all[0]!.identity ?? opts.identity;
  const pending = all.filter((e) => identityKey(e.identity ?? opts.identity) === identityKey(author));

  // P7 review patch: PEEK the chunk index; only bump (`commitChunkIndex`)
  // after `git commit` succeeds. A failed commit leaves the counter at
  // its old value, so the retry re-uses the same chunk_index — no holes
  // in git history.
  const chunkIndex = opts.buffer.peekNextChunkIndex(batchId);

  // A pending proposal may already be committed and decided
  // (a decision commits unrecorded proposals first, then deletes the file).
  // Add only the paths git can still add.
  const addable = await committablePaths(
    opts.dataRepoRoot,
    pending.map((e) => e.relPath),
  );
  await gitAdd(opts.dataRepoRoot, addable);

  // P4 review patch: detect the empty-commit retry trap. If a prior
  // attempt staged the files but failed before committing, `gitAdd`
  // above is a no-op AND `git commit` will fail with "nothing to
  // commit" — leaving the buffer stuck forever. Check `git diff
  // --cached --name-only` and treat zero-staged as "files were
  // already committed by a previous run; drain the buffer and warn."
  // Look only at THIS flush's paths — another writer's staged
  // files must not make an empty flush look non-empty.
  const stagedOutput = addable.length === 0 ? '' : await git(opts.dataRepoRoot, [
    'diff', '--cached', '--name-only', '--', ...addable,
  ]);
  const staged = new Set(stagedOutput.split('\n').filter(Boolean));
  if (staged.size === 0) {
    // Files were staged but already committed (or never made it to
    // the index due to some prior intervention). Drain the buffer
    // so subsequent flushes can proceed. Surface via onFlush as a
    // null-sha info so observability can spot the recovery.
    opts.buffer.drainEntries(batchId, pending);
    return { info: null, drained: pending.length };
  }
  // The commit (and its message) covers only what it records.
  const committing = pending.filter((e) => staged.has(e.relPath));
  const pendingPaths = committing.map((e) => e.relPath);
  const chunkSize = committing.length;
  const message = buildChunkCommitMessage(batchId, chunkIndex, committing);

  // git commit. We can't use the canonical `formatCommitMessage` helper
  // here because chunk commits have a different trailer schema (no
  // single request_id; many).
  const args = [...identityConfigArgs(author), 'commit', '-m', message, ...viaTokenTrailerArgs(author)];
  // Commit only this flush's paths.
  args.push('--', ...pendingPaths);
  await git(opts.dataRepoRoot, args);
  // P6 review patch: trim trailing newline from git rev-parse output.
  const commit = await headCommit(opts.dataRepoRoot);
  const commitSha = commit.sha;
  // These proposals' rows were indexed when they were staged. The flush has no
  // index of its own: index-head moves only when each committed file's row in
  // the index this checkout's catch-up tracks is what a re-index gives (I-13).
  await advanceIndexHead(opts.dataRepoRoot, commit, { covers: (changes, idx) => proposalsCoverCommit(idx, opts.dataRepoRoot, changes) });

  // P7 review patch: now that commit succeeded, bump the chunk counter.
  opts.buffer.commitChunkIndex(batchId);

  // P1 review patch: drain only the snapshotted entries. `clearPending`
  // (the previous call) wiped the WHOLE bucket — concurrent appends
  // that landed during the await would have been lost. `drainEntries`
  // removes by request_id, preserving any post-snapshot appends.
  opts.buffer.drainEntries(batchId, pending);

  const info: FlushSuccessInfo = {
    batch_id: batchId,
    chunk_index: chunkIndex,
    chunk_size: chunkSize,
    commit_sha: commitSha,
    request_ids: committing.map((e) => e.requestId),
  };
  if (opts.onFlush) {
    try {
      opts.onFlush(info);
    } catch {
      // Observability callback errors must not roll back the commit.
    }
  }
  return { info, drained: pending.length };
}

/**
 * Build the AC3 chunk-commit message. Format:
 *
 *   stage(chunk): batch <batch_id> — N writes
 *
 *   batch_id: <batch_id>
 *   chunk_index: <K>
 *   chunk_size: <N>
 *   operations: <create_source × 8, update_conclusion × 2>
 *   request_ids: <comma-separated 26-char ULIDs>
 */
export function buildChunkCommitMessage(
  batchId: string,
  chunkIndex: number,
  pending: readonly PendingStagingEntry[],
): string {
  const counts = new Map<string, number>();
  for (const e of pending) {
    counts.set(e.operation, (counts.get(e.operation) ?? 0) + 1);
  }
  // P3 review patch: sanitize operation names before embedding in
  // commit message trailers. Operation names are server-controlled
  // today (from the registry; never user-provided), but a future
  // story could change that. Reject control chars + newlines.
  function sanitizeOp(op: string): string {
    // eslint-disable-next-line no-control-regex
    return op.replace(/[\x00-\x1F\x7F]/g, '?');
  }
  // Codepoint-sorted (BINARY) for deterministic message output across runs.
  const opsParts = [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([op, n]) => `${sanitizeOp(op)} × ${n}`);
  const operations = opsParts.join(', ');
  const requestIds = pending.map((e) => e.requestId).join(',');

  return [
    `stage(chunk): batch ${batchId} — ${pending.length} writes`,
    '',
    `batch_id: ${batchId}`,
    `chunk_index: ${chunkIndex}`,
    `chunk_size: ${pending.length}`,
    `operations: ${operations}`,
    `request_ids: ${requestIds}`,
  ].join('\n');
}
