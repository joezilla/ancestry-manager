import { useEffect, useRef, useState } from 'react';
import {
  Annotorious,
  ImageAnnotator,
  ShapeType,
  useAnnotator,
} from '@annotorious/react';
import type {
  Annotator,
  ImageAnnotation,
  Rectangle,
} from '@annotorious/react';
import { ulid } from 'ulid';
import { Box, Typography } from '@mui/material';
import {
  normalizedRectToPixel,
  pixelRectToNormalized,
  type ImageDimensions,
} from './region-coordinates';
import type { Region, RegionRectangle } from '../person/types';
import '@annotorious/react/annotorious-react.css';

/**
 * Story 3.2 — Annotorious wrapper component.
 *
 * Two modes:
 *   - `annotateMode=true`  → mounts <Annotorious> + <ImageAnnotator>; the
 *     user can draw/resize/move/delete rectangles. Events are bridged into
 *     normalized Region[] and emitted via `onChange`.
 *   - `annotateMode=false` → renders a plain <img> with an SVG overlay
 *     showing each region as a static rectangle. No Annotorious dependency
 *     at runtime in this branch — keeps the read path lean for the common
 *     case (visitors browsing Sources, not editing).
 *
 * Why two paths instead of "always Annotorious in read-only mode": jsdom
 * cannot reliably exercise Annotorious's SVG/canvas pipeline, and we want
 * tests for the read-only render. A plain SVG overlay is trivially testable.
 */

export interface RegionAnnotatorProps {
  imageUrl: string;
  alt: string;
  regions: Region[];
  annotateMode: boolean;
  /** Called whenever the user creates/updates/deletes a region. */
  onChange: (next: Region[]) => void;
  /**
   * Story 20.5 — fields stamped on regions the user draws (the scan they
   * are drawn on). Existing regions keep their own.
   */
  newRegionFields?: Pick<Region, 'attachment_id'>;
}

export function RegionAnnotator(props: RegionAnnotatorProps) {
  if (props.annotateMode) {
    return <AnnotateView {...props} />;
  }
  return <ReadOnlyView {...props} />;
}

// ── Read-only mode ───────────────────────────────────────────────────

function ReadOnlyView({ imageUrl, alt, regions }: RegionAnnotatorProps) {
  // Story 3.2 review P7: bring back the onError handler so a broken image
  // surfaces a caption instead of the browser's silent broken-icon.
  const [loadError, setLoadError] = useState(false);

  // Story 3.2 review P12: separate rectangle regions from non-rectangle
  // regions for the aria-label count. Polygon support is post-v0.5 in the
  // UI; the schema permits them, so the read-only path renders rectangles
  // and surfaces a "N unsupported" note for the rest.
  const rectRegions = regions.filter((r) => r.shape.kind === 'rectangle');
  const unsupportedCount = regions.length - rectRegions.length;

  // External vs local image: external URLs need referrerPolicy=no-referrer
  // (Story 3.1 P5). Local /api/attachment URLs don't.
  const isExternal = /^https?:\/\//.test(imageUrl) && !imageUrl.startsWith('/api/');

  if (loadError) {
    return (
      <Box
        role="alert"
        sx={{
          py: 4,
          px: 2,
          border: 1,
          borderColor: 'divider',
          borderStyle: 'dashed',
          textAlign: 'center',
          color: 'text.secondary',
        }}
      >
        <Typography variant="body2">Could not load image (broken or missing source)</Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}>
      <Box
        component="img"
        src={imageUrl}
        alt={alt}
        data-testid="region-annotator-image"
        onError={() => setLoadError(true)}
        {...(isExternal ? { referrerPolicy: 'no-referrer', loading: 'lazy' } : {})}
        sx={{
          maxWidth: '100%',
          maxHeight: '70dvh',
          objectFit: 'contain',
          display: 'block',
        }}
      />
      {/* The SVG box is exactly the image box (the img is sized by its own
          aspect ratio, never letterboxed), so the 0..1 viewBox stretches to it:
          `none`. The earlier `xMidYMid meet` fitted a centred SQUARE into a
          non-square image and drew every region in the wrong place. Labels are
          HTML (below) so they don't stretch. */}
      <svg
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        aria-label={ariaLabelForRegions(rectRegions.length, unsupportedCount)}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      >
        {rectRegions.map((r) => (
          <ReadOnlyRect key={r.id} region={r} />
        ))}
      </svg>
      {/* Truncated REG-xxxxxx label so the user can map region ↔ annotation. */}
      {rectRegions.map((r) =>
        r.shape.kind === 'rectangle' ? (
          <Box
            key={r.id}
            component="span"
            aria-hidden
            sx={{
              position: 'absolute',
              left: `${r.shape.x * 100}%`,
              top: `${r.shape.y * 100}%`,
              transform: 'translateY(-100%)',
              px: 0.5,
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              lineHeight: 1.4,
              color: '#fff',
              backgroundColor: '#1976d2',
              borderRadius: '2px 2px 0 0',
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
            }}
          >
            {r.id.slice(0, 10)}
          </Box>
        ) : null,
      )}
      {unsupportedCount > 0 && (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: 0.5 }}
        >
          {unsupportedCount} unsupported region{unsupportedCount === 1 ? '' : 's'} not shown (polygon)
        </Typography>
      )}
    </Box>
  );
}

