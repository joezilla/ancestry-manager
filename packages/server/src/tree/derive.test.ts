import { describe, expect, it } from 'vitest';
import {
  deriveGraph,
  formatDate,
  groupParents,
  collectParentEdges,
  collectPartnerPairs,
  splitDisplayName,
  toTreePerson,
  portraitCandidates,
  unionIdFor,
  linkIdFor,
  type DeriveLookups,
  type PersonFm,
} from './derive.js';

// Readable fake ids (the derivation never validates the ULID body).
const P = (s: string) => `P-${s.toUpperCase().padEnd(26, '0')}`;
const DAD = P('dad'), MUM = P('mum'), KID = P('kid'), SIS = P('sis'), CAND = P('cand'), CANDW = P('candw'), WIFE2 = P('wifetwo'), HALF = P('half');

const lookups: DeriveLookups = { placeName: (id) => (id === 'PL-1' ? 'Kilmurry, Cork' : undefined), hints: (id) => (id === KID ? 2 : 0), currentYear: 2026 };

const rel = (kind: string, other_id: string, extra: Record<string, unknown> = {}) => ({ kind, other_id, surety: 'medium', ...extra });
const person = (id: string, display_name: string, relations: unknown[] = [], extra: Record<string, unknown> = {}): PersonFm => ({
  id,
  display_name,
  relations,
  created: '2026-01-01T00:00:00Z',
  ...extra,
});
const files = (...ps: PersonFm[]) => new Map(ps.map((p) => [p.id, p]));

describe('splitDisplayName', () => {
  it.each([
    ['Walsh, Patrick (1832–1908)', 'Patrick', 'Walsh'],
    ["O'Donovan, Brigid", 'Brigid', "O'Donovan"],
    ['Mary Anne Quirke', 'Mary Anne', 'Quirke'],
    ['Patrick', 'Patrick', ''],
    ['', '', ''],
  ])('%s', (input, given, surname) => {
    expect(splitDisplayName(input)).toEqual({ given, surname });
  });
});

describe('formatDate', () => {
  it.each<[unknown, string | null]>([
    [{ precision: 'exact', value: '1832-04-02', surety: 'high' }, '1832'],
    [{ precision: 'circa', value: '1800', surety: 'low' }, 'c. 1800'],
    [{ precision: 'before', value: '1850', surety: 'low' }, 'bef. 1850'],
    [{ precision: 'after', value: '1850-02', surety: 'low' }, 'aft. 1850'],
    [{ precision: 'between', from: '1840', to: '1845', surety: 'low' }, '1840–1845'],
    [{ date: 'ABT 1800', place_text: 'Kilmurry' }, 'c. 1800'],
    [{ date: '12 MAY 1880' }, '1880'],
    [{ date: 'BET 1840 AND 1845' }, '1840–1845'],
    [{ date: 'BEF 1850' }, 'bef. 1850'],
    ['1832', '1832'],
    [{ place_text: 'only a place' }, null],
    [null, null],
  ])('%j -> %s', (value, expected) => {
    expect(formatDate(value)).toBe(expected);
  });
});

describe('toTreePerson', () => {
  const born = (value: unknown, extra: Record<string, unknown> = {}) => ({ fact: 'birth', value, surety: 'high', preferred: true, evidence_refs: ['S-AAA#EV-1', 'S-BBB#EV-2'], ...extra });

  it('maps names, sex, dates, places, surety, sources, hints and added', () => {
    const p = toTreePerson(
      person(KID, 'Walsh, Patrick (1832–1908)', [rel('parent', DAD, { evidence_refs: ['S-CCC#EV-3', 'S-AAA#EV-9'] })], {
        sex: 'male',
        conclusions: [
          born({ date: '1832', place_ref: 'PL-1' }),
          { fact: 'death', value: { date: '1908', place_text: 'Cork city' }, surety: 'medium', preferred: true },
        ],
      }),
      lookups,
    );
    expect(p).toEqual({
      id: KID,
      given: 'Patrick',
      surname: 'Walsh',
      birth: '1832',
      death: '1908',
      sex: 'm',
      surety: 'high',
      sources: 3,
      hints: 2,
      birthPlace: 'Kilmurry, Cork',
      deathPlace: 'Cork city',
      added: '2026-01-01T00:00:00Z',
    });
  });

  it('death: "?" for the long dead without a death record, null ("living") when plausibly alive or marked living', () => {
    expect(toTreePerson(person(DAD, 'A, B', [], { conclusions: [born({ date: '1832' })] }), lookups).death).toBe('?');
    expect(toTreePerson(person(DAD, 'A, B', [], { conclusions: [born({ date: '1990' })] }), lookups).death).toBeNull();
    expect(toTreePerson(person(DAD, 'A, B', [], { living: true }), lookups).death).toBeNull();
    expect(toTreePerson(person(DAD, 'A, B', [], { living: false, conclusions: [born({ date: '1990' })] }), lookups).death).toBe('?');
  });

  it('accepts the schema-doc fact names born/died too, and prefers the preferred conclusion', () => {
    const p = toTreePerson(
      person(DAD, 'A, B', [], {
        conclusions: [
          { fact: 'born', value: { precision: 'exact', value: '1830-01-01' }, surety: 'certain' },
          { fact: 'born', value: { precision: 'circa', value: '1832' }, surety: 'low', preferred: true },
        ],
      }),
      lookups,
    );
    expect(p.birth).toBe('c. 1832');
    expect(p.surety).toBe('low');
    expect(p.sex).toBe('u');
  });
});

