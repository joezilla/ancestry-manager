import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  BlobConfigError,
  BlobUnavailableError,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  createCachedBlobStore,
  createLocalBlobStore,
  gitInit,
  initializeDataRepo,
  loadBlobStoreConfig,
  type BlobStore,
  type CachedBlobStore,
} from '@otlet/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildServerContext, type ServerContext } from '../context.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV } from '../mcp-tools/test-harness.js';
import { ERROR_TYPES } from '../problem-details.js';
import type { BlobQueueResponse, HealthResponse } from './health.js';
import Fastify from 'fastify';
import { registerRequestIdPlugin } from '../plugins/request-id.js';
import { registerErrorHandlerPlugin } from '../plugins/error-handler.js';

/**
 * Story 26.3 — GET /api/health (blob store + upload queue), the
 * blob_unavailable problem (HTTP and MCP), and the server's blob-store wiring.
 */

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function tempDir(prefix: string): Promise<string> {
  const d = await mkdtemp(path.join(tmpdir(), prefix));
  cleanups.push(() => rm(d, { recursive: true, force: true }));
  return d;
}

async function makeApp(extra: Partial<ServerContext> = {}): Promise<FastifyInstance> {
  const dataRoot = await tempDir('ancestry-health-');
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const index = await IndexDatabase.openInMemory();
  const validator = new SchemaValidator();
  await validator.init();
  const ctx: ServerContext = {
    dataRepoRoot: dataRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    port: 0,
    logger: pino({ level: 'silent' }, process.stderr),
    now: () => new Date().toISOString(),
    ...extra,
  };
  const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  cleanups.push(async () => {
    await app.close();
    index.close();
  });
  return app;
}

/** A real local store behind an on/off switch: off = every call is BlobUnavailableError. */
function switchable(inner: BlobStore): { remote: BlobStore; setOffline: (v: boolean) => void } {
  let offline = false;
  const gate = <T>(f: () => Promise<T>): Promise<T> => (offline ? Promise.reject(new BlobUnavailableError('blob store unreachable (test switch)')) : f());
  const remote: BlobStore = {
    driver: inner.driver,
    has: (s) => gate(() => inner.has(s)),
    stat: (s) => gate(() => inner.stat(s)),
    get: (s, r) => gate(() => inner.get(s, r)),
    open: (s) => gate(() => inner.open(s)),
    put: (r, d, o) => gate(() => inner.put(r, d, o)),
    write: (s, n, d) => gate(() => inner.write(s, n, d)),
    list: () => inner.list(),
    delete: (s) => gate(() => inner.delete(s)),
    signedUrl: (s, o) => gate(() => inner.signedUrl(s, o)),
    getDerived: (s, v) => gate(() => inner.getDerived(s, v)),
    putDerived: (s, v, d, c) => gate(() => inner.putDerived(s, v, d, c)),
  };
  return { remote, setOffline: (v) => (offline = v) };
}

describe('GET /api/health (Story 26.3)', () => {
  it('without a blob store: ok, configured false', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as HealthResponse;
    expect(body).toMatchObject({ ok: true, blob_store: { configured: false } });
    expect(typeof body.version).toBe('string');
  });

  it('with a cached store: reports the remote driver and the upload queue, without paths or secrets', async () => {
    const root = await tempDir('ancestry-health-blobs-');
    const { remote, setOffline } = switchable(await createLocalBlobStore({ dir: path.join(root, 'remote') }));
    const cache: CachedBlobStore = await createCachedBlobStore(remote, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 1 << 20 });
    cleanups.push(() => cache.close());
    const app = await makeApp({ blobStore: cache, blobCache: cache });
    setOffline(true);
    const data = Buffer.from('queued while offline');
    await cache.put({ sha256: createHash('sha256').update(data).digest('hex'), size: data.length }, Readable.from([data]));
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    const body = res.json() as HealthResponse;
    expect(body.blob_store).toMatchObject({ configured: true, driver: 'local', outbox: { pending: 1, bytes: data.length, failed: 0, online: false } });
    // The background-sending figures (Story 37.1): sending, stuck, retrying, the 10-minute rate.
    expect(body.blob_store.outbox).toMatchObject({ in_flight: 0, stuck: 0, retrying: 0, sent_last_10_min: 0 });
    expect(res.body).not.toContain(root);
  });

  it('an unreadable upload queue does not fail the health check', async () => {
    const root = await tempDir('ancestry-health-broken-');
    const cache: CachedBlobStore = await createCachedBlobStore(await createLocalBlobStore({ dir: path.join(root, 'remote') }), {
      cacheDir: path.join(root, 'cache'),
      outboxDir: path.join(root, 'outbox'),
      maxBytes: 1 << 20,
    });
    cleanups.push(() => cache.close());
    const broken = Object.assign(Object.create(cache) as CachedBlobStore, {
      outboxStatus: () => Promise.reject(Object.assign(new Error(`EACCES: permission denied, scandir '${root}'`), { code: 'EACCES' })),
    });
    const app = await makeApp({ blobStore: broken, blobCache: broken });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect((res.json() as HealthResponse).blob_store).toMatchObject({ configured: true, outbox_error: 'the upload queue could not be read' });
    expect(res.body).not.toContain(root);
  });
});

