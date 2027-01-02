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
import { BlobError, BlobNotFoundError, BlobUnavailableError } from './errors.js';
import { assertSha256, blobKey, derivedKey, shaFromBlobKey } from './keys.js';
import { verifyingStream } from './streams.js';
import type { BlobRef, BlobStore } from './types.js';

/**
 * The S3-compatible blob store (Cloudflare R2 by default;
 * AWS S3 and MinIO work the same). Spec §2, ADR-P1.
 *
 * Loaded only through `createBlobStore` (dynamic import), so setups without
 * S3 never load the AWS SDK.
 *
 * - Below `multipartThresholdBytes` (64 MiB): the bytes are verified into a
 *   temp file first, then sent with one conditional `PutObject`
 *   (`If-None-Match: *`) carrying `x-amz-checksum-sha256`, so the server
 *   rejects bytes damaged on the way. A 412/409 is re-checked with HEAD:
 *   a valid copy is `existed`; an invalid one (wrong size, no metadata) is
 *   overwritten. Servers without conditional puts get a plain put (HEAD
 *   already showed no valid copy).
 * - At or above it: multipart via `lib-storage` (8 MiB parts, 4 in flight by default), fed through a verifying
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
  /** Parts of one multipart upload in flight (default 4; lower it when several uploads run at once). */
  multipartQueueSize?: number;
}

const MAX_SIGNED_SECONDS = 604_800; // R2 and S3 SigV4 maximum (7 days)
const DEFAULT_MULTIPART = 64 * 1024 * 1024;
const MAX_PART = 8 * 1024 * 1024; // 4 parts in flight → at most ~32 MiB buffered per upload
const MIN_PART = 5 * 1024 * 1024; // S3's minimum part size
const CONNECT_TIMEOUT_MS = 10_000;
const SOCKET_TIMEOUT_MS = 120_000; // idle socket, not total request time

interface S3ErrorLike {
  name?: string;
  code?: string;
  $metadata?: { httpStatusCode?: number };
  message?: string;
}

