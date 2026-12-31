import type { LibraryCollection, LibrarySource, SourceLibrary } from '../../api/collections';
import { decades, pickDecade, yearSpan, type Facet } from '../albums/library';
import { shortName } from '../../ui/short-name';

/**
 * Sources redesign — the library of collected sources and the filter over it:
 * pure logic, no React. Every count on the Sources page comes from here.
 */

export { decades, pickDecade, yearSpan };
export type { Facet };

export type NeedKey = 'date' | 'text' | 'people';
export type FileKey = 'scan' | 'none';

export const NEEDS: Record<NeedKey, { label: string; test: (s: LibrarySource) => boolean }> = {
  date: { label: 'No date', test: (s) => s.year === null },
  // Only a source with a file can be transcribed (the transcription lives on the file).
  text: { label: 'No transcript', test: (s) => s.scan && !s.transcribed },
  people: { label: 'No people linked', test: (s) => s.people.length === 0 },
};
const NEED_KEYS = Object.keys(NEEDS) as NeedKey[];

export const FILES: Record<FileKey, { label: string; test: (s: LibrarySource) => boolean }> = {
  scan: { label: 'With a scan', test: (s) => s.scan },
  none: { label: 'Text only', test: (s) => !s.scan },
};
const FILE_KEYS = Object.keys(FILES) as FileKey[];

export interface SourceFilter {
  from: number | null;
  to: number | null;
  people: string[];
  /** source_type values ('' for none). */
  kinds: string[];
  files: FileKey[];
  needs: NeedKey[];
}

export const NO_FILTER: SourceFilter = { from: null, to: null, people: [], kinds: [], files: [], needs: [] };

const year = (v: string | null) => (v && /^\d{4}$/.test(v) ? Number(v) : null);
const list = (v: string | null) => (v ? v.split(',').filter(Boolean) : []);

/** The filter from the URL (from, to, people, kinds, files, needs). */
export function readFilter(get: (k: string) => string | null): SourceFilter {
  return {
    from: year(get('from')),
    to: year(get('to')),
    people: list(get('people')),
    kinds: list(get('kinds')),
    files: list(get('files')).filter((k): k is FileKey => (FILE_KEYS as string[]).includes(k)),
    needs: list(get('needs')).filter((k): k is NeedKey => (NEED_KEYS as string[]).includes(k)),
  };
}

/** The filter as URL params; null clears a param. */
export function filterParams(f: SourceFilter): Record<string, string | null> {
  const join = (l: string[]) => (l.length ? l.join(',') : null);
  return { from: f.from ? String(f.from) : null, to: f.to ? String(f.to) : null, people: join(f.people), kinds: join(f.kinds), files: join(f.files), needs: join(f.needs) };
}

export const isFiltered = (f: SourceFilter) => !!(f.from || f.to || f.people.length || f.kinds.length || f.files.length || f.needs.length);

/** OR within a group, AND across groups; a period leaves out undated sources. */
export function matches(s: LibrarySource, f: SourceFilter): boolean {
  if ((f.from || f.to) && (s.year === null || s.year < (f.from ?? 0) || s.year > (f.to ?? 9999))) return false;
  if (f.people.length && !s.people.some((p) => f.people.includes(p.person_id))) return false;
  if (f.kinds.length && !f.kinds.includes(s.source_type ?? '')) return false;
  if (f.files.length && !f.files.some((k) => FILES[k].test(s))) return false;
  if (f.needs.length && !f.needs.some((k) => NEEDS[k].test(s))) return false;
  return true;
}

/** "church_record" → "Church record"; plural "Church records". */
export function kindLabel(type: string | null, plural = false): string {
  const t = (type ?? '').replace(/[_-]+/g, ' ').trim().toLowerCase();
  if (!t) return plural ? 'Without a kind' : 'Source';
  const word = !plural || t === 'other' || /s$/.test(t) ? t : /[^aeiou]y$/.test(t) ? `${t.slice(0, -1)}ies` : /(x|ch|sh)$/.test(t) ? `${t}es` : `${t}s`;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export interface Library {
  sources: LibrarySource[];
  byId: Map<string, LibrarySource>;
  collections: LibraryCollection[];
  colById: Map<string, LibraryCollection>;
  /** Collections by parent (null: the top level), by title. */
  kids: Map<string | null, LibraryCollection[]>;
  /** A collection's sources and those of every collection inside it, in date order, each once. */
  subtree: (id: string) => LibrarySource[];
  /** A collection's own source ids. */
  own: (id: string) => string[];
}

export function buildLibrary(lib: SourceLibrary | undefined): Library {
  const sources = lib?.sources ?? [];
  const collections = lib?.collections ?? [];
  const items = lib?.collection_items ?? {};
  const byId = new Map(sources.map((s) => [s.id, s]));
  const colById = new Map(collections.map((c) => [c.id, c]));
  const kids = new Map<string | null, LibraryCollection[]>();
  for (const c of collections) {
    const parent = c.parent_id && colById.has(c.parent_id) ? c.parent_id : null;
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent)!.push(c);
  }
  for (const l of kids.values()) l.sort((a, b) => a.title.localeCompare(b.title));
  const cache = new Map<string, LibrarySource[]>();
  const subtree = (id: string) => {
    const hit = cache.get(id);
    if (hit) return hit;
    const ids = new Set<string>();
    const seen = new Set<string>();
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const s of items[cur] ?? []) ids.add(s);
      for (const k of kids.get(cur) ?? []) stack.push(k.id);
    }
    const out = sources.filter((s) => ids.has(s.id));
    cache.set(id, out);
    return out;
  };
  return { sources, byId, collections, colById, kids, subtree, own: (id) => items[id] ?? [] };
}

