/**
 * Ordering facts on the timeline by when they happened: the (start) date
 * of a fact as a sortable number, YYYYMMDD with 00 for an unknown month or
 * day. Reads free text ('22 Jul 1943', 'Feb 1973', '1946', '1943-07-22',
 * '22.07.1943', 'abt. 1925', German months, ranges like 'Jul 1943 - Apr
 * 1944' by their start) and structured DateValues.
 */

const MONTHS: Record<string, number> = {
  jan: 1, januar: 1, january: 1, jänner: 1, feb: 2, februar: 2, february: 2, mar: 3, mär: 3, märz: 3, march: 3,
  apr: 4, april: 4, may: 5, mai: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, okt: 10, oktober: 10, october: 10, nov: 11, november: 11,
  dec: 12, dez: 12, dezember: 12, december: 12,
};

const key = (y: number, m = 0, d = 0) => y * 10000 + m * 100 + d;

export function dateSortKey(text: string): number | null {
  // A range sorts by its start.
  let t = text.trim().split(/\s+(?:-|–|—|to|bis|and|und)\s+/i)[0]!.trim();
  t = t.replace(/^(abt\.?|about|ca\.?|circa|c\.|est\.?|cal\.?|um|bef\.?|before|vor|aft\.?|after|nach|bet\.?|between|from|von)\s+/i, '');
  let m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(t);
  if (m) return key(+m[1]!, +m[2]!, m[3] ? +m[3] : 0);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(t);
  if (m) return key(+m[3]!, +m[2]!, +m[1]!);
  m = /^(\d{1,2})\.?\s+([A-Za-zäÄ]+)\.?,?\s+(\d{4})/.exec(t);
  if (m) return key(+m[3]!, MONTHS[m[2]!.toLowerCase()] ?? 0, MONTHS[m[2]!.toLowerCase()] ? +m[1]! : 0);
  m = /^([A-Za-zäÄ]+)\.?\s+(\d{4})/.exec(t);
  if (m) return key(+m[2]!, MONTHS[m[1]!.toLowerCase()] ?? 0);
  m = /\b(\d{4})\b/.exec(t);
  return m ? key(+m[1]!) : null;
}

/** Sort key for a fact value: a DateValue, `{date: …}`, or a plain date string. */
export function factSortKey(value: unknown): number | null {
  if (typeof value === 'string') return dateSortKey(value);
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.precision === 'string') {
    const s = v.precision === 'between' ? v.from : v.value;
    return typeof s === 'string' ? dateSortKey(s) : null;
  }
  return typeof v.date === 'string' ? dateSortKey(v.date) : null;
}

const BEGIN = new Set(['birth', 'born', 'baptism', 'christening']);
const END = new Set(['death', 'died', 'burial', 'cremation']);

/**
 * Compare two facts by date at the coarser of their two precisions ('Jul
 * 1943' ties with '22 Jul 1943'); on a tie a birth comes first and a death
 * last, otherwise 0 (a stable sort keeps the recorded order).
 */
export function compareFacts(a: { sortKey: number | null; fact: string }, b: { sortKey: number | null; fact: string }): number {
  if (a.sortKey === null || b.sortKey === null) {
    if (a.sortKey === b.sortKey) return 0;
    return a.sortKey === null ? 1 : -1;
  }
  const [ay, am, ad] = [Math.floor(a.sortKey / 10000), Math.floor(a.sortKey / 100) % 100, a.sortKey % 100];
  const [by, bm, bd] = [Math.floor(b.sortKey / 10000), Math.floor(b.sortKey / 100) % 100, b.sortKey % 100];
  let diff = ay - by;
  if (diff === 0 && am && bm) diff = am - bm;
  if (diff === 0 && am && bm && ad && bd) diff = ad - bd;
  if (diff !== 0) return diff;
  const rank = (f: string) => (BEGIN.has(f) ? -1 : END.has(f) ? 1 : 0);
  return rank(a.fact) - rank(b.fact);
}