function ariaLabelForRegions(rectCount: number, unsupportedCount: number): string {
  const total = rectCount + unsupportedCount;
  const noun = total === 1 ? 'region' : 'regions';
  if (unsupportedCount === 0) {
    return `${total} ${noun} on this image`;
  }
  return `${total} ${noun} on this image; ${unsupportedCount} polygon (not yet rendered)`;
}

function ReadOnlyRect({ region }: { region: Region }) {
  if (region.shape.kind !== 'rectangle') return null;
  const { x, y, w, h } = region.shape;
  return (
    <g data-region-id={region.id}>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        fill="rgba(25, 118, 210, 0.08)"
        stroke="#1976d2"
        strokeWidth={0.003}
        vectorEffect="non-scaling-stroke"
      />
    </g>
  );
}

// ── Annotate mode ────────────────────────────────────────────────────

/**
 * Annotate-mode wraps the image in <Annotorious> + <ImageAnnotator>. A child
 * component (`AnnotatorBridge`) uses the `useAnnotator` hook to push initial
 * regions in and listen to lifecycle events. Splitting the bridge out keeps
 * the hook usage inside the context provider.
 */
function AnnotateView(props: RegionAnnotatorProps) {
  return (
    <Annotorious>
      <AnnotatorBridge {...props} />
    </Annotorious>
  );
}

