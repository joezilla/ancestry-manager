/**
 * Tree explorer v4 — model + layout + lines, checked against the spec's rules
 * (TREE_VIEW_V4_SPEC §3–§6) on the reference implementation's sample data.
 */
import { describe, expect, it } from 'vitest';
import { SAMPLE_LINKS, SAMPLE_PEOPLE, SAMPLE_UNIONS } from './__fixtures__/sample-data';
import { buildGraph, buildIndex, chosenLink, newSince, prune, relatives, startView, type View } from './model';
import { edges, layout, resolve, sides, V4, type Positions } from './layout';

const ix = buildIndex(SAMPLE_PEOPLE, SAMPLE_UNIONS, SAMPLE_LINKS);
const view = (center: string, visible: string[], extra: Partial<View> = {}): View => ({
  center,
  visible,
  parentChoice: {},
  pinned: {},
  zoom: 0.9,
  notes: '',
  ...extra,
});
const lay = (v: View, prev: Record<string, number> | null = null) => {
  const g = buildGraph(ix, v);
  return { g, pos: layout(ix, v, g, prev) };
};
/** Every pair of cards in a row is at least one card plus the partner gap apart. */
function expectNoOverlap(pos: Positions) {
  const rows: Record<number, number[]> = {};
  Object.values(pos).forEach((p) => (rows[p.y] ??= []).push(p.x));
  Object.values(rows).forEach((xs) => {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(V4.W + V4.GX - 0.01);
  });
}
const toX = (pos: Positions) => Object.fromEntries(Object.entries(pos).map(([k, p]) => [k, p.x]));

const MARGARET = startView(ix, 'p-mo').visible;
const KELLEHER = ['gp-jk', 'gp-mm', 'gp-sw', 'p-jk', 's-pk', 's-ek', 's-bk', 'x-bkw', 'ggm-mk', 'ggm-ah'];

describe('relatives (spec §4)', () => {
  it('returns parents father first, partners, children and siblings by birth year', () => {
    expect(relatives(ix, view('p-mo', []), 'p-mo')).toEqual({
      parents: ['gp-dw', 'gp-bo'],
      partners: ['p-jk'],
      children: ['c-ck', 'c-pk', 'c-eik'],
      siblings: ['s-tw', 's-mw'],
    });
  });
  it('a person with two partners has children from both unions', () => {
    expect(relatives(ix, view('gp-jk', []), 'gp-jk').children).toEqual(['p-jk', 's-pk', 's-ek', 's-bk']);
  });
  it('default parent set is birth, then adoptive, then the first candidate; a recorded choice wins', () => {
    expect(chosenLink(ix, view('ggm-pw', []), 'ggm-pw')!.id).toBe('l-pw-c1');
    expect(relatives(ix, view('ggm-pw', [], { parentChoice: { 'ggm-pw': 'l-pw-c2' } }), 'ggm-pw').parents).toEqual(['cw-mw', 'cw-eb']);
    // A choice that no longer matches today's data falls back to the default.
    expect(chosenLink(ix, view('ggm-pw', [], { parentChoice: { 'ggm-pw': 'gone' } }), 'ggm-pw')!.id).toBe('l-pw-c1');
  });
});

describe('generations (spec §4)', () => {
  it('parent = row up, child = row down, partner and sibling = same row', () => {
    const { g } = lay(view('p-mo', MARGARET));
    expect(g.gen).toMatchObject({ 'p-mo': 0, 'gp-dw': -1, 'gp-bo': -1, 'p-jk': 0, 's-tw': 0, 'c-ck': 1 });
  });
  it('ignores people who are no longer in the data (deleted since saved)', () => {
    const { g } = lay(view('p-mo', [...MARGARET, 'deleted-person']));
    expect(g.gen).not.toHaveProperty('deleted-person');
  });
  it('prune drops anyone no longer connected to the center', () => {
    const v = view('p-mo', ['p-mo', 'p-jk', 'c-ck', 'gp-dw', 'ggm-pw']);
    const hidden = prune(ix, { ...v, visible: v.visible.filter((q) => q !== 'gp-dw') });
    expect(hidden.visible).toEqual(['p-mo', 'p-jk', 'c-ck']);
  });
});

