import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportArchive } from '../backup/index.js';
import { gitInit } from '../git/commit.js';
import { git } from '../git/exec.js';
import { blobStoreConformance, sha } from './blob-store.conformance.js';
import { createCachedBlobStore, type CachedBlobStore, type CachedBlobStoreOptions } from './cached.js';
import { BlobIntegrityError, BlobUnavailableError } from './errors.js';
import { blobKey } from './keys.js';
import { createLocalBlobStore } from './local.js';
import type { BlobStore } from './types.js';

/**
 * Story 26.3 — the cache + outbox around a remote store. The remote is a
 * REAL store (a local-driver folder here; MinIO in s3.test.ts) behind a
 * small switch that makes every call fail with BlobUnavailableError
 * ("offline") or refuse puts ("refuse") — never a mock of the bytes.
 */

interface Switch {
  offline: boolean;
  refusePuts: boolean;
  /** Puts fail with a plain Error (neither offline nor integrity). */
  failPuts: boolean;
  /** Each put waits this long before going through. */
  delayPutMs: number;
  /** These blobs' next put fails once with BlobUnavailableError. */
  unavailableOnce: Set<string>;
  gets: number;
  /** Put attempts (including failed ones) and puts currently in flight. */
  puts: number;
  putsInFlight: number;
}

function withSwitch(inner: BlobStore): { remote: BlobStore; sw: Switch } {
  const sw: Switch = { offline: false, refusePuts: false, failPuts: false, delayPutMs: 0, unavailableOnce: new Set(), gets: 0, puts: 0, putsInFlight: 0 };
  const down = (): never => {
    throw new BlobUnavailableError('blob store unreachable (test switch)');
  };
  const remote: BlobStore = {
    get driver() {
      return inner.driver;
    },
    has: async (s) => (sw.offline ? down() : inner.has(s)),
    stat: async (s) => (sw.offline ? down() : inner.stat(s)),
    get: async (s, r) => {
      if (sw.offline) down();
      sw.gets += 1;
      return inner.get(s, r);
    },
    open: async (s) => (sw.offline ? down() : inner.open(s)),
    put: async (ref, data, o) => {
      sw.puts += 1;
      sw.putsInFlight += 1;
      try {
        if (sw.delayPutMs) await new Promise((r) => setTimeout(r, sw.delayPutMs));
        if (sw.offline) down();
        if (sw.unavailableOnce.delete(ref.sha256)) down();
        if (sw.refusePuts) throw new BlobIntegrityError(`blob ${ref.sha256}: refused by the test switch`);
        if (sw.failPuts) throw new Error('remote said no (test switch)');
        return await inner.put(ref, data, o);
      } finally {
        sw.putsInFlight -= 1;
      }
    },
    write: async (s, n, d) => (sw.offline ? down() : inner.write(s, n, d)),
    list: async function* () {
      if (sw.offline) down();
      yield* inner.list();
    },
    delete: async (s) => (sw.offline ? down() : inner.delete(s)),
    signedUrl: async (s, o) => (sw.offline ? down() : inner.signedUrl(s, o)),
    getDerived: async (s, v) => (sw.offline ? down() : inner.getDerived(s, v)),
    putDerived: async (s, v, d, c) => (sw.offline ? down() : inner.putDerived(s, v, d, c)),
  };
  return { remote, sw };
}

const bytes = (n: number, seed = 1): Buffer => {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 13 + seed * 29) & 0xff;
  return b;
};
const ref = (b: Buffer) => ({ sha256: sha(b), size: b.length });
async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}
async function walk(d: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

blobStoreConformance({
  name: 'cached store over a local remote',
  largeBytes: 2 * 1024 * 1024,
  signedUrls: false,
  make: async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-cached-'));
    const inner = await createLocalBlobStore({ dir: path.join(root, 'remote') });
    const store = await createCachedBlobStore(inner, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 64 * 1024 * 1024 });
    return {
      store,
      cleanup: async () => {
        await store.close();
        await rm(root, { recursive: true, force: true });
      },
      leftovers: async () => [
        ...(await walk(root)).filter((f) => path.basename(f).startsWith('.tmp-')),
        ...(await walk(path.join(root, 'outbox', 'blobs'))).map((f) => `queued ${path.basename(f)}`),
      ],
      version: async (sha256) => {
        const s = await stat(path.join(root, 'remote', blobKey(sha256)));
        return `${s.ino}:${s.mtimeMs}`;
      },
    };
  },
});

