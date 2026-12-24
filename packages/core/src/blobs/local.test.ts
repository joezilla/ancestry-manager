import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
    return { store: await createLocalBlobStore({ dir }), cleanup: () => rm(dir, { recursive: true, force: true }) };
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
