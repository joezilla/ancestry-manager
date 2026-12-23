import { afterEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import { Writable } from 'node:stream';
import { countEvent, recordSpan, setPerfEnabledForTests } from '@ancestry-manager/core';
import { DurationHistogram, PerfAggregator, counterKey } from './aggregator.js';

function captureLogger(): { logger: pino.Logger; lines: Array<Record<string, unknown>> } {
  const lines: Array<Record<string, unknown>> = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      for (const l of chunk.toString().split('\n').filter(Boolean)) lines.push(JSON.parse(l) as Record<string, unknown>);
      cb();
    },
  });
  return { logger: pino({ level: 'info' }, stream), lines };
}

describe('DurationHistogram (Story 25.1)', () => {
  it('computes percentiles within bucket resolution and stays bounded', () => {
    const h = new DurationHistogram();
    for (let i = 1; i <= 1000; i++) h.record(i); // 1..1000 ms
    expect(h.count).toBe(1000);
    expect(h.maxMs).toBe(1000);
    const p50 = h.percentile(50);
    const p99 = h.percentile(99);
    expect(p50).toBeGreaterThanOrEqual(500);
    expect(p50).toBeLessThanOrEqual(500 * 1.1);
    expect(p99).toBeGreaterThanOrEqual(990);
    expect(p99).toBeLessThanOrEqual(1000);
    // A million more samples over a wide range add only a bounded number of buckets.
    for (let i = 0; i < 100_000; i++) h.record(Math.random() * 60_000);
    expect(h.bucketCount).toBeLessThan(250);
  });

  it('handles zero and empty histograms', () => {
    const h = new DurationHistogram();
    expect(h.summary()).toEqual({ count: 0, total_ms: 0, p50_ms: 0, p95_ms: 0, p99_ms: 0, max_ms: 0 });
    h.record(0);
    expect(h.percentile(99)).toBe(0);
  });
});

describe('PerfAggregator (Story 25.1)', () => {
  let agg: PerfAggregator | null = null;
  afterEach(() => {
    agg?.stop();
    agg = null;
    setPerfEnabledForTests(undefined);
  });

  it('keys counters with sorted labels', () => {
    expect(counterKey('tx.rollback_reset', { reason: 'index' })).toBe('tx.rollback_reset{reason=index}');
    expect(counterKey('x', { b: '2', a: '1' })).toBe('x{a=1,b=2}');
    expect(counterKey('x')).toBe('x');
  });

  it('aggregates core events, logs slow SQL, and resets', () => {
    setPerfEnabledForTests(true);
    const { logger, lines } = captureLogger();
    agg = new PerfAggregator({ logger, slowSqlMs: 20, intervalMs: 60_000 });
    agg.start();
    recordSpan('tx.git', 120);
    recordSpan('tx.git', 80);
    countEvent('tx.rollback_reset', { reason: 'git' });
    countEvent('live.changed_events', undefined, 3);
    agg.handle({ kind: 'sql', fingerprint: 'SELECT 1', duration_ms: 25, rows: 4 });
    agg.handle({ kind: 'sql', fingerprint: 'SELECT 1', duration_ms: 1 });
    const snap = agg.snapshot();
    expect(snap.spans['tx.git']).toMatchObject({ count: 2, total_ms: 200, max_ms: 120 });
    expect(snap.counters).toEqual({ 'live.changed_events': 3, 'tx.rollback_reset{reason=git}': 1 });
    expect(snap.sql['SELECT 1']).toMatchObject({ count: 2, total_rows: 4 });
    expect(snap.loop.delay_ms).toHaveProperty('p99');
    // Loop delay excludes the 10 ms sampling interval, so it is never negative.
    expect(snap.loop.delay_ms.p50).toBeGreaterThanOrEqual(0);
    expect(typeof snap.since).toBe('string');
    const slow = lines.filter((l) => l.msg === 'perf_slow_sql');
    expect(slow).toHaveLength(1);
    expect(slow[0]).toMatchObject({ fingerprint: 'SELECT 1', duration_ms: 25, rows: 4 });

    agg.reset();
    const after = agg.snapshot();
    expect(after.spans).toEqual({});
    expect(after.counters).toEqual({});
    expect(after.sql).toEqual({});
  });

  it('counts invalid durations instead of recording them', () => {
    setPerfEnabledForTests(true);
    const { logger } = captureLogger();
    agg = new PerfAggregator({ logger });
    agg.handle({ kind: 'span', name: 'x', duration_ms: Number.NaN });
    agg.handle({ kind: 'span', name: 'x', duration_ms: -5 });
    agg.handle({ kind: 'sql', fingerprint: 'SELECT 1', duration_ms: Number.POSITIVE_INFINITY });
    agg.recordSpan('x', 4);
    const snap = agg.snapshot();
    expect(snap.counters['perf.invalid_duration']).toBe(3);
    expect(snap.spans.x?.count).toBe(1);
    expect(snap.sql).toEqual({});
  });

  it('stops listening after stop()', () => {
    setPerfEnabledForTests(true);
    const { logger } = captureLogger();
    agg = new PerfAggregator({ logger });
    agg.start();
    agg.stop();
    recordSpan('late', 5);
    expect(agg.snapshot().spans).toEqual({});
  });
});
