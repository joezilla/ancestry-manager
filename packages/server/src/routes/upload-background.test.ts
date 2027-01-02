import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import FormData from 'form-data';
import type { FastifyInstance } from 'fastify';
import { BlobUnavailableError, blobKey, createCachedBlobStore, createLocalBlobStore, readEntity, type BlobStore, type CachedBlobStore } from '@otlet/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { ERROR_TYPES } from '../problem-details.js';
import type { BlobQueueResponse, HealthResponse } from './health.js';

/**
 * Uploads answer from the local outbox; the remote fills in the background.
 * The remote is a real local-driver folder behind a double whose puts stall
 * (never resolve until released) or are paced by the test (one completes
 * after each answer, standing in for the 5 s-per-put remote without waiting
 * on the wall clock), and which counts every call.
 */

const DAY = 24 * 60 * 60 * 1000;
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);

/** A distinct 1 MB "image": a valid PNG followed by random bytes (sniffs as PNG; unique sha256). */
const megabyteImage = (): Buffer => Buffer.concat([PNG_1X1, randomBytes(1024 * 1024 - PNG_1X1.length)]);

/** A real, drawable PNG with noise (about 0.5 MB), distinct per seed. */
async function drawablePng(seed: number): Promise<Buffer> {
  const { createCanvas } = await import('@napi-rs/canvas');
  const c = createCanvas(420, 320);
  const g = c.getContext('2d');
  const img = g.createImageData(420, 320);
  const noise = randomBytes(img.data.length);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = noise[i]!;
    img.data[i + 1] = (noise[i + 1]! + seed) & 0xff;
    img.data[i + 2] = noise[i + 2]!;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c.encode('png');
}

const p95 = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(s.length * 0.95) - 1)] ?? 0;
};

interface RemoteLog {
  calls: Array<{ method: string; at: number }>;
  putsCompleted: number[];
  /** Per blob: when its put completed. */
  putDone: Map<string, number>;
  release: () => void;
  /** `paced`: let the oldest waiting put complete. */
  releaseOne: () => void;
}

/** `stall`: puts never finish until `release()`; `paced`: each put waits until `releaseOne()` lets it through. */
function slowRemote(inner: BlobStore, mode: 'stall' | 'paced'): { remote: BlobStore; log: RemoteLog } {
  let releaseAll!: () => void;
  const released = new Promise<void>((r) => (releaseAll = r));
  const waiting: Array<() => void> = [];
  let credits = 0;
  const log: RemoteLog = {
    calls: [],
    putsCompleted: [],
    putDone: new Map(),
    release: () => releaseAll(),
    releaseOne: () => {
      const next = waiting.shift();
      if (next) next();
      else credits += 1;
    },
  };
  const rec = <T>(method: string, f: () => Promise<T>): Promise<T> => {
    log.calls.push({ method, at: performance.now() });
    return f();
  };
  const wait = (signal?: AbortSignal): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      void released.then(() => resolve());
      if (mode === 'paced') {
        if (credits > 0) {
          credits -= 1;
          resolve();
        } else waiting.push(resolve);
      }
      signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
  const remote: BlobStore = {
    driver: 's3',
    has: (s) => rec('has', () => inner.has(s)),
    stat: (s) => rec('stat', () => inner.stat(s)),
    get: (s, r) => rec('get', () => inner.get(s, r)),
    open: (s) => rec('open', () => inner.open(s)),
    put: (ref, data, o) =>
      rec('put', async () => {
        await wait(o?.signal);
        const r = await inner.put(ref, data, o);
        log.putsCompleted.push(performance.now());
        log.putDone.set(ref.sha256, performance.now());
        return r;
      }),
    write: (s, n, d) => rec('write', () => inner.write(s, n, d)),
    list: () => {
      log.calls.push({ method: 'list', at: performance.now() });
      return inner.list();
    },
    delete: (s) => rec('delete', () => inner.delete(s)),
    signedUrl: async (s) => {
      log.calls.push({ method: 'signedUrl', at: performance.now() });
      return `https://files.example.test/${s}?signature=x`;
    },
    getDerived: (s, v) => rec('getDerived', () => inner.getDerived(s, v)),
    putDerived: (s, v, d, c) => rec('putDerived', () => inner.putDerived(s, v, d, c)),
  };
  return { remote, log };
}

