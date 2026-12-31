import type { DateValue } from '../features/person/types';
import { formatDateText } from './format-date-text';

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
 * 2.0.3: every date inside is shown through `formatDateText`, so ISO values
 * and GEDCOM import text read the same ('10 Dec 1891', '15 Feb 1981').
 */

export interface FormatOptions {
  /** Use compact prefixes (`c.`, `bef.`, `aft.`). Default false. */
  readonly compact?: boolean;
}

/** Any date a record may hold: a DateValue, the GEDCOM `{date: '…'}` shape, or plain text. */
export function formatAnyDate(value: unknown, opts: FormatOptions = {}): string {
  if (typeof value === 'string') return formatDateText(value, opts);
  if (!value || typeof value !== 'object') return '';
  const v = value as Record<string, unknown>;
  if (typeof v['precision'] === 'string') return formatPreciseDate(value as DateValue, opts);
  if (typeof v['date'] === 'string') return formatDateText(v['date'], opts);
  return '';
}

export function formatPreciseDate(dv: DateValue | null | undefined, opts: FormatOptions = {}): string {
  if (!dv) return '';
  const compact = opts.compact ?? false;
  const f = (t: string) => formatDateText(t, { compact });
  switch (dv.precision) {
    case 'exact':
      return f(dv.value);
    case 'circa': {
      const prefix = compact ? 'c.' : 'circa';
      // Story 3.1 review P11 lesson: `tolerance_years: 0` is a legitimate
      // "exact year, expressed as circa" semantic. Don't drop the suffix
      // via a truthy-check; explicit `!== undefined`.
      const suffix = dv.tolerance_years !== undefined ? ` (±${dv.tolerance_years}y)` : '';
      return `${prefix} ${f(dv.value)}${suffix}`;
    }
    case 'before':
      return `${compact ? 'bef.' : 'before'} ${f(dv.value)}`;
    case 'after':
      return `${compact ? 'aft.' : 'after'} ${f(dv.value)}`;
    case 'between':
      return `${f(dv.from)}–${f(dv.to)}`;
  }
}
