import { describe, expect, it } from 'vitest';
import type { AlbumNode, LibraryPhoto } from '../../api/photos';
import { activeChips, buildLibrary, countLabel, coverPhotos, decades, facets, filterParams, matches, NO_FILTER, pickDecade, readFilter, yearSpan } from './library';

const photo = (id: string, year: number | null, people: string[] = [], place?: string): LibraryPhoto => ({
  id,
  title: null,
  display_name: id,
  date: year ? String(year) : null,
  front: { attachment_id: `AT-${id}` },
  has_back: false,
  has_back_text: false,
  people_count: people.length,
  year,
  people: people.map((p) => ({ person_id: p, name: p.replace('P-', '') })),
  place: place ? { place_ref: place, name: place.replace('PL-', '') } : null,
});
const album = (album_id: string, parent_id: string | null, cover_photo_id: string | null = null): AlbumNode => ({ album_id, parent_id, title: album_id, cover_photo_id, kind: 'family-history', photo_count: 0 });

describe('photo library logic', () => {
  const ps = [photo('A', 1921, ['P-KARL'], 'PL-KOELN'), photo('B', 1935, ['P-KARL', 'P-ELISE']), photo('C', null), photo('D', 1978, [], 'PL-KOELN')];

  it('reads and writes the filter in the URL, leaving out empty parts and unknown needs', () => {
    const f = readFilter((k) => ({ from: '1920', to: 'x', people: 'P-KARL,P-ELISE', needs: 'date,bogus' })[k] ?? null);
    expect(f).toEqual({ from: 1920, to: null, people: ['P-KARL', 'P-ELISE'], places: [], needs: ['date'] });
    expect(filterParams(f)).toEqual({ from: '1920', to: null, people: 'P-KARL,P-ELISE', places: null, needs: 'date' });
  });

  it('within a group any choice matches; across groups all must', () => {
    expect(ps.filter((p) => matches(p, { ...NO_FILTER, people: ['P-ELISE', 'P-KARL'] })).map((p) => p.id)).toEqual(['A', 'B']);
    expect(ps.filter((p) => matches(p, { ...NO_FILTER, people: ['P-KARL'], places: ['PL-KOELN'] })).map((p) => p.id)).toEqual(['A']);
    expect(ps.filter((p) => matches(p, { ...NO_FILTER, from: 1930 })).map((p) => p.id)).toEqual(['B', 'D']);
    expect(ps.filter((p) => matches(p, { ...NO_FILTER, needs: ['date'] })).map((p) => p.id)).toEqual(['C']);
    expect(countLabel(ps, { ...NO_FILTER, needs: ['people'] })).toBe('2 of 4 photos');
  });

  it('decades span the dated photos; tapping stretches, picks inside, or clears', () => {
    expect(decades(ps).map((d) => [d.start, d.count])).toEqual([[1920, 1], [1930, 1], [1940, 0], [1950, 0], [1960, 0], [1970, 1]]);
    expect(pickDecade(NO_FILTER, 1920)).toEqual({ from: 1920, to: 1929 });
    expect(pickDecade({ ...NO_FILTER, from: 1920, to: 1929 }, 1920)).toEqual({ from: null, to: null });
    expect(pickDecade({ ...NO_FILTER, from: 1920, to: 1929 }, 1940)).toEqual({ from: 1920, to: 1949 });
    expect(pickDecade({ ...NO_FILTER, from: 1920, to: 1949 }, 1930)).toEqual({ from: 1930, to: 1939 });
  });

  it('facets count people and places, most photos first', () => {
    const f = facets(ps);
    expect(f.people.map((x) => [x.label, x.count])).toEqual([['KARL', 2], ['ELISE', 1]]);
    expect(f.places).toEqual([{ value: 'PL-KOELN', label: 'KOELN', count: 2 }]);
    expect(f.needs.find((n) => n.value === 'date')!.count).toBe(1);
  });

  it('an album holds its own photos and those of the albums inside it, once each; cards lead with the cover', () => {
    const albums = [album('AL-TOP', null, 'B'), album('AL-SUB', 'AL-TOP')];
    const lib = buildLibrary({ photos: ps, album_items: { 'AL-TOP': ['A', 'B'], 'AL-SUB': ['B', 'D'] } }, albums);
    expect(lib.subtree('AL-TOP').map((p) => p.id)).toEqual(['A', 'B', 'D']);
    expect(lib.own('AL-SUB')).toEqual(['B', 'D']);
    expect(coverPhotos(albums[0]!, lib.subtree('AL-TOP'), NO_FILTER).map((p) => p.id)).toEqual(['B', 'A', 'D']);
    expect(yearSpan(lib.subtree('AL-TOP'))).toBe('1921–1978');
  });

  it('chips name each active filter and say how to remove it', () => {
    const f = { ...NO_FILTER, from: 1920, to: 1939, people: ['P-KARL'], needs: ['date' as const] };
    const chips = activeChips(f, (_k, id) => id.slice(2));
    expect(chips.map((c) => c.label)).toEqual(['1920–1939', 'KARL', 'No date']);
    expect(chips[1]!.without.people).toEqual([]);
  });
});
