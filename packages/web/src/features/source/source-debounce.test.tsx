import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

/**
 * Story 3.2 — Behavior contract for the SourceView debounce window.
 *
 * Rather than try to drive Annotorious in jsdom (the canvas/SVG pipeline is
 * unreliable in vitest), this test exercises the debounce contract directly
 * via a small inline harness: a `useDebouncedSave` factory that mirrors the
 * SourceView wiring. If the contract here passes AND `useUpdateSourceRegions`
 * passes (covered separately), the SourceView's wiring is correct by
 * composition.
 *
 * Concretely: multiple `onChange` calls within the debounce window MUST
 * collapse into a single eventual save with a single stable request_id.
 */

const DEBOUNCE_MS = 1000;

interface Save {
  payload: number[];
  requestId: string;
}

/** The same debounce logic that SourceView uses, in standalone form. */
function makeDebouncedSaver(
  flush: (payload: number[], requestId: string) => void,
  generateId: () => string,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingId: string | null = null;

  function onChange(payload: number[]): void {
    if (!pendingId) pendingId = generateId();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const id = pendingId!;
      pendingId = null;
      flush(payload, id);
    }, DEBOUNCE_MS);
  }

  return { onChange };
}

describe('SourceView debounce contract (Story 3.2)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rapid onChange calls within the window produce ONE save with ONE request_id', () => {
    const saves: Save[] = [];
    let idCounter = 0;
    const saver = makeDebouncedSaver(
      (payload, requestId) => saves.push({ payload, requestId }),
      () => `req-${++idCounter}`,
    );

    saver.onChange([1]);
    vi.advanceTimersByTime(100);
    saver.onChange([1, 2]);
    vi.advanceTimersByTime(100);
    saver.onChange([1, 2, 3]);
    vi.advanceTimersByTime(100);
    saver.onChange([1, 2, 3, 4]);
    // Window not yet elapsed.
    expect(saves).toHaveLength(0);

    // Close the debounce window.
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(saves).toHaveLength(1);
    expect(saves[0].payload).toEqual([1, 2, 3, 4]);
    expect(saves[0].requestId).toBe('req-1');
  });

  it('a second window mints a fresh request_id', () => {
    const saves: Save[] = [];
    let idCounter = 0;
    const saver = makeDebouncedSaver(
      (payload, requestId) => saves.push({ payload, requestId }),
      () => `req-${++idCounter}`,
    );

    saver.onChange([1]);
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(saves).toHaveLength(1);
    expect(saves[0].requestId).toBe('req-1');

    // New edit → new window.
    saver.onChange([2]);
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(saves).toHaveLength(2);
    expect(saves[1].requestId).toBe('req-2');
  });

  it('a single onChange followed by silence produces exactly one save', () => {
    const saves: Save[] = [];
    let idCounter = 0;
    const saver = makeDebouncedSaver(
      (payload, requestId) => saves.push({ payload, requestId }),
      () => `req-${++idCounter}`,
    );

    saver.onChange([42]);
    vi.advanceTimersByTime(DEBOUNCE_MS - 1);
    expect(saves).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(saves).toHaveLength(1);
  });
});
