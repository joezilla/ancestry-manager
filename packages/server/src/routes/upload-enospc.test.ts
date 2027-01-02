import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FormData from 'form-data';

/**
 * A full disk while the upload is written into the outbox, through the real
 * write path (route, cached store, local driver): 507, and nothing
 * half-written anywhere. Only the file writer is swapped, for files in the
 * outbox, to fail with ENOSPC part-way.
 */

const fail = { on: false, under: '' };

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  return {
    ...real,
    createWriteStream: (file: string, opts?: unknown) => {
      const stream = real.createWriteStream(file, opts as Parameters<typeof real.createWriteStream>[1]);
      if (!fail.on || !String(file).startsWith(fail.under)) return stream;
      let written = 0;
      return new Writable({
        write(chunk: Buffer, _enc, cb) {
          written += chunk.length;
          if (written > 64 * 1024) {
            cb(Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }));
            return;
          }
          stream.write(chunk, cb);
        },
        final(cb) {
          stream.end(cb);
        },
        destroy(err, cb) {
          stream.destroy();
          cb(err);
        },
      });
    },
  };
});

async function walk(d: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);

describe('upload: ENOSPC from the real outbox write', () => {
  let cleanup: Array<() => Promise<void>> = [];
  afterEach(async () => {
    fail.on = false;
    for (const c of cleanup.reverse()) await c();
    cleanup = [];
  });

  it('answers 507 insufficient_storage and leaves no blob, temp or meta file in the outbox, and no upload temp file', async () => {
    const { createCachedBlobStore, createLocalBlobStore } = await import('@otlet/core');
    const { buildApp } = await import('../app.js');
    const { buildDefaultRegistry } = await import('../operations/index.js');
    const { makeHarness } = await import('../mcp-tools/test-harness.js');
    const { ERROR_TYPES } = await import('../problem-details.js');
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'otlet-upload-enospc-')));
    cleanup.push(() => rm(root, { recursive: true, force: true }));
    const remote = await createLocalBlobStore({ dir: path.join(root, 'remote') });
    const cache = await createCachedBlobStore(remote, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 1 << 30, uploadMode: 'background' });
    cleanup.push(() => cache.close());
    const h = await makeHarness({ blobStore: cache });
    cleanup.push(() => h.close());
    h.ctx.blobCache = cache;
    const app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    cleanup.push(() => app.close());

    fail.on = true;
    fail.under = path.join(root, 'outbox');
    const form = new FormData();
    form.append('file', Buffer.concat([PNG_1X1, randomBytes(512 * 1024)]), { filename: 'scan.png', contentType: 'image/png' });
    const res = await app.inject({ method: 'POST', url: '/api/upload_attachment', payload: form.getBuffer(), headers: form.getHeaders() });
    fail.on = false;
    expect(res.statusCode, res.body).toBe(507);
    expect(res.json()).toMatchObject({ type: ERROR_TYPES.insufficient_storage });
    expect(await walk(path.join(root, 'outbox'))).toEqual([]);
    expect(await readdir(path.join(h.ctx.dataRepoRoot, '.otlet-state', 'upload-tmp')).catch(() => [])).toEqual([]);
    expect((await cache.outboxStatus()).pending).toBe(0);
  }, 30_000);
});
