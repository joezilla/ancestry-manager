import { describe, expect, it } from 'vitest';
import {
  MIN_REGION_PIXEL_DIMENSION,
  normalizedRectToPixel,
  pixelRectToNormalized,
} from './region-coordinates';

describe('pixelRectToNormalized (Story 3.2 + P1)', () => {
  it('converts a 100×100 rectangle on a 1000×1000 image to (0.1, 0.1, 0.1, 0.1)', () => {
    const r = pixelRectToNormalized(
      { x: 100, y: 100, w: 100, h: 100 },
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    expect(r).toEqual({ kind: 'rectangle', x: 0.1, y: 0.1, w: 0.1, h: 0.1 });
  });

  it('handles a non-square image with different x/y ratios', () => {
    const r = pixelRectToNormalized(
      { x: 100, y: 100, w: 200, h: 300 },
      { naturalWidth: 1000, naturalHeight: 1500 },
    );
    expect(r).not.toBeNull();
    expect(r!.x).toBeCloseTo(0.1, 10);
    expect(r!.y).toBeCloseTo(0.0667, 3);
    expect(r!.w).toBeCloseTo(0.2, 10);
    expect(r!.h).toBeCloseTo(0.2, 10);
  });

  it('P1: negative x with positive w shifts origin to 0 and reduces w by the overhang', () => {
    const r = pixelRectToNormalized(
      { x: -50, y: 100, w: 200, h: 100 },
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    expect(r).not.toBeNull();
    expect(r!.x).toBe(0);
    // w was reduced by 50 to fit inside [0, 200]; normalized = 150/1000.
    expect(r!.w).toBeCloseTo(0.15, 10);
  });

  it('P1: negative width (leftward drag) is normalized via origin+extent swap', () => {
    const r = pixelRectToNormalized(
      { x: 300, y: 100, w: -200, h: 100 }, // drag started at 300, ended at 100
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    expect(r).not.toBeNull();
    expect(r!.x).toBeCloseTo(0.1, 10);
    expect(r!.w).toBeCloseTo(0.2, 10);
  });

  it('P1: rectangle extending past the right edge is clamped to the image bounds', () => {
    const r = pixelRectToNormalized(
      { x: 900, y: 0, w: 500, h: 100 }, // would extend to x=1400 on a 1000-wide image
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    expect(r).not.toBeNull();
    expect(r!.x).toBe(0.9);
    expect(r!.x + r!.w).toBeLessThanOrEqual(1.0 + 1e-12);
  });

  it('P1: sub-MIN-pixel drag returns null (degenerate rectangle dropped)', () => {
    const r = pixelRectToNormalized(
      { x: 100, y: 100, w: 2, h: 2 },
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    expect(r).toBeNull();
  });

  it('P1: zero-width drag returns null', () => {
    const r = pixelRectToNormalized(
      { x: 100, y: 100, w: 0, h: 100 },
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    expect(r).toBeNull();
  });

  it('P1: a drag at exactly the right edge (x = naturalWidth) returns null', () => {
    const r = pixelRectToNormalized(
      { x: 1000, y: 0, w: 5, h: 100 },
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    // x === naturalWidth → x + w > naturalWidth → w gets clamped to 0 →
    // sub-MIN → null.
    expect(r).toBeNull();
  });

  it('P1: NaN input returns null (defensive against Annotorious mid-drag emissions)', () => {
    const r = pixelRectToNormalized(
      { x: Number.NaN, y: 0, w: 100, h: 100 },
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    expect(r).toBeNull();
  });

  it('P1: a rectangle exactly at MIN size passes', () => {
    const r = pixelRectToNormalized(
      {
        x: 100,
        y: 100,
        w: MIN_REGION_PIXEL_DIMENSION,
        h: MIN_REGION_PIXEL_DIMENSION,
      },
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    expect(r).not.toBeNull();
  });

  it('throws when image dimensions are zero or negative', () => {
    expect(() =>
      pixelRectToNormalized(
        { x: 0, y: 0, w: 100, h: 100 },
        { naturalWidth: 0, naturalHeight: 1000 },
      ),
    ).toThrow(/positive/);
  });
});

describe('normalizedRectToPixel (Story 3.2)', () => {
  it('inverts pixelRectToNormalized losslessly for in-range inputs', () => {
    const dims = { naturalWidth: 1000, naturalHeight: 1500 };
    const original = { x: 100, y: 100, w: 200, h: 300 };
    const normalized = pixelRectToNormalized(original, dims);
    expect(normalized).not.toBeNull();
    const back = normalizedRectToPixel(normalized!, dims);
    expect(back.x).toBeCloseTo(original.x, 10);
    expect(back.y).toBeCloseTo(original.y, 10);
    expect(back.w).toBeCloseTo(original.w, 10);
    expect(back.h).toBeCloseTo(original.h, 10);
  });

  it('scales a normalized rectangle to a 4K image dimension correctly', () => {
    const r = normalizedRectToPixel(
      { kind: 'rectangle', x: 0.25, y: 0.5, w: 0.1, h: 0.1 },
      { naturalWidth: 4000, naturalHeight: 3000 },
    );
    expect(r).toEqual({ x: 1000, y: 1500, w: 400, h: 300 });
  });

  it('throws when image dimensions are zero or negative', () => {
    expect(() =>
      normalizedRectToPixel(
        { kind: 'rectangle', x: 0.1, y: 0.1, w: 0.1, h: 0.1 },
        { naturalWidth: 1000, naturalHeight: 0 },
      ),
    ).toThrow(/positive/);
  });
});
