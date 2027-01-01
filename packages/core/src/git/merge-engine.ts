/**
 * Story 29.6 (git-refs-spec §9.2) — the three-way merge of one record, field
 * by field. Pure: no git, no I/O.
 *
 * `ours` is the side being written to (main for `merge_branch`, the branch
 * for `update_branch_from_main`), `theirs` the side coming in. Conflicts are
 * reported with the labels `main` and `branch` whatever the direction, and
 * resolutions name those labels too.
 *
 * Paths are the diff's JSON pointers (spec §8 as built: object keys, an array
 * item's `id` or a relation's `kind:other_id`), plus `body` (the Markdown
 * text) and `entity` (deleted on one side, changed on the other).
 */
import type { EntityType } from '../types/id.js';
import { deepEqual, diffFrontmatter, IGNORED_TOP_LEVEL, isPlainObject, itemKey, keyedItems, loadRules, seg } from './diff.js';

export type Resolution = 'main' | 'branch' | { value: unknown };
export type Resolutions = Record<string, Resolution>;

export interface MergeConflict {
  path: string;
  base: unknown;
  main: unknown;
  branch: unknown;
}

/** One side of a record: parsed frontmatter and body. */
export interface MergeDoc {
  fm: Record<string, unknown>;
  body: string;
}

export interface Merge3Options {
  /** Which label `ours` carries: 'main' when merging into main, 'branch' when updating a branch. */
  ours: 'main' | 'branch';
  resolutions?: Resolutions;
}

export interface Merge3Result {
  /** The merged record; null when it ends deleted (or absent). */
  result: MergeDoc | null;
  /** Conflicts no resolution settled (the result keeps `ours` there). */
  conflicts: MergeConflict[];
  /** Resolution paths that were used. */
  used: Set<string>;
}

export const BODY_PATH = 'body';
export const ENTITY_PATH = 'entity';
export const FILE_PATH_PREFIX = 'file:';

const isNil = (v: unknown) => v === undefined || v === null;
const same = (a: unknown, b: unknown) => (isNil(a) && isNil(b)) || deepEqual(a, b);
const orNull = (v: unknown) => (v === undefined ? null : v);

/**
 * Review 29.6 — a set member's key that ignores object key order (`{a,b}` and
 * `{b,a}` are one member); Dates by their ISO text, as the diff shows them.
 */
export function canonicalMemberKey(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (x instanceof Date) return x.toISOString();
    if (Array.isArray(x)) return x.map(norm);
    if (isPlainObject(x)) return Object.fromEntries(Object.keys(x).sort().map((k) => [k, norm(x[k])]));
    return x;
  };
  return JSON.stringify(norm(v)) ?? 'undefined';
}

/** Two versions of a record are the same (the diff's view: `updated*` ignored, sets unordered, null = missing). */
export function sameDoc(type: EntityType, a: MergeDoc | null, b: MergeDoc | null): boolean {
  if (a === null || b === null) return a === b;
  return a.body === b.body && diffFrontmatter(a.fm, b.fm, type).length === 0;
}

/** Is `resolution` well formed? */
export function isResolution(r: unknown): r is Resolution {
  return r === 'main' || r === 'branch' || (isPlainObject(r) && Object.keys(r).length === 1 && Object.prototype.hasOwnProperty.call(r, 'value'));
}

/** The later of two `updated` values (ISO strings or Dates); ties go to `a`. */
function laterIsB(a: unknown, b: unknown): boolean {
  const t = (v: unknown) => (v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : Number.NaN);
  const ta = t(a);
  const tb = t(b);
  if (Number.isNaN(tb)) return false;
  if (Number.isNaN(ta)) return true;
  return tb > ta;
}

/**
 * Merge one record three ways. `null` means the record is absent on that side.
 */
