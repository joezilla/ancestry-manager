import { gitAdd } from '../git/commit.js';
import { timeSpan } from '../perf/index.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { git } from '../git/exec.js';
import type { BatchCommitBuffer, PendingStagingEntry } from './batch-commit-buffer.js';

/**
 * Story 7.2 — flushBatchCommits: take the pending staging files for one
 * batch and produce ONE chunked git commit with a structured message.
 *
 * Triggered by:
 *   - The per-stage auto-flush hook when `appendPending` returns
 *     `shouldFlush=true`.
 *   - `end_batch` (final drain).
 *   - Server shutdown (best-effort).
 *
 * Concurrency: per-batch serialization. Two callers requesting flush for
 * the SAME batch_id at once will serialize via the in-process promise
 * chain (`inFlight` map). Flush across DIFFERENT batches runs in parallel.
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
  identity?: { name: string; email: string };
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

/** Per-batch async-mutex registry (module-scoped). */
const inFlight = new Map<string, Promise<unknown>>();

export async function flushBatchCommits(
  opts: FlushBatchCommitsOptions,
  batchId: string,
): Promise<FlushSuccessInfo | null> {
  // Serialize per batch: chain onto whatever flush is already in flight
  // for this batchId. Swallow the previous chain's rejection so a failed
  // flush doesn't poison subsequent attempts.
  const prev = inFlight.get(batchId) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    // Story 25.1 — one span per chunk flush (git add + commit), which the
    // per-transaction `tx.git` span cannot show for batched writes.
    // Story 25.2 — and the repo write lock, so a flush never runs git at the
    // same time as another writer.
    .then(() => withRepoWriteLock(opts.dataRepoRoot, 'flush', () => timeSpan('staging.flush', () => doFlush(opts, batchId))));
  inFlight.set(batchId, next);
  try {
    return await next;
  } finally {
    // Only clean up the map entry if `next` is still the value we set —
    // a later flush may have already taken its place.
    if (inFlight.get(batchId) === next) {
      inFlight.delete(batchId);
    }
  }
}

async function doFlush(
  opts: FlushBatchCommitsOptions,
  batchId: string,
): Promise<FlushSuccessInfo | null> {
  const pending = opts.buffer.pendingFor(batchId);
  if (pending.length === 0) {
    // Idempotent no-op — buffer was already drained.
    return null;
  }

  // P7 review patch: PEEK the chunk index; only bump (`commitChunkIndex`)
  // after `git commit` succeeds. A failed commit leaves the counter at
  // its old value, so the retry re-uses the same chunk_index — no holes
  // in git history.
  const chunkIndex = opts.buffer.peekNextChunkIndex(batchId);
  const chunkSize = pending.length;
  const message = buildChunkCommitMessage(batchId, chunkIndex, pending);

  // git add the staging files first. The paths are repo-relative (as
  // returned by `path.relative(dataRepoRoot, absPath)` upstream).
  // gitAdd uses the `--` separator internally; we don't need to add it.
  await gitAdd(
    opts.dataRepoRoot,
    pending.map((e) => e.relPath),
  );

  // P4 review patch: detect the empty-commit retry trap. If a prior
  // attempt staged the files but failed before committing, `gitAdd`
  // above is a no-op AND `git commit` will fail with "nothing to
  // commit" — leaving the buffer stuck forever. Check `git diff
  // --cached --name-only` and treat zero-staged as "files were
  // already committed by a previous run; drain the buffer and warn."
  // Story 25.2: look only at THIS flush's paths — another writer's staged
  // files must not make an empty flush look non-empty.
  const pendingPaths = pending.map((e) => e.relPath);
  const stagedOutput = await git(opts.dataRepoRoot, [
    'diff', '--cached', '--name-only', '--', ...pendingPaths,
  ]);
  if (stagedOutput.trim().length === 0) {
    // Files were staged but already committed (or never made it to
    // the index due to some prior intervention). Drain the buffer
    // so subsequent flushes can proceed. Surface via onFlush as a
    // null-sha info so observability can spot the recovery.
    opts.buffer.drainEntries(batchId, pending);
    return null;
  }

  // git commit. We can't use the canonical `formatCommitMessage` helper
  // here because chunk commits have a different trailer schema (no
  // single request_id; many).
  const args = ['commit', '-m', message];
  if (opts.identity) {
    args.unshift('-c', `user.name=${opts.identity.name}`, '-c', `user.email=${opts.identity.email}`);
  }
  // Story 25.2: commit only this flush's paths.
  args.push('--', ...pendingPaths);
  await git(opts.dataRepoRoot, args);
  // P6 review patch: trim trailing newline from git rev-parse output.
  const commitSha = (await git(opts.dataRepoRoot, ['rev-parse', 'HEAD'])).trim();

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
    request_ids: pending.map((e) => e.requestId),
  };
  if (opts.onFlush) {
    try {
      opts.onFlush(info);
    } catch {
      // Observability callback errors must not roll back the commit.
    }
  }
  return info;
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
