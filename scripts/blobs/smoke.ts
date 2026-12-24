/**
 * Story 26.2 — `blobs:smoke`: an owner-run check of the configured S3/R2 bucket.
 *
 *   pnpm --filter @ancestry-manager/scripts blobs:smoke
 *
 * Uses the blob-store settings from the environment or `[blob_store]` in the
 * app's `.ancestry-manager.toml`. It writes ONE synthetic 4 KiB blob, reads it
 * back (whole and a byte range), checks a signed URL, then deletes it.
 * Never run automatically. Prints no secrets.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { createBlobStore, describeBlobStoreConfig, loadBlobStoreConfig } from '@ancestry-manager/core';
import { APP_ROOT, UsageError, fail, say } from '../backup/cli.js';

async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

export async function main(): Promise<void> {
  try {
    const toml = await readFile(path.join(APP_ROOT, '.ancestry-manager.toml'), 'utf8').catch(() => undefined);
    const config = loadBlobStoreConfig(process.env, toml);
    say(describeBlobStoreConfig(config));
    if (!config || config.driver !== 's3') throw new UsageError('blobs:smoke needs ANCESTRY_BLOB_DRIVER=s3 and the ANCESTRY_S3_* settings');
    const store = await createBlobStore(config);
    const data = randomBytes(4096);
    const sha256 = createHash('sha256').update(data).digest('hex');
    const steps: Record<string, string> = {};
    const t0 = Date.now();
    steps.put = await store.put({ sha256, size: data.length }, Readable.from([data]), { contentType: 'application/octet-stream' });
    try {
      steps.has = String(await store.has(sha256));
      steps.get = (await readAll(await store.get(sha256))).equals(data) ? 'ok' : 'MISMATCH';
      steps.range = (await readAll(await store.get(sha256, { start: 100, end: 199 }))).equals(data.subarray(100, 200)) ? 'ok' : 'MISMATCH';
      const url = await store.signedUrl(sha256, { expiresSeconds: 60, contentType: 'application/octet-stream', filename: 'smoke.bin' });
      const res = await fetch(url as string);
      steps.signed_url = res.ok && Buffer.from(await res.arrayBuffer()).equals(data) ? 'ok' : `HTTP ${res.status}`;
    } finally {
      // A cleanup failure is reported as a step, never instead of the original error.
      try {
        await store.delete(sha256);
        steps.delete = (await store.has(sha256)) ? 'STILL PRESENT' : 'ok';
      } catch (err) {
        steps.delete = `failed: ${(err as Error).message}`;
        process.exitCode = 1;
      }
    }
    const ok = Object.values(steps).every((v) => ['ok', 'stored', 'existed', 'true'].includes(v));
    process.stdout.write(`${JSON.stringify({ ok, steps, ms: Date.now() - t0 }, null, 2)}\n`);
    if (!ok) process.exitCode = 1;
  } catch (err) {
    fail(err, 'usage: blobs:smoke (configure the S3 blob store first; see docs/operating/blob-store.md)');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
