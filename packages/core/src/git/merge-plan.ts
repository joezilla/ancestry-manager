/**
 * Planning a merge (git-refs-spec §9): what a branch changed since it left
 * main, what main changed meanwhile, and the conflicts per field. Read only;
 * git objects only. Also the merge refusal error and the reasoning checks
 * shared by merge, update and undo.
 */
import { ENTITY_DIRECTORIES, isEntityRelPath } from '../canonical-store/paths.js';
import { pickDisplayName } from '../index-db/upsert.js';
import type { FrontmatterBase } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { BranchError, MAIN_BRANCH } from './branches.js';
import { entityTypeOfId, mergeBaseOf, parseSide, readObjects, resolveBranchTip } from './diff.js';
import { git } from './exec.js';
import { isResolution, merge3, mergeFile, sameDoc, type MergeConflict, type MergeDoc, type Resolutions } from './merge-engine.js';
import { MERGE_SUBJECT_PREFIX } from './merge-message.js';
import { candidatePaths, isAncestor, revParseCommit } from './refs-util.js';

// ─── Errors ────────────────────────────────────────────────────────────────

/** A merge refusal with details for the Problem Details body (`conflicts`, `problems`, `ids`). */
export class MergeError extends BranchError {
  constructor(
    message: string,
    status: 400 | 404 | 409 | 422,
    code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message, status, code);
    this.name = 'MergeError';
  }
}

// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const CONTROL_BUT_NEWLINE_TAB = /[\x00-\x08\x0B-\x1F\x7F]/;
export const MERGE_REASONING_MAX = 4000;
export const MERGE_ENTITY_REASONING_MAX = 2000;

export function checkReasoning(raw: unknown, max: number, what: string): string {
  const text = typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').trim() : '';
  if (!text) throw new MergeError(`say why (${what})`, 400, 'reasoning_required');
  if (text.length > max) throw new MergeError(`the ${what} is longer than ${max} characters`, 400, 'invalid_reasoning');
  if (CONTROL_BUT_NEWLINE_TAB.test(text)) throw new MergeError(`the ${what} contains control characters`, 400, 'invalid_reasoning');
  return text;
}

// ─── Reading changes between two commits ───────────────────────────────────

const ZERO = /^0+$/;
export const ENTITY_DIRS = Object.values(ENTITY_DIRECTORIES);
const TRANSLATION = /^translations\/(AT-[A-Za-z0-9_-]+)\/[^/]+\.md$/;

export interface EntityDelta {
  type: EntityType;
  fromBlob: string | null;
  toBlob: string | null;
}

export interface Deltas {
  entities: Map<string, EntityDelta>;
  /** Translation files by path: blobs on each side (null = absent), and the attachment they belong to. */
  files: Map<string, { id: string; from: string | null; to: string | null }>;
  ignored: number;
}

/** What changed between two commits: records by id (both layouts), translation files, and the rest counted. */
export async function deltas(root: string, from: string, to: string, onlyPaths?: string[]): Promise<Deltas> {
  const out = await git(root, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', from, to, ...(onlyPaths ? ['--', ...onlyPaths] : [])]);
  const tokens = out.split('\0');
  const parts = new Map<string, { type: EntityType; list: { path: string; old: string; new: string }[] }>();
  const files = new Map<string, { id: string; from: string | null; to: string | null }>();
  let ignored = 0;
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const head = tokens[i]!;
    const p = tokens[i + 1]!;
    if (!head.startsWith(':')) break;
    const [, , oldSha = '', newSha = ''] = head.slice(1).split(' ');
    const m = isEntityRelPath(p);
    if (m) {
      if (m.misplaced || entityTypeOfId(m.id) !== m.type) {
        ignored++;
        continue;
      }
      const e = parts.get(m.id) ?? { type: m.type, list: [] };
      e.list.push({ path: p, old: oldSha, new: newSha });
      parts.set(m.id, e);
      continue;
    }
    const t = TRANSLATION.exec(p);
    if (t) {
      if (oldSha !== newSha) files.set(p, { id: t[1]!, from: ZERO.test(oldSha) ? null : oldSha, to: ZERO.test(newSha) ? null : newSha });
      continue;
    }
    ignored++;
  }
  const entities = new Map<string, EntityDelta>();
  for (const [id, { type, list }] of parts) {
    const f = list.find((x) => !ZERO.test(x.old));
    const t = list.find((x) => !ZERO.test(x.new));
    const fromBlob = f?.old ?? null;
    const toBlob = t?.new ?? null;
    if (fromBlob === toBlob) continue; // a layout move or a mode change: same content
    entities.set(id, { type, fromBlob, toBlob });
  }
  return { entities, files, ignored };
}