describe('GET /api/health status (Story 28.3)', () => {
  it('local mode: ready, server_mode false', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ready', server_mode: false });
  });
  it('server mode: reports setup-required with 200 and starting with 503', async () => {
    const lifecycle: { status: 'starting' | 'setup-required' | 'ready' } = { status: 'setup-required' };
    const app = await makeApp({ serverMode: true, lifecycle } as Partial<ServerContext>);
    let res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'setup-required', server_mode: true });
    lifecycle.status = 'starting';
    res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ ok: true, status: 'starting' });
    expect(JSON.stringify(res.json())).not.toMatch(/push|sync|ahead|behind/);
  });
});

describe('GET /api/blob_queue (Story 26.4b)', () => {
  it('no store: configured false, nothing queued; local driver (no outbox): configured, nothing queued', async () => {
    expect((await (await makeApp()).inject({ method: 'GET', url: '/api/blob_queue' })).json()).toEqual({ configured: false, queued: [] });
    const root = await tempDir('ancestry-queue-local-');
    const local = await createLocalBlobStore({ dir: path.join(root, 'blobs') });
    expect((await (await makeApp({ blobStore: local })).inject({ method: 'GET', url: '/api/blob_queue' })).json()).toEqual({ configured: true, queued: [] });
  });

  it('lists the sha256s waiting in the outbox (offline remote), without paths', async () => {
    const root = await tempDir('ancestry-queue-');
    const { remote, setOffline } = switchable(await createLocalBlobStore({ dir: path.join(root, 'remote') }));
    const cache: CachedBlobStore = await createCachedBlobStore(remote, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 1 << 20 });
    cleanups.push(() => cache.close());
    const app = await makeApp({ blobStore: cache, blobCache: cache });
    setOffline(true);
    const data = Buffer.from('waiting to upload');
    const sha = createHash('sha256').update(data).digest('hex');
    await cache.put({ sha256: sha, size: data.length }, Readable.from([data]));
    const res = await app.inject({ method: 'GET', url: '/api/blob_queue' });
    const body = res.json() as BlobQueueResponse;
    expect(body.configured).toBe(true);
    expect(body.queued).toEqual([expect.objectContaining({ sha256: sha, size: data.length, state: 'waiting', attempts: 0 })]);
    expect(typeof body.queued[0]?.since).toBe('string');
    expect(res.body).not.toContain(root);
    // Once uploaded, it is no longer listed.
    setOffline(false);
    await cache.drainNow();
    expect(((await app.inject({ method: 'GET', url: '/api/blob_queue' })).json() as BlobQueueResponse).queued).toEqual([]);
  });
});

describe('blob_unavailable problem (Story 26.3)', () => {
  it('HTTP: BlobUnavailableError becomes 503 blob_unavailable with Retry-After, never a 500', async () => {
    // Story 27.3: buildApp refuses routes missing from the permission table, so
    // exercise the production error handler on a bare instance instead.
    const app = Fastify({ logger: false });
    await registerRequestIdPlugin(app);
    await registerErrorHandlerPlugin(app);
    app.get('/api/test-blob-unavailable', async () => {
      throw new BlobUnavailableError('blob store get failed (TimeoutError)');
    });
    const res = await app.inject({ method: 'GET', url: '/api/test-blob-unavailable' });
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('30');
    expect(res.headers['content-type']).toContain('application/problem+json');
    const body = res.json() as { type: string; retry_after_seconds: number; detail: string };
    expect(body.type).toBe(ERROR_TYPES.blob_unavailable);
    expect(body.retry_after_seconds).toBe(30);
    expect(body.detail).toContain('retry in 30 s');
  });

  it('MCP: a tool hitting BlobUnavailableError returns a blob_unavailable tool error, not internal', async () => {
    const h = await makeHarness();
    cleanups.push(() => h.close());
    h.ctx.now = () => {
      throw new BlobUnavailableError('blob store put failed (ECONNREFUSED)');
    };
    const res = await h.call('create_person', { display_name: 'Offline, Agent', _provenance: PROV });
    expect(res.ok).toBe(false);
    expect(res.body.type).toBe(ERROR_TYPES.blob_unavailable);
    expect(res.body.status).toBe(503);
  });
});

