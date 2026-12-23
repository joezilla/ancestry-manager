import { afterEach, describe, expect, it } from 'vitest';
import {
  countEvent,
  onPerf,
  perfEnabled,
  recordSpan,
  setPerfEnabledForTests,
  sqlFingerprint,
  timeSpan,
  timeSpanSync,
  type PerfEvent,
} from './index.js';

describe('perf module (Story 25.1)', () => {
  afterEach(() => {
    setPerfEnabledForTests(undefined);
  });

  it('is off unless ANCESTRY_PERF=1, and emits nothing when off', async () => {
    setPerfEnabledForTests(false);
    const events: PerfEvent[] = [];
    const off = onPerf((e) => events.push(e));
    expect(perfEnabled()).toBe(false);
    expect(await timeSpan('a', async () => 7)).toBe(7);
    expect(timeSpanSync('b', () => 8)).toBe(8);
    countEvent('c');
    recordSpan('d', 3);
    off();
    expect(events).toEqual([]);
  });

  it('reads ANCESTRY_PERF from the environment', () => {
    const prev = process.env.ANCESTRY_PERF;
    process.env.ANCESTRY_PERF = '1';
    setPerfEnabledForTests(undefined);
    expect(perfEnabled()).toBe(true);
    process.env.ANCESTRY_PERF = prev ?? '';
    if (prev === undefined) delete process.env.ANCESTRY_PERF;
  });

  it('emits spans for async and sync work, with labels, and on error', async () => {
    setPerfEnabledForTests(true);
    const events: PerfEvent[] = [];
    const off = onPerf((e) => events.push(e));
    await timeSpan('async.ok', async () => 1, { k: 'v' });
    timeSpanSync('sync.ok', () => 2);
    await expect(
      timeSpan('async.fail', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(() =>
      timeSpanSync('sync.fail', () => {
        throw new Error('bang');
      }),
    ).toThrow('bang');
    off();
    const names = events.map((e) => (e.kind === 'sql' ? e.fingerprint : e.name));
    expect(names).toEqual(['async.ok', 'sync.ok', 'async.fail', 'sync.fail']);
    const first = events[0];
    expect(first?.kind).toBe('span');
    if (first?.kind === 'span') {
      expect(first.labels).toEqual({ k: 'v' });
      expect(first.duration_ms).toBeGreaterThanOrEqual(0);
    }
  });

  it('counts events with labels and n', () => {
    setPerfEnabledForTests(true);
    const events: PerfEvent[] = [];
    const off = onPerf((e) => events.push(e));
    countEvent('tx.rollback_reset', { reason: 'index' });
    countEvent('live.changed_events', undefined, 3);
    off();
    expect(events).toEqual([
      { kind: 'count', name: 'tx.rollback_reset', n: 1, labels: { reason: 'index' } },
      { kind: 'count', name: 'live.changed_events', n: 3 },
    ]);
  });

  it('isolates a throwing listener from the measured code and other listeners', async () => {
    setPerfEnabledForTests(true);
    const seen: string[] = [];
    const off1 = onPerf(() => {
      throw new Error('listener broke');
    });
    const off2 = onPerf((e) => seen.push(e.kind));
    expect(await timeSpan('x', async () => 'ok')).toBe('ok');
    off1();
    off2();
    expect(seen).toEqual(['span']);
  });

  it('fingerprints SQL text: collapses whitespace and caps at 80 chars', () => {
    expect(sqlFingerprint('  SELECT *\n   FROM entities\tWHERE id = ?  ')).toBe(
      'SELECT * FROM entities WHERE id = ?',
    );
    const long = `SELECT ${'a, '.repeat(60)}b FROM t`;
    expect(sqlFingerprint(long)).toHaveLength(80);
  });
});
