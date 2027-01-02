import { describe, expect, it } from 'vitest';
import type { EntityChange } from '../api/diff';
import { changedEmpty, changedFailed, changedMeta, changedNotListed, changedTitle, deletedFront, deletedHeading, deletedMatches, deletedYear, goneFromMainToo, libraryChanges, libraryCount, stillOnMain } from './changed-view';

const change = (fields: EntityChange['fields']): EntityChange => ({ id: 'S-1', type: 'source', name: 'Letter', change: 'deleted', fields });

describe('the Changed view’s words', () => {
  it('follow the branch kind', () => {
    expect(changedTitle('on this branch')).toBe('Changed on this branch');
    expect(changedTitle('on this hypothesis')).toBe('Changed on this hypothesis');
    expect(changedTitle('in your workspace')).toBe('Changed in your workspace');
    expect(deletedHeading('in this workspace')).toBe('Deleted in this workspace');
    expect(changedEmpty('on this branch', 'source')).toBe('This branch hasn’t changed any sources.');
    expect(changedEmpty('on this hypothesis', 'photo')).toBe('This hypothesis hasn’t changed any photos.');
    expect(changedEmpty('in your workspace', 'photo')).toBe('Your workspace hasn’t changed any photos.');
    expect(changedEmpty('in this workspace', 'source')).toBe('This workspace hasn’t changed any sources.');
    expect(stillOnMain('on this branch')).toBe('Still on main until the branch is merged');
    expect(stillOnMain('on this hypothesis')).toBe('Still on main until the hypothesis is promoted');
    expect(stillOnMain('in your workspace')).toBe('Still on main until the workspace is merged');
  });

  it('count one library from the status map, by kind', () => {
    const c = libraryChanges({ 'S-1': 'added', 'S-2': 'modified', 'S-3': 'deleted', 'S-4': 'added', 'PH-1': 'added', 'P-1': 'deleted' }, 'source');
    expect(c).toEqual({ added: ['S-1', 'S-4'], modified: ['S-2'], deleted: ['S-3'], total: 4 });
    expect(changedMeta(c, 'source')).toBe('4 sources · 2 new · 1 changed · 1 deleted');
    const p = libraryChanges({ 'PH-1': 'added', 'S-1': 'added' }, 'photo');
    expect(changedMeta(p, 'photo')).toBe('1 photo · 1 new');
    expect(libraryCount(0, 'photo')).toBe('0 photos');
    expect(libraryCount(1340, 'source')).toBe('1,340 sources');
  });

  it('read a deleted record’s old year and front image from its change', () => {
    expect(deletedYear(change([{ path: '/document_date', before: { value: '1856-02-03', precision: 'exact', surety: 'high' }, after: null }]))).toBe(1856);
    expect(deletedYear(change([{ path: '/document_date', before: '1912', after: null }]))).toBe(1912);
    // A range is listed by its start, whatever the key order; a surety number is never a year.
    expect(deletedYear(change([{ path: '/document_date', before: { to: '1860', surety: 1999, from: '1850', precision: 'between' }, after: null }]))).toBe(1850);
    expect(deletedYear(change([{ path: '/document_date', before: { precision: 'circa', value: '1870-05', surety: 'low' }, after: null }]))).toBe(1870);
    // No document date: its publication date, as the library does.
    expect(deletedYear(change([{ path: '/date_published', before: { precision: 'exact', value: '1901-01-01', surety: 'high' }, after: null }]))).toBe(1901);
    expect(deletedYear(change([{ path: '/document_date', before: '18560203', after: null }]))).toBeNull();
    expect(deletedYear(change([{ path: '/title', before: 'Letter', after: null }]))).toBeNull();
    expect(deletedFront(change([{ path: '/front', before: { attachment_id: 'AT-9', sha256: 'x' }, after: null }]))).toBe('AT-9');
    expect(deletedFront(change([{ path: '/front', before: 'weird', after: null }]))).toBeNull();
  });

  it('say when the map failed, when records aren’t listed yet, and when main deleted a record too', () => {
    expect(changedFailed('on this branch')).toBe('This branch’s changes couldn’t be loaded.');
    expect(changedFailed('in your workspace')).toBe('Your workspace’s changes couldn’t be loaded.');
    expect(changedNotListed(1, 'source')).toBe('1 new or changed source isn’t listed yet.');
    expect(changedNotListed(3, 'photo')).toBe('3 new or changed photos aren’t listed yet.');
    expect(goneFromMainToo('on this hypothesis')).toBe('Main no longer has it either. This is how it was when this hypothesis started.');
    const c = libraryChanges({ 'S-1': 'added', 'S-2': 'deleted' }, 'source');
    expect(changedMeta(c, 'source', { added: 0, modified: 0, deleted: 1 })).toBe('1 of 2 sources · 1 deleted');
  });

  it('judge a deleted record against the filter by its old fields', () => {
    const c: EntityChange = { id: 'S-1', type: 'source', name: 'Letter', change: 'deleted', fields: [
      { path: '/document_date', before: { precision: 'exact', value: '1856-02-03', surety: 'high' }, after: null },
      { path: '/source_type', before: 'letter', after: null },
      { path: '/people', before: [{ person_id: 'P-1', role: 'writer' }], after: null },
    ] };
    const none = { from: null, to: null, people: [] };
    expect(deletedMatches(c, none)).toBe(true);
    expect(deletedMatches(c, { ...none, from: 1850, to: 1860 })).toBe(true);
    expect(deletedMatches(c, { ...none, from: 1900 })).toBe(false);
    expect(deletedMatches(c, { ...none, people: ['P-1'] })).toBe(true);
    expect(deletedMatches(c, { ...none, people: ['P-2'] })).toBe(false);
    expect(deletedMatches(c, { ...none, kinds: ['church_record'] })).toBe(false);
    expect(deletedMatches(c, { ...none, unanswerable: true })).toBe(false);
    const photo: EntityChange = { id: 'PH-1', type: 'photo', name: 'Harbour', change: 'deleted', fields: [{ path: '/place_ref', before: 'PL-1', after: null }] };
    expect(deletedMatches(photo, { ...none, places: ['PL-1'] })).toBe(true);
    expect(deletedMatches(photo, { ...none, places: ['PL-2'] })).toBe(false);
  });
});
