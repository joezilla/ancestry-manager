/**
 * Story 18.2 — derive the tree explorer's graph model from Person frontmatter.
 *
 * The explorer (TREE_VIEW_V4_SPEC §2) works on three records:
 *   Person { id, given, surname, birth, death, sex, surety, sources, hints, places, added }
 *   Union  { id, a, b }                       a couple; either side may be unknown (null)
 *   Link   { id, child, union, kind, note }   child -> parent set, kind birth|adoptive|candidate
 *
 * The canonical store has no Union entity: relationships are person-to-person
 * edges in each Person's `relations[]`, recorded per direction and not
 * auto-mirrored (SPEC §11). This module turns a set of loaded Person files
 * into the explorer's records:
 *
 *   - Parent edges are merged from BOTH directions (a child's `parent` edge and
 *     a parent's `child` edge), so a relation recorded on one side only is
 *     still seen whenever either file is loaded.
 *   - A child's parents become parent sets ("unions"): two or fewer parents
 *     form one set; with more, parents are paired by spouse/partner edges
 *     (same pedigree first), and anyone left over gets a single-parent set.
 *   - Every spouse/partner pair is a union, with or without children.
 *   - A link's kind is the weakest pedigree among its parents' edges
 *     (candidate > adoptive > birth); its note is the relation's `reasoning`.
 *   - Union and link ids are derived from person ids, so they are stable
 *     across reloads and a saved view's parent choice keeps pointing at the
 *     same set while the set's members are unchanged.
 *
 * Pure: no I/O. The route supplies loaded frontmatter plus lookups.
 */

export type Pedigree = 'birth' | 'adoptive' | 'candidate';
export type Surety = 'certain' | 'high' | 'medium' | 'low' | 'negligible';

export interface TreePersonOut {
  id: string;
  given: string;
  surname: string;
  birth: string | null;
  death: string | null;
  sex: 'm' | 'f' | 'u';
  surety?: Surety;
  sources: number;
  hints?: number;
  birthPlace?: string;
  deathPlace?: string;
  added?: string;
  /** Profile photo: data-repo-relative image path (served by /api/attachment). */
  portrait?: string;
  /** Story 26.4 — the portrait's Attachment id (attachment-based portraits; the only handle for blob records, which have no path). */
  portrait_attachment_id?: string;
}
export interface TreeUnionOut {
  id: string;
  a: string | null;
  b: string | null;
}
export interface TreeLinkOut {
  id: string;
  child: string;
  union: string;
  kind: Pedigree;
  note?: string;
}
export interface TreeGraphOut {
  people: TreePersonOut[];
  unions: TreeUnionOut[];
  links: TreeLinkOut[];
}

/** Minimal view of a Person frontmatter this module reads. */
export interface PersonFm {
  id: string;
  display_name?: unknown;
  sex?: unknown;
  living?: unknown;
  created?: unknown;
  conclusions?: unknown;
  relations?: unknown;
  /** Legacy portrait: a basename under attachments/img/. */
  portrait_attachment_id?: unknown;
  attachments?: unknown;
}

interface RelationLike {
  kind?: unknown;
  other_id?: unknown;
  pedigree?: unknown;
  reasoning?: unknown;
  evidence_refs?: unknown;
}

export interface DeriveLookups {
  /** Place id -> display name (from the index). */
  placeName: (placeId: string) => string | undefined;
  /** Person id -> number of proposed AI writes awaiting review ("hints"). */
  hints: (personId: string) => number;
  /** Current year, for the "probably still living" heuristic. */
  currentYear: number;
  /** Person id -> resolved profile photo path, if any (see portraitCandidates). */
  portrait?: (personId: string) => string | undefined;
  /** Story 26.4 — person id -> the portrait's Attachment id, when it comes from an Attachment. */
  portraitAttachment?: (personId: string) => string | undefined;
}

const SAFE_BASENAME = /^[A-Za-z0-9._-]+\.[A-Za-z0-9]+$/;

/**
 * Where a person's profile photo may be, in the order the person page header
 * uses: the explicitly set portrait (legacy basename under attachments/img/),
 * then Attachments bound with role 'portrait'. The route resolves the
 * attachment ids to file paths (they need a file read).
 */
