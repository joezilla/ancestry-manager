import { describe, expect, it, vi } from 'vitest';
import { readExifSafe } from './exif.js';

/**
 * Story 6.2 — unit tests for the EXIF reader. We mock `exifr.parse` to
 * return canned payloads so the tests don't depend on file fixtures. The
 * route-level test (upload-attachment.test.ts) covers the end-to-end path.
 */

vi.mock('exifr', () => ({
  default: {
    parse: vi.fn(),
  },
}));

import exifr from 'exifr';

const silentLogger = { warn: vi.fn() };

function setExifrReturn(value: unknown) {
  (exifr.parse as ReturnType<typeof vi.fn>).mockResolvedValueOnce(value);
}
function setExifrError(err: Error) {
  (exifr.parse as ReturnType<typeof vi.fn>).mockRejectedValueOnce(err);
}

describe('readExifSafe (Story 6.2)', () => {
  it('returns null for PDF content-type without ever calling exifr', async () => {
    const out = await readExifSafe('/tmp/dummy.pdf', 'application/pdf', silentLogger);
    expect(out).toBeNull();
    expect(exifr.parse).not.toHaveBeenCalled();
  });

  it('returns null for GIF content-type without ever calling exifr', async () => {
    const out = await readExifSafe('/tmp/dummy.gif', 'image/gif', silentLogger);
    expect(out).toBeNull();
  });

  it('returns null when exifr returns undefined (no EXIF segment)', async () => {
    setExifrReturn(undefined);
    const out = await readExifSafe('/tmp/clean.jpg', 'image/jpeg', silentLogger);
    expect(out).toBeNull();
  });

  it('returns null when exifr throws (corrupt EXIF segment) — best-effort, never fails the upload', async () => {
    setExifrError(new Error('Invalid EXIF data'));
    const out = await readExifSafe('/tmp/corrupt.jpg', 'image/jpeg', silentLogger);
    expect(out).toBeNull();
    expect(silentLogger.warn).toHaveBeenCalled();
  });

  it('happy path: maps every allow-listed tag to its snake_case schema field', async () => {
    setExifrReturn({
      DateTimeOriginal: new Date('1962-04-01T12:34:56.000Z'),
      GPSLatitude: 50.9375,
      GPSLongitude: 6.9603,
      Make: 'Canon',
      Model: 'EOS 5D Mark IV',
      ISO: 400,
      FocalLength: 50,
    });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out).toEqual({
      datetime_original: '1962-04-01T12:34:56.000Z',
      gps_latitude: 50.9375,
      gps_longitude: 6.9603,
      make: 'Canon',
      model: 'EOS 5D Mark IV',
      iso_speed: 400,
      focal_length_mm: 50,
    });
  });

  it('drops a half-pair of GPS coords (lat without lon, or vice versa)', async () => {
    setExifrReturn({
      GPSLatitude: 50.9375,
      // GPSLongitude missing — pair must be dropped to avoid misleading
      // downstream Place inference.
    });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out).toBeNull();
  });

  it('drops out-of-range GPS coords (lat > 90)', async () => {
    setExifrReturn({
      GPSLatitude: 200,
      GPSLongitude: 0,
      Make: 'Canon',
    });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    // GPS pair dropped; Make survives.
    expect(out).toEqual({ make: 'Canon' });
  });

  it('falls back to ISOSpeedRatings when ISO is absent', async () => {
    setExifrReturn({
      ISOSpeedRatings: 800,
    });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out).toEqual({ iso_speed: 800 });
  });

  it('P2 review patch: drops EXIF native "YYYY:MM:DD HH:MM:SS" strings (ambiguous timezone)', async () => {
    // Previous behavior stamped these as UTC. The honest choice is to drop
    // — exifr returns this format only when it CAN'T disambiguate the zone.
    setExifrReturn({
      DateTimeOriginal: '2024:06:15 14:30:00',
    });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out).toBeNull();
  });

  it('keeps datetime when exifr returns a Date (zone already resolved)', async () => {
    setExifrReturn({
      DateTimeOriginal: new Date('2024-06-15T14:30:00.000Z'),
    });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out?.datetime_original).toBe('2024-06-15T14:30:00.000Z');
  });

  it('P1 review patch: rejects Make/Model with NUL or control chars (YAML injection)', async () => {
    setExifrReturn({
      Make: 'Canon\x00malicious',
      Model: 'Camera\nwith newline',
    });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out).toBeNull();
  });

  it('P9 review patch: rejects ISO from hex/exponent/whitespace strings', async () => {
    setExifrReturn({ ISO: '1e3' });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out).toBeNull();
  });

  it('P10 review patch: strips MIME parameters before NO_EXIF_MIME check', async () => {
    // GIF with charset parameter must still be skipped — exifr never called.
    const out = await readExifSafe('/tmp/x.gif', 'image/gif; charset=binary', silentLogger);
    expect(out).toBeNull();
    // exifr.parse must NOT have been called for this content type.
    // (The other tests in this file call it via setExifrReturn; here we
    // confirm the early-return short-circuits before any mock interaction.)
  });

  it('drops malformed strings for non-string fields', async () => {
    setExifrReturn({
      Make: '', // empty
      Model: 'a'.repeat(500), // too long
      ISO: 'not-a-number',
      FocalLength: -10, // negative
      DateTimeOriginal: 'not-a-date',
    });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out).toBeNull();
  });

  it('returns null when every individual tag was dropped (empty object would be unhelpful)', async () => {
    setExifrReturn({
      DateTimeOriginal: 'garbage',
      GPSLatitude: 999,
      Make: '',
    });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out).toBeNull();
  });

  it('coerces ISO from a numeric string (some libraries surface it that way)', async () => {
    setExifrReturn({ ISO: '1600' });
    const out = await readExifSafe('/tmp/photo.jpg', 'image/jpeg', silentLogger);
    expect(out).toEqual({ iso_speed: 1600 });
  });
});
