/**
 * Story 29.6 (git-refs-spec §9.4) — graph validation of a merge's result,
 * before anything is written: the would-be archive is main's tree with the
 * approved records written or deleted.
 *
 * Only problems the merge brings in count; what is already on main never
 * blocks a merge (a pre-existing asymmetric relation, an old cycle). Story
 * 10.4 (merging two records) reuses this check.
 */
import { ENTITY_DIRECTORIES, isEntityRelPath } from '../canonical-store/paths.js';
import { RECIPROCAL_KIND } from '../relations/reciprocal.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import type { EntityType } from '../types/id.js';
import { entityTypeOfId, isPlainObject, parseSide, readObjects } from './diff.js';
import { git } from './exec.js';
import type { MergeDoc } from './merge-engine.js';

export interface GraphItem {
  id: string;
  type: EntityType;
  /** The record after the merge; null when the merge deletes it. */
  result: MergeDoc | null;
  /** Main's version before the merge (null when main has none). */
  before: MergeDoc | null;
}

/** Review 29.6 — a translation file the merge writes (`result` text) or removes (null), with its attachment's id. */
export interface GraphFile {
  path: string;
  id: string;
  result: string | null;
}

export type GraphProblemCode = 'missing_ref' | 'dangling_ref' | 'asymmetric_relation' | 'too_many_parents' | 'ancestry_cycle' | 'schema';

export interface GraphProblem {
  id: string;
  code: GraphProblemCode;
  detail: string;
  other_id?: string;
}

/** At most this many problems are reported (the first ones). */
export const GRAPH_PROBLEMS_MAX = 200;

