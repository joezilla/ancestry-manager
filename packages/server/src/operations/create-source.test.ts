import { describe, expect, it } from 'vitest';
import { createSourceOperation } from './create-source.js';

/**
 * Story 6.2 — boundary-validation tests for create_source's new `exif`
 * argument. `parseArgs` is the validator under test; we don't need a full
 * server context for these.
 */

const REQ_ID = '01HXTEST00000000000000000000';

function parseArgs(args: unknown) {
  return createSourceOperation.parseArgs(args, REQ_ID);
}

function isProblem(r: unknown): r is { status: number; detail: string } {
  return typeof r === 'object' && r !== null && 'status' in r && 'detail' in r;
}

describe('create_source.parseArgs — Story 6.2 EXIF boundary validation', () => {
  it('accepts a fully-populated exif block', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: {
        datetime_original: '1962-04-01T12:00:00.000Z',
        gps_latitude: 50.9375,
        gps_longitude: 6.9603,
        make: 'Canon',
        model: 'EOS 5D',
        iso_speed: 400,
        focal_length_mm: 50,
      },
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) {
      expect(r.exif).toBeDefined();
      expect(r.exif?.gps_latitude).toBe(50.9375);
    }
  });

  it('accepts no exif at all', () => {
    const r = parseArgs({ image_local_path: 'attachments/img/x.jpg' });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) {
      expect(r.exif).toBeUndefined();
    }
  });

  it('rejects exif.gps_latitude > 90', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { gps_latitude: 91, gps_longitude: 0 },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('gps_latitude');
  });

  it('rejects exif.gps_longitude < -180', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { gps_latitude: 0, gps_longitude: -200 },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('gps_longitude');
  });

  it('rejects malformed datetime_original (not ISO 8601 UTC)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { datetime_original: '2024-06-15 14:30:00' }, // missing T, no Z
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('datetime_original');
  });

  it('rejects non-integer iso_speed', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { iso_speed: 400.5 },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('iso_speed');
  });

  it('rejects negative focal_length_mm', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { focal_length_mm: -10 },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('focal_length_mm');
  });

  it('rejects empty make string', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { make: '' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('make');
  });

  it('rejects oversized exif payload (> 4 KiB JSON-serialized)', () => {
    // Build an exif object whose JSON serialization exceeds the cap by
    // stuffing a long unknown sub-key. additionalProperties: true allows
    // unknowns to pass type-check, but the size cap fires.
    const huge = { make: 'x', _padding: 'a'.repeat(5000) };
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: huge,
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('exceeds');
  });

  it('allows unknown sub-keys (additionalProperties: true)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { make: 'Canon', unknown_future_tag: 'whatever' },
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) {
      // The unknown key passes through.
      expect((r.exif as Record<string, unknown>).unknown_future_tag).toBe('whatever');
    }
  });

  it('rejects exif when it is not an object (e.g. an array)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: ['nope'],
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('exif');
  });
});