describe('collectParentEdges', () => {
  it('merges both directions and prefers the child-side record', () => {
    const m = collectParentEdges(
      files(
        person(KID, 'Kid', [rel('parent', DAD, { pedigree: 'candidate', reasoning: 'child side' })]),
        person(DAD, 'Dad', [rel('child', KID, { reasoning: 'parent side' })]),
        person(MUM, 'Mum', [rel('child', KID)]), // recorded on the parent side only
      ),
    );
    expect(m.get(KID)!.get(DAD)).toEqual({ pedigree: 'candidate', note: 'child side', fromChild: true });
    expect(m.get(KID)!.get(MUM)).toEqual({ pedigree: 'birth', fromChild: false });
  });
});

describe('groupParents', () => {
  const e = (pedigree: 'birth' | 'adoptive' | 'candidate') => ({ pedigree, fromChild: true });
  it('two or fewer parents form one set', () => {
    expect(groupParents(new Map([[DAD, e('birth')], [MUM, e('birth')]]), new Set())).toEqual([[DAD, MUM].sort()]);
    expect(groupParents(new Map([[DAD, e('birth')]]), new Set())).toEqual([[DAD]]);
  });
  it('more than two: pairs partners (same pedigree first), leftovers get single-parent sets', () => {
    const parents = new Map([[DAD, e('birth')], [MUM, e('birth')], [CAND, e('candidate')], [CANDW, e('candidate')], [WIFE2, e('adoptive')]]);
    const pairs = collectPartnerPairs(
      files(person(DAD, 'D', [rel('spouse', MUM)]), person(CAND, 'C', [rel('spouse', CANDW)]), person(DAD + 'x', 'x')),
    );
    const groups = groupParents(parents, pairs).map((g) => [...g].sort());
    expect(groups).toContainEqual([DAD, MUM].sort());
    expect(groups).toContainEqual([CAND, CANDW].sort());
    expect(groups).toContainEqual([WIFE2]);
    expect(groups).toHaveLength(3);
  });
});

