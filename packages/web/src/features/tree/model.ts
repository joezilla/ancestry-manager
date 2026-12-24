/**
 * Tree explorer v4 — data model, relatives, generations and view state.
 *
 * Faithful TypeScript port of the reference implementation
 * `docs/design/rootline-app/TreeExplorer-v4.jsx` (spec: TREE_VIEW_V4_SPEC.md,
 * §2–§4 and §7 "Saved views"). Function boundaries, ordering rules and
 * constants match the reference one-for-one; keep them that way so the two
 * can be diffed when the design changes.
 *
 * Pure: no React, no DOM, no I/O.
 */

/* ------------------------------------------------------------
   DATA MODEL (spec §2)
   people: facts about a person
   unions: a couple (either side may be null)
   links:  child-to-union, with a kind: birth | adoptive | candidate
   ------------------------------------------------------------ */
export type Surety = 'certain' | 'high' | 'medium' | 'low' | 'negligible';
export type LinkKind = 'birth' | 'adoptive' | 'candidate';

export interface TreePerson {
  id: string;
  given: string;
  surname: string;
  maiden?: string;
  /** Free-form date text ("c. 1800", "1832", "1832-04-02"); the first 4-digit run is the sort year. */
  birth?: string | number | null;
  death?: string | number | null;
  sex: 'm' | 'f' | 'u';
  surety?: Surety;
  sources: number;
  hints?: number;
  birthPlace?: string;
  deathPlace?: string;
  unknown?: boolean;
  /** ISO timestamp the record was created; drives "new since saved". */
  added?: string;
  /** Profile photo path (data-repo relative), served by /api/attachment: a legacy filename portrait, or a git record's path. */
  portrait?: string;
  /** Story 26.4 — the role-`portrait` Attachment record's id (set for git and blob records; absent for a legacy filename portrait). */
  portrait_attachment_id?: string;
}
export interface TreeUnion {
  id: string;
  a: string | null;
  b: string | null;
}
export interface TreeLink {
  id: string;
  child: string;
  union: string;
  kind: LinkKind;
  note?: string;
}
export interface TreeData {
  people: TreePerson[];
  unions: TreeUnion[];
  links: TreeLink[];
}

/* ------------------------------------------------------------
   VIEW STATE (spec §3) — what you chose to show, never coordinates
   ------------------------------------------------------------ */
export interface View {
  center: string;
  visible: string[];
  /** childId -> linkId: which parent set to follow where there's more than one. */
  parentChoice: Record<string, string>;
  /** personId -> x: cards the user dragged sideways. */
  pinned: Record<string, number>;
  zoom: number;
  notes: string;
}
export interface SavedView {
  id: string;
  name: string;
  savedAt: string;
  view: View;
  edited?: boolean;
}

/* ------------------------------------------------------------
   INDEX: one pass over the data
   ------------------------------------------------------------ */
export interface TreeIndex {
  byId: Record<string, TreePerson>;
  unionById: Record<string, TreeUnion>;
  partnerIn: Record<string, TreeUnion[]>;
  parentLinks: Record<string, TreeLink[]>;
  childLinksOf: Record<string, TreeLink[]>;
}

export const yearOf = (p: TreePerson | undefined): number => {
  const m = String(p?.birth ?? '').match(/\d{4}/);
  return m ? +m[0] : 9999;
};
export const byBirth =
  (ix: TreeIndex) =>
  (x: string, y: string): number =>
    yearOf(ix.byId[x]) - yearOf(ix.byId[y]);

const LINK_ORDER: Record<LinkKind, number> = { birth: 0, adoptive: 1, candidate: 2 };

export function buildIndex(people: TreePerson[], unions: TreeUnion[], links: TreeLink[]): TreeIndex {
  const byId: Record<string, TreePerson> = {};
  const unionById: Record<string, TreeUnion> = {};
  const partnerIn: Record<string, TreeUnion[]> = {};
  const parentLinks: Record<string, TreeLink[]> = {};
  const childLinksOf: Record<string, TreeLink[]> = {};
  people.forEach((p) => {
    byId[p.id] = p;
    partnerIn[p.id] = [];
    parentLinks[p.id] = [];
  });
  unions.forEach((u) => {
    unionById[u.id] = u;
    childLinksOf[u.id] = [];
    [u.a, u.b].forEach((id) => {
      if (id) partnerIn[id]?.push(u);
    });
  });
  links.forEach((l) => {
    if (byId[l.child] && unionById[l.union]) {
      parentLinks[l.child]!.push(l);
      childLinksOf[l.union]!.push(l);
    }
  });
  Object.values(parentLinks).forEach((arr) => arr.sort((x, y) => LINK_ORDER[x.kind] - LINK_ORDER[y.kind]));
  return { byId, unionById, partnerIn, parentLinks, childLinksOf };
}

// The parent link a view follows for a child: the view's choice, else birth, else adoptive, else the first candidate.
export function chosenLink(ix: TreeIndex, view: Pick<View, 'parentChoice'>, id: string): TreeLink | null {
  const ls = ix.parentLinks[id] ?? [];
  return ls.find((l) => l.id === view.parentChoice[id]) ?? ls[0] ?? null;
}
export const unionPartners = (ix: TreeIndex, u: TreeUnion | undefined): string[] =>
  u ? [u.a, u.b].filter((id): id is string => !!id && !!ix.byId[id]) : [];
