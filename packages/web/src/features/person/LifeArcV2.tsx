import { Box, Typography } from '@mui/material';
import { useMemo } from 'react';
import {
  bucketConclusionsBy5Years,
  bucketYear,
  deriveSpan,
} from './life-arc-bucketing';
import { MARKER_COLOR, markerTone } from './conclusion-helpers';
import type { Conclusion } from './types';

/**
 * Story 12.2 — LifeArc gradient lifeline with surety-saturation wash.
 *
 * Layout:
 *   - Header: "Life arc · surety saturation" + 3-stop color key.
 *   - SVG bar (1000×60 viewBox, full-width, scale-to-fit-X):
 *       · Surety wash: one rect per 5-year bucket, opacity = 0.08+0.7×(avg/5)
 *         when factCount > 0; opacity 0 otherwise.
 *       · Decade tick marks with year labels above each tick.
 *       · Lifeline (single horizontal stroke).
 *       · Event dots, one per dated Conclusion, tinted by markerTone.
 *   - Meta line: "<min> · N years · M facts · K sparse periods · <max>"
 *
 * Returns null when fewer than 2 dated conclusions exist (the wash needs
 * at least one bucket with a span).
 */

const VIEWBOX_W = 1000;
const VIEWBOX_H = 60;
const LIFELINE_Y = 30;
const DOT_R = 4;

export interface LifeArcV2Props {
  conclusions: Conclusion[] | undefined;
}

export function LifeArcV2({ conclusions }: LifeArcV2Props) {
  const span = useMemo(() => deriveSpan(conclusions), [conclusions]);
  const buckets = useMemo(
    () => (span ? bucketConclusionsBy5Years(conclusions, span) : []),
    [conclusions, span],
  );

  if (!span) return null;
  // Story 12.2 P1 (review): use the bucketing domain (rounded to 5-year
  // boundaries) as the X-axis so the first/last buckets don't render
  // outside the viewBox. Buckets at the natural span endpoints would
  // produce negative x and overflow at x>1000 under the old span-origin
  // math.
  if (buckets.length === 0) return null;
  const axisStart = buckets[0]!.startYear;
  const axisEnd = buckets[buckets.length - 1]!.endYear;
  // Clamp to ≥5 so short-lifespan persons (e.g., two same-year facts)
  // don't get bucket widths > viewBox (per Edge Hunter HIGH-2).
  const axisYears = Math.max(5, axisEnd - axisStart);
  const spanYears = span.endYear - span.startYear;

  // Decades for tick marks (within the data span, not the axis domain).
  const decades: number[] = [];
  const firstDecade = Math.ceil(span.startYear / 10) * 10;
  for (let d = firstDecade; d <= span.endYear; d += 10) decades.push(d);

  // Event dots — Story 12.2 P1 (review): use the SAME year extractor as
  // buckets (`bucketYear`) so dots and buckets agree on a single
  // year-per-conclusion contract. The old code used extractYear which
  // returns `dv.from` for between-precision, drifting dots off the
  // bucket they belong to.
  const dots = (conclusions ?? [])
    .map((c) => {
      const year = bucketYear(c);
      if (year === null || !Number.isFinite(year)) return null;
      return { id: c.id, year, fact: c.fact };
    })
    .filter((d): d is { id: string; year: number; fact: string } => d !== null);

  const factCount = dots.length;
  const sparsePeriods = buckets.filter((b) => b.factCount === 0).length;

  return (
    <Box data-testid="life-arc-v2" sx={{ mb: 3 }}>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
          Life arc · surety saturation
        </Typography>
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, fontSize: 'var(--text-label)', color: 'var(--fg-3)' }}>
          <ColorKeySwatch color="var(--secondary-90)" /> sparse
          <ColorKeySwatch color="var(--primary-70)" /> evidenced
          <ColorKeySwatch color="var(--primary-40)" /> well-cited
        </Box>
      </Box>

      {/* SVG bar — Story 12.2 P6 (review): role + aria-label for SR users
          who otherwise get nothing from the SVG. */}
      <Box
        component="svg"
        role="img"
        aria-label={`Life arc, ${spanYears} years, ${factCount} facts`}
        data-testid="life-arc-svg"
        viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`}
        preserveAspectRatio="none"
        sx={{ width: '100%', height: 60, display: 'block' }}
      >
        {/* Surety wash strip (top half). */}
        {buckets.map((bucket) => {
          const left = ((bucket.startYear - axisStart) / axisYears) * VIEWBOX_W;
          const width = (5 / axisYears) * VIEWBOX_W;
          const opacity =
            bucket.factCount === 0 ? 0 : 0.08 + 0.7 * (bucket.suretyAvg / 5);
          return (
            <rect
              key={bucket.startYear}
              data-testid={`life-arc-bucket-${bucket.startYear}`}
              x={left}
              y={0}
              width={width}
              height={LIFELINE_Y}
              fill="var(--primary-40)"
              opacity={opacity}
            />
          );
        })}
        {/* Decade tick marks. */}
        {decades.map((d) => {
          const x = ((d - axisStart) / axisYears) * VIEWBOX_W;
          return (
            <line
              key={d}
              data-testid={`life-arc-tick-${d}`}
              x1={x}
              y1={LIFELINE_Y - 2}
              x2={x}
              y2={LIFELINE_Y + 2}
              stroke="var(--neutral-70)"
              strokeWidth={1}
            />
          );
        })}
        {/* Lifeline. */}
        <line
          x1={0}
          y1={LIFELINE_Y}
          x2={VIEWBOX_W}
          y2={LIFELINE_Y}
          stroke="var(--neutral-70)"
          strokeWidth={1}
        />
        {/* Event dots. */}
        {dots.map((d) => {
          const x = ((d.year - axisStart) / axisYears) * VIEWBOX_W;
          const tone = markerTone(d.fact);
          return (
            <circle
              key={d.id}
              data-testid={`life-arc-dot-${d.id}`}
              data-tone={tone}
              cx={x}
              cy={LIFELINE_Y}
              r={DOT_R}
              fill={MARKER_COLOR[tone]}
            />
          );
        })}
      </Box>

      {/* Decade labels (rendered as HTML below the SVG so font sizing works). */}
      <Box
        sx={{
          position: 'relative',
          height: 16,
          mt: 0.5,
          fontFamily: 'var(--font-mono)',
          fontSize: 'var(--text-label)',
          color: 'var(--fg-3)',
        }}
      >
        {decades.map((d) => {
          const left = ((d - axisStart) / axisYears) * 100;
          return (
            <Box
              key={d}
              data-testid={`life-arc-decade-label-${d}`}
              sx={{
                position: 'absolute',
                left: `${left}%`,
                transform: 'translateX(-50%)',
                whiteSpace: 'nowrap',
              }}
            >
              {d}s
            </Box>
          );
        })}
      </Box>

      {/* Meta line. */}
      <Box
        data-testid="life-arc-meta"
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          mt: 1,
          color: 'var(--fg-3)',
          fontSize: 'var(--text-body-sm)',
        }}
      >
        <Box component="span" sx={{ fontFamily: 'var(--font-mono)' }}>{span.startYear}</Box>
        <Box component="span">
          {spanYears} years · {factCount} facts · {sparsePeriods} sparse periods
        </Box>
        <Box component="span" sx={{ fontFamily: 'var(--font-mono)' }}>{span.endYear}</Box>
      </Box>
    </Box>
  );
}

function ColorKeySwatch({ color }: { color: string }) {
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-block',
        width: 12,
        height: 12,
        borderRadius: 999,
        backgroundColor: color,
      }}
    />
  );
}
