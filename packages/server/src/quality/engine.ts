/**
 * Story 23.1 / 23.6 — the tree-quality engine. Pure: no file or index access.
 *
 *   analyzeBase(input)        → per-person issues that don't depend on whose
 *                               tree it is (everything except no-parents)
 *   scoreArchive(base, home)  → lineage weights from the home person, the
 *                               per-person scores (red/amber/green), the
 *                               tree score and each check's impact
 */
import { collectParentEdges, portraitCandidates, splitDisplayName, type PersonFm } from '../tree/derive.js';
import { AREAS, CHECKS, CHECK_BY_ID, ragFor, type Area, type Rag } from './checks.js';
import { certainlyBefore, parseFactDate, hasDate, type ParsedDate } from './dates.js';

export interface Issue {
  check: string;
  person_id: string;
  detail: string;
  /** Records or parts it is about (P-…#CO-…, S-…#EV-…, AT-…, P-…). */
  refs: string[];
  /** The other person, for duplicates and parent problems. */
  other_id?: string;
}

export interface EvidenceMention {
  /** S-…#EV-… */
  ref: string;
  source_title: string;
}

export interface EngineInput {
  people: Map<string, PersonFm>;
  /** Person id → evidence items that name them (subject_refs). */
  evidenceBySubject: Map<string, EvidenceMention[]>;
  currentYear: number;
}

interface Fact {
  id: string;
  fact: string;
  value: unknown;
  surety?: string;
  preferred?: boolean;
  evidence_refs: string[];
  attachment_ids: string[];
}

export interface BasePerson {
  id: string;
  name: string;
  sex: 'male' | 'female' | null;
  birth: ParsedDate | null;
  death: ParsedDate | null;
  birthPlace: string | null;
  surname: string;
  hasPhoto: boolean;
  living: boolean;
  /** Birth-pedigree parents (either file's view). */
  parents: string[];
  children: string[];
  partners: string[];
  issues: Issue[];
  facts: number;
}

export interface BaseAnalysis {
  people: Map<string, BasePerson>;
  duplicatePairs: Array<{ a: string; b: string; score: number }>;
  counts: {
    facts: number;
    vitalFacts: number;
    vitalSourced: number;
    placesLinked: number;
    placesText: number;
    relations: number;
    withPhoto: number;
  };
  currentYear: number;
}

const BIRTH_FACTS = new Set(['birth', 'born', 'baptism', 'christening']);
const DEATH_FACTS = new Set(['death', 'died', 'burial', 'cremation']);
const VITAL_FACTS = new Set([...BIRTH_FACTS, ...DEATH_FACTS, 'marriage']);
const PLACE_FACTS = new Set([...VITAL_FACTS, 'residence']);
const SINGLE_EVENT_FACTS = ['birth', 'baptism', 'death', 'burial'];
const SURETY_RANK: Record<string, number> = { certain: 5, high: 4, medium: 3, low: 2, negligible: 1 };
const FACT_LABEL: Record<string, string> = {
  birth: 'Birth', born: 'Birth', baptism: 'Baptism', christening: 'Christening', death: 'Death', died: 'Death',
  burial: 'Burial', cremation: 'Cremation', marriage: 'Marriage', residence: 'Residence',
};
const label = (f: string) => FACT_LABEL[f] ?? f;
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const isPersonId = (v: unknown): v is string => typeof v === 'string' && /^P-[0-9A-HJKMNP-TV-Z]{26}$/.test(v);

function factsOf(fm: PersonFm): Fact[] {
  if (!Array.isArray(fm.conclusions)) return [];
  return (fm.conclusions as Array<Record<string, unknown>>)
    .filter((c) => c && typeof c.fact === 'string')
    .map((c) => ({
      id: typeof c.id === 'string' ? c.id : '',
      fact: c.fact as string,
      value: c.value,
      ...(typeof c.surety === 'string' ? { surety: c.surety } : {}),
      ...(c.preferred === true ? { preferred: true } : {}),
      evidence_refs: strArr(c.evidence_refs),
      attachment_ids: strArr(c.attachment_ids),
    }));
}

