/**
 * Tree explorer v4 — layout and lines.
 *
 * Faithful TypeScript port of `v4Resolve`, `v4Layout`, `v4Edges` and
 * `v4Sides` from the reference implementation
 * `docs/design/rootline-app/TreeExplorer-v4.jsx` (spec TREE_VIEW_V4_SPEC.md §5–§6).
 * Keep the structure, constants and comments aligned with the reference.
 *
 * Pure: no React, no DOM.
 */
import {
  byBirth,
  chosenLink,
  relatives,
  unionPartners,
  type Graph,
  type Relatives,
  type TreeIndex,
  type View,
} from './model';

/* ------------------------------------------------------------
   LAYOUT: rows by generation, x placed next to the person a card was
   revealed from, overlaps removed with the least total movement.
   People already on screen keep their x (stability over neatness).
   ------------------------------------------------------------ */
// big padding so the canvas can grow without the screen jumping
export const V4 = { W: 184, H: 78, GX: 30, FAMILY_GAP: 34, ROW: 150, PAD: 900, S: 184 + 30 } as const;

export interface Point {
  x: number;
  y: number;
}
export type Positions = Record<string, Point>;

export function resolve(
  ids: string[],
  desired: Record<string, number>,
  orderKey: Record<string, number> = desired,
  tight: (a: string, b: string) => boolean = () => false,
): Record<string, number> {
  // Order the row, then merge overlapping blocks; each block sits at the mean of its
  // members' wishes. Couples ("tight" neighbours) sit closer than unrelated cards.
  const sorted = ids.slice().sort((a, b) => orderKey[a]! - orderKey[b]! || desired[a]! - desired[b]!);
  const step = (a: string, b: string) => V4.W + (tight(a, b) ? V4.GX : V4.GX + V4.FAMILY_GAP);
  interface Block {
    ids: string[];
    off: number[];
    sum: number;
  }
  const left = (b: Block) => b.sum / b.ids.length;
  const blocks: Block[] = [];
  sorted.forEach((id) => {
    blocks.push({ ids: [id], off: [0], sum: desired[id]! });
    for (;;) {
      const n = blocks.length;
      if (n < 2) break;
      const a = blocks[n - 2]!, b = blocks[n - 1]!;
      const gap = step(a.ids[a.ids.length - 1]!, b.ids[0]!);
      if (left(a) + a.off[a.off.length - 1]! + gap <= left(b) + 0.5) break;
      const base = a.off[a.off.length - 1]! + gap;
      const ids2 = a.ids.concat(b.ids), off2 = a.off.concat(b.off.map((o) => o + base));
      let sum = 0;
      ids2.forEach((q, i) => {
        sum += desired[q]! - off2[i]!;
      });
      blocks.splice(n - 2, 2, { ids: ids2, off: off2, sum });
    }
  });
  const x: Record<string, number> = {};
  blocks.forEach((b) => b.ids.forEach((id, i) => {
    x[id] = left(b) + b.off[i]!;
  }));
  return x;
}

