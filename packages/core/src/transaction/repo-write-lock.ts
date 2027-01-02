import { AsyncLocalStorage } from 'node:async_hooks';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { countEvent, perfEnabled, recordSpan } from '../perf/index.js';

/**
 * One write lock per data repo.
 *
 * Every write that touches git or the canonical store takes this lock, so two
 * writers (two agents, an agent and the UI, a flush and an approval) never run
 * git at the same time. The 25.1 baseline showed what happens otherwise: lock
 * conflicts, failed commits, and rollbacks that wipe another writer's files.
 *
 * - FIFO per resolved repo path; different repos don't block each other.
 * - Re-entrant: a nested call in the same async context (AsyncLocalStorage)
 *   runs straight away, so `bulkApprove` → `withTransaction` doesn't deadlock
 *   — but only while that acquisition still holds the lock. Work started
 *   inside the lock that outlives it (a `.then()` queue, a timer) inherits
 *   the context; once the holder has released, such work queues normally.
 *   Work that must never inherit the lock should start via
 *   `runOutsideWriteLock`.
 * - Bounded wait: a waiter that times out leaves the queue (without disturbing
 *   the order of the others) and gets `RepoBusyError`.
 * - Released on success, throw and rejection.
 *
 * A mutex, not a worker thread: the 25.1 data shows the event loop is not the
 * bottleneck.
 */

export const DEFAULT_WRITE_LOCK_TIMEOUT_MS = 30_000;

export class RepoBusyError extends Error {
  readonly waitedMs: number;
  readonly label: string;
  constructor(label: string, waitedMs: number) {
    super(`write queue busy: '${label}' waited ${Math.round(waitedMs)} ms for the data repo write lock`);
    this.name = 'RepoBusyError';
    this.label = label;
    this.waitedMs = waitedMs;
  }
}

export function isRepoBusyError(err: unknown): err is RepoBusyError {
  return err instanceof RepoBusyError;
}

interface Waiter {
  grant: () => void;
}

interface RepoQueue {
  held: boolean;
  /** Token of the current acquisition (identifies who holds the lock). */
  holder: symbol | null;
  waiters: Waiter[];
  idle: Array<() => void>;
}

const queues = new Map<string, RepoQueue>();
/** repo key → token of the acquisition this async context runs under. */
const heldInContext = new AsyncLocalStorage<ReadonlyMap<string, symbol>>();

/** Largest delay `setTimeout` accepts; larger values fire after ~1 ms. */
const MAX_TIMEOUT_MS = 2_147_483_647;

const keyOf = (dataRepoRoot: string): string => {
  const resolved = path.resolve(dataRepoRoot);
  try {
    // One key per repo however it's spelled (symlinks, /var vs /private/var).
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
};

function queueFor(key: string): RepoQueue {
  let q = queues.get(key);
  if (!q) {
    q = { held: false, holder: null, waiters: [], idle: [] };
    queues.set(key, q);
  }
  return q;
}

function envTimeout(): number {
  const raw = process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS;
  const n = raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_TIMEOUT_MS) : DEFAULT_WRITE_LOCK_TIMEOUT_MS;
}

function acquire(key: string, label: string, timeoutMs: number): Promise<void> {
  const q = queueFor(key);
  if (!q.held && q.waiters.length === 0) {
    q.held = true;
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const start = performance.now();
    const waiter: Waiter = {
      grant: () => {
        clearTimeout(timer);
        resolve();
      },
    };
    const timer = setTimeout(() => {
      const i = q.waiters.indexOf(waiter);
      if (i >= 0) q.waiters.splice(i, 1);
      countEvent('write_lock.timeout', { label });
      reject(new RepoBusyError(label, performance.now() - start));
    }, Math.min(Math.max(timeoutMs, 0), MAX_TIMEOUT_MS));
    // A waiter must not keep the process alive on its own (shutdown).
    timer.unref();
    q.waiters.push(waiter);
  });
}

function release(key: string): void {
  const q = queues.get(key);
  if (!q) return;
  q.holder = null;
  const next = q.waiters.shift();
  if (next) {
    // Hand the lock straight to the next waiter (held stays true).
    next.grant();
    return;
  }
  q.held = false;
  const idle = q.idle.splice(0);
  queues.delete(key);
  for (const r of idle) r();
}

/**
 * Run `fn` holding the data repo's write lock. `label` names the writer in
 * busy errors and perf spans (`tx`, `flush`, `bulk_approve`, …).
 */
export async function withRepoWriteLock<T>(
  dataRepoRoot: string,
  label: string,
  fn: () => Promise<T> | T,
  opts: { timeoutMs?: number } = {},
): Promise<T> {
  const key = keyOf(dataRepoRoot);
  const held = heldInContext.getStore();
  const myToken = held?.get(key);
  // Re-entrant only while this context's acquisition still holds the lock.
  if (myToken !== undefined && queues.get(key)?.holder === myToken) return fn();

  const perfOn = perfEnabled();
  const waitStart = perfOn ? performance.now() : 0;
  await acquire(key, label, opts.timeoutMs ?? envTimeout());
  const heldStart = perfOn ? performance.now() : 0;
  if (perfOn) recordSpan('write_lock.wait', heldStart - waitStart, { label });
  const token = Symbol(label);
  queueFor(key).holder = token;
  const nextHeld = new Map(held ?? []);
  nextHeld.set(key, token);
  try {
    return await heldInContext.run(nextHeld, fn);
  } finally {
    if (perfOn) recordSpan('write_lock.held', performance.now() - heldStart, { label });
    release(key);
  }
}

/** True when the current async context holds the repo's lock (a nested call would run at once). */
export function holdsRepoWriteLock(dataRepoRoot: string): boolean {
  const key = keyOf(dataRepoRoot);
  const token = heldInContext.getStore()?.get(key);
  return token !== undefined && queues.get(key)?.holder === token;
}

/** True while some writer holds (or waits for) the repo's lock. */
export function isRepoWriteLocked(dataRepoRoot: string): boolean {
  const q = queues.get(keyOf(dataRepoRoot));
  return q !== undefined && (q.held || q.waiters.length > 0);
}

/**
 * How many writers are queued for the repo's lock (not counting the holder).
 * Read-only, for tests and diagnostics: a test waits until a writer is queued
 * instead of sleeping and hoping it got there.
 */
export function repoWriteLockWaiters(dataRepoRoot: string): number {
  return queues.get(keyOf(dataRepoRoot))?.waiters.length ?? 0;
}

/** Resolves once nobody holds or waits for the repo's write lock. */
export function whenRepoIdle(dataRepoRoot: string): Promise<void> {
  const q = queues.get(keyOf(dataRepoRoot));
  if (!q || (!q.held && q.waiters.length === 0)) return Promise.resolve();
  return new Promise((resolve) => q.idle.push(resolve));
}

/**
 * Run `fn` outside any write-lock context: work it starts (queues, timers)
 * never counts as holding the lock, even if this is called from inside it.
 */
export function runOutsideWriteLock<T>(fn: () => T): T {
  return heldInContext.exit(fn);
}