const ENTITY_DIRS = Object.values(ENTITY_DIRECTORIES);
const REF = /^([A-Z]{1,3})-([0-9A-HJKMNP-TV-Z]{26})(#.*)?$/;

/** The record ids a frontmatter refers to: entity-id-shaped strings anywhere but its own `id` (`S-…#EV-…` counts as the source). */
export function referencedIds(fm: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  const visit = (v: unknown, top: boolean, key: string | null) => {
    if (typeof v === 'string') {
      if (top && key === 'id') return;
      const m = REF.exec(v);
      if (m) {
        const id = `${m[1]}-${m[2]}`;
        if (entityTypeOfId(id)) out.add(id);
      }
    } else if (Array.isArray(v)) v.forEach((x) => visit(x, false, null));
    else if (isPlainObject(v)) for (const [k, x] of Object.entries(v)) visit(x, false, k);
  };
  for (const [k, v] of Object.entries(fm)) visit(v, true, k);
  return out;
}

interface TreeEntry {
  id: string;
  type: EntityType;
  blob: string;
}

/** Every record file on `sha` (ids in both layouts; misplaced files left out, as the store does). */
async function treeEntries(mainRoot: string, sha: string, dirs: string[] = ENTITY_DIRS): Promise<TreeEntry[]> {
  const out = await git(mainRoot, ['ls-tree', '-r', '-z', '--full-tree', sha, '--', ...dirs]);
  const entries: TreeEntry[] = [];
  for (const rec of out.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [, kind, blob] = rec.slice(0, tab).split(' ');
    const m = isEntityRelPath(rec.slice(tab + 1));
    if (kind !== 'blob' || !blob || !m || m.misplaced || entityTypeOfId(m.id) !== m.type) continue;
    entries.push({ id: m.id, type: m.type, blob });
  }
  return entries;
}

interface Rel {
  kind: string;
  other_id: string;
  pedigree?: string;
}

function relationsOf(fm: Record<string, unknown> | null | undefined): Rel[] {
  const r = fm?.relations;
  if (!Array.isArray(r)) return [];
  return r.filter((x): x is Rel => isPlainObject(x) && typeof x.kind === 'string' && typeof x.other_id === 'string');
}

const isBirth = (r: Rel) => r.pedigree === undefined || r.pedigree === null || r.pedigree === 'birth';

/**
 * The problems a merge would bring in (empty: fine). `items` are the approved
 * records (writes and deletes); `mainSha` is main's tip the merge is based on.
 */
export async function validateMergeGraph(mainRoot: string, mainSha: string, items: GraphItem[], validator?: SchemaValidator, files: GraphFile[] = []): Promise<GraphProblem[]> {
  const problems: GraphProblem[] = [];
  const add = (p: GraphProblem) => {
    if (problems.length < GRAPH_PROBLEMS_MAX) problems.push(p);
  };
  const writes = items.filter((i) => i.result !== null);
  const deletes = new Set(items.filter((i) => i.result === null).map((i) => i.id));
  const touched = new Set(items.map((i) => i.id));

  // Schema, on a copy (AJV defaults must never reach a file).
  if (validator) {
    for (const w of writes) {
      const res = validator.validate(w.type, structuredClone(w.result!.fm));
      if (!res.ok) add({ id: w.id, code: 'schema', detail: (res.errors ?? []).slice(0, 3).map((e) => `${e.path || '/'} ${e.message}`).join('; ') || 'does not match its schema' });
    }
  }

  // References: every id an approved record names exists after the merge.
  const onMain = await treeEntries(mainRoot, mainSha);
  const existedOnMain = new Set(onMain.map((e) => e.id));
  const exists = new Set(existedOnMain);
  for (const d of deletes) exists.delete(d);
  for (const w of writes) exists.add(w.id);
  for (const w of writes) {
    // Review 29.6 — a reference main's version already had to a record that isn't
    // there is a problem already on main: it never blocks a merge.
    const hadBefore = w.before ? referencedIds(w.before.fm) : new Set<string>();
    for (const ref of referencedIds(w.result!.fm)) {
      if (ref === w.id || exists.has(ref)) continue;
      if (hadBefore.has(ref) && !existedOnMain.has(ref)) continue;
      add({ id: w.id, code: 'missing_ref', other_id: ref, detail: deletes.has(ref) ? `refers to ${ref}, which this merge deletes` : `refers to ${ref}, which is neither on main nor approved in this merge` });
    }
  }

  // Review 29.6 — translation files: never one for an attachment that won't exist,
  // and an attachment the merge deletes takes its translation files on main along.
  const fileResult = new Map(files.map((f) => [f.path, f]));
  for (const f of files) {
    if (f.result !== null && !exists.has(f.id)) add({ id: f.id, code: 'missing_ref', other_id: f.id, detail: `${f.path} is a translation of ${f.id}, which ${deletes.has(f.id) ? 'this merge deletes' : 'is not on main'}` });
  }
  const deletedAttachments = [...deletes].filter((d) => entityTypeOfId(d) === 'attachment');
  if (deletedAttachments.length > 0) {
    const out = await git(mainRoot, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', mainSha, '--', ...deletedAttachments.map((d) => `translations/${d}`)]);
    for (const p of out.split('\0')) {
      if (!p) continue;
      const id = p.split('/')[1]!;
      const f = fileResult.get(p);
      if (f && f.result === null) continue;
      add({ id, code: 'dangling_ref', other_id: id, detail: `${p} on main is a translation of ${id}, which this merge deletes` });
    }
  }

  // Deletes: no record the merge leaves alone may still refer to them.
  if (deletes.size > 0) {
    let out = '';
    try {
      out = await git(mainRoot, ['grep', '-o', '-I', '-F', ...[...deletes].flatMap((d) => ['-e', d]), mainSha, '--', ...ENTITY_DIRS]);
    } catch (err) {
      if (!/\(exit 1\)/.test((err as Error).message)) throw err; // exit 1: no match
    }
    const seen = new Set<string>();
    for (const line of out.split('\n')) {
      // <sha>:<path>:<match>
      const rest = line.slice(mainSha.length + 1);
      const colon = rest.lastIndexOf(':');
      if (colon < 0) continue;
      const m = isEntityRelPath(rest.slice(0, colon));
      const target = rest.slice(colon + 1);
      if (!m || touched.has(m.id) || !deletes.has(target)) continue;
      const key = `${m.id}>${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      add({ id: target, code: 'dangling_ref', other_id: m.id, detail: `${m.id} on main still refers to ${target}, which this merge deletes` });
    }
  }

  // People: symmetric relations, at most two birth parents, no ancestry cycle.
  if (items.some((i) => i.type === 'person')) {
    const people = onMain.filter((e) => e.type === 'person');
    const blobs = await readObjects(mainRoot, [...new Set(people.map((p) => p.blob))]);
    const mainRel = new Map<string, Rel[]>();
    for (const p of people) mainRel.set(p.id, relationsOf(parseSide(blobs.get(p.blob)).fm));
    const finalRel = new Map(mainRel);
    const changed = new Set<string>();
    for (const i of items) {
      if (i.type !== 'person') continue;
      if (i.result === null) finalRel.delete(i.id);
      else finalRel.set(i.id, relationsOf(i.result.fm));
      const a = JSON.stringify(relationsOf(i.before?.fm).map((r) => [r.kind, r.other_id, r.pedigree ?? null]).sort());
      const b = JSON.stringify(relationsOf(i.result?.fm).map((r) => [r.kind, r.other_id, r.pedigree ?? null]).sort());
      if (a !== b || i.result === null || i.before === null) changed.add(i.id);
    }
    const reverse = (g: Map<string, Rel[]>) => {
      const m = new Map<string, Set<string>>();
      for (const [id, rels] of g) for (const r of rels) (m.get(r.other_id) ?? m.set(r.other_id, new Set()).get(r.other_id)!).add(id);
      return m;
    };
    const revMain = reverse(mainRel);
    const revFinal = reverse(finalRel);
    const kinds = (g: Map<string, Rel[]>, a: string, b: string) => (g.get(a) ?? []).filter((r) => r.other_id === b).map((r) => r.kind).sort();
    const asym = (g: Map<string, Rel[]>, a: string, b: string) => {
      const ab = kinds(g, a, b);
      const ba = kinds(g, b, a);
      const missing = (xs: string[], ys: string[]) => xs.some((k) => RECIPROCAL_KIND[k] !== undefined && !ys.includes(RECIPROCAL_KIND[k]!));
      return missing(ab, ba) || missing(ba, ab);
    };
    const pairsSeen = new Set<string>();
    const affected = new Set<string>(changed);
    for (const p of changed) {
      const partners = new Set<string>([
        ...(finalRel.get(p) ?? []).map((r) => r.other_id),
        ...(mainRel.get(p) ?? []).map((r) => r.other_id),
        ...(revFinal.get(p) ?? []),
        ...(revMain.get(p) ?? []),
      ]);
      for (const q of partners) {
        if (q === p) continue;
        affected.add(q);
        const key = p < q ? `${p}|${q}` : `${q}|${p}`;
        if (pairsSeen.has(key)) continue;
        pairsSeen.add(key);
        if (!finalRel.has(p) || !finalRel.has(q)) continue; // a missing person is a missing_ref / dangling_ref
        if (!asym(finalRel, p, q)) continue;
        const unchanged = JSON.stringify([kinds(finalRel, p, q), kinds(finalRel, q, p)]) === JSON.stringify([kinds(mainRel, p, q), kinds(mainRel, q, p)]);
        if (unchanged) continue;
        add({ id: p, code: 'asymmetric_relation', other_id: q, detail: `the relation between ${p} and ${q} is recorded on one side only` });
      }
    }

    // Birth parents, from both sides' records.
    const parentsOf = (g: Map<string, Rel[]>, rev: Map<string, Set<string>>, x: string): Set<string> => {
      const out = new Set<string>();
      for (const r of g.get(x) ?? []) if (r.kind === 'parent' && isBirth(r)) out.add(r.other_id);
      for (const y of rev.get(x) ?? []) for (const r of g.get(y) ?? []) if (r.kind === 'child' && r.other_id === x && isBirth(r)) out.add(y);
      return out;
    };
    for (const x of affected) {
      if (!finalRel.has(x)) continue;
      const after = parentsOf(finalRel, revFinal, x);
      if (after.size <= 2) continue;
      const before = parentsOf(mainRel, revMain, x);
      if ([...after].sort().join() === [...before].sort().join()) continue;
      add({ id: x, code: 'too_many_parents', detail: `${x} would have ${after.size} birth parents (${[...after].join(', ')})` });
    }

    // Cycles: strongly connected components of the parent graph that hold a
    // person whose parents the merge changes (review 29.6: an old cycle through
    // someone whose name changed is a problem already on main).
    const parentsIn = (g: Map<string, Rel[]>, rev: Map<string, Set<string>>, x: string): string[] => {
      const out = new Set<string>();
      for (const r of g.get(x) ?? []) if (r.kind === 'parent' && r.other_id !== x) out.add(r.other_id);
      for (const y of rev.get(x) ?? []) for (const r of g.get(y) ?? []) if (r.kind === 'child' && r.other_id === x && y !== x) out.add(y);
      return [...out].filter((p) => g.has(p)).sort();
    };
    const allParents = (x: string): string[] => parentsIn(finalRel, revFinal, x);
    const parentsChanged = new Set([...affected].filter((x) => finalRel.has(x) && parentsIn(finalRel, revFinal, x).join() !== parentsIn(mainRel, revMain, x).join()));
    let counter = 0;
    const indexOf = new Map<string, number>();
    const low = new Map<string, number>();
    const stack: string[] = [];
    const onStack = new Set<string>();
    const reported = new Set<string>();
    const strong = (v: string) => {
      indexOf.set(v, counter);
      low.set(v, counter);
      counter++;
      stack.push(v);
      onStack.add(v);
      for (const w of allParents(v)) {
        if (!indexOf.has(w)) {
          strong(w);
          low.set(v, Math.min(low.get(v)!, low.get(w)!));
        } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, indexOf.get(w)!));
      }
      if (low.get(v) === indexOf.get(v)) {
        const comp: string[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          comp.push(w);
        } while (w !== v);
        const hit = comp.find((c) => parentsChanged.has(c));
        if (comp.length > 1 && hit && !reported.has(hit)) {
          reported.add(hit);
          add({ id: hit, code: 'ancestry_cycle', detail: `${comp.length} people would be each other's ancestors (${comp.slice(0, 6).join(', ')}${comp.length > 6 ? ', …' : ''})` });
        }
      }
    };
    for (const p of parentsChanged) if (!indexOf.has(p)) strong(p);
  }
  return problems;
}
