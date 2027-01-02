import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isInside, realpathDeep } from '../backup/repo-facts.js';
import { BlobConfigError, BlobNotFoundError } from './errors.js';
import { assertSha256, blobKey, derivedKey, isSha256 } from './keys.js';
import { verifyingStream } from './streams.js';
import type { BlobRef, BlobStore } from './types.js';

/**
 * The local-folder blob store (spec §2, ADR-P1).
 *
 * Layout under `dir`: `blobs/<aa>/<bb>/<sha256>` and `derived/<sha256>/<variant>`.
 * Every write goes to a `.tmp-<random>` file in the destination folder, is
 * verified while it streams, fsynced, then renamed into place (new parent
 * folders fsynced too) — so a blob is visible only when complete and correct.
 * The folder must be an absolute path outside the data repo (binaries must
 * not end up in git again). Temp files a crash left behind are removed when
 * the store is opened.
 */

export interface LocalBlobStoreOptions {
  /** Absolute path of the store folder. */
  dir: string;
  /** When given, the store folder must not be inside this repo (checked on creation). `createBlobStore` always passes it. */
  dataRepoRoot?: string;
  /** Temp files older than this are removed on creation. Default 24 hours. */
  staleTempMs?: number;
}

const TMP_PREFIX = '.tmp-';
const DEFAULT_STALE_TEMP_MS = 24 * 60 * 60 * 1000;

const isEnoent = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === 'ENOENT';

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

/** `readdir`, with a missing folder as empty; any other error (EACCES, EIO) is thrown. */
async function readdirOrEmpty(p: string): Promise<string[]> {
  try {
    return await readdir(p);
  } catch (err) {
    if (isEnoent(err)) return [];
    throw err;
  }
}

function checkRange(range: { start: number; end?: number } | undefined, size: number): void {
  if (!range) return;
  const { start, end } = range;
  // An empty blob has no byte range at all (the S3 driver answers 416 the same way).
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) throw new RangeError(`range start ${start} outside 0..${size - 1}`);
  if (end !== undefined && (!Number.isSafeInteger(end) || end < start)) throw new RangeError(`range end ${end} before start ${start}`);
}

/** Open a file for reading; a missing file is `null`. Opening first means a later delete can't break the stream. */
async function openIfPresent(p: string): Promise<FileHandle | null> {
  try {
    return await open(p, 'r');
  } catch (err) {
    if (isEnoent(err)) return null;
    throw err;
  }
}

