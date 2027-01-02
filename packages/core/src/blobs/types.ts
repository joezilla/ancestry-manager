import type { Readable } from 'node:stream';

/** A blob's identity: lowercase hex SHA-256 of the full content, and its byte count. */
export interface BlobRef {
  sha256: string;
  size: number;
}

/** A listed blob, with when it was stored (ISO; drives GC's grace period). */
export interface BlobListing extends BlobRef {
  modified?: string | undefined;
}

/**
 * The blob section of an export. Epic 26's BlobStore drivers
 * (26.2) implement these; until then exports carry no blobs (binaries are
 * still inside git) and only tests use them.
 */
export interface BlobSource {
  /** Every blob to export. */
  list(): AsyncIterable<BlobRef>;
  open(sha256: string): Promise<Readable>;
}

/**
 * Where an import puts blobs. Contract:
 * - `write` must be atomic: a blob becomes visible under `sha256` only once
 *   all its bytes are stored (temp file + rename, or a conditional put), so a
 *   failed or interrupted write never leaves a truncated object behind;
 * - `has` means "a complete, verified copy is stored"; the import trusts it
 *   and skips that blob;
 * - the stream given to `write` is a `verifyingStream`: if the bytes don't
 *   match `sha256`/`size` it errors before it ends, so an atomic sink never
 *   publishes a bad blob.
 */
export interface BlobSink {
  has(sha256: string): Promise<boolean>;
  write(sha256: string, size: number, data: Readable): Promise<void>;
}

/**
 * The blob store (spec `docs/design/blob-storage-spec.md` §1,
 * ADR-P1). Blobs are immutable and addressed by SHA-256; a blob becomes
 * visible only once all its bytes are stored and verified.
 */
export interface BlobStore extends BlobSource, BlobSink {
  /** `cached` = a local cache + outbox around a remote store. */
  readonly driver: 'local' | 's3' | 'cached';
  /** Complete and verified copy present. */
  has(sha256: string): Promise<boolean>;
  stat(sha256: string): Promise<BlobRef | null>;
  /** Read a blob, or a byte range of it (`end` inclusive). Throws BlobNotFoundError / BlobUnavailableError. */
  get(sha256: string, range?: { start: number; end?: number }): Promise<Readable>;
  /** BlobSource.open = get(sha256). */
  open(sha256: string): Promise<Readable>;
  /**
   * Store a blob atomically, verifying the bytes against `ref` while they
   * stream. On a mismatch nothing becomes visible and BlobIntegrityError is
   * thrown. Returns 'existed' when the blob was already present (dedupe).
   * `signal` aborts a put in progress (shutdown); nothing becomes visible.
   */
  put(ref: BlobRef, data: Readable, opts?: { contentType?: string; signal?: AbortSignal }): Promise<'stored' | 'existed'>;
  /** BlobSink.write = put({ sha256, size }, data). */
  write(sha256: string, size: number, data: Readable): Promise<void>;
  /** Every stored source blob (never derived blobs or temporary files), with its store time when known. */
  list(): AsyncIterable<BlobListing>;
  /** GC only (behind the human-gated delete). Removes the blob and its derived files. Idempotent. */
  delete(sha256: string): Promise<void>;
  /** A time-limited GET URL (S3); null for the local driver. `disposition` (default inline). */
  signedUrl(
    sha256: string,
    opts: { expiresSeconds: number; contentType: string; filename?: string; disposition?: 'inline' | 'attachment' | undefined },
  ): Promise<string | null>;
  /**
   * A read-only local file holding the complete blob, when this
   * store has one (the local driver; the cached store's outbox or cache copy);
   * null otherwise. For tools that need a path (ffprobe). Never write to it.
   */
  localPath?(sha256: string): Promise<string | null>;
  /** Derived files (thumbnails, page renders), keyed by source SHA-256 + variant. */
  getDerived(sha256: string, variant: string): Promise<Readable | null>;
  putDerived(sha256: string, variant: string, data: Buffer, contentType: string): Promise<void>;
}
