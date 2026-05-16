import type { Conclusion, DateValue } from './types';

// Match a 4-digit year at the START of a string. Refuses 3-digit and
// 5+digit cases by requiring exactly 4 digits before a non-digit boundary
// (or end-of-string). Non-numeric leading characters reject.
const LEADING_YEAR_PATTERN = /^(\d{4})(?:\D|$)/;

/**
 * Extract the year (YYYY) from a DateValue or a bare string value.
 * Returns null if no valid 4-digit year can be derived.
 *
 * Story 12.1 — lifted from `format-lifespan.ts` so multiple consumers
 * (LifeArc bucketing, Overview vitals strip, age calculation) can reuse
 * the same year-extraction logic without circular re-exports.
 */
export function extractYear(value: Conclusion['value']): string | null {
  if (typeof value === 'string') {
    // Bare-string values: first try to match a 4-digit year at the start,
    // else fall back to "any 4-digit year anywhere" (handles "Born 1857").
    const m = LEADING_YEAR_PATTERN.exec(value) ?? value.match(/\b(\d{4})\b/);
    return m ? m[1]! : null;
  }
  // Story 12.1 P-DATA1 (post-review): GEDCOM-imported data uses an
  // object value `{date: 'DD Mon YYYY', place_ref?, place_text?}` for
  // birth/death conclusions instead of the structured DateValue shape.
  // Recognize this and route through the bare-string path on the
  // `date` field. 1,804 of the 1,804 person files in the canonical
  // store use this shape — the structured DateValue is the future, but
  // the read path must handle both.
  if (
    value &&
    typeof value === 'object' &&
    !('precision' in value) &&
    'date' in (value as Record<string, unknown>) &&
    typeof (value as Record<string, unknown>)['date'] === 'string'
  ) {
    const date = (value as Record<string, unknown>)['date'] as string;
    const m = LEADING_YEAR_PATTERN.exec(date) ?? date.match(/\b(\d{4})\b/);
    return m ? m[1]! : null;
  }
  if (value && typeof value === 'object' && 'precision' in value) {
    const dv = value as DateValue;
    let raw: string;
    switch (dv.precision) {
      case 'exact':
      case 'circa':
      case 'before':
      case 'after':
        raw = dv.value;
        break;
      case 'between':
        // Use the earlier bound for the lifespan range presentation.
        raw = dv.from;
        break;
      // Story 12.1 P3 (review): explicit default returning null guards
      // against future schema additions whose precision string isn't
      // enumerated above (otherwise `raw` would be unassigned and the
      // .exec call below would throw).
      default:
        return null;
    }
    const m = LEADING_YEAR_PATTERN.exec(raw);
    return m ? m[1]! : null;
  }
  return null;
}