export const toDoc = (bytes: Buffer | undefined): { doc: MergeDoc | null; error: boolean } => {
  const s = parseSide(bytes);
  if (s.error) return { doc: null, error: true };
  return { doc: s.fm ? { fm: s.fm, body: s.body } : null, error: false };
};

// ─── Plan ──────────────────────────────────────────────────────────────────

export interface MergePlanEntry {
  id: string;
  type: EntityType;
  name: string | null;
  /** What the incoming side did to it since the base. */
  change: 'added' | 'deleted' | 'modified';
  /** Main changed it since the base (as well). */
  main_changed: boolean;
  /** The branch changed it since the base (as well). */
  branch_changed: boolean;
  /** Conflicts no resolution settles yet. */
  conflicts: MergeConflict[];
  /** Translation files that travel with it. */
  files?: string[];
  /** Dry run of a merge: the decision that applies (null: none yet). */
  decision?: 'approve' | 'reject' | null;
  /**
   * The record as the merge would write it (null: absent or deleted). Where a
   * conflict is still open it holds the side being written to (spec AC2).
   */
  merged: { frontmatter: Record<string, unknown>; body: string } | null;
}

export interface MergePlan {
  branch: string;
  /** The branch tip and main's tip the plan was made from. */
  tip: string;
  main: string;
  merge_base: string;
  entries: MergePlanEntry[];
  counts: { total: number; with_conflicts: number; added: number; deleted: number; modified: number };
  /** Paths the incoming side changed that are not records or their translations (not merged). */
  ignored_paths: number;
  /**
   * A branch merged before with keep_branch: the tip of that
   * merge. Records (and translation files) the branch hasn't changed since were
   * decided then and are left out, so a rejection or an undo stays.
   */
  merged_since?: string;
}

export interface PlanItem {
  entry: MergePlanEntry;
  type: EntityType;
  ours: MergeDoc | null;
  result: MergeDoc | null;
  /** The record itself changes on `ours`' side. */
  writes: boolean;
  files: { path: string; ours: string | null; result: string | null }[];
  used: Set<string>;
  resolutionKeys: string[];
}

export interface PlanInput {
  base: string;
  ours: string;
  theirs: string;
  oursLabel: 'main' | 'branch';
  resolutionsFor: (id: string) => Resolutions | undefined;
  /** Only what `theirs` changed since this commit (an earlier merge of the same branch). */
  since?: string | null;
}

