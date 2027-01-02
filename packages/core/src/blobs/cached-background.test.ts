import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha } from './blob-store.conformance.js';
import { createCachedBlobStore, STUCK_AFTER_FAILURES, type CachedBlobStore, type CachedBlobStoreOptions } from './cached.js';
import { BlobUnavailableError, isPermanentRefusal, safeBlobErrorText } from './errors.js';
import { blobKey } from './keys.js';
import { createLocalBlobStore } from './local.js';
import type { BlobStore } from './types.js';

/**
 * Background sending: `put` answers from the outbox, the drainer sends N
 * blobs at once with per-blob backoff, stuck uploads, abortable sends and
 * local-first derived files. The remote is a real local-driver folder behind
 * a controllable double (holds, failures, call counts); never a mock of the bytes.
 */

interface Held {
  sha256: string;
  release: () => void;
}

interface Ctl {
  /** Every remote call, by method. */
  calls: string[];
  /** Hold every put until released. */
  hold: boolean;
  held: Held[];
  /** Put order (sha256), attempts included. */
  putOrder: string[];
  putsInFlight: number;
  maxPutsInFlight: number;
  /** A put of this blob fails with this error (every time). */
  failFor: Map<string, () => unknown>;
  /** Every call but put fails as unreachable (the probe included). */
  unreachable: boolean;
  aborted: number;
}

function controllable(inner: BlobStore): { remote: BlobStore; ctl: Ctl } {
  const ctl: Ctl = { calls: [], hold: false, held: [], putOrder: [], putsInFlight: 0, maxPutsInFlight: 0, failFor: new Map(), unreachable: false, aborted: 0 };
  const gate = <T>(name: string, f: () => Promise<T>): Promise<T> => {
    ctl.calls.push(name);
    return ctl.unreachable ? Promise.reject(new BlobUnavailableError('blob store unreachable (test double)')) : f();
  };
  const remote: BlobStore = {
    driver: 's3',
    has: (s) => gate('has', () => inner.has(s)),
    stat: (s) => gate('stat', () => inner.stat(s)),
    get: (s, r) => gate('get', () => inner.get(s, r)),
    open: (s) => gate('open', () => inner.open(s)),
    put: async (ref, data, o) => {
      ctl.calls.push('put');
      ctl.putOrder.push(ref.sha256);
      ctl.putsInFlight += 1;
      ctl.maxPutsInFlight = Math.max(ctl.maxPutsInFlight, ctl.putsInFlight);
      try {
        const fail = ctl.failFor.get(ref.sha256);
        if (fail) {
          data.destroy();
          throw fail();
        }
        if (ctl.unreachable) {
          data.destroy();
          throw new BlobUnavailableError('blob store put failed (TimeoutError)');
        }
        if (ctl.hold) {
          await new Promise<void>((resolve, reject) => {
            ctl.held.push({ sha256: ref.sha256, release: resolve });
            o?.signal?.addEventListener('abort', () => {
              ctl.aborted += 1;
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            });
          });
        }
        return await inner.put(ref, data, o);
      } finally {
        ctl.putsInFlight -= 1;
      }
    },
    write: (s, n, d) => gate('write', () => inner.write(s, n, d)),
    list: () => inner.list(),
    delete: (s) => gate('delete', () => inner.delete(s)),
    signedUrl: (s, o) => gate('signedUrl', () => inner.signedUrl(s, o)),
    getDerived: (s, v) => gate('getDerived', () => inner.getDerived(s, v)),
    putDerived: (s, v, d, c) => gate('putDerived', () => inner.putDerived(s, v, d, c)),
  };
  return { remote, ctl };
}

const bytes = (n: number, seed = 1): Buffer => {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 7 + seed * 31 + (i >> 8)) & 0xff;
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
/** Whether a store has a derived file (the stream is closed again). */
async function hasDerived(store: BlobStore, sha256: string, variant: string): Promise<boolean> {
  const r = await store.getDerived(sha256, variant);
  r?.destroy();
  return r !== null;
}
async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the condition');
    await new Promise((r) => setTimeout(r, 5));
  }
}
const permanent = (status: number, name: string): BlobUnavailableError =>
  new BlobUnavailableError(`blob store put failed (${name}, HTTP ${status})`, { cause: Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } }) });

