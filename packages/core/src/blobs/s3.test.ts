import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { blobStoreConformance, sha } from './blob-store.conformance.js';
import { createCachedBlobStore } from './cached.js';
import { BlobUnavailableError } from './errors.js';
import { blobKey } from './keys.js';
import { createS3BlobStore, inlineDisposition } from './s3.js';

/**
 * Story 26.2 — the S3 driver against a REAL MinIO (never mocked).
 *
 * Runs when ANCESTRY_TEST_MINIO=1 (a throwaway MinIO container is started
 * with testcontainers; Docker must be running) or when
 * ANCESTRY_TEST_MINIO_ENDPOINT points at a running MinIO
 * (with ANCESTRY_TEST_MINIO_USER / ANCESTRY_TEST_MINIO_PASSWORD).
 * Otherwise the suite is reported as skipped — never silently passed.
 */

const external = process.env.ANCESTRY_TEST_MINIO_ENDPOINT;
const enabled = process.env.ANCESTRY_TEST_MINIO === '1' || Boolean(external);
// MinIO stopped publishing its free Docker images in October 2025; Chainguard publishes a
// free, maintained MinIO build (free tier: the `latest` tag only). Override with
// ANCESTRY_TEST_MINIO_IMAGE to pin another image.
const MINIO_IMAGE = process.env.ANCESTRY_TEST_MINIO_IMAGE ?? 'cgr.dev/chainguard/minio:latest';
const PART = 5 * 1024 * 1024; // S3's minimum part size; the multipart threshold for these tests

let endpoint = external ?? '';
let accessKeyId = process.env.ANCESTRY_TEST_MINIO_USER ?? 'minioadmin';
let secretAccessKey = process.env.ANCESTRY_TEST_MINIO_PASSWORD ?? 'minioadmin';
let stopContainer: (() => Promise<unknown>) | undefined;

beforeAll(async () => {
  if (!enabled || external) return;
  const { MinioContainer } = await import('@testcontainers/minio');
  const container = await new MinioContainer(MINIO_IMAGE).withUsername('ancestrytest').withPassword(randomBytes(12).toString('hex')).start();
  endpoint = container.getConnectionUrl();
  accessKeyId = container.getUsername();
  secretAccessKey = container.getPassword();
  stopContainer = () => container.stop();
}, 180_000);

afterAll(async () => {
  await stopContainer?.();
}, 60_000);

const admin = (): S3Client =>
  new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });

async function freshBucket(): Promise<{ bucket: string; drop: () => Promise<void> }> {
  const bucket = `t-${randomBytes(6).toString('hex')}`;
  const s3 = admin();
  await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  return {
    bucket,
    drop: async () => {
      for (;;) {
        const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
        const keys = (r.Contents ?? []).map((o) => ({ Key: o.Key as string }));
        if (keys.length === 0) break;
        await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys } }));
      }
      await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
    },
  };
}

blobStoreConformance({
  name: 'S3 driver (MinIO)',
  skipReason: enabled ? undefined : 'set ANCESTRY_TEST_MINIO=1 (Docker running) or ANCESTRY_TEST_MINIO_ENDPOINT',
  largeBytes: PART,
  make: async () => {
    const { bucket, drop } = await freshBucket();
    const store = createS3BlobStore({ endpoint, bucket, region: 'us-east-1', accessKeyId, secretAccessKey, multipartThresholdBytes: PART });
    return {
      store,
      cleanup: drop,
      leftovers: async () => ((await admin().send(new ListMultipartUploadsCommand({ Bucket: bucket }))).Uploads ?? []).map((u) => `multipart ${u.Key}`),
      version: async (sha256) => {
        const h = await admin().send(new HeadObjectCommand({ Bucket: bucket, Key: blobKey(sha256) }));
        return `${h.ETag}:${h.LastModified?.toISOString()}`;
      },
      versionDelayMs: 1100,
    };
  },
});