/** Preferred dated fact among `set`: preferred flag, then surety, then order of `set`. */
function bestDated(facts: Fact[], order: string[]): { fact: Fact; date: ParsedDate } | null {
  for (const f of order) {
    const cands = facts
      .filter((c) => c.fact === f)
      .map((c) => ({ fact: c, date: parseFactDate(c.value) }))
      .filter((x) => x.date.year !== null);
    if (!cands.length) continue;
    cands.sort(
      (a, b) =>
        Number(b.fact.preferred === true) - Number(a.fact.preferred === true) ||
        (SURETY_RANK[b.fact.surety ?? ''] ?? 0) - (SURETY_RANK[a.fact.surety ?? ''] ?? 0),
    );
    return cands[0]!;
  }
  return null;
}

function placeText(value: unknown): { text: string | null; linked: boolean } | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const text = typeof v.place_text === 'string' && v.place_text.trim() ? v.place_text.trim() : null;
  const linked = typeof v.place_ref === 'string' && v.place_ref.length > 0;
  if (!text && !linked) return null;
  return { text, linked };
}

function dateLabel(d: ParsedDate): string {
  if (d.year === null) return 'no date';
  if ((d.precision === 'day' || d.precision === 'month') && d.text) return d.text;
  if (d.precision === 'approx') return `c. ${d.year}`;
  if (d.precision === 'range') return `${d.year} (range)`;
  return String(d.year);
}
const precise = (d: ParsedDate) => d.precision === 'day' || d.precision === 'month';

/* ------------------------------------------------------------ names */

