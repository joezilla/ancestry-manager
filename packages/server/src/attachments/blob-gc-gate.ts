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

  private async wait(ready: () => boolean): Promise<void> {
    while (!ready()) await new Promise<void>((r) => this.waiters.push(r));
  }

  async shared<T>(fn: () => Promise<T>): Promise<T> {
    await this.wait(() => !this.writer && this.writersWaiting === 0);
    this.readers += 1;
    try {
      return await fn();
    } finally {
      this.readers -= 1;
      this.wake();
    }
  }

  async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    this.writersWaiting += 1;
    try {
      await this.wait(() => !this.writer && this.readers === 0);
    } finally {
      this.writersWaiting -= 1;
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
