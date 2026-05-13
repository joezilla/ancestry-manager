import { describe, expect, it } from 'vitest';
import { BatchCommitBuffer } from './batch-commit-buffer.js';

/**
 * Story 7.2 — BatchCommitBuffer unit tests.
 */

const ENTRY = (i: number) => ({
  relPath: `staging/2026-05-13/req-${i}.md`,
  requestId: `01HX72REQ00000000000000${String(i).padStart(3, '0')}`.slice(0, 26),
  operation: 'create_source',
});

const BATCH = '01HX72BATCH000000000000001';
const BATCH_B = '01HX72BATCH000000000000002';

describe('BatchCommitBuffer', () => {
  it('appendPending grows the buffer; shouldFlush only at chunkSize threshold', () => {
    const buf = new BatchCommitBuffer({ chunkSize: 3 });
    expect(buf.appendPending(BATCH, ENTRY(1))).toEqual({ shouldFlush: false, pendingCount: 1 });
    expect(buf.appendPending(BATCH, ENTRY(2))).toEqual({ shouldFlush: false, pendingCount: 2 });
    expect(buf.appendPending(BATCH, ENTRY(3))).toEqual({ shouldFlush: true, pendingCount: 3 });
    // 4th still flips shouldFlush (caller hasn't drained yet).
    expect(buf.appendPending(BATCH, ENTRY(4))).toEqual({ shouldFlush: true, pendingCount: 4 });
  });

  it('default chunk size is 10', () => {
    const buf = new BatchCommitBuffer();
    expect(buf.getChunkSize()).toBe(10);
    for (let i = 1; i <= 9; i += 1) {
      expect(buf.appendPending(BATCH, ENTRY(i)).shouldFlush).toBe(false);
    }
    expect(buf.appendPending(BATCH, ENTRY(10)).shouldFlush).toBe(true);
  });

  it('pendingFor returns a defensive copy — caller mutation does not affect internal state', () => {
    const buf = new BatchCommitBuffer();
    buf.appendPending(BATCH, ENTRY(1));
    const snap = buf.pendingFor(BATCH);
    expect(snap).toHaveLength(1);
    // The returned readonly array is a copy; reaching in won't mutate.
    expect(Object.isFrozen(snap)).toBe(false); // readonly is a TS-level marker
    // Sanity check: re-fetching returns a separate array instance.
    expect(buf.pendingFor(BATCH)).not.toBe(snap);
    // But equal content.
    expect(buf.pendingFor(BATCH)).toEqual(snap);
  });

  it('clearPending empties the buffer for ONE batch only', () => {
    const buf = new BatchCommitBuffer();
    buf.appendPending(BATCH, ENTRY(1));
    buf.appendPending(BATCH_B, ENTRY(2));
    buf.clearPending(BATCH);
    expect(buf.pendingFor(BATCH)).toEqual([]);
    expect(buf.pendingFor(BATCH_B)).toHaveLength(1);
  });

  it('nextChunkIndex is monotonic per-batch and starts at 1', () => {
    const buf = new BatchCommitBuffer();
    expect(buf.nextChunkIndex(BATCH)).toBe(1);
    expect(buf.nextChunkIndex(BATCH)).toBe(2);
    expect(buf.nextChunkIndex(BATCH)).toBe(3);
    // Independent batches have independent counters.
    expect(buf.nextChunkIndex(BATCH_B)).toBe(1);
  });

  it('removeBatch drops both pending entries and the chunk counter', () => {
    const buf = new BatchCommitBuffer();
    buf.appendPending(BATCH, ENTRY(1));
    buf.nextChunkIndex(BATCH);
    buf.nextChunkIndex(BATCH); // counter at 2
    buf.removeBatch(BATCH);
    expect(buf.pendingFor(BATCH)).toEqual([]);
    // Counter reset — next call starts at 1 again.
    expect(buf.nextChunkIndex(BATCH)).toBe(1);
  });

  it('appendPending dedups on requestId — replay does not double-buffer', () => {
    const buf = new BatchCommitBuffer({ chunkSize: 10 });
    const entry = ENTRY(1);
    buf.appendPending(BATCH, entry);
    // Same request_id second time — no-op.
    const result = buf.appendPending(BATCH, entry);
    expect(result.pendingCount).toBe(1);
    expect(buf.pendingFor(BATCH)).toHaveLength(1);
  });

  it('batchesWithPending returns ids that have non-empty buckets only', () => {
    const buf = new BatchCommitBuffer();
    buf.appendPending(BATCH, ENTRY(1));
    buf.appendPending(BATCH_B, ENTRY(2));
    buf.clearPending(BATCH);
    expect(buf.batchesWithPending()).toEqual([BATCH_B]);
  });

  it('totalPendingCount sums across all batches', () => {
    const buf = new BatchCommitBuffer();
    buf.appendPending(BATCH, ENTRY(1));
    buf.appendPending(BATCH, ENTRY(2));
    buf.appendPending(BATCH_B, ENTRY(3));
    expect(buf.totalPendingCount()).toBe(3);
  });
});
