import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { assertSha256, blobKey, isSha256 } from './keys.js';
import type { BlobListing, BlobSource, BlobStore } from './types.js';

/** The export could not read the upload queue: it refuses rather than write a backup without those files. */
export class OutboxUnreadableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'OutboxUnreadableError';
  }
}

export interface OutboxUnionOptions {
  /** A missing outbox folder counts as an empty queue (a setup whose server never ran). Default: refuse. */
  allowMissingOutbox?: boolean | undefined;
}

/**
 * The export source for an S3 setup (ADR-P1 g: "the export source is store ∪
 * outbox"): every blob file storage has, plus those still waiting in this
 * server's outbox. It only reads: it never drains, deletes, fills the cache,
 * renames or creates a folder, so it is safe while the server runs.
 *
 * A blob sent and moved into the cache during the export is still found: the
 * outbox is listed first, and `open` falls back from the outbox copy to the
 * cache copy and then to the remote (also when a local copy can't be opened,
 * e.g. EACCES). The export verifies every blob's sha256.
 *
 * An export never silently misses files: an unreachable remote fails `list()`,
 * and so does an outbox that can't be read (a missing folder, usually a shell
 * without the server's `OTLET_STATE_DIR`, or no permission).
 */
export function createOutboxUnionSource(remote: BlobStore, dirs: { outboxDir: string; cacheDir: string }, o: OutboxUnionOptions = {}): BlobSource {
  const localFile = (dir: string, sha256: string): string => path.join(dir, blobKey(sha256));

  async function openLocal(dir: string, sha256: string): Promise<Readable | null> {
    const file = localFile(dir, sha256);
    const s = await stat(file).catch(() => null);
    if (!s?.isFile()) return null;
    // Open now, so a move right after this still streams the opened file. Unopenable: try the next copy.
    return new Promise<Readable | null>((resolve) => {
      const r = createReadStream(file);
      r.once('open', () => resolve(r));
      r.once('error', () => resolve(null));
    });
  }

  const unreadable = (err: unknown): OutboxUnreadableError =>
    new OutboxUnreadableError(
      `the upload queue (blob-outbox in the state folder) could not be read (${(err as NodeJS.ErrnoException).code ?? 'error'}); files still waiting to upload would be missing from the backup. ` +
        'Run the export where the server runs, with the same OTLET_STATE_DIR and as a user that can read the state folder',
      { cause: err },
    );

  async function* listOutbox(): AsyncGenerator<BlobListing> {
    const root = await stat(dirs.outboxDir).catch((err: unknown) => {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' && o.allowMissingOutbox) return null;
      throw unreadable(err);
    });
    if (!root) return;
    if (!root.isDirectory()) throw unreadable(Object.assign(new Error('not a folder'), { code: 'ENOTDIR' }));
    const blobsDir = path.join(dirs.outboxDir, 'blobs');
    // A shard removed while listing (sent meanwhile) is fine; anything else is a refusal.
    const names = async (d: string): Promise<string[]> =>
      readdir(d).catch((err: unknown) => {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[];
        throw unreadable(err);
      });
    for (const aa of await names(blobsDir)) {
      if (!/^[0-9a-f]{2}$/.test(aa)) continue;
      for (const bb of await names(path.join(blobsDir, aa))) {
        if (!/^[0-9a-f]{2}$/.test(bb)) continue;
        for (const name of await names(path.join(blobsDir, aa, bb))) {
          if (!isSha256(name) || !name.startsWith(`${aa}${bb}`)) continue;
          const s = await stat(path.join(blobsDir, aa, bb, name)).catch((err: unknown) => {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
            throw unreadable(err);
          });
          if (s?.isFile()) yield { sha256: name, size: s.size, modified: new Date(s.mtimeMs).toISOString() };
        }
      }
    }
  }

  return {
    async *list() {
      const queued: BlobListing[] = [];
      for await (const b of listOutbox()) queued.push(b);
      const seen = new Set<string>();
      for await (const b of remote.list()) {
        seen.add(b.sha256);
        yield b;
      }
      for (const b of queued) if (!seen.has(b.sha256)) yield b;
    },

    async open(sha256) {
      assertSha256(sha256);
      const local = (await openLocal(dirs.outboxDir, sha256)) ?? (await openLocal(dirs.cacheDir, sha256));
      if (local) return local;
      return remote.get(sha256);
    },
  };
}
