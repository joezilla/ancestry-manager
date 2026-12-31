import type { AlbumNode, LibraryPhoto, PhotoLibrary } from '../../api/photos';
import { childrenOf } from './album-tree';

/**
 * Albums redesign — what the Albums page shows, computed from the photo
 * library (every photo with year, people and place) and the album tree. Pure
 * functions, so the counts on screen and the tests agree.
 */

export type NeedKey = 'date' | 'people' | 'back';
export const NEEDS: Record<NeedKey, { label: string; test: (p: LibraryPhoto) => boolean }> = {
  date: { label: 'No date', test: (p) => p.year === null },
  people: { label: 'Nobody tagged', test: (p) => p.people_count === 0 },
  back: { label: 'Back not transcribed', test: (p) => p.has_back && !p.has_back_text },
};
const NEED_KEYS = Object.keys(NEEDS) as NeedKey[];

export interface PhotoFilter {
  from: number | null;
  to: number | null;
  people: string[];
  places: string[];
  needs: NeedKey[];
}

export const NO_FILTER: PhotoFilter = { from: null, to: null, people: [], places: [], needs: [] };

const year = (v: string | null) => (v && /^\d{4}$/.test(v) ? Number(v) : null);
const list = (v: string | null) => (v ? v.split(',').filter(Boolean) : []);

/** The filter from URL parameters (from, to, people, places, needs). */
export function readFilter(get: (k: string) => string | null): PhotoFilter {
  return {
    from: year(get('from')),
    to: year(get('to')),
    people: list(get('people')),
    places: list(get('places')),
    needs: list(get('needs')).filter((k): k is NeedKey => (NEED_KEYS as string[]).includes(k)),
  };
}

/** URL parameters for a filter; empty parts are left out. */
export function filterParams(f: PhotoFilter): Record<string, string | null> {
  return {
    from: f.from ? String(f.from) : null,
    to: f.to ? String(f.to) : null,
    people: f.people.join(',') || null,
    places: f.places.join(',') || null,
    needs: f.needs.join(',') || null,
  };
}

export const isFiltered = (f: PhotoFilter) => !!(f.from || f.to || f.people.length || f.places.length || f.needs.length);

/** Within a group the choices widen (any of them); across groups they narrow (all groups). */
export function matches(p: LibraryPhoto, f: PhotoFilter): boolean {
  if (f.from || f.to) {
    if (p.year === null) return false;
    if (f.from && p.year < f.from) return false;
    if (f.to && p.year > f.to) return false;
  }
  if (f.people.length && !p.people.some((x) => f.people.includes(x.person_id))) return false;
  if (f.places.length && !(p.place && f.places.includes(p.place.place_ref))) return false;
  if (f.needs.length && !f.needs.some((k) => NEEDS[k].test(p))) return false;
  return true;
}

export interface Library {
  photos: Map<string, LibraryPhoto>;
  all: LibraryPhoto[];
  kids: Map<string | null, AlbumNode[]>;
  /** Photos of an album and every album inside it, its own first, each once, in album order. */
  subtree: (albumId: string) => LibraryPhoto[];
  /** Ids of the photos in this album itself (not the albums inside it). */
  own: (albumId: string) => string[];
}