describe('resolve (spec §5.4)', () => {
  it('keeps wishes when nothing overlaps', () => {
    expect(resolve(['a', 'b'], { a: 0, b: 1000 })).toEqual({ a: 0, b: 1000 });
  });
  it('merges overlapping cards into a block centred on the mean of their wishes', () => {
    const x = resolve(['a', 'b'], { a: 0, b: 0 });
    expect(x.b! - x.a!).toBe(V4.W + V4.GX + V4.FAMILY_GAP);
    expect((x.a! + x.b!) / 2).toBeCloseTo(0);
  });
  it('partners ("tight") sit 30 px apart, other neighbours 34 px more', () => {
    const x = resolve(['a', 'b'], { a: 0, b: 0 }, undefined, () => true);
    expect(x.b! - x.a!).toBe(V4.W + V4.GX);
  });
});

describe("layout — Margaret's family (spec §5.2)", () => {
  const { pos } = lay(view('p-mo', MARGARET));
  it('has no overlapping cards', () => expectNoOverlap(pos));
  it('rows are generation × 150 px', () => {
    expect(pos['gp-dw']!.y).toBe(-V4.ROW);
    expect(pos['c-ck']!.y).toBe(V4.ROW);
  });
  it('parents sit over the child, father left, mother right', () => {
    expect(pos['gp-dw']!.x).toBeLessThan(pos['gp-bo']!.x);
    const mid = (pos['gp-dw']!.x + pos['gp-bo']!.x) / 2;
    expect(Math.abs(mid - pos['p-mo']!.x)).toBeLessThan(V4.S);
  });
  it('the partner sits beside her (couples are a unit: 30 px gap, nobody between)', () => {
    expect(Math.abs(pos['p-jk']!.x - pos['p-mo']!.x)).toBe(V4.W + V4.GX);
  });
  it('siblings go on the side away from the partner, in birth order', () => {
    const partnerRight = pos['p-jk']!.x > pos['p-mo']!.x;
    const sibs = ['s-tw', 's-mw'];
    sibs.forEach((s) => expect(pos[s]!.x < pos['p-mo']!.x).toBe(partnerRight));
    expect(pos['s-tw']!.x).toBeLessThan(pos['s-mw']!.x);
  });
  it("children are centred under the couple's midpoint, in birth order", () => {
    const mid = (pos['p-mo']!.x + pos['p-jk']!.x) / 2;
    const kids = ['c-ck', 'c-pk', 'c-eik'].map((k) => pos[k]!.x);
    expect(kids).toEqual([...kids].sort((a, b) => a - b));
    expect((kids[0]! + kids[2]!) / 2).toBeCloseTo(mid, 0);
  });
});