describe('buildServerContext blob-store wiring (Story 26.3)', () => {
  it('no configuration → no store; local → bare store; s3 → cache + outbox (drainer not started)', async () => {
    const repo = await tempDir('ancestry-ctx-blobs-');
    await initializeDataRepo(repo);
    const silent = pino({ level: 'silent' });
    const none = await buildServerContext({ dataRepoRoot: repo, useInMemoryIndex: true, logger: silent, blobStoreConfig: null });
    cleanups.push(async () => none.index.close());
    expect(none.blobStore).toBeUndefined();

    const blobs = await tempDir('ancestry-ctx-local-');
    const local = await buildServerContext({
      dataRepoRoot: repo,
      useInMemoryIndex: true,
      logger: silent,
      blobStoreConfig: loadBlobStoreConfig({ OTLET_BLOB_DRIVER: 'local', OTLET_BLOB_DIR: blobs }),
    });
    cleanups.push(async () => local.index.close());
    expect(local.blobStore?.driver).toBe('local');
    expect(local.blobCache).toBeUndefined();

    const s3 = await buildServerContext({
      dataRepoRoot: repo,
      useInMemoryIndex: true,
      logger: silent,
      blobStoreConfig: loadBlobStoreConfig({
        OTLET_BLOB_DRIVER: 's3',
        OTLET_S3_ENDPOINT: 'http://127.0.0.1:9',
        OTLET_S3_BUCKET: 'never-contacted',
        OTLET_S3_ACCESS_KEY_ID: 'AKIDEXAMPLE',
        OTLET_S3_SECRET_ACCESS_KEY: 'example-secret',
      }),
    });
    cleanups.push(async () => {
      await s3.blobCache?.close();
      s3.index.close();
    });
    expect(s3.blobStore?.driver).toBe('cached');
    expect(s3.blobCache?.remoteDriver).toBe('s3');
    expect((await s3.blobCache?.outboxStatus())?.next_attempt).toBeUndefined();
  });

  it('reads the blob-store settings from the environment by default', async () => {
    const repo = await tempDir('ancestry-ctx-envblobs-');
    await initializeDataRepo(repo);
    const blobs = await tempDir('ancestry-ctx-envlocal-');
    const saved = { driver: process.env.OTLET_BLOB_DRIVER, dir: process.env.OTLET_BLOB_DIR };
    process.env.OTLET_BLOB_DRIVER = 'local';
    process.env.OTLET_BLOB_DIR = blobs;
    try {
      const ctx = await buildServerContext({ dataRepoRoot: repo, useInMemoryIndex: true, logger: pino({ level: 'silent' }) });
      cleanups.push(async () => ctx.index.close());
      expect(ctx.blobStore?.driver).toBe('local');
    } finally {
      for (const [k, v] of [['OTLET_BLOB_DRIVER', saved.driver], ['OTLET_BLOB_DIR', saved.dir]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('an invalid blob-store setting fails startup with BlobConfigError', async () => {
    const repo = await tempDir('ancestry-ctx-badblobs-');
    await initializeDataRepo(repo);
    const saved = process.env.OTLET_BLOB_DRIVER;
    process.env.OTLET_BLOB_DRIVER = 'ftp';
    try {
      await expect(buildServerContext({ dataRepoRoot: repo, useInMemoryIndex: true, logger: pino({ level: 'silent' }) })).rejects.toBeInstanceOf(BlobConfigError);
    } finally {
      if (saved === undefined) delete process.env.OTLET_BLOB_DRIVER;
      else process.env.OTLET_BLOB_DRIVER = saved;
    }
  });
});
