import { describe, expect, it } from 'vitest';
import { analyzeBase, givenCompatible, nameKey, scoreArchive } from './engine.js';
import { certainlyBefore, parseFactDate } from './dates.js';
import { authorLabel, operationGroup, summariseLog, weekOf } from './stats.js';
import type { PersonFm } from '../tree/derive.js';

const U = (n: number) => `01KS${String(n).padStart(22, '0')}`;
const P = (n: number) => `P-${U(n)}`;
const CO = (n: number) => `CO-${U(n)}`;

function person(n: number, over: Record<string, unknown> = {}): PersonFm {
  return { id: P(n), display_name: `Walsh, Patrick ${n}`, sex: 'male', conclusions: [], relations: [], ...over } as PersonFm;
}
const fact = (n: number, fact: string, value: unknown, extra: Record<string, unknown> = {}) => ({
  id: CO(n),
  fact,
  value,
  surety: 'high',
  preferred: true,
  evidence_refs: [`S-${U(900)}#EV-${U(n)}`],
  ...extra,
});
const run = (people: PersonFm[], home?: string, evidence = new Map()) => {
  const base = analyzeBase({ people: new Map(people.map((p) => [p.id, p])), evidenceBySubject: evidence, currentYear: 2026 });
  return { base, result: scoreArchive(base, home ?? people[0]!.id) };
};
const checksOf = (r: ReturnType<typeof run>, n: number) => r.result.persons.get(P(n))!.issues.map((i) => i.check);

describe('dates', () => {
  it('reads the archive formats', () => {
    expect(parseFactDate('18 Oct 1817')).toMatchObject({ year: 1817, month: 10, day: 18, precision: 'day' });
    expect(parseFactDate('25 Mai 1909')).toMatchObject({ year: 1909, month: 5, precision: 'day' });
    expect(parseFactDate('18.10.1817')).toMatchObject({ year: 1817, month: 10, day: 18 });
    expect(parseFactDate('1817-10-18')).toMatchObject({ year: 1817, month: 10 });
    expect(parseFactDate('1817')).toMatchObject({ year: 1817, precision: 'year' });
    expect(parseFactDate('Abt. 1817')).toMatchObject({ year: 1817, precision: 'approx' });
    expect(parseFactDate('Bet 1840 and 1844')).toMatchObject({ year: 1842, precision: 'range' });
    expect(parseFactDate({ date: '3 Sept 1850', place_text: 'Danzig' })).toMatchObject({ year: 1850, month: 9 });
    expect(parseFactDate({ precision: 'circa', value: '1800', surety: 'low' })).toMatchObject({ year: 1800, precision: 'approx' });
    expect(parseFactDate('')).toMatchObject({ year: null });
  });
  it('compares at the coarser precision', () => {
    expect(certainlyBefore(parseFactDate('Jun 1851'), parseFactDate('6 Jun 1851'))).toBe(false);
    expect(certainlyBefore(parseFactDate('6 Jun 1851'), parseFactDate('7 Jun 1851'))).toBe(true);
    expect(certainlyBefore(parseFactDate('1850'), parseFactDate('3 Jan 1851'))).toBe(true);
  });
});

describe('names', () => {
  it('folds accents, ß, ÿ and doubled letters', () => {
    expect(nameKey('Haußmann, Bernhard')).toBe(nameKey('Hausmann, Bernhard Theodor'));
    expect(nameKey('Meÿer, Anna')).toBe(nameKey('Meyer, Anna'));
    expect(nameKey('Unknown, Anna')).toBeNull();
  });
  it('given names must agree as a prefix', () => {
    expect(givenCompatible('Becker, John', 'Becker, John W.')).toBe(true);
    expect(givenCompatible('Brandt, Johann Joachim Christian', 'Brandt, Johann Joachim Heinrich')).toBe(false);
  });
});

describe('checks', () => {
  it('missing data: no birth, no death for the long dead, year-only dates, text-only places', () => {
    const r = run([
      person(1, { conclusions: [fact(1, 'birth', { date: '1850', place_text: 'Danzig' })] }),
      person(2, { sex: undefined }),
    ]);
    expect(checksOf(r, 1)).toEqual(expect.arrayContaining(['no-death', 'vague-date', 'place-unlinked']));
    expect(checksOf(r, 1)).not.toContain('no-birth');
    expect(checksOf(r, 2)).toEqual(expect.arrayContaining(['no-birth', 'no-sex']));
  });

  it('inconsistencies: died before born, parent ages, born after the mother died, one-sided links', () => {
    const r = run([
      person(1, {
        conclusions: [fact(1, 'birth', '10 May 1850'), fact(2, 'death', '1 Jan 1849')],
        relations: [{ kind: 'parent', other_id: P(2) }, { kind: 'parent', other_id: P(3) }],
      }),
      person(2, { sex: 'female', conclusions: [fact(3, 'birth', '1 Jan 1790'), fact(4, 'death', '1 Feb 1845')], relations: [{ kind: 'child', other_id: P(1) }] }),
      person(3, { conclusions: [fact(5, 'birth', '1 Jan 1842')] }),
    ]);
    const c1 = checksOf(r, 1);
    expect(c1).toContain('death-before-birth');
    expect(c1).toContain('parent-age'); // mother 60, father 8
    expect(c1).toContain('born-after-parent-died');
    expect(c1).toContain('one-sided-relation'); // P3 does not list P1 as child
    const detail = r.result.persons.get(P(1))!.issues.find((i) => i.check === 'parent-age')!.detail;
    expect(detail).toMatch(/Mother Walsh, Patrick 2 was 60|Father Walsh, Patrick 3 was 8/);
  });

  it('evidence: unsourced vitals, low confidence, scans not on a fact, evidence nobody cites', () => {
    const ev = new Map([[P(1), [{ ref: `S-${U(901)}#EV-${U(77)}`, source_title: 'Danzig baptisms' }]]]);
    const r = run(
      [
        person(1, {
          conclusions: [fact(1, 'birth', '10 May 1850', { evidence_refs: [], surety: 'low' })],
          attachments: [{ attachment_id: `AT-${U(5)}`, role: 'supporting_scan' }, { attachment_id: `AT-${U(6)}`, role: 'other' }],
        }),
      ],
      undefined,
      ev,
    );
    const c = checksOf(r, 1);
    expect(c).toEqual(expect.arrayContaining(['unsourced-fact', 'low-surety', 'media-not-on-fact', 'uncited-evidence']));
    expect(c.filter((x) => x === 'media-not-on-fact')).toHaveLength(1); // 'other' pictures don't count
  });

  it('duplicates: same normalised name within two years, unless marked different', () => {
    const r = run([
      person(1, { display_name: 'Haußmann, Bernhard', conclusions: [fact(1, 'birth', '1817')] }),
      person(2, { display_name: 'Hausmann, Bernhard', conclusions: [fact(2, 'birth', '1818')] }),
      person(3, { display_name: 'Hausmann, Bernhard', conclusions: [fact(3, 'birth', '1840')] }),
      person(4, { display_name: 'Hausmann, Bernhard', conclusions: [fact(4, 'birth', '1817')], dnd_pair_ids: [P(1), P(2)] }),
    ]);
    expect(r.base.duplicatePairs).toEqual([{ a: P(1), b: P(2), score: 1 }]);
    expect(checksOf(r, 3)).not.toContain('possible-duplicate');
  });
});

