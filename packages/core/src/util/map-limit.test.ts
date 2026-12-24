import { describe, expect, it } from 'vitest';
import { mapLimit } from './map-limit.js';

describe('mapLimit (Story 25.3)', () => {
  it('keeps result order and never exceeds the limit', async () => {
    let running = 0;
    let max = 0;
    const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
      running += 1;
      max = Math.max(max, running);
      await new Promise((r) => setTimeout(r, n * 3));
      running -= 1;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(max).toBe(2);
  });

  it('handles an empty list and propagates errors', async () => {
    expect(await mapLimit([], 4, async () => 1)).toEqual([]);
    await expect(mapLimit([1, 2], 2, async (n) => { if (n === 2) throw new Error('boom'); return n; })).rejects.toThrow('boom');
  });

  it('after a failure starts no new items and settles in-flight ones before rejecting', async () => {
    const started: number[] = [];
    const finished: number[] = [];
    const run = mapLimit([1, 2, 3, 4, 5, 6, 7, 8], 3, async (n) => {
      started.push(n);
      if (n === 2) throw new Error('fail-2');
      await new Promise((r) => setTimeout(r, 20));
      finished.push(n);
      return n;
    });
    await expect(run).rejects.toThrow('fail-2');
    // 1 and 3 were in flight when 2 failed: they finished before the rejection.
    expect(finished.sort()).toEqual([1, 3]);
    // Nothing after the failure was started (4 may not start once 2 failed).
    expect(started.every((n) => n <= 3)).toBe(true);
  });
});
