import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { BlobError, BlobIntegrityError, BlobNotFoundError, BlobUnavailableError } from './errors.js';
import { assertSha256, blobKey, derivedKey, shaFromBlobKey } from './keys.js';
import { verifyingStream } from './streams.js';
import type { BlobRef, BlobStore } from './types.js';

/**
 * Story 26.2 — the S3-compatible blob store (Cloudflare R2 by default;
 * AWS S3 and MinIO work the same). Spec §2, ADR-P1.
 *
 * Loaded only through `createBlobStore` (dynamic import), so setups without
 * S3 never load the AWS SDK.
 *
 * - Below `multipartThresholdBytes` (64 MiB): the bytes are verified into a
 *   temp file first, then sent with one conditional `PutObject`
 *   (`If-None-Match: *`; 412 = already there).
 * - At or above it: multipart via `lib-storage`, fed through a verifying
 *   stream that fails before it ends on a mismatch, so the upload is aborted
 *   and never completed (the object only becomes visible on completion).
 * - Every object carries `x-amz-meta-sha256`; `has`/`stat` require it.
 */

export interface S3BlobStoreOptions {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Default 64 MiB. Tests lower it (S3's minimum part size is 5 MiB). */
  multipartThresholdBytes?: number;
}

const MAX_SIGNED_SECONDS = 604_800; // R2 and S3 SigV4 maximum (7 days)
const DEFAULT_MULTIPART = 64 * 1024 * 1024;

interface S3ErrorLike {
  name?: string;
  code?: string;
  $metadata?: { httpStatusCode?: number };
  message?: string;
}

const statusOf = (err: unknown): number | undefined => (err as S3ErrorLike).$metadata?.httpStatusCode;
const isNotFound = (err: unknown): boolean => {
  const e = err as S3ErrorLike;
  return e.name === 'NoSuchKey' || e.name === 'NotFound' || statusOf(err) === 404;
};

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH']);

/** True when the error came from the store or the network (not from the caller's data stream). */
function isStoreError(err: unknown): boolean {
  const e = err as S3ErrorLike & { cause?: { code?: string } };
  return (
    e.$metadata !== undefined ||
    NETWORK_CODES.has(e.code ?? '') ||
    NETWORK_CODES.has(e.cause?.code ?? '') ||
    e.name === 'TimeoutError' ||
    e.name === 'AbortError'
  );
}

/** A store failure as BlobUnavailableError, never echoing credentials or signed URLs. */
function unavailable(what: string, err: unknown): BlobUnavailableError {
  const e = err as S3ErrorLike;
  const detail = [e.name ?? e.code, statusOf(err) ? `HTTP ${statusOf(err)}` : undefined].filter(Boolean).join(', ');
  return new BlobUnavailableError(`blob store ${what} failed${detail ? ` (${detail})` : ''}`, { cause: err });
}

/** RFC 6266 / 5987 `inline` disposition with a UTF-8 filename. */
export function inlineDisposition(filename?: string): string {
  if (!filename) return 'inline';
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `inline; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function createS3BlobStore(opts: S3BlobStoreOptions): BlobStore {
  const config: S3ClientConfig = {
    endpoint: opts.endpoint,
    region: opts.region,
    credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
    // Path-style URLs work with R2, MinIO and AWS alike.
    forcePathStyle: true,
    // Only send / require checksums when an operation needs them (R2 and older MinIO reject some defaults).
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  };
  const client = new S3Client(config);
  const Bucket = opts.bucket;
  const threshold = opts.multipartThresholdBytes ?? DEFAULT_MULTIPART;

  async function head(sha256: string): Promise<BlobRef | null> {
    assertSha256(sha256);
    try {
      const r = await client.send(new HeadObjectCommand({ Bucket, Key: blobKey(sha256) }));
      if (r.Metadata?.sha256 !== sha256 || typeof r.ContentLength !== 'number') return null;
      return { sha256, size: r.ContentLength };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw unavailable('head', err);
    }
  }

  async function putSmall(ref: BlobRef, data: Readable, contentType: string): Promise<'stored' | 'existed'> {
    // Verify everything before a single byte is sent.
    const scratch = await mkdtemp(path.join(tmpdir(), 'ancestry-s3put-'));
    const tmp = path.join(scratch, 'blob');
    try {
      try {
        await pipeline(data, verifyingStream(ref.sha256, ref.size), createWriteStream(tmp));
      } catch (err) {
        if ((err as Error).message.startsWith(`blob ${ref.sha256}`)) throw new BlobIntegrityError((err as Error).message, { cause: err });
        throw err;
      }
      try {
        await client.send(
          new PutObjectCommand({
            Bucket,
            Key: blobKey(ref.sha256),
            Body: createReadStream(tmp),
            ContentLength: ref.size,
            ContentType: contentType,
            Metadata: { sha256: ref.sha256 },
            IfNoneMatch: '*',
          }),
        );
        return 'stored';
      } catch (err) {
        if (statusOf(err) === 412 || (err as S3ErrorLike).name === 'PreconditionFailed') return 'existed';
        if (!isStoreError(err)) throw err;
        throw unavailable('put', err);
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  async function putLarge(ref: BlobRef, data: Readable, contentType: string): Promise<'stored'> {
    const checked = verifyingStream(ref.sha256, ref.size);
    data.on('error', (e) => checked.destroy(e));
    data.pipe(checked);
    const upload = new Upload({
      client,
      params: { Bucket, Key: blobKey(ref.sha256), Body: checked, ContentType: contentType, Metadata: { sha256: ref.sha256 } },
      queueSize: 4,
      partSize: Math.max(5 * 1024 * 1024, Math.min(threshold, 64 * 1024 * 1024)),
      leavePartsOnError: false,
    });
    try {
      await upload.done();
      return 'stored';
    } catch (err) {
      const msg = (err as Error).message ?? '';
      if (msg.startsWith(`blob ${ref.sha256}`)) throw new BlobIntegrityError(msg, { cause: err });
      if (err instanceof BlobError) throw err;
      if (!isStoreError(err)) throw err; // the caller's data stream failed
      throw unavailable('multipart put', err);
    } finally {
      data.destroy();
    }
  }

  async function deleteDerived(sha256: string): Promise<void> {
    let token: string | undefined;
    do {
      const r = await client.send(new ListObjectsV2Command({ Bucket, Prefix: `derived/${sha256}/`, ContinuationToken: token }));
      const keys = (r.Contents ?? []).map((o) => o.Key).filter((k): k is string => typeof k === 'string');
      if (keys.length > 0) await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }));
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
  }

  const store: BlobStore = {
    driver: 's3',

    async has(sha256) {
      return (await head(sha256)) !== null;
    },

    stat: head,

    async get(sha256, range) {
      assertSha256(sha256);
      if (range) {
        if (!Number.isSafeInteger(range.start) || range.start < 0) throw new RangeError(`range start ${range.start} is invalid`);
        if (range.end !== undefined && (!Number.isSafeInteger(range.end) || range.end < range.start)) throw new RangeError(`range end ${range.end} before start`);
      }
      try {
        const r = await client.send(
          new GetObjectCommand({ Bucket, Key: blobKey(sha256), ...(range ? { Range: `bytes=${range.start}-${range.end ?? ''}` } : {}) }),
        );
        return r.Body as Readable;
      } catch (err) {
        if (isNotFound(err)) throw new BlobNotFoundError(sha256, { cause: err });
        if (statusOf(err) === 416) throw new RangeError(`range outside blob ${sha256}`);
        throw unavailable('get', err);
      }
    },

    async open(sha256) {
      return store.get(sha256);
    },

    async put(ref, data, putOpts) {
      assertSha256(ref.sha256);
      if (!Number.isSafeInteger(ref.size) || ref.size < 0) throw new TypeError(`invalid blob size ${ref.size}`);
      // Skip the upload when an identical, complete copy is already stored.
      if (await head(ref.sha256)) {
        data.destroy();
        return 'existed';
      }
      const contentType = putOpts?.contentType ?? 'application/octet-stream';
      return ref.size >= threshold ? putLarge(ref, data, contentType) : putSmall(ref, data, contentType);
    },

    async write(sha256, size, data) {
      await store.put({ sha256, size }, data);
    },

    async *list() {
      let token: string | undefined;
      do {
        let r;
        try {
          r = await client.send(new ListObjectsV2Command({ Bucket, Prefix: 'blobs/', ContinuationToken: token }));
        } catch (err) {
          throw unavailable('list', err);
        }
        for (const o of r.Contents ?? []) {
          const sha256 = o.Key ? shaFromBlobKey(o.Key) : null;
          if (sha256 && typeof o.Size === 'number') yield { sha256, size: o.Size };
        }
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
    },

    async delete(sha256) {
      assertSha256(sha256);
      try {
        await client.send(new DeleteObjectCommand({ Bucket, Key: blobKey(sha256) }));
        await deleteDerived(sha256);
      } catch (err) {
        if (isNotFound(err)) return;
        throw unavailable('delete', err);
      }
    },

    async signedUrl(sha256, o) {
      assertSha256(sha256);
      if (!Number.isInteger(o.expiresSeconds) || o.expiresSeconds < 1 || o.expiresSeconds > MAX_SIGNED_SECONDS) {
        throw new RangeError(`expiresSeconds must be 1–${MAX_SIGNED_SECONDS}, got ${o.expiresSeconds}`);
      }
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: blobKey(sha256),
          ResponseContentType: o.contentType,
          ResponseContentDisposition: inlineDisposition(o.filename),
        }),
        { expiresIn: o.expiresSeconds },
      );
    },

    async getDerived(sha256, variant) {
      const Key = derivedKey(sha256, variant);
      try {
        const r = await client.send(new GetObjectCommand({ Bucket, Key }));
        return r.Body as Readable;
      } catch (err) {
        if (isNotFound(err)) return null;
        throw unavailable('get derived', err);
      }
    },

    async putDerived(sha256, variant, data, contentType) {
      const Key = derivedKey(sha256, variant);
      try {
        await client.send(new PutObjectCommand({ Bucket, Key, Body: data, ContentLength: data.length, ContentType: contentType }));
      } catch (err) {
        throw unavailable('put derived', err);
      }
    },
  };
  return store;
}
