/**
 * Story 26.2 — the conformance suite every BlobStore driver must pass
 * (spec `docs/design/blob-storage-spec.md` §2, tests 1–11). One suite, run
 * by each driver's test file against a real backend (a temp folder for the
 * local driver, a real MinIO for S3 — never a mock).
 *
 * Not compiled into dist (`*.conformance.ts` is excluded in tsconfig).
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { exportArchive, importArchive } from '../backup/index.js';
import { git } from '../git/exec.js';
import { gitInit } from '../git/commit.js';
import { BlobIntegrityError, BlobNotFoundError } from './errors.js';
import type { BlobStore } from './types.js';

export interface ConformanceTarget {
  name: string;
  /** Set to skip the whole suite, with the reason shown in the test name. */
  skipReason?: string | undefined;
  /** A fresh, empty store for one test. */
  make(): Promise<StoreUnderTest>;
  /** Size that forces the driver's large-object path (multipart for S3). */
  largeBytes: number;
  /** Whether `signedUrl` returns real URLs (S3, or a cache over S3). Default: driver === 's3'. */
  signedUrls?: boolean;
}

export interface StoreUnderTest {
  store: BlobStore;
  cleanup: () => Promise<void>;
  /** Driver-level leftovers a failed write must not leave (temp files, open multipart uploads). */
  leftovers?: () => Promise<string[]>;
  /** An identity of the stored object that changes when it is rewritten (inode + mtime, ETag + Last-Modified). */
  version?: (sha256: string) => Promise<string>;
  /** Wait this long before a re-put, so a rewrite would show in `version` (S3 timestamps have 1 s resolution). */
  versionDelayMs?: number;
}

export const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const bytes = (n: number, seed = 1): Buffer => {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed * 7) & 0xff;
  return b;
};
async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}
async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}
/** A stream that yields some bytes, then fails like a dropped client connection (ECONNRESET). */
function failingSource(first: Buffer): Readable {
  let sent = false;
  return new Readable({
    read() {
      if (!sent) {
        sent = true;
        this.push(first);
      } else this.destroy(Object.assign(new Error('source failed mid-stream'), { code: 'ECONNRESET' }));
    },
  });
}

