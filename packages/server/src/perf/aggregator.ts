import { monitorEventLoopDelay, performance, type EventLoopUtilization } from 'node:perf_hooks';
import type { Logger } from 'pino';
import { onPerf, type PerfEvent, type PerfLabels } from '@ancestry-manager/core';

/**
 * Story 25.1 — server-side aggregation of core's perf events (perf mode only).
 *
 * - Bounded log-bucket histograms per span name and per SQL fingerprint
 *   (~9% resolution, a few hundred buckets at most; no unbounded arrays).
 * - Counters keyed `name{label=value,…}`.
 * - Event-loop delay (`monitorEventLoopDelay`) and utilization (ELU), logged
 *   every interval as `perf_loop` and kept cumulatively for the stats route.
 * - Slow SQL statements logged individually as `perf_slow_sql`.
 *
 * Logs go through the server's pino logger, which writes to stderr (stdout
 * carries MCP JSON-RPC under the stdio transport).
 */

type IntervalHistogram = ReturnType<typeof monitorEventLoopDelay>;

const BUCKET_BASE = 1.09;
const BUCKET_FLOOR_MS = 0.001;
const LOG_BASE = Math.log(BUCKET_BASE);

/** A bounded histogram of durations in ms. */
export class DurationHistogram {
  private buckets = new Map<number, number>();
  count = 0;
  totalMs = 0;
  maxMs = 0;

  record(ms: number): void {
    const v = Number.isFinite(ms) && ms > 0 ? ms : 0;
    this.count += 1;
    this.totalMs += v;
    if (v > this.maxMs) this.maxMs = v;
    const key = v <= BUCKET_FLOOR_MS ? 0 : Math.ceil(Math.log(v / BUCKET_FLOOR_MS) / LOG_BASE);
    this.buckets.set(key, (this.buckets.get(key) ?? 0) + 1);
  }

  /** Upper bound of the bucket holding the p-th percentile (0–100), capped at max. */
  percentile(p: number): number {
    if (this.count === 0) return 0;
    const rank = Math.ceil((p / 100) * this.count);
    let seen = 0;
    for (const key of [...this.buckets.keys()].sort((a, b) => a - b)) {
      seen += this.buckets.get(key) ?? 0;
      if (seen >= rank) {
        const upper = key === 0 ? BUCKET_FLOOR_MS : BUCKET_FLOOR_MS * BUCKET_BASE ** key;
        return Math.min(upper, this.maxMs);
      }
    }
    return this.maxMs;
  }

  /** Number of distinct buckets in use (for the bounded-memory test). */
  get bucketCount(): number {
    return this.buckets.size;
  }

  summary(): HistogramSummary {
    return {
      count: this.count,
      total_ms: round(this.totalMs),
      p50_ms: round(this.percentile(50)),
      p95_ms: round(this.percentile(95)),
      p99_ms: round(this.percentile(99)),
      max_ms: round(this.maxMs),
    };
  }
}

export interface HistogramSummary {
  count: number;
  total_ms: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  max_ms: number;
}

export interface LoopSummary {
  delay_ms: { p50: number; p95: number; p99: number; max: number };
  elu: number;
}

export interface PerfSnapshot {
  since: string;
  spans: Record<string, HistogramSummary>;
  sql: Record<string, HistogramSummary & { total_rows: number }>;
  counters: Record<string, number>;
  loop: LoopSummary;
}

export interface PerfAggregatorOptions {
  logger: Logger;
  /** `perf_loop` log interval (default ANCESTRY_PERF_INTERVAL_MS or 10 000). */
  intervalMs?: number;
  /** Log statements at or above this many ms (default ANCESTRY_PERF_SLOW_SQL_MS or 20). */
  slowSqlMs?: number;
  now?: () => Date;
}

const round = (n: number): number => Math.round(n * 100) / 100;
const nsToMs = (ns: number): number => ns / 1e6;

/**
 * `monitorEventLoopDelay` sampling interval. Its histogram records the time
 * between samples INCLUDING this interval (an idle loop reads ~10 ms), so
 * the summaries subtract it to report the actual delay.
 */
const LOOP_RESOLUTION_MS = 10;
const loopDelayMs = (ns: number): number => round(Math.max(0, nsToMs(ns) - LOOP_RESOLUTION_MS));

export function counterKey(name: string, labels?: PerfLabels): string {
  if (!labels) return name;
  const parts = Object.keys(labels)
    .sort()
    .map((k) => `${k}=${labels[k]}`);
  return parts.length === 0 ? name : `${name}{${parts.join(',')}}`;
}

function envNumber(name: string, fallback: number, opts: { min?: number; allowZero?: boolean } = {}): number {
  const raw = process.env[name];
  const n = raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw);
  if (!Number.isFinite(n) || n < 0 || (n === 0 && !opts.allowZero)) return fallback;
  return opts.min !== undefined ? Math.max(opts.min, n) : n;
}

function loopSummary(h: IntervalHistogram, elu: number): LoopSummary {
  const has = h.count > 0;
  return {
    delay_ms: {
      p50: has ? loopDelayMs(h.percentile(50)) : 0,
      p95: has ? loopDelayMs(h.percentile(95)) : 0,
      p99: has ? loopDelayMs(h.percentile(99)) : 0,
      max: has ? loopDelayMs(h.max) : 0,
    },
    elu: round(elu),
  };
}