export function portraitCandidates(fm: PersonFm): { legacyPath?: string; attachmentIds: string[] } {
  const legacy = fm.portrait_attachment_id;
  const legacyPath =
    typeof legacy === 'string' && SAFE_BASENAME.test(legacy) ? `attachments/img/${legacy}` : undefined;
  const attachmentIds = Array.isArray(fm.attachments)
    ? (fm.attachments as Array<{ attachment_id?: unknown; role?: unknown }>)
        .filter((a) => a && a.role === 'portrait' && typeof a.attachment_id === 'string')
        .map((a) => a.attachment_id as string)
    : [];
  return { ...(legacyPath ? { legacyPath } : {}), attachmentIds };
}

const PEDIGREE_RANK: Record<Pedigree, number> = { birth: 0, adoptive: 1, candidate: 2 };
const SURETY_RANK: Record<string, number> = { certain: 5, high: 4, medium: 3, low: 2, negligible: 1 };
const SURETY_VALUES = new Set(['certain', 'high', 'medium', 'low', 'negligible']);
export const BORN_FACTS = new Set(['born', 'birth']);
export const DIED_FACTS = new Set(['died', 'death']);

function relationsOf(fm: PersonFm): RelationLike[] {
  return Array.isArray(fm.relations) ? (fm.relations as RelationLike[]) : [];
}
function pedigreeOf(r: RelationLike): Pedigree {
  return r.pedigree === 'adoptive' || r.pedigree === 'candidate' ? r.pedigree : 'birth';
}
const isPersonId = (v: unknown): v is string => typeof v === 'string' && v.startsWith('P-');

/* ------------------------------------------------------------
   Edge extraction (both directions)
   ------------------------------------------------------------ */
export interface ParentEdge {
  pedigree: Pedigree;
  note?: string;
  /** true when read from the child's own file (preferred source of truth). */
  fromChild: boolean;
}

/** childId -> parentId -> edge, merged from both directions. */
export function collectParentEdges(files: Map<string, PersonFm>): Map<string, Map<string, ParentEdge>> {
  const out = new Map<string, Map<string, ParentEdge>>();
  const put = (child: string, parent: string, e: ParentEdge) => {
    if (child === parent) return;
    let m = out.get(child);
    if (!m) out.set(child, (m = new Map()));
    const prev = m.get(parent);
    // The child's own record wins; otherwise keep the first seen.
    if (!prev || (e.fromChild && !prev.fromChild)) m.set(parent, e);
  };
  for (const [id, fm] of files) {
    for (const r of relationsOf(fm)) {
      if (!isPersonId(r.other_id)) continue;
      const note = typeof r.reasoning === 'string' && r.reasoning.trim() ? r.reasoning.trim() : undefined;
      const edge = (fromChild: boolean): ParentEdge => ({
        pedigree: pedigreeOf(r),
        fromChild,
        ...(note !== undefined ? { note } : {}),
      });
      if (r.kind === 'parent') put(id, r.other_id, edge(true));
      else if (r.kind === 'child') put(r.other_id, id, edge(false));
    }
  }
  return out;
}

/** Sorted "a|b" keys of every spouse/partner pair seen in either file. */
export function collectPartnerPairs(files: Map<string, PersonFm>): Set<string> {
  const out = new Set<string>();
  for (const [id, fm] of files) {
    for (const r of relationsOf(fm)) {
      if ((r.kind === 'spouse' || r.kind === 'partner') && isPersonId(r.other_id) && r.other_id !== id) {
        out.add(pairKey(id, r.other_id));
      }
    }
  }
  return out;
}
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
export const unionIdFor = (parents: string[]): string => {
  const s = [...parents].sort();
  return s.length >= 2 ? `U:${s[0]}|${s[1]}` : `U:${s[0]}|_`;
};
export const linkIdFor = (child: string, unionId: string) => `${child}>${unionId}`;

/** Group a child's parents into parent sets. */
export function groupParents(
  parents: Map<string, ParentEdge>,
  partnerPairs: Set<string>,
): string[][] {
  const ids = [...parents.keys()].sort();
  if (ids.length <= 2) return [ids];
  const left = new Set(ids);
  const groups: string[][] = [];
  // Pair by recorded partnership, preferring pairs that share a pedigree.
  const candidates: Array<[string, string, number]> = [];
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i]!, b = ids[j]!;
      if (!partnerPairs.has(pairKey(a, b))) continue;
      const same = parents.get(a)!.pedigree === parents.get(b)!.pedigree ? 0 : 1;
      candidates.push([a, b, same]);
    }
  candidates.sort((x, y) => x[2] - y[2] || x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]));
  for (const [a, b] of candidates) {
    if (left.has(a) && left.has(b)) {
      groups.push([a, b]);
      left.delete(a);
      left.delete(b);
    }
  }
  for (const p of [...left].sort()) groups.push([p]);
  return groups;
}

