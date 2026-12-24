/**
 * Story 26.8 / 26.2 — streaming helpers shared by the blob stores and the
 * export/import: hash a file, hash a stream, and a verifying stream that
 * fails before it ends when the bytes don't match.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Transform } from 'node:stream';
import { BlobIntegrityError } from './errors.js';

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
 * (atomic sinks) therefore never keep corrupt data. A mismatch fails with
 * `BlobIntegrityError`, so callers can tell it apart from a source failure.
 */
export function verifyingStream(expectedSha256: string, expectedSize: number): Transform {
  const hash = createHash('sha256');
  let size = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > expectedSize) {
        cb(new BlobIntegrityError(`blob ${expectedSha256}: more than the expected ${expectedSize} bytes`));
        return;
      }
      hash.update(chunk);
      cb(null, chunk);
    },
    flush(cb) {
      const got = hash.digest('hex');
      if (got !== expectedSha256 || size !== expectedSize) {
        cb(new BlobIntegrityError(`blob ${expectedSha256}: read back as ${got} (${size} bytes, expected ${expectedSize})`));
      } else cb();
    },
  });
}