export class PerfAggregator {
  private readonly logger: Logger;
  private readonly intervalMs: number;
  private readonly slowSqlMs: number;
  private readonly now: () => Date;

  private spans = new Map<string, DurationHistogram>();
  private sql = new Map<string, { h: DurationHistogram; rows: number }>();
  private counters = new Map<string, number>();
  private since: Date;

  private unsubscribe: (() => void) | null = null;
  private timer: NodeJS.Timeout | null = null;
  private loopInterval: IntervalHistogram | null = null;
  private loopCumulative: IntervalHistogram | null = null;
  private eluIntervalStart: EventLoopUtilization | null = null;
  private eluCumulativeStart: EventLoopUtilization | null = null;

  constructor(options: PerfAggregatorOptions) {
    this.logger = options.logger;
    this.intervalMs = options.intervalMs ?? envNumber('ANCESTRY_PERF_INTERVAL_MS', 10_000, { min: 1000 });
    this.slowSqlMs = options.slowSqlMs ?? envNumber('ANCESTRY_PERF_SLOW_SQL_MS', 20, { allowZero: true });
    this.now = options.now ?? (() => new Date());
    this.since = this.now();
  }

  /** Subscribe to core perf events and start the loop monitor + interval log. */
  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = onPerf((e) => this.handle(e));
    this.loopInterval = monitorEventLoopDelay({ resolution: 10 });
    this.loopCumulative = monitorEventLoopDelay({ resolution: 10 });
    this.loopInterval.enable();
    this.loopCumulative.enable();
    this.eluIntervalStart = performance.eventLoopUtilization();
    this.eluCumulativeStart = this.eluIntervalStart;
    this.timer = setInterval(() => this.logInterval(), this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.loopInterval?.disable();
    this.loopCumulative?.disable();
    this.loopInterval = null;
    this.loopCumulative = null;
  }

  /** Feed one event (public for tests; `start()` wires it to `onPerf`). */
  handle(e: PerfEvent): void {
    if (e.kind !== 'count' && !(Number.isFinite(e.duration_ms) && e.duration_ms >= 0)) {
      // A NaN / negative / infinite duration is a measurement bug: count it
      // instead of letting it pull the percentiles down as a zero.
      this.counters.set('perf.invalid_duration', (this.counters.get('perf.invalid_duration') ?? 0) + 1);
      return;
    }
    if (e.kind === 'span') {
      this.histogram(this.spans, counterKey(e.name, e.labels)).record(e.duration_ms);
    } else if (e.kind === 'count') {
      const key = counterKey(e.name, e.labels);
      this.counters.set(key, (this.counters.get(key) ?? 0) + e.n);
    } else {
      let entry = this.sql.get(e.fingerprint);
      if (!entry) {
        entry = { h: new DurationHistogram(), rows: 0 };
        this.sql.set(e.fingerprint, entry);
      }
      entry.h.record(e.duration_ms);
      entry.rows += e.rows ?? 0;
      if (e.duration_ms >= this.slowSqlMs) {
        this.logger.info(
          {
            msg: 'perf_slow_sql',
            fingerprint: e.fingerprint,
            duration_ms: round(e.duration_ms),
            ...(e.rows !== undefined ? { rows: e.rows } : {}),
          },
          'perf_slow_sql',
        );
      }
    }
  }

  /** Record a span measured by the server itself (e.g. MCP tool calls). */
  recordSpan(name: string, durationMs: number): void {
    this.handle({ kind: 'span', name, duration_ms: durationMs });
  }

  snapshot(): PerfSnapshot {
    const spans: Record<string, HistogramSummary> = {};
    for (const [k, h] of [...this.spans.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      spans[k] = h.summary();
    }
    const sql: Record<string, HistogramSummary & { total_rows: number }> = {};
    for (const [k, v] of [...this.sql.entries()].sort((a, b) => b[1].h.totalMs - a[1].h.totalMs)) {
      sql[k] = { ...v.h.summary(), total_rows: v.rows };
    }
    const counters: Record<string, number> = {};
    for (const [k, n] of [...this.counters.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      counters[k] = n;
    }
    const elu =
      this.eluCumulativeStart !== null
        ? performance.eventLoopUtilization(this.eluCumulativeStart).utilization
        : 0;
    return {
      since: this.since.toISOString(),
      spans,
      sql,
      counters,
      loop: this.loopCumulative ? loopSummary(this.loopCumulative, elu) : { delay_ms: { p50: 0, p95: 0, p99: 0, max: 0 }, elu: 0 },
    };
  }

  reset(): void {
    this.spans = new Map();
    this.sql = new Map();
    this.counters = new Map();
    this.since = this.now();
    this.loopCumulative?.reset();
    this.eluCumulativeStart = performance.eventLoopUtilization();
  }

  private histogram(map: Map<string, DurationHistogram>, key: string): DurationHistogram {
    let h = map.get(key);
    if (!h) {
      h = new DurationHistogram();
      map.set(key, h);
    }
    return h;
  }

  private logInterval(): void {
    if (!this.loopInterval || !this.eluIntervalStart) return;
    const elu = performance.eventLoopUtilization(this.eluIntervalStart).utilization;
    const summary = loopSummary(this.loopInterval, elu);
    this.logger.info(
      { msg: 'perf_loop', loop_delay_ms: summary.delay_ms, elu: summary.elu, interval_ms: this.intervalMs },
      'perf_loop',
    );
    this.loopInterval.reset();
    this.eluIntervalStart = performance.eventLoopUtilization();
  }
}