const n = (x: number) => x.toLocaleString('en');
export const sourceCount = (x: number) => `${n(x)} ${x === 1 ? 'source' : 'sources'}`;
export const collectionCount = (x: number) => `${n(x)} ${x === 1 ? 'collection' : 'collections'}`;
export const setCount = (x: number) => `${n(x)} ${x === 1 ? 'set' : 'sets'}`;

/** "12 sources", or with a filter on "3 of 12 sources". */
export function countLabel(list: LibrarySource[], f: SourceFilter): string {
  if (!isFiltered(f)) return sourceCount(list.length);
  return `${n(list.filter((s) => matches(s, f)).length)} of ${sourceCount(list.length)}`;
}

/** People, kinds, files and needs in these sources, with counts (most first). */
export function facets(list: LibrarySource[]): { people: Facet[]; kinds: Facet[]; files: Facet[]; needs: Facet[] } {
  const people = new Map<string, Facet>();
  const kinds = new Map<string, Facet>();
  for (const s of list) {
    for (const id of new Set(s.people.map((p) => p.person_id))) {
      const name = s.people.find((p) => p.person_id === id)?.name ?? 'Unknown person';
      const f = people.get(id) ?? { value: id, label: name, count: 0 };
      f.count++;
      people.set(id, f);
    }
    const k = s.source_type ?? '';
    const f = kinds.get(k) ?? { value: k, label: kindLabel(s.source_type, true), count: 0 };
    f.count++;
    kinds.set(k, f);
  }
  const sorted = (m: Map<string, Facet>) => [...m.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return {
    people: sorted(people),
    kinds: sorted(kinds),
    files: FILE_KEYS.map((k) => ({ value: k, label: FILES[k].label, count: list.filter(FILES[k].test).length })),
    needs: NEED_KEYS.map((k) => ({ value: k, label: NEEDS[k].label, count: list.filter(NEEDS[k].test).length })),
  };
}

/** The filters that are on, as removable chips. */
export function activeChips(f: SourceFilter, personName: (id: string) => string): Array<{ key: string; label: string; without: SourceFilter }> {
  const out: Array<{ key: string; label: string; without: SourceFilter }> = [];
  if (f.from || f.to) {
    const label = f.from && f.to ? (f.from === f.to ? String(f.from) : `${f.from}–${f.to}`) : f.from ? `From ${f.from}` : `Until ${f.to}`;
    out.push({ key: 'period', label, without: { ...f, from: null, to: null } });
  }
  for (const id of f.people) out.push({ key: `p:${id}`, label: personName(id), without: { ...f, people: f.people.filter((x) => x !== id) } });
  for (const k of f.kinds) out.push({ key: `k:${k}`, label: kindLabel(k || null, true), without: { ...f, kinds: f.kinds.filter((x) => x !== k) } });
  for (const k of f.files) out.push({ key: `f:${k}`, label: FILES[k].label, without: { ...f, files: f.files.filter((x) => x !== k) } });
  for (const k of f.needs) out.push({ key: `n:${k}`, label: NEEDS[k].label, without: { ...f, needs: f.needs.filter((x) => x !== k) } });
  return out;
}

/** A noun for a source kind in running text: "letter", "letters", "citizenship register". */
function kindWord(type: string, plural: boolean): string {
  return type ? kindLabel(type, plural).toLowerCase() : plural ? 'sources' : 'source';
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * A short line about a set of sources, from their kinds and linked people:
 * "One citizenship register.", "Two letters, Karl Brandt and Maria Hoff.",
 * "Letters and 23 postcards, mostly Maria Hoff and Karl Brandt." "Mostly"
 * only from three sources up; two people at most.
 */
export function about(list: LibrarySource[]): string {
  if (!list.length) return '';
  const tally = new Map<string, number>();
  for (const s of list) tally.set(s.source_type ?? '', (tally.get(s.source_type ?? '') ?? 0) + 1);
  const kinds = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const [k0, k1] = kinds as [[string, number], [string, number] | undefined];
  let what: string;
  if (list.length === 1) what = `One ${kindWord(k0[0], false)}`;
  else if (list.length === 2) what = k1 ? `One ${kindWord(k0[0], false)} and one ${kindWord(k1[0], false)}` : `Two ${kindWord(k0[0], true)}`;
  else what = k1 ? `${cap(kindWord(k0[0], true))} and ${n(k1[1])} ${kindWord(k1[0], k1[1] !== 1)}` : cap(kindWord(k0[0], true));
  const who = new Map<string, { name: string; count: number }>();
  for (const s of list)
    for (const id of new Set(s.people.map((p) => p.person_id))) {
      const name = s.people.find((p) => p.person_id === id)?.name;
      if (!name) continue;
      const w = who.get(id) ?? { name: shortName(name), count: 0 };
      w.count++;
      who.set(id, w);
    }
  const top = [...who.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 2).map((w) => w.name);
  if (!top.length) return `${what}.`;
  return `${what}, ${list.length >= 3 ? 'mostly ' : ''}${top.join(' and ')}.`;
}

const RANGE_IN_TITLE = /^(.*?)[\s,;:–—-]+(\d{4})\s*(?:to|–|—|-)\s*(\d{4})\s*$/;

/** A title that ends in a range (", 1957 to 1963") split into the name and the range ("1957 to 1963"). */
export function splitTitleRange(title: string): { name: string; range: string | null; start: number | null } {
  const m = RANGE_IN_TITLE.exec(title.trim());
  if (!m || !m[1]!.trim()) return { name: title, range: null, start: null };
  return { name: m[1]!.trim(), range: `${m[2]} to ${m[3]}`, start: Number(m[2]) };
}

/** "1898 to 1982", "1917", or null when nothing is dated. */
export function yearRange(list: ReadonlyArray<{ year: number | null }>): string | null {
  return yearSpan(list)?.replace('–', ' to ') ?? null;
}

/** A collection's name and date range for a box or tile: the range from its title if it has one, else from its sources. */
export function titleAndRange(title: string, list: LibrarySource[]): { name: string; range: string | null; start: number | null } {
  const t = splitTitleRange(title);
  if (t.range) return t;
  return { name: title, range: yearRange(list), start: list.find((s) => s.year !== null)?.year ?? null };
}

/** Sub-collections by start year (from the title's range, else the sources), undated last, then by title. */
export function byStartYear(lib: Library, list: LibraryCollection[]): LibraryCollection[] {
  const start = new Map(list.map((c) => [c.id, titleAndRange(c.title, lib.subtree(c.id)).start]));
  return [...list].sort((a, b) => {
    const x = start.get(a.id) ?? null;
    const y = start.get(b.id) ?? null;
    if (x !== y) return x === null ? 1 : y === null ? -1 : x - y;
    return a.title.localeCompare(b.title);
  });
}

/**
 * How many tiles a box shows: up to 6 all of them; more than 6, five and a
 * "Show N more" tile in the sixth slot. Phones show 3 and a button. Expanded,
 * all of them.
 */
export function tileLimit(count: number, expanded: boolean, phone: boolean): { shown: number; more: number } {
  const cap = phone ? 3 : count <= 6 ? count : 5;
  const shown = expanded ? count : Math.min(count, cap);
  return { shown, more: count - shown };
}

/** Sources in date order, grouped by year (undated last, as one group). */
export function yearGroups(list: LibrarySource[]): Array<{ year: number | null; items: LibrarySource[] }> {
  const out: Array<{ year: number | null; items: LibrarySource[] }> = [];
  for (const s of list) {
    const last = out[out.length - 1];
    if (last && last.year === s.year) last.items.push(s);
    else out.push({ year: s.year, items: [s] });
  }
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The day column of the list: "12 Apr", "Apr", or empty for a year alone; "–" when undated. */
export function dayLabel(s: LibrarySource): string {
  if (!s.sort_key) return '–';
  const m = /^\d{4}-(\d{2})(?:-(\d{2}))?$/.exec(s.sort_key);
  if (!m) return '';
  const month = MONTHS[Number(m[1]) - 1] ?? '';
  return m[2] ? `${Number(m[2])} ${month}` : month;
}
