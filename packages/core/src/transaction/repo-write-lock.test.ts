import { afterEach, describe, expect, it } from 'vitest';
import { onPerf, setPerfEnabledForTests, type PerfEvent } from '../perf/index.js';
import {
  RepoBusyError,
  isRepoWriteLocked,
  repoWriteLockWaiters,
  runOutsideWriteLock,
  whenRepoIdle,
  withRepoWriteLock,
} from './repo-write-lock.js';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('withRepoWriteLock (Story 25.2)', () => {
  afterEach(() => {
    setPerfEnabledForTests(undefined);
  });

  it('runs writers one at a time, in arrival order', async () => {
    const log: string[] = [];
    let running = 0;
    let maxRunning = 0;
    const writer = (name: string, ms: number) =>
      withRepoWriteLock('/repo-a', name, async () => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        log.push(`start ${name}`);
        await sleep(ms);
        log.push(`end ${name}`);
        running -= 1;
      });
    await Promise.all([writer('w1', 15), writer('w2', 1), writer('w3', 5), writer('w4', 1), writer('w5', 1)]);
    expect(maxRunning).toBe(1);
    expect(log.filter((l) => l.startsWith('start'))).toEqual(['start w1', 'start w2', 'start w3', 'start w4', 'start w5']);
    expect(isRepoWriteLocked('/repo-a')).toBe(false);
  });

  it('is re-entrant within the same async context', async () => {
    const result = await withRepoWriteLock('/repo-b', 'outer', async () =>
      withRepoWriteLock('/repo-b', 'inner', async () => withRepoWriteLock('/repo-b', 'innermost', () => 42)),
    );
    expect(result).toBe(42);
  });

  it('releases the lock when the writer throws', async () => {
    await expect(
      withRepoWriteLock('/repo-c', 'boom', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(withRepoWriteLock('/repo-c', 'next', () => 'ok')).resolves.toBe('ok');
  });

  it('times out a waiter with RepoBusyError, and the next waiter still runs', async () => {
    const order: string[] = [];
    const holder = withRepoWriteLock('/repo-d', 'holder', async () => {
      await sleep(60);
      order.push('holder');
    });
    const impatient = withRepoWriteLock('/repo-d', 'impatient', () => order.push('impatient'), { timeoutMs: 10 });
    const patient = withRepoWriteLock('/repo-d', 'patient', () => order.push('patient'), { timeoutMs: 5000 });
    const err = await impatient.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RepoBusyError);
    expect((err as RepoBusyError).label).toBe('impatient');
    expect((err as RepoBusyError).waitedMs).toBeGreaterThanOrEqual(5);
    await Promise.all([holder, patient]);
    expect(order).toEqual(['holder', 'patient']);
  });

  it('does not block a different repo', async () => {
    const order: string[] = [];
    const slow = withRepoWriteLock('/repo-e', 'slow', async () => {
      await sleep(40);
      order.push('e');
    });
    const other = withRepoWriteLock('/repo-f', 'fast', () => order.push('f'));
    await Promise.all([slow, other]);
    expect(order).toEqual(['f', 'e']);
  });

  it('work started inside the lock that outlives it does not skip the lock afterwards', async () => {
    const order: string[] = [];
    let detached: Promise<unknown> = Promise.resolve();
    await withRepoWriteLock('/repo-i', 'outer', async () => {
      // A queue step registered inside the lock, run after it was released.
      detached = sleep(30).then(() =>
        withRepoWriteLock('/repo-i', 'detached', () => {
          order.push('detached');
        }),
      );
    });
    // Another writer takes the lock before the detached step runs.
    const other = withRepoWriteLock('/repo-i', 'other', async () => {
      await sleep(80);
      order.push('other');
    });
    await Promise.all([detached, other]);
    expect(order).toEqual(['other', 'detached']);
  });

  it('runOutsideWriteLock starts work that never inherits the lock', async () => {
    const order: string[] = [];
    let inner: Promise<unknown> = Promise.resolve();
    const outer = withRepoWriteLock('/repo-j', 'outer', async () => {
      inner = runOutsideWriteLock(() => withRepoWriteLock('/repo-j', 'inner', () => order.push('inner')));
      await sleep(40);
      order.push('outer');
    });
    await Promise.all([outer, inner]);
    expect(order).toEqual(['outer', 'inner']);
  });

  it('clamps an oversized timeout instead of firing at once', async () => {
    const holder = withRepoWriteLock('/repo-k', 'holder', () => sleep(30));
    await expect(withRepoWriteLock('/repo-k', 'w', () => 'ok', { timeoutMs: 1e12 })).resolves.toBe('ok');
    await holder;
  });

  it('whenRepoIdle resolves once the queue drains', async () => {
    let done = false;
    const w = withRepoWriteLock('/repo-g', 'w', async () => {
      await sleep(20);
      done = true;
    });
    await whenRepoIdle('/repo-g');
    expect(done).toBe(true);
    await w;
    await expect(whenRepoIdle('/repo-g')).resolves.toBeUndefined();
  });

  it('records wait and held spans and a timeout counter in perf mode', async () => {
    setPerfEnabledForTests(true);
    const events: PerfEvent[] = [];
    const off = onPerf((e) => events.push(e));
    const holder = withRepoWriteLock('/repo-h', 'tx', () => sleep(30));
    await withRepoWriteLock('/repo-h', 'flush', () => undefined, { timeoutMs: 5 }).catch(() => undefined);
    await holder;
    off();
    const names = events.map((e) => (e.kind === 'sql' ? e.fingerprint : e.name));
    expect(names).toContain('write_lock.wait');
    expect(names).toContain('write_lock.held');
    expect(events.some((e) => e.kind === 'count' && e.name === 'write_lock.timeout' && e.labels?.label === 'flush')).toBe(true);
  });

  it('Story 35.15: repoWriteLockWaiters counts the queued writers, not the holder', async () => {
    expect(repoWriteLockWaiters('/repo-w')).toBe(0);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const holder = withRepoWriteLock('/repo-w', 'holder', () => held);
    expect(repoWriteLockWaiters('/repo-w')).toBe(0);
    const a = withRepoWriteLock('/repo-w', 'a', () => undefined);
    const b = withRepoWriteLock('/repo-w', 'b', () => undefined);
    expect(repoWriteLockWaiters('/repo-w')).toBe(2);
    release();
    await Promise.all([holder, a, b]);
    expect(repoWriteLockWaiters('/repo-w')).toBe(0);
  });
});