/* ------------------------------------------------------------
   Person fields
   ------------------------------------------------------------ */
/** "Walsh, Patrick (1832–1908)" -> { given: "Patrick", surname: "Walsh" }. */
export function splitDisplayName(displayName: unknown): { given: string; surname: string } {
  const raw = typeof displayName === 'string' ? displayName : '';
  const name = raw.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const comma = name.indexOf(',');
  if (comma > 0) {
    return { surname: name.slice(0, comma).trim(), given: name.slice(comma + 1).trim() };
  }
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { given: words[0] ?? '', surname: '' };
  return { given: words.slice(0, -1).join(' '), surname: words[words.length - 1]! };
}

interface ConclusionLike {
  fact?: unknown;
  value?: unknown;
  surety?: unknown;
  preferred?: unknown;
  evidence_refs?: unknown;
}
function conclusionsOf(fm: PersonFm): ConclusionLike[] {
  return Array.isArray(fm.conclusions) ? (fm.conclusions as ConclusionLike[]) : [];
}
/** Preferred conclusion for a fact: preferred flag, else highest surety, else first. */
export function pickPreferred(cs: ConclusionLike[], facts: Set<string>): ConclusionLike | undefined {
  const m = cs.filter((c) => typeof c.fact === 'string' && facts.has(c.fact));
  if (m.length === 0) return undefined;
  return (
    m.find((c) => c.preferred === true) ??
    [...m].sort((a, b) => (SURETY_RANK[String(b.surety)] ?? 0) - (SURETY_RANK[String(a.surety)] ?? 0))[0]
  );
}

const GEDCOM_PREFIX: Array<[RegExp, string]> = [
  [/^(ABT|EST|CAL)\.?\s+/i, 'c. '],
  [/^BEF\.?\s+/i, 'bef. '],
  [/^AFT\.?\s+/i, 'aft. '],
];
const year = (s: unknown): string | null => {
  const m = String(s ?? '').match(/\d{4}/);
  return m ? m[0] : null;
};

/**
 * Compact display text for a date value, in the explorer's style ("1832",
 * "c. 1800", "bef. 1850", "1840–1845"). Accepts a structured DateValue, a
 * GEDCOM-import event object `{date, place_text, place_ref}` or a plain string.
 */
export function formatDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return formatDateText(value);
  if (typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  switch (v.precision) {
    case 'exact':
      return year(v.value);
    case 'circa': {
      const y = year(v.value);
      return y ? `c. ${y}` : null;
    }
    case 'before': {
      const y = year(v.value);
      return y ? `bef. ${y}` : null;
    }
    case 'after': {
      const y = year(v.value);
      return y ? `aft. ${y}` : null;
    }
    case 'between': {
      const a = year(v.from), b = year(v.to);
      return a && b ? (a === b ? a : `${a}–${b}`) : (a ?? b);
    }
  }
  if (typeof v.date === 'string') return formatDateText(v.date);
  if (v.date && typeof v.date === 'object') return formatDate(v.date);
  return null;
}
function formatDateText(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  const bet = /^BET\.?\s+(.+?)\s+AND\s+(.+)$/i.exec(t);
  if (bet) {
    const a = year(bet[1]), b = year(bet[2]);
    return a && b ? `${a}–${b}` : (a ?? b);
  }
  for (const [re, prefix] of GEDCOM_PREFIX) {
    if (re.test(t)) {
      const y = year(t);
      return y ? `${prefix}${y}` : null;
    }
  }
  return year(t) ?? t.slice(0, 24);
}

function placeOf(value: unknown, lookups: DeriveLookups): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.place_text === 'string' && v.place_text.trim()) return v.place_text.trim();
  if (typeof v.place_ref === 'string') return lookups.placeName(v.place_ref);
  return undefined;
}

/** Distinct sources cited by any conclusion or relation (evidence refs are `S-…#EV-…`). */
export function countSources(fm: PersonFm): number {
  const ids = new Set<string>();
  const add = (refs: unknown) => {
    if (!Array.isArray(refs)) return;
    for (const r of refs) if (typeof r === 'string') ids.add(r.split('#')[0]!);
  };
  conclusionsOf(fm).forEach((c) => add(c.evidence_refs));
  relationsOf(fm).forEach((r) => add(r.evidence_refs));
  ids.delete('');
  return ids.size;
}