export function merge3(type: EntityType, base: MergeDoc | null, ours: MergeDoc | null, theirs: MergeDoc | null, opts: Merge3Options): Merge3Result {
  const rules = loadRules().get(type) ?? { sets: new Set<string>(), ordered: new Set<string>() };
  const resolutions = opts.resolutions ?? {};
  const conflicts: MergeConflict[] = [];
  const used = new Set<string>();
  const label = (o: unknown, t: unknown) => (opts.ours === 'main' ? { main: o, branch: t } : { main: t, branch: o });

  /** A conflict at `path`: the resolution's value, else `ours` (and the conflict is recorded). */
  const conflict = (path: string, b: unknown, o: unknown, t: unknown): unknown => {
    const r = resolutions[path];
    if (r !== undefined && isResolution(r)) {
      used.add(path);
      if (r === 'main') return opts.ours === 'main' ? o : t;
      if (r === 'branch') return opts.ours === 'branch' ? o : t;
      return r.value === null ? undefined : r.value;
    }
    conflicts.push({ path, base: orNull(b), ...label(orNull(o), orNull(t)) });
    return o;
  };

  const mergeValue = (ptr: string, pattern: string[], b: unknown, o: unknown, t: unknown): unknown => {
    if (same(o, t)) return o;
    if (same(b, o)) return t;
    if (same(b, t)) return o;
    // Changed differently on both sides.
    if (isPlainObject(o) && isPlainObject(t) && (isPlainObject(b) || isNil(b))) {
      const bb = (isPlainObject(b) ? b : {}) as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const k of [...Object.keys(o), ...Object.keys(t).filter((k) => !Object.prototype.hasOwnProperty.call(o, k))]) {
        const v = mergeValue(`${ptr}/${seg(k)}`, [...pattern, k], bb[k], o[k], t[k]);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    if (Array.isArray(o) && Array.isArray(t) && (Array.isArray(b) || isNil(b))) {
      const ba = Array.isArray(b) ? b : [];
      const pat = pattern.join('/');
      const ordered = rules.ordered.has(pat);
      if (rules.sets.has(pat) || ordered) return mergeMembers(ptr, ba, o, t, ordered, b);
      const kb = keyedItems(ba);
      const ko = keyedItems(o);
      const kt = keyedItems(t);
      if (kb && ko && kt && (ko.size > 0 || kt.size > 0)) {
        const keys = [...ko.keys(), ...[...kt.keys()].filter((k) => !ko.has(k))];
        const out: unknown[] = [];
        for (const k of keys) {
          const itemPtr = `${ptr}/${seg(k)}`;
          let v = mergeValue(itemPtr, [...pattern, '*'], kb.get(k), ko.get(k), kt.get(k));
          // Review 29.6 — a resolution may not change an item's key (its `id` or
          // `kind:other_id`): that would move or duplicate the item. Such a
          // resolution settles nothing (400 invalid_resolution) and main's item stays.
          if (v !== undefined && v !== null && itemKey(v) !== k) {
            for (const u of [...used]) if (u === itemPtr || u.startsWith(`${itemPtr}/`)) used.delete(u);
            v = ko.get(k);
          }
          if (v !== undefined && v !== null) out.push(v);
        }
        return out;
      }
    }
    return conflict(ptr, b, o, t);
  };

  /** Sets (and the ordered album `items`): membership from both sides, counted. */
  const mergeMembers = (ptr: string, b: unknown[], o: unknown[], t: unknown[], ordered: boolean, rawBase: unknown): unknown => {
    const memberKey = canonicalMemberKey;
    const count = (xs: unknown[]) => {
      const m = new Map<string, number>();
      for (const x of xs) m.set(memberKey(x), (m.get(memberKey(x)) ?? 0) + 1);
      return m;
    };
    const cb = count(b);
    const co = count(o);
    const ct = count(t);
    const want = new Map<string, number>();
    for (const k of new Set([...cb.keys(), ...co.keys(), ...ct.keys()])) {
      // Review 29.6 — three-way per member: the side that changed its count wins;
      // added on both sides is added once (never `ours + theirs - base`, which
      // doubled a member both sides added).
      const nb = cb.get(k) ?? 0;
      const no = co.get(k) ?? 0;
      const nt = ct.get(k) ?? 0;
      const n = no === nt ? no : no === nb ? nt : nt === nb ? no : Math.max(no, nt);
      if (n > 0) want.set(k, n);
    }
    let primary = o;
    let secondary = t;
    if (ordered) {
      const seq = (xs: unknown[]) => xs.map(memberKey).filter((k) => cb.has(k) && want.has(k)).join('\u0000');
      const sb = seq(b);
      const so = seq(o);
      const st = seq(t);
      if (so !== sb && st !== sb && so !== st) {
        // Reordered differently on both sides.
        return conflict(ptr, rawBase, o, t);
      }
      if (st !== sb && so === sb) {
        primary = t;
        secondary = o;
      }
    }
    const left = new Map(want);
    const out: unknown[] = [];
    for (const x of [...primary, ...secondary]) {
      const k = memberKey(x);
      const n = left.get(k) ?? 0;
      if (n > 0) {
        out.push(x);
        left.set(k, n - 1);
      }
    }
    return out;
  };

  // ─── The record as a whole ─────────────────────────────────────────────
  const done = (result: MergeDoc | null): Merge3Result => ({ result, conflicts, used });
  if (ours === null && theirs === null) return done(null);
  if (sameDoc(type, ours, theirs)) return done(ours);
  if (sameDoc(type, base, ours)) return done(theirs);
  if (sameDoc(type, base, theirs)) return done(ours);
  if (ours === null || theirs === null) {
    const r = resolutions[ENTITY_PATH];
    if (r === 'main' || r === 'branch') {
      used.add(ENTITY_PATH);
      return done(r === opts.ours ? ours : theirs);
    }
    const name = (d: MergeDoc | null) => (d === null ? null : 'changed');
    conflicts.push({ path: ENTITY_PATH, base: base === null ? null : 'present', ...label(ours === null ? 'deleted' : name(ours), theirs === null ? 'deleted' : name(theirs)) });
    return done(ours);
  }

  const bfm = base?.fm ?? {};
  const fm: Record<string, unknown> = {};
  const keys = [...Object.keys(ours.fm), ...Object.keys(theirs.fm).filter((k) => !Object.prototype.hasOwnProperty.call(ours.fm, k))];
  for (const k of keys) {
    if (IGNORED_TOP_LEVEL.has(k)) continue;
    const v = mergeValue(`/${seg(k)}`, [k], bfm[k], ours.fm[k], theirs.fm[k]);
    if (v !== undefined) fm[k] = v;
  }
  // `updated` / `updated_by`: the later side's, never a conflict.
  const newer = laterIsB(ours.fm.updated, theirs.fm.updated) ? theirs.fm : ours.fm;
  for (const k of IGNORED_TOP_LEVEL) {
    const v = newer[k] ?? ours.fm[k] ?? theirs.fm[k];
    if (v !== undefined) fm[k] = v;
  }
  // Keep `ours`' key order for the fields it had.
  const ordered: Record<string, unknown> = {};
  for (const k of keys) if (Object.prototype.hasOwnProperty.call(fm, k)) ordered[k] = fm[k];

  const bb = base?.body ?? '';
  let body: string;
  if (ours.body === theirs.body || bb === theirs.body) body = ours.body;
  else if (bb === ours.body) body = theirs.body;
  else {
    const v = conflict(BODY_PATH, bb, ours.body, theirs.body);
    body = typeof v === 'string' ? v : v === undefined ? '' : ours.body;
  }
  return done({ fm: ordered, body });
}

/**
 * Story 29.6 — a non-entity file that travels with a record (a translation):
 * taken from the side that changed it; changed differently on both → conflict
 * `file:<path>`. `null` = absent. Returns the content to keep (null = absent).
 */
export function mergeFile(
  path: string,
  base: string | null,
  ours: string | null,
  theirs: string | null,
  opts: Merge3Options,
  conflicts: MergeConflict[],
  used: Set<string>,
): string | null {
  if (ours === theirs || base === theirs) return ours;
  if (base === ours) return theirs;
  const key = `${FILE_PATH_PREFIX}${path}`;
  const r = opts.resolutions?.[key];
  if (r !== undefined && isResolution(r)) {
    used.add(key);
    if (r === 'main') return opts.ours === 'main' ? ours : theirs;
    if (r === 'branch') return opts.ours === 'branch' ? ours : theirs;
    return typeof r.value === 'string' ? r.value : null;
  }
  const label = opts.ours === 'main' ? { main: ours, branch: theirs } : { main: theirs, branch: ours };
  conflicts.push({ path: key, base, ...label });
  return ours;
}