export function buildLibrary(lib: PhotoLibrary | undefined, albums: AlbumNode[]): Library {
  const photos = new Map((lib?.photos ?? []).map((p) => [p.id, p]));
  const kids = childrenOf(albums);
  const cache = new Map<string, LibraryPhoto[]>();
  const subtree = (albumId: string): LibraryPhoto[] => {
    const hit = cache.get(albumId);
    if (hit) return hit;
    const seen = new Set<string>();
    const out: LibraryPhoto[] = [];
    const walk = (id: string, guard: Set<string>) => {
      if (guard.has(id)) return;
      guard.add(id);
      for (const pid of lib?.album_items[id] ?? []) {
        const p = photos.get(pid);
        if (p && !seen.has(pid)) {
          seen.add(pid);
          out.push(p);
        }
      }
      for (const k of kids.get(id) ?? []) walk(k.album_id, guard);
    };
    walk(albumId, new Set());
    cache.set(albumId, out);
    return out;
  };
  return { photos, all: lib?.photos ?? [], kids, subtree, own: (id) => lib?.album_items[id] ?? [] };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const photoCount = (n: number) => plural(n, 'photo');
export const albumCount = (n: number) => plural(n, 'album');

/** "12 photos", or "3 of 12 photos" while a filter is on. */
export function countLabel(photos: LibraryPhoto[], f: PhotoFilter): string {
  if (!isFiltered(f)) return photoCount(photos.length);
  return `${photos.filter((p) => matches(p, f)).length} of ${photoCount(photos.length)}`;
}

/** "1974–1986" from the photos' years (or one year, or null when none is dated). */
export function yearSpan(photos: ReadonlyArray<{ year: number | null }>): string | null {
  const ys = photos.flatMap((p) => (p.year === null ? [] : [p.year]));
  if (!ys.length) return null;
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

/** Up to three photos for an album card: its cover first, then (filtered) photos in order. */
export function coverPhotos(album: AlbumNode, photos: LibraryPhoto[], f: PhotoFilter): LibraryPhoto[] {
  const pool = isFiltered(f) ? photos.filter((p) => matches(p, f)) : photos;
  const cover = !isFiltered(f) && album.cover_photo_id ? photos.find((p) => p.id === album.cover_photo_id) : undefined;
  const out = cover ? [cover] : [];
  for (const p of pool) {
    if (out.length >= 3) break;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

export interface Decade {
  start: number;
  count: number;
}

/** One bar per decade from the earliest to the latest dated photo (none when nothing is dated). */
export function decades(photos: ReadonlyArray<{ year: number | null }>): Decade[] {
  const ys = photos.flatMap((p) => (p.year === null ? [] : [p.year]));
  if (!ys.length) return [];
  const lo = Math.floor(Math.min(...ys) / 10) * 10;
  const hi = Math.floor(Math.max(...ys) / 10) * 10;
  const out: Decade[] = [];
  for (let d = lo; d <= hi; d += 10) out.push({ start: d, count: 0 });
  for (const y of ys) out[(Math.floor(y / 10) * 10 - lo) / 10]!.count++;
  return out;
}

/**
 * Tapping a decade: with no period yet, pick it; tapping the only picked
 * decade clears the period; otherwise stretch the period to cover it (or
 * pick just it when it is already inside).
 */
export function pickDecade(f: { from: number | null; to: number | null }, d: number): { from: number | null; to: number | null } {
  const end = d + 9;
  if (f.from === d && f.to === end) return { from: null, to: null };
  if (!f.from && !f.to) return { from: d, to: end };
  const lo = f.from ?? d;
  const hi = f.to ?? end;
  if (d >= lo && end <= hi) return { from: d, to: end };
  return { from: Math.min(lo, d), to: Math.max(hi, end) };
}

export interface Facet {
  value: string;
  label: string;
  count: number;
}

/** People and places in these photos, most photos first (ties by name), with counts. */
export function facets(photos: LibraryPhoto[]): { people: Facet[]; places: Facet[]; needs: Facet[] } {
  const people = new Map<string, Facet>();
  const places = new Map<string, Facet>();
  for (const p of photos) {
    for (const x of p.people) {
      const f = people.get(x.person_id) ?? { value: x.person_id, label: x.name ?? 'Unknown person', count: 0 };
      f.count++;
      people.set(x.person_id, f);
    }
    if (p.place) {
      const f = places.get(p.place.place_ref) ?? { value: p.place.place_ref, label: p.place.name ?? 'Unknown place', count: 0 };
      f.count++;
      places.set(p.place.place_ref, f);
    }
  }
  const order = (a: Facet, b: Facet) => b.count - a.count || a.label.localeCompare(b.label);
  return {
    people: [...people.values()].sort(order),
    places: [...places.values()].sort(order),
    needs: NEED_KEYS.map((k) => ({ value: k, label: NEEDS[k].label, count: photos.filter(NEEDS[k].test).length })),
  };
}

/** The chips under the title: one per active filter, each with what removes it. */
export function activeChips(f: PhotoFilter, names: (kind: 'person' | 'place', id: string) => string): Array<{ key: string; label: string; without: PhotoFilter }> {
  const out: Array<{ key: string; label: string; without: PhotoFilter }> = [];
  if (f.from || f.to) {
    const label = f.from && f.to ? (f.from === f.to ? String(f.from) : `${f.from}–${f.to}`) : f.from ? `From ${f.from}` : `Until ${f.to}`;
    out.push({ key: 'period', label, without: { ...f, from: null, to: null } });
  }
  for (const id of f.people) out.push({ key: `p:${id}`, label: names('person', id), without: { ...f, people: f.people.filter((x) => x !== id) } });
  for (const id of f.places) out.push({ key: `l:${id}`, label: names('place', id), without: { ...f, places: f.places.filter((x) => x !== id) } });
  for (const k of f.needs) out.push({ key: `n:${k}`, label: NEEDS[k].label, without: { ...f, needs: f.needs.filter((x) => x !== k) } });
  return out;
}

/** Width over height of a photo's front, for the justified grid (3:2 when unknown). */
export function aspect(p: LibraryPhoto): number {
  const w = p.front.width_px;
  const h = p.front.height_px;
  if (!w || !h) return 1.5;
  return Math.min(Math.max(w / h, 0.4), 3);
}
