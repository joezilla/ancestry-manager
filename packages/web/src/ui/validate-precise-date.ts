import type { DateValue } from '../features/person/types';

/**
 * Story 5.2 — boundary-time validation for `DateValue` shapes.
 *
 * Rules mirror `packages/schema/spec/json-schema/date-value.schema.json` —
 * the server's Ajv is the authoritative validator. This module short-
 * circuits obvious mistakes in the SPA before staging.
 *
 * Returns a human-readable error string when invalid, `null` when valid.
 */

// YYYY OR YYYY-MM OR YYYY-MM-DD
const YEAR_OR_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
// Strict ISO YYYY-MM-DD
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validatePreciseDate(dv: DateValue | null | undefined): string | null {
  if (!dv) return 'date is required';
  switch (dv.precision) {
    case 'exact':
      if (!ISO_DATE.test(dv.value)) return 'exact dates must be ISO 8601 YYYY-MM-DD';
      return null;
    case 'circa':
      if (!YEAR_OR_DATE.test(dv.value)) return 'circa year must be YYYY (or YYYY-MM / YYYY-MM-DD)';
      if (dv.tolerance_years !== undefined) {
        if (!Number.isInteger(dv.tolerance_years) || dv.tolerance_years < 1) {
          return 'tolerance_years must be a positive integer';
        }
      }
      return null;
    case 'before':
      if (!YEAR_OR_DATE.test(dv.value)) return 'before-date must be YYYY (or YYYY-MM / YYYY-MM-DD)';
      return null;
    case 'after':
      if (!YEAR_OR_DATE.test(dv.value)) return 'after-date must be YYYY (or YYYY-MM / YYYY-MM-DD)';
      return null;
    case 'between':
      if (!YEAR_OR_DATE.test(dv.from)) return 'between.from must be YYYY (or YYYY-MM / YYYY-MM-DD)';
      if (!YEAR_OR_DATE.test(dv.to)) return 'between.to must be YYYY (or YYYY-MM / YYYY-MM-DD)';
      // String-compare works for ISO + year-only mixes when the prefix is
      // consistent ("1855" < "1860"; "1855-06" < "1860-01"). Mixed
      // precision pairs (e.g., "1855" vs "1860-06") sort lexicographically
      // by their first 4 chars, which is the right answer.
      if (dv.from > dv.to) return 'between.from must be ≤ between.to';
      return null;
  }
}
