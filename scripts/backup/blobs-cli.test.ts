import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BlobUnavailableError,
  blobKey,
  createBlobStore,
  createOutboxUnionSource,
  exportArchive,
  git,
  gitInit,
  initializeDataRepo,
  newAttachmentId,
  newFrontmatterBase,
  writeEntityFile,
  type BlobStore,
  type EntityFile,
} from '@otlet/core';
import { main as exportMain } from './export.js';
import { main as importMain } from './import.js';

/**
 * Story 26.7 T10a — `backup:export --with-blobs` downloads the configured
 * store's files; `backup:import` writes them into THIS system's store, which
 * may be a different, empty one. Local-driver stores stand in for R2.
 */

const SCAN = Buffer.from('a synthetic scan, not a real document');
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const ENV_KEYS = [
  'OTLET_BLOB_DRIVER',
  'OTLET_BLOB_DIR',
  'OTLET_DATA_REPO_ROOT',
  'OTLET_S3_ENDPOINT',
  'OTLET_S3_BUCKET',
  'OTLET_S3_REGION',
  'OTLET_S3_ACCESS_KEY_ID',
  'OTLET_S3_SECRET_ACCESS_KEY',
  'OTLET_STATE_DIR',
] as const;

/**
 * A loopback stand-in for an S3 bucket (no network beyond this process):
 * ListObjectsV2 and GetObject over the given objects, nothing else.
 */
