/**
 * One display style for every date the archive holds, however it was
 * written: the app's own ISO values ('1891-12-10'), GEDCOM import text
 * ('15 FEB 1981', 'abt 1900', 'bef 3 Mar 1850', 'bet 1890 and 1895'),
 * German-style dots ('10.03.1890') and month names ('12 Mai 1890').
 *
 *   '1891-12-10'        → '10 Dec 1891'
 *   '15 FEB 1981'       → '15 Feb 1981'
 *   'Feb 1981'          → 'Feb 1981'
 *   'abt 1900'          → 'circa 1900'      (compact: 'c. 1900')
 *   'bef 3 Mar 1850'    → 'before 3 Mar 1850' (compact: 'bef. 3 Mar 1850')
 *   '1890-1895'         → '1890–1895'
 *
 * Display only: the stored text is never changed. Text it can't read
 * ('summer 1938', '1890s') is returned as written.
 */

const MONTHS: Record<string, number> = {
  jan: 1, januar: 1, january: 1, jänner: 1, janvier: 1,
  feb: 2, febr: 2, februar: 2, february: 2, février: 2,
  mar: 3, mär: 3, märz: 3, maerz: 3, march: 3, mars: 3,
  apr: 4, april: 4, avril: 4,
  may: 5, mai: 5,
  jun: 6, juni: 6, june: 6, juin: 6,
  jul: 7, juli: 7, july: 7, juillet: 7,
  aug: 8, august: 8, août: 8,
  sep: 9, sept: 9, september: 9, septembre: 9,
  oct: 10, okt: 10, oktober: 10, october: 10, octobre: 10,
  nov: 11, november: 11, novembre: 11,
  dec: 12, dez: 12, dezember: 12, december: 12, décembre: 12,
};

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface DateTextOptions {
  /** Short qualifiers (`c.`, `bef.`, `aft.`) instead of words. Default false. */
  readonly compact?: boolean;
}

function monthOf(word: string): number | null {
  return MONTHS[word.toLowerCase().replace(/\.$/, '')] ?? null;
}

function out(y: number, m: number | null, d: number | null): string | null {
  if (m !== null && (m < 1 || m > 12)) return null;
  if (d !== null && (m === null || d < 1 || d > 31)) return null;
  if (m === null) return String(y);
  return d === null ? `${SHORT[m - 1]} ${y}` : `${d} ${SHORT[m - 1]} ${y}`;
}

/** A single date with no qualifier, or null when it can't be read. */
function plainDate(t: string): string | null {
  let m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(t);
  if (m) return out(+m[1]!, m[2] ? +m[2] : null, m[3] ? +m[3] : null);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (m) return out(+m[3]!, +m[2]!, +m[1]!);
  m = /^(\d{1,2})\.?\s+([\p{L}]+\.?),?\s+(\d{4})$/u.exec(t);
  if (m) {
    const mo = monthOf(m[2]!);
    return mo === null ? null : out(+m[3]!, mo, +m[1]!);
  }
  m = /^([\p{L}]+\.?)\s+(\d{1,2}),?\s+(\d{4})$/u.exec(t);
  if (m) {
    const mo = monthOf(m[1]!);
    return mo === null ? null : out(+m[3]!, mo, +m[2]!);
  }
  m = /^([\p{L}]+\.?),?\s+(\d{4})$/u.exec(t);
  if (m) {
    const mo = monthOf(m[1]!);
    return mo === null ? null : out(+m[2]!, mo, null);
  }
  return null;
}

const QUALIFIERS: Array<[RegExp, (compact: boolean) => string]> = [
  [/^(abt\.?|about|approx\.?|ca\.?|circa|c\.|um|etwa)\s+/i, (c) => (c ? 'c.' : 'circa')],
  [/^(bef\.?|before|vor)\s+/i, (c) => (c ? 'bef.' : 'before')],
  [/^(aft\.?|after|nach)\s+/i, (c) => (c ? 'aft.' : 'after')],
  [/^(est\.?|estimated)\s+/i, () => 'est.'],
  [/^(cal\.?|calculated)\s+/i, () => 'cal.'],
];

/** A date with an optional qualifier ('abt 1900'), or null. */
function qualifiedDate(t: string, compact: boolean): string | null {
  for (const [re, word] of QUALIFIERS) {
    const m = re.exec(t);
    if (m) {
      const d = plainDate(t.slice(m[0].length).trim());
      return d === null ? null : `${word(compact)} ${d}`;
    }
  }
  return plainDate(t);
}

export function formatDateText(text: string | null | undefined, opts: DateTextOptions = {}): string {
  if (typeof text !== 'string') return '';
  const t = text.trim().replace(/\s+/g, ' ');
  if (t === '') return text;
  const compact = opts.compact ?? false;

  // Ranges: 'bet 1890 and 1895', 'from 1890 to 1895', '1890 - 1895', '1890-1895'.
  const range =
    /^(?:bet\.?|between|zwischen)\s+(.+?)\s+(?:and|und|&)\s+(.+)$/i.exec(t) ??
    /^(?:from|von)\s+(.+?)\s+(?:to|bis)\s+(.+)$/i.exec(t) ??
    /^(.+?)\s+(?:-|–|—|to|bis)\s+(.+)$/i.exec(t) ??
    /^(\d{4})[-–](\d{4})$/.exec(t);
  if (range) {
    const a = qualifiedDate(range[1]!.trim(), compact);
    const b = qualifiedDate(range[2]!.trim(), compact);
    if (a !== null && b !== null) return `${a}–${b}`;
  }
  const from = /^(?:from|von)\s+(.+)$/i.exec(t);
  if (from) {
    const a = qualifiedDate(from[1]!, compact);
    if (a !== null) return `from ${a}`;
  }
  const to = /^(?:to|until|bis)\s+(.+)$/i.exec(t);
  if (to) {
    const b = qualifiedDate(to[1]!, compact);
    if (b !== null) return `until ${b}`;
  }
  return qualifiedDate(t, compact) ?? text;
}
