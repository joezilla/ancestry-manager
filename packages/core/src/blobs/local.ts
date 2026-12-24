import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isInside, realpathDeep } from '../backup/repo-facts.js';
import { BlobConfigError, BlobIntegrityError, BlobNotFoundError } from './errors.js';
import { assertSha256, blobKey, derivedKey, isSha256 } from './keys.js';
import { verifyingStream } from './streams.js';
import type { BlobRef, BlobStore } from './types.js';

/**
 * Story 26.2 — the local-folder blob store (spec §2, ADR-P1).
 *
 * Layout under `dir`: `blobs/<aa>/<bb>/<sha256>` and `derived/<sha256>/<variant>`.
 * Every write goes to a `.tmp-<random>` file in the destination folder, is
 * verified while it streams, fsynced, then renamed into place — so a blob
 * is visible only when complete and correct. The folder must lie outside
 * the data repo (binaries must not end up in git again).
 */

export interface LocalBlobStoreOptions {
  dir: string;
  /** When given, the store folder must not be inside this repo (checked on creation). */
  dataRepoRoot?: string;
}

const TMP_PREFIX = '.tmp-';

async function fsyncFile(p: string): Promise<void> {
  const fh = await open(p, 'r');
  try {
    await fh.sync();
  } finally {
    await fh.close();
  }
}

async function fsyncDir(p: string): Promise<void> {
  try {
    await fsyncFile(p);
  } catch {
    // Not every platform allows fsync on a directory; best effort.
  }
}

function checkRange(range: { start: number; end?: number } | undefined, size: number): void {
  if (!range) return;
  const { start, end } = range;
  if (!Number.isSafeInteger(start) || start < 0 || start >= Math.max(size, 1)) throw new RangeError(`range start ${start} outside 0..${size - 1}`);
  if (end !== undefined && (!Number.isSafeInteger(end) || end < start)) throw new RangeError(`range end ${end} before start ${start}`);
}

export async function createLocalBlobStore(opts: LocalBlobStoreOptions): Promise<BlobStore> {
  const root = await realpathDeep(opts.dir);
  if (opts.dataRepoRoot) {
    const repo = await realpathDeep(opts.dataRepoRoot);
    if (isInside(root, repo)) {
      throw new BlobConfigError(`the blob folder ${root} is inside the data repo ${repo}; choose a folder outside it (binaries must not be committed)`);
    }
  }
  await mkdir(root, { recursive: true });
  const abs = (key: string): string => path.join(root, key);

  /** Write `data` to `dest` atomically, through `transform` when given. */
  async function atomicWrite(dest: string, data: Readable, verify?: { sha256: string; size: number }): Promise<void> {
    const dir = path.dirname(dest);
    await mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `${TMP_PREFIX}${randomBytes(8).toString('hex')}`);
    try {
      if (verify) {
        try {
          await pipeline(data, verifyingStream(verify.sha256, verify.size), createWriteStream(tmp, { flags: 'wx' }));
        } catch (err) {
          if ((err as Error).message.startsWith(`blob ${verify.sha256}`)) throw new BlobIntegrityError((err as Error).message, { cause: err });
          throw err;
        }
      } else {
        await pipeline(data, createWriteStream(tmp, { flags: 'wx' }));
      }
      await fsyncFile(tmp);
      await rename(tmp, dest);
      await fsyncDir(dir);
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  async function statBlob(sha256: string): Promise<BlobRef | null> {
    assertSha256(sha256);
    try {
      const s = await stat(abs(blobKey(sha256)));
      return s.isFile() ? { sha256, size: s.size } : null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  const store: BlobStore = {
    driver: 'local',

    async has(sha256) {
      return (await statBlob(sha256)) !== null;
    },

    stat: statBlob,

    async get(sha256, range) {
      const s = await statBlob(sha256);
      if (!s) throw new BlobNotFoundError(sha256);
      checkRange(range, s.size);
      return createReadStream(abs(blobKey(sha256)), range ? { start: range.start, ...(range.end !== undefined ? { end: range.end } : {}) } : {});
    },

    async open(sha256) {
      return store.get(sha256);
    },

    async put(ref, data) {
      assertSha256(ref.sha256);
      if (!Number.isSafeInteger(ref.size) || ref.size < 0) throw new TypeError(`invalid blob size ${ref.size}`);
      const existing = await statBlob(ref.sha256);
      if (existing && existing.size === ref.size) {
        data.destroy();
        return 'existed';
      }
      // Absent — or present with the wrong size (a damaged copy): write a verified one over it.
      await atomicWrite(abs(blobKey(ref.sha256)), data, ref);
      return 'stored';
    },

    async write(sha256, size, data) {
      await store.put({ sha256, size }, data);
    },

    async *list() {
      const blobsDir = abs('blobs');
      for (const aa of await readdir(blobsDir).catch(() => [] as string[])) {
        if (!/^[0-9a-f]{2}$/.test(aa)) continue;
        for (const bb of await readdir(path.join(blobsDir, aa)).catch(() => [] as string[])) {
          if (!/^[0-9a-f]{2}$/.test(bb)) continue;
          for (const name of await readdir(path.join(blobsDir, aa, bb)).catch(() => [] as string[])) {
            if (!isSha256(name) || !name.startsWith(`${aa}${bb}`)) continue; // skips .tmp-* and strays
            const s = await stat(path.join(blobsDir, aa, bb, name)).catch(() => null);
            if (s?.isFile()) yield { sha256: name, size: s.size };
          }
        }
      }
    },

    async delete(sha256) {
      assertSha256(sha256);
      await rm(abs(blobKey(sha256)), { force: true });
      await rm(abs(`derived/${sha256}`), { recursive: true, force: true });
    },

    async signedUrl(sha256) {
      assertSha256(sha256);
      return null;
    },

    async getDerived(sha256, variant) {
      const p = abs(derivedKey(sha256, variant));
      try {
        await stat(p);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
      return createReadStream(p);
    },

    async putDerived(sha256, variant, data) {
      await atomicWrite(abs(derivedKey(sha256, variant)), Readable.from([data]));
    },
  };
  return store;
}
