import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlobNotFoundError, BlobUnavailableError, blobKey, createCachedBlobStore, createLocalBlobStore, type BlobStore } from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';

/**
 * Story 26.5 — serving: Range / 206 / 416, HEAD, Content-Length, ETag lists,
 * If-Range, the S3 redirect and its fallbacks, the never-inline rule and the
 * verified whole-file stream. On a real temp repo with git records (no store)
 * and blob records (a real local store).
 */

// A PNG header (so upload sniffing accepts it) followed by ~200 KB of
// deterministic bytes: stands in for a long media file to seek in.
const PNG_HEAD = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const BODY = Buffer.concat([PNG_HEAD, Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 31 + 7) % 256))]);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(opts: { store?: 'local' | 'none'; wrap?: (s: BlobStore) => BlobStore } = {}) {
  let blobDir: string | undefined;
  let store: BlobStore | undefined;
  if (opts.store === 'local') {
    blobDir = await mkdtemp(path.join(tmpdir(), 'ancestry-serve-'));
    store = await createLocalBlobStore({ dir: blobDir });
    if (opts.wrap) store = opts.wrap(store);
  }
  const h: Harness = await makeHarness(store ? { blobStore: store } : {});
  const app: FastifyInstance = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  cleanups.push(async () => {
    await app.close();
    await h.close();
    if (blobDir) await rm(blobDir, { recursive: true, force: true });
  });
  const up = await h.call('upload_attachment', { filename: 'reel.png', content_base64: BODY.toString('base64') });
  expect(up.ok, JSON.stringify(up.body)).toBe(true);
  const { attachment_id, kind, mime, sha256, size_bytes, local_path, storage, original_filename } = up.body;
  const staged = await h.call('create_attachment', {
    attachment_id,
    kind,
    mime,
    sha256,
    size_bytes,
    original_filename,
    ...(storage === 'blob' ? { storage } : { local_path }),
    _provenance: PROV,
  });
  expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
  const ok = await h.call('approve_staged_write', { staged_request_id: staged.body.request_id, human_reasoning: 'ok' });
  expect(ok.ok, JSON.stringify(ok.body)).toBe(true);
  return { h, app, id: String(attachment_id), localPath: local_path as string | undefined, blobDir, store };
}

const get = (app: FastifyInstance, url: string, headers: Record<string, string> = {}, method: 'GET' | 'HEAD' = 'GET') => app.inject({ method, url, headers });

for (const variant of ['git record (no store)', 'blob record (local store)'] as const) {
  describe(`serve_attachment ranges — ${variant} (Story 26.5)`, () => {
    const make = () => setup({ store: variant.startsWith('blob') ? 'local' : 'none' });

    it('whole file: 200, Accept-Ranges, exact Content-Length', async () => {
      const { app, id } = await make();
      const r = await get(app, `/api/serve_attachment/${id}`);
      expect(r.statusCode).toBe(200);
      expect(r.headers['accept-ranges']).toBe('bytes');
      expect(r.headers['content-length']).toBe(String(BODY.length));
      expect(r.rawPayload.equals(BODY)).toBe(true);
    });

    it('a "video seek": three ranges return exactly those bytes with 206 and Content-Range', async () => {
      const { app, id } = await make();
      for (const [h, start, end] of [
        ['bytes=0-1023', 0, 1023],
        ['bytes=150000-', 150000, BODY.length - 1],
        ['bytes=-4096', BODY.length - 4096, BODY.length - 1],
      ] as const) {
        const r = await get(app, `/api/serve_attachment/${id}`, { range: h });
        expect(r.statusCode, h).toBe(206);
        expect(r.headers['content-range']).toBe(`bytes ${start}-${end}/${BODY.length}`);
        expect(r.headers['content-length']).toBe(String(end - start + 1));
        expect(r.rawPayload.equals(BODY.subarray(start, end + 1)), h).toBe(true);
      }
    });

    it('unsatisfiable range: 416 with bytes */size; a multi-range is ignored (200)', async () => {
      const { app, id } = await make();
      const r = await get(app, `/api/serve_attachment/${id}`, { range: `bytes=${BODY.length}-` });
      expect(r.statusCode).toBe(416);
      expect(r.headers['content-range']).toBe(`bytes */${BODY.length}`);
      const multi = await get(app, `/api/serve_attachment/${id}`, { range: 'bytes=0-1,5-9' });
      expect(multi.statusCode).toBe(200);
      expect(multi.rawPayload.length).toBe(BODY.length);
    });

    it('HEAD: the headers, no body', async () => {
      const { app, id } = await make();
      const r = await get(app, `/api/serve_attachment/${id}`, {}, 'HEAD');
      expect(r.statusCode).toBe(200);
      expect(r.headers['accept-ranges']).toBe('bytes');
      expect(r.headers['content-length']).toBe(String(BODY.length));
      expect(r.rawPayload.length).toBe(0);
    });

    it('304 on a matching ETag (also in a list and weak); If-Range with another ETag sends the whole file', async () => {
      const { app, id } = await make();
      const etag = String((await get(app, `/api/serve_attachment/${id}`, {}, 'HEAD')).headers['etag']);
      expect((await get(app, `/api/serve_attachment/${id}`, { 'if-none-match': etag })).statusCode).toBe(304);
      expect((await get(app, `/api/serve_attachment/${id}`, { 'if-none-match': `"nope", W/${etag}` })).statusCode).toBe(304);
      const stale = await get(app, `/api/serve_attachment/${id}`, { range: 'bytes=0-9', 'if-range': '"stale"' });
      expect(stale.statusCode).toBe(200);
      expect(stale.rawPayload.length).toBe(BODY.length);
      const fresh = await get(app, `/api/serve_attachment/${id}`, { range: 'bytes=0-9', 'if-range': etag });
      expect(fresh.statusCode).toBe(206);
      // RFC 9110: If-Range needs a strong match — a weak tag sends the whole file.
      expect((await get(app, `/api/serve_attachment/${id}`, { range: 'bytes=0-9', 'if-range': `W/${etag}` })).statusCode).toBe(200);
    });
  });
}

