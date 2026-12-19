/**
 * Story 20.2 — one boundary validator for DateValue (date-value.schema.json).
 *
 * The schema only checks the SHAPE of a date (`^\d{4}(-\d{2}(-\d{2})?)?$`), so
 * `1850-13-45` passed, and exact dates were only calendar-checked by Ajv at
 * approve time — after a human had already reviewed the proposal. This checks
 * everything up front, when a write is staged, and names the offending field.
 *
 * Rules:
 *   - every partial date is YYYY, YYYY-MM or YYYY-MM-DD with a real month
 *     (01–12) and a real day for that month (leap years included);
 *   - `exact` needs a full YYYY-MM-DD;
 *   - `between` needs from ≤ to, compared by the earliest moment `from` can
 *     mean against the latest moment `to` can mean (so 1850-05 … 1850 is fine,
 *     1851 … 1850-12 is not);
 *   - `surety`, when present, is one of the five levels (required-ness is left
 *     to the schema, which some callers fill in later);
 *   - no fields beyond the ones the schema allows for that precision.
 */

const PARTIAL_DATE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const SURETY = ['negligible', 'low', 'medium', 'high', 'certain'];
const FIELDS: Record<string, readonly string[]> = {
  exact: ['precision', 'value', 'surety'],
  circa: ['precision', 'value', 'tolerance_years', 'surety'],
  before: ['precision', 'value', 'surety'],
  after: ['precision', 'value', 'surety'],
  between: ['precision', 'from', 'to', 'surety'],
};

export const DATE_VALUE_PRECISIONS = Object.keys(FIELDS);

interface PartialDate {
  year: number;
  month?: number;
  day?: number;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Parse `YYYY`, `YYYY-MM` or `YYYY-MM-DD`; returns an error message (naming
 * `field`) or the parsed parts.
 */
export function parsePartialDate(raw: unknown, field: string): PartialDate | string {
  if (typeof raw !== 'string') return `${field} must be a string (YYYY, YYYY-MM or YYYY-MM-DD)`;
  const m = PARTIAL_DATE.exec(raw);
  if (!m) return `${field} '${raw}' must be YYYY, YYYY-MM or YYYY-MM-DD`;
  const year = Number(m[1]);
  if (m[2] === undefined) return { year };
  const month = Number(m[2]);
  if (month < 1 || month > 12) return `${field} '${raw}' has no month ${m[2]} (use 01–12)`;
  if (m[3] === undefined) return { year, month };
  const day = Number(m[3]);
  const max = daysInMonth(year, month);
  if (day < 1 || day > max) {
    return `${field} '${raw}' is not a real date (${year}-${m[2]} has ${max} days)`;
  }
  return { year, month, day };
}

function earliest(d: PartialDate): string {
  return `${String(d.year).padStart(4, '0')}-${String(d.month ?? 1).padStart(2, '0')}-${String(d.day ?? 1).padStart(2, '0')}`;
}

function latest(d: PartialDate): string {
  const month = d.month ?? 12;
  const day = d.day ?? daysInMonth(d.year, month);
  return `${String(d.year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Validate a DateValue object. Returns null when valid, else a message that
 * starts with `path` (default `date`), e.g. `date.value '1850-02-30' is not a
 * real date (1850-02 has 28 days)`.
 */
export function validateDateValue(v: unknown, path = 'date'): string | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    return `${path} must be an object with a precision (${DATE_VALUE_PRECISIONS.join(', ')})`;
  }
  const o = v as Record<string, unknown>;
  const precision = o.precision;
  if (typeof precision !== 'string') {
    return `${path}.precision is required (${DATE_VALUE_PRECISIONS.join(', ')})`;
  }
  const allowed = FIELDS[precision];
  if (!allowed) {
    return `${path}.precision '${precision}' is unknown (use ${DATE_VALUE_PRECISIONS.join(', ')})`;
  }
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) {
      return `${path}.${k} is not allowed for precision '${precision}' (allowed: ${allowed.join(', ')})`;
    }
  }
  if (o.surety !== undefined && (typeof o.surety !== 'string' || !SURETY.includes(o.surety))) {
    return `${path}.surety must be one of ${SURETY.join(', ')}`;
  }

  if (precision === 'between') {
    const from = parsePartialDate(o.from, `${path}.from`);
    if (typeof from === 'string') return from;
    const to = parsePartialDate(o.to, `${path}.to`);
    if (typeof to === 'string') return to;
    if (earliest(from) > latest(to)) {
      return `${path}: between.from must be ≤ between.to ('${String(o.from)}' is after '${String(o.to)}')`;
    }
    return null;
  }

  const value = parsePartialDate(o.value, `${path}.value`);
  if (typeof value === 'string') return value;
  if (precision === 'exact' && value.day === undefined) {
    return `${path}.value '${String(o.value)}' must be a full YYYY-MM-DD for precision 'exact' (use circa, before, after or between for a partial date)`;
  }
  if (precision === 'circa' && o.tolerance_years !== undefined) {
    const t = o.tolerance_years;
    if (typeof t !== 'number' || !Number.isInteger(t) || t < 1) {
      return `${path}.tolerance_years must be a positive integer`;
    }
  }
  return null;
}