/** Normalised name key for duplicate detection ("Haußmann" ≈ "Hausmann"). */
function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z ]/g, ' ')
    .replace(/ph/g, 'f')
    .replace(/th/g, 't')
    .replace(/ck/g, 'k')
    .replace(/dt\b/g, 't')
    .replace(/(.)\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
/** Normalised given names, without initials. */
function givenTokens(given: string): string[] {
  return normName(given).split(' ').filter((t) => t.length > 1);
}
/** "John" ≈ "John W.", but "Johann Joachim Christian" ≠ "Johann Joachim Heinrich". */
export function givenCompatible(a: unknown, b: unknown): boolean {
  const ta = givenTokens(splitDisplayName(a).given);
  const tb = givenTokens(splitDisplayName(b).given);
  const [s, l] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  return s.every((t, i) => l[i] === t);
}

export function nameKey(displayName: unknown): string | null {
  const { given, surname } = splitDisplayName(displayName);
  const g = givenTokens(given)[0] ?? '';
  const s = normName(surname);
  if (!g || !s || /^(unknown|nn|unbekannt|n)$/.test(g) || /^(unknown|nn|unbekannt)$/.test(s)) return null;
  return `${s}|${g}`;
}

/* ------------------------------------------------------------ base */

export function analyzeBase(input: EngineInput): BaseAnalysis {
  const { people: files, evidenceBySubject, currentYear } = input;
  const edges = collectParentEdges(files);
  const birthParents = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  for (const [child, m] of edges) {
    for (const [parent, e] of m) {
      if (e.pedigree !== 'birth') continue;
      if (!birthParents.has(child)) birthParents.set(child, []);
      birthParents.get(child)!.push(parent);
      if (!childrenOf.has(parent)) childrenOf.set(parent, []);
      childrenOf.get(parent)!.push(child);
    }
  }
  const partnersOf = new Map<string, Set<string>>();
  const relKinds = new Map<string, Map<string, Set<string>>>(); // id -> other -> kinds (own file)
  for (const [id, fm] of files) {
    const m = new Map<string, Set<string>>();
    for (const r of Array.isArray(fm.relations) ? (fm.relations as Array<Record<string, unknown>>) : []) {
      if (!r || !isPersonId(r.other_id) || typeof r.kind !== 'string') continue;
      if (!m.has(r.other_id)) m.set(r.other_id, new Set());
      m.get(r.other_id)!.add(r.kind);
      if (r.kind === 'spouse' || r.kind === 'partner') {
        if (!partnersOf.has(id)) partnersOf.set(id, new Set());
        partnersOf.get(id)!.add(r.other_id);
        if (!partnersOf.has(r.other_id)) partnersOf.set(r.other_id, new Set());
        partnersOf.get(r.other_id)!.add(id);
      }
    }
    relKinds.set(id, m);
  }

  const counts = { facts: 0, vitalFacts: 0, vitalSourced: 0, placesLinked: 0, placesText: 0, relations: 0, withPhoto: 0 };
  const people = new Map<string, BasePerson>();

  // Pass 1: per-person facts.
  for (const [id, fm] of files) {
    const facts = factsOf(fm);
    const birth = bestDated(facts, ['birth', 'born', 'baptism', 'christening']);
    const death = bestDated(facts, ['death', 'died', 'burial', 'cremation']);
    const birthFact = facts.find((f) => f.fact === 'birth' || f.fact === 'born') ?? facts.find((f) => BIRTH_FACTS.has(f.fact));
    const bp = birthFact ? placeText(birthFact.value) : null;
    const sex = fm.sex === 'male' || fm.sex === 'female' ? fm.sex : null;
    const photo = portraitCandidates(fm);
    const hasPhoto = !!photo.legacyPath || photo.attachmentIds.length > 0;
    counts.facts += facts.length;
    counts.relations += relKinds.get(id)?.size ?? 0;
    if (hasPhoto) counts.withPhoto += 1;
    people.set(id, {
      id,
      name: typeof fm.display_name === 'string' ? fm.display_name : id,
      sex,
      birth: birth?.date ?? null,
      death: death?.date ?? null,
      birthPlace: bp?.text ? bp.text.split(',')[0]!.trim() : null,
      surname: splitDisplayName(fm.display_name).surname,
      hasPhoto,
      living: fm.living === true,
      parents: birthParents.get(id) ?? [],
      children: childrenOf.get(id) ?? [],
      partners: [...(partnersOf.get(id) ?? [])],
      issues: [],
      facts: facts.length,
    });
  }

  // Evidence cited by any person's facts or relations.
  const citedAnywhere = new Set<string>();
  for (const fm of files.values()) {
    for (const f of factsOf(fm)) f.evidence_refs.forEach((r) => citedAnywhere.add(r));
    for (const r of Array.isArray(fm.relations) ? (fm.relations as Array<Record<string, unknown>>) : []) strArr(r?.evidence_refs).forEach((x) => citedAnywhere.add(x));
  }

  // Pass 2: checks.
  for (const [id, fm] of files) {
    const p = people.get(id)!;
    const facts = factsOf(fm);
    const add = (check: string, detail: string, refs: string[] = [], other_id?: string) =>
      p.issues.push({ check, person_id: id, detail, refs, ...(other_id ? { other_id } : {}) });
    const ref = (f: Fact) => (f.id ? [`${id}#${f.id}`] : []);

    // --- Missing data
    const birthFacts = facts.filter((f) => BIRTH_FACTS.has(f.fact));
    if (birthFacts.length === 0) add('no-birth', 'No birth or baptism recorded');
    else if (!birthFacts.some((f) => hasDate(f.value) && parseFactDate(f.value).year !== null))
      add('no-birth', `${label(birthFacts[0]!.fact)} recorded without a date`, ref(birthFacts[0]!));
    const deathFacts = facts.filter((f) => DEATH_FACTS.has(f.fact));
    if (!p.living && !p.death && p.birth?.year && currentYear - p.birth.year > 110) {
      add(
        'no-death',
        deathFacts.length ? `${label(deathFacts[0]!.fact)} recorded without a date` : `Born ${dateLabel(p.birth)}; no death or burial recorded`,
        deathFacts.length ? ref(deathFacts[0]!) : [],
      );
    }
    if (!p.sex) add('no-sex', 'Sex not recorded');
    for (const f of facts) {
      if (VITAL_FACTS.has(f.fact)) {
        counts.vitalFacts += 1;
        if (f.evidence_refs.length > 0) counts.vitalSourced += 1;
        const d = parseFactDate(f.value);
        if (d.year !== null && (d.precision === 'year' || d.precision === 'approx' || d.precision === 'range')) {
          add('vague-date', `${label(f.fact)}: ${dateLabel(d)}${d.precision === 'year' ? ' (year only)' : ''}`, ref(f));
        }
        if (f.evidence_refs.length === 0) {
          add('unsourced-fact', `${label(f.fact)}${d.year !== null ? ` (${dateLabel(d)})` : ''} has no source`, ref(f));
        }
      }
      if (PLACE_FACTS.has(f.fact)) {
        const pl = placeText(f.value);
        if (pl) {
          if (pl.linked) counts.placesLinked += 1;
          else {
            counts.placesText += 1;
            add('place-unlinked', `${label(f.fact)}: ${pl.text} (text only)`, ref(f));
          }
        }
      }
    }

    // --- Inconsistencies (own dates)
    if (p.birth?.year != null && p.death?.year != null) {
      if (certainlyBefore(p.death, p.birth)) add('death-before-birth', `Born ${dateLabel(p.birth)}, died ${dateLabel(p.death)}`);
      else if (p.death.year - p.birth.year > 110)
        add('lifespan', `Born ${dateLabel(p.birth)}, died ${dateLabel(p.death)}: ${p.death.year - p.birth.year} years`);
    }
    for (const f of SINGLE_EVENT_FACTS) {
      const same = facts.filter((c) => c.fact === f);
      const years = new Set(same.map((c) => parseFactDate(c.value).year).filter((y): y is number => y !== null));
      if (years.size > 1 && same.filter((c) => c.preferred === true).length !== 1) {
        add('conflicting-facts', `${label(f)}: ${[...years].sort().join(' vs ')}`, same.flatMap(ref));
      }
    }
    // --- Parents
    const parents = p.parents.map((pid) => people.get(pid)).filter((x): x is BasePerson => !!x);
    for (const q of parents) {
      const role = q.sex === 'female' ? 'Mother' : q.sex === 'male' ? 'Father' : 'Parent';
      if (p.birth?.year != null && q.birth?.year != null) {
        const age = p.birth.year - q.birth.year;
        const [lo, hi] = q.sex === 'female' ? [12, 55] : q.sex === 'male' ? [14, 80] : [12, 80];
        if (age < lo || age > hi) add('parent-age', `${role} ${q.name} was ${age} at this birth`, [q.id], q.id);
      }
      if (p.birth?.year != null && q.death?.year != null) {
        // Mother: born after her death. Father (or unknown): more than ~9 months after,
        // i.e. at least the next year but one at year precision, or > 0.75 y when exact.
        const both = precise(p.birth) && precise(q.death);
        const after =
          q.sex === 'female'
            ? certainlyBefore(q.death, p.birth)
            : both
              ? p.birth.sort! - q.death.sort! > 0.75
              : certainlyBefore(q.death, p.birth, 1);
        if (after) add('born-after-parent-died', `Born ${dateLabel(p.birth)}, after ${role.toLowerCase()} ${q.name} died (${dateLabel(q.death)})`, [q.id], q.id);
      }
    }
    if (parents.length >= 2 && parents.every((q) => q.sex) && new Set(parents.map((q) => q.sex)).size === 1) {
      add('parents-same-sex', `Both parents recorded as ${parents[0]!.sex}`, parents.map((q) => q.id));
    }
    // --- Relations both ways
    const mine = relKinds.get(id)!;
    const RECIP: Record<string, string[]> = { parent: ['child'], child: ['parent'], spouse: ['spouse', 'partner'], partner: ['spouse', 'partner'], sibling: ['sibling'] };
    for (const [other, kinds] of mine) {
      const theirs = relKinds.get(other);
      if (!files.has(other)) {
        add('one-sided-relation', `Linked as ${[...kinds].join('/')} to a person who no longer exists (${other})`, [other], other);
        continue;
      }
      for (const k of kinds) {
        const want = RECIP[k];
        if (!want) continue;
        if (!want.some((w) => theirs?.get(id)?.has(w))) {
          add('one-sided-relation', `Lists ${people.get(other)?.name ?? other} as ${k}, but not the other way round`, [other], other);
        }
      }
    }

    // --- Evidence
    for (const f of SINGLE_EVENT_FACTS.concat(['marriage'])) {
      const same = facts.filter((c) => c.fact === f);
      if (same.length && same.every((c) => c.surety === 'low' || c.surety === 'negligible')) {
        add('low-surety', `${label(f)}: only ${same[0]!.surety}-confidence records`, same.flatMap(ref));
      }
    }
    const onFacts = new Set(facts.flatMap((f) => f.attachment_ids));
    for (const a of Array.isArray(fm.attachments) ? (fm.attachments as Array<Record<string, unknown>>) : []) {
      if (!a || typeof a.attachment_id !== 'string' || a.role !== 'supporting_scan') continue;
      if (!onFacts.has(a.attachment_id)) {
        const cap = typeof a.caption === 'string' && a.caption.trim() ? a.caption.trim() : a.attachment_id;
        add('media-not-on-fact', `${cap} is not linked to a fact`, [a.attachment_id]);
      }
    }
    for (const ev of evidenceBySubject.get(id) ?? []) {
      if (!citedAnywhere.has(ev.ref)) add('uncited-evidence', `${ev.source_title} names them, but nothing cites it`, [ev.ref]);
    }
  }

  // Pass 3: duplicates.
  const byKey = new Map<string, string[]>();
  for (const [id, fm] of files) {
    const k = nameKey(fm.display_name);
    if (!k) continue;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k)!.push(id);
  }
  const duplicatePairs: BaseAnalysis['duplicatePairs'] = [];
  for (const ids of byKey.values()) {
    if (ids.length < 2) continue;
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const a = people.get(ids[i]!)!, b = people.get(ids[j]!)!;
        if (a.birth?.year == null || b.birth?.year == null || Math.abs(a.birth.year - b.birth.year) > 2) continue;
        if (a.death?.year != null && b.death?.year != null && Math.abs(a.death.year - b.death.year) > 2) continue;
        if (a.sex && b.sex && a.sex !== b.sex) continue;
        if (!givenCompatible(files.get(a.id)!.display_name, files.get(b.id)!.display_name)) continue;
        const dndA = strArr(files.get(a.id)!['dnd_pair_ids' as keyof PersonFm]);
        const dndB = strArr(files.get(b.id)!['dnd_pair_ids' as keyof PersonFm]);
        if (dndA.includes(b.id) || dndB.includes(a.id)) continue;
        if (relKinds.get(a.id)?.has(b.id) || relKinds.get(b.id)?.has(a.id)) continue;
        let score = 1;
        if (a.parents.some((x) => b.parents.includes(x))) score += 1;
        if (a.partners.some((x) => b.partners.includes(x))) score += 1;
        duplicatePairs.push({ a: a.id, b: b.id, score });
        const desc = (o: BasePerson) => `${o.name}${o.birth?.year ? ` (b. ${dateLabel(o.birth)})` : ''}`;
        a.issues.push({ check: 'possible-duplicate', person_id: a.id, detail: `Same as ${desc(b)}?`, refs: [b.id], other_id: b.id });
        b.issues.push({ check: 'possible-duplicate', person_id: b.id, detail: `Same as ${desc(a)}?`, refs: [a.id], other_id: a.id });
      }
  }
  duplicatePairs.sort((x, y) => y.score - x.score);
  return { people, duplicatePairs, counts, currentYear };
}