describe('cached store in background mode', () => {
  let root: string;
  let inner: BlobStore;
  let remote: BlobStore;
  let ctl: Ctl;
  const open: CachedBlobStore[] = [];

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'otlet-cached-bg-'));
    inner = await createLocalBlobStore({ dir: path.join(root, 'remote') });
    ({ remote, ctl } = controllable(inner));
  });
  afterEach(async () => {
    for (const h of ctl.held.splice(0)) h.release();
    for (const s of open.splice(0)) await s.close();
    await rm(root, { recursive: true, force: true });
  });

  async function make(extra: Partial<CachedBlobStoreOptions> = {}): Promise<CachedBlobStore> {
    const s = await createCachedBlobStore(remote, {
      cacheDir: path.join(root, 'cache'),
      outboxDir: path.join(root, 'outbox'),
      maxBytes: 64 * 1024 * 1024,
      backoff: { initialMs: 20, maxMs: 200 },
      indexFlushMs: 5,
      uploadMode: 'background',
      uploadConcurrency: 2,
      stopWaitMs: 200,
      ...extra,
    });
    open.push(s);
    return s;
  }

  it('put answers from the outbox before the remote put resolves, with no remote call on the way', async () => {
    const s = await make();
    s.start();
    ctl.hold = true;
    const b = bytes(50_000, 1);
    expect(await s.put(ref(b), Readable.from([b]), { contentType: 'image/jpeg' })).toBe('stored');
    expect(ctl.calls).toEqual([]); // nothing on the request path
    expect(s.isQueued(sha(b))).toBe(true);
    expect((await readAll(await s.get(sha(b)))).equals(b)).toBe(true);
    await waitFor(() => ctl.held.length === 1); // the drainer sends it afterwards
    expect(await inner.has(sha(b))).toBe(false);
    ctl.held.shift()!.release();
    await waitFor(() => !s.isQueued(sha(b)));
    expect(await inner.has(sha(b))).toBe(true);
    expect(await stat(path.join(root, 'cache', blobKey(sha(b))))).toBeTruthy();
    expect((await s.outboxStatus()).sent_last_10_min).toBe(1);
  });

  it('a re-upload of a cached blob re-queues it by hard link without a remote call; the drainer checks the remote', async () => {
    const s = await make();
    const b = bytes(4000, 2);
    await s.put(ref(b), Readable.from([b]));
    await s.drainNow();
    expect(s.isQueued(sha(b))).toBe(false);
    await inner.delete(sha(b)); // the bucket lost it (switched, object removed)
    ctl.calls.length = 0;
    expect(await s.put(ref(b), Readable.from([Buffer.from('never read')]))).toBe('existed');
    expect(ctl.calls).toEqual([]);
    expect(s.isQueued(sha(b))).toBe(true);
    const cacheFile = path.join(root, 'cache', blobKey(sha(b)));
    const outboxFile = path.join(root, 'outbox', blobKey(sha(b)));
    expect((await stat(cacheFile)).ino).toBe((await stat(outboxFile)).ino);
    await s.drainNow();
    expect(await inner.has(sha(b))).toBe(true); // uploaded again
    expect(s.isQueued(sha(b))).toBe(false);
    expect(await walk(path.join(root, 'outbox', 'blobs'))).toEqual([]); // the outbox link is gone, the cache copy stays
    expect((await readFile(cacheFile)).equals(b)).toBe(true);
  });

  it('across filesystems (EXDEV), or on any other link error, the bytes the caller sent are stored instead (verified)', async () => {
    const s = await make({ linkFile: async () => Promise.reject(Object.assign(new Error('cross-device link'), { code: 'EXDEV' })) });
    const b = bytes(3000, 3);
    await s.put(ref(b), Readable.from([b]));
    await s.drainNow();
    ctl.calls.length = 0;
    expect(await s.put(ref(b), Readable.from([b]))).toBe('existed');
    expect(ctl.calls).toEqual([]);
    const outboxFile = path.join(root, 'outbox', blobKey(sha(b)));
    expect((await readFile(outboxFile)).equals(b)).toBe(true);
    expect((await stat(outboxFile)).ino).not.toBe((await stat(path.join(root, 'cache', blobKey(sha(b))))).ino);
    await s.drainNow();
    expect(s.isQueued(sha(b))).toBe(false);
  });

  it('sends at most N at once, oldest first; a new upload joins the running drainer', async () => {
    const s = await make({ uploadConcurrency: 3 });
    ctl.hold = true;
    const blobs = Array.from({ length: 10 }, (_, i) => bytes(1000, 10 + i));
    for (const b of blobs) await s.put(ref(b), Readable.from([b]));
    s.start();
    await waitFor(() => ctl.held.length === 3);
    await new Promise((r) => setTimeout(r, 50));
    expect(ctl.putsInFlight).toBe(3);
    // The three oldest (the sends open their files concurrently, so their call order may vary).
    expect(new Set(ctl.putOrder)).toEqual(new Set(blobs.slice(0, 3).map((b) => sha(b))));
    expect((await s.outboxStatus()).in_flight).toBe(3);
    expect(s.queueSnapshot().filter((q) => q.state === 'sending')).toHaveLength(3);
    const late = bytes(1000, 99);
    await s.put(ref(late), Readable.from([late]));
    ctl.hold = false;
    for (const h of ctl.held.splice(0)) h.release();
    await waitFor(async () => (await inner.has(sha(late))) && ctl.putsInFlight === 0 && !s.isQueued(sha(late)));
    await waitFor(() => s.queueSnapshot().length === 0);
    expect(ctl.maxPutsInFlight).toBe(3);
    expect(ctl.putOrder.indexOf(sha(late))).toBeGreaterThanOrEqual(8); // dispatched after the older ones
  });

  it('one blob that keeps timing out backs off alone; the others drain and the store stays online', async () => {
    const s = await make();
    const bad = bytes(500, 40);
    ctl.failFor.set(sha(bad), () => new BlobUnavailableError('blob store put failed (TimeoutError)'));
    await s.put(ref(bad), Readable.from([bad]));
    const good = Array.from({ length: 5 }, (_, i) => bytes(500, 41 + i));
    for (const b of good) await s.put(ref(b), Readable.from([b]));
    s.start();
    await waitFor(() => s.queueSnapshot().length === 1 && (s.queueSnapshot()[0]?.attempts ?? 0) >= 2);
    for (const b of good) expect(await inner.has(sha(b))).toBe(true);
    const st = await s.outboxStatus();
    expect(st).toMatchObject({ online: true, pending: 1 });
    expect(st.next_attempt).toBeUndefined(); // the queue is not paused
    expect(s.queueSnapshot()[0]).toMatchObject({ sha256: sha(bad), last_error: expect.stringContaining('TimeoutError') });
    // Attempts are kept in the meta file (they survive a restart).
    const meta = JSON.parse(await readFile(path.join(root, 'outbox', 'meta', `${sha(bad)}.json`), 'utf8')) as { attempts: number; lastError: string; nextAttemptAt: string };
    expect(meta.attempts).toBeGreaterThanOrEqual(1);
    expect(meta.lastError).toContain('TimeoutError');
    expect(Date.parse(meta.nextAttemptAt)).toBeGreaterThan(0);
  });

  it('a failed send plus a failed probe marks the store offline and pauses the whole queue; back online it drains', async () => {
    const s = await make({ backoff: { initialMs: 100, maxMs: 200 } });
    const blobs = Array.from({ length: 4 }, (_, i) => bytes(300, 50 + i));
    ctl.unreachable = true;
    for (const b of blobs) await s.put(ref(b), Readable.from([b]));
    s.start();
    await waitFor(async () => (await s.outboxStatus()).online === false);
    const st = await s.outboxStatus();
    expect(st.next_attempt).toBeDefined();
    expect(st.last_error).toBeTruthy();
    // Paused: no new sends while the pause lasts, and the outage does not count against the blobs.
    const putsSoFar = ctl.putOrder.length;
    await new Promise((r) => setTimeout(r, 40));
    expect(ctl.putOrder.length).toBe(putsSoFar);
    expect(s.queueSnapshot().every((q) => q.attempts === 0 && q.state !== 'stuck')).toBe(true);
    ctl.unreachable = false;
    await waitFor(() => s.queueSnapshot().length === 0);
    expect((await s.outboxStatus()).online).toBe(true);
  });

  it('a permanent refusal (403) that repeats is stuck: still queued, served and retried at the cap', async () => {
    const s = await make();
    const b = bytes(800, 60);
    ctl.failFor.set(sha(b), () => permanent(403, 'AccessDenied'));
    await s.put(ref(b), Readable.from([b]));
    s.start();
    await waitFor(() => s.queueSnapshot()[0]?.state === 'stuck');
    const st = await s.outboxStatus();
    expect(st).toMatchObject({ pending: 1, stuck: 1, online: true, failed: 0 });
    expect(st.stuck_reason).toContain('AccessDenied');
    const listed: string[] = [];
    for await (const q of s.listQueued()) listed.push(q.sha256);
    expect(listed).toEqual([sha(b)]);
    expect((await readAll(await s.get(sha(b)))).equals(b)).toBe(true);
    const next = Date.parse(s.queueSnapshot()[0]!.next_attempt!);
    expect(next - Date.now()).toBeGreaterThan(100); // the cap (200 ms here), not the first step
    ctl.failFor.clear(); // the owner fixed the bucket policy
    await waitFor(() => s.queueSnapshot().length === 0, 3000);
    expect(await inner.has(sha(b))).toBe(true);
  });

  it(`${STUCK_AFTER_FAILURES} transient failures in a row make a blob stuck (never dropped)`, async () => {
    const s = await make({ backoff: { initialMs: 1, maxMs: 5 } });
    const b = bytes(200, 61);
    ctl.failFor.set(sha(b), () => new Error('connection reset by peer'));
    await s.put(ref(b), Readable.from([b]));
    for (let i = 0; i < STUCK_AFTER_FAILURES; i++) await s.drainNow();
    expect(s.queueSnapshot()[0]).toMatchObject({ state: 'stuck', attempts: STUCK_AFTER_FAILURES });
    expect(s.queueSnapshot()[0]!.last_error).toContain(`failed ${STUCK_AFTER_FAILURES} times`);
    expect(s.isQueued(sha(b))).toBe(true);
  });

  it('bytes damaged in the outbox are caught while read for sending: parked in failed/ with a reason, never uploaded', async () => {
    const s = await make();
    const b = bytes(2000, 62);
    await s.put(ref(b), Readable.from([b]));
    await writeFile(path.join(root, 'outbox', blobKey(sha(b))), bytes(2000, 63)); // same size, other bytes
    await s.drainNow();
    expect(await inner.has(sha(b))).toBe(false);
    expect(await s.outboxStatus()).toMatchObject({ pending: 0, failed: 1 });
    expect(await readFile(path.join(root, 'outbox', 'failed', `${sha(b)}.reason.txt`), 'utf8')).toContain('read back as');
  });

  it('retry state survives a restart; a killed backlog (sends aborted mid-way) resumes and lands once each', async () => {
    const first = await make({ uploadConcurrency: 2 });
    const blobs = Array.from({ length: 20 }, (_, i) => bytes(700, 70 + i));
    for (const b of blobs) await first.put(ref(b), Readable.from([b]));
    ctl.hold = true;
    first.start();
    for (let released = 0; released < 5; ) {
      await waitFor(() => ctl.held.length > 0);
      ctl.held.shift()!.release();
      released += 1;
    }
    await waitFor(() => ctl.held.length === 2); // two more sends hang
    const t0 = Date.now();
    await first.close(); // waits 200 ms, then aborts them
    open.splice(open.indexOf(first), 1);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(ctl.aborted).toBe(2);
    ctl.held.length = 0;
    ctl.hold = false;
    const second = await make();
    expect(second.queueSnapshot().length).toBeGreaterThanOrEqual(13);
    expect(second.queueSnapshot().every((q) => q.attempts === 0)).toBe(true); // an abort is not a failure
    second.start();
    await waitFor(() => second.queueSnapshot().length === 0);
    for (const b of blobs) expect(await inner.has(sha(b))).toBe(true);
    expect(await walk(path.join(root, 'outbox', 'blobs'))).toEqual([]);
    expect((await walk(path.join(root, 'cache', 'blobs'))).length).toBe(20);
  });

  it('attempts and stuck state are read back from meta on start', async () => {
    const first = await make();
    const b = bytes(100, 95);
    ctl.failFor.set(sha(b), () => permanent(413, 'EntityTooLarge'));
    await first.put(ref(b), Readable.from([b]));
    await first.drainNow();
    expect(first.queueSnapshot()[0]).toMatchObject({ state: 'waiting', attempts: 1 }); // one refusal is not yet "stuck"
    await first.drainNow();
    await first.close();
    open.splice(open.indexOf(first), 1);
    const second = await make();
    expect(second.queueSnapshot()[0]).toMatchObject({ state: 'stuck', attempts: 2 });
    expect((await second.outboxStatus()).stuck).toBe(1);
  });

  it('derived files of a queued blob stay local (zero remote calls) and go up after the blob; eviction removes them with it', async () => {
    const s = await make({ maxBytes: 5000 });
    ctl.hold = true;
    const b = bytes(3000, 80);
    await s.put(ref(b), Readable.from([b]));
    ctl.calls.length = 0;
    expect(await s.getDerived(sha(b), 'thumb-256.png')).toBeNull();
    await s.putDerived(sha(b), 'thumb-256.png', Buffer.from('png-bytes'), 'image/png');
    const d = await s.getDerived(sha(b), 'thumb-256.png');
    expect(d && (await readAll(d)).toString()).toBe('png-bytes');
    expect(ctl.calls).toEqual([]);
    s.start();
    await waitFor(() => ctl.held.length === 1);
    ctl.held.shift()!.release();
    await waitFor(() => hasDerived(inner, sha(b), 'thumb-256.png'));
    ctl.hold = false;
    // Another 3000-byte blob pushes the cache over 5000: the first goes, with its derived file.
    const c = bytes(3000, 81);
    await s.put(ref(c), Readable.from([c]));
    await s.drainNow();
    expect(await walk(path.join(root, 'cache', 'derived', sha(b)))).toEqual([]);
    expect(await stat(path.join(root, 'cache', blobKey(sha(b)))).catch(() => null)).toBeNull();
  });

  it('a cached blob\'s derived file is written locally and uploaded in the background', async () => {
    const s = await make();
    const b = bytes(1000, 82);
    await s.put(ref(b), Readable.from([b]));
    await s.drainNow();
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const origPutDerived = remote.putDerived;
    remote.putDerived = async (...a) => {
      await slow;
      return origPutDerived(...a);
    };
    s.start();
    await s.putDerived(sha(b), 'thumb-512.png', Buffer.from('x'), 'image/png'); // does not wait for the remote
    expect((await readAll((await s.getDerived(sha(b), 'thumb-512.png'))!)).toString()).toBe('x');
    release();
    await waitFor(() => hasDerived(inner, sha(b), 'thumb-512.png'));
  });

  it('status comes from the in-memory queue and matches a scan of the outbox folder', async () => {
    const s = await make({ freeSpace: async () => 123_456_789 });
    const blobs = Array.from({ length: 12 }, (_, i) => bytes(100 + i * 10, 100 + i));
    const bad = blobs[3]!;
    ctl.failFor.set(sha(bad), () => permanent(400, 'BadRequest'));
    for (const b of blobs) await s.put(ref(b), Readable.from([b]));
    // Some go up, one gets stuck, one is damaged and parked, one is deleted.
    await writeFile(path.join(root, 'outbox', blobKey(sha(blobs[5]!))), bytes(blobs[5]!.length, 999));
    ctl.hold = false;
    await s.delete(sha(blobs[7]!));
    await s.drainNow();
    await s.drainNow(); // the refusal repeats: stuck
    const more = Array.from({ length: 3 }, (_, i) => bytes(64, 200 + i));
    ctl.unreachable = true;
    for (const b of more) await s.put(ref(b), Readable.from([b]));
    const st = await s.outboxStatus();
    const onDisk = (await walk(path.join(root, 'outbox', 'blobs'))).filter((f) => !path.basename(f).startsWith('.'));
    const sizes = await Promise.all(onDisk.map(async (f) => (await stat(f)).size));
    expect(st.pending).toBe(onDisk.length);
    expect(st.bytes).toBe(sizes.reduce((a, n) => a + n, 0));
    expect(st.pending).toBe(4); // the stuck one + 3 new
    expect(st).toMatchObject({ stuck: 1, failed: 1, in_flight: 0, free_bytes: 123_456_789 });
    expect(new Set(s.queueSnapshot().map((q) => q.sha256))).toEqual(new Set(onDisk.map((f) => path.basename(f))));
  });

  it('a delete racing a send never brings the blob back', async () => {
    const s = await make();
    ctl.hold = true;
    const b = bytes(900, 90);
    await s.put(ref(b), Readable.from([b]));
    s.start();
    await waitFor(() => ctl.held.length === 1);
    const deleting = s.delete(sha(b));
    await new Promise((r) => setTimeout(r, 20));
    ctl.held.shift()!.release();
    await deleting;
    await new Promise((r) => setTimeout(r, 50));
    expect(await inner.has(sha(b))).toBe(false);
    expect(await s.has(sha(b)).catch(() => false)).toBe(false);
    expect(s.isQueued(sha(b))).toBe(false);
  });

  it('error text for status keeps no URLs or paths; 400/403/413 and S3 refusal codes are permanent', () => {
    expect(safeBlobErrorText(new Error("ENOENT: open '/state/blob-outbox/blobs/aa/bb/x'"))).not.toContain('/state');
    expect(safeBlobErrorText(new Error('GET https://acct.r2.example/bucket/key?X-Amz-Signature=abc failed'))).not.toContain('Signature');
    expect(safeBlobErrorText(new Error('blob store put failed (TimeoutError, HTTP 503)'))).toBe('blob store put failed (TimeoutError, HTTP 503)');
    expect(isPermanentRefusal(permanent(403, 'AccessDenied'))).toBe(true);
    expect(isPermanentRefusal(permanent(413, 'X'))).toBe(true);
    expect(isPermanentRefusal(new BlobUnavailableError('x', { cause: { name: 'InvalidAccessKeyId' } }))).toBe(true);
    expect(isPermanentRefusal(new BlobUnavailableError('x', { cause: { name: 'TimeoutError' } }))).toBe(false);
    expect(isPermanentRefusal(permanent(503, 'SlowDown'))).toBe(false);
  });
  it('S3 answers that clear up on their own (RequestTimeout 400, a skewed clock 403, an expired token) are never "refused"', () => {
    expect(isPermanentRefusal(permanent(400, 'RequestTimeout'))).toBe(false);
    expect(isPermanentRefusal(permanent(403, 'RequestTimeTooSkewed'))).toBe(false);
    expect(isPermanentRefusal(permanent(400, 'ExpiredToken'))).toBe(false);
    expect(isPermanentRefusal(new BlobUnavailableError('x', { cause: { Code: 'TokenRefreshRequired', $metadata: { httpStatusCode: 403 } } }))).toBe(false);
    expect(isPermanentRefusal(permanent(403, 'AccessDenied'))).toBe(true);
    expect(isPermanentRefusal(permanent(400, 'EntityTooLarge'))).toBe(true);
  });

  it('a RequestTimeout (HTTP 400) on a slow uplink backs off and retries; it never makes the blob stuck', async () => {
    const s = await make({ backoff: { initialMs: 1, maxMs: 5 } });
    const b = bytes(500, 110);
    ctl.failFor.set(sha(b), () => permanent(400, 'RequestTimeout'));
    await s.put(ref(b), Readable.from([b]));
    for (let i = 0; i < 3; i++) await s.drainNow();
    expect(s.queueSnapshot()[0]).toMatchObject({ state: 'waiting', attempts: 3 });
    ctl.failFor.clear();
    await s.drainNow();
    expect(await inner.has(sha(b))).toBe(true);
  });

  it('a re-upload never trusts a damaged cache copy: it is checked, evicted, and the bytes the caller sent are queued', async () => {
    const s = await make();
    const b = bytes(4000, 111);
    await s.put(ref(b), Readable.from([b]));
    await s.drainNow();
    await inner.delete(sha(b)); // the bucket lost it
    const cacheFile = path.join(root, 'cache', blobKey(sha(b)));
    await writeFile(cacheFile, bytes(4000, 112)); // bit rot: same size, other bytes
    ctl.calls.length = 0;
    expect(await s.put(ref(b), Readable.from([b]))).toBe('existed');
    expect(ctl.calls).toEqual([]); // still no round trip
    const outboxFile = path.join(root, 'outbox', blobKey(sha(b)));
    expect((await readFile(outboxFile)).equals(b)).toBe(true);
    expect(await stat(cacheFile).catch(() => null)).toBeNull(); // the damaged copy left the cache (and its index)
    await s.drainNow();
    expect(s.isQueued(sha(b))).toBe(false);
    expect((await readAll(await inner.get(sha(b)))).equals(b)).toBe(true);
    expect((await readFile(cacheFile)).equals(b)).toBe(true);
    expect(await walk(path.join(root, 'outbox', 'failed'))).toEqual([]);
  });

  it('link limits or permissions (EMLINK, EPERM) fall back to the bytes the caller sent', async () => {
    for (const code of ['EMLINK', 'EPERM', 'EACCES']) {
      const s = await make({ linkFile: async () => Promise.reject(Object.assign(new Error(code), { code })) });
      const b = bytes(1500, code.length + 120);
      await s.put(ref(b), Readable.from([b]));
      await s.drainNow();
      await inner.delete(sha(b));
      expect(await s.put(ref(b), Readable.from([b]))).toBe('existed');
      expect(s.isQueued(sha(b))).toBe(true);
      await s.drainNow();
      expect(await inner.has(sha(b))).toBe(true);
      await s.close();
      open.splice(open.indexOf(s), 1);
    }
  });

  it('when file storage already has the blob, a damaged local copy is checked before it would become the cache copy, and dropped', async () => {
    const s = await make();
    const b = bytes(2500, 113);
    await s.put(ref(b), Readable.from([b]));
    await inner.put(ref(b), Readable.from([b])); // the remote got it another way
    await writeFile(path.join(root, 'outbox', blobKey(sha(b))), bytes(2500, 114));
    await s.drainNow();
    expect(s.isQueued(sha(b))).toBe(false);
    expect(await stat(path.join(root, 'cache', blobKey(sha(b)))).catch(() => null)).toBeNull();
    expect(await walk(path.join(root, 'outbox', 'blobs'))).toEqual([]);
    expect((await readAll(await s.get(sha(b)))).equals(b)).toBe(true); // read through from the remote's good copy
  });

  it('files another writer puts in the outbox (a script, the store being replaced) are found, shown and sent without a restart', async () => {
    const s = await make({ rescanMs: 20 });
    s.start();
    const other = await make(); // same folders, not started (like a sync-mode script or the old store)
    const b = bytes(900, 115);
    ctl.hold = true;
    await other.put(ref(b), Readable.from([b]), { contentType: 'image/png' }); // the running store is not told
    await waitFor(() => s.isQueued(sha(b)));
    expect((await s.outboxStatus()).pending).toBe(1);
    await waitFor(() => ctl.held.length === 1);
    ctl.hold = false;
    ctl.held.shift()!.release();
    await waitFor(() => !s.isQueued(sha(b)));
    expect(await inner.has(sha(b))).toBe(true);
  });

  it('a rescan merges: it keeps entries still in the folder and drops only those really gone', async () => {
    const s = await make();
    const keep = bytes(300, 116);
    const gone = bytes(300, 117);
    await s.put(ref(keep), Readable.from([keep]));
    await s.put(ref(gone), Readable.from([gone]));
    await rm(path.join(root, 'outbox', blobKey(sha(gone)))); // removed by hand
    await s.rescan();
    expect(s.queueSnapshot().map((q) => q.sha256)).toEqual([sha(keep)]);
  });

  it('the startup sweep leaves recent meta files alone (another instance may be writing) and removes old leftovers', async () => {
    const metaDir = path.join(root, 'outbox', 'meta');
    await mkdir(metaDir, { recursive: true });
    const recentTmp = path.join(metaDir, `${'a'.repeat(64)}.json.tmp-123`);
    const recentOrphan = path.join(metaDir, `${'b'.repeat(64)}.json`);
    const oldTmp = path.join(metaDir, `${'c'.repeat(64)}.json.tmp-456`);
    const oldOrphan = path.join(metaDir, `${'d'.repeat(64)}.json`);
    for (const f of [recentTmp, recentOrphan, oldTmp, oldOrphan]) await writeFile(f, '{}');
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    await utimes(oldTmp, old, old);
    await utimes(oldOrphan, old, old);
    await make();
    const left = (await readdir(metaDir)).sort();
    expect(left).toEqual([path.basename(recentTmp), path.basename(recentOrphan)].sort());
  });

  it('a wall clock stepped back does not stall a backing-off blob past the cap', async () => {
    const s = await make({ backoff: { initialMs: 50, maxMs: 200 } });
    const b = bytes(400, 118);
    ctl.failFor.set(sha(b), () => new Error('connection reset by peer'));
    await s.put(ref(b), Readable.from([b]));
    await s.drainNow(); // one failure: due again in about 50 ms (wall clock)
    ctl.failFor.clear();
    const realNow = Date.now.bind(Date);
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => realNow() - 6 * 60 * 60 * 1000); // NTP moves the clock 6 h back
    try {
      s.start();
      await waitFor(() => !s.isQueued(sha(b)), 3000);
    } finally {
      spy.mockRestore();
    }
    expect(await inner.has(sha(b))).toBe(true);
  });

  it('when the cache cannot take a sent file, the outbox copy is dropped (the remote has it) instead of retrying every second', async () => {
    const s = await make();
    const b = bytes(700, 119);
    // A folder where the cache file would go: the move into the cache fails.
    await mkdir(path.join(root, 'cache', blobKey(sha(b)), 'x'), { recursive: true });
    await s.put(ref(b), Readable.from([b]));
    await s.drainNow();
    expect(s.isQueued(sha(b))).toBe(false);
    expect(await inner.has(sha(b))).toBe(true);
    expect(await walk(path.join(root, 'outbox', 'blobs'))).toEqual([]);
    expect(ctl.calls.filter((c) => c === 'put')).toHaveLength(1);
  });

  it('drainNow never runs more sends than the limit, even beside the running drainer', async () => {
    const s = await make({ uploadConcurrency: 2 });
    const blobs = Array.from({ length: 8 }, (_, i) => bytes(600, 130 + i));
    for (const b of blobs) await s.put(ref(b), Readable.from([b]));
    ctl.hold = true;
    s.start();
    await waitFor(() => ctl.held.length === 2);
    const manual = s.drainNow();
    const releaser = setInterval(() => ctl.held.shift()?.release(), 5);
    try {
      await manual;
      await waitFor(() => s.queueSnapshot().length === 0);
    } finally {
      clearInterval(releaser);
    }
    expect(ctl.maxPutsInFlight).toBeLessThanOrEqual(2);
  });

  it('a pending derived file survives a restart and an upload failure; with caching off its local copy goes once sent', async () => {
    const first = await make({ maxBytes: 0 });
    const b = bytes(800, 140);
    await first.put(ref(b), Readable.from([b]));
    await first.putDerived(sha(b), 'thumb-256.png', Buffer.from('thumb'), 'image/png');
    await first.close(); // nothing sent yet
    open.splice(open.indexOf(first), 1);
    expect(await readdir(path.join(root, 'outbox', 'derived-pending', sha(b)))).toEqual(['thumb-256.png']);
    let failures = 1;
    const orig = remote.putDerived;
    remote.putDerived = async (...a) => {
      if (failures-- > 0) throw new BlobUnavailableError('blob store putDerived failed (TimeoutError)');
      return orig(...a);
    };
    const second = await make({ maxBytes: 0, backoff: { initialMs: 10, maxMs: 50 } });
    second.start();
    await waitFor(() => hasDerived(inner, sha(b), 'thumb-256.png'), 5000);
    await waitFor(async () => (await walk(path.join(root, 'outbox', 'derived-pending'))).length === 0);
    await waitFor(async () => (await walk(path.join(root, 'cache', 'derived'))).length === 0);
  });

  it('free space of 0 (a filesystem that cannot tell) counts as unknown, not full', async () => {
    const s = await make({ freeSpace: async () => 0 });
    expect(await s.freeBytes()).toBeNull();
    expect((await s.outboxStatus()).free_bytes).toBeUndefined();
  });
});
