import { describe, expect, it } from 'vitest';
import type { LibrarySource, SourceLibrary } from '../../api/collections';
import { withoutTitle } from './SourceReader';
import { about, activeChips, buildLibrary, byStartYear, splitTitleRange, tileLimit, titleAndRange, countLabel, dayLabel, facets, filterParams, kindLabel, matches, NO_FILTER, readFilter, yearGroups } from './source-library';

const src = (id: string, o: Partial<LibrarySource> = {}): LibrarySource => ({ id, title: id, source_type: 'letter', date: null, year: null, sort_key: null, people: [], scan: false, transcribed: false, excerpt: null, ...o });
const anna = { person_id: 'P-ANNA', name: 'Anna Beispiel', role: 'writer' as const };

describe('source library', () => {
  it('reads and writes the filter in the URL, ignoring unknown keys', () => {
    const q = new URLSearchParams('from=1940&to=1959&people=P-ANNA,P-KARL&kinds=letter&files=scan,bogus&needs=text');
    const f = readFilter((k) => q.get(k));
    expect(f).toEqual({ from: 1940, to: 1959, people: ['P-ANNA', 'P-KARL'], kinds: ['letter'], files: ['scan'], needs: ['text'] });
    expect(filterParams(f)).toEqual({ from: '1940', to: '1959', people: 'P-ANNA,P-KARL', kinds: 'letter', files: 'scan', needs: 'text' });
    expect(filterParams(NO_FILTER)).toEqual({ from: null, to: null, people: null, kinds: null, files: null, needs: null });
  });

  it('matches: OR within a group, AND across groups; a period leaves out undated sources', () => {
    const a = src('a', { year: 1945, people: [anna], scan: true });
    const b = src('b', { year: 1950, source_type: 'postcard' });
    const c = src('c');
    const f = { ...NO_FILTER, from: 1940, to: 1959 };
    expect([a, b, c].filter((s) => matches(s, f)).map((s) => s.id)).toEqual(['a', 'b']);
    expect([a, b, c].filter((s) => matches(s, { ...f, kinds: ['letter', 'postcard'], people: ['P-ANNA'] })).map((s) => s.id)).toEqual(['a']);
    expect([a, b, c].filter((s) => matches(s, { ...NO_FILTER, files: ['none'] })).map((s) => s.id)).toEqual(['b', 'c']);
    // Only a source with a file needs a transcript.
    expect([a, b, c].filter((s) => matches(s, { ...NO_FILTER, needs: ['text'] })).map((s) => s.id)).toEqual(['a']);
    expect(countLabel([a, b, c], { ...NO_FILTER, needs: ['date'] })).toBe('1 of 3 sources');
  });

  it('a collection holds its own sources and those of the collections inside it, in date order, once each', () => {
    const lib: SourceLibrary = {
      collections: [
        { id: 'CL-A', parent_id: null, title: 'A', description: '', source_count: 1, sub_collection_count: 1 },
        { id: 'CL-B', parent_id: 'CL-A', title: 'B', description: '', source_count: 2, sub_collection_count: 0 },
      ],
      sources: [src('s1', { year: 1900 }), src('s2', { year: 1910 }), src('s3')],
      collection_items: { 'CL-A': ['s3', 's1'], 'CL-B': ['s1', 's2'] },
    };
    const l = buildLibrary(lib);
    expect(l.subtree('CL-A').map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(l.subtree('CL-B').map((s) => s.id)).toEqual(['s1', 's2']);
    expect(l.own('CL-A')).toEqual(['s3', 's1']);
    expect(l.kids.get(null)!.map((c) => c.id)).toEqual(['CL-A']);
  });

  it('labels: kinds, days, year groups, facets, chips and a line about a set', () => {
    expect(kindLabel('church_record', true)).toBe('Church records');
    expect(kindLabel('directory', true)).toBe('Directories');
    expect(kindLabel('census', true)).toBe('Census');
    expect(kindLabel(null)).toBe('Source');
    expect(dayLabel(src('x', { sort_key: '1923-04-12' }))).toBe('12 Apr');
    expect(dayLabel(src('x', { sort_key: '1923-04' }))).toBe('Apr');
    expect(dayLabel(src('x', { sort_key: '1923' }))).toBe('');
    expect(dayLabel(src('x'))).toBe('–');
    const list = [src('a', { year: 1900, people: [anna] }), src('b', { year: 1900, source_type: 'postcard', people: [anna] }), src('c', { year: 1901 }), src('d')];
    expect(yearGroups(list).map((g) => [g.year, g.items.length])).toEqual([[1900, 2], [1901, 1], [null, 1]]);
    const f = facets(list);
    expect(f.people).toEqual([{ value: 'P-ANNA', label: 'Anna Beispiel', count: 2 }]);
    expect(f.kinds.map((k) => [k.label, k.count])).toEqual([['Letters', 3], ['Postcards', 1]]);
    expect(activeChips({ ...NO_FILTER, from: 1940, people: ['P-ANNA'], kinds: ['postcard'] }, () => 'Anna').map((c) => c.label)).toEqual(['From 1940', 'Anna', 'Postcards']);
  });

  it('a source’s notes leave out a heading that only repeats its title', () => {
    expect(withoutTitle('# Brief 1898\n', 'Brief 1898')).toBe('');
    expect(withoutTitle('# Brief 1898\n\nFound in the attic.', 'Brief 1898')).toBe('Found in the attic.');
    expect(withoutTitle('## Context\nMore', 'Brief 1898')).toBe('## Context\nMore');
  });

  it('describes a set from its kinds and people: one, two, three and more; mixed kinds; nobody linked', () => {
    const alfred = { person_id: 'P-A', name: 'Brandt, KARL Otto Friedrich Wilhelm', role: 'writer' as const };
    const hilde = { person_id: 'P-H', name: 'Hoff, Anna MARIA', role: 'recipient' as const };
    const both = [alfred, hilde];
    expect(about([src('a', { source_type: 'citizenship_register' })])).toBe('One citizenship register.');
    expect(about([src('a', { people: [alfred] })])).toBe('One letter, Karl Brandt.');
    expect(about([src('a', { people: both }), src('b', { people: both })])).toBe('Two letters, Karl Brandt and Maria Hoff.');
    expect(about([src('a'), src('b', { source_type: 'postcard' })])).toBe('One letter and one postcard.');
    const letters = [src('a', { people: both }), src('b', { people: [hilde] }), src('c', { people: both })];
    expect(about(letters)).toBe('Letters, mostly Maria Hoff and Karl Brandt.');
    const cards = Array.from({ length: 23 }, (_, i) => src(`p${i}`, { source_type: 'postcard' }));
    expect(about([...letters, ...Array.from({ length: 30 }, (_, i) => src(`l${i}`)), ...cards])).toBe('Letters and 23 postcards, mostly Maria Hoff and Karl Brandt.');
    expect(about([src('a'), src('b'), src('c')])).toBe('Letters.');
    expect(about([])).toBe('');
  });

  it('dates: a range in the title moves to the line below; else the sources’ range; undated has none', () => {
    expect(splitTitleRange('Düsseldorf and India, 1957 to 1963')).toEqual({ name: 'Düsseldorf and India', range: '1957 to 1963', start: 1957 });
    expect(splitTitleRange('Feldpost 1914–1918')).toEqual({ name: 'Feldpost', range: '1914 to 1918', start: 1914 });
    expect(splitTitleRange('Later letters')).toEqual({ name: 'Later letters', range: null, start: null });
    expect(splitTitleRange('1957 to 1963')).toEqual({ name: '1957 to 1963', range: null, start: null });
    expect(titleAndRange('Later letters', [src('a', { year: 1964 }), src('b', { year: 2010 }), src('c')])).toEqual({ name: 'Later letters', range: '1964 to 2010', start: 1964 });
    expect(titleAndRange('Poems', [src('a', { year: 1932 })]).range).toBe('1932');
    expect(titleAndRange('Undated', [src('a')])).toEqual({ name: 'Undated', range: null, start: null });
  });

  it('sub-collections sort by start year, undated last', () => {
    const lib = buildLibrary({
      collections: [
        { id: 'CL-T', parent_id: null, title: 'Top', description: '', source_count: 0, sub_collection_count: 3 },
        { id: 'CL-U', parent_id: 'CL-T', title: 'Undated', description: '', source_count: 1, sub_collection_count: 0 },
        { id: 'CL-L', parent_id: 'CL-T', title: 'Later letters', description: '', source_count: 1, sub_collection_count: 0 },
        { id: 'CL-W', parent_id: 'CL-T', title: 'War, 1914 to 1945', description: '', source_count: 0, sub_collection_count: 0 },
      ],
      sources: [src('s1', { year: 1964 }), src('s2')],
      collection_items: { 'CL-L': ['s1'], 'CL-U': ['s2'] },
    });
    expect(byStartYear(lib, lib.kids.get('CL-T')!).map((c) => c.id)).toEqual(['CL-W', 'CL-L', 'CL-U']);
  });

  it('tile limit: all up to six, else five and a Show more tile; three on phones', () => {
    expect(tileLimit(0, false, false)).toEqual({ shown: 0, more: 0 });
    expect(tileLimit(5, false, false)).toEqual({ shown: 5, more: 0 });
    expect(tileLimit(6, false, false)).toEqual({ shown: 6, more: 0 });
    expect(tileLimit(7, false, false)).toEqual({ shown: 5, more: 2 });
    expect(tileLimit(24, false, false)).toEqual({ shown: 5, more: 19 });
    expect(tileLimit(24, true, false)).toEqual({ shown: 24, more: 0 });
    expect(tileLimit(2, false, true)).toEqual({ shown: 2, more: 0 });
    expect(tileLimit(7, false, true)).toEqual({ shown: 3, more: 4 });
    expect(tileLimit(24, true, true)).toEqual({ shown: 24, more: 0 });
  });
});