/* ------------------------------------------------------------ scoring */

export type Lineage = 'home' | 'ancestor' | 'close' | 'other';
export const LINEAGE_WEIGHT: Record<Lineage, number> = { home: 1, ancestor: 1, close: 0.5, other: 0.15 };

export interface PersonScore {
  id: string;
  name: string;
  lineage: Lineage;
  /** Generations above home (ancestors only; 0 = home). */
  generation?: number;
  score: number;
  rag: Rag;
  areas: Record<Area, number>;
  issues: Issue[];
}

export interface CheckSummary {
  id: string;
  area: Area;
  title: string;
  hint: string;
  tab: string;
  people: number;
  issues: number;
  by_lineage: { ancestor: number; close: number; other: number };
  /** Tree-score points this check costs. */
  impact: number;
}

export interface QualityResult {
  home: { id: string | null; name: string | null };
  score: number;
  rag: Rag;
  areas: Record<Area, { score: number; people: number; issues: number }>;
  rag_counts: Record<Rag, number>;
  people_total: number;
  checks: CheckSummary[];
  duplicate_pairs: number;
  persons: Map<string, PersonScore>;
  /** Weakest first. */
  ranked: string[];
  shape: TreeShape;
}

export interface TreeShape {
  generations: Array<{ generation: number; known: number; possible: number }>;
  deepest_generation: number;
  earliest_ancestor: { id: string; name: string; year: number } | null;
  birth_years: { min: number | null; max: number | null };
  top_surnames: Array<{ name: string; people: number }>;
  top_places: Array<{ name: string; people: number }>;
  by_century: Array<{ century: number; people: number }>;
  ancestors_known: number;
}

