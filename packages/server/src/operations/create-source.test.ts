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

  // Code-review patches (2026-05-12):

  it('P4: rejects reserved keys (__proto__, constructor, prototype)', () => {
    for (const k of ['__proto__', 'constructor', 'prototype']) {
      const r = parseArgs({
        image_local_path: 'attachments/img/x.jpg',
        exif: { make: 'Canon', [k]: 'pollution' },
      });
      expect(isProblem(r)).toBe(true);
      if (isProblem(r)) expect(r.detail).toContain('reserved key');
    }
  });

  it('P3: cap is enforced in BYTES (not UTF-16 code units) — emoji-heavy payload rejected', () => {
    // Each rocket emoji is 4 bytes in UTF-8 but 2 UTF-16 code units. A 2000-
    // unit string of rockets is 8000 bytes — well over the 4096 cap.
    const rockets = '🚀'.repeat(2000);
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { _padding: rockets },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('exceeds');
  });

  it('P5: rejects impossible dates that pass regex shape (Feb 30)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { datetime_original: '2024-02-30T00:00:00Z' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('real calendar date-time');
  });

  it('P5: rejects month 13', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { datetime_original: '2024-13-01T00:00:00Z' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toMatch(/real calendar|date-time/);
  });

  it('P5: accepts a real date with fractional seconds', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { datetime_original: '2024-06-15T14:30:00.123Z' },
    });
    expect(isProblem(r)).toBe(false);
  });

  it('P6: rejects iso_speed = 0 (physically meaningless)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { iso_speed: 0 },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('iso_speed');
  });

  it('P6: rejects focal_length_mm = 0 (pinhole — not a real lens)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { focal_length_mm: 0 },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('focal_length_mm');
  });

  it('P8: rejects half-pair GPS (lat without lon)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { gps_latitude: 50 },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('gps');
  });

  it('P8: rejects half-pair GPS (lon without lat)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { gps_longitude: 6 },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('gps');
  });

  it('P1: rejects make/model containing NUL or control chars (YAML injection)', () => {
    const r1 = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { make: `Canon${String.fromCharCode(0)}injected` },
    });
    expect(isProblem(r1)).toBe(true);
    const r2 = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: { model: 'with\nnewline' },
    });
    expect(isProblem(r2)).toBe(true);
  });

  // ── Story 6.3 — tags validation on create_source ──

  it('Story 6.3: accepts a fully-populated tags array', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      tags: ['place:cologne', 'event:1900-census', 'trip-2026'],
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) {
      expect(r.tags).toEqual(['place:cologne', 'event:1900-census', 'trip-2026']);
    }
  });

  it('Story 6.3: rejects non-array tags', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      tags: 'not-an-array',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('tags');
  });

  it('Story 6.3: rejects oversized tag (> 200 chars)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      tags: ['a'.repeat(201)],
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('200 chars');
  });

  it('Story 6.3: rejects empty-string tag', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      tags: [''],
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('non-empty');
  });

  it('Story 6.3: rejects tag with NUL/control chars (YAML injection)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      tags: [`evil${String.fromCharCode(0)}tag`],
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toMatch(/NUL|control/);
  });

  it('Story 6.3: rejects duplicate tags within the array', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      tags: ['cologne', 'trip', 'cologne'],
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('duplicated');
  });

  it('Story 6.3: accepts empty array (clear all tags)', () => {
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      tags: [],
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) expect(r.tags).toEqual([]);
  });

  it('P7: rejects (does not crash) exif containing a throwing getter', () => {
    const evil: Record<string, unknown> = {};
    Object.defineProperty(evil, 'trap', {
      enumerable: true,
      get() {
        throw new Error('boom');
      },
    });
    const r = parseArgs({
      image_local_path: 'attachments/img/x.jpg',
      exif: evil,
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('not JSON-serializable');
  });
});

describe('create_source.parseArgs — Story 12.7 review patch (client-minted source_id)', () => {
  it('accepts a valid client-minted source_id', () => {
    const r = parseArgs({
      title: 'Test source',
      source_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
    });
    expect(isProblem(r)).toBe(false);
    if (!isProblem(r)) {
      const args = r as { source_id?: string };
      expect(args.source_id).toBe('S-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    }
  });

  it('rejects malformed source_id (wrong prefix)', () => {
    const r = parseArgs({
      title: 'Test',
      source_id: 'X-01HX5K3J9P0E2VKQ8M2NWNZA0X',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('source_id');
  });

  it('rejects malformed source_id (too short)', () => {
    const r = parseArgs({
      title: 'Test',
      source_id: 'S-01HX',
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('source_id');
  });
});