describe('HEAD opens nothing (Story 26.5)', () => {
  it('a HEAD request never reads the stored blob', async () => {
    let reads = 0;
    const { app, id } = await setup({
      store: 'local',
      wrap: (inner) => ({
        ...inner,
        get: async (s, r) => {
          reads += 1;
          return inner.get(s, r);
        },
      }),
    });
    reads = 0;
    const r = await get(app, `/api/serve_attachment/${id}`, { range: 'bytes=0-9' }, 'HEAD');
    expect(r.statusCode).toBe(206);
    expect(r.headers['content-length']).toBe('10');
    expect(reads).toBe(0);
  });
});

describe('path route /api/attachment ranges (Story 26.5)', () => {
  it('206 with the requested bytes', async () => {
    const { app, localPath } = await setup({ store: 'none' });
    const r = await get(app, `/api/attachment?path=${encodeURIComponent(localPath!)}`, { range: 'bytes=100-199' });
    expect(r.statusCode).toBe(206);
    expect(r.rawPayload.equals(BODY.subarray(100, 200))).toBe(true);
  });
});

describe('S3 redirect and its fallbacks (Story 26.5)', () => {
  const asS3 = (signed: { url: string | null; calls: unknown[] }) => (inner: BlobStore): BlobStore => ({
    ...inner,
    driver: 's3',
    signedUrl: async (s, o) => {
      signed.calls.push({ s, o });
      return signed.url;
    },
  });

  it('S3-backed: 302 to the signed URL, private no-store, signed with the served type and filename', async () => {
    const signed = { url: 'https://r2.example.test/blobs/x?X-Amz-Signature=abc', calls: [] as unknown[] };
    const { app, id, h } = await setup({ store: 'local', wrap: asS3(signed) });
    h.ctx.signedUrlSeconds = 120;
    const r = await get(app, `/api/serve_attachment/${id}`);
    expect(r.statusCode).toBe(302);
    expect(r.headers['location']).toBe(signed.url);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(signed.calls).toEqual([{ s: sha(BODY), o: { expiresSeconds: 120, contentType: 'image/png', filename: 'reel.png', disposition: 'inline' } }]);
  });

  it('redirect off streams (with Range); a store that cannot sign right now streams too', async () => {
    const signed = { url: 'https://r2.example.test/x', calls: [] as unknown[] };
    const { app, id, h } = await setup({ store: 'local', wrap: asS3(signed) });
    h.ctx.blobRedirect = false;
    const off = await get(app, `/api/serve_attachment/${id}`, { range: 'bytes=0-9' });
    expect(off.statusCode).toBe(206);
    expect(signed.calls).toEqual([]);
    h.ctx.blobRedirect = true;
    h.ctx.blobStore = { ...h.ctx.blobStore!, signedUrl: async () => Promise.reject(new BlobUnavailableError('offline (test)')) };
    const offline = await get(app, `/api/serve_attachment/${id}`);
    expect(offline.statusCode).toBe(200);
    expect(offline.rawPayload.equals(BODY)).toBe(true);
  });

  it('cached store: a blob still in the outbox (only this machine has it) streams instead of redirecting', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-serve-outbox-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const inner = await createLocalBlobStore({ dir: path.join(root, 'remote') });
    const remote: BlobStore = {
      ...inner,
      driver: 's3',
      put: async () => Promise.reject(new BlobUnavailableError('offline (test)')),
      signedUrl: async () => 'https://r2.example.test/should-not-be-used',
    };
    const cached = await createCachedBlobStore(remote, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 1 << 24 });
    cleanups.push(() => cached.close());
    const h = await makeHarness({ blobStore: cached });
    h.ctx.blobCache = cached;
    const app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    cleanups.push(async () => {
      await app.close();
      await h.close();
    });
    expect(await cached.put({ sha256: sha(BODY), size: BODY.length }, Readable.from([BODY]))).toBe('stored');
    const up = await h.call('upload_attachment', { filename: 'queued.png', content_base64: BODY.toString('base64') });
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    const staged = await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, storage: 'blob', _provenance: PROV });
    await h.call('approve_staged_write', { staged_request_id: staged.body.request_id, human_reasoning: 'ok' });
    const r = await get(app, `/api/serve_attachment/${String(attachment_id)}`, { range: 'bytes=10-19' });
    expect(r.statusCode).toBe(206);
    expect(r.rawPayload.equals(BODY.subarray(10, 20))).toBe(true);
  });
});