export async function createLocalBlobStore(opts: LocalBlobStoreOptions): Promise<BlobStore> {
  if (!path.isAbsolute(opts.dir)) throw new BlobConfigError(`the blob folder must be an absolute path (got a relative one; "~" is not expanded)`);
  const root = await realpathDeep(opts.dir);
  if (opts.dataRepoRoot) {
    const repo = await realpathDeep(opts.dataRepoRoot);
    if (isInside(root, repo)) {
      throw new BlobConfigError(`the blob folder ${root} is inside the data repo ${repo}; choose a folder outside it (binaries must not be committed)`);
    }
  }
  await mkdir(root, { recursive: true });
  const abs = (key: string): string => path.join(root, key);
  await sweepStaleTemp(root, opts.staleTempMs ?? DEFAULT_STALE_TEMP_MS);

  /** Write `data` to `dest` atomically, verified against `verify` when given. */
  async function atomicWrite(dest: string, data: Readable, verify?: { sha256: string; size: number }, signal?: AbortSignal): Promise<void> {
    const dir = path.dirname(dest);
    const created = await mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `${TMP_PREFIX}${randomBytes(8).toString('hex')}`);
    try {
      const o = signal ? { signal } : {};
      if (verify) await pipeline(data, verifyingStream(verify.sha256, verify.size), createWriteStream(tmp, { flags: 'wx' }), o);
      else await pipeline(data, createWriteStream(tmp, { flags: 'wx' }), o);
      await fsyncFile(tmp);
      await rename(tmp, dest);
      await fsyncDir(dir);
      // Make freshly created parent folders durable too (their entries live in their parents).
      if (created) {
        for (let p = dir; ; p = path.dirname(p)) {
          await fsyncDir(path.dirname(p));
          if (p === created || path.dirname(p) === p) break;
        }
      }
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
      if (isEnoent(err)) return null;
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
      assertSha256(sha256);
      const fh = await openIfPresent(abs(blobKey(sha256)));
      if (!fh) throw new BlobNotFoundError(sha256);
      try {
        const s = await fh.stat();
        if (!s.isFile()) throw new BlobNotFoundError(sha256);
        checkRange(range, s.size);
      } catch (err) {
        await fh.close();
        throw err;
      }
      return fh.createReadStream(range ? { start: range.start, ...(range.end !== undefined ? { end: range.end } : {}) } : {});
    },

    async open(sha256) {
      return store.get(sha256);
    },

    async put(ref, data, putOpts) {
      // A source error before the pipeline is attached must not crash the process.
      data.on('error', () => undefined);
      try {
        assertSha256(ref.sha256);
        if (!Number.isSafeInteger(ref.size) || ref.size < 0) throw new TypeError(`invalid blob size ${ref.size}`);
        const existing = await statBlob(ref.sha256);
        if (existing && existing.size === ref.size) {
          data.destroy();
          return 'existed';
        }
        // Absent — or present with the wrong size (a damaged copy): write a verified one over it.
        await atomicWrite(abs(blobKey(ref.sha256)), data, ref, putOpts?.signal);
        return 'stored';
      } catch (err) {
        data.destroy();
        throw err;
      }
    },

    async write(sha256, size, data) {
      await store.put({ sha256, size }, data);
    },

    async *list() {
      const blobsDir = abs('blobs');
      for (const aa of await readdirOrEmpty(blobsDir)) {
        if (!/^[0-9a-f]{2}$/.test(aa)) continue;
        for (const bb of await readdirOrEmpty(path.join(blobsDir, aa))) {
          if (!/^[0-9a-f]{2}$/.test(bb)) continue;
          for (const name of await readdirOrEmpty(path.join(blobsDir, aa, bb))) {
            if (!isSha256(name) || !name.startsWith(`${aa}${bb}`)) continue; // skips .tmp-* and strays
            let s;
            try {
              s = await stat(path.join(blobsDir, aa, bb, name));
            } catch (err) {
              if (isEnoent(err)) continue; // deleted meanwhile
              throw err;
            }
            if (s.isFile()) yield { sha256: name, size: s.size, modified: new Date(s.mtimeMs).toISOString() };
          }
        }
      }
    },

    async delete(sha256) {
      assertSha256(sha256);
      await rm(abs(`derived/${sha256}`), { recursive: true, force: true });
      await rm(abs(blobKey(sha256)), { force: true });
    },

    async signedUrl(sha256) {
      assertSha256(sha256);
      return null;
    },

    async localPath(sha256) {
      return (await statBlob(sha256)) ? abs(blobKey(sha256)) : null;
    },

    async getDerived(sha256, variant) {
      const fh = await openIfPresent(abs(derivedKey(sha256, variant)));
      return fh ? fh.createReadStream() : null;
    },

    async putDerived(sha256, variant, data) {
      await atomicWrite(abs(derivedKey(sha256, variant)), Readable.from([data]));
    },
  };
  return store;
}

/** Remove `.tmp-*` files older than `maxAgeMs` that an interrupted write left in the store. Best effort. */
async function sweepStaleTemp(root: string, maxAgeMs: number): Promise<void> {
  const cutoff = Date.now() - maxAgeMs;
  const sweep = async (dir: string, depth: number): Promise<void> => {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const p = path.join(dir, name);
      if (name.startsWith(TMP_PREFIX)) {
        const s = await stat(p).catch(() => null);
        if (s?.isFile() && s.mtimeMs <= cutoff) await rm(p, { force: true }).catch(() => undefined);
      } else if (depth > 0 && !name.startsWith('.')) {
        await sweep(p, depth - 1);
      }
    }
  };
  await sweep(path.join(root, 'blobs'), 2); // blobs/<aa>/<bb>/
  await sweep(path.join(root, 'derived'), 1); // derived/<sha256>/
}
