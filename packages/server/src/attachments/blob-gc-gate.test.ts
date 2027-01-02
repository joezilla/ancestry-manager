import { describe, expect, it, vi } from 'vitest';
import { BlobGcGate, BlobGcGateTimeoutError } from './blob-gc-gate.js';

/** Story 26.4b review — the upload/GC gate: writer preference and the bounded exclusive wait. */
describe('BlobGcGate', () => {
  it('exclusive waits for readers; new readers queue behind a waiting writer', async () => {
    const g = new BlobGcGate();
    const order: string[] = [];
    let releaseReader!: () => void;
    const reader = g.shared(() => new Promise<void>((r) => (releaseReader = r)).then(() => order.push('reader1')));
    const writer = g.exclusive(async () => {
      order.push('writer');
    });
    const reader2 = g.shared(async () => {
      order.push('reader2');
    });
    // Story 35.15 — the writer is queued behind the reader (was: a 10 ms sleep).
    await vi.waitFor(() => expect(g.state.writersWaiting).toBe(1));
    expect(order).toEqual([]);
    releaseReader();
    await Promise.all([reader, writer, reader2]);
    expect(order).toEqual(['reader1', 'writer', 'reader2']);
  });

  it('a bounded exclusive wait gives up (nothing run) and lets the queued readers go', async () => {
    const g = new BlobGcGate();
    let releaseReader!: () => void;
    const reader = g.shared(() => new Promise<void>((r) => (releaseReader = r)));
    let ran = false;
    const writer = g.exclusive(
      async () => {
        ran = true;
      },
      { timeoutMs: 30 },
    );
    let reader2Ran = false;
    const reader2 = g.shared(async () => {
      reader2Ran = true;
    });
    await expect(writer).rejects.toBeInstanceOf(BlobGcGateTimeoutError);
    expect(ran).toBe(false);
    await reader2;
    expect(reader2Ran).toBe(true);
    expect(g.state).toMatchObject({ writersWaiting: 0, writer: false });
    releaseReader();
    await reader;
  });

  it('a throwing section releases the gate', async () => {
    const g = new BlobGcGate();
    await expect(g.shared(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(g.exclusive(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(g.state).toEqual({ readers: 0, writer: false, writersWaiting: 0 });
  });
});