describe('never inline, and verified whole-file streams (Story 26.5)', () => {
  it('a blob record whose MIME is outside its kind allowlist is sent as an octet-stream attachment', async () => {
    const { app, id, h } = await setup({ store: 'local' });
    const file = path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`);
    await writeFile(file, (await readFile(file, 'utf8')).replace(/^mime: .*$/m, 'mime: text/html'));
    const r = await get(app, `/api/serve_attachment/${id}`);
    expect(r.headers['content-type']).toBe('application/octet-stream');
    expect(String(r.headers['content-disposition'])).toMatch(/^attachment;/);
  });

  it('a damaged blob (same size) ends the response instead of completing it', async () => {
    const { app, id, blobDir } = await setup({ store: 'local' });
    const damaged = Buffer.from(BODY);
    damaged[50_000] = damaged[50_000]! ^ 0xff;
    await writeFile(path.join(blobDir!, blobKey(sha(BODY))), damaged);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${address.port}/api/serve_attachment/${id}`);
    expect(res.status).toBe(200);
    await expect(res.arrayBuffer()).rejects.toThrow();
  });
});

describe('Story 26.5 review fixes', () => {
  it('an error after the headers were prepared carries no ETag or cache headers (a cached error must never revalidate to 304)', async () => {
    const { app, id, h } = await setup({ store: 'local' });
    // The blob disappears between stat and read.
    h.ctx.blobStore = { ...h.ctx.blobStore!, get: async (sha256) => Promise.reject(new BlobNotFoundError(sha256)) };
    const r = await get(app, `/api/serve_attachment/${id}`);
    expect(r.statusCode).toBe(500);
    expect(r.headers['etag']).toBeUndefined();
    expect(String(r.headers['cache-control'] ?? '')).not.toContain('max-age');
    expect(r.headers['accept-ranges']).toBeUndefined();
  });

  it("the store's own range error is a clean 416 (no media headers), not a 500", async () => {
    const { app, id, h } = await setup({ store: 'local' });
    const inner = h.ctx.blobStore!;
    h.ctx.blobStore = { ...inner, get: async (sha256, range) => (range ? Promise.reject(new RangeError('range outside the blob')) : inner.get(sha256)) };
    const r = await get(app, `/api/serve_attachment/${id}`, { range: 'bytes=0-9' });
    expect(r.statusCode).toBe(416);
    expect(r.headers['content-range']).toBe(`bytes */${BODY.length}`);
    expect(r.headers['content-disposition']).toBeUndefined();
    expect(r.headers['etag']).toBeUndefined();
  });

  it('nosniff on 304 and 302', async () => {
    const { app, id, h } = await setup({ store: 'local', wrap: (inner) => ({ ...inner, driver: 's3', signedUrl: async () => 'https://r2.example.test/x' }) });
    const r302 = await get(app, `/api/serve_attachment/${id}`);
    expect(r302.statusCode).toBe(302);
    expect(r302.headers['x-content-type-options']).toBe('nosniff');
    const r304 = await get(app, `/api/serve_attachment/${id}`, { 'if-none-match': `"${sha(BODY)}"` });
    expect(r304.statusCode).toBe(304);
    expect(r304.headers['x-content-type-options']).toBe('nosniff');
    void h;
  });

  it('owner decision: audio, video and PDF are signed for the media lifetime; other files for the short one', async () => {
    const calls: number[] = [];
    const { app, id, h } = await setup({
      store: 'local',
      wrap: (inner) => ({
        ...inner,
        driver: 's3',
        signedUrl: async (_s, o) => {
          calls.push(o.expiresSeconds);
          return 'https://r2.example.test/x';
        },
      }),
    });
    h.ctx.signedUrlSeconds = 900;
    h.ctx.signedUrlMediaSeconds = 21_600;
    await get(app, `/api/serve_attachment/${id}`);
    const file = path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`);
    await writeFile(file, (await readFile(file, 'utf8')).replace(/^mime: .*$/m, 'mime: video/mp4').replace(/^kind: .*$/m, 'kind: video'));
    await get(app, `/api/serve_attachment/${id}`);
    expect(calls).toEqual([900, 21_600]);
  });

  it('a known outage with a local copy streams it instead of redirecting to an unreachable R2', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-serve-offline-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const inner = await createLocalBlobStore({ dir: path.join(root, 'remote') });
    let offline = false;
    const gate = <T,>(f: () => Promise<T>) => (offline ? Promise.reject(new BlobUnavailableError('offline (test)')) : f());
    const remote: BlobStore = {
      ...inner,
      driver: 's3',
      stat: (s) => gate(() => inner.stat(s)),
      get: (s, r) => gate(() => inner.get(s, r)),
      signedUrl: async () => 'https://r2.example.test/unreachable',
    };
    await inner.put({ sha256: sha(BODY), size: BODY.length }, Readable.from([BODY]));
    const cached = await createCachedBlobStore(remote, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 1 << 24 });
    cleanups.push(() => cached.close());
    const h = await makeHarness({ blobStore: cached });
    h.ctx.blobCache = cached;
    const app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    cleanups.push(async () => {
      await app.close();
      await h.close();
    });
    // Record pointing at the blob (written directly: the upload path is tested elsewhere).
    const up = await h.call('upload_attachment', { filename: 'o.png', content_base64: BODY.toString('base64') });
    const staged = await h.call('create_attachment', { attachment_id: up.body.attachment_id, kind: 'img', mime: 'image/png', sha256: sha(BODY), size_bytes: BODY.length, storage: 'blob', _provenance: PROV });
    await h.call('approve_staged_write', { staged_request_id: staged.body.request_id, human_reasoning: 'ok' });
    await cached.drainNow();
    // Cache it, then lose the remote (a failed remote call records the outage).
    // Story 35.15 — read it to the end (was: resume() and a 50 ms sleep for the stream to finish).
    for await (const chunk of await cached.get(sha(BODY))) void chunk;
    // Story 35.15 review — the end of the reader's stream is not the cache entry: wait until it is in place.
    await vi.waitFor(async () => expect(await cached.localPath!(sha(BODY))).not.toBeNull(), { timeout: 5_000 });
    offline = true;
    await cached.stat('f'.repeat(64)).catch(() => undefined);
    expect(cached.reachable()).toBe(false);
    const r = await get(app, `/api/serve_attachment/${String(up.body.attachment_id)}`);
    expect(r.statusCode).toBe(200);
    expect(r.rawPayload.equals(BODY)).toBe(true);
  });
});
