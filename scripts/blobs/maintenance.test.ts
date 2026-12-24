import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blobKey, createLocalBlobStore, git, gitInit, initializeDataRepo, IndexDatabase, indexDatabasePath } from '@ancestry-manager/core';
import { main as audit } from './audit.js';
import { main as gc } from './gc.js';

/** Story 26.4 — blobs:audit and blobs:gc on a real temp repo and a real local store. */
describe('blob maintenance commands', () => {
  let root: string;
  let repo: string;
  let blobs: string;
  let out: string[];
  let err: string[];
  const saved = { driver: process.env.ANCESTRY_BLOB_DRIVER, dir: process.env.ANCESTRY_BLOB_DIR };
  const orphan = Buffer.from('an upload whose record was never committed');
  const sha = createHash('sha256').update(orphan).digest('hex');

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-blobs-cli-'));
    repo = path.join(root, 'data');
    blobs = path.join(root, 'blobs');
    await initializeDataRepo(repo);
    await gitInit(repo);
    await git(repo, ['config', 'user.name', 'Test User']);
    await git(repo, ['config', 'user.email', 'test@example.com']);
    (await IndexDatabase.open(indexDatabasePath(repo))).close();
    const store = await createLocalBlobStore({ dir: blobs });
    await store.put({ sha256: sha, size: orphan.length }, Readable.from([orphan]));
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await utimes(path.join(blobs, blobKey(sha)), tenDaysAgo, tenDaysAgo);
    process.env.ANCESTRY_BLOB_DRIVER = 'local';
    process.env.ANCESTRY_BLOB_DIR = blobs;
    out = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    });
    err = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      err.push(String(chunk));
      return true;
    });
    process.exitCode = undefined;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    for (const [k, v] of [['ANCESTRY_BLOB_DRIVER', saved.driver], ['ANCESTRY_BLOB_DIR', saved.dir]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(root, { recursive: true, force: true });
  });

  it('blobs:audit reports the orphan and changes nothing', async () => {
    await audit(['--repo', repo, '--json']);
    const report = JSON.parse(out.join('')) as { unreferenced_blobs: Array<{ sha256: string }>; missing_blobs: unknown[] };
    expect(report.unreferenced_blobs.map((b) => b.sha256)).toEqual([sha]);
    expect(report.missing_blobs).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    expect(await (await createLocalBlobStore({ dir: blobs })).has(sha)).toBe(true);
  });

  it('blobs:gc is a dry run by default, refuses --delete without --yes, and deletes with both', async () => {
    await gc(['--repo', repo]);
    expect(JSON.parse(out.join('')).deletable.map((b: { sha256: string }) => b.sha256)).toEqual([sha]);
    expect(await (await createLocalBlobStore({ dir: blobs })).has(sha)).toBe(true);

    await gc(['--repo', repo, '--delete']);
    expect(process.exitCode).toBe(1);
    expect(await (await createLocalBlobStore({ dir: blobs })).has(sha)).toBe(true);

    process.exitCode = undefined;
    out = [];
    await gc(['--repo', repo, '--delete', '--yes']);
    expect(process.exitCode).toBeUndefined();
    expect(JSON.parse(out.join('')).deleted).toEqual([{ sha256: sha, size: orphan.length }]);
    expect(await (await createLocalBlobStore({ dir: blobs })).has(sha)).toBe(false);
    expect(await git(repo, ['log', '-1', '--format=%s'])).toContain('maintenance: deleted 1 unreferenced blobs');
    // The lock it held is released.
    await expect(readFile(path.join(repo, '.ancestry-manager-state', 'server.lock'), 'utf8')).rejects.toThrow();
  });

  it('refuses a --repo that is not a data repo (it would make every blob look unreferenced)', async () => {
    const notRepo = path.join(root, 'elsewhere');
    await mkdir(notRepo);
    await gc(['--repo', notRepo, '--delete', '--yes']);
    expect(process.exitCode).toBe(1);
    process.exitCode = undefined;
    await gitInit(notRepo);
    await audit(['--repo', notRepo]);
    expect(process.exitCode).toBe(1);
    expect(await (await createLocalBlobStore({ dir: blobs })).has(sha)).toBe(true);
  });

  it('refuses to delete while a live process holds the server lock', async () => {
    await writeFile(path.join(repo, '.ancestry-manager-state', 'server.lock'), String(process.pid));
    await gc(['--repo', repo, '--delete', '--yes']);
    expect(process.exitCode).toBe(1);
    expect(await (await createLocalBlobStore({ dir: blobs })).has(sha)).toBe(true);
  });

  it('refuses to delete when the clone is behind its upstream (other clones may reference the blobs)', async () => {
    const remote = path.join(root, 'remote.git');
    await git(root, ['init', '-q', '--bare', remote]);
    await git(repo, ['commit', '-q', '--allow-empty', '-m', 'test: first']);
    const branch = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    await git(repo, ['remote', 'add', 'origin', remote]);
    await git(repo, ['push', '-q', '-u', 'origin', branch]);
    const other = path.join(root, 'other');
    await git(root, ['clone', '-q', '-b', branch, remote, other]);
    await git(other, ['-c', 'user.name=Other', '-c', 'user.email=other@example.com', 'commit', '-q', '--allow-empty', '-m', 'test: elsewhere']);
    await git(other, ['push', '-q']);
    await gc(['--repo', repo, '--delete', '--yes']);
    expect(process.exitCode, err.join('')).toBe(1);
    expect(err.join('')).toContain('behind');
    expect(await (await createLocalBlobStore({ dir: blobs })).has(sha)).toBe(true);
    // Level again: allowed.
    process.exitCode = undefined;
    await git(repo, ['pull', '-q', '--ff-only']);
    out = [];
    await gc(['--repo', repo, '--delete', '--yes']);
    expect(process.exitCode).toBeUndefined();
    expect(await (await createLocalBlobStore({ dir: blobs })).has(sha)).toBe(false);
  });

  it('needs a configured store and --repo', async () => {
    delete process.env.ANCESTRY_BLOB_DRIVER;
    await audit(['--repo', repo]);
    expect(process.exitCode).toBe(1);
    process.exitCode = undefined;
    await audit([]);
    expect(process.exitCode).toBe(1);
  });
});
