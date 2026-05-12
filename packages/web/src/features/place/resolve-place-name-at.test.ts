import { describe, expect, it } from 'vitest';
import { resolvePlaceNameAt } from './resolve-place-name-at';
import type { PlaceFrontmatter, PlaceNameEntry } from '../person/types';

function placeWithNames(names: PlaceNameEntry[]): Pick<PlaceFrontmatter, 'display_name' | 'names'> {
  return { display_name: 'CanonicalName', names };
}

describe('resolvePlaceNameAt (Story 5.1)', () => {
  it('falls back to display_name when names[] is empty', () => {
    expect(resolvePlaceNameAt({ display_name: 'Cologne', names: [] }, '1850-01-15')).toBe('Cologne');
  });

  it('falls back to display_name when names[] is undefined', () => {
    expect(resolvePlaceNameAt({ display_name: 'Cologne' }, '1850-01-15')).toBe('Cologne');
  });

  it('matches a single open-ended entry against any date', () => {
    const p = placeWithNames([{ name: 'OnlyName' }]);
    expect(resolvePlaceNameAt(p, '1850-01-15')).toBe('OnlyName');
    expect(resolvePlaceNameAt(p, '2025-12-31')).toBe('OnlyName');
  });

  it('Königsberg → Kaliningrad transition on 1946-04-09 (Exact bound)', () => {
    const p = placeWithNames([
      {
        name: 'Königsberg',
        to: { precision: 'exact', value: '1946-04-09', surety: 'high' },
      },
      {
        name: 'Kaliningrad',
        from: { precision: 'exact', value: '1946-04-09', surety: 'high' },
      },
    ]);
    expect(resolvePlaceNameAt(p, '1850-01-15')).toBe('Königsberg');
    expect(resolvePlaceNameAt(p, '1946-04-08')).toBe('Königsberg');
    // Boundary date matches the FIRST entry (it ends inclusively at that date)
    // — the second entry also starts there. First-match-wins semantics.
    expect(resolvePlaceNameAt(p, '1946-04-09')).toBe('Königsberg');
    expect(resolvePlaceNameAt(p, '1946-04-10')).toBe('Kaliningrad');
    expect(resolvePlaceNameAt(p, '2025-01-01')).toBe('Kaliningrad');
  });

  it('handles year-only Exact bounds via padding semantics', () => {
    const p = placeWithNames([
      // YYYY-only "1946" pads to 1946-12-31 for end and 1946-01-01 for start.
      { name: 'A', to: { precision: 'circa', value: '1946', surety: 'high' } },
      { name: 'B', from: { precision: 'circa', value: '1946', surety: 'high' } },
    ]);
    expect(resolvePlaceNameAt(p, '1850')).toBe('A');
    expect(resolvePlaceNameAt(p, '1946-06')).toBe('A'); // within A's "to: end of 1946"
    expect(resolvePlaceNameAt(p, '1947')).toBe('B');
  });

  it('handles a gap between entries (falls back to display_name)', () => {
    const p = placeWithNames([
      { name: 'A', to: { precision: 'exact', value: '1900-01-01', surety: 'high' } },
      { name: 'B', from: { precision: 'exact', value: '1950-01-01', surety: 'high' } },
    ]);
    expect(resolvePlaceNameAt(p, '1925-06-15')).toBe('CanonicalName');
  });

  it('returns display_name when the date is before the first entry and after the last', () => {
    const p = placeWithNames([
      {
        name: 'Only',
        from: { precision: 'exact', value: '1900-01-01', surety: 'high' },
        to: { precision: 'exact', value: '1950-01-01', surety: 'high' },
      },
    ]);
    expect(resolvePlaceNameAt(p, '1850-01-15')).toBe('CanonicalName');
    expect(resolvePlaceNameAt(p, '2000-01-15')).toBe('CanonicalName');
    expect(resolvePlaceNameAt(p, '1925-06-15')).toBe('Only');
  });

  it('Between DateValue uses from as start anchor and to as end anchor', () => {
    const p = placeWithNames([
      {
        name: 'OldName',
        // Active between 1500 and 1700.
        from: { precision: 'between', from: '1500', to: '1510', surety: 'medium' },
        to: { precision: 'between', from: '1700', to: '1710', surety: 'medium' },
      },
    ]);
    expect(resolvePlaceNameAt(p, '1400')).toBe('CanonicalName'); // before earliest-from
    expect(resolvePlaceNameAt(p, '1505')).toBe('OldName'); // inside from-window
    expect(resolvePlaceNameAt(p, '1600')).toBe('OldName'); // mid-active
    expect(resolvePlaceNameAt(p, '1705')).toBe('OldName'); // inside to-window (latest-end)
    expect(resolvePlaceNameAt(p, '1800')).toBe('CanonicalName'); // after latest-to
  });

  it('Circa bounds widen the window per padding semantics', () => {
    const p = placeWithNames([
      // Active until "circa 1946" → pads to 1946-12-31 for end.
      { name: 'Königsberg', to: { precision: 'circa', value: '1946', surety: 'low' } },
    ]);
    expect(resolvePlaceNameAt(p, '1946-12-30')).toBe('Königsberg');
    expect(resolvePlaceNameAt(p, '1947-01-01')).toBe('CanonicalName');
  });

  it('returns first match when multiple entries overlap (coexisting names like German + Polish)', () => {
    const p = placeWithNames([
      {
        name: 'Stettin',
        language: 'de',
      },
      {
        name: 'Szczecin',
        language: 'pl',
      },
    ]);
    // Both are open-ended; first wins per document order.
    expect(resolvePlaceNameAt(p, '1850-01-15')).toBe('Stettin');
  });
});