// Story 26.3 — the cache + outbox around the real S3 driver.
blobStoreConformance({
  name: 'cached store over S3 (MinIO)',
  skipReason: enabled ? undefined : 'set ANCESTRY_TEST_MINIO=1 (Docker running) or ANCESTRY_TEST_MINIO_ENDPOINT',
  largeBytes: PART,
  signedUrls: true,
  make: async () => {
    const { bucket, drop } = await freshBucket();
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-cached-s3-'));
    const remote = createS3BlobStore({ endpoint, bucket, region: 'us-east-1', accessKeyId, secretAccessKey, multipartThresholdBytes: PART });
    const store = await createCachedBlobStore(remote, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 64 * 1024 * 1024 });
    const walk = async (d: string): Promise<string[]> => {
      const out: string[] = [];
      for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) out.push(...(await walk(p)));
        else out.push(p);
      }
      return out;
    };
    return {
      store,
      cleanup: async () => {
        await store.close();
        await rm(root, { recursive: true, force: true });
        await drop();
      },
      leftovers: async () => [
        ...((await admin().send(new ListMultipartUploadsCommand({ Bucket: bucket }))).Uploads ?? []).map((u) => `multipart ${u.Key}`),
        ...(await walk(root)).filter((f) => path.basename(f).startsWith('.tmp-')),
        ...(await walk(path.join(root, 'outbox', 'blobs'))).map((f) => `queued ${path.basename(f)}`),
      ],
      version: async (sha256) => {
        const h = await admin().send(new HeadObjectCommand({ Bucket: bucket, Key: blobKey(sha256) }));
        return `${h.ETag}:${h.LastModified?.toISOString()}`;
      },
      versionDelayMs: 1100,
    };
  },
});

(enabled ? describe : describe.skip)('S3 driver specifics (Story 26.2)', () => {
  it('a wrong secret or an unreachable endpoint is BlobUnavailableError without the secret in the message', async () => {
    const { bucket, drop } = await freshBucket();
    try {
      const secret = 'definitely-wrong-secret-value';
      const bad = createS3BlobStore({ endpoint, bucket, region: 'us-east-1', accessKeyId, secretAccessKey: secret });
      const err = await bad.has('a'.repeat(64)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BlobUnavailableError);
      expect(String((err as Error).message)).not.toContain(secret);
      const down = createS3BlobStore({ endpoint: 'http://127.0.0.1:9', bucket, region: 'us-east-1', accessKeyId, secretAccessKey });
      await expect(down.has('a'.repeat(64))).rejects.toBeInstanceOf(BlobUnavailableError);
    } finally {
      await drop();
    }
  }, 60_000);

  it('replaces an object without our metadata, or of the wrong size, instead of calling it existed', async () => {
    const { bucket, drop } = await freshBucket();
    try {
      const store = createS3BlobStore({ endpoint, bucket, region: 'us-east-1', accessKeyId, secretAccessKey });
      const a = Buffer.from('copied in by another tool');
      await admin().send(new PutObjectCommand({ Bucket: bucket, Key: blobKey(sha(a)), Body: a }));
      expect(await store.has(sha(a))).toBe(false);
      expect(await store.put({ sha256: sha(a), size: a.length }, Readable.from([a]))).toBe('stored');
      expect(await store.has(sha(a))).toBe(true);

      const b = Buffer.from('the full and correct bytes');
      await admin().send(new PutObjectCommand({ Bucket: bucket, Key: blobKey(sha(b)), Body: b.subarray(0, 5), Metadata: { sha256: sha(b) } }));
      expect(await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]))).toBe('stored');
      expect(await store.stat(sha(b))).toEqual({ sha256: sha(b), size: b.length });
    } finally {
      await drop();
    }
  }, 60_000);

  it('sends the SHA-256 so the server checks the bytes itself', async () => {
    const { bucket, drop } = await freshBucket();
    try {
      const store = createS3BlobStore({ endpoint, bucket, region: 'us-east-1', accessKeyId, secretAccessKey });
      const b = Buffer.from('checked by the server');
      await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
      const h = await admin().send(new HeadObjectCommand({ Bucket: bucket, Key: blobKey(sha(b)), ChecksumMode: 'ENABLED' }));
      expect(h.ChecksumSHA256).toBe(Buffer.from(sha(b), 'hex').toString('base64'));
    } finally {
      await drop();
    }
  }, 60_000);

  it('a missing bucket is a store failure, not a missing blob', async () => {
    const store = createS3BlobStore({ endpoint, bucket: `missing-${randomBytes(4).toString('hex')}`, region: 'us-east-1', accessKeyId, secretAccessKey });
    await expect(store.get('a'.repeat(64))).rejects.toBeInstanceOf(BlobUnavailableError);
    await expect(store.delete('a'.repeat(64))).rejects.toBeInstanceOf(BlobUnavailableError);
  }, 60_000);
});

describe('inlineDisposition', () => {
  it('encodes non-ASCII names per RFC 5987 with an ASCII fallback', () => {
    expect(inlineDisposition()).toBe('inline');
    expect(inlineDisposition('Ölbild "1901".png')).toBe(`inline; filename="_lbild _1901_.png"; filename*=UTF-8''%C3%96lbild%20%221901%22.png`);
    // A lone surrogate becomes U+FFFD instead of throwing.
    expect(inlineDisposition('scan\uD800.png')).toBe(`inline; filename="scan_.png"; filename*=UTF-8''scan%EF%BF%BD.png`);
  });
});
