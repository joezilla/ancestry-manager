/**
 * Story 23.1 — lenient date reading for the quality checks.
 *
 * Fact values hold dates in many shapes: a structured DateValue
 * ({precision, value|from|to}), an import event object ({date, place_text}),
 * or free text — '1817', '18 Oct 1817', '1817-10-18', '18.10.1817',
 * 'abt 1817', 'Bef. 1850', 'Bet 1840 and 1845', German months ('25 Mai 1909').
 */

export type DatePrecision = 'day' | 'month' | 'year' | 'approx' | 'range' | 'none';

export interface ParsedDate {
  /** Best single year, or null when no year can be read. */
  year: number | null;
  /** Fractional year for comparisons (1817.79 for 18 Oct 1817); null without a year. */
  sort: number | null;
  precision: DatePrecision;
  month?: number;
  day?: number;
  /** The date as written, for messages. */
  text?: string;
}

const MONTHS: Record<string, number> = {
  jan: 1, januar: 1, january: 1, jänner: 1,
  feb: 2, februar: 2, february: 2,
  mar: 3, mär: 3, märz: 3, maerz: 3, march: 3,
  apr: 4, april: 4,
  may: 5, mai: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, okt: 10, oktober: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, dez: 12, dezember: 12, december: 12,
};

const NONE: ParsedDate = { year: null, sort: null, precision: 'none' };
const mk = (y: number, m?: number, d?: number, precision?: DatePrecision): ParsedDate => ({
  year: y,
  ...(m ? { month: m } : {}),
  ...(m && d ? { day: d } : {}),
  sort: y + ((m ?? 6.5) - 1) / 12 + ((d ?? 15) - 1) / 365,
  precision: precision ?? (d ? 'day' : m ? 'month' : 'year'),
});
const validYear = (y: number) => y >= 500 && y <= 2200;

function parseText(text: string): ParsedDate {
  let t = text.trim();
  if (!t) return NONE;
  // Ranges and approximations.
  const bet = /^(bet\.?|between|zw\.?)\s+(.+?)\s+(and|und|-)\s+(.+)$/i.exec(t) ?? /^from\s+(.+?)\s+to\s+(.+)$/i.exec(t);
  if (bet) {
    const a = parseText(bet.length === 5 ? bet[2]! : bet[1]!);
    const b = parseText(bet.length === 5 ? bet[4]! : bet[2]!);
    const ys = [a.year, b.year].filter((y): y is number => y !== null);
    if (!ys.length) return NONE;
    const y = Math.round(ys.reduce((s, v) => s + v, 0) / ys.length);
    return { year: y, sort: y + 0.5, precision: 'range' };
  }
  const approx = /^(abt\.?|about|ca\.?|circa|c\.|est\.?|cal\.?|um|bef\.?|before|vor|aft\.?|after|nach)\s+/i.exec(t);
  if (approx) {
    const inner = parseText(t.slice(approx[0].length));
    return inner.year === null ? NONE : { ...inner, precision: 'approx' };
  }
  t = t.replace(/[,]/g, ' ').replace(/\s+/g, ' ');
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return validYear(+m[1]!) ? mk(+m[1]!, +m[2]!, +m[3]!) : NONE;
  m = /^(\d{4})-(\d{1,2})$/.exec(t);
  if (m) return validYear(+m[1]!) ? mk(+m[1]!, +m[2]!) : NONE;
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (m) return validYear(+m[3]!) ? mk(+m[3]!, +m[2]!, +m[1]!) : NONE;
  m = /^(\d{1,2})\.?\s+([A-Za-zäÄ]+)\.?\s+(\d{4})$/.exec(t);
  if (m) {
    const mo = MONTHS[m[2]!.toLowerCase()];
    if (validYear(+m[3]!)) return mo ? mk(+m[3]!, mo, +m[1]!) : mk(+m[3]!);
    return NONE;
  }
  m = /^([A-Za-zäÄ]+)\.?\s+(\d{4})$/.exec(t);
  if (m) {
    const mo = MONTHS[m[1]!.toLowerCase()];
    if (validYear(+m[2]!)) return mo ? mk(+m[2]!, mo) : mk(+m[2]!);
    return NONE;
  }
  m = /^(\d{4})$/.exec(t);
  if (m) return validYear(+m[1]!) ? mk(+m[1]!) : NONE;
  // Last resort: any 4-digit year in the text counts as an approximate year.
  m = /\b(\d{4})\b/.exec(t);
  if (m && validYear(+m[1]!)) return { ...mk(+m[1]!), precision: 'approx' };
  return NONE;
}

/** Read a date from a fact value of any shape. */
export function parseFactDate(value: unknown): ParsedDate {
  if (value === null || value === undefined) return NONE;
  if (typeof value === 'string') {
    const p = parseText(value);
    return p.year === null ? p : { ...p, text: value.trim() };
  }
  if (typeof value === 'number') return validYear(value) ? mk(value) : NONE;
  if (typeof value !== 'object') return NONE;
  const v = value as Record<string, unknown>;
  switch (v.precision) {
    case 'exact': {
      const p = parseText(String(v.value ?? ''));
      return p.year === null ? p : { ...p, text: String(v.value) };
    }
    case 'circa':
    case 'before':
    case 'after': {
      const p = parseText(String(v.value ?? ''));
      return p.year === null ? NONE : { ...p, precision: 'approx' };
    }
    case 'between': {
      const a = parseText(String(v.from ?? '')), b = parseText(String(v.to ?? ''));
      const ys = [a.year, b.year].filter((y): y is number => y !== null);
      if (!ys.length) return NONE;
      const y = Math.round(ys.reduce((s, x) => s + x, 0) / ys.length);
      return { year: y, sort: y + 0.5, precision: 'range' };
    }
  }
  if ('date' in v) return parseFactDate(v.date);
  return NONE;
}

/** True when the fact value carries any date at all. */
export function hasDate(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0 && /\d/.test(value);
  if (typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v.precision === 'string') return true;
  return 'date' in v && hasDate(v.date);
}

/**
 * True only when `a` is certainly earlier than `b`, comparing at the coarser
 * of the two precisions (Jun 1851 is not before 6 Jun 1851).
 */
export function certainlyBefore(a: ParsedDate, b: ParsedDate, slackYears = 0): boolean {
  if (a.year === null || b.year === null) return false;
  if (a.year + slackYears !== b.year) return a.year + slackYears < b.year;
  if (slackYears !== 0) return false;
  if (a.month === undefined || b.month === undefined) return false;
  if (a.month !== b.month) return a.month < b.month;
  if (a.day === undefined || b.day === undefined) return false;
  return a.day < b.day;
}