export function layout(ix: TreeIndex, view: View, graph: Graph, prevX: Record<string, number> | null): Positions {
  const { gen, via, order } = graph;
  const rows: Record<number, string[]> = {};
  order.forEach((id) => {
    (rows[gen[id]!] = rows[gen[id]!] || []).push(id);
  });
  const gens = Object.keys(rows).map(Number).sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
  const relCache: Record<string, Relatives> = {};
  const rel = (id: string) => (relCache[id] ??= relatives(ix, view, id));

  // Two passes: rows are placed outward from the center, so in pass 1 a card can be
  // placed before the people it hangs from (a child whose parents are further from the
  // center). Pass 2 reads every anchor from pass 1.
  const pass = (prev: Record<string, number> | null) => {
    const x: Record<string, number> = {}, desired: Record<string, number> = {}, key: Record<string, number> = {};
    const at = (id: string): number => (id in x ? x[id]! : prev && id in prev ? prev[id]! : id in desired ? desired[id]! : 0);
    const anchorWish = (id: string): number => {
      const v = via[id];
      if (!v) return 0;
      const a = at(v.from), r = rel(v.from);
      if (v.rel === 'parent') {
        const shown = r.parents.filter((p) => p in gen);
        key[id] = a + (shown.indexOf(id) === 0 ? -0.001 : 0.001); // order comes from the child, never from old positions
        return shown.length === 2 ? a + (shown.indexOf(id) === 0 ? -1 : 1) * V4.S / 2 : a;
      }
      if (v.rel === 'partner') return a + V4.S; // the couple ordering below decides the side
      if (v.rel === 'sibling') {
        // siblings go on the side away from the anchor's partner, in birth order
        const sibs = r.siblings.filter((q) => q in gen);
        const i = sibs.indexOf(id), k = sibs.length;
        const partnerLeft = r.partners.some((p) => p in gen && at(p) < a);
        return partnerLeft ? a + (i + 1) * V4.S : a - (k - i) * V4.S;
      }
      // child: centered under the couple that has this child
      const link = (ix.parentLinks[id] ?? []).find((l) => unionPartners(ix, ix.unionById[l.union]).includes(v.from));
      const u = link ? ix.unionById[link.union] : undefined;
      const ps = u ? unionPartners(ix, u).filter((p) => p in gen && gen[p] === gen[v.from]) : [v.from];
      const base = ps.reduce((t, p) => t + at(p), 0) / ps.length;
      const kids = u
        ? (ix.childLinksOf[u.id] ?? []).map((l) => l.child).filter((c) => c in gen && gen[c] === gen[id]).sort(byBirth(ix))
        : [id];
      key[id] = base + kids.indexOf(id) * 0.001; // keep each couple's children together, in birth order
      return base + (kids.indexOf(id) - (kids.length - 1) / 2) * V4.S;
    };
    gens.forEach((g) => {
      const row = rows[g]!;
      row.forEach((id) => {
        const wish = anchorWish(id);
        desired[id] = id in view.pinned ? view.pinned[id]! : prevX && id in prevX ? prevX[id]! : wish;
        const structural = !!via[id] && (via[id]!.rel === 'parent' || via[id]!.rel === 'child');
        if (!(id in key) || id in view.pinned || (!structural && prevX && id in prevX)) key[id] = desired[id]!;
        // Anyone whose parents are on screen is ordered under those parents, however they
        // were revealed (as a child, a sibling or a partner), in birth order.
        const pl = chosenLink(ix, view, id);
        const pu = pl ? ix.unionById[pl.union] : undefined;
        const ups = pu ? unionPartners(ix, pu).filter((p) => p in gen && gen[p] === g - 1) : [];
        if (pu && ups.length && !(id in view.pinned)) {
          const sibs = (ix.childLinksOf[pu.id] ?? []).map((l) => l.child).filter((c) => c in gen && gen[c] === g).sort(byBirth(ix));
          key[id] = ups.reduce((t, p) => t + at(p), 0) / ups.length + sibs.indexOf(id) * 0.001;
        }
      });
      // Couples are a unit: partners in this row share one sort key, so nothing lands between them.
      const inRow = new Set(row), group: Record<string, string> = {};
      const find = (q: string): string => (group[q] === q ? q : (group[q] = find(group[q]!)));
      row.forEach((id) => {
        group[id] = id;
      });
      const partnersInRow = (id: string) => rel(id).partners.filter((q) => inRow.has(q));
      row.forEach((id) => partnersInRow(id).forEach((q) => {
        group[find(q)] = find(id);
      }));
      const members: Record<string, string[]> = {};
      row.forEach((id) => {
        (members[find(id)] = members[find(id)] || []).push(id);
      });
      Object.values(members).forEach((ms) => {
        if (ms.length < 2) return;
        const k = ms.reduce((t, q) => t + key[q]!, 0) / ms.length;
        let ordered = ms.slice().sort((a, b) => desired[a]! - desired[b]!);
        // Someone with several partners: the partner on the path to the center stays beside
        // them, and further marriages extend outward, away from the center person.
        const hub = ms.find((q) => partnersInRow(q).length > 1);
        if (hub) {
          const ps = partnersInRow(hub), v = via[hub];
          let main: string | null = null;
          if (v && v.rel === 'partner' && ps.includes(v.from)) main = v.from;
          if (!main && v && v.rel === 'parent') {
            const l = chosenLink(ix, view, v.from);
            main = l ? (unionPartners(ix, ix.unionById[l.union]).find((q) => q !== hub && ps.includes(q)) ?? null) : null;
          }
          main = main || ps[0]!;
          const others = ps.filter((q) => q !== main);
          const outward = at(hub) - at(view.center) >= 0;
          const core = outward ? [main, hub, ...others] : [...others.reverse(), hub, main];
          ordered = [...core, ...ordered.filter((q) => !core.includes(q))];
        }
        ordered.forEach((q, i) => {
          key[q] = k + i * 0.001;
        });
      });
      const tight = (a: string, b: string) => find(a) === find(b);
      Object.assign(x, resolve(row, desired, key, tight));
    });
    return x;
  };
  const x = pass(pass(null));
  const pos: Positions = {};
  order.forEach((id) => {
    pos[id] = { x: x[id]!, y: gen[id]! * V4.ROW };
  });
  return pos;
}

