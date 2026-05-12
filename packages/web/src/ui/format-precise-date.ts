import type { DateValue } from '../features/person/types';

/**
 * Story 5.2 — single canonical formatter for `DateValue` values.
 *
 * Two existing places in the codebase format DateValues today (`FactsPanel`'s
 * `formatValue`, `SourceMetadata`'s `formatDateValue`); both render slightly
 * different strings for the same input. This module consolidates the rules
 * so every surface displays the same date the same way.
 *
 * The shape mirrors `packages/schema/spec/json-schema/date-value.schema.json`
 * exactly — `precision: 'exact' | 'circa' | 'before' | 'after' | 'between'`.
 *
 * Output examples (compact = false):
 *   exact   "1850-01-15"
 *   circa   "circa 1850 (±5y)"
 *   before  "before 1857"
 *   after   "after 1850"
 *   between "1855–1860"
 *
 * Output examples (compact = true):
 *   exact   "1850-01-15"
 *   circa   "c. 1850 (±5y)"
 *   before  "bef. 1857"
 *   after   "aft. 1850"
 *   between "1855–1860"
 *
 * Locale-aware long-form rendering (e.g., "15 January 1850") is intentionally
 * NOT done here — that's a future polish that requires an explicit `Intl`
 * call. v0.5 keeps the date string in its source form.
 */

export interface FormatOptions {
  /** Use compact prefixes (`c.`, `bef.`, `aft.`). Default false. */
  readonly compact?: boolean;
}

export function formatPreciseDate(dv: DateValue | null | undefined, opts: FormatOptions = {}): string {
  if (!dv) return '';
  const compact = opts.compact ?? false;
  switch (dv.precision) {
    case 'exact':
      return dv.value;
    case 'circa': {
      const prefix = compact ? 'c.' : 'circa';
      // Story 3.1 review P11 lesson: `tolerance_years: 0` is a legitimate
      // "exact year, expressed as circa" semantic. Don't drop the suffix
      // via a truthy-check; explicit `!== undefined`.
      const suffix = dv.tolerance_years !== undefined ? ` (±${dv.tolerance_years}y)` : '';
      return `${prefix} ${dv.value}${suffix}`;
    }
    case 'before':
      return `${compact ? 'bef.' : 'before'} ${dv.value}`;
    case 'after':
      return `${compact ? 'aft.' : 'after'} ${dv.value}`;
    case 'between':
      return `${dv.from}–${dv.to}`;
  }
}
