import { performance } from 'node:perf_hooks';

/**
 * Story 25.1 — performance instrumentation for core, without a logger.
 *
 * Core stays free of pino: it only emits timing events. The server
 * subscribes with `onPerf()` and does all logging and aggregation (same
 * listener pattern as `transaction/commit-listeners.ts`).
 *
 * Perf mode is opt-in: `ANCESTRY_PERF=1`. When it is off, every helper here
 * costs one boolean check — `timeSpan(name, fn)` is just `fn()`.
 */

export type PerfLabels = Record<string, string>;

export type PerfEvent =
  | { kind: 'span'; name: string; duration_ms: number; labels?: PerfLabels }
  | { kind: 'count'; name: string; n: number; labels?: PerfLabels }
  | {
      kind: 'sql';
      /** SQL text, whitespace collapsed, at most 80 chars. Never parameter values. */
      fingerprint: string;
      duration_ms: number;
      /** Row count for `all()`; absent for other methods. */
      rows?: number;
    };

export type PerfListener = (event: PerfEvent) => void;

let enabledOverride: boolean | undefined;
let enabledFromEnv: boolean | undefined;

/** True when perf mode is on (`ANCESTRY_PERF=1`, read once and cached). */
export function perfEnabled(): boolean {
  if (enabledOverride !== undefined) return enabledOverride;
  if (enabledFromEnv === undefined) enabledFromEnv = process.env.ANCESTRY_PERF === '1';
  return enabledFromEnv;
}

/**
 * Test-only: force perf mode on or off. `undefined` restores the
 * environment-derived value (re-read on next use).
 */
export function setPerfEnabledForTests(value: boolean | undefined): void {
  enabledOverride = value;
  if (value === undefined) enabledFromEnv = undefined;
}

const listeners = new Set<PerfListener>();

/** Subscribe to perf events. Returns an unsubscribe function. */
export function onPerf(listener: PerfListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Emit a perf event to every listener. A throwing listener is ignored. */
export function emitPerf(event: PerfEvent): void {
  if (listeners.size === 0) return;
  for (const l of [...listeners]) {
    try {
      l(event);
    } catch {
      // Observability must never break the measured code.
    }
  }
}

function emitSpan(name: string, start: number, labels: PerfLabels | undefined): void {
  const duration_ms = performance.now() - start;
  emitPerf(labels ? { kind: 'span', name, duration_ms, labels } : { kind: 'span', name, duration_ms });
}

/** Time an async function as span `name`. Errors propagate unchanged. */
export async function timeSpan<T>(
  name: string,
  fn: () => Promise<T> | T,
  labels?: PerfLabels,
): Promise<T> {
  if (!perfEnabled()) return fn();
  const start = performance.now();
  try {
    return await fn();
  } finally {
    emitSpan(name, start, labels);
  }
}

/** Time a synchronous function as span `name`. Errors propagate unchanged. */
export function timeSpanSync<T>(name: string, fn: () => T, labels?: PerfLabels): T {
  if (!perfEnabled()) return fn();
  const start = performance.now();
  try {
    return fn();
  } finally {
    emitSpan(name, start, labels);
  }
}

/** Record a duration measured by the caller (ms). No-op when perf is off. */
export function recordSpan(name: string, duration_ms: number, labels?: PerfLabels): void {
  if (!perfEnabled()) return;
  emitPerf(labels ? { kind: 'span', name, duration_ms, labels } : { kind: 'span', name, duration_ms });
}

/** Count an occurrence of `name` (default 1). No-op when perf is off. */
export function countEvent(name: string, labels?: PerfLabels, n = 1): void {
  if (!perfEnabled()) return;
  emitPerf(labels ? { kind: 'count', name, n, labels } : { kind: 'count', name, n });
}

/**
 * SQL fingerprint: whitespace collapsed, trimmed, at most 80 characters.
 * Built from the statement text only — bound values never reach it.
 */
export function sqlFingerprint(sql: string): string {
  const collapsed = sql.replace(/\s+/g, ' ').trim();
  return collapsed.length > 80 ? collapsed.slice(0, 80) : collapsed;
}
