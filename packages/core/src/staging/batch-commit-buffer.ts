/**
 * Story 7.2 — per-batch in-memory buffer of pending staging files awaiting
 * a chunked git commit.
 *
 * The buffer is owned by `ServerContext` (one instance per server process)
 * and consulted by the `stage()` path when `flushStrategy = 'batched'`.
 *
 * Lifecycle for a single batch:
 *   1. Server boots → buffer is empty.
 *   2. AI peer calls `start_batch` → an entry implicitly appears the first
 *      time a stage references the batch_id.
 *   3. Each stage calls `appendPending(batchId, ...)` → buffer grows.
 *      Returns `{ shouldFlush: pending.length >= chunkSize }`.
 *   4. Caller invokes `flushBatchCommits(...)` when `shouldFlush` is true
 *      OR on `end_batch` OR on server shutdown.
 *   5. After successful flush, caller invokes `clearPending(batchId)`.
 *   6. `end_batch` after the final flush invokes `removeBatch(batchId)` to
 *      drop the chunk-index counter (otherwise it leaks across restarts —
 *      but since the buffer is in-memory, a restart drops everything
 *      anyway; removeBatch is cleanliness).
 *
 * Concurrency:
 *   Node single-threaded. Appends are synchronous (no awaits). The flush
 *   primitive (`flushBatchCommits`) takes a separate async mutex to
 *   serialize git operations per-batch.
 */

export interface PendingStagingEntry {
  relPath: string;
  requestId: string;
  operation: string;
  /**
   * Story 27.3 — the git identity of whoever staged this write (auth mode).
   * A flush commits each run of entries with the same identity separately, so
   * every write is authored by the person (or agent's user) who made it.
   * Absent: the flush's own identity (the configured one).
   */
  identity?: { name: string; email: string; viaToken?: string };
}

export interface BatchCommitBufferOptions {
  /** Threshold beyond which `appendPending` returns `shouldFlush=true`. */
  chunkSize?: number;
}

export interface AppendResult {
  shouldFlush: boolean;
  pendingCount: number;
}

export class BatchCommitBuffer {
  private readonly chunkSize: number;
  private readonly pending = new Map<string, PendingStagingEntry[]>();
  // chunk_index counter is monotonic across a single batch's lifetime.
  // Bumped each time we hand a chunk to `flushBatchCommits`; the
  // commit-message builder reads `nextChunkIndex(batchId)` to get the
  // value for the in-flight chunk.
  private readonly chunkCounters = new Map<string, number>();

  constructor(opts: BatchCommitBufferOptions = {}) {
    this.chunkSize = opts.chunkSize ?? 10;
  }

  /**
   * Append a staging file to the per-batch buffer. Returns `{ shouldFlush:
   * true }` when the pending count meets/exceeds the chunk threshold —
   * caller's signal to invoke `flushBatchCommits`.
   *
   * Idempotency on `request_id`: if an entry with the same `requestId`
   * already exists, the second append is a no-op (returns the current
   * shouldFlush state). Prevents double-buffering on replay.
   */
  appendPending(
    batchId: string,
    entry: PendingStagingEntry,
  ): AppendResult {
    let bucket = this.pending.get(batchId);
    if (!bucket) {
      bucket = [];
      this.pending.set(batchId, bucket);
    }
    if (bucket.some((e) => e.requestId === entry.requestId)) {
      // Replay-safe: already buffered. Don't double-append.
      return { shouldFlush: bucket.length >= this.chunkSize, pendingCount: bucket.length };
    }
    bucket.push(entry);
    return { shouldFlush: bucket.length >= this.chunkSize, pendingCount: bucket.length };
  }

  /** Snapshot the current pending entries (immutable view). */
  pendingFor(batchId: string): readonly PendingStagingEntry[] {
    const bucket = this.pending.get(batchId);
    if (!bucket) return [];
    // Return a defensive shallow copy so the caller can't mutate our state.
    return bucket.slice();
  }

  /**
   * Empty the buffer for this batch — call after a successful flush.
   * P1 review patch: DEPRECATED — use `drainEntries(batchId, drained)`
   * instead. `clearPending` wipes the entire bucket, including entries
   * appended after the flush's snapshot was taken (the
   * concurrent-append-during-flush data-loss path). Retained only for
   * end_batch's final teardown after all drains complete.
   */
  clearPending(batchId: string): void {
    this.pending.delete(batchId);
  }

  /**
   * P1 review patch: remove the entries that were just drained by a
   * flush, leaving any entries appended after the snapshot intact.
   * Identified by `request_id` equality. The drained snapshot is the
   * `pendingFor(batchId)` result captured at the top of `doFlush`.
   *
   * If the bucket ends up empty after removal, the Map entry is
   * deleted (canonical "no pending state" representation).
   */
  drainEntries(batchId: string, drained: readonly PendingStagingEntry[]): void {
    const bucket = this.pending.get(batchId);
    if (!bucket) return;
    if (drained.length === 0) return;
    const drainedIds = new Set(drained.map((e) => e.requestId));
    const remaining = bucket.filter((e) => !drainedIds.has(e.requestId));
    if (remaining.length === 0) {
      this.pending.delete(batchId);
    } else {
      this.pending.set(batchId, remaining);
    }
  }

  /** Drop all state for this batch (pending + chunk counter). */
  removeBatch(batchId: string): void {
    this.pending.delete(batchId);
    this.chunkCounters.delete(batchId);
  }

  /**
   * P7 review patch — split into peek + commit. The previous single
   * `nextChunkIndex` bumped the counter BEFORE the git commit had a
   * chance to succeed; a failed flush left a counter hole.
   *
   * `peekNextChunkIndex` returns what the NEXT successful chunk's
   * index will be, without mutating state. `commitChunkIndex` MUST be
   * called after the git commit succeeds — it bumps the counter so
   * subsequent peeks return the next value. Retry semantics: if the
   * commit fails, the caller does NOT call `commitChunkIndex`, and the
   * next attempt re-uses the same index.
   */
  peekNextChunkIndex(batchId: string): number {
    return (this.chunkCounters.get(batchId) ?? 0) + 1;
  }

  /** P7 review patch — commit the index after a successful flush. */
  commitChunkIndex(batchId: string): number {
    const next = this.peekNextChunkIndex(batchId);
    this.chunkCounters.set(batchId, next);
    return next;
  }

  /**
   * @deprecated P7 review patch — use peekNextChunkIndex + commitChunkIndex.
   * Retained so existing callers continue to compile while the
   * migration lands.
   */
  nextChunkIndex(batchId: string): number {
    return this.commitChunkIndex(batchId);
  }

  /** All batches with at least one pending entry. Useful for shutdown drain. */
  batchesWithPending(): string[] {
    const out: string[] = [];
    for (const [batchId, bucket] of this.pending) {
      if (bucket.length > 0) out.push(batchId);
    }
    return out;
  }

  /** Test/observability — total pending count across all batches. */
  totalPendingCount(): number {
    let n = 0;
    for (const bucket of this.pending.values()) n += bucket.length;
    return n;
  }

  /** The configured chunk size — exposed for the auto-flush trigger. */
  getChunkSize(): number {
    return this.chunkSize;
  }
}
