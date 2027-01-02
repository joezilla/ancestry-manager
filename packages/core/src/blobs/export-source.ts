import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { assertSha256, blobKey, isSha256 } from './keys.js';
import type { BlobListing, BlobSource, BlobStore } from './types.js';

/**
 * The export source for an S3 setup (ADR-P1 g: "the export source is store ∪
 * outbox"): every blob file storage has, plus those still waiting in this
 * server's outbox. It only reads: it never drains, deletes, fills the cache or
 * creates a folder, so it is safe while the server runs.
 *
 * A blob sent and moved into the cache during the export is still found: the
 * outbox is listed first, and `open` falls back from the outbox copy to the
 * cache copy and then to the remote. The export verifies every blob's sha256.
 * An unreachable remote fails `list()` (an export never silently misses files).
 */
export function createOutboxUnionSource(remote: BlobStore, dirs: { outboxDir: string; cacheDir: string }): BlobSource {
  const localFile = (dir: string, sha256: string): string => path.join(dir, blobKey(sha256));

  async function openLocal(dir: string, sha256: string): Promise<Readable | null> {
    const file = localFile(dir, sha256);
    const s = await stat(file).catch(() => null);
    if (!s?.isFile()) return null;
    // Open now, so a move right after this still streams the opened file.
    return new Promise<Readable | null>((resolve, reject) => {
      const r = createReadStream(file);
      r.once('open', () => resolve(r));
      r.once('error', (err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? resolve(null) : reject(err)));
    });
  }

  async function* listOutbox(): AsyncGenerator<BlobListing> {
    const blobsDir = path.join(dirs.outboxDir, 'blobs');
    const names = async (d: string): Promise<string[]> => readdir(d).catch(() => [] as string[]);
    for (const aa of await names(blobsDir)) {
      if (!/^[0-9a-f]{2}$/.test(aa)) continue;
      for (const bb of await names(path.join(blobsDir, aa))) {
        if (!/^[0-9a-f]{2}$/.test(bb)) continue;
        for (const name of await names(path.join(blobsDir, aa, bb))) {
          if (!isSha256(name) || !name.startsWith(`${aa}${bb}`)) continue;
          const s = await stat(path.join(blobsDir, aa, bb, name)).catch(() => null);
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
