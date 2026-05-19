/**
 * Story 13.3 — unit tests for the streaming validation helpers.
 *
 * Verifies in isolation (no Fastify, no file I/O) that:
 *   - magic-byte detection correctly identifies common formats
 *   - the passthrough stream re-emits every byte unchanged
 *   - SHA-256 hashing matches `crypto.createHash` over the same input
 *   - byte counting is exact for any chunking pattern
 */
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { describe, expect, it } from 'vitest';
import {
  createByteCountingPassthrough,
  createHashingPassthrough,
  createTextValidatingPassthrough,
  detectMimeFromStream,
  INVALID_TEXT_PAYLOAD,
  PAYLOAD_OVER_HARD_MAX,
} from './upload-attachment-validate.js';

/** 1×1 transparent PNG (smallest valid PNG payload). */
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);

/** Minimal valid PDF — header + EOF marker. file-type sniffs the '%PDF-' prefix. */
const TINY_PDF = Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n%%EOF\n', 'binary');

/** Minimal valid JPEG — SOI + APP0 (JFIF) + EOI. file-type sniffs the SOI marker. */
const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010100000100010000ffd9',
  'hex',
);

/** Plain text — no magic bytes. file-type returns undefined. */
const TINY_TXT = Buffer.from('Hello, world!\n', 'utf8');

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

describe('detectMimeFromStream', () => {
  it('detects PNG magic bytes and re-emits the full payload', async () => {
    const { detected, passthrough } = await detectMimeFromStream(Readable.from(TINY_PNG));
    expect(detected?.mime).toBe('image/png');
    expect(detected?.ext).toBe('png');
    const collected = await collect(passthrough);
    expect(collected.equals(TINY_PNG)).toBe(true);
  });

  it('detects PDF magic bytes', async () => {
    const { detected } = await detectMimeFromStream(Readable.from(TINY_PDF));
    expect(detected?.mime).toBe('application/pdf');
    expect(detected?.ext).toBe('pdf');
  });

  it('detects JPEG magic bytes', async () => {
    const { detected } = await detectMimeFromStream(Readable.from(TINY_JPEG));
    expect(detected?.mime).toBe('image/jpeg');
    expect(detected?.ext).toBe('jpg');
  });

  it('returns null for plain text (no magic bytes)', async () => {
    const { detected, passthrough } = await detectMimeFromStream(Readable.from(TINY_TXT));
    expect(detected).toBeNull();
    // Even when undetected, the passthrough still re-emits the bytes.
    const collected = await collect(passthrough);
    expect(collected.equals(TINY_TXT)).toBe(true);
  });
});

describe('createHashingPassthrough', () => {
  it("matches crypto.createHash('sha256') over the same input", async () => {
    const expected = createHash('sha256').update(TINY_PNG).digest('hex');
    const { stream, finalize } = createHashingPassthrough();
    const collected = await collect(Readable.from(TINY_PNG).pipe(stream));
    expect(collected.equals(TINY_PNG)).toBe(true);
    expect(finalize()).toBe(expected);
  });

  it('hashes correctly under chunked input', async () => {
    const big = Buffer.concat([TINY_PNG, TINY_PDF, TINY_JPEG, TINY_TXT]);
    const expected = createHash('sha256').update(big).digest('hex');
    const { stream, finalize } = createHashingPassthrough();
    // Emit one byte at a time to stress the chunking path.
    const oneByteAtATime = Readable.from(
      (function* () {
        for (let i = 0; i < big.length; i++) yield big.subarray(i, i + 1);
      })(),
    );
    await collect(oneByteAtATime.pipe(stream));
    expect(finalize()).toBe(expected);
  });
});

