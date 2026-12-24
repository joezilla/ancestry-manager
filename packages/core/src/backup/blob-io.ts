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

export interface BlobSink {
  has(sha256: string): Promise<boolean>;
  /** Store a blob whose bytes have already been verified against `sha256`. */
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