async function fakeBucket(objects: Map<string, Buffer>): Promise<{ endpoint: string; server: Server }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const parts = url.pathname.split('/').filter(Boolean);
    if (req.method === 'GET' && parts.length === 1 && url.searchParams.get('list-type') === '2') {
      const contents = [...objects]
        .map(([key, body]) => `<Contents><Key>${key}</Key><Size>${body.length}</Size><LastModified>2026-12-25T10:00:00.000Z</LastModified></Contents>`)
        .join('');
      const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${parts[0]}</Name><Prefix>blobs/</Prefix><KeyCount>${objects.size}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`;
      res.writeHead(200, { 'content-type': 'application/xml' }).end(xml);
      return;
    }
    const body = req.method === 'GET' ? objects.get(parts.slice(1).join('/')) : undefined;
    if (body) {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': body.length }).end(body);
      return;
    }
    res.writeHead(404, { 'content-type': 'application/xml' }).end('<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>none</Message></Error>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

describe('backup CLI with blobs (Story 26.7 T10a)', () => {
  let root: string;
  let repo: string;
  let savedEnv: Record<string, string | undefined>;
  let out: string[];

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-backup-cli-'));
    savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const k of ENV_KEYS) delete process.env[k];
    out = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });

    repo = path.join(root, 'data');
    await mkdir(repo);
    await gitInit(repo);
    await initializeDataRepo(repo);
    const id = newAttachmentId();
    await writeEntityFile(repo, 'attachment', id, {
      frontmatter: {
        ...newFrontmatterBase({ id, type: 'attachment', schemaVersion: 2, now: '2026-12-25T10:00:00.000Z', by: { kind: 'human' } }),
        kind: 'img',
        mime: 'image/png',
        sha256: sha(SCAN),
        size_bytes: SCAN.length,
        storage: 'blob',
        extraction_status: 'not_applicable',
      } as unknown as EntityFile['frontmatter'],
      body: '',
    });
    await git(repo, ['add', '-A']);
    await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'one blob record']);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    process.exitCode = 0;
    await rm(root, { recursive: true, force: true });
  });

  /** A blob record (committed) for each buffer. */
  async function commitRecords(files: Buffer[]): Promise<void> {
    for (const f of files) {
      const id = newAttachmentId();
      await writeEntityFile(repo, 'attachment', id, {
        frontmatter: {
          ...newFrontmatterBase({ id, type: 'attachment', schemaVersion: 2, now: '2026-12-25T10:00:00.000Z', by: { kind: 'human' } }),
          kind: 'img',
          mime: 'image/png',
          sha256: sha(f),
          size_bytes: f.length,
          storage: 'blob',
          extraction_status: 'not_applicable',
        } as unknown as EntityFile['frontmatter'],
        body: '',
      });
    }
    await git(repo, ['add', '-A']);
    await git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'more blob records']);
  }

  it('--with-blobs on S3 also exports blobs still in the upload queue, one moved into the cache mid-export; an unreachable remote still refuses', async () => {
    // Stand-ins: a local-driver "bucket" holding SCAN, and the server's outbox and cache folders.
    const bucket = await localStore(path.join(root, 'bucket'));
    await bucket.put({ sha256: sha(SCAN), size: SCAN.length }, Readable.from([SCAN]));
    const outboxDir = path.join(root, 'state', 'blob-outbox');
    const cacheDir = path.join(root, 'state', 'blob-cache');
    const queuedA = Buffer.from('a synthetic photo still waiting to upload');
    const queuedB = Buffer.from('another synthetic photo still waiting');
    await (await localStore(outboxDir)).put({ sha256: sha(queuedA), size: queuedA.length }, Readable.from([queuedA]));
    await (await localStore(outboxDir)).put({ sha256: sha(queuedB), size: queuedB.length }, Readable.from([queuedB]));
    await mkdir(cacheDir, { recursive: true });
    await commitRecords([queuedA, queuedB]);

    // While the bucket is listed, the server sends queuedB and moves it into the cache (the promote race).
    let offline = false;
    const remote: BlobStore = {
      ...bucket,
      list: async function* () {
        if (offline) throw new BlobUnavailableError('blob store list failed (test double)');
        const from = path.join(outboxDir, blobKey(sha(queuedB)));
        const to = path.join(cacheDir, blobKey(sha(queuedB)));
        await mkdir(path.dirname(to), { recursive: true });
        await rename(from, to);
        yield* bucket.list();
      },
    };
    const source = createOutboxUnionSource(remote, { outboxDir, cacheDir });
    const result = await exportArchive({ repoRoot: repo, outDir: path.join(root, 'with-queue'), blobSource: source });
    expect(result.manifest.blobs.map((b) => b.sha256).sort()).toEqual([sha(SCAN), sha(queuedA), sha(queuedB)].sort());
    for (const b of [SCAN, queuedA, queuedB]) expect((await readFile(path.join(root, 'with-queue', blobKey(sha(b))))).equals(b)).toBe(true);
    // Read only: the outbox copy of queuedA is still there.
    expect((await readFile(path.join(outboxDir, blobKey(sha(queuedA))))).equals(queuedA)).toBe(true);

    offline = true;
    await expect(exportArchive({ repoRoot: repo, outDir: path.join(root, 'offline'), blobSource: createOutboxUnionSource(remote, { outboxDir, cacheDir }) })).rejects.toBeInstanceOf(BlobUnavailableError);
  });

  it('backup:export --with-blobs (the CLI itself, S3 settings) includes the upload queue read only, and refuses when it cannot read it', async () => {
    const { endpoint, server } = await fakeBucket(new Map([[blobKey(sha(SCAN)), SCAN]]));
    try {
      const state = path.join(root, 'server-state');
      process.env.OTLET_BLOB_DRIVER = 's3';
      process.env.OTLET_S3_ENDPOINT = endpoint;
      process.env.OTLET_S3_BUCKET = 'test-bucket';
      process.env.OTLET_S3_REGION = 'auto';
      process.env.OTLET_S3_ACCESS_KEY_ID = 'test-key';
      process.env.OTLET_S3_SECRET_ACCESS_KEY = 'test-secret';

      // A shell without the server's OTLET_STATE_DIR: the queue folder isn't there, so the export refuses.
      process.env.OTLET_STATE_DIR = path.join(root, 'elsewhere');
      await exportMain(['--repo', repo, '--out', path.join(root, 'refused'), '--with-blobs']);
      expect(process.exitCode).toBe(1);
      expect(out.join('')).toContain('the upload queue (blob-outbox in the state folder) could not be read (ENOENT)');
      expect(await stat(path.join(root, 'refused', 'manifest.json')).catch(() => null)).toBeNull();
      process.exitCode = 0;
      // A setup whose server never ran: accepted when asked.
      await exportMain(['--repo', repo, '--out', path.join(root, 'no-queue'), '--with-blobs', '--allow-missing-queue']);
      expect(process.exitCode ?? 0).toBe(0);

      // The server's state folder, with one file still waiting to upload (only there).
      process.env.OTLET_STATE_DIR = state;
      const queued = Buffer.from('a synthetic photo only the upload queue holds');
      await (await localStore(path.join(state, 'blob-outbox'))).put({ sha256: sha(queued), size: queued.length }, Readable.from([queued]));
      await commitRecords([queued]);
      const full = path.join(root, 'cli-full');
      await exportMain(['--repo', repo, '--out', full, '--with-blobs']);
      expect(process.exitCode ?? 0).toBe(0);
      const manifest = JSON.parse(await readFile(path.join(full, 'manifest.json'), 'utf8')) as { blobs: Array<{ sha256: string }> };
      expect(manifest.blobs.map((b) => b.sha256).sort()).toEqual([sha(SCAN), sha(queued)].sort());
      expect((await readFile(path.join(full, blobKey(sha(queued))))).equals(queued)).toBe(true);
      // Read only: the queued file stays, and nothing was recorded in the state folder.
      expect((await readFile(path.join(state, 'blob-outbox', blobKey(sha(queued))))).equals(queued)).toBe(true);
      expect(await stat(path.join(state, 'state-owner.json')).catch(() => null)).toBeNull();
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  async function localStore(dir: string) {
    await mkdir(dir, { recursive: true });
    return createBlobStore({ driver: 'local', dir } as Parameters<typeof createBlobStore>[0], { dataRepoRoot: repo });
  }

  it('a full export restores into a new, empty store; a data-only export says what it leaves out', async () => {
    const oldStore = path.join(root, 'old-store');
    await (await localStore(oldStore)).put({ sha256: sha(SCAN), size: SCAN.length }, Readable.from([SCAN]));
    process.env.OTLET_BLOB_DRIVER = 'local';
    process.env.OTLET_BLOB_DIR = oldStore;

    const full = path.join(root, 'full');
    await exportMain(['--repo', repo, '--out', full, '--with-blobs']);
    expect(process.exitCode ?? 0).toBe(0);
    const manifest = JSON.parse(await readFile(path.join(full, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    expect(manifest).toMatchObject({ blobs_mode: 'full', blobs_referenced: 1, blobs: [{ sha256: sha(SCAN), size: SCAN.length }] });
    expect(out.join('')).toContain('full export: 1 files from the blob store (all 1 the records need)');

    // The new system: its own, empty store.
    const newStore = path.join(root, 'new-store');
    process.env.OTLET_BLOB_DIR = newStore;
    await mkdir(newStore);
    await importMain(['--from', full, '--to', path.join(root, 'restored')]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(await (await localStore(newStore)).has(sha(SCAN))).toBe(true);
    expect(out.join('')).toContain('files: 1 written to the blob store, 0 already there, 0 skipped');

    const dataOnly = path.join(root, 'data-only');
    await exportMain(['--repo', repo, '--out', dataOnly]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(JSON.parse(await readFile(path.join(dataOnly, 'manifest.json'), 'utf8'))).toMatchObject({ blobs_mode: 'data-only', blobs: [] });
    expect(out.join('')).toContain('data-only export: the 1 files the records need are NOT included; add --with-blobs');
  });

  it('--with-blobs without a configured store is a usage error; --skip-blobs restores git only', async () => {
    await exportMain(['--repo', repo, '--out', path.join(root, 'x'), '--with-blobs']);
    expect(process.exitCode).toBe(1);
    expect(out.join('')).toContain('--with-blobs needs a blob store');
    process.exitCode = 0;

    const oldStore = path.join(root, 'old-store');
    await (await localStore(oldStore)).put({ sha256: sha(SCAN), size: SCAN.length }, Readable.from([SCAN]));
    process.env.OTLET_BLOB_DRIVER = 'local';
    process.env.OTLET_BLOB_DIR = oldStore;
    const full = path.join(root, 'full');
    await exportMain(['--repo', repo, '--out', full, '--with-blobs']);
    delete process.env.OTLET_BLOB_DRIVER;
    delete process.env.OTLET_BLOB_DIR;

    // No store here: refused unless the blobs are skipped.
    await importMain(['--from', full, '--to', path.join(root, 'r1')]);
    expect(process.exitCode).toBe(1);
    expect(out.join('')).toContain('no_blob_sink');
    process.exitCode = 0;
    await importMain(['--from', full, '--to', path.join(root, 'r2'), '--skip-blobs']);
    expect(process.exitCode ?? 0).toBe(0);
    expect(out.join('')).toContain('0 written to the blob store, 0 already there, 1 skipped');
  });
});
