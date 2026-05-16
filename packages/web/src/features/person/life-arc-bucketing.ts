import type { Conclusion } from './types';
import { extractYear } from './extract-year';

/**
 * Story 12.2 — LifeArc bucketing.
 *
 * Splits a Person's lifespan into 5-year buckets and aggregates surety
 * + count statistics per bucket. The LifeArcV2 SVG renders one
 * `<rect>` per bucket; opacity is derived from `suretyAvg` per the
 * design's surety-saturation wash formula.
 *
 * Per AC2: empty buckets get opacity 0 (NOT 0.08) so they're
 * distinguishable from buckets with only negligible-surety facts. The
 * caller (LifeArcV2) applies `0.08 + 0.7 * (suretyAvg / 5)` ONLY when
 * `factCount > 0`.
 *
 * `between`-precision DateValues are placed in the bucket containing
 * their midpoint year (extractYear's prior fallback chose `from`; this
 * helper overrides for the bucketing case).
 */

const SURETY_RANK: Record<string, number> = {
  certain: 5,
  high: 4,
  medium: 3,
  low: 2,
  negligible: 1,
};

export interface SuretyBucket {
  /** Bucket's left edge year (e.g., 1890). */
  startYear: number;
  /** Bucket's right edge year, exclusive (e.g., 1895). */
  endYear: number;
  /** Number of conclusions whose year falls within [startYear, endYear). */
  factCount: number;
  /** Average surety rank (1..5) of conclusions in this bucket; 0 when empty. */
  suretyAvg: number;
  /** IDs of conclusions placed in this bucket — useful for click-to-scroll. */
  conclusionIds: string[];
}

export interface LifeArcSpan {
  startYear: number;
  endYear: number;
}

/**
 * Extract the bucketing year for a Conclusion. For `between` precision,
 * use the midpoint when BOTH bounds parse; otherwise defer to `extractYear`
 * (which handles the GEDCOM `{date}` shape, the structured DateValue
 * precisions, and bare strings via prose fallback).
 *
 * Story 12.2 P7 (review): for between-precision with only one parseable
 * bound (e.g. `to: ''` or `to: 'spring'`), return null rather than
 * silently falling back to extractYear's from-year — the spec contract
 * is "midpoint or skip", not "midpoint or arbitrary".
 *
 * Story 12.2 P1 (review): exported so LifeArcV2's event-dot positioning
 * uses the same year-per-conclusion contract as the buckets.
 */
export function bucketYear(c: Conclusion): number | null {
  const value = c.value;
  if (value && typeof value === 'object' && 'precision' in value) {
    const dv = value as { precision: string; from?: string; to?: string };
    if (dv.precision === 'between') {
      if (!dv.from || !dv.to) return null;
      const fromY = parseFirstYear(dv.from);
      const toY = parseFirstYear(dv.to);
      if (fromY === null || toY === null) return null;
      return Math.floor((fromY + toY) / 2);
    }
  }
  const y = extractYear(c.value);
  return y ? Number.parseInt(y, 10) : null;
}

function parseFirstYear(s: string): number | null {
  const m = /^(\d{4})/.exec(s) ?? s.match(/\b(\d{4})\b/);
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Build 5-year buckets covering `[span.startYear, span.endYear]`.
 * The final bucket may extend slightly past `endYear` to align with
 * the 5-year stride (e.g., a span of 1872..1951 produces buckets at
 * 1870, 1875, ..., 1950 — the 1950 bucket covers [1950, 1955)).
 */
export function bucketConclusionsBy5Years(
  conclusions: Conclusion[] | undefined,
  span: LifeArcSpan,
): SuretyBucket[] {
  if (span.endYear < span.startYear) return [];
  // Round span to nearest 5-year boundaries so every conclusion's
  // bucket year falls cleanly into one of the buckets.
  const minBucket = Math.floor(span.startYear / 5) * 5;
  const maxBucket = Math.floor(span.endYear / 5) * 5;
  const buckets: SuretyBucket[] = [];
  for (let y = minBucket; y <= maxBucket; y += 5) {
    buckets.push({
      startYear: y,
      endYear: y + 5,
      factCount: 0,
      suretyAvg: 0,
      conclusionIds: [],
    });
  }
  const sumByIndex: number[] = new Array(buckets.length).fill(0);

  for (const c of conclusions ?? []) {
    const y = bucketYear(c);
    if (y === null) continue;
    if (y < minBucket || y >= maxBucket + 5) continue;
    const idx = Math.floor((y - minBucket) / 5);
    const bucket = buckets[idx];
    if (!bucket) continue;
    bucket.factCount += 1;
    bucket.conclusionIds.push(c.id);
    sumByIndex[idx] = (sumByIndex[idx] ?? 0) + (SURETY_RANK[c.surety] ?? 0);
  }

  for (let i = 0; i < buckets.length; i += 1) {
    const bucket = buckets[i]!;
    if (bucket.factCount > 0) {
      bucket.suretyAvg = (sumByIndex[i] ?? 0) / bucket.factCount;
    }
  }

  return buckets;
}

/**
 * Convenience: derive the LifeArc span from a Person's conclusions
 * by reading the earliest and latest dated year. Returns null when
 * fewer than 2 dated conclusions exist (LifeArcV2 should render
 * nothing in that case).
 */
export function deriveSpan(conclusions: Conclusion[] | undefined): LifeArcSpan | null {
  const years: number[] = [];
  for (const c of conclusions ?? []) {
    const y = bucketYear(c);
    if (y !== null) years.push(y);
  }
  if (years.length < 2) return null;
  return { startYear: Math.min(...years), endYear: Math.max(...years) };
}
