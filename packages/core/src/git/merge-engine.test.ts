import { describe, expect, it } from 'vitest';
import { canonicalMemberKey, merge3, mergeFile, sameDoc, type MergeConflict, type MergeDoc } from './merge-engine.js';

/** Story 29.6 — the three-way merge of one record (spec §9.2). Invented names only. */
const base: MergeDoc = {
  fm: {
    id: 'P-01AAAAAAAAAAAAAAAAAAAAAA01',
    type: 'person',
    display_name: 'Anna Keller',
    sex: 'female',
    updated: '2026-01-01T00:00:00Z',
    updated_by: { kind: 'human' },
    tags: ['a', 'b'],
    conclusions: [
      { id: 'CO-01AAAAAAAAAAAAAAAAAAAAAA01', fact: 'born', value: '1890', attachment_ids: ['AT-01AAAAAAAAAAAAAAAAAAAAAA01'] },
      { id: 'CO-01AAAAAAAAAAAAAAAAAAAAAA02', fact: 'died', value: '1950' },
    ],
    relations: [{ kind: 'parent', other_id: 'P-01AAAAAAAAAAAAAAAAAAAAAA02', surety: 'probable' }],
  },
  body: '\nA note.\n',
};

const edit = (d: MergeDoc, f: (fm: Record<string, unknown>) => void, body?: string): MergeDoc => {
  const fm = structuredClone(d.fm);
  f(fm);
  return { fm, body: body ?? d.body };
};
const conclusions = (fm: Record<string, unknown>) => fm.conclusions as Record<string, unknown>[];
const into = { ours: 'main' as const };