/* ------------------------------------------------------------
   EDGES, from laid-out positions (center of card = x, top = y)
   ------------------------------------------------------------ */
export type Edge =
  | { key: string; kind: 'dot'; cx: number; cy: number }
  | { key: string; kind: string; d: string };

export function edges(ix: TreeIndex, view: View, graph: Graph, pos: Positions): Edge[] {
  const { gen, via } = graph;
  const out: Edge[] = [];
  interface Bus {
    ux: number;
    uy: number;
    kids: { id: string; child: string; kind: string }[];
    y: number;
    lo: number;
    hi: number;
  }
  const buses: Bus[] = [];
  const seenUnion = new Set<string>();
  Object.keys(pos).forEach((pid) => (ix.partnerIn[pid] ?? []).forEach((u) => {
    if (seenUnion.has(u.id)) return;
    seenUnion.add(u.id);
    const ps = unionPartners(ix, u).filter((p) => pos[p]);
    if (!ps.length) return;
    let ux: number, uy: number;
    if (ps.length === 2 && gen[ps[0]!] === gen[ps[1]!]) {
      const [l, r] = ps.slice().sort((a, b) => pos[a]!.x - pos[b]!.x) as [string, string];
      const y = pos[l]!.y + V4.H / 2;
      const x1 = pos[l]!.x + V4.W / 2, x2 = pos[r]!.x - V4.W / 2;
      out.push({ key: 'p' + u.id, kind: 'partner', d: `M${x1} ${y - 3} H${x2} M${x1} ${y + 3} H${x2}` }); // "=" marks a marriage
      ux = (pos[l]!.x + pos[r]!.x) / 2;
      uy = y;
      out.push({ key: 'm' + u.id, kind: 'dot', cx: ux, cy: uy });
    } else {
      const p = ps[0]!;
      ux = pos[p]!.x;
      uy = pos[p]!.y + V4.H;
    }
    const kids = (ix.childLinksOf[u.id] ?? []).filter((l) => pos[l.child] && gen[l.child] === gen[ps[0]!]! + 1);
    if (kids.length) {
      const xs = [ux, ...kids.map((l) => pos[l.child]!.x)];
      buses.push({ ux, uy, kids, y: pos[kids[0]!.child]!.y, lo: Math.min(...xs), hi: Math.max(...xs) });
    }
  }));
  // Each family's horizontal gets its own lane when it would overlap another family's in
  // the same gap, so lines may cross but never merge into one rail.
  const lanesByRow: Record<number, number[]> = {};
  buses.sort((a, b) => a.lo - b.lo).forEach((bus) => {
    const lanes = (lanesByRow[bus.y] = lanesByRow[bus.y] || []);
    let lane = lanes.findIndex((end) => end < bus.lo - 12);
    if (lane < 0) {
      lane = lanes.length;
      lanes.push(bus.hi);
    } else lanes[lane] = bus.hi;
    const busY = bus.y - 22 - lane * 10;
    bus.kids.forEach((l) => {
      const c = pos[l.child]!;
      const chosen = chosenLink(ix, view, l.child)?.id === l.id;
      out.push({ key: 'c' + l.id, kind: l.kind + (chosen ? '' : ' is-alt'), d: `M${bus.ux} ${bus.uy} V${busY} H${c.x} V${c.y}` });
    });
  });
  // siblings shown without their parents: a light bracket over their tops
  Object.keys(pos).forEach((id) => {
    const v = via[id];
    if (!v || v.rel !== 'sibling') return;
    const link = chosenLink(ix, view, id);
    const ps = link ? unionPartners(ix, ix.unionById[link.union]).filter((p) => pos[p]) : [];
    if (ps.length) return;
    const a = pos[v.from]!, b = pos[id]!, y = a.y - 16;
    out.push({ key: 's' + id, kind: 'sib', d: `M${a.x} ${a.y} V${y} H${b.x} V${b.y}` });
  });
  return out;
}

// Which side of a card partners and siblings are on (or would go): read from the layout.
export function sides(r: Relatives, me: number, target: Positions): { partners: 'left' | 'right'; siblings: 'left' | 'right' } {
  const firstShown = (ids: string[]) => ids.find((q) => target[q]);
  const p = firstShown(r.partners), sb = firstShown(r.siblings);
  const partners = p ? (target[p]!.x < me ? 'left' : 'right') : 'right';
  const siblings = sb ? (target[sb]!.x < me ? 'left' : 'right') : partners === 'left' ? 'right' : 'left';
  return { partners, siblings };
}
