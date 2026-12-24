import type { ServerContext } from '../context.js';

/**
 * Story 26.4b — keeps uploads to the blob store and blob deletion apart,
 * inside one server process (an async read/write lock).
 *
 * Uploads hold it SHARED from just before `store.put` until the upload
 * ledger has the entry; the web clean-up holds it EXCLUSIVE for its re-check
 * and deletes. Without it, a deduplicating re-upload of an old orphan could
 * land between the clean-up's re-check and its delete, and the upload would
 * then point at a deleted blob. Writer-preferring: once a delete waits, new
 * uploads queue behind it (so a busy upload stream can't starve it).
 */
/** The exclusive side waited longer than its bound (in-flight uploads). Nothing was done. */
export class BlobGcGateTimeoutError extends Error {
  constructor(waitedMs: number) {
    super(`blob GC gate: uploads still in progress after ${waitedMs} ms`);
    this.name = 'BlobGcGateTimeoutError';
  }
}

/**
 * Rules for callers: the shared section must not call `shared()` again (a
 * waiting delete would block the inner call while the outer one holds the
 * gate) and must not take the repo write lock (the delete takes the gate
 * first, then that lock).
 */
export class BlobGcGate {
  private readers = 0;
  private writer = false;
  private writersWaiting = 0;
  private waiters: Array<() => void> = [];

  private wake(): void {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  /**
   * Resolve once `ready()` holds. When it already holds, returns without
   * yielding, so the caller's check-and-take is atomic (review fix: two
   * callers arriving together could both get in when every wait yielded).
   */
  private wait(ready: () => boolean): Promise<void> | undefined {
    if (ready()) return undefined;
    return (async () => {
      while (!ready()) await new Promise<void>((r) => this.waiters.push(r));
    })();
  }

  async shared<T>(fn: () => Promise<T>): Promise<T> {
    const readyForReader = () => !this.writer && this.writersWaiting === 0;
    // Re-check after every wake: another caller may have taken the gate first.
    while (!readyForReader()) await this.wait(readyForReader);
    this.readers += 1;
    try {
      return await fn();
    } finally {
      this.readers -= 1;
      this.wake();
    }
  }

  async exclusive<T>(fn: () => Promise<T>, opts: { timeoutMs?: number } = {}): Promise<T> {
    this.writersWaiting += 1;
    const ready = () => !this.writer && this.readers === 0;
    try {
      if (opts.timeoutMs === undefined) {
        while (!ready()) await this.wait(ready);
      } else if (!ready()) {
        let timer: NodeJS.Timeout | undefined;
        let expired = false;
        const timeout = new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            expired = true;
            this.wake();
            resolve();
          }, opts.timeoutMs);
        });
        try {
          while (!ready() && !expired) await Promise.race([this.wait(() => ready() || expired), timeout]);
        } finally {
          clearTimeout(timer);
        }
        if (!ready()) throw new BlobGcGateTimeoutError(opts.timeoutMs);
      }
    } finally {
      this.writersWaiting -= 1;
      // Readers held back by this writer may go now if it gave up.
      this.wake();
    }
    this.writer = true;
    try {
      return await fn();
    } finally {
      this.writer = false;
      this.wake();
    }
  }

  /** For tests and diagnostics. */
  get state(): { readers: number; writer: boolean; writersWaiting: number } {
    return { readers: this.readers, writer: this.writer, writersWaiting: this.writersWaiting };
  }
}

const gates = new WeakMap<ServerContext, BlobGcGate>();

/** The gate of this server context (one per running server). */
export function blobGcGate(ctx: ServerContext): BlobGcGate {
  let g = gates.get(ctx);
  if (!g) {
    g = new BlobGcGate();
    gates.set(ctx, g);
  }
  return g;
}
