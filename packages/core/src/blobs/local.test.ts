import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blobStoreConformance, sha } from './blob-store.conformance.js';
import { BlobConfigError } from './errors.js';
import { blobKey } from './keys.js';
import { createLocalBlobStore } from './local.js';

/** Story 26.2 — the local-folder driver passes the shared conformance suite. */
blobStoreConformance({
  name: 'local driver',
  largeBytes: 2 * 1024 * 1024,
  make: async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-blobs-'));
    return {
      store: await createLocalBlobStore({ dir }),
      cleanup: () => rm(dir, { recursive: true, force: true }),
      leftovers: async () => (await walk(dir)).filter((f) => path.basename(f).startsWith('.tmp-')),
      version: async (sha256) => {
        const s = await stat(path.join(dir, blobKey(sha256)));
        return `${s.ino}:${s.mtimeMs}`;
      },
    };
  },
});

describe('local driver specifics (Story 26.2)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ancestry-blobs-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses a store folder inside the data repo', async () => {
    const repo = path.join(dir, 'data');
    await mkdir(repo);
    await expect(createLocalBlobStore({ dir: path.join(repo, 'blobs'), dataRepoRoot: repo })).rejects.toBeInstanceOf(BlobConfigError);
    await expect(createLocalBlobStore({ dir: path.join(dir, 'outside'), dataRepoRoot: repo })).resolves.toBeDefined();
  });

  it('leaves no temporary file behind after a refused write', async () => {
    const store = await createLocalBlobStore({ dir });
    const b = Buffer.from('payload');
    await expect(store.put({ sha256: sha(b), size: b.length }, Readable.from([Buffer.from('tampered')]))).rejects.toThrow();
    const files = await walk(dir);
    expect(files.filter((f) => path.basename(f).startsWith('.tmp-'))).toEqual([]);
    expect(files).toEqual([]);
  });

  it('refuses a relative folder', async () => {
    await expect(createLocalBlobStore({ dir: 'relative/blobs' })).rejects.toBeInstanceOf(BlobConfigError);
    await expect(createLocalBlobStore({ dir: '~/blobs' })).rejects.toBeInstanceOf(BlobConfigError);
  });

  it('removes temp files a crash left behind, but not recent ones', async () => {
    const folder = path.join(dir, 'blobs', 'ab', 'cd');
    await mkdir(folder, { recursive: true });
    const old = path.join(folder, '.tmp-old');
    const fresh = path.join(folder, '.tmp-fresh');
    await writeFile(old, 'partial');
    await writeFile(fresh, 'in progress');
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    await utimes(old, twoDaysAgo, twoDaysAgo);
    await createLocalBlobStore({ dir });
    expect((await walk(dir)).map((f) => path.basename(f))).toEqual(['.tmp-fresh']);
  });

  it.skipIf(process.getuid?.() === 0)('list reports an unreadable folder instead of silently skipping it', async () => {
    const store = await createLocalBlobStore({ dir });
    const b = Buffer.from('x');
    await store.put({ sha256: sha(b), size: 1 }, Readable.from([b]));
    const aa = path.join(dir, 'blobs', sha(b).slice(0, 2));
    await chmod(aa, 0o000);
    try {
      await expect((async () => {
        for await (const _ of store.list()) void _;
      })()).rejects.toThrow();
    } finally {
      await chmod(aa, 0o755);
    }
  });

  it('a read stream opened before a delete still delivers the bytes', async () => {
    const store = await createLocalBlobStore({ dir });
    const b = Buffer.from('still readable');
    await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
    const stream = await store.get(sha(b));
    await store.delete(sha(b));
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).equals(b)).toBe(true);
  });

  it('replaces a damaged copy (wrong size) with a verified one', async () => {
    const store = await createLocalBlobStore({ dir });
    const b = Buffer.from('the right bytes');
    const key = path.join(dir, blobKey(sha(b)));
    await mkdir(path.dirname(key), { recursive: true });
    await writeFile(key, 'trunc');
    expect(await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]))).toBe('stored');
    expect((await readFile(key)).equals(b)).toBe(true);
  });
});

async function walk(d: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}
