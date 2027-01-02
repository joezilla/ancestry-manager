/** Blob-store errors (spec §1). `code` is stable for callers and HTTP mapping. */

export class BlobError extends Error {
  constructor(
    readonly code: 'blob_not_found' | 'blob_unavailable' | 'blob_integrity' | 'blob_config',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** The store is reachable and the blob is absent. */
export class BlobNotFoundError extends BlobError {
  constructor(readonly sha256: string, options?: { cause?: unknown }) {
    super('blob_not_found', `blob ${sha256} is not in the store`, options);
  }
}

/** The store cannot be reached (and, with a cache, the blob is not cached). */
export class BlobUnavailableError extends BlobError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('blob_unavailable', message, options);
  }
}

/** Bytes don't match the expected SHA-256 or size. Nothing was stored. */
export class BlobIntegrityError extends BlobError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('blob_integrity', message, options);
  }
}

/** Configuration missing or invalid (raised at startup). Never contains secret values. */
export class BlobConfigError extends BlobError {
  constructor(message: string) {
    super('blob_config', message);
  }
}

const PERMANENT_STATUS = new Set([400, 403, 413]);
const PERMANENT_CODES = new Set(['EntityTooLarge', 'AccessDenied', 'InvalidAccessKeyId', 'SignatureDoesNotMatch', 'InvalidBucketName', 'NoSuchBucket']);

/**
 * True when the remote refused a request for good (bad credentials, a bucket
 * policy, a size limit): retrying soon won't help, the owner has to fix the
 * cause. Looks at the error and its `cause` (the S3 driver wraps SDK errors
 * in BlobUnavailableError).
 */
export function isPermanentRefusal(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const x = e as { name?: unknown; code?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: unknown } };
    const status = x.$metadata?.httpStatusCode;
    if (typeof status === 'number' && PERMANENT_STATUS.has(status)) return true;
    for (const c of [x.name, x.code, x.Code]) if (typeof c === 'string' && PERMANENT_CODES.has(c)) return true;
  }
  return false;
}

/** An error's message for status and logs: no URLs (they can carry signatures), no file paths, at most 200 characters. */
export function safeBlobErrorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')
    .replace(/(?:[A-Za-z]:)?(?:[\\/][^\s'"\\/,)]+){2,}[\\/]?/g, '<path>')
    .slice(0, 200);
}