function AnnotatorBridge({ imageUrl, alt, regions, onChange, newRegionFields }: RegionAnnotatorProps) {
  const annotator = useAnnotator<Annotator<ImageAnnotation, ImageAnnotation>>();
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dimsRef = useRef<ImageDimensions | null>(null);
  // Story 3.2 review P3: track the LAST regions array we pushed to the
  // annotator. The effect below ONLY pushes when `regions` differs from
  // this ref by shallow identity — guards against the echo loop where our
  // own onChange-driven parent re-render would trigger a setAnnotations()
  // reset mid-drag.
  const lastAppliedRef = useRef<Region[]>([]);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const newFieldsRef = useRef(newRegionFields);
  newFieldsRef.current = newRegionFields;
  // Story 3.2 review P7: track image load errors and surface a placeholder
  // when the image source is broken (otherwise annotate mode sits silent on
  // a broken-image icon, naturalWidth is 0, and annotations never initialize).
  const [loadError, setLoadError] = useState(false);

  // Initial push: applies once per (annotator × first non-empty regions input)
  // pair. Subsequent regions changes that originate from the bridge itself
  // (via onChange → parent state) update lastAppliedRef directly without
  // re-pushing.
  useEffect(() => {
    if (!annotator) return;
    const img = imageRef.current;
    if (!img) return;
    if (loadError) return;

    const applyDimensionsAndRegions = () => {
      const dims = { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight };
      if (dims.naturalWidth === 0 || dims.naturalHeight === 0) return;
      dimsRef.current = dims;
      // P3: if `regions` is the same array we last applied (bridge round-trip),
      // skip the push. Identity check is enough because parent state setter
      // produces a fresh array reference per user edit.
      if (regions === lastAppliedRef.current) return;
      const initial = regions
        .map((r) => regionToAnnotation(r, dims))
        .filter((a): a is ImageAnnotation => a !== null);
      annotator.setAnnotations(initial, true);
      lastAppliedRef.current = regions;
    };

    if (img.complete && img.naturalWidth > 0) {
      applyDimensionsAndRegions();
    } else {
      img.addEventListener('load', applyDimensionsAndRegions, { once: true });
      return () => img.removeEventListener('load', applyDimensionsAndRegions);
    }
    return undefined;
  }, [annotator, regions, loadError]);

  // Wire lifecycle events. Each handler updates lastAppliedRef BEFORE firing
  // onChange so the parent's re-render sees regions === lastAppliedRef and
  // the initial-push effect (above) skips the setAnnotations call.
  useEffect(() => {
    if (!annotator) return;
    const handleCreate = (a: ImageAnnotation) => {
      const dims = dimsRef.current;
      if (!dims) return;
      const drawn = annotationToRegion(a, dims);
      if (!drawn) return;
      const region: Region = { ...drawn, ...(newFieldsRef.current ?? {}) };
      const next = [...lastAppliedRef.current.filter((r) => r.id !== region.id), region];
      lastAppliedRef.current = next;
      onChangeRef.current(next);
    };
    const handleUpdate = (a: ImageAnnotation) => {
      const dims = dimsRef.current;
      if (!dims) return;
      const region = annotationToRegion(a, dims);
      if (!region) return;
      // Story 20.5: a move/resize changes only the shape. Replacing the whole
      // region used to drop its transcription/claim/note, its scan
      // (attachment_id, page) and its original created/created_by.
      const next = withUpdatedShape(lastAppliedRef.current, region);
      lastAppliedRef.current = next;
      onChangeRef.current(next);
    };
    const handleDelete = (a: ImageAnnotation) => {
      const next = lastAppliedRef.current.filter((r) => r.id !== a.id);
      lastAppliedRef.current = next;
      onChangeRef.current(next);
    };
    annotator.on('createAnnotation', handleCreate);
    annotator.on('updateAnnotation', handleUpdate);
    annotator.on('deleteAnnotation', handleDelete);
    return () => {
      annotator.off('createAnnotation', handleCreate);
      annotator.off('updateAnnotation', handleUpdate);
      annotator.off('deleteAnnotation', handleDelete);
    };
  }, [annotator]);

  // Story 3.2 review P7: surface image load failure with a recovery affordance
  // BEFORE rendering the Annotator (which can't initialize without naturalWidth).
  if (loadError) {
    return (
      <Box
        role="alert"
        sx={{
          py: 4,
          px: 2,
          border: 1,
          borderColor: 'divider',
          borderStyle: 'dashed',
          textAlign: 'center',
          color: 'text.secondary',
        }}
      >
        <Typography variant="body2">
          Could not load image — cannot annotate (broken or missing source)
        </Typography>
      </Box>
    );
  }

  const isExternal = /^https?:\/\//.test(imageUrl) && !imageUrl.startsWith('/api/');
  return (
    <Box sx={{ display: 'inline-block', maxWidth: '100%' }}>
      <ImageAnnotator tool="rectangle">
        <img
          ref={imageRef}
          src={imageUrl}
          alt={alt}
          data-testid="region-annotator-image"
          onError={() => setLoadError(true)}
          {...(isExternal ? { referrerPolicy: 'no-referrer' } : {})}
          style={{
            maxWidth: '100%',
            maxHeight: '70dvh',
            objectFit: 'contain',
            display: 'block',
          }}
        />
      </ImageAnnotator>
    </Box>
  );
}