export function fatherFirst(ix: TreeIndex, u: TreeUnion | undefined): string[] {
  const ps = unionPartners(ix, u);
  if (ps.length === 2 && (ix.byId[ps[0]!]!.sex === 'f' || ix.byId[ps[1]!]!.sex === 'm')) ps.reverse();
  return ps;
}

export interface Relatives {
  parents: string[];
  partners: string[];
  children: string[];
  siblings: string[];
}

// All relatives by direction, following the chosen parent link.
export function relatives(ix: TreeIndex, view: Pick<View, 'parentChoice'>, id: string): Relatives {
  const link = chosenLink(ix, view, id);
  const parents = link ? fatherFirst(ix, ix.unionById[link.union]) : [];
  const partners: string[] = [];
  const children: string[] = [];
  (ix.partnerIn[id] ?? []).forEach((u) => {
    const other = u.a === id ? u.b : u.a;
    if (other && ix.byId[other]) partners.push(other);
    (ix.childLinksOf[u.id] ?? []).forEach((l) => {
      if (!children.includes(l.child)) children.push(l.child);
    });
  });
  const siblings = link ? (ix.childLinksOf[link.union] ?? []).map((l) => l.child).filter((c) => c !== id) : [];
  return {
    parents,
    partners,
    children: children.sort(byBirth(ix)),
    siblings: siblings.sort(byBirth(ix)),
  };
}

/* ------------------------------------------------------------
   VISIBLE GRAPH: generations by breadth-first search from the center.
   Parent = one row up, child = one row down, partner and sibling = same row.
   The first path found sets a person's row; later paths become cross-links.
   ------------------------------------------------------------ */
export type Rel = 'partner' | 'parent' | 'child' | 'sibling';
export interface Via {
  from: string;
  rel: Rel;
}
export interface Graph {
  gen: Record<string, number>;
  via: Record<string, Via | null>;
  order: string[];
}

export function buildGraph(ix: TreeIndex, view: View): Graph {
  const vis = new Set(view.visible.filter((id) => ix.byId[id]));
  vis.add(view.center);
  const gen: Record<string, number> = { [view.center]: 0 };
  const via: Record<string, Via | null> = { [view.center]: null };
  const order = [view.center];
  for (let i = 0; i < order.length; i++) {
    const id = order[i]!;
    const r = relatives(ix, view, id);
    const visit = (q: string, dg: number, rel: Rel) => {
      if (!vis.has(q) || q in gen) return;
      gen[q] = gen[id]! + dg;
      via[q] = { from: id, rel };
      order.push(q);
    };
    r.partners.forEach((q) => visit(q, 0, 'partner'));
    r.parents.forEach((q) => visit(q, -1, 'parent'));
    r.children.forEach((q) => visit(q, 1, 'child'));
    r.siblings.forEach((q) => visit(q, 0, 'sibling'));
  }
  return { gen, via, order };
}

// After hiding, drop anyone no longer connected to the center.
export function prune(ix: TreeIndex, view: View): View {
  const g = buildGraph(ix, view);
  return { ...view, visible: view.visible.filter((id) => id in g.gen) };
}

/* ------------------------------------------------------------
   VIEW STATE and SAVED VIEWS
   A view records what you chose to show, not where things were drawn.
   ------------------------------------------------------------ */
export function neighborhood(ix: TreeIndex, view: Pick<View, 'parentChoice'>, id: string): string[] {
  const r = relatives(ix, view, id);
  return [...r.parents, ...r.partners, ...r.children, ...r.siblings];
}
export function startView(ix: TreeIndex, center: string): View {
  const base: View = { center, visible: [center], parentChoice: {}, pinned: {}, zoom: 0.9, notes: '' };
  return { ...base, visible: [center, ...neighborhood(ix, base, center)] };
}
// Relatives one step from anything on screen that were added to the tree after the view was saved.
// The server supplies each person's record-creation date as `added`; a person without one is
// treated as pre-existing (the reference prototype's V4_EPOCH).
export const EPOCH = '1970-01-01T00:00:00Z';
export function newSince(ix: TreeIndex, view: View, savedAt: string): Set<string> {
  const s = new Set<string>();
  view.visible.forEach((id) => {
    if (!ix.byId[id]) return;
    neighborhood(ix, view, id).forEach((q) => {
      if (!view.visible.includes(q) && (ix.byId[q]?.added ?? EPOCH) > savedAt) s.add(q);
    });
  });
  return s;
}

/* ------------------------------------------------------------
   PRESENTATION HELPERS
   ------------------------------------------------------------ */
export const displayName = (p: TreePerson | undefined): string =>
  !p ? '' : p.unknown ? 'Unknown partner' : `${p.given} ${p.surname}`.trim();
export const displayYears = (p: TreePerson): string =>
  p.unknown ? '' : `${p.birth ?? '?'} – ${p.death || 'living'}`;
export const initials = (p: TreePerson): string =>
  p.unknown ? '?' : ((p.given || '?')[0]! + ((p.surname || '')[0] || '')).toUpperCase();
export const SURETY_LABEL: Record<Surety, string> = {
  certain: 'Certain',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  negligible: 'Negligible',
};
export const KIND_LABEL: Record<LinkKind, string> = {
  birth: 'Birth parents',
  adoptive: 'Adoptive parents',
  candidate: 'Candidate parents',
};