function deductions(issues: Issue[]): { areas: Record<Area, number>; byCheck: Map<string, number> } {
  const n = new Map<string, number>();
  for (const i of issues) n.set(i.check, (n.get(i.check) ?? 0) + 1);
  const areas: Record<Area, number> = { missing: 0, inconsistent: 0, evidence: 0, duplicates: 0 };
  const byCheck = new Map<string, number>();
  for (const [check, count] of n) {
    const def = CHECK_BY_ID.get(check);
    if (!def) continue;
    const d = Math.min(def.cap, def.weight * count);
    byCheck.set(check, d);
    areas[def.area] += d;
  }
  return { areas, byCheck };
}

export function scoreArchive(base: BaseAnalysis, homeId: string | null): QualityResult {
  const home = homeId && base.people.has(homeId) ? homeId : null;
  // Lineage: ancestors by BFS over birth parents; close = their partners and children.
  const generation = new Map<string, number>();
  if (home) {
    generation.set(home, 0);
    const queue = [home];
    while (queue.length) {
      const id = queue.shift()!;
      for (const par of base.people.get(id)?.parents ?? []) {
        if (generation.has(par) || !base.people.has(par)) continue;
        generation.set(par, generation.get(id)! + 1);
        queue.push(par);
      }
    }
  }
  const lineage = new Map<string, Lineage>();
  for (const id of generation.keys()) lineage.set(id, id === home ? 'home' : 'ancestor');
  for (const id of generation.keys()) {
    const p = base.people.get(id)!;
    for (const x of [...p.partners, ...p.children]) if (!lineage.has(x) && base.people.has(x)) lineage.set(x, 'close');
  }

  const persons = new Map<string, PersonScore>();
  const rag_counts: Record<Rag, number> = { green: 0, amber: 0, red: 0 };
  const areaAcc: Record<Area, { w: number; people: number; issues: number }> = {
    missing: { w: 0, people: 0, issues: 0 },
    inconsistent: { w: 0, people: 0, issues: 0 },
    evidence: { w: 0, people: 0, issues: 0 },
    duplicates: { w: 0, people: 0, issues: 0 },
  };
  const checkAcc = new Map<string, CheckSummary>(
    CHECKS.map((c) => [c.id, { id: c.id, area: c.area, title: c.title, hint: c.hint, tab: c.tab, people: 0, issues: 0, by_lineage: { ancestor: 0, close: 0, other: 0 }, impact: 0 }]),
  );
  let wSum = 0, scoreSum = 0;
  for (const p of base.people.values()) {
    const lin = lineage.get(p.id) ?? 'other';
    const issues = [...p.issues];
    if ((lin === 'home' || lin === 'ancestor') && p.parents.length === 0) {
      issues.push({ check: 'no-parents', person_id: p.id, detail: 'No parents recorded: this line ends here', refs: [] });
    }
    const { areas: ded, byCheck } = deductions(issues);
    const areas = Object.fromEntries(AREAS.map((a) => [a, Math.max(0, 100 - ded[a])])) as Record<Area, number>;
    const score = Math.max(0, 100 - AREAS.reduce((s, a) => s + ded[a], 0));
    const rag = ragFor(score);
    rag_counts[rag] += 1;
    const w = LINEAGE_WEIGHT[lin];
    wSum += w;
    scoreSum += w * score;
    for (const a of AREAS) areaAcc[a].w += w * areas[a];
    const seenArea = new Set<Area>();
    for (const [check, d] of byCheck) {
      const s = checkAcc.get(check)!;
      s.people += 1;
      s.by_lineage[lin === 'home' ? 'ancestor' : lin] += 1;
      s.impact += w * d;
      seenArea.add(s.area);
    }
    for (const i of issues) {
      checkAcc.get(i.check)!.issues += 1;
      areaAcc[CHECK_BY_ID.get(i.check)!.area].issues += 1;
    }
    for (const a of seenArea) areaAcc[a].people += 1;
    persons.set(p.id, {
      id: p.id,
      name: p.name,
      lineage: lin,
      ...(generation.has(p.id) ? { generation: generation.get(p.id)! } : {}),
      score,
      rag,
      areas,
      issues,
    });
  }
  const total = wSum || 1;
  const checks = [...checkAcc.values()]
    .map((c) => ({ ...c, impact: Math.round((c.impact / total) * 10) / 10 }))
    .filter((c) => c.people > 0)
    .sort((a, b) => b.impact - a.impact || b.people - a.people);
  const score = Math.round(scoreSum / total);
  const ranked = [...persons.values()]
    .sort((a, b) => a.score - b.score || LINEAGE_WEIGHT[b.lineage] - LINEAGE_WEIGHT[a.lineage] || a.name.localeCompare(b.name))
    .map((p) => p.id);
  return {
    home: { id: home, name: home ? base.people.get(home)!.name : null },
    score,
    rag: ragFor(score),
    areas: Object.fromEntries(
      AREAS.map((a) => [a, { score: Math.round(areaAcc[a].w / total), people: areaAcc[a].people, issues: areaAcc[a].issues }]),
    ) as QualityResult['areas'],
    rag_counts,
    people_total: base.people.size,
    checks,
    duplicate_pairs: base.duplicatePairs.length,
    persons,
    ranked,
    shape: treeShape(base, generation),
  };
}