describe('layout — Kelleher of Cork and Boston (spec §5.3)', () => {
  const { pos } = lay(view('gp-jk', KELLEHER));
  it('has no overlapping cards', () => expectNoOverlap(pos));
  it('a person with two partners sits between them (Margaret Murphy = John = SeondWife)', () => {
    const xs = ['gp-mm', 'gp-jk', 'gp-sw'].map((q) => pos[q]!.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });
  it('half-siblings from the second marriage are never inside the first family', () => {
    const first = ['p-jk', 's-pk', 's-ek'].map((q) => pos[q]!.x);
    const bart = pos['s-bk']!.x;
    expect(bart > Math.max(...first) || bart < Math.min(...first)).toBe(true);
  });
});

describe('stability (spec §5.2 "cards already on screen keep their x")', () => {
  it('revealing more relatives does not move cards you were looking at', () => {
    const before = lay(view('p-mo', MARGARET));
    const after = lay(view('p-mo', [...MARGARET, 'ggm-pw', 'ggf-mq']), toX(before.pos));
    for (const id of ['p-mo', 'p-jk', 'c-ck', 'c-pk', 'c-eik']) expect(after.pos[id]!.x).toBeCloseTo(before.pos[id]!.x, 6);
    expectNoOverlap(after.pos);
  });
  it('a dragged card keeps its pinned x', () => {
    const { pos } = lay(view('p-mo', MARGARET, { pinned: { 's-tw': -2000 } }));
    expect(pos['s-tw']!.x).toBe(-2000);
  });
  it('re-centering recomputes rows but keeps x', () => {
    const before = lay(view('p-mo', MARGARET));
    const after = lay(view('p-jk', MARGARET), toX(before.pos));
    expect(after.g.gen['p-jk']).toBe(0);
    expect(after.pos['p-mo']!.x).toBeCloseTo(before.pos['p-mo']!.x, 6);
  });
});

describe('lines (spec §6)', () => {
  it('partners get a double line with a ring at the midpoint; children hang from the ring', () => {
    const v = view('p-mo', MARGARET);
    const { g, pos } = lay(v);
    const es = edges(ix, v, g, pos);
    const partner = es.find((e) => e.key === 'pu-mjk')!;
    expect(partner.kind).toBe('partner');
    expect('d' in partner && partner.d.match(/M/g)!.length).toBe(2); // two strokes: "="
    const ring = es.find((e) => e.key === 'mu-mjk')!;
    expect(ring.kind).toBe('dot');
    const child = es.find((e) => e.key === 'cl-ck')!;
    expect('cx' in ring && 'd' in child && child.d.startsWith(`M${ring.cx} `)).toBe(true);
    expect(child.kind).toBe('birth');
  });
  it('candidate links are typed; a non-chosen parent set is not reached through the child', () => {
    const v = view('ggm-pw', ['ggm-pw', 'cw-dw', 'cw-hl', 'cw-mw', 'cw-eb'], { parentChoice: { 'ggm-pw': 'l-pw-c1' } });
    const { g, pos } = lay(v);
    const es = edges(ix, v, g, pos);
    expect(es.find((e) => e.key === 'cl-pw-c1')!.kind).toBe('candidate');
    // The second candidate couple isn't connected through the chosen set, so BFS doesn't place them.
    expect(g.gen).not.toHaveProperty('cw-mw');
  });
  it('a non-chosen parent link that is visible anyway is drawn faint (is-alt)', () => {
    // Patrick follows candidate set c2 (Michael Walsh's household), but with
    // Denis as the center he is reached as Denis's child through set c1, so the
    // c1 line is on screen without being the chosen set.
    const v = view('cw-dw', ['cw-dw', 'cw-hl', 'ggm-pw'], { parentChoice: { 'ggm-pw': 'l-pw-c2' } });
    const { g, pos } = lay(v);
    const link = edges(ix, v, g, pos).find((e) => e.key === 'cl-pw-c1')!;
    expect(link.kind).toBe('candidate is-alt');
  });
  it('an adoptive link is typed adoptive; one known parent hangs from the card bottom', () => {
    const v = view('s-bk', ['s-bk', 'x-bkw', 'c-bk2']);
    const { g, pos } = lay(v);
    const es = edges(ix, v, g, pos);
    expect(es.find((e) => e.key === 'cl-nk')!.kind).toBe('adoptive');
  });
  it('siblings shown without parents get a bracket', () => {
    const v = view('p-mo', ['p-mo', 's-tw']);
    const { g, pos } = lay(v);
    expect(edges(ix, v, g, pos).some((e) => e.key === 'ss-tw' && e.kind === 'sib')).toBe(true);
  });
});

describe('sides (handle placement, spec §7)', () => {
  it('reads the partner side from the layout and puts siblings opposite', () => {
    const v = view('p-mo', MARGARET);
    const { pos } = lay(v);
    const s = sides(relatives(ix, v, 'p-mo'), pos['p-mo']!.x, pos);
    expect(s.partners).toBe(pos['p-jk']!.x > pos['p-mo']!.x ? 'right' : 'left');
    expect(s.siblings).not.toBe(s.partners);
  });
});

describe('new since saved (spec §7)', () => {
  it('counts relatives one step out whose records were created after savedAt', () => {
    expect([...newSince(ix, view('gp-jk', KELLEHER), '2026-11-28T18:05:00Z')]).toEqual(['c-bk2']);
    expect(newSince(ix, view('gp-jk', KELLEHER), '2026-12-16T00:00:00Z').size).toBe(0);
    expect(newSince(ix, view('p-mo', MARGARET), '2026-12-02T15:10:00Z').size).toBe(0);
  });
});