// ── Region ↔ ImageAnnotation converters ───────────────────────────────

/**
 * Convert one of our Region values to an Annotorious ImageAnnotation. Returns
 * null when the shape kind isn't supported by the current Annotorious bridge
 * (v0.5 ships rectangles only).
 *
 * Story 3.2 review P2: use Annotorious's `ShapeType.RECTANGLE` enum instead
 * of the literal string + double-cast. This keeps type-safety end to end and
 * tracks any future Annotorious enum-value rename automatically.
 */
export function regionToAnnotation(
  region: Region,
  dims: ImageDimensions,
): ImageAnnotation | null {
  if (region.shape.kind !== 'rectangle') return null;
  const px = normalizedRectToPixel(region.shape, dims);
  const minX = px.x;
  const minY = px.y;
  const maxX = px.x + px.w;
  const maxY = px.y + px.h;
  const rectangle: Rectangle = {
    type: ShapeType.RECTANGLE,
    geometry: {
      x: minX,
      y: minY,
      w: px.w,
      h: px.h,
      bounds: { minX, minY, maxX, maxY },
    },
  };
  return {
    id: region.id,
    bodies: [],
    target: {
      annotation: region.id,
      selector: rectangle,
    },
  } as ImageAnnotation;
}

/**
 * Convert an Annotorious ImageAnnotation back to one of our Region values.
 * Returns null when the underlying shape isn't a Rectangle (e.g., user
 * drew a polygon via a non-rectangle tool — defensive; we only configure
 * the rectangle tool).
 *
 * Story 3.2 review P1: pixelRectToNormalized may return null for degenerate
 * drags (sub-MIN-pixel, non-finite). We propagate that null so the bridge
 * drops the Annotorious event rather than staging an invisible region.
 *
 * If the annotation lacks a REG-prefixed id (Annotorious generates random
 * ids on create), assign a fresh REG-<ULID>.
 */
export function annotationToRegion(
  annotation: ImageAnnotation,
  dims: ImageDimensions,
): Region | null {
  const selector = annotation.target.selector as {
    type?: string;
    geometry?: {
      bounds?: { minX: number; minY: number; maxX: number; maxY: number };
      x?: number;
      y?: number;
      w?: number;
      h?: number;
    };
  };
  if (!selector || selector.type !== ShapeType.RECTANGLE || !selector.geometry) return null;
  const g = selector.geometry;
  const minX = g.bounds?.minX ?? g.x ?? 0;
  const minY = g.bounds?.minY ?? g.y ?? 0;
  const maxX = g.bounds?.maxX ?? (g.x ?? 0) + (g.w ?? 0);
  const maxY = g.bounds?.maxY ?? (g.y ?? 0) + (g.h ?? 0);
  const normalized = pixelRectToNormalized(
    { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    dims,
  );
  if (!normalized) return null;
  // If Annotorious assigned a non-REG id, mint a REG-ULID for the canonical
  // store. Future updates to the same annotation reuse the original.
  const id =
    typeof annotation.id === 'string' && /^REG-[0-9A-HJKMNP-TV-Z]{26}$/.test(annotation.id)
      ? annotation.id
      : `REG-${ulid()}`;
  const region: Region = {
    id,
    shape: normalized as RegionRectangle,
    created: new Date().toISOString(),
    created_by: { kind: 'human' },
  };
  return region;
}

/**
 * Story 20.5 — apply a move/resize from the annotator: only the shape of the
 * matching region changes; its annotation, scan and provenance stay.
 */
export function withUpdatedShape(regions: readonly Region[], moved: Region): Region[] {
  return regions.map((r) => (r.id === moved.id ? { ...r, shape: moved.shape } : r));
}

/** Mint a new REG-<ULID> id. Exposed for callers that pre-allocate ids. */
export function newRegionId(): string {
  return `REG-${ulid()}`;
}
