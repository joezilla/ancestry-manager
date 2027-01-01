import { describe, expect, it, beforeEach, vi } from 'vitest';
import { MAX_SELECTION, useReviewQueueSelectionStore } from './use-review-queue-selection-store';

describe('useReviewQueueSelectionStore', () => {
  beforeEach(() => {
    useReviewQueueSelectionStore.getState().clear();
  });

  it('toggle adds an id when absent and removes when present', () => {
    const s = useReviewQueueSelectionStore.getState();
    s.toggle('a');
    expect(useReviewQueueSelectionStore.getState().selectedIds.has('a')).toBe(true);
    s.toggle('a');
    expect(useReviewQueueSelectionStore.getState().selectedIds.has('a')).toBe(false);
  });

  it('setMany(ids, true) adds all; setMany(ids, false) removes all', () => {
    const s = useReviewQueueSelectionStore.getState();
    s.setMany(['a', 'b', 'c'], true);
    expect(useReviewQueueSelectionStore.getState().selectedIds.size).toBe(3);
    s.setMany(['b'], false);
    const after = useReviewQueueSelectionStore.getState().selectedIds;
    expect(after.size).toBe(2);
    expect(after.has('a')).toBe(true);
    expect(after.has('b')).toBe(false);
    expect(after.has('c')).toBe(true);
  });

  it('clear resets selection and the selectAllFetched flag', () => {
    const s = useReviewQueueSelectionStore.getState();
    s.setMany(['a', 'b'], true);
    s.markSelectAllFetched(true);
    s.clear();
    const after = useReviewQueueSelectionStore.getState();
    expect(after.selectedIds.size).toBe(0);
    expect(after.selectAllFetched).toBe(false);
  });

  it('markSelectAllFetched flips the flag', () => {
    useReviewQueueSelectionStore.getState().markSelectAllFetched(true);
    expect(useReviewQueueSelectionStore.getState().selectAllFetched).toBe(true);
    useReviewQueueSelectionStore.getState().markSelectAllFetched(false);
    expect(useReviewQueueSelectionStore.getState().selectAllFetched).toBe(false);
  });

  it('toggle on an individual id clears selectAllFetched (selection no longer represents the full filter)', () => {
    const s = useReviewQueueSelectionStore.getState();
    s.setMany(['a', 'b', 'c'], true);
    s.markSelectAllFetched(true);
    s.toggle('a');
    expect(useReviewQueueSelectionStore.getState().selectAllFetched).toBe(false);
  });

  it('selection survives between getState() calls (module-scoped)', () => {
    useReviewQueueSelectionStore.getState().setMany(['x', 'y'], true);
    // Imagine another component getState() — the store is module-scoped.
    const sameStore = useReviewQueueSelectionStore.getState();
    expect(sameStore.selectedIds.size).toBe(2);
  });
});

/** Story 35.9 — the selection cap prints no staged-write id. */
describe('selection cap warning', () => {
  it('never names the id it refused', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = useReviewQueueSelectionStore.getState();
    s.clear();
    s.setMany(Array.from({ length: MAX_SELECTION }, (_, i) => `01HX73REQ${String(i).padStart(17, '0')}`), true);
    useReviewQueueSelectionStore.getState().toggle('01HX73REQREFUSED0000000000X');
    expect(useReviewQueueSelectionStore.getState().selectedIds.has('01HX73REQREFUSED0000000000X')).toBe(false);
    for (const call of warn.mock.calls) expect(String(call[0])).not.toContain('01HX73REQREFUSED0000000000X');
    warn.mockRestore();
    s.clear();
  });
});
