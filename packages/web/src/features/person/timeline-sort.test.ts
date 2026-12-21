import { describe, expect, it } from 'vitest';
import { compareFacts, dateSortKey, factSortKey } from './timeline-sort';

describe('timeline date order', () => {
  it('reads the formats in the archive', () => {
    expect(dateSortKey('22 Jul 1943')).toBe(19430722);
    expect(dateSortKey('Feb 1973')).toBe(19730200);
    expect(dateSortKey('1946')).toBe(19460000);
    expect(dateSortKey('1943-07-22')).toBe(19430722);
    expect(dateSortKey('22.07.1943')).toBe(19430722);
    expect(dateSortKey('25 Mai 1909')).toBe(19090525);
    expect(dateSortKey('abt. 1925')).toBe(19250000);
    expect(dateSortKey('nonsense')).toBeNull();
  });
  it('a range sorts by its start', () => {
    expect(dateSortKey('Jul 1943 - Apr 1944')).toBe(19430700);
    expect(dateSortKey('1964 - 27 Oct 1970')).toBe(19640000);
    expect(dateSortKey('20 Apr 1945 - 30 Apr 1945')).toBe(19450420);
  });
  it('reads structured values', () => {
    expect(factSortKey({ date: 'Oct 1983 - 1984' })).toBe(19831000);
    expect(factSortKey({ precision: 'between', from: '1957', to: '1964', surety: 'low' })).toBe(19570000);
    expect(factSortKey({ place_text: 'Danzig' })).toBeNull();
  });
});

describe('compareFacts', () => {
  it('compares at the coarser precision; a birth comes first on a tie', () => {
    expect(compareFacts({ sortKey: 19430700, fact: 'residence' }, { sortKey: 19430722, fact: 'birth' })).toBeGreaterThan(0);
    expect(compareFacts({ sortKey: 19430722, fact: 'birth' }, { sortKey: 19431206, fact: 'baptism' })).toBeLessThan(0);
    expect(compareFacts({ sortKey: 19460000, fact: 'residence' }, { sortKey: 19460100, fact: 'residence' })).toBe(0);
    expect(compareFacts({ sortKey: 20080731, fact: 'death' }, { sortKey: 20080700, fact: 'residence' })).toBeGreaterThan(0);
  });
});