export async function computePlan(root: string, input: PlanInput): Promise<{ items: PlanItem[]; ignored: number }> {
  const theirs = await deltas(root, input.base, input.theirs);
  if (input.since) {
    // Decided in the earlier merge and untouched since: leave out.
    const since = await deltas(root, input.since, input.theirs);
    for (const id of [...theirs.entities.keys()]) if (!since.entities.has(id)) theirs.entities.delete(id);
    for (const p of [...theirs.files.keys()]) if (!since.files.has(p)) theirs.files.delete(p);
  }
  const oursD = await deltas(root, input.base, input.ours);
  const ids = new Map<string, EntityType>();
  for (const [id, d] of theirs.entities) ids.set(id, d.type);
  for (const f of theirs.files.values()) if (!ids.has(f.id)) ids.set(f.id, 'attachment');

  // Records whose only change is a translation: read their current version on `ours` for the name.
  const lookups: string[] = [];
  for (const [id, type] of ids) if (!theirs.entities.has(id)) for (const p of candidatePaths(type, id)) lookups.push(`${input.ours}:${p}`);
  const blobNames = new Set<string>(lookups);
  for (const [id, d] of theirs.entities) {
    if (d.fromBlob) blobNames.add(d.fromBlob);
    if (d.toBlob) blobNames.add(d.toBlob);
    const o = oursD.entities.get(id);
    if (o?.toBlob) blobNames.add(o.toBlob);
  }
  for (const [p, f] of theirs.files) {
    if (f.from) blobNames.add(f.from);
    if (f.to) blobNames.add(f.to);
    const o = oursD.files.get(p);
    if (o?.to) blobNames.add(o.to);
  }
  const objects = await readObjects(root, [...blobNames]);
  const text = (sha: string | null) => (sha ? (objects.get(sha)?.toString('utf8') ?? null) : null);

  const items: PlanItem[] = [];
  for (const [id, type] of ids) {
    const d = theirs.entities.get(id);
    const res = input.resolutionsFor(id) ?? {};
    const conflicts: MergeConflict[] = [];
    const used = new Set<string>();
    let base: MergeDoc | null = null;
    let ours: MergeDoc | null = null;
    let their: MergeDoc | null = null;
    let result: MergeDoc | null;
    let oursChanged = false;
    let change: MergePlanEntry['change'] = 'modified';
    let writes = false;
    if (d) {
      const o = oursD.entities.get(id);
      oursChanged = o !== undefined;
      const oursBlob = o ? o.toBlob : d.fromBlob;
      const b = toDoc(d.fromBlob ? objects.get(d.fromBlob) : undefined);
      const ou = toDoc(oursBlob ? objects.get(oursBlob) : undefined);
      const th = toDoc(d.toBlob ? objects.get(d.toBlob) : undefined);
      base = b.doc;
      ours = ou.doc;
      their = th.doc;
      change = !d.fromBlob ? 'added' : !d.toBlob ? 'deleted' : 'modified';
      if (b.error || ou.error || th.error) {
        // A side that doesn't parse: only a whole-record choice of a readable side settles it.
        const r = res.entity;
        const pick = r === input.oursLabel ? 'ours' : r === 'main' || r === 'branch' ? 'theirs' : null;
        if (pick === 'ours' && !ou.error) {
          used.add('entity');
          result = ours;
        } else if (pick === 'theirs' && !th.error) {
          used.add('entity');
          result = their;
          // The readable incoming side replaces (or deletes) an
          // unreadable file on ours; an equal readable one needs no write.
          writes = ou.error || !sameDoc(type, their, ours);
        } else {
          const label = (e: boolean) => (e ? 'unreadable' : 'readable');
          conflicts.push({ path: 'entity', base: label(b.error), ...(input.oursLabel === 'main' ? { main: label(ou.error), branch: label(th.error) } : { main: label(th.error), branch: label(ou.error) }) });
          result = ours;
        }
      } else {
        const m = merge3(type, base, ours, their, { ours: input.oursLabel, resolutions: res });
        conflicts.push(...m.conflicts);
        m.used.forEach((u) => used.add(u));
        result = m.result;
        writes = !sameDoc(type, result, ours);
      }
    } else {
      // Only translation files changed: the record stays as `ours` has it.
      const cur = candidatePaths(type, id).map((p) => objects.get(`${input.ours}:${p}`)).find(Boolean);
      ours = toDoc(cur).doc;
      result = ours;
    }
    const files: PlanItem['files'] = [];
    for (const [p, f] of theirs.files) {
      if (f.id !== id) continue;
      const o = oursD.files.get(p);
      const oursText = o ? text(o.to) : text(f.from);
      const merged = mergeFile(p, text(f.from), oursText, text(f.to), { ours: input.oursLabel, resolutions: res }, conflicts, used);
      if (o) oursChanged = true;
      files.push({ path: p, ours: oursText, result: merged });
    }
    const named = their ?? ours ?? base;
    const entry: MergePlanEntry = {
      id,
      type,
      name: named ? pickDisplayName(named.fm as unknown as FrontmatterBase, type) : null,
      change,
      main_changed: input.oursLabel === 'main' ? oursChanged : true,
      branch_changed: input.oursLabel === 'branch' ? oursChanged : true,
      conflicts,
      ...(files.length ? { files: files.map((f) => f.path) } : {}),
      merged: result ? { frontmatter: result.fm, body: result.body } : null,
    };
    items.push({ entry, type, ours, result, writes, files, used, resolutionKeys: Object.keys(res) });
  }
  items.sort((a, b) => (a.type === b.type ? (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0) : a.type < b.type ? -1 : 1));
  return { items, ignored: theirs.ignored };
}