describe('merge3 (spec §9.2)', () => {
  it('takes a field changed on the branch only', () => {
    const branch = edit(base, (fm) => (fm.display_name = 'Anna Maria Keller'));
    const r = merge3('person', base, base, branch, into);
    expect(r.conflicts).toEqual([]);
    expect(r.result!.fm.display_name).toBe('Anna Maria Keller');
  });

  it('keeps a field changed on main only', () => {
    const main = edit(base, (fm) => (fm.sex = 'unknown'));
    const r = merge3('person', base, main, base, into);
    expect(r.result!.fm.sex).toBe('unknown');
  });

  it('merges neighbouring fields changed on each side without a conflict', () => {
    const main = edit(base, (fm) => (fm.sex = 'unknown'));
    const branch = edit(base, (fm) => (fm.display_name = 'Anna M. Keller'));
    const r = merge3('person', base, main, branch, into);
    expect(r.conflicts).toEqual([]);
    expect(r.result!.fm).toMatchObject({ sex: 'unknown', display_name: 'Anna M. Keller' });
  });

  it('takes an equal change on both sides', () => {
    const main = edit(base, (fm) => (fm.display_name = 'Anna K.'));
    const branch = edit(base, (fm) => (fm.display_name = 'Anna K.'));
    const r = merge3('person', base, main, branch, into);
    expect(r.conflicts).toEqual([]);
    expect(r.result!.fm.display_name).toBe('Anna K.');
  });

  it('reports a conflict for a field changed differently on both sides, labelled main and branch', () => {
    const main = edit(base, (fm) => (conclusions(fm)[0]!.value = '1891'));
    const branch = edit(base, (fm) => (conclusions(fm)[0]!.value = '1889'));
    const r = merge3('person', base, main, branch, into);
    expect(r.conflicts).toEqual<MergeConflict[]>([{ path: '/conclusions/CO-01AAAAAAAAAAAAAAAAAAAAAA01/value', base: '1890', main: '1891', branch: '1889' }]);
    // unresolved: main's value stays
    expect(conclusions(r.result!.fm)[0]!.value).toBe('1891');
  });

  it('resolves conflicts with main, branch or a value', () => {
    const main = edit(base, (fm) => ((fm.display_name = 'A'), (fm.sex = 'male')));
    const branch = edit(base, (fm) => ((fm.display_name = 'B'), (fm.sex = 'other')));
    const r = merge3('person', base, main, branch, { ours: 'main', resolutions: { '/display_name': 'branch', '/sex': { value: 'unknown' } } });
    expect(r.conflicts).toEqual([]);
    expect(r.result!.fm).toMatchObject({ display_name: 'B', sex: 'unknown' });
    expect([...r.used].sort()).toEqual(['/display_name', '/sex']);
    const kept = merge3('person', base, main, branch, { ours: 'main', resolutions: { '/display_name': 'main', '/sex': { value: null } } });
    expect(kept.result!.fm.display_name).toBe('A');
    expect('sex' in kept.result!.fm).toBe(false);
  });

  it('labels stay main/branch when updating a branch from main (ours = branch)', () => {
    const main = edit(base, (fm) => (fm.display_name = 'M'));
    const branch = edit(base, (fm) => (fm.display_name = 'B'));
    const r = merge3('person', base, branch, main, { ours: 'branch' });
    expect(r.conflicts[0]).toMatchObject({ main: 'M', branch: 'B' });
    const res = merge3('person', base, branch, main, { ours: 'branch', resolutions: { '/display_name': 'main' } });
    expect(res.result!.fm.display_name).toBe('M');
  });

  it('merges keyed array items: new conclusions from both sides, an item deleted vs changed conflicts', () => {
    const main = edit(base, (fm) => conclusions(fm).push({ id: 'CO-01AAAAAAAAAAAAAAAAAAAAAA03', fact: 'married', value: '1910' }));
    const branch = edit(base, (fm) => conclusions(fm).push({ id: 'CO-01AAAAAAAAAAAAAAAAAAAAAA04', fact: 'baptized', value: '1890' }));
    const r = merge3('person', base, main, branch, into);
    expect(r.conflicts).toEqual([]);
    expect(conclusions(r.result!.fm).map((c) => c.id)).toEqual([
      'CO-01AAAAAAAAAAAAAAAAAAAAAA01',
      'CO-01AAAAAAAAAAAAAAAAAAAAAA02',
      'CO-01AAAAAAAAAAAAAAAAAAAAAA03',
      'CO-01AAAAAAAAAAAAAAAAAAAAAA04',
    ]);

    const mainDel = edit(base, (fm) => (fm.conclusions = conclusions(fm).slice(1)));
    const branchChg = edit(base, (fm) => (conclusions(fm)[0]!.value = '1892'));
    const c = merge3('person', base, mainDel, branchChg, into);
    expect(c.conflicts.map((x) => x.path)).toEqual(['/conclusions/CO-01AAAAAAAAAAAAAAAAAAAAAA01']);
  });

  it('matches relations by kind:other_id', () => {
    const main = edit(base, (fm) => ((fm.relations as Record<string, unknown>[])[0]!.surety = 'certain'));
    const branch = edit(base, (fm) => ((fm.relations as Record<string, unknown>[])[0]!.surety = 'possible'));
    const r = merge3('person', base, main, branch, into);
    expect(r.conflicts.map((x) => x.path)).toEqual(['/relations/parent:P-01AAAAAAAAAAAAAAAAAAAAAA02/surety']);
  });

  it('merges sets (uniqueItems) from both sides without a conflict', () => {
    const main = edit(base, (fm) => (conclusions(fm)[0]!.attachment_ids = ['AT-01AAAAAAAAAAAAAAAAAAAAAA01', 'AT-01AAAAAAAAAAAAAAAAAAAAAA02']));
    const branch = edit(base, (fm) => (conclusions(fm)[0]!.attachment_ids = ['AT-01AAAAAAAAAAAAAAAAAAAAAA03']));
    const r = merge3('person', base, main, branch, into);
    expect(r.conflicts).toEqual([]);
    expect(conclusions(r.result!.fm)[0]!.attachment_ids).toEqual(['AT-01AAAAAAAAAAAAAAAAAAAAAA02', 'AT-01AAAAAAAAAAAAAAAAAAAAAA03']);
  });

  it('conflicts on positional arrays changed differently on both sides, as a whole', () => {
    const main = edit(base, (fm) => (fm.tags = ['a', 'b', 'c']));
    const branch = edit(base, (fm) => (fm.tags = ['x']));
    const r = merge3('person', base, main, branch, into);
    expect(r.conflicts).toEqual([{ path: '/tags', base: ['a', 'b'], main: ['a', 'b', 'c'], branch: ['x'] }]);
  });

  it('merges album items as an ordered set; a different reorder on both sides conflicts', () => {
    const album = (items: string[]): MergeDoc => ({ fm: { id: 'AL-01AAAAAAAAAAAAAAAAAAAAAA01', type: 'album', title: 'Summer', items }, body: '' });
    const P = (n: number) => `PH-01AAAAAAAAAAAAAAAAAAAAAA0${n}`;
    const r = merge3('album', album([P(1), P(2)]), album([P(1), P(2), P(3)]), album([P(1), P(2), P(4)]), into);
    expect(r.conflicts).toEqual([]);
    expect(r.result!.fm.items).toEqual([P(1), P(2), P(3), P(4)]);
    const re = merge3('album', album([P(1), P(2), P(3)]), album([P(3), P(1), P(2)]), album([P(2), P(1), P(3)]), into);
    expect(re.conflicts.map((c) => c.path)).toEqual(['/items']);
    const one = merge3('album', album([P(1), P(2), P(3)]), album([P(1), P(2), P(3), P(5)]), album([P(3), P(2), P(1)]), into);
    expect(one.result!.fm.items).toEqual([P(3), P(2), P(1), P(5)]);
  });

  it('treats null on one side and missing on the other as no change', () => {
    const main = edit(base, (fm) => (fm.nickname = null));
    const r = merge3('person', base, main, base, into);
    expect(r.conflicts).toEqual([]);
  });

  it('takes the later updated/updated_by and never conflicts on them', () => {
    const main = edit(base, (fm) => ((fm.sex = 'male'), (fm.updated = '2026-02-01T00:00:00Z'), (fm.updated_by = { kind: 'human' })));
    const branch = edit(base, (fm) => ((fm.display_name = 'X'), (fm.updated = '2026-03-01T00:00:00Z'), (fm.updated_by = { kind: 'agent', model: 'm', version: '1', prompt_template_id: 'p' })));
    const r = merge3('person', base, main, branch, into);
    expect(r.conflicts).toEqual([]);
    expect(r.result!.fm.updated).toBe('2026-03-01T00:00:00Z');
    expect(r.result!.fm.updated_by).toMatchObject({ kind: 'agent' });
  });

  it('conflicts on a body changed on both sides; a value resolves it', () => {
    const main = edit(base, () => undefined, '\nMain text.\n');
    const branch = edit(base, () => undefined, '\nBranch text.\n');
    const r = merge3('person', base, main, branch, into);
    expect(r.conflicts).toEqual([{ path: 'body', base: '\nA note.\n', main: '\nMain text.\n', branch: '\nBranch text.\n' }]);
    const v = merge3('person', base, main, branch, { ours: 'main', resolutions: { body: { value: '\nBoth.\n' } } });
    expect(v.result!.body).toBe('\nBoth.\n');
  });

  it('takes a body changed on one side', () => {
    const branch = edit(base, () => undefined, '\nNew.\n');
    expect(merge3('person', base, base, branch, into).result!.body).toBe('\nNew.\n');
  });

  it('deleted on one side and changed on the other is an entity conflict', () => {
    const branch = edit(base, (fm) => (fm.display_name = 'Z'));
    const r = merge3('person', base, null, branch, into);
    expect(r.conflicts.map((c) => c.path)).toEqual(['entity']);
    expect(r.result).toBeNull();
    const t = merge3('person', base, null, branch, { ours: 'main', resolutions: { entity: 'branch' } });
    expect(t.result!.fm.display_name).toBe('Z');
    const d = merge3('person', base, edit(base, (fm) => (fm.sex = 'male')), null, into);
    expect(d.conflicts.map((c) => c.path)).toEqual(['entity']);
  });

  it('deletes when the branch deleted and main did not change', () => {
    expect(merge3('person', base, base, null, into).result).toBeNull();
  });

  it('takes an added record as is', () => {
    const r = merge3('person', null, null, base, into);
    expect(r.result).toBe(base);
  });

  it('sameDoc ignores updated and set order', () => {
    expect(sameDoc('person', base, edit(base, (fm) => (fm.updated = '2027-01-01T00:00:00Z')))).toBe(true);
    expect(sameDoc('person', base, null)).toBe(false);
  });

  // Review 29.6 — a member both sides added is kept once (was ours + theirs - base).
  it('keeps a set member both sides added once, and keeps removals from either side', () => {
    const A = 'AT-01AAAAAAAAAAAAAAAAAAAAAA01';
    const B = 'AT-01AAAAAAAAAAAAAAAAAAAAAA02';
    const C = 'AT-01AAAAAAAAAAAAAAAAAAAAAA03';
    const at = (ids: string[]) => edit(base, (fm) => (conclusions(fm)[0]!.attachment_ids = ids));
    const r = merge3('person', at([]), at([A, B]), at([A]), into);
    expect(r.conflicts).toEqual([]);
    expect(conclusions(r.result!.fm)[0]!.attachment_ids).toEqual([A, B]);
    const both = merge3('person', at([A]), at([A, C]), at([C, A]), into);
    expect(conclusions(both.result!.fm)[0]!.attachment_ids).toEqual([A, C]);
    const removed = merge3('person', at([A, B]), at([B]), at([A, B, C]), into);
    expect(conclusions(removed.result!.fm)[0]!.attachment_ids).toEqual([B, C]);
  });

  it('keeps an album photo both sides added once', () => {
    const album = (items: string[]): MergeDoc => ({ fm: { id: 'AL-01AAAAAAAAAAAAAAAAAAAAAA01', type: 'album', title: 'Summer', items }, body: '' });
    const P = (n: number) => `PH-01AAAAAAAAAAAAAAAAAAAAAA0${n}`;
    const r = merge3('album', album([P(1)]), album([P(1), P(2), P(3)]), album([P(1), P(2)]), into);
    expect(r.conflicts).toEqual([]);
    expect(r.result!.fm.items).toEqual([P(1), P(2), P(3)]);
  });

  it('keys set members regardless of object key order', () => {
    expect(canonicalMemberKey({ a: 1, b: { c: 2, d: 3 } })).toBe(canonicalMemberKey({ b: { d: 3, c: 2 }, a: 1 }));
    expect(canonicalMemberKey(1)).not.toBe(canonicalMemberKey('1'));
  });

  // Review 29.6 — a {value} may not move a keyed item to another key (it would duplicate or move it).
  it('refuses a keyed-item value that changes the item key: the resolution settles nothing and main keeps its item', () => {
    const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';
    const P3 = 'P-01AAAAAAAAAAAAAAAAAAAAAA03';
    const rels = (fm: Record<string, unknown>) => fm.relations as Record<string, unknown>[];
    const main = edit(base, (fm) => (rels(fm)[0]!.surety = 'certain'));
    const branch = edit(base, (fm) => (rels(fm)[0]!.surety = 'possible'));
    const path = `/relations/parent:${P2}`;
    // main removed the relation, the branch changed it: a conflict at the item's path
    const mainDel = edit(base, (fm) => (fm.relations = []));
    const moved = merge3('person', base, mainDel, branch, { ...into, resolutions: { [path]: { value: { kind: 'parent', other_id: P3, surety: 'high' } } } });
    expect(moved.used.has(path)).toBe(false);
    expect(rels(moved.result!.fm)).toEqual([]);
    const kept = merge3('person', base, mainDel, branch, { ...into, resolutions: { [path]: { value: { kind: 'parent', other_id: P2, surety: 'high' } } } });
    expect(kept.used.has(path)).toBe(true);
    expect(rels(kept.result!.fm)).toEqual([{ kind: 'parent', other_id: P2, surety: 'high' }]);
    const sub = merge3('person', base, main, branch, { ...into, resolutions: { [`${path}/surety`]: { value: 'high' } } });
    expect(sub.used.has(`${path}/surety`)).toBe(true);
    expect(rels(sub.result!.fm)).toEqual([{ kind: 'parent', other_id: P2, surety: 'high' }]);
    const bad = merge3('person', base, main, edit(base, (fm) => (rels(fm)[0]!.surety = 'possible')), { ...into, resolutions: { [`${path}/surety`]: 'branch' } });
    expect(rels(bad.result!.fm)[0]!.surety).toBe('possible');
  });
});

describe('mergeFile', () => {
  it('takes the changed side, conflicts on both, resolves', () => {
    const conflicts: MergeConflict[] = [];
    const used = new Set<string>();
    expect(mergeFile('translations/AT-1/de.md', 'a', 'a', 'b', into, conflicts, used)).toBe('b');
    expect(mergeFile('translations/AT-1/de.md', null, null, 'b', into, conflicts, used)).toBe('b');
    expect(mergeFile('translations/AT-1/de.md', 'a', 'm', 'b', into, conflicts, used)).toBe('m');
    expect(conflicts).toEqual([{ path: 'file:translations/AT-1/de.md', base: 'a', main: 'm', branch: 'b' }]);
    expect(mergeFile('translations/AT-1/de.md', 'a', 'm', 'b', { ours: 'main', resolutions: { 'file:translations/AT-1/de.md': 'branch' } }, [], used)).toBe('b');
  });
});