describe('uploads answer from the local outbox', () => {
  let root: string;
  let h: Harness;
  let app: FastifyInstance;
  let cache: CachedBlobStore;
  let inner: BlobStore;
  let log: RemoteLog;

  async function setup(mode: 'stall' | 'paced', extra: { freeSpace?: () => Promise<number>; minFree?: number } = {}): Promise<void> {
    root = await mkdtemp(path.join(tmpdir(), 'otlet-upload-bg-'));
    inner = await createLocalBlobStore({ dir: path.join(root, 'remote') });
    const slow = slowRemote(inner, mode);
    log = slow.log;
    cache = await createCachedBlobStore(slow.remote, {
      cacheDir: path.join(root, 'cache'),
      outboxDir: path.join(root, 'outbox'),
      maxBytes: 1 << 30,
      uploadMode: 'background',
      uploadConcurrency: 2,
      stopWaitMs: 100,
      ...(extra.freeSpace ? { freeSpace: extra.freeSpace } : {}),
    });
    h = await makeHarness({ blobStore: cache });
    h.ctx.blobCache = cache;
    h.ctx.blobRedirect = true;
    if (extra.minFree !== undefined) h.ctx.blobOutboxMinFreeBytes = extra.minFree;
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    cache.start();
  }

  beforeEach(() => {
    root = '';
  });
  afterEach(async () => {
    if (!root) return;
    log.release();
    await app.close();
    await cache.close();
    await h.close();
    await rm(root, { recursive: true, force: true });
  });

  async function httpUpload(file: Buffer, filename = 'scan.png'): Promise<{ status: number; body: Record<string, unknown>; ms: number }> {
    const form = new FormData();
    form.append('file', file, { filename, contentType: 'image/png' });
    const payload = form.getBuffer();
    const headers = form.getHeaders();
    const t0 = performance.now();
    const res = await app.inject({ method: 'POST', url: '/api/upload_attachment', payload, headers });
    return { status: res.statusCode, body: res.json() as Record<string, unknown>, ms: performance.now() - t0 };
  }

  async function mcpUpload(file: Buffer, filename = 'photo.png'): Promise<{ ok: boolean; body: Record<string, unknown>; ms: number }> {
    const content_base64 = file.toString('base64');
    const t0 = performance.now();
    const r = await h.call('upload_attachment', { filename, content_base64 });
    return { ...r, ms: performance.now() - t0 };
  }

  /**
   * 50 HTTP + 50 MCP uploads of 1 MB images; each answers fast, and nothing on
   * the way asks the remote. `afterEach` runs after every answer (the paced
   * variant lets one put complete there). Returns the p95s and, per blob, when
   * its answer arrived.
   */
  async function fastUploads(afterEach: () => void = () => undefined): Promise<{ http: number; mcp: number; answered: Map<string, number> }> {
    const httpMs: number[] = [];
    const mcpMs: number[] = [];
    const answered = new Map<string, number>();
    for (let i = 0; i < 50; i++) {
      const r = await httpUpload(megabyteImage());
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ storage: 'blob', blob_state: 'queued' });
      httpMs.push(r.ms);
      answered.set(String(r.body.sha256), performance.now());
      afterEach();
    }
    for (let i = 0; i < 50; i++) {
      const r = await mcpUpload(megabyteImage());
      expect(r.ok, JSON.stringify(r.body)).toBe(true);
      expect(r.body).toMatchObject({ storage: 'blob', blob_state: 'queued' });
      mcpMs.push(r.ms);
      answered.set(String(r.body.sha256), performance.now());
      afterEach();
    }
    // Nothing on the request path asks the remote: no stat or has at all; puts are the drainer's.
    expect(log.calls.filter((c) => c.method === 'stat' || c.method === 'has')).toEqual([]);
    expect(log.calls.every((c) => c.method === 'put')).toBe(true);
    // No answer waited for its own blob's send: a blob's put only ever completes after its answer.
    for (const [sha256, doneAt] of log.putDone) expect(doneAt).toBeGreaterThan(answered.get(sha256) ?? Number.NEGATIVE_INFINITY);
    return { http: p95(httpMs), mcp: p95(mcpMs), answered };
  }

  /** The shipped path: the free-space guard on (2 GiB floor) over a volume reporting plenty. */
  const guardOn = { freeSpace: async () => 500 * 1024 ** 3, minFree: 2 * 1024 ** 3 };

  it('AC 1 (stalled remote): 50 HTTP and 50 MCP uploads each answer with p95 under 300 ms', async () => {
    await setup('stall', guardOn);
    const { http, mcp, answered } = await fastUploads();
    process.stdout.write(`[p95] stalled remote: HTTP ${http.toFixed(1)} ms, MCP ${mcp.toFixed(1)} ms\n`);
    expect(http).toBeLessThan(300);
    expect(mcp).toBeLessThan(300);
    // No put completed before the last answer, and the drainer keeps to its limit of 2.
    const lastAnswer = Math.max(...answered.values());
    expect(log.putsCompleted.filter((t) => t <= lastAnswer)).toEqual([]);
    expect(log.calls.length).toBeLessThanOrEqual(2);
    const st = (await app.inject({ method: 'GET', url: '/api/health' })).json() as HealthResponse;
    expect(st.blob_store.outbox).toMatchObject({ pending: 100, in_flight: 2, stuck: 0, online: true, sent_last_10_min: 0 });
  }, 120_000);

  it('AC 1 (a slow remote whose puts complete while uploads keep coming): the same bound holds', async () => {
    await setup('paced', guardOn);
    // One put completes after each answer: sends finish, move into the cache and the next start, all during the uploads.
    const { http, mcp, answered } = await fastUploads(() => log.releaseOne());
    process.stdout.write(`[p95] slow remote, sends completing meanwhile: HTTP ${http.toFixed(1)} ms, MCP ${mcp.toFixed(1)} ms\n`);
    expect(http).toBeLessThan(300);
    expect(mcp).toBeLessThan(300);
    const lastAnswer = Math.max(...answered.values());
    expect(log.putsCompleted.filter((t) => t <= lastAnswer).length).toBeGreaterThan(10);
    log.release();
    await cache.drainNow();
    expect((await cache.outboxStatus()).pending).toBe(0);
  }, 120_000);

  it('AC 10: thumbnails of 20 pending images render locally (zero remote calls, p95 under 1 s) while 50 uploads are queued; serving streams locally', async () => {
    await setup('stall');
    for (let i = 0; i < 50; i++) expect((await httpUpload(megabyteImage())).status).toBe(200);
    const ids: string[] = [];
    let batch: string | undefined;
    for (let i = 0; i < 20; i++) {
      const png = await drawablePng(i);
      const up = await mcpUpload(png, `page-${i}.png`);
      expect(up.ok, JSON.stringify(up.body)).toBe(true);
      const { attachment_id, kind, mime, sha256, size_bytes, original_filename } = up.body;
      batch ??= String(up.body.batch_id);
      const c = await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, original_filename, _batch_id: batch, _provenance: PROV });
      expect(c.ok, JSON.stringify(c.body)).toBe(true); // create_attachment works on a queued blob
      ids.push(String(attachment_id));
    }
    // Bulk approve the upload batch while the remote is stalled.
    const approved = await h.call('bulk_approve_staged_writes', { batch_id: batch, human_reasoning: 'ok' });
    expect(approved.ok, JSON.stringify(approved.body)).toBe(true);
    for (const id of ids) expect((await readEntity(h.ctx.dataRepoRoot, 'attachment', id)).frontmatter).toMatchObject({ storage: 'blob' });
    expect((await cache.outboxStatus()).pending).toBe(70);

    const callsBefore = log.calls.length;
    const ms: number[] = [];
    for (const id of ids) {
      const t0 = performance.now();
      const r = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${id}` });
      ms.push(performance.now() - t0);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.headers['content-type']).toMatch(/^image\//);
    }
    expect(log.calls.slice(callsBefore)).toEqual([]); // zero remote calls for pending blobs' thumbnails
    const served = await app.inject({ method: 'GET', url: `/api/serve_attachment/${ids[0]}` });
    expect(served.statusCode).toBe(200); // streamed from the outbox, no 302 to file storage
    expect(served.headers.location).toBeUndefined();
    const ranged = await app.inject({ method: 'GET', url: `/api/serve_attachment/${ids[1]}`, headers: { range: 'bytes=0-9' } });
    expect(ranged.statusCode).toBe(206);
    expect(log.calls.slice(callsBefore)).toEqual([]);
    process.stdout.write(`[p95] thumbnails of pending images: ${p95(ms).toFixed(1)} ms\n`);
    expect(p95(ms)).toBeLessThan(1000);
  }, 180_000);

  it('AC 3 / 14: the queued blob shows in /api/blob_queue with its state; released, it becomes stored', async () => {
    await setup('stall');
    const up = await httpUpload(megabyteImage());
    const q = (await app.inject({ method: 'GET', url: '/api/blob_queue' })).json() as BlobQueueResponse;
    expect(q.queued).toHaveLength(1);
    expect(q.queued[0]).toMatchObject({ sha256: up.body.sha256, attempts: 0 });
    expect(['waiting', 'sending']).toContain(q.queued[0]!.state);
    log.release();
    await cache.drainNow();
    expect(cache.isQueued(String(up.body.sha256))).toBe(false);
    expect(await inner.has(String(up.body.sha256))).toBe(true);
    // Uploading the same bytes again re-queues the cached copy (no remote call); the drainer then checks the remote.
    const callsBefore = log.calls.length;
    const again = await httpUpload(await readAllFrom(inner, String(up.body.sha256)));
    expect(again.body.blob_state).toBe('queued');
    await cache.drainNow();
    expect(cache.isQueued(String(up.body.sha256))).toBe(false);
    expect(log.calls.slice(callsBefore).map((c) => c.method)).toEqual(['put']);
  }, 60_000);

  it('AC 11: a queued blob with no record, older than the grace period, is never offered or deleted; the ledger notes every upload', async () => {
    await setup('stall');
    const orphan = Buffer.from('an old file only file storage has');
    await inner.put({ sha256: sha(orphan), size: orphan.length }, Readable.from([orphan]));
    const old = new Date(Date.now() - 30 * DAY);
    await utimes(path.join(root, 'remote', blobKey(sha(orphan))), old, old);
    const queued = Buffer.from('a queued file nobody references yet');
    await cache.put({ sha256: sha(queued), size: queued.length }, Readable.from([queued]));
    await utimes(path.join(root, 'outbox', blobKey(sha(queued))), old, old);
    expect(cache.isQueued(sha(queued))).toBe(true);
    const unref = (await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' })).json() as { deletable: Array<{ sha256: string }> };
    expect(unref.deletable.map((b) => b.sha256)).toEqual([sha(orphan)]);
    const del = await app.inject({
      method: 'POST',
      url: '/api/blobs/delete_unreferenced',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ sha256s: [sha(orphan), sha(queued)], confirmed: true }),
    });
    expect(del.statusCode, del.body).toBe(200);
    expect(((del.json() as { deleted: Array<{ sha256: string }> }).deleted).map((d) => d.sha256)).toEqual([sha(orphan)]);
    expect(cache.isQueued(sha(queued))).toBe(true);
    expect(await cache.has(sha(queued))).toBe(true);
    // Uploads (deduplicated ones too) are noted in the ledger inside the gate.
    const img = megabyteImage();
    await httpUpload(img);
    await httpUpload(img);
    const ledger = await import('node:fs/promises').then((f) => f.readFile(path.join(h.ctx.dataRepoRoot, '.otlet-state', 'blob-uploads.log'), 'utf8'));
    expect(ledger.split('\n').filter((l) => l.includes(sha(img)))).toHaveLength(2);
  }, 60_000);

  it('AC 13: a disk below the free-space floor answers 507 insufficient_storage and leaves nothing behind', async () => {
    let free = 10 * 1024 ** 3;
    await setup('stall', { freeSpace: async () => free, minFree: 2 * 1024 ** 3 });
    free = 2 * 1024 ** 3 + 1000; // enough for the floor, not for a 1 MB file on top
    const r = await httpUpload(megabyteImage());
    expect(r.status).toBe(507);
    expect(r.body).toMatchObject({ type: ERROR_TYPES.insufficient_storage, status: 507 });
    expect(String(r.body.detail)).toContain("This server's disk is full; nothing was stored.");
    free = 100; // below the floor: refused before the body is read
    const m = await mcpUpload(megabyteImage());
    expect(m.ok).toBe(false);
    expect(m.body).toMatchObject({ type: ERROR_TYPES.insufficient_storage });
    expect(await readdir(path.join(h.ctx.dataRepoRoot, '.otlet-state', 'upload-tmp')).catch(() => [])).toEqual([]);
    expect((await cache.outboxStatus()).pending).toBe(0);
    free = 10 * 1024 ** 3;
    expect((await httpUpload(megabyteImage())).status).toBe(200);
    const health = (await app.inject({ method: 'GET', url: '/api/health' })).json() as HealthResponse;
    expect(health.blob_store.outbox?.free_bytes).toBe(free);
  }, 60_000);

  it('AC 13: ENOSPC from the outbox write answers 507 and leaves no queued file', async () => {
    await setup('stall');
    cache.put = async (_ref, data) => {
      data.destroy();
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    };
    const r = await httpUpload(megabyteImage());
    expect(r.status).toBe(507);
    expect(r.body).toMatchObject({ type: ERROR_TYPES.insufficient_storage });
    expect((await cache.outboxStatus()).pending).toBe(0);
    expect(await readdir(path.join(h.ctx.dataRepoRoot, '.otlet-state', 'upload-tmp')).catch(() => [])).toEqual([]);
  }, 30_000);

  it('a stuck upload shows in health and the queue with its reason', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'otlet-upload-bg-'));
    inner = await createLocalBlobStore({ dir: path.join(root, 'remote') });
    const slow = slowRemote(inner, 'stall');
    log = slow.log;
    const refusing: BlobStore = {
      ...slow.remote,
      put: async (_r, data) => {
        data.destroy();
        throw new BlobUnavailableError('blob store put failed (AccessDenied, HTTP 403)', { cause: { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } } });
      },
    };
    cache = await createCachedBlobStore(refusing, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 1 << 20, uploadMode: 'background' });
    h = await makeHarness({ blobStore: cache });
    h.ctx.blobCache = cache;
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    const up = await httpUpload(megabyteImage());
    expect(up.body.blob_state).toBe('queued');
    await cache.drainNow();
    await cache.drainNow(); // the refusal repeats: now it is stuck
    const health = (await app.inject({ method: 'GET', url: '/api/health' })).json() as HealthResponse;
    expect(health.blob_store.outbox).toMatchObject({ pending: 1, stuck: 1, online: true });
    expect(health.blob_store.outbox?.stuck_reason).toContain('AccessDenied');
    const q = (await app.inject({ method: 'GET', url: '/api/blob_queue' })).json() as BlobQueueResponse;
    expect(q.queued[0]).toMatchObject({ state: 'stuck', attempts: 2, last_error: expect.stringContaining('HTTP 403') });
    // With names: the lookup runs (a file nobody has attached yet has no name).
    const named = (await app.inject({ method: 'GET', url: '/api/blob_queue?names=1' })).json() as BlobQueueResponse;
    expect(named.queued[0]).toMatchObject({ sha256: up.body.sha256, state: 'stuck' });
    expect(named.queued[0]).not.toHaveProperty('name');
    expect(named.stuck).toHaveLength(1);
    // An index that can't answer (busy, not built) never fails the whole list.
    const db = h.ctx.index.db as unknown as { prepare: unknown };
    const realPrepare = db.prepare;
    db.prepare = () => {
      throw new Error('database is locked');
    };
    try {
      const r = await app.inject({ method: 'GET', url: '/api/blob_queue?names=1' });
      expect(r.statusCode, r.body).toBe(200);
    } finally {
      db.prepare = realPrepare;
    }
  }, 30_000);

  it('AC 13: free space the volume cannot tell (0) is "unknown": uploads go through; re-storing bytes already here needs no new space', async () => {
    let free = 0;
    await setup('stall', { freeSpace: async () => free, minFree: 2 * 1024 ** 3 });
    const img = megabyteImage();
    expect((await httpUpload(img)).status).toBe(200);
    free = 2 * 1024 ** 3 + 1000; // the floor, but not a 1 MB file on top
    expect((await httpUpload(img)).status).toBe(200); // the same bytes: a dedupe
    expect((await mcpUpload(img)).ok).toBe(true);
    expect((await httpUpload(megabyteImage())).status).toBe(507); // new bytes: refused
  }, 60_000);

  it('AC 13: an HTTP upload refused before its body is read still gets the 507 problem', async () => {
    await setup('stall', { freeSpace: async () => 100, minFree: 2 * 1024 ** 3 });
    const r = await httpUpload(megabyteImage());
    expect(r.status).toBe(507);
    expect(r.body).toMatchObject({ type: ERROR_TYPES.insufficient_storage, status: 507 });
    expect((await cache.outboxStatus()).pending).toBe(0);
  }, 30_000);
});

describe('AC 16: the local driver is unchanged', () => {
  it('uploads leave blob_state out; /api/blob_queue is empty and health has no outbox', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'otlet-upload-local-'));
    const store = await createLocalBlobStore({ dir });
    const h = await makeHarness({ blobStore: store });
    h.ctx.blobOutboxMinFreeBytes = Number.MAX_SAFE_INTEGER; // ignored without an outbox
    const app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    try {
      const up = await h.call('upload_attachment', { filename: 'a.png', content_base64: megabyteImage().toString('base64') });
      expect(up.ok, JSON.stringify(up.body)).toBe(true);
      expect(up.body).toMatchObject({ storage: 'blob' });
      expect(up.body).not.toHaveProperty('blob_state');
      expect((await app.inject({ method: 'GET', url: '/api/blob_queue' })).json()).toEqual({ configured: true, queued: [] });
      const health = (await app.inject({ method: 'GET', url: '/api/health' })).json() as HealthResponse;
      expect(health.blob_store).toEqual({ configured: true, driver: 'local' });
    } finally {
      await app.close();
      await h.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

async function readAllFrom(store: BlobStore, sha256: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of await store.get(sha256)) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}