const statusOf = (err: unknown): number | undefined => (err as S3ErrorLike).$metadata?.httpStatusCode;
/** The key is absent. A missing bucket (`NoSuchBucket`) is a store failure, not "absent". */
const isNotFound = (err: unknown): boolean => {
  const e = err as S3ErrorLike;
  if (e.name === 'NoSuchBucket' || e.code === 'NoSuchBucket') return false;
  return e.name === 'NoSuchKey' || e.name === 'NotFound' || statusOf(err) === 404;
};
const isPreconditionConflict = (err: unknown): boolean => {
  const e = err as S3ErrorLike;
  return statusOf(err) === 412 || statusOf(err) === 409 || e.name === 'PreconditionFailed' || e.name === 'ConditionalRequestConflict';
};
/** The server doesn't support `If-None-Match` on PutObject. */
const isConditionalUnsupported = (err: unknown): boolean => {
  const e = err as S3ErrorLike;
  return statusOf(err) === 501 || e.name === 'NotImplemented';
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

/**
 * RFC 6266 / 5987 `Content-Disposition` with a UTF-8 filename:
 * `attachment` for anything the serving policy won't show inline.
 */
export function contentDisposition(type: 'inline' | 'attachment', filename?: string): string {
  if (!filename) return type;
  // A lone UTF-16 surrogate would make encodeURIComponent throw.
  filename = filename.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** RFC 6266 / 5987 `inline` disposition with a UTF-8 filename. */
export function inlineDisposition(filename?: string): string {
  return contentDisposition('inline', filename);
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
    // Fail instead of hanging on a stalled connection.
    requestHandler: { connectionTimeout: CONNECT_TIMEOUT_MS, requestTimeout: SOCKET_TIMEOUT_MS },
  };
  const client = new S3Client(config);
  const Bucket = opts.bucket;
  const threshold = opts.multipartThresholdBytes ?? DEFAULT_MULTIPART;
  const queueSize = opts.multipartQueueSize ?? 4;

  async function head(sha256: string, signal?: AbortSignal): Promise<BlobRef | null> {
    assertSha256(sha256);
    try {
      const r = await client.send(new HeadObjectCommand({ Bucket, Key: blobKey(sha256) }), signal ? { abortSignal: signal } : {});
      if (r.Metadata?.sha256 !== sha256 || typeof r.ContentLength !== 'number') return null;
      return { sha256, size: r.ContentLength };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw unavailable('head', err);
    }
  }

  /** Re-check after a conditional put was refused: a valid copy is 'existed', anything else must be replaced. */
  async function validCopy(ref: BlobRef, signal?: AbortSignal): Promise<boolean> {
    const h = await head(ref.sha256, signal);
    return h !== null && h.size === ref.size;
  }

  async function putSmall(ref: BlobRef, data: Readable, contentType: string, signal?: AbortSignal): Promise<'stored' | 'existed'> {
    // Verify everything before a single byte is sent (a mismatch throws BlobIntegrityError).
    const scratch = await mkdtemp(path.join(tmpdir(), 'ancestry-s3put-'));
    const tmp = path.join(scratch, 'blob');
    const send = async (conditional: boolean): Promise<void> => {
      const body = createReadStream(tmp);
      try {
        await client.send(
          new PutObjectCommand({
            Bucket,
            Key: blobKey(ref.sha256),
            Body: body,
            ContentLength: ref.size,
            ContentType: contentType,
            Metadata: { sha256: ref.sha256 },
            // The server recomputes it and refuses the put on a mismatch.
            ChecksumSHA256: Buffer.from(ref.sha256, 'hex').toString('base64'),
            ...(conditional ? { IfNoneMatch: '*' } : {}),
          }),
          signal ? { abortSignal: signal } : {},
        );
      } finally {
        body.destroy();
      }
    };
    try {
      await pipeline(data, verifyingStream(ref.sha256, ref.size), createWriteStream(tmp), signal ? { signal } : {});
      try {
        await send(true);
        return 'stored';
      } catch (err) {
        if (isPreconditionConflict(err)) {
          if (await validCopy(ref, signal)) return 'existed';
          // An object without our metadata, or of the wrong size, sits at the key: replace it.
        } else if (!isConditionalUnsupported(err)) {
          throw isStoreError(err) ? unavailable('put', err) : err;
        }
      }
      try {
        await send(false);
        return 'stored';
      } catch (err) {
        throw isStoreError(err) ? unavailable('put', err) : err;
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  async function putLarge(ref: BlobRef, data: Readable, contentType: string, signal?: AbortSignal): Promise<'stored'> {
    const checked = verifyingStream(ref.sha256, ref.size);
    let sourceError: unknown;
    data.on('error', (e) => {
      sourceError = e;
      checked.destroy(e);
    });
    data.pipe(checked);
    const upload = new Upload({
      client,
      params: { Bucket, Key: blobKey(ref.sha256), Body: checked, ContentType: contentType, Metadata: { sha256: ref.sha256 } },
      queueSize: queueSize,
      partSize: Math.max(MIN_PART, Math.min(threshold, MAX_PART)),
      leavePartsOnError: false,
    });
    const onAbort = (): void => void upload.abort().catch(() => undefined);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      if (signal?.aborted) onAbort();
      await upload.done();
      return 'stored';
    } catch (err) {
      if (err instanceof BlobError) throw err;
      if (sourceError !== undefined) throw sourceError; // the caller's data stream failed, not the store
      if (!isStoreError(err)) throw err;
      throw unavailable('multipart put', err);
    } finally {
      signal?.removeEventListener('abort', onAbort);
      data.destroy();
    }
  }

  async function deleteDerived(sha256: string): Promise<void> {
    let token: string | undefined;
    do {
      const r = await client.send(new ListObjectsV2Command({ Bucket, Prefix: `derived/${sha256}/`, ContinuationToken: token }));
      const keys = (r.Contents ?? []).map((o) => o.Key).filter((k): k is string => typeof k === 'string');
      if (keys.length > 0) {
        const d = await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }));
        const failed = d.Errors ?? [];
        if (failed.length > 0) throw new BlobUnavailableError(`blob store could not delete ${failed.length} derived file(s) of ${sha256} (${failed[0]?.Code ?? 'error'})`);
      }
      token = nextToken(r, 'delete derived');
    } while (token);
  }

  /** The continuation token, or a failure when the store says "truncated" without one (never a silent partial result). */
  function nextToken(r: { IsTruncated?: boolean | undefined; NextContinuationToken?: string | undefined }, what: string): string | undefined {
    if (!r.IsTruncated) return undefined;
    if (!r.NextContinuationToken) throw new BlobUnavailableError(`blob store ${what} failed (truncated listing without a continuation token)`);
    return r.NextContinuationToken;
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
      // A source error before the pipeline is attached must not crash the process.
      data.on('error', () => undefined);
      try {
        assertSha256(ref.sha256);
        if (!Number.isSafeInteger(ref.size) || ref.size < 0) throw new TypeError(`invalid blob size ${ref.size}`);
        // Skip the upload when a complete copy (our metadata, the right size) is already stored.
        const signal = putOpts?.signal;
        if (await validCopy(ref, signal)) {
          data.destroy();
          return 'existed';
        }
        const contentType = putOpts?.contentType ?? 'application/octet-stream';
        return await (ref.size >= threshold ? putLarge(ref, data, contentType, signal) : putSmall(ref, data, contentType, signal));
      } catch (err) {
        data.destroy();
        throw err;
      }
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
          if (sha256 && typeof o.Size === 'number') yield { sha256, size: o.Size, ...(o.LastModified ? { modified: o.LastModified.toISOString() } : {}) };
        }
        token = nextToken(r, 'list');
      } while (token);
    },

    async delete(sha256) {
      assertSha256(sha256);
      // Derived files first: if that fails, the source is still there and a retry finds both.
      try {
        await deleteDerived(sha256);
      } catch (err) {
        if (err instanceof BlobError) throw err;
        throw unavailable('delete derived', err);
      }
      try {
        await client.send(new DeleteObjectCommand({ Bucket, Key: blobKey(sha256) }));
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
          ResponseContentDisposition: contentDisposition(o.disposition ?? 'inline', o.filename),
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
