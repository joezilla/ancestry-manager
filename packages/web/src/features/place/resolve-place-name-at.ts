import type { PlaceFrontmatter, PlaceNameEntry, DateValue } from '../person/types';

/**
 * Story 5.1 — Resolve a Place's contemporaneous name at a given ISO date.
 *
 * Walks `place.names[]` in document order. Returns the first entry whose
 * `[from, to]` window contains `isoDate`. Open-ended `from` matches anything
 * `<= to`; open-ended `to` matches anything `>= from`. When no entry's window
 * contains the date (gap, before-first, after-last, or empty `names[]`),
 * falls back to `place.display_name`.
 *
 * **Why a pure function**: deterministic, testable in isolation, and zero
 * runtime cost on every call site that needs date-aware name resolution.
 * v0.5 uses it only inside the Place detail page's own name-history
 * rendering; cross-entity date-aware Place name resolution (Person
 * birthplace, Source provenance location) is a future story.
 *
 * **Date comparison strategy**: We extract a comparable "anchor" from each
 * DateValue using `extractAnchor` below. For Exact dates we use the
 * YYYY-MM-DD verbatim. For Circa/Before/After we use the underlying YYYY
 * value (with optional MM-DD). For Between we use `from` as the start
 * anchor and `to` as the end anchor. The compare is string-lexicographic
 * on the anchor (which is YYYY-MM-DD-padded; partial values right-pad
 * with `-00-00` for `from` semantics and `-12-31` for `to` semantics so
 * range inclusion is correct).
 *
 * **What "contains the date" means precisely**:
 *   - If `entry.from` is undefined: lower bound is "always".
 *   - If `entry.from` is defined: extract its earliest-possible anchor
 *     (`fromAnchorStart`). The window starts there inclusively.
 *   - If `entry.to` is undefined: upper bound is "always".
 *   - If `entry.to` is defined: extract its latest-possible anchor
 *     (`toAnchorEnd`). The window ends there inclusively.
 *   - The query `isoDate` (padded to YYYY-MM-DD) must satisfy
 *     `fromAnchorStart <= isoDate <= toAnchorEnd`.
 */

function padToFullDate(s: string, mode: 'start' | 'end'): string {
  // s is YYYY, YYYY-MM, or YYYY-MM-DD.
  const parts = s.split('-');
  if (parts.length === 3) return s;
  if (parts.length === 2) return `${s}-${mode === 'start' ? '01' : '31'}`;
  // year-only
  return `${s}-${mode === 'start' ? '01-01' : '12-31'}`;
}

function extractAnchor(dv: DateValue | undefined, mode: 'start' | 'end'): string | undefined {
  if (!dv) return undefined;
  switch (dv.precision) {
    case 'exact':
      return dv.value;
    case 'circa':
    case 'before':
    case 'after':
      return padToFullDate(dv.value, mode);
    case 'between':
      // `from` represents earliest-possible; `to` represents latest-possible.
      return padToFullDate(mode === 'start' ? dv.from : dv.to, mode);
  }
}

function padIsoDate(isoDate: string): string {
  // Accept YYYY, YYYY-MM, or YYYY-MM-DD; pad to YYYY-MM-DD for compare.
  // We pad to mid-range to bias toward inclusion at both edges (a query of
  // "1850" should match an entry covering 1850-01-15).
  const parts = isoDate.split('-');
  if (parts.length === 3) return isoDate;
  if (parts.length === 2) return `${isoDate}-15`;
  return `${isoDate}-06-15`;
}

export function resolvePlaceNameAt(
  place: Pick<PlaceFrontmatter, 'display_name' | 'names'>,
  isoDate: string,
): string {
  const target = padIsoDate(isoDate);
  for (const entry of place.names ?? []) {
    if (entryContains(entry, target)) return entry.name;
  }
  return place.display_name;
}

function entryContains(entry: PlaceNameEntry, target: string): boolean {
  const fromAnchor = extractAnchor(entry.from, 'start');
  const toAnchor = extractAnchor(entry.to, 'end');
  if (fromAnchor !== undefined && target < fromAnchor) return false;
  if (toAnchor !== undefined && target > toAnchor) return false;
  return true;
}