export function planOf(branch: string, refs: MergeRefs, items: PlanItem[], ignored: number): MergePlan {
  const entries = items.map((i) => i.entry);
  return {
    branch,
    tip: refs.tip,
    main: refs.main,
    merge_base: refs.base,
    ...(refs.since ? { merged_since: refs.since } : {}),
    entries,
    counts: {
      total: entries.length,
      with_conflicts: entries.filter((e) => e.conflicts.length > 0).length,
      added: entries.filter((e) => e.change === 'added').length,
      deleted: entries.filter((e) => e.change === 'deleted').length,
      modified: entries.filter((e) => e.change === 'modified').length,
    },
    ignored_paths: ignored,
  };
}

/** Resolution keys that settle nothing (unknown paths, or values that aren't main/branch/{value}). */
export function badResolutions(items: PlanItem[], only?: Set<string>): { id: string; paths: string[] }[] {
  const out: { id: string; paths: string[] }[] = [];
  for (const i of items) {
    if (only && !only.has(i.entry.id)) continue;
    const bad = i.resolutionKeys.filter((k) => !i.used.has(k));
    if (bad.length) out.push({ id: i.entry.id, paths: bad });
  }
  return out;
}

export function checkResolutionShape(res: unknown, where: string): Resolutions {
  if (res === undefined || res === null) return {};
  if (typeof res !== 'object' || Array.isArray(res)) throw new MergeError(`${where}: resolutions must be an object of path → main | branch | {value}`, 400, 'invalid_resolution');
  for (const [k, v] of Object.entries(res as Record<string, unknown>)) {
    if (!isResolution(v)) throw new MergeError(`${where}: the resolution for "${k.slice(0, 80)}" must be "main", "branch" or {"value": …}`, 400, 'invalid_resolution');
  }
  return res as Resolutions;
}

export interface MergeRefs {
  tip: string;
  main: string;
  base: string;
  /** The tip of the latest earlier merge of this branch (kept with keep_branch), when it is in the branch's history. */
  since?: string | null;
}

export async function refsOf(mainRoot: string, name: string): Promise<MergeRefs> {
  const tip = await resolveBranchTip(mainRoot, name);
  const main = await revParseCommit(mainRoot, `refs/heads/${MAIN_BRANCH}`);
  if (!main) throw new MergeError('the data repo has no main branch', 409, 'branch_conflict');
  const base = await mergeBaseOf(mainRoot, main, tip);
  return { tip, main, base };
}

/**
 * Main's merge commits are single-parent, so after a merge that
 * kept the branch, `git merge-base` still points at the fork. The tip that
 * merge recorded (`merged_from: refs/heads/<name>@<sha>`) marks what was
 * decided then; the newest one still in the branch's history is returned.
 */
export async function lastMergedTip(mainRoot: string, name: string, tip: string, main: string): Promise<string | null> {
  const needle = `merged_from: refs/heads/${name}@`;
  let out = '';
  try {
    out = await git(mainRoot, ['log', '--first-parent', '-n', '200', '-F', `--grep=${needle}`, '--format=%s%x00%B%x01', main]);
  } catch {
    return null;
  }
  for (const rec of out.split('\u0001')) {
    const at = rec.indexOf('\u0000');
    if (at < 0 || !rec.slice(0, at).replace(/^\n/, '').startsWith(MERGE_SUBJECT_PREFIX)) continue;
    const line = rec.slice(at + 1).split('\n').find((l) => l.startsWith(needle));
    const sha = line?.slice(needle.length).trim();
    if (!sha || !/^[0-9a-f]{40,64}$/.test(sha)) continue;
    if (sha === tip || (await isAncestor(mainRoot, sha, tip))) return sha;
  }
  return null;
}

/** The refs of a merge of `name` into main: tip, main, merge base, and the tip of an earlier merge of the branch. */
export async function mergeRefsOf(mainRoot: string, name: string): Promise<MergeRefs> {
  const refs = await refsOf(mainRoot, name);
  return { ...refs, since: await lastMergedTip(mainRoot, name, refs.tip, refs.main) };
}

/** What merging `name` into main would do (no decisions): read only. */
export async function planMerge(mainRoot: string, name: string, opts: { resolutions?: Record<string, Resolutions> } = {}): Promise<MergePlan> {
  const refs = await mergeRefsOf(mainRoot, name);
  const { items, ignored } = await computePlan(mainRoot, { base: refs.base, ours: refs.main, theirs: refs.tip, oursLabel: 'main', resolutionsFor: (id) => opts.resolutions?.[id], since: refs.since ?? null });
  return planOf(name, refs, items, ignored);
}
