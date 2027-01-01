import { describe, expect, it } from 'vitest';
import type { MergePlanEntry } from '../../api/branches';
import { buildMergeRequest, canEditConflict, conflictLabel, editedResolution, openConflicts, orderEntries, summaryByType, typePlural } from './branch-review';

/** Story 29.7 — the branch review item's pure logic (invented names only). */
const entry = (id: string, over: Partial<MergePlanEntry> = {}): MergePlanEntry => ({
  id,
  type: 'person',
  name: null,
  change: 'modified',
  main_changed: false,
  branch_changed: true,
  conflicts: [],
  merged: null,
  ...over,
});
const conflict = (path: string, main: unknown = 'a', branch: unknown = 'b', base: unknown = 'o') => ({ path, base, main, branch });

describe('branch review logic', () => {
  it('orders conflicts first, then deleted, changed, added, by name', () => {
    const list = orderEntries([
      entry('P-1', { name: 'Zora', change: 'added' }),
      entry('P-2', { name: 'Anna', change: 'added' }),
      entry('P-3', { name: 'Emil', change: 'deleted' }),
      entry('P-4', { name: 'Ole', change: 'modified', conflicts: [conflict('/display_name')] }),
      entry('P-5', { name: 'Ida', change: 'modified' }),
    ]);
    expect(list.map((e) => e.id)).toEqual(['P-4', 'P-3', 'P-5', 'P-2', 'P-1']);
  });

  it('sums up by type in plain words', () => {
    const s = summaryByType([
      entry('S-1', { type: 'source', change: 'added' }),
      entry('P-1', { change: 'added' }),
      entry('P-2', { change: 'added' }),
      entry('P-3', { change: 'modified' }),
      entry('P-4', { change: 'deleted' }),
    ]);
    expect(s).toEqual([
      { type: 'person', label: 'People', total: 4, text: '2 added, 1 changed, 1 deleted' },
      { type: 'source', label: 'Sources', total: 1, text: '1 added' },
    ]);
    expect(typePlural('widget_thing')).toBe('Widget things');
  });

  it('labels conflict paths and offers Edit only for text', () => {
    expect(conflictLabel('body')).toBe('Notes');
    expect(conflictLabel('entity')).toBe('The whole record');
    expect(conflictLabel('file:translations/AT-01/de.md')).toBe('Translation (de)');
    expect(conflictLabel('/display_name')).toBe('display_name');
    expect(canEditConflict(conflict('/display_name'))).toBe(true);
    expect(canEditConflict(conflict('/display_name', null, 'b', undefined))).toBe(true);
    expect(canEditConflict(conflict('body', 'x', 'y'))).toBe(true);
    expect(canEditConflict(conflict('file:translations/AT-01/de.md'))).toBe(true);
    expect(canEditConflict(conflict('entity'))).toBe(false);
    expect(canEditConflict(conflict('/tags', ['a'], ['b'], []))).toBe(false);
    expect(canEditConflict(conflict('/birth_year', 1890, 1891, 1889))).toBe(false);
    // review 29.7 — a reference to a record is chosen, never typed
    expect(canEditConflict(conflict('/mother', 'P-01AAAAAAAAAAAAAAAAAAAAAA01', 'P-01AAAAAAAAAAAAAAAAAAAAAA02', null))).toBe(false);
  });

  it('turns an edit into a value; an empty field is removed, empty notes stay empty', () => {
    expect(editedResolution(conflict('/display_name'), 'Anna Keller')).toEqual({ value: 'Anna Keller' });
    expect(editedResolution(conflict('/display_name'), '')).toEqual({ value: null });
    expect(editedResolution(conflict('body'), '')).toEqual({ value: '' });
    // review 29.7 — only blanks count as empty
    expect(editedResolution(conflict('/display_name'), '   ')).toEqual({ value: null });
    expect(editedResolution(conflict('file:translations/AT-01/de.md'), ' \n ')).toEqual({ value: null });
  });

  it('builds the merge: explicit decisions, resolutions for approvals only, all for the rest', () => {
    const c = entry('P-1', { conflicts: [conflict('/display_name'), conflict('/nickname')] });
    const plan = { entries: [c, entry('P-2'), entry('P-3'), entry('P-4', { conflicts: [conflict('/sex')] })] };
    const res = { 'P-1': { '/display_name': 'branch' as const, '/nickname': { value: 'Anni' }, '/stray': 'main' as const }, 'P-4': { '/sex': 'main' as const } };
    expect(openConflicts(c, res)).toEqual([]);
    const r = buildMergeRequest(plan, { 'P-1': { decision: 'approve' }, 'P-3': { decision: 'reject', reasoning: 'No source' }, 'P-4': { decision: 'reject' } }, res);
    expect(r.decisions).toEqual([
      { id: 'P-1', decision: 'approve', resolutions: { '/display_name': 'branch', '/nickname': { value: 'Anni' } } },
      { id: 'P-3', decision: 'reject', reasoning: 'No source' },
      { id: 'P-4', decision: 'reject' },
    ]);
    expect(r).toMatchObject({ all: true, approved: 1, rejected: 2, implicit: 1, blocking: [], unresolved: [] });
    expect(r.implicitEntries.map((e) => e.id)).toEqual(['P-2']);
  });

  it('review 29.7: names the records all approves, deletions first', () => {
    const r = buildMergeRequest({ entries: [entry('P-1', { name: 'Ida', change: 'added' }), entry('P-2', { name: 'Ole', change: 'deleted' }), entry('P-3', { name: 'Emil' })] }, { 'P-3': { decision: 'approve' } }, {});
    expect(r.implicitEntries.map((e) => e.id)).toEqual(['P-2', 'P-1']);
  });

  it('names what blocks a merge: undecided conflicts and approvals with open conflicts', () => {
    const a = entry('P-1', { conflicts: [conflict('/display_name')] });
    const b = entry('P-2', { conflicts: [conflict('/display_name')] });
    const r = buildMergeRequest({ entries: [a, b, entry('P-3')] }, { 'P-2': { decision: 'approve' } }, {});
    expect(r.blocking.map((e) => e.id)).toEqual(['P-1']);
    expect(r.unresolved.map((e) => e.id)).toEqual(['P-2']);
    expect(r.all).toBe(true);
    const none = buildMergeRequest({ entries: [entry('P-3')] }, { 'P-3': { decision: 'approve' } }, {});
    expect(none.all).toBe(false);
  });
});