describe('cached store: cache, outbox and drainer (Story 26.3)', () => {
  let root: string;
  let inner: BlobStore;
  let remote: BlobStore;
  let sw: Switch;
  let clock: number;
  const open: CachedBlobStore[] = [];

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-cached-'));
    inner = await createLocalBlobStore({ dir: path.join(root, 'remote') });
    ({ remote, sw } = withSwitch(inner));
    clock = 1_000_000;
  });
  afterEach(async () => {
    for (const s of open.splice(0)) await s.close();
    await rm(root, { recursive: true, force: true });
  });

  async function make(extra: Partial<CachedBlobStoreOptions> = {}): Promise<CachedBlobStore> {
    const s = await createCachedBlobStore(remote, {
      cacheDir: path.join(root, 'cache'),
      outboxDir: path.join(root, 'outbox'),
      maxBytes: 1024 * 1024,
      now: () => (clock += 10),
      backoff: { initialMs: 20, maxMs: 80 },
      indexFlushMs: 5,
      ...extra,
    });
    open.push(s);
    return s;
  }

  it('Story 26.5: a ranged read of an uncached blob comes from the remote at once; the cache fills in the background', async () => {
    const b = bytes(300_000, 5);
    await inner.put(ref(b), Readable.from([b]));
    // Hold the whole-blob download (the fill) until released; ranged reads must not wait for it.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const slowRemote: BlobStore = {
      ...remote,
      get: async (s, range) => {
        if (!range) await held;
        return remote.get(s, range);
      },
    };
    const s = await createCachedBlobStore(slowRemote, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 1024 * 1024 });
    open.push(s);
    const part = await readAll(await s.get(sha(b), { start: 1000, end: 1999 }));
    expect(part.equals(b.subarray(1000, 2000))).toBe(true);
    expect(await s.localPath!(sha(b))).toBeNull(); // not cached yet
    release();
    await waitFor(async () => (await s.localPath!(sha(b))) !== null);
    // Now served from the cache, whole and ranged.
    expect((await readAll(await s.get(sha(b)))).equals(b)).toBe(true);
  });

  it('Story 26.5 review: a background fill skips blobs larger than the cache cap; concurrent ranged misses share one fill', async () => {
    const big = bytes(3000, 8);
    await inner.put(ref(big), Readable.from([big]));
    let wholeGets = 0;
    const counting: BlobStore = {
      ...remote,
      get: async (s, r) => { if (!r) wholeGets += 1; return remote.get(s, r); },
    };
    // Story 35.15 review — a positive signal that the background fill has decided: close() waits
    // for every fill in progress, so a fill that downloaded the big blob would have asked for it.
    const probe = await createCachedBlobStore(counting, { cacheDir: path.join(root, 'cache-probe'), outboxDir: path.join(root, 'outbox-probe'), maxBytes: 1000 });
    open.push(probe);
    await readAll(await probe.get(sha(big), { start: 0, end: 9 }));
    await probe.close();
    expect(wholeGets).toBe(0); // never downloaded: it could not stay in a 1000-byte cache
    const small = await createCachedBlobStore(counting, { cacheDir: path.join(root, 'cache-small'), outboxDir: path.join(root, 'outbox-small'), maxBytes: 1000 });
    open.push(small);
    const b = bytes(500, 9);
    await inner.put(ref(b), Readable.from([b]));
    await Promise.all([readAll(await small.get(sha(b), { start: 0, end: 9 })), readAll(await small.get(sha(b), { start: 10, end: 19 }))]);
    await waitFor(async () => (await small.localPath!(sha(b))) !== null);
    expect(wholeGets).toBe(1);
  });

  it('Story 26.5 review: signing a URL does not mark an offline store as reachable', async () => {
    // Presigning is local: a remote whose signing works while its network is down.
    remote = { ...remote, signedUrl: async () => 'https://r2.example.test/x' };
    const s = await make();
    sw.offline = true;
    await s.stat('f'.repeat(64)).catch(() => undefined);
    expect(s.reachable()).toBe(false);
    await s.signedUrl('a'.repeat(64), { expiresSeconds: 60, contentType: 'application/octet-stream' }).catch(() => undefined);
    expect(s.reachable()).toBe(false);
  });

  it('Story 26.5: localPath gives the outbox copy, then the cache copy; null when only the remote has it', async () => {
    const s = await make();
    const b = bytes(1000, 6);
    sw.offline = true;
    await s.put(ref(b), Readable.from([b]));
    const queued = await s.localPath!(sha(b));
    expect(queued).toContain(path.join('outbox', 'blobs'));
    expect((await readFile(queued!)).equals(b)).toBe(true);
    const other = bytes(1000, 7);
    sw.offline = false;
    await inner.put(ref(other), Readable.from([other]));
    expect(await s.localPath!(sha(other))).toBeNull();
    await readAll(await s.get(sha(other)));
    expect(await s.localPath!(sha(other))).toContain(path.join('cache', 'blobs'));
  });

  it('offline: a cached blob is served, a miss is BlobUnavailableError', async () => {
    const store = await make();
    const a = bytes(100, 1);
    const b = bytes(100, 2);
    await store.put(ref(a), Readable.from([a]));
    await inner.put(ref(b), Readable.from([b])); // only in the remote, never read
    sw.offline = true;
    expect((await readAll(await store.get(sha(a)))).equals(a)).toBe(true);
    await expect(store.get(sha(b))).rejects.toBeInstanceOf(BlobUnavailableError);
  });

  it('offline: put queues (verified), reads come from the outbox; back online the drainer uploads it into the remote and the cache', async () => {
    const store = await make();
    const a = bytes(5000, 3);
    sw.offline = true;
    expect(await store.put(ref(a), Readable.from([a]), { contentType: 'image/jpeg' })).toBe('stored');
    const queued = await store.outboxStatus();
    expect(queued).toMatchObject({ pending: 1, bytes: 5000, failed: 0, online: false });
    expect(queued.oldest).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(queued.last_error).toContain('unreachable');
    expect(await store.has(sha(a))).toBe(true);
    expect((await readAll(await store.get(sha(a), { start: 10, end: 19 }))).equals(a.subarray(10, 20))).toBe(true);
    expect(await store.signedUrl(sha(a), { expiresSeconds: 60, contentType: 'image/jpeg' })).toBeNull();
    // A wrong-bytes put is refused even offline, and nothing is queued for it.
    const c = bytes(10, 4);
    await expect(store.put(ref(c), Readable.from([bytes(10, 5)]))).rejects.toBeInstanceOf(BlobIntegrityError);
    expect((await store.outboxStatus()).pending).toBe(1);

    sw.offline = false;
    await store.drainNow();
    expect(await store.outboxStatus()).toMatchObject({ pending: 0, bytes: 0, online: true });
    expect(await inner.has(sha(a))).toBe(true);
    expect(await walk(path.join(root, 'outbox', 'blobs'))).toEqual([]);
    expect(await stat(path.join(root, 'cache', blobKey(sha(a))))).toBeTruthy();
  });

  it('a restarted store drains what the previous one queued', async () => {
    const first = await make();
    const a = bytes(700, 6);
    sw.offline = true;
    await first.put(ref(a), Readable.from([a]));
    await first.close();
    open.splice(open.indexOf(first), 1);
    sw.offline = false;
    const second = await make();
    expect((await second.outboxStatus()).pending).toBe(1);
    await second.drainNow();
    expect((await second.outboxStatus()).pending).toBe(0);
    expect(await inner.has(sha(a))).toBe(true);
  });

  it('the started drainer backs off while offline and uploads once the remote is back', async () => {
    const store = await make();
    store.start();
    sw.offline = true;
    const a = bytes(300, 7);
    await store.put(ref(a), Readable.from([a]));
    await waitFor(async () => (await store.outboxStatus()).next_attempt !== undefined);
    expect((await store.outboxStatus()).online).toBe(false);
    sw.offline = false;
    await waitFor(async () => (await store.outboxStatus()).pending === 0);
    expect(await inner.has(sha(a))).toBe(true);
    expect((await store.outboxStatus()).online).toBe(true);
  });

  it('a blob the remote refuses is parked in failed/ with a reason, never deleted silently; a refused caller put throws and queues nothing', async () => {
    const store = await make();
    const a = bytes(400, 8);
    sw.offline = true;
    await store.put(ref(a), Readable.from([a]));
    sw.offline = false;
    sw.refusePuts = true;
    await store.drainNow();
    expect(await store.outboxStatus()).toMatchObject({ pending: 0, failed: 1 });
    expect((await readFile(path.join(root, 'outbox', 'failed', sha(a)))).equals(a)).toBe(true);
    expect(await readFile(path.join(root, 'outbox', 'failed', `${sha(a)}.reason.txt`), 'utf8')).toContain('refused');

    const b = bytes(50, 9);
    await expect(store.put(ref(b), Readable.from([b]))).rejects.toBeInstanceOf(BlobIntegrityError);
    expect((await store.outboxStatus()).pending).toBe(0);
    expect(await store.has(sha(b))).toBe(false);
  });

  it('a cached copy of the wrong size is refetched; a remote copy with wrong bytes is never cached', async () => {
    const store = await make();
    const a = bytes(256, 10);
    await store.put(ref(a), Readable.from([a]));
    await writeFile(path.join(root, 'cache', blobKey(sha(a))), 'trunc');
    expect((await readAll(await store.get(sha(a)))).equals(a)).toBe(true);

    const b = bytes(256, 11);
    const key = path.join(root, 'remote', blobKey(sha(b)));
    await mkdir(path.dirname(key), { recursive: true });
    await writeFile(key, bytes(256, 12)); // right size, wrong bytes, written behind the store's back
    await expect(store.get(sha(b))).rejects.toBeInstanceOf(BlobIntegrityError);
    await expect(stat(path.join(root, 'cache', blobKey(sha(b))))).rejects.toThrow();
  });

  it('evicts least-recently-used blobs down to 90 % of the cap; queued blobs are never evicted', async () => {
    const store = await make({ maxBytes: 1000 });
    const [b1, b2, b3, b4, b5] = [1, 2, 3, 4, 5].map((i) => bytes(250, 20 + i)) as [Buffer, Buffer, Buffer, Buffer, Buffer];
    const queued = bytes(300, 30);
    sw.offline = true;
    await store.put(ref(queued), Readable.from([queued]));
    sw.offline = false;
    for (const b of [b1, b2, b3, b4]) await store.put(ref(b), Readable.from([b])); // exactly 1000: no eviction yet
    await readAll(await store.get(sha(b1))); // b1 is now the most recently used
    await store.put(ref(b5), Readable.from([b5])); // 1250 > 1000 → evict to ≤ 900: b2 and b3 go (not just one)
    const cached = async (b: Buffer) => stat(path.join(root, 'cache', blobKey(sha(b)))).then(() => true, () => false);
    expect(await cached(b2)).toBe(false);
    expect(await cached(b3)).toBe(false);
    expect(await cached(b1)).toBe(true);
    expect(await cached(b4)).toBe(true);
    expect(await cached(b5)).toBe(true);
    expect((await store.outboxStatus()).pending).toBe(1);
    // An evicted blob is fetched again from the remote.
    expect((await readAll(await store.get(sha(b2)))).equals(b2)).toBe(true);
  });

  it('the index survives a restart (access times kept); a corrupt index is rebuilt from the folder', async () => {
    const store = await make();
    const a = bytes(64, 40);
    await store.put(ref(a), Readable.from([a]));
    await store.close();
    open.splice(open.indexOf(store), 1);
    const saved = JSON.parse(await readFile(path.join(root, 'cache', 'cache-index.json'), 'utf8')) as { version: number; entries: Record<string, { size: number }> };
    expect(saved.version).toBe(1);
    expect(saved.entries[sha(a)]?.size).toBe(64);
    await writeFile(path.join(root, 'cache', 'cache-index.json'), '{ not json');
    const again = await make();
    sw.offline = true;
    expect((await readAll(await again.get(sha(a)))).equals(a)).toBe(true);
  });

  it('maxBytes 0: nothing is cached, reads stream from the remote, the outbox still works', async () => {
    const store = await make({ maxBytes: 0 });
    const a = bytes(128, 50);
    await store.put(ref(a), Readable.from([a]));
    expect(await walk(path.join(root, 'cache', 'blobs'))).toEqual([]);
    expect(await walk(path.join(root, 'outbox', 'blobs'))).toEqual([]);
    expect((await readAll(await store.get(sha(a), { start: 1, end: 2 }))).equals(a.subarray(1, 3))).toBe(true);
    sw.offline = true;
    const b = bytes(128, 51);
    expect(await store.put(ref(b), Readable.from([b]))).toBe('stored');
    expect((await store.outboxStatus()).pending).toBe(1);
  });

  it('concurrent misses share one download', async () => {
    const store = await make();
    const a = bytes(20_000, 60);
    await inner.put(ref(a), Readable.from([a]));
    const results = await Promise.all([1, 2, 3, 4].map(async () => readAll(await store.get(sha(a)))));
    expect(results.every((r) => r.equals(a))).toBe(true);
    expect(sw.gets).toBe(1);
  });

  it('list is remote ∪ outbox; offline it refuses, so an export never silently misses blobs', async () => {
    const store = await make();
    const a = bytes(10, 70);
    const b = bytes(10, 71);
    await store.put(ref(a), Readable.from([a]));
    sw.offline = true;
    await store.put(ref(b), Readable.from([b]));
    await expect((async () => {
      for await (const _ of store.list()) void _;
    })()).rejects.toBeInstanceOf(BlobUnavailableError);

    const repo = path.join(root, 'data');
    await mkdir(repo);
    await gitInit(repo);
    await writeFile(path.join(repo, 'README.md'), 'synthetic\n');
    await git(repo, ['add', '-A']);
    await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init']);
    await expect(exportArchive({ repoRoot: repo, outDir: path.join(root, 'export'), blobSource: store })).rejects.toBeInstanceOf(BlobUnavailableError);

    sw.offline = false; // queued blob b is listed before it is uploaded
    const listed: string[] = [];
    for await (const x of store.list()) listed.push(x.sha256);
    expect(listed.sort()).toEqual([sha(a), sha(b)].sort());
  });

  it('a failure that is neither offline nor a checksum mismatch keeps the blob queued (caller gets stored), never parked', async () => {
    const store = await make();
    sw.failPuts = true;
    const a = bytes(90, 90);
    expect(await store.put(ref(a), Readable.from([a]))).toBe('stored');
    await store.drainNow();
    expect(await store.outboxStatus()).toMatchObject({ pending: 1, failed: 0 });
    sw.failPuts = false;
    await store.drainNow();
    expect(await store.outboxStatus()).toMatchObject({ pending: 0, failed: 0 });
    expect(await inner.has(sha(a))).toBe(true);
  });

  it('a blob queued while a drain pass runs is uploaded when that pass ends (no restart needed)', async () => {
    const store = await make();
    store.start();
    sw.offline = true;
    const a = bytes(100, 91);
    await store.put(ref(a), Readable.from([a]));
    sw.delayPutMs = 200;
    sw.offline = false;
    await waitFor(async () => sw.putsInFlight > 0); // the drainer is uploading a (slowly)
    const b = bytes(100, 92);
    sw.unavailableOnce.add(sha(b)); // b's own upload attempt fails once, so b is queued mid-pass
    sw.delayPutMs = 0;
    expect(await store.put(ref(b), Readable.from([b]))).toBe('stored');
    await waitFor(async () => (await inner.has(sha(a))) && (await inner.has(sha(b))));
    await waitFor(async () => (await store.outboxStatus()).pending === 0);
  });

  it('put re-uploads a cached blob the remote no longer has', async () => {
    const store = await make();
    const a = bytes(64, 93);
    await store.put(ref(a), Readable.from([a]));
    await inner.delete(sha(a)); // removed from the remote behind the cache's back
    expect(await store.put(ref(a), Readable.from([a]))).toBe('stored');
    expect(await inner.has(sha(a))).toBe(true);
  });

  it('delete waits for an upload of the same blob, so the blob does not come back', async () => {
    const store = await make();
    sw.delayPutMs = 150;
    const a = bytes(64, 94);
    const putting = store.put(ref(a), Readable.from([a]));
    await waitFor(async () => sw.putsInFlight > 0);
    await store.delete(sha(a));
    await putting;
    expect(await inner.has(sha(a))).toBe(false);
    expect(await store.has(sha(a))).toBe(false);
  });

  it('stop() lets the upload in progress finish but starts no new ones', async () => {
    const store = await make();
    sw.offline = true;
    for (const i of [1, 2, 3]) await store.put(ref(bytes(50, 100 + i)), Readable.from([bytes(50, 100 + i)]));
    sw.offline = false;
    sw.delayPutMs = 100;
    store.start();
    await waitFor(async () => sw.putsInFlight > 0);
    await store.stop();
    // Story 35.15 review — first the positive signal: the upload in progress finished (one left the
    // queue). Then a window of 2.5 simulated puts in which a drainer that kept going would have
    // started the next one (a justified delay: a negative check, it can only pass vacuously).
    await waitFor(async () => sw.putsInFlight === 0 && (await store.outboxStatus()).pending === 2);
    const started = sw.puts;
    await new Promise((r) => setTimeout(r, 250));
    expect(sw.puts).toBe(started);
    expect((await store.outboxStatus()).pending).toBe(2);
  });

  it('during a known outage, a put queues without waiting on the remote; health shows offline after a failed read', async () => {
    const store = await make({ backoff: { initialMs: 5000, maxMs: 5000 } });
    store.start();
    sw.offline = true;
    const a = bytes(30, 110);
    await expect(store.get(sha(a))).rejects.toBeInstanceOf(BlobUnavailableError);
    expect((await store.outboxStatus()).online).toBe(false);
    await store.put(ref(a), Readable.from([a]));
    await waitFor(async () => (await store.outboxStatus()).next_attempt !== undefined);
    const attempts = sw.puts;
    const b = bytes(30, 111);
    expect(await store.put(ref(b), Readable.from([b]))).toBe('stored');
    expect(sw.puts).toBe(attempts);
    expect((await store.outboxStatus()).pending).toBe(2);
  });

  it('a queued blob with an unreadable or wrong-shaped meta file still uploads', async () => {
    const store = await make();
    sw.offline = true;
    const a = bytes(40, 120);
    await store.put(ref(a), Readable.from([a]));
    await writeFile(path.join(root, 'outbox', 'meta', `${sha(a)}.json`), JSON.stringify({ queuedAt: 5, contentType: null }));
    sw.offline = false;
    await store.drainNow();
    expect(await inner.has(sha(a))).toBe(true);
    expect((await store.outboxStatus()).pending).toBe(0);
  });

  it('derived files of blobs that are not cached are not cached either (eviction could never remove them)', async () => {
    const store = await make();
    const a = bytes(32, 130);
    await inner.put(ref(a), Readable.from([a]));
    await inner.putDerived(sha(a), 'thumb-256.png', Buffer.from('png'), 'image/png');
    const d = await store.getDerived(sha(a), 'thumb-256.png');
    expect(d && (await readAll(d)).toString()).toBe('png');
    expect(await walk(path.join(root, 'cache', 'derived'))).toEqual([]);
  });

  it('a lowered cap is applied at startup; maxBytes 0 removes an old cache', async () => {
    const first = await make({ maxBytes: 10_000 });
    for (const i of [1, 2, 3, 4]) await first.put(ref(bytes(1000, 140 + i)), Readable.from([bytes(1000, 140 + i)]));
    await first.close();
    open.splice(open.indexOf(first), 1);
    await make({ maxBytes: 2000 });
    expect((await walk(path.join(root, 'cache', 'blobs'))).length).toBeLessThanOrEqual(1);
    await open.pop()?.close();
    await make({ maxBytes: 0 });
    expect(await walk(path.join(root, 'cache', 'blobs'))).toEqual([]);
  });

  it('derived files: cached locally; an upload failure keeps the local copy', async () => {
    const store = await make();
    const a = bytes(10, 80);
    await store.put(ref(a), Readable.from([a]));
    sw.offline = true;
    await store.putDerived(sha(a), 'thumb-256.png', Buffer.from('png'), 'image/png');
    const d = await store.getDerived(sha(a), 'thumb-256.png');
    expect(d && (await readAll(d)).toString()).toBe('png');
  });
});

async function waitFor(cond: () => Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}
