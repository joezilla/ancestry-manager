import { describe, expect, it } from 'vitest';
import type { EntityChange } from '../api/diff';
import { changedEmpty, changedMeta, changedTitle, deletedFront, deletedHeading, deletedYear, libraryChanges, libraryCount, stillOnMain } from './changed-view';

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
    expect(deletedYear(change([{ path: '/document_date', before: { value: '1856-02-03', precision: 'day' }, after: null }]))).toBe(1856);
    expect(deletedYear(change([{ path: '/document_date', before: '1912', after: null }]))).toBe(1912);
    expect(deletedYear(change([{ path: '/title', before: 'Letter', after: null }]))).toBeNull();
    expect(deletedFront(change([{ path: '/front', before: { attachment_id: 'AT-9', sha256: 'x' }, after: null }]))).toBe('AT-9');
    expect(deletedFront(change([{ path: '/front', before: 'weird', after: null }]))).toBeNull();
  });
});
