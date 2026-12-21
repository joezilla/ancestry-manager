import type { DateValue } from './types';
import { extractYear } from './extract-year';

/**
 * Story 12.1 P2 (review) — shared age helper used by both
 * `EnrichedIdentityHeader` and `OverviewTab`.
 *
 * Accepts the born and (optional) died `DateValue`s, falling back to
 * year-only extraction when month/day aren't available. Full-date
 * arithmetic adjusts for whether the birthday has passed in the
 * reference year — a person born 1894-12-15 who died 1972-03-08 is 77,
 * not 78 (the prior year-subtraction-only impl was off by one for ~half
 * of all real birthdays).
 *
 * Clamped 0 ≤ age < 150. Returns `null` for unparseable input or
 * out-of-range results (negative, NaN, or > 149).
 *
 * When `diedDV` is null, "today" is the reference (computes the
 * person's current age for living-person rendering).
 */
export function computeAge(
  bornDV: DateValue | null | undefined,
  diedDV: DateValue | null | undefined,
): number | null {
  const born = parseAgeBoundary(bornDV);
  if (!born) return null;

  const ref = parseAgeBoundary(diedDV) ?? today();
  if (!ref) return null;

  let age = ref.year - born.year;
  // If the reference month/day hasn't reached the birthday yet in the
  // reference year, subtract one. Only apply when both sides have a month.
  if (born.month !== null && ref.month !== null) {
    const beforeBirthday =
      ref.month < born.month ||
      (ref.month === born.month &&
        born.day !== null &&
        ref.day !== null &&
        ref.day < born.day);
    if (beforeBirthday) age -= 1;
  }

  if (!Number.isFinite(age) || age < 0 || age >= 150) return null;
  return age;
}

interface AgeBoundary {
  year: number;
  /** 1-12 when known; null otherwise. */
  month: number | null;
  /** 1-31 when known; null otherwise. */
  day: number | null;
}

function today(): AgeBoundary {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

function parseAgeBoundary(dv: DateValue | null | undefined): AgeBoundary | null {
  if (!dv) return null;
  // Use the earlier/later bound conservatively. For age, the earlier
  // bound is appropriate for born (a person born 'between 1850-1860'
  // is at most as old as if they were born in 1850); for died we'd
  // use the later bound to similarly avoid undercounting. Since we
  // only need the year for the year-arithmetic + the optional
  // month/day for the birthday adjustment, fall back to year-only
  // when the precision doesn't expose month/day.
  let raw: string | null = null;
  switch (dv.precision) {
    case 'exact':
    case 'circa':
    case 'before':
    case 'after':
      raw = dv.value;
      break;
    case 'between':
      raw = dv.from;
      break;
  }
  if (!raw) return null;

  // Try YYYY-MM-DD first (ISO).
  const iso = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(raw);
  if (iso) {
    const year = Number.parseInt(iso[1]!, 10);
    if (!Number.isFinite(year)) return null;
    const month = iso[2] ? Number.parseInt(iso[2], 10) : null;
    const day = iso[3] ? Number.parseInt(iso[3], 10) : null;
    return { year, month, day };
  }
  // Story 12.1 P-DATA1 (post-review): GEDCOM "DD Mon YYYY" prose
  // dates ("13 Aug 1872") need parsing too — otherwise computeAge
  // falls back to year-only and skips the birthday-passed adjustment.
  const prose = /^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})/.exec(raw);
  if (prose) {
    const day = Number.parseInt(prose[1]!, 10);
    const month = MONTH_INDEX[prose[2]!.slice(0, 3).toLowerCase()] ?? null;
    const year = Number.parseInt(prose[3]!, 10);
    if (!Number.isFinite(year)) return null;
    return {
      year,
      month: month ?? null,
      day: Number.isFinite(day) ? day : null,
    };
  }
  // Last resort: bare year prose ("Born 1857").
  const yearStr = extractYear(dv as never);
  if (!yearStr) return null;
  const year = Number.parseInt(yearStr, 10);
  return Number.isFinite(year) ? { year, month: null, day: null } : null;
}

const MONTH_INDEX: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** Beyond this, someone with no death record is assumed to have died (date unknown). */
export const MAX_PLAUSIBLE_AGE = 110;

export type LifeStatus =
  | { kind: 'died'; age: number | null }
  | { kind: 'living'; age: number }
  /** No death record, but too old to be alive (or marked not living), or no dates at all. */
  | { kind: 'unknown' };

/**
 * Is this person living? A death or burial record (even without a date)
 * means died; `living: false` with no death record means died, date unknown;
 * otherwise living when their current age is known and plausible.
 */
export function lifeStatus(args: {
  bornDV: DateValue | null | undefined;
  diedDV: DateValue | null | undefined;
  hasDeathRecord: boolean;
  living?: boolean | undefined;
}): LifeStatus {
  if (args.hasDeathRecord) return { kind: 'died', age: args.diedDV ? computeAge(args.bornDV, args.diedDV) : null };
  if (args.living === false) return { kind: 'unknown' };
  const age = computeAge(args.bornDV, null);
  if (age !== null && age <= MAX_PLAUSIBLE_AGE) return { kind: 'living', age };
  return { kind: 'unknown' };
}
