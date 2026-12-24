import { randomBytes } from 'node:crypto';
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { blobStoreConformance } from './blob-store.conformance.js';
import { BlobUnavailableError } from './errors.js';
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
    return { store, cleanup: drop };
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
});

describe('inlineDisposition', () => {
  it('encodes non-ASCII names per RFC 5987 with an ASCII fallback', () => {
    expect(inlineDisposition()).toBe('inline');
    expect(inlineDisposition('Ölbild "1901".png')).toBe(`inline; filename="_lbild _1901_.png"; filename*=UTF-8''%C3%96lbild%20%221901%22.png`);
  });
});
