import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha } from './blob-store.conformance.js';

/**
 * A full disk while a blob is written into the outbox: the real write path
 * (local driver temp file, meta file) cleans up after itself. Only the file
 * writer is swapped, for files in the outbox, to fail with ENOSPC half-way.
 */

const fail = { code: null as string | null, under: '' };

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  return {
    ...real,
    createWriteStream: (file: string, opts?: unknown) => {
      const stream = real.createWriteStream(file, opts as Parameters<typeof real.createWriteStream>[1]);
      if (!fail.code || !String(file).startsWith(fail.under)) return stream;
      let written = 0;
      const code = fail.code;
      // Writes half of what comes, then fails the way a full disk does.
      return new Writable({
        write(chunk: Buffer, _enc, cb) {
          written += chunk.length;
          if (written > 1024) {
            cb(Object.assign(new Error(`${code}: no space left on device, write`), { code }));
            return;
          }
          stream.write(chunk, cb);
        },
        final(cb) {
          stream.end(cb);
        },
        destroy(err, cb) {
          stream.destroy();
          cb(err);
        },
      });
    },
  };
});

async function walk(d: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

describe('cached store: a full disk during the outbox write', () => {
  let root: string;
  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'otlet-enospc-')));
  });
  afterEach(async () => {
    fail.code = null;
    await rm(root, { recursive: true, force: true });
  });

  for (const code of ['ENOSPC', 'EDQUOT']) {
    it(`${code}: the put fails with that code and leaves no temp file, no meta file and no queue entry`, async () => {
      const { createCachedBlobStore } = await import('./cached.js');
      const { createLocalBlobStore } = await import('./local.js');
      const remote = await createLocalBlobStore({ dir: path.join(root, 'remote') });
      const s = await createCachedBlobStore(remote, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 1 << 20, uploadMode: 'background' });
      try {
        const b = Buffer.alloc(8192, 7);
        fail.code = code;
        fail.under = path.join(root, 'outbox');
        const err = await s.put({ sha256: sha(b), size: b.length }, Readable.from([b.subarray(0, 4096), b.subarray(4096)])).catch((e: unknown) => e);
        expect((err as NodeJS.ErrnoException).code).toBe(code);
        fail.code = null;
        expect(await walk(path.join(root, 'outbox'))).toEqual([]); // nothing half-written: no blob, no temp, no meta
        expect(s.isQueued(sha(b))).toBe(false);
        expect((await s.outboxStatus()).pending).toBe(0);
        // Space freed: the same upload goes through.
        expect(await s.put({ sha256: sha(b), size: b.length }, Readable.from([b]))).toBe('stored');
        expect(s.isQueued(sha(b))).toBe(true);
      } finally {
        await s.close();
      }
    });
  }
});