export function toTreePerson(fm: PersonFm, lookups: DeriveLookups): TreePersonOut {
  const { given, surname } = splitDisplayName(fm.display_name);
  const cs = conclusionsOf(fm);
  const born = pickPreferred(cs, BORN_FACTS);
  const died = pickPreferred(cs, DIED_FACTS);
  const name = pickPreferred(cs, new Set(['name']));
  const birth = born ? formatDate(born.value) : null;
  let death = died ? formatDate(died.value) : null;
  if (!death) {
    // `null` renders as "living". Only claim that when the record says so, or
    // when the person was born recently enough to plausibly be alive.
    const by = year(birth);
    const plausiblyAlive = by !== null && Number(by) > lookups.currentYear - 100;
    death = fm.living === true || (fm.living !== false && plausiblyAlive) ? null : '?';
  }
  const suretyRaw = born?.surety ?? name?.surety;
  const surety = typeof suretyRaw === 'string' && SURETY_VALUES.has(suretyRaw) ? (suretyRaw as Surety) : undefined;
  const hints = lookups.hints(fm.id);
  const birthPlace = born ? placeOf(born.value, lookups) : undefined;
  const deathPlace = died ? placeOf(died.value, lookups) : undefined;
  return {
    id: fm.id,
    given,
    surname,
    birth,
    death,
    sex: fm.sex === 'male' ? 'm' : fm.sex === 'female' ? 'f' : 'u',
    ...(surety ? { surety } : {}),
    sources: countSources(fm),
    ...(hints > 0 ? { hints } : {}),
    ...(birthPlace ? { birthPlace } : {}),
    ...(deathPlace ? { deathPlace } : {}),
    ...(typeof fm.created === 'string' ? { added: fm.created } : {}),
    ...(lookups.portrait?.(fm.id) ? { portrait: lookups.portrait(fm.id)! } : {}),
    ...(lookups.portraitAttachment?.(fm.id) ? { portrait_attachment_id: lookups.portraitAttachment(fm.id)! } : {}),
  };
}

/* ------------------------------------------------------------
   Graph
   ------------------------------------------------------------ */
export function deriveGraph(files: Map<string, PersonFm>, lookups: DeriveLookups): TreeGraphOut {
  const parentEdges = collectParentEdges(files);
  const partnerPairs = collectPartnerPairs(files);
  const unions = new Map<string, TreeUnionOut>();
  const links = new Map<string, TreeLinkOut>();
  const ensureUnion = (parents: string[]) => {
    const s = [...parents].sort();
    const id = unionIdFor(s);
    if (!unions.has(id)) unions.set(id, { id, a: s[0] ?? null, b: s[1] ?? null });
    return id;
  };
  for (const [child, parents] of parentEdges) {
    for (const group of groupParents(parents, partnerPairs)) {
      const unionId = ensureUnion(group);
      const edges = group.map((p) => parents.get(p)!);
      const kind = edges.reduce<Pedigree>((k, e) => (PEDIGREE_RANK[e.pedigree] > PEDIGREE_RANK[k] ? e.pedigree : k), 'birth');
      const note = edges.find((e) => e.fromChild && e.note)?.note ?? edges.find((e) => e.note)?.note;
      const id = linkIdFor(child, unionId);
      links.set(id, { id, child, union: unionId, kind, ...(note !== undefined ? { note } : {}) });
    }
  }
  for (const key of partnerPairs) ensureUnion(key.split('|'));
  const people = [...files.values()].map((fm) => toTreePerson(fm, lookups));
  return {
    people,
    unions: [...unions.values()].sort((x, y) => x.id.localeCompare(y.id)),
    links: [...links.values()].sort((x, y) => x.id.localeCompare(y.id)),
  };
}

/* ------------------------------------------------------------
   Which files to load
   ------------------------------------------------------------ */
/** Direct neighbours of a person by parent/child/spouse/partner edge (one file's view). */
export function directNeighbours(fm: PersonFm): { parents: string[]; children: string[]; partners: string[] } {
  const parents: string[] = [], children: string[] = [], partners: string[] = [];
  for (const r of relationsOf(fm)) {
    if (!isPersonId(r.other_id) || r.other_id === fm.id) continue;
    if (r.kind === 'parent') parents.push(r.other_id);
    else if (r.kind === 'child') children.push(r.other_id);
    else if (r.kind === 'spouse' || r.kind === 'partner') partners.push(r.other_id);
  }
  return { parents, children, partners };
}
