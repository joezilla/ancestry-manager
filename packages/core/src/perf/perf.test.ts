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

  it('fingerprints SQL text: collapses whitespace, replaces literals', () => {
    expect(sqlFingerprint('  SELECT *\n   FROM entities\tWHERE id = ?  ')).toBe(
      'SELECT * FROM entities WHERE id = ?',
    );
    expect(sqlFingerprint("SELECT * FROM t WHERE name = 'Reppot, Otto' AND n = 42 LIMIT 300 OFFSET 0")).toBe(
      'SELECT * FROM t WHERE name = ? AND n = ? LIMIT ? OFFSET ?',
    );
    expect(sqlFingerprint("SELECT 'it''s' FROM fts5_table")).toBe('SELECT ? FROM fts5_table');
  });

  it('keeps long statements with a shared prefix apart with a short hash', () => {
    const prefix = `SELECT ${'col_a, '.repeat(20)}`;
    const a = sqlFingerprint(`${prefix} x FROM t WHERE type = ?`);
    const b = sqlFingerprint(`${prefix} x FROM t WHERE tag = ?`);
    expect(a).not.toBe(b);
    expect(a).toMatch(/…#[0-9a-f]{8}$/);
    expect(a.length).toBeLessThanOrEqual(111);
    expect(sqlFingerprint(`${prefix} x FROM t WHERE type = ?`)).toBe(a);
  });
});
