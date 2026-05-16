import { useQuery } from '@tanstack/react-query';
import { getPlaceById } from '../../api/entities';
import { extractYear } from './extract-year';
import type { DateValue } from './types';

/**
 * Story 12.1 — Resolve a `Place`'s contemporaneous name for a given year.
 *
 * **The schema field is `Place.names[]`, NOT `Place.historical[]`** —
 * the design package's terminology drift was caught here. The schema
 * (packages/schema/spec/json-schema/place.schema.json) defines each
 * `names[]` entry as `{ name, language?, from?: DateValue, to?: DateValue }`.
 * An entry applies when `year` falls within `[from.year, to.year]`,
 * treating absent bounds as -Infinity / +Infinity.
 *
 * When no temporal entry matches (or the place has no `names[]` data),
 * fall back to `frontmatter.display_name`.
 *
 * Returns `null` while loading and on error (callers render nothing
 * for the historical pill rather than flash a broken state).
 */

export interface UsePlaceHistoricalNameResult {
  /** Name to show in the pill (historical when matched; else display_name). */
  name: string | null;
  /** Canonical present-day display name from the Place entity. */
  displayName: string | null;
  /**
   * Story 12.1 P-LOW4 (review): retained even though spec docs only
   * `{name, displayName}` — consumers (PlacePill) need to know whether
   * to show the year tag and the "now <displayName>" tooltip. AC7 was
   * updated to acknowledge this field.
   */
  isHistorical: boolean;
  /** True while the underlying place query is in flight. */
  isLoading: boolean;
}

/**
 * Story 12.1 P3 (review): conservative bound resolver.
 *
 * For a `from` (lower-edge) bound: use the LATEST possible year covered
 *   by the precision so we don't include years before the entry could
 *   plausibly have applied.
 * For a `to` (upper-edge) bound: use the EARLIEST possible year so we
 *   don't include years after the entry could plausibly have ended.
 *
 * For `circa` we widen by ±tolerance_years (default 0).
 */
function dateValueYear(
  bound: DateValue | undefined,
  edge: 'lower' | 'upper',
): number | null {
  if (!bound) return null;
  switch (bound.precision) {
    case 'exact':
    case 'before':
    case 'after': {
      const y = extractYear(bound as never);
      return y ? Number.parseInt(y, 10) : null;
    }
    case 'circa': {
      const y = extractYear(bound as never);
      if (!y) return null;
      const tolerance = bound.tolerance_years ?? 0;
      const base = Number.parseInt(y, 10);
      return edge === 'lower' ? base + tolerance : base - tolerance;
    }
    case 'between': {
      // For lower-edge (from), use upper bound (latest the entry could start).
      // For upper-edge (to), use lower bound (earliest the entry could end).
      const target = edge === 'lower' ? bound.to : bound.from;
      const m = /^(\d{4})/.exec(target);
      return m ? Number.parseInt(m[1]!, 10) : null;
    }
    default:
      return null;
  }
}

export function usePlaceHistoricalName(
  placeId: string | undefined,
  year: string | undefined,
): UsePlaceHistoricalNameResult {
  const query = useQuery({
    queryKey: ['place', placeId] as const,
    queryFn: () => getPlaceById(placeId!),
    enabled: typeof placeId === 'string' && placeId.length > 0,
    // 5 min — historical names rarely change; staleness is benign UX.
    staleTime: 5 * 60 * 1000,
  });

  if (!placeId) return { name: null, displayName: null, isHistorical: false, isLoading: false };
  if (query.isLoading) {
    return { name: null, displayName: null, isHistorical: false, isLoading: true };
  }
  if (query.isError || !query.data) {
    return { name: null, displayName: null, isHistorical: false, isLoading: false };
  }

  const fm = query.data.data.frontmatter;
  const displayName = fm.display_name;
  const targetYear = year ? Number.parseInt(year, 10) : Number.NaN;
  const names = fm.names ?? [];

  if (Number.isFinite(targetYear) && names.length > 0) {
    for (const entry of names) {
      const e = entry as { name: string; from?: DateValue; to?: DateValue };
      const from = dateValueYear(e.from, 'lower');
      const to = dateValueYear(e.to, 'upper');
      const fromOk = from === null || targetYear >= from;
      const toOk = to === null || targetYear <= to;
      if (fromOk && toOk) {
        return {
          name: e.name,
          displayName,
          isHistorical: e.name !== displayName,
          isLoading: false,
        };
      }
    }
  }

  return { name: displayName, displayName, isHistorical: false, isLoading: false };
}