function top(counts: Map<string, number>, n: number) {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([name, people]) => ({ name, people }));
}

function treeShape(base: BaseAnalysis, generation: Map<string, number>): TreeShape {
  const perGen = new Map<number, number>();
  let deepest = 0;
  let earliest: TreeShape['earliest_ancestor'] = null;
  for (const [id, g] of generation) {
    if (g === 0) continue;
    perGen.set(g, (perGen.get(g) ?? 0) + 1);
    deepest = Math.max(deepest, g);
    const y = base.people.get(id)!.birth?.year;
    if (y != null && (!earliest || y < earliest.year)) earliest = { id, name: base.people.get(id)!.name, year: y };
  }
  const generations = [];
  for (let g = 1; g <= Math.min(10, Math.max(deepest, 4)); g++) {
    generations.push({ generation: g, known: Math.min(perGen.get(g) ?? 0, 2 ** g), possible: 2 ** g });
  }
  let min: number | null = null, max: number | null = null;
  const surnames = new Map<string, number>(), places = new Map<string, number>(), centuries = new Map<number, number>();
  for (const p of base.people.values()) {
    const y = p.birth?.year;
    if (y != null) {
      min = min === null ? y : Math.min(min, y);
      max = max === null ? y : Math.max(max, y);
      const c = Math.floor(y / 100) + 1;
      centuries.set(c, (centuries.get(c) ?? 0) + 1);
    }
    if (p.surname) surnames.set(p.surname, (surnames.get(p.surname) ?? 0) + 1);
    if (p.birthPlace) places.set(p.birthPlace, (places.get(p.birthPlace) ?? 0) + 1);
  }
  return {
    generations,
    deepest_generation: deepest,
    earliest_ancestor: earliest,
    birth_years: { min, max },
    top_surnames: top(surnames, 10),
    top_places: top(places, 10),
    by_century: [...centuries.entries()].sort((a, b) => a[0] - b[0]).map(([century, people]) => ({ century, people })),
    ancestors_known: generation.size - (generation.size > 0 ? 1 : 0),
  };
}
