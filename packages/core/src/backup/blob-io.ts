import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Transform, type Readable } from 'node:stream';

/**
 * Story 26.8 — the blob section of an export. Epic 26's BlobStore drivers
 * (26.2) implement these; until then exports carry no blobs (binaries are
 * still inside git) and only tests use them.
 */
export interface BlobSource {
  /** Every blob to export. */
  list(): AsyncIterable<{ sha256: string; size: number }>;
  open(sha256: string): Promise<Readable>;
}

/**
 * Where an import puts blobs. Contract (Story 26.8 review):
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

/** SHA-256 and byte count of a file, streamed (the bundle is gigabytes). */
export async function sha256File(file: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    const buf = chunk as Buffer;
    hash.update(buf);
    size += buf.length;
  }
  return { sha256: hash.digest('hex'), size };
}

/** A pass-through stream that hashes and counts what flows through it. */
export function hashingStream(): Transform & { result: () => { sha256: string; size: number } } {
  const hash = createHash('sha256');
  let size = 0;
  const t = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      size += chunk.length;
      cb(null, chunk);
    },
  });
  let digest: string | null = null;
  return Object.assign(t, {
    result: () => {
      digest ??= hash.digest('hex');
      return { sha256: digest, size };
    },
  });
}

/**
 * A pass-through stream that fails — before it ends — unless exactly the
 * expected bytes went through. Consumers that commit only on a clean end
 * (atomic sinks) therefore never keep corrupt data.
 */
export function verifyingStream(expectedSha256: string, expectedSize: number): Transform {
  const hash = createHash('sha256');
  let size = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > expectedSize) {
        cb(new Error(`blob ${expectedSha256}: more than the expected ${expectedSize} bytes`));
        return;
      }
      hash.update(chunk);
      cb(null, chunk);
    },
    flush(cb) {
      const got = hash.digest('hex');
      if (got !== expectedSha256 || size !== expectedSize) {
        cb(new Error(`blob ${expectedSha256}: read back as ${got} (${size} bytes, expected ${expectedSize})`));
      } else cb();
    },
  });
}