describe('createByteCountingPassthrough', () => {
  it('counts exactly the number of bytes that flow through', async () => {
    const { stream, total } = createByteCountingPassthrough();
    await collect(Readable.from(TINY_PNG).pipe(stream));
    expect(total()).toBe(TINY_PNG.length);
  });

  it('returns 0 before any chunks arrive', () => {
    const { total } = createByteCountingPassthrough();
    expect(total()).toBe(0);
  });

  it('counts correctly when composed in a pipeline with the hashing helper', async () => {
    const big = Buffer.concat([TINY_PDF, TINY_PNG, TINY_JPEG]);
    const expected = createHash('sha256').update(big).digest('hex');
    const counter = createByteCountingPassthrough();
    const hasher = createHashingPassthrough();
    await pipeline(Readable.from(big), counter.stream, hasher.stream, async function* (src) {
      // Drain — we don't care about the output, just that bytes flow.
      for await (const _ of src) {
        // intentionally empty
      }
    });
    expect(counter.total()).toBe(big.length);
    expect(hasher.finalize()).toBe(expected);
  });

  it('Story 13.3 review P1: aborts the pipeline with PAYLOAD_OVER_HARD_MAX when bytes exceed hardMax', async () => {
    const counter = createByteCountingPassthrough({ hardMax: 10 });
    const big = Buffer.alloc(100); // 100 bytes — well over the 10-byte cap
    let caught: NodeJS.ErrnoException | undefined;
    try {
      await pipeline(Readable.from(big), counter.stream, async function* (src) {
        for await (const _ of src) {
          // drain
        }
      });
    } catch (err) {
      caught = err as NodeJS.ErrnoException;
    }
    expect(caught?.code).toBe(PAYLOAD_OVER_HARD_MAX);
    expect(counter.total()).toBeGreaterThan(10);
  });

  it('Story 13.3 review P1: allows bytes up to and including hardMax', async () => {
    const counter = createByteCountingPassthrough({ hardMax: 100 });
    const exact = Buffer.alloc(100);
    await pipeline(Readable.from(exact), counter.stream, async function* (src) {
      for await (const _ of src) {
        // drain
      }
    });
    expect(counter.total()).toBe(100);
  });
});

describe('createTextValidatingPassthrough', () => {
  it('passes through well-formed UTF-8', async () => {
    const validUtf8 = Buffer.from('Hello, world! ✓ こんにちは', 'utf8');
    const validator = createTextValidatingPassthrough();
    await pipeline(Readable.from(validUtf8), validator, async function* (src) {
      for await (const _ of src) {
        // drain
      }
    });
  });

  it('rejects a NUL byte mid-payload with INVALID_TEXT_PAYLOAD', async () => {
    const withNul = Buffer.concat([Buffer.from('hello'), Buffer.from([0x00]), Buffer.from('world')]);
    const validator = createTextValidatingPassthrough();
    let caught: NodeJS.ErrnoException | undefined;
    try {
      await pipeline(Readable.from(withNul), validator, async function* (src) {
        for await (const _ of src) {
          // drain
        }
      });
    } catch (err) {
      caught = err as NodeJS.ErrnoException;
    }
    expect(caught?.code).toBe(INVALID_TEXT_PAYLOAD);
  });

  it('rejects malformed UTF-8 (lone continuation byte)', async () => {
    const bad = Buffer.from([0x80, 0x81, 0x82]); // continuation bytes with no leading byte
    const validator = createTextValidatingPassthrough();
    let caught: NodeJS.ErrnoException | undefined;
    try {
      await pipeline(Readable.from(bad), validator, async function* (src) {
        for await (const _ of src) {
          // drain
        }
      });
    } catch (err) {
      caught = err as NodeJS.ErrnoException;
    }
    expect(caught?.code).toBe(INVALID_TEXT_PAYLOAD);
  });

  it('handles multibyte codepoints split across chunks', async () => {
    // '日' is 3 bytes in UTF-8: e6 97 a5. Emit one byte at a time.
    const bytes = Buffer.from('日本語', 'utf8');
    const validator = createTextValidatingPassthrough();
    const source = Readable.from(
      (function* () {
        for (let i = 0; i < bytes.length; i++) yield bytes.subarray(i, i + 1);
      })(),
    );
    await pipeline(source, validator, async function* (src) {
      for await (const _ of src) {
        // drain
      }
    });
  });

  it('rejects a payload that ends mid-codepoint', async () => {
    // '日' is e6 97 a5. Send only first 2 bytes — decoder's flush should throw.
    const truncated = Buffer.from([0xe6, 0x97]);
    const validator = createTextValidatingPassthrough();
    let caught: NodeJS.ErrnoException | undefined;
    try {
      await pipeline(Readable.from(truncated), validator, async function* (src) {
        for await (const _ of src) {
          // drain
        }
      });
    } catch (err) {
      caught = err as NodeJS.ErrnoException;
    }
    expect(caught?.code).toBe(INVALID_TEXT_PAYLOAD);
  });
});
