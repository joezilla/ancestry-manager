import type { RegionRectangle } from '../person/types';

/**
 * Story 3.2 — coordinate-system bridge between Annotorious (pixel coords on
 * the image's natural dimensions) and our schema (normalized 0..1).
 *
 * Annotorious operates in image-pixel space; the schema persists normalized
 * coordinates so the same region renders correctly regardless of the
 * displayed image size (responsive layouts, retina vs. standard density,
 * future zoom/pan features). The conversion is symmetric and lossy only at
 * the floating-point precision boundary — for image dimensions in the
 * 100..50000-pixel range, double-precision IEEE 754 round-trips exactly.
 *
 * Both directions clamp out-of-range inputs to [0, 1] (normalize) or [0, dim]
 * (denormalize). Clamping is intentional: an Annotorious rectangle dragged
 * past the image edge — a normal interaction during a drag — would otherwise
 * fail server-side validation. Clamp once at the boundary, save what fits.
 */

export interface ImageDimensions {
  /** Image's natural (intrinsic) width in pixels. */
  naturalWidth: number;
  /** Image's natural (intrinsic) height in pixels. */
  naturalHeight: number;
}

/** Smallest pixel-width a region must be — sub-this-width drags are rejected. */
export const MIN_REGION_PIXEL_DIMENSION = 4;

/**
 * Convert a pixel-space rectangle to a normalized-0..1 RegionRectangle shape.
 *
 * Story 3.2 review P1: handles the corner cases that the original clamp
 * stumbled on. Coordinates may arrive negative (leftward drag), past the
 * image edge (overshoot), or zero-width (accidental click). The strategy:
 *
 *   1. Normalize negative widths/heights by swapping origin + extent.
 *   2. Clamp the rectangle to the image bounds — `x/y ∈ [0, naturalDim - 1]`,
 *      `w/h` reduced to `naturalDim - origin` if it overshoots.
 *   3. Return `null` for genuinely-degenerate inputs (sub-pixel drag, NaN
 *      origin, zero extent after clamping) so the bridge can drop the
 *      annotation cleanly instead of staging an invisible region.
 *
 * Returning `null` (rather than throwing or floor-clamping to 1 px) gives
 * the bridge a clean signal to discard the Annotorious event entirely.
 */
export function pixelRectToNormalized(
  pixel: { x: number; y: number; w: number; h: number },
  dims: ImageDimensions,
): RegionRectangle | null {
  if (dims.naturalWidth <= 0 || dims.naturalHeight <= 0) {
    throw new Error(
      `pixelRectToNormalized: image natural dimensions must be positive (got ${dims.naturalWidth}×${dims.naturalHeight})`,
    );
  }
  // Step 1: drop non-finite origins (Annotorious occasionally emits NaN
  // during a fast drag — defensive).
  if (!Number.isFinite(pixel.x) || !Number.isFinite(pixel.y) ||
      !Number.isFinite(pixel.w) || !Number.isFinite(pixel.h)) {
    return null;
  }

  // Step 2: normalize negative widths/heights (leftward / upward drag).
  let x = pixel.x;
  let y = pixel.y;
  let w = pixel.w;
  let h = pixel.h;
  if (w < 0) { x = x + w; w = -w; }
  if (h < 0) { y = y + h; h = -h; }

  // Step 3: clamp the rectangle to the image bounds. After this `x + w <= naturalWidth`
  // and `y + h <= naturalHeight` strictly hold.
  if (x < 0) { w = w + x; x = 0; }
  if (y < 0) { h = h + y; y = 0; }
  if (x + w > dims.naturalWidth) w = dims.naturalWidth - x;
  if (y + h > dims.naturalHeight) h = dims.naturalHeight - y;

  // Step 4: reject sub-MIN drags (accidental click, pre-drag mouseup). The
  // server's `w/h > 0` check would still accept these but the resulting
  // normalized rectangle is invisible (1/2000 = 0.0005) — the user can't
  // see it to delete it. Drop early.
  if (w < MIN_REGION_PIXEL_DIMENSION || h < MIN_REGION_PIXEL_DIMENSION) return null;
  if (x < 0 || y < 0 || x >= dims.naturalWidth || y >= dims.naturalHeight) return null;

  return {
    kind: 'rectangle',
    x: x / dims.naturalWidth,
    y: y / dims.naturalHeight,
    w: w / dims.naturalWidth,
    h: h / dims.naturalHeight,
  };
}

/**
 * Inverse: convert a normalized RegionRectangle to pixel coordinates for the
 * given image dimensions. Used when pushing existing regions INTO Annotorious
 * so it can render them at the correct pixel location.
 */
export function normalizedRectToPixel(
  rect: RegionRectangle,
  dims: ImageDimensions,
): { x: number; y: number; w: number; h: number } {
  if (dims.naturalWidth <= 0 || dims.naturalHeight <= 0) {
    throw new Error(
      `normalizedRectToPixel: image natural dimensions must be positive (got ${dims.naturalWidth}×${dims.naturalHeight})`,
    );
  }
  return {
    x: rect.x * dims.naturalWidth,
    y: rect.y * dims.naturalHeight,
    w: rect.w * dims.naturalWidth,
    h: rect.h * dims.naturalHeight,
  };
}

