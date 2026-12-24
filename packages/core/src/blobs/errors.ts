/** Story 26.2 — blob-store errors (spec §1). `code` is stable for callers and HTTP mapping. */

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
