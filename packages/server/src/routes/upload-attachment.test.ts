import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import FormData from 'form-data';

// Story 6.2: mock `exifr.parse` so the upload-attachment route's EXIF
// extraction step can be controlled per-test. Hoisted vi.mock + use of a
// stub reference set in beforeEach is the standard vitest pattern.
vi.mock('exifr', () => ({
  default: {
    parse: vi.fn(),
  },
}));
import exifr from 'exifr';
import {
  IndexDatabase,
  initializeDataRepo,
  SchemaValidator,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { sanitizeUploadFilename } from './upload-attachment.js';

/**
 * Story 6.1 — Tests for POST /api/upload_attachment.
 *
 * Covers: happy path roundtrip, content-type allow-list (415), payload too
 * large (413), filename sanitization, collision disambiguation across two
 * uploads with the same name, path-traversal in filename, missing
 * multipart payload.
 */

// 1×1 transparent PNG (smallest valid PNG payload).
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-upload-test-'));
  await initializeDataRepo(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);
  const validator = new SchemaValidator();
  await validator.init();
  const ctx: ServerContext = {
    dataRepoRoot: dataRoot,
    index,
    validator,
    identity: { name: 'Test User', email: 'test@example.com' },
    logger: pino({ level: 'silent' }, process.stderr),
    port: 0,
    now: () => '2026-05-12T12:00:00.000Z',
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

function makeMultipart(args: {
  filename: string;
  contentType: string;
  body: Buffer | string;
}): { payload: Buffer; headers: Record<string, string | number> } {
  const form = new FormData();
  form.append('file', args.body, {
    filename: args.filename,
    contentType: args.contentType,
  });
  return {
    payload: form.getBuffer(),
    headers: form.getHeaders() as Record<string, string | number>,
  };
}

describe('sanitizeUploadFilename (unit)', () => {
  it('replaces unsafe characters with underscore (and trims trailing noise)', () => {
    // Space and `!` both fall outside `[A-Za-z0-9._-]` → each becomes `_`.
    // Runs of `_` collapse and trailing punctuation is stripped before the
    // extension is reattached.
    expect(sanitizeUploadFilename('hello world!.jpg', 'image/jpeg')).toBe('hello_world.jpg');
  });

  it('keeps allowed punctuation', () => {
    expect(sanitizeUploadFilename('1900_census-page.01.png', 'image/png')).toBe(
      '1900_census-page.01.png',
    );
  });

  it('caps base length at 80 chars', () => {
    const long = 'a'.repeat(200) + '.jpg';
    const result = sanitizeUploadFilename(long, 'image/jpeg');
    expect(result.length).toBe(84); // 80 base + '.jpg'
  });

  it('strips leading dots (no dotfiles)', () => {
    expect(sanitizeUploadFilename('.hidden.png', 'image/png')).toBe('hidden.png');
  });

  it('falls back to MIME-derived extension when the user extension does not match', () => {
    // The user's `.bmp` is dropped (not on the allow-list) and replaced with
    // the canonical `.jpg` derived from the content-type. A double-extension
    // like `photo.bmp.jpg` would be misleading.
    expect(sanitizeUploadFilename('photo.bmp', 'image/jpeg')).toBe('photo.jpg');
  });

  it('strips directory separators from the input', () => {
    expect(sanitizeUploadFilename('../../etc/passwd', 'image/jpeg')).toBe('passwd.jpg');
    expect(sanitizeUploadFilename('foo\\bar\\baz.png', 'image/png')).toBe('baz.png');
  });

  it('produces "upload" when the base is empty after sanitization', () => {
    expect(sanitizeUploadFilename('!@#$.png', 'image/png')).toBe('upload.png');
  });
});

describe('POST /api/upload_attachment', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtx();
    ctx = r.ctx;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it('happy path: PNG upload writes to attachments/img and returns the relative path', async () => {
    const m = makeMultipart({
      filename: 'parish-001.png',
      contentType: 'image/png',
      body: TINY_PNG,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: m.payload,
      headers: m.headers,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      image_local_path: string;
      bytes_written: number;
      content_type: string;
      suggested_create_source_request_id: string;
    };
    expect(body.image_local_path).toMatch(
      /^attachments\/img\/[0-9A-HJKMNP-TV-Z]{12}-parish-001\.png$/,
    );
    expect(body.content_type).toBe('image/png');
    expect(body.bytes_written).toBe(TINY_PNG.length);
    expect(body.suggested_create_source_request_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    // Verify the file is actually on disk and the bytes round-trip.
    const onDisk = await readFile(path.join(ctx.dataRepoRoot, body.image_local_path));
    expect(onDisk.equals(TINY_PNG)).toBe(true);
  });

  it('rejects non-allowlisted content-type with 415', async () => {
    const m = makeMultipart({
      filename: 'manifest.json',
      contentType: 'application/json',
      body: '{"hello":"world"}',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: m.payload,
      headers: m.headers,
    });
    expect(res.statusCode).toBe(415);
    expect((res.json() as { detail: string }).detail).toContain('application/json');
  });

  it('rejects a plain (non-multipart) POST with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      headers: { 'content-type': 'application/json' },
      payload: { foo: 'bar' },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { detail: string }).detail).toContain('multipart');
  });

  it('rejects an oversized file with 413', async () => {
    // Build a 51 MiB buffer to clearly exceed the 50 MiB cap.
    const big = Buffer.alloc(51 * 1024 * 1024);
    // Write something at the start that looks like JPEG so it would otherwise
    // be acceptable on content-type alone. The size cap fires regardless.
    big[0] = 0xff;
    big[1] = 0xd8;
    big[2] = 0xff;
    const m = makeMultipart({
      filename: 'huge.jpg',
      contentType: 'image/jpeg',
      body: big,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: m.payload,
      headers: m.headers,
    });
    expect(res.statusCode).toBe(413);
    expect((res.json() as { detail: string }).detail).toContain('exceeds');
  }, 20_000);

  it('sanitizes a traversal-shaped filename and writes inside attachments/img/', async () => {
    const m = makeMultipart({
      filename: '../../etc/passwd',
      contentType: 'image/jpeg',
      body: TINY_PNG, // PNG bytes are fine — we lie about the MIME for this path-safety case
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: m.payload,
      headers: m.headers,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { image_local_path: string };
    // The traversal segment is stripped — only the basename survives, then
    // the MIME-derived extension is appended (since 'passwd' has none).
    expect(body.image_local_path).toMatch(/^attachments\/img\/[^/]+passwd\.jpg$/);
    expect(body.image_local_path.includes('..')).toBe(false);
    // The on-disk file must live under attachments/img/.
    const fullPath = path.join(ctx.dataRepoRoot, body.image_local_path);
    expect(fullPath.startsWith(path.join(ctx.dataRepoRoot, 'attachments', 'img'))).toBe(true);
    await stat(fullPath); // throws if not present
  });

  it('disambiguates two uploads with the same filename — two distinct stored paths', async () => {
    const post = async () => {
      const m = makeMultipart({
        filename: 'photo.png',
        contentType: 'image/png',
        body: TINY_PNG,
      });
      return app.inject({
        method: 'POST',
        url: '/api/upload_attachment',
        payload: m.payload,
        headers: m.headers,
      });
    };
    const a = await post();
    const b = await post();
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    const aPath = (a.json() as { image_local_path: string }).image_local_path;
    const bPath = (b.json() as { image_local_path: string }).image_local_path;
    expect(aPath).not.toBe(bPath);
    // Both files exist on disk.
    await stat(path.join(ctx.dataRepoRoot, aPath));
    await stat(path.join(ctx.dataRepoRoot, bPath));
  });

  // Story 6.2 — EXIF capture is wired into the upload route. Cover the
  // happy path (response includes exif), the no-EXIF path (response omits
  // exif), and the parse-error path (logged, response omits exif).

  it('Story 6.2: response includes `exif` when the file carries it', async () => {
    (exifr.parse as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      DateTimeOriginal: new Date('1962-04-01T12:00:00.000Z'),
      GPSLatitude: 50.9375,
      GPSLongitude: 6.9603,
      Make: 'Canon',
      Model: 'EOS 5D',
      ISO: 400,
      FocalLength: 50,
    });
    const m = makeMultipart({
      filename: 'cologne.jpg',
      contentType: 'image/jpeg',
      body: TINY_PNG, // bytes don't matter — exifr.parse is mocked
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: m.payload,
      headers: m.headers,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      image_local_path: string;
      exif?: Record<string, unknown>;
    };
    expect(body.exif).toEqual({
      datetime_original: '1962-04-01T12:00:00.000Z',
      gps_latitude: 50.9375,
      gps_longitude: 6.9603,
      make: 'Canon',
      model: 'EOS 5D',
      iso_speed: 400,
      focal_length_mm: 50,
    });
  });

  it('Story 6.2: response omits `exif` when the file carries none', async () => {
    (exifr.parse as ReturnType<typeof vi.fn>).mockResolvedValueOnce(undefined);
    const m = makeMultipart({
      filename: 'stripped.jpg',
      contentType: 'image/jpeg',
      body: TINY_PNG,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: m.payload,
      headers: m.headers,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect('exif' in body).toBe(false);
  });

  it('Story 6.2: response omits `exif` and returns 200 when exifr throws (best-effort)', async () => {
    (exifr.parse as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('corrupt EXIF segment'),
    );
    const m = makeMultipart({
      filename: 'broken.jpg',
      contentType: 'image/jpeg',
      body: TINY_PNG,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: m.payload,
      headers: m.headers,
    });
    // Upload still succeeds; the EXIF parse error never fails the upload.
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect('exif' in body).toBe(false);
  });

  it('Story 6.2: PDF uploads skip EXIF parsing entirely (exifr.parse not called)', async () => {
    const m = makeMultipart({
      filename: 'document.pdf',
      contentType: 'application/pdf',
      body: TINY_PNG, // bytes don't matter
    });
    // Confirm exifr.parse is NEVER called for a PDF.
    const parseSpy = exifr.parse as ReturnType<typeof vi.fn>;
    const callsBefore = parseSpy.mock.calls.length;
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: m.payload,
      headers: m.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(parseSpy.mock.calls.length).toBe(callsBefore);
    const body = res.json() as Record<string, unknown>;
    expect('exif' in body).toBe(false);
  });

  it('rejects a filename containing a NUL byte', async () => {
    const m = makeMultipart({
      filename: 'sneaky .png',
      contentType: 'image/png',
      body: TINY_PNG,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload_attachment',
      payload: m.payload,
      headers: m.headers,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { detail: string }).detail).toContain('NUL');
  });
});