describe('deriveGraph', () => {
  it('a couple and their children: one union, birth links, siblings share it', () => {
    const g = deriveGraph(
      files(
        person(DAD, 'Walsh, Daniel', [rel('spouse', MUM), rel('child', KID), rel('child', SIS)]),
        person(MUM, "O'Donovan, Brigid", [rel('spouse', DAD), rel('child', KID), rel('child', SIS)]),
        person(KID, 'Walsh, Margaret', [rel('parent', DAD), rel('parent', MUM)]),
        person(SIS, 'Walsh, Mary', [rel('parent', DAD), rel('parent', MUM)]),
      ),
      lookups,
    );
    const u = unionIdFor([DAD, MUM]);
    expect(g.unions).toEqual([{ id: u, a: [DAD, MUM].sort()[0], b: [DAD, MUM].sort()[1] }]);
    expect(g.links).toEqual(
      [
        { id: linkIdFor(KID, u), child: KID, union: u, kind: 'birth' },
        { id: linkIdFor(SIS, u), child: SIS, union: u, kind: 'birth' },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(g.people).toHaveLength(4);
  });

  it('a single known parent gives a union with an unknown side', () => {
    const g = deriveGraph(files(person(KID, 'Kid', [rel('parent', DAD)]), person(DAD, 'Dad', [rel('child', KID)])), lookups);
    expect(g.unions).toEqual([{ id: `U:${DAD}|_`, a: DAD, b: null }]);
    expect(g.links[0]).toMatchObject({ child: KID, union: `U:${DAD}|_`, kind: 'birth' });
  });

  it('birth + candidate parent sets with evidence notes (Patrick Walsh case)', () => {
    const g = deriveGraph(
      files(
        person(KID, 'Walsh, Patrick', [
          rel('parent', DAD),
          rel('parent', MUM),
          rel('parent', CAND, { pedigree: 'candidate', reasoning: 'Kilmurry baptism, 1832' }),
          rel('parent', CANDW, { pedigree: 'candidate', reasoning: 'Kilmurry baptism, 1832' }),
        ]),
        person(DAD, 'D', [rel('spouse', MUM)]),
        person(MUM, 'M', [rel('spouse', DAD)]),
        person(CAND, 'Walsh, Denis', [rel('spouse', CANDW)]),
        person(CANDW, 'Lynch, Honora', [rel('spouse', CAND)]),
      ),
      lookups,
    );
    const kidLinks = g.links.filter((l) => l.child === KID);
    expect(kidLinks).toHaveLength(2);
    expect(kidLinks.find((l) => l.union === unionIdFor([CAND, CANDW]))).toMatchObject({ kind: 'candidate', note: 'Kilmurry baptism, 1832' });
    expect(kidLinks.find((l) => l.union === unionIdFor([DAD, MUM]))).toMatchObject({ kind: 'birth' });
  });

  it("a link's kind is the weakest pedigree among its parents", () => {
    const g = deriveGraph(
      files(person(KID, 'K', [rel('parent', DAD, { pedigree: 'adoptive' }), rel('parent', MUM)]), person(DAD, 'D'), person(MUM, 'M')),
      lookups,
    );
    expect(g.links[0]!.kind).toBe('adoptive');
  });

  it('half-siblings from a second marriage get their own union', () => {
    const g = deriveGraph(
      files(
        person(DAD, 'D', [rel('spouse', MUM), rel('spouse', WIFE2), rel('child', KID), rel('child', HALF)]),
        person(KID, 'K', [rel('parent', DAD), rel('parent', MUM)]),
        person(HALF, 'H', [rel('parent', DAD), rel('parent', WIFE2)]),
        person(MUM, 'M'),
        person(WIFE2, 'W'),
      ),
      lookups,
    );
    const kid = g.links.find((l) => l.child === KID)!;
    const half = g.links.find((l) => l.child === HALF)!;
    expect(kid.union).toBe(unionIdFor([DAD, MUM]));
    expect(half.union).toBe(unionIdFor([DAD, WIFE2]));
  });

  it('partners without children still form a union; ids are deterministic', () => {
    const fs = files(person(DAD, 'D', [rel('partner', MUM)]), person(MUM, 'M'));
    const a = deriveGraph(fs, lookups), b = deriveGraph(fs, lookups);
    expect(a.unions).toEqual([{ id: unionIdFor([DAD, MUM]), a: [DAD, MUM].sort()[0], b: [DAD, MUM].sort()[1] }]);
    expect(a).toEqual(b);
  });

  it('ignores self-edges and non-person targets', () => {
    const g = deriveGraph(files(person(DAD, 'D', [rel('parent', DAD), rel('child', 'S-NOTAPERSON')])), lookups);
    expect(g.links).toEqual([]);
    expect(g.unions).toEqual([]);
  });
});

describe('portraits', () => {
  it('prefers the set portrait, then portrait attachments; ignores other roles and unsafe names', () => {
    expect(portraitCandidates({ id: DAD, portrait_attachment_id: 'ABC-otto.jpg', attachments: [{ attachment_id: 'AT-1', role: 'portrait' }] })).toEqual({
      legacyPath: 'attachments/img/ABC-otto.jpg',
      attachmentIds: ['AT-1'],
    });
    expect(
      portraitCandidates({
        id: DAD,
        attachments: [
          { attachment_id: 'AT-2', role: 'supporting_scan' },
          { attachment_id: 'AT-3', role: 'portrait' },
        ],
      }),
    ).toEqual({ attachmentIds: ['AT-3'] });
    expect(portraitCandidates({ id: DAD, portrait_attachment_id: '../secret.jpg' })).toEqual({ attachmentIds: [] });
  });

  it('toTreePerson carries the resolved portrait', () => {
    const withPhoto = { ...lookups, portrait: (id: string) => (id === DAD ? 'attachments/img/otto.jpg' : undefined) };
    expect(toTreePerson({ id: DAD, display_name: 'Reppot, Otto' }, withPhoto).portrait).toBe('attachments/img/otto.jpg');
    expect(toTreePerson({ id: MUM, display_name: 'Reppot, Maria' }, withPhoto).portrait).toBeUndefined();
  });
});