export function blobStoreConformance(target: ConformanceTarget): void {
  const suite = target.skipReason ? describe.skip : describe;
  suite(`BlobStore conformance: ${target.name}${target.skipReason ? ` (skipped: ${target.skipReason})` : ''}`, () => {
    const withStore = (fn: (store: BlobStore) => Promise<void>) => async () => {
      const { store, cleanup } = await target.make();
      try {
        await fn(store);
      } finally {
        await cleanup();
      }
    };

    it('1. put then get round-trips a tiny and a large blob', withStore(async (store) => {
      for (const b of [bytes(1), bytes(target.largeBytes + 123, 2)]) {
        expect(await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]), { contentType: 'application/octet-stream' })).toBe('stored');
        expect((await readAll(await store.get(sha(b)))).equals(b)).toBe(true);
      }
    }), 120_000);

    it('2. a second put of the same blob reports existed, with nothing rewritten', async () => {
      const t = await target.make();
      try {
        const b = bytes(1000);
        await t.store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
        const before = await t.version?.(sha(b));
        if (t.versionDelayMs) await new Promise((r) => setTimeout(r, t.versionDelayMs));
        expect(await t.store.put({ sha256: sha(b), size: b.length }, Readable.from([b]))).toBe('existed');
        if (t.version) expect(await t.version(sha(b))).toBe(before);
        expect((await readAll(await t.store.get(sha(b)))).equals(b)).toBe(true);
      } finally {
        await t.cleanup();
      }
    }, 30_000);

    it('3. wrong bytes or a wrong size are refused and nothing is stored', withStore(async (store) => {
      const b = bytes(500);
      const other = bytes(500, 9);
      await expect(store.put({ sha256: sha(b), size: b.length }, Readable.from([other]))).rejects.toBeInstanceOf(BlobIntegrityError);
      await expect(store.put({ sha256: sha(b), size: b.length + 1 }, Readable.from([b]))).rejects.toBeInstanceOf(BlobIntegrityError);
      await expect(store.put({ sha256: sha(b), size: b.length - 1 }, Readable.from([b]))).rejects.toBeInstanceOf(BlobIntegrityError);
      expect(await store.has(sha(b))).toBe(false);
      expect(await collect(store.list())).toEqual([]);
    }));

    it('4. a source that fails mid-stream leaves nothing visible', withStore(async (store) => {
      const b = bytes(2000);
      await expect(store.put({ sha256: sha(b), size: b.length }, failingSource(b.subarray(0, 700)))).rejects.toThrow();
      expect(await store.has(sha(b))).toBe(false);
      expect(await collect(store.list())).toEqual([]);
    }));

    it('3b/4b. on the large-object path, wrong bytes and a failing source leave nothing behind', async () => {
      const t = await target.make();
      try {
        const n = target.largeBytes + 4096;
        const b = bytes(n, 4);
        const other = bytes(n, 5);
        await expect(t.store.put({ sha256: sha(b), size: n }, Readable.from([other]))).rejects.toBeInstanceOf(BlobIntegrityError);
        const failure = await t.store.put({ sha256: sha(b), size: n }, failingSource(b.subarray(0, 1024 * 1024))).catch((e: unknown) => e);
        // The caller's own stream failed: reported as that failure, not as a store outage.
        expect(String((failure as Error).message)).toContain('source failed mid-stream');
        expect(await t.store.has(sha(b))).toBe(false);
        expect(await collect(t.store.list())).toEqual([]);
        if (t.leftovers) expect(await t.leftovers()).toEqual([]);
      } finally {
        await t.cleanup();
      }
    }, 120_000);

    it('3c. a refused small write leaves no driver leftovers', async () => {
      const t = await target.make();
      try {
        const b = bytes(500);
        await expect(t.store.put({ sha256: sha(b), size: b.length }, Readable.from([bytes(500, 9)]))).rejects.toBeInstanceOf(BlobIntegrityError);
        await expect(t.store.put({ sha256: sha(b), size: b.length }, failingSource(b.subarray(0, 100)))).rejects.toThrow('source failed mid-stream');
        if (t.leftovers) expect(await t.leftovers()).toEqual([]);
      } finally {
        await t.cleanup();
      }
    });

    it('5. range reads: start only, start and end, last byte; an empty blob has no range', withStore(async (store) => {
      const b = bytes(4096, 3);
      await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
      expect((await readAll(await store.get(sha(b), { start: 4000 }))).equals(b.subarray(4000))).toBe(true);
      expect((await readAll(await store.get(sha(b), { start: 10, end: 19 }))).equals(b.subarray(10, 20))).toBe(true);
      expect((await readAll(await store.get(sha(b), { start: 4095, end: 4095 }))).equals(b.subarray(4095))).toBe(true);
      const empty = Buffer.alloc(0);
      expect(await store.put({ sha256: sha(empty), size: 0 }, Readable.from([empty]))).toBe('stored');
      expect((await readAll(await store.get(sha(empty)))).length).toBe(0);
      await expect(store.get(sha(empty), { start: 0 })).rejects.toThrow(RangeError);
      await expect(store.get(sha(b), { start: 4096 })).rejects.toThrow(RangeError);
    }));

    it('6. stat and has for absent and present blobs; get of an absent blob is not-found', withStore(async (store) => {
      const b = bytes(321);
      expect(await store.has(sha(b))).toBe(false);
      expect(await store.stat(sha(b))).toBeNull();
      await expect(store.get(sha(b))).rejects.toBeInstanceOf(BlobNotFoundError);
      await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
      expect(await store.has(sha(b))).toBe(true);
      expect(await store.stat(sha(b))).toEqual({ sha256: sha(b), size: 321 });
    }));

    it('7. list yields exactly the source blobs (no derived blobs, no temporary files)', withStore(async (store) => {
      const a = bytes(10, 1);
      const b = bytes(20, 2);
      await store.put({ sha256: sha(a), size: a.length }, Readable.from([a]));
      await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
      await store.putDerived(sha(a), 'thumb-256.png', Buffer.from('png'), 'image/png');
      // A failed put must not leave anything that list() reports.
      await store.put({ sha256: sha(a), size: 999 }, Readable.from([a])).catch(() => undefined);
      const raw = await collect(store.list());
      // Story 26.4 — each entry may carry when it was stored (ISO), used by GC's grace period.
      for (const e of raw) if (e.modified !== undefined) expect(Number.isNaN(Date.parse(e.modified))).toBe(false);
      expect(raw.every((e) => e.modified !== undefined)).toBe(true);
      const listed = raw.map(({ sha256, size }) => ({ sha256, size })).sort((x, y) => (x.sha256 < y.sha256 ? -1 : 1));
      expect(listed).toEqual([{ sha256: sha(a), size: 10 }, { sha256: sha(b), size: 20 }].sort((x, y) => (x.sha256 < y.sha256 ? -1 : 1)));
    }));

    it('8. delete is idempotent and removes derived files too', withStore(async (store) => {
      const b = bytes(64);
      await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
      await store.putDerived(sha(b), 'thumb-256.png', Buffer.from('png'), 'image/png');
      await store.delete(sha(b));
      await store.delete(sha(b));
      expect(await store.has(sha(b))).toBe(false);
      expect(await store.getDerived(sha(b), 'thumb-256.png')).toBeNull();
    }));

    it('9. derived files round-trip; bad keys are refused before any I/O', withStore(async (store) => {
      const b = bytes(64);
      expect(await store.getDerived(sha(b), 'pdf-p1-256.png')).toBeNull();
      await store.putDerived(sha(b), 'pdf-p1-256.png', Buffer.from('rendered'), 'image/png');
      const d = await store.getDerived(sha(b), 'pdf-p1-256.png');
      expect(d && (await readAll(d)).toString()).toBe('rendered');
      await expect(store.getDerived(sha(b), '../escape')).rejects.toThrow(TypeError);
      await expect(store.has('NOT-A-SHA')).rejects.toThrow(TypeError);
      await expect(store.put({ sha256: 'abc', size: 1 }, Readable.from([Buffer.from('x')]))).rejects.toThrow(TypeError);
    }));

    it('10. signed URLs serve the bytes, honour Range, carry type and filename, and expire (S3 only)', withStore(async (store) => {
      const b = bytes(2048, 5);
      await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
      const url = await store.signedUrl(sha(b), { expiresSeconds: 60, contentType: 'image/png', filename: 'Ölbild 1901.png' });
      if (!(target.signedUrls ?? store.driver === 's3')) {
        expect(url).toBeNull();
        return;
      }
      expect(url).toBeTypeOf('string');
      const full = await fetch(url as string);
      expect(full.status).toBe(200);
      expect(Buffer.from(await full.arrayBuffer()).equals(b)).toBe(true);
      expect(full.headers.get('content-type')).toBe('image/png');
      expect(full.headers.get('content-disposition')).toContain('inline');
      expect(full.headers.get('content-disposition')).toContain("filename*=UTF-8''%C3%96lbild%201901.png");
      const part = await fetch(url as string, { headers: { range: 'bytes=100-199' } });
      expect(part.status).toBe(206);
      expect(Buffer.from(await part.arrayBuffer()).equals(b.subarray(100, 200))).toBe(true);
      const short = await store.signedUrl(sha(b), { expiresSeconds: 1, contentType: 'image/png' });
      await new Promise((r) => setTimeout(r, 2500));
      expect((await fetch(short as string)).status).toBe(403);
      await expect(store.signedUrl(sha(b), { expiresSeconds: 604_801, contentType: 'image/png' })).rejects.toThrow(RangeError);
    }), 30_000);

    it('11. works as the export source and the import sink (Story 26.8 round trip)', async () => {
      const src = await target.make();
      const dst = await target.make();
      const root = await mkdtemp(path.join(tmpdir(), 'ancestry-blob-conf-'));
      try {
        const blobs = [bytes(100, 1), bytes(2000, 2), bytes(5, 3)];
        for (const b of blobs) await src.store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
        const repo = path.join(root, 'data');
        await mkdir(repo);
        await gitInit(repo);
        await writeFile(path.join(repo, 'README.md'), `synthetic ${randomBytes(4).toString('hex')}\n`);
        await git(repo, ['add', '-A']);
        await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init']);
        const out = path.join(root, 'export');
        const { manifest } = await exportArchive({ repoRoot: repo, outDir: out, blobSource: src.store });
        expect(manifest.blobs).toHaveLength(3);
        const report = await importArchive({ exportDir: out, targetDir: path.join(root, 'restored'), blobSink: dst.store });
        expect(report.blobs).toEqual({ written: 3, already_present: 0, total: 3, mode: 'full', skipped: 0, not_in_export: 0 });
        for (const b of blobs) expect((await readAll(await dst.store.get(sha(b)))).equals(b)).toBe(true);
      } finally {
        await rm(root, { recursive: true, force: true });
        await src.cleanup();
        await dst.cleanup();
      }
    }, 60_000);
  });
}