describe('scoring', () => {
  it('weights the home line: ancestors, close family, others', () => {
    const people = [
      person(1, { relations: [{ kind: 'parent', other_id: P(2) }] }),
      person(2, { relations: [{ kind: 'child', other_id: P(1) }, { kind: 'spouse', other_id: P(3) }] }),
      person(3, { relations: [{ kind: 'spouse', other_id: P(2) }] }),
      person(4),
    ];
    const { result } = run(people, P(1));
    expect(result.persons.get(P(1))!.lineage).toBe('home');
    expect(result.persons.get(P(2))).toMatchObject({ lineage: 'ancestor', generation: 1 });
    expect(result.persons.get(P(3))!.lineage).toBe('close');
    expect(result.persons.get(P(4))!.lineage).toBe('other');
    // An ancestor with no parents is the end of a line; others are not flagged for it.
    expect(checksOf({ base: null as never, result } as never, 2)).toContain('no-parents');
    expect(checksOf({ base: null as never, result } as never, 4)).not.toContain('no-parents');
    expect(result.shape.generations[0]).toEqual({ generation: 1, known: 1, possible: 2 });
  });

  it('a well-documented person is green; a bare one is red; the tree score is the weighted mean', () => {
    const good = person(1, {
      conclusions: [fact(1, 'birth', '10 May 1850', { value: { date: '10 May 1850', place_ref: `PL-${U(1)}` } }), fact(2, 'death', '3 Jun 1910')],
      relations: [{ kind: 'parent', other_id: P(3) }, { kind: 'parent', other_id: P(4) }],
    });
    const bare = person(2, { sex: undefined });
    const { result } = run([good, bare, person(3, { relations: [{ kind: 'child', other_id: P(1) }] }), person(4, { sex: 'female', relations: [{ kind: 'child', other_id: P(1) }] })], P(1));
    expect(result.persons.get(P(1))).toMatchObject({ score: 100, rag: 'green' });
    expect(result.persons.get(P(2))).toMatchObject({ score: 50, rag: 'red' }); // no birth (40) + no sex (10)
    const weakest = result.ranked[0]!;
    expect(result.persons.get(weakest)!.score).toBeLessThanOrEqual(result.persons.get(P(1))!.score);
    expect(result.checks[0]!.impact).toBeGreaterThan(0);
  });
});

describe('activity', () => {
  it('labels authors and groups operations', () => {
    expect(authorLabel('human')).toEqual({ label: 'you', agent: false });
    expect(authorLabel('agent:claude-opus-5-5@2026-12-21/person-review-bulk')).toEqual({ label: 'claude-opus-5-5 (person-review-bulk)', agent: true });
    expect(operationGroup('approve(bulk-chunk): 30 writes')).toBe('approved');
    expect(operationGroup('add_todo(todo): P-…: x')).toBe('to-dos');
    expect(operationGroup('stage(person): y')).toBe('proposed');
  });
  it('counts weekly commits for you and agents', () => {
    const now = '2026-12-21T12:00:00.000Z';
    const s = summariseLog(
      [
        { date: '2026-12-21T10:00:00Z', subject: 'approve(x): a', provenance: 'human' },
        { date: '2026-12-20T10:00:00Z', subject: 'add_todo(todo): b', provenance: 'agent:claude-opus-5-5@1/review' },
      ],
      now,
    );
    expect(s.weeks).toHaveLength(52);
    const thisWeek = s.weeks.find((w) => w.week === weekOf(now))!;
    const lastWeek = s.weeks.find((w) => w.week === weekOf('2026-12-20T10:00:00Z'))!;
    expect(thisWeek.you + lastWeek.you).toBe(1);
    expect(thisWeek.agents + lastWeek.agents).toBe(1);
    expect(s.by_operation.map((o) => o.operation).sort()).toEqual(['approved', 'to-dos']);
  });
});
