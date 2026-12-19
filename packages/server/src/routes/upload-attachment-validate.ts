/**
 * Story 13.3 — streaming validation helpers for `POST /api/upload_attachment`.
 *
 * Two responsibilities, both stream-shaped so the upload route does not buffer
 * the full payload in memory (critical for the 500 MB video case):
 *
 *   - `detectMimeFromStream(input)` wraps an upload's body stream with
 *     `file-type`'s magic-byte sniffer. Returns a pass-through stream that
 *     re-emits every byte (so the caller can pipe it onward to a write
 *     stream) plus the detected MIME / extension (or `null` when the bytes
 *     don't match any known signature — see "Text-format caveat" below).
 *
 *   - `createHashingPassthrough()` returns a `Transform` that updates a
 *     running SHA-256 hash on every chunk and re-emits the chunk unchanged.
 *     `finalize()` returns the hex digest. Used so the route can record a
 *     content hash without re-reading the file from disk after the write.
 *
 * Text-format caveat: `file-type` deliberately does NOT detect plain text
 * (text/plain), markdown, SRT, or GEDCOM — none of those formats carry magic
 * bytes. For those uploads the caller must fall back to the declared
 * Content-Type. The fallback policy lives in the route, not here.
 */

import { createHash, type Hash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { fileTypeStream } from 'file-type';

/**
 * Wrap a multipart upload's body stream with file-type's magic-byte sniffer.
 *
 * Returns the wrapped pass-through stream (suitable for `pipeline()` onward
 * to a write stream) plus the detected MIME + extension. `detected` is `null`
 * when the bytes do not match any signature file-type knows about — most
 * commonly for plain-text formats which the route handles via declared-MIME
 * fallback.
 *
 * The wrapping is non-destructive: every byte from `input` is re-emitted by
 * `passthrough` in the original order. file-type buffers the first ~4 KB
 * internally for detection, then re-emits them ahead of the rest.
 */
export async function detectMimeFromStream(
  input: NodeJS.ReadableStream,
): Promise<{
  detected: { mime: string; ext: string } | null;
  passthrough: Readable;
}> {
  // file-type >= 22 accepts only web ReadableStreams. Bridge Node -> web for
  // the sniffer and web -> Node for the caller, so the route's `pipeline()`
  // (hashing Transform -> fs write stream) is unchanged. Both adapters are
  // streaming with backpressure; source errors propagate through to the
  // returned Readable.
  const wrapped = await fileTypeStream(
    Readable.toWeb(input as Readable) as NodeWebReadableStream<Uint8Array>,
  );
  const ft = wrapped.fileType;
  return {
    detected: ft ? { mime: ft.mime, ext: ft.ext } : null,
    passthrough: Readable.fromWeb(wrapped as NodeWebReadableStream<Uint8Array>),
  };
}

/**
 * SHA-256 hashing Transform. Updates the hash on every chunk and re-emits
 * the chunk unchanged so it can be threaded into a `pipeline()` between the
 * sniff helper and the destination write stream.
 *
 * Usage:
 *   const { stream, finalize } = createHashingPassthrough();
 *   await pipeline(source, stream, dest);
 *   const sha256Hex = finalize();
 *
 * `finalize()` must be called exactly once, after the pipeline has resolved.
 * Calling it before the stream ends returns the hash of bytes seen so far.
 */
export function createHashingPassthrough(): {
  stream: Transform;
  finalize: () => string;
} {
  const hash: Hash = createHash('sha256');
  const stream = new Transform({
    transform(chunk, _enc, cb) {
      hash.update(chunk);
      cb(null, chunk);
    },
  });
  return {
    stream,
    finalize: () => hash.digest('hex'),
  };
}

/** Sentinel error code emitted by {@link createByteCountingPassthrough} when `hardMax` is exceeded. */
export const PAYLOAD_OVER_HARD_MAX = 'PAYLOAD_OVER_HARD_MAX';

/**
 * Byte-counting Transform. Used so the route can enforce per-kind hard caps
 * against the actual stream length after detection has classified the kind
 * (the plugin-level `fileSize` limit is the global max across all kinds).
 *
 * When `hardMax` is provided, the Transform aborts the pipeline as soon as
 * the cumulative byte count exceeds it (emitted error has
 * `code: PAYLOAD_OVER_HARD_MAX`). This is the primary defense against
 * resource-exhaustion uploads under the plugin-level cap — without it, a
 * 500 MB plugin ceiling lets a hostile client force per-kind-violating
 * writes (e.g. 500 MB of "text/plain" with a 25 MB kind cap) onto disk
 * before the post-pipeline check would fire.
 *
 * Like {@link createHashingPassthrough}, this re-emits every chunk unchanged.
 */
export function createByteCountingPassthrough(opts?: { hardMax?: number }): {
  stream: Transform;
  total: () => number;
} {
  let bytes = 0;
  const hardMax = opts?.hardMax;
  const stream = new Transform({
    transform(chunk, _enc, cb) {
      bytes += chunk.length;
      if (hardMax !== undefined && bytes > hardMax) {
        const err = new Error(
          `payload exceeds hard cap (${bytes} > ${hardMax} bytes)`,
        ) as NodeJS.ErrnoException;
        err.code = PAYLOAD_OVER_HARD_MAX;
        cb(err);
        return;
      }
      cb(null, chunk);
    },
  });
  return {
    stream,
    total: () => bytes,
  };
}

/** Sentinel error code emitted by {@link createTextValidatingPassthrough} on UTF-8 / NUL violation. */
export const INVALID_TEXT_PAYLOAD = 'INVALID_TEXT_PAYLOAD';

/**
 * Validating Transform for text/gedcom fallback uploads (Story 13.3 review D1).
 *
 * `file-type` cannot detect plain-text formats — they have no magic bytes.
 * The route falls back to the declared Content-Type for `text` and `gedcom`
 * kinds. Without this Transform, a binary payload (executable, encoded
 * shellcode) declared as `text/plain` would be accepted and indexed.
 *
 * On every chunk:
 *   - Reject if the chunk contains any NUL byte (`0x00`). Real text formats
 *     never carry NUL.
 *   - Stream-decode as UTF-8 with `fatal: true` — `TextDecoder` throws on
 *     malformed sequences. Multibyte codepoints split across chunks are
 *     handled by the streaming decoder.
 *
 * On stream end: finalize the decoder — throws if the stream ended mid-codepoint.
 *
 * Emitted errors carry `code: INVALID_TEXT_PAYLOAD` so the route can map
 * them to a 415 Problem-Details response.
 */
export function createTextValidatingPassthrough(): Transform {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      if (chunk.includes(0)) {
        const err = new Error('NUL byte in text payload') as NodeJS.ErrnoException;
        err.code = INVALID_TEXT_PAYLOAD;
        cb(err);
        return;
      }
      try {
        decoder.decode(chunk, { stream: true });
      } catch {
        const err = new Error('malformed UTF-8 in text payload') as NodeJS.ErrnoException;
        err.code = INVALID_TEXT_PAYLOAD;
        cb(err);
        return;
      }
      cb(null, chunk);
    },
    flush(cb) {
      try {
        decoder.decode(); // finalize — throws on truncated codepoint
        cb();
      } catch {
        const err = new Error('truncated UTF-8 in text payload') as NodeJS.ErrnoException;
        err.code = INVALID_TEXT_PAYLOAD;
        cb(err);
      }
    },
  });
}
