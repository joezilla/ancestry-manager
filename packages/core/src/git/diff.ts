/**
 * ADR-P6, git-refs-spec §8 — what changed in each record between
 * two points of the archive (main, a branch, a tag, a commit).
 *
 * - Summary: one `git diff --raw -z --no-renames` over the entity folders,
 *   mapped to `{type, id}` in both layouts; nothing parsed.
 * - Page: the blobs of up to 200 changes read through one `git cat-file
 *   --batch`, parsed, and diffed field by field (JSON-pointer paths) plus the
 *   body as unified hunks.
 *
 * Git always runs in main's root: worktrees share refs and objects, so a
 * branch needs no open worktree to be diffed. Diffs read only; no lock.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { ENTITY_DIRECTORIES, isEntityRelPath } from '../canonical-store/paths.js';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { entityTypeFromPrefix } from '../ids/index.js';
import { pickDisplayName } from '../index-db/upsert.js';
import { defaultSchemaDir, ENTITY_SCHEMA_NAMES } from '../schema-validation/validator.js';
import type { FrontmatterBase } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { BranchError, MAIN_BRANCH } from './branches.js';
import { existingBranchName, TAG_NAME_INPUT_MAX } from './ref-names.js';
import { candidatePaths, revParseCommit } from './refs-util.js';
import { git, gitBytes } from './exec.js';
import { unifiedLineDiff } from './line-diff.js';

export type ChangeKind = 'added' | 'deleted' | 'modified' | 'moved';

export interface FieldChange {
  path: string;
  before: unknown;
  after: unknown;
  /** Only for ordered unique arrays whose common members changed order. */
  change?: 'reordered';
}

export interface EntityChange {
  id: string;
  type: EntityType;
  name: string | null;
  change: ChangeKind;
  /** Repo-relative paths; both only when the file moved (e.g. flat → bucketed). */
  from_path?: string;
  to_path?: string;
  fields: FieldChange[];
  body?: { hunks: string[] } | { too_large: true };
  parse_error?: 'from' | 'to' | 'both';
  /** Labels for items inside the record that the paths name by id (a conclusion's `fact`). */
  item_labels?: Record<string, string>;
}

export interface UnchangedEntity {
  id: string;
  type: EntityType;
  name: string | null;
  change: 'unchanged';
  fields: [];
}

export interface DiffCounts {
  added: number;
  deleted: number;
  modified: number;
  moved: number;
}

/** What a change did to a record, for people: a move with the same content is no change. */
export type ChangeStatus = 'added' | 'modified' | 'deleted';

/** The kinds a `kinds` filter accepts. */
export const DIFF_STATUS_KINDS: readonly ChangeStatus[] = ['added', 'modified', 'deleted'];

export interface DiffSummary {
  total: number;
  counts: Partial<Record<EntityType, DiffCounts>>;
  /** Every changed id, sorted by type, then id. */
  ids: string[];
  /**
   * Each changed record's kind, by id (the web's branch markers). From the same
   * entries as `counts`, with `moved` left out.
   */
  status: Record<string, ChangeStatus>;
}

export interface DiffPage {
  from_sha: string;
  to_sha: string;
  /** Present on the first page only (no cursor given). */
  summary?: DiffSummary;
  changes: EntityChange[];
  /** Names of the page's records, from their files. */
  names: Record<string, string>;
  next_cursor: string | null;
}

export interface DiffRefsOptions {
  types?: readonly EntityType[];
  ids?: readonly string[];
  /** Only changes of these kinds (applied like `types`). */
  kinds?: readonly ChangeStatus[];
  cursor?: string;
  /** Page size, 1–200 (default 50). */
  limit?: number;
}

export const DIFF_PAGE_DEFAULT = 50;
export const DIFF_PAGE_MAX = 200;

/** The record types (for validating `types` filters). */
export const DIFF_ENTITY_TYPES: readonly EntityType[] = Object.keys(ENTITY_DIRECTORIES) as EntityType[];

// ─── Refs ──────────────────────────────────────────────────────────────────

const TAG_PREFIXES = ['snap/', 'discarded/', 'merged/'];
const HEX_SHA = /^[0-9a-f]{7,40}$/i;
const FULL_SHA = /^[0-9a-f]{40}$/;

export { revParseCommit } from './refs-util.js';

function assertSafeRef(ref: unknown): asserts ref is string {
  if (
    typeof ref !== 'string' ||
    ref.length === 0 ||
    ref.length > TAG_NAME_INPUT_MAX ||
    ref.startsWith('-') ||
    ref.includes('..') ||
    ref.includes('@{') ||
    /[:~^*?[\\\s]/.test(ref) ||
    [...ref].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)
  ) {
    throw new BranchError('not a branch, tag or commit', 400, 'invalid_ref');
  }
}

/**
 * Resolve `ref` (main, a branch name, a `snap/`, `discarded/` or `merged/`
 * tag, or a commit SHA) to a commit SHA. Refuses anything else before git runs.
 */
export async function resolveDiffRef(mainRoot: string, ref: string): Promise<{ ref: string; sha: string }> {
  assertSafeRef(ref);
  let sha: string | null = null;
  if (ref === MAIN_BRANCH) sha = await revParseCommit(mainRoot, 'refs/heads/main');
  else if (TAG_PREFIXES.some((p) => ref.startsWith(p))) sha = await revParseCommit(mainRoot, `refs/tags/${ref}`);
  else {
    const isBranch = existingBranchName(ref);
    if (isBranch) sha = await revParseCommit(mainRoot, `refs/heads/${ref}`);
    if (!sha && HEX_SHA.test(ref)) sha = await revParseCommit(mainRoot, ref);
    if (!sha && !isBranch && !HEX_SHA.test(ref)) throw new BranchError('not a branch, tag or commit', 400, 'invalid_ref');
  }
  if (!sha) throw new BranchError('no such branch, tag or commit', 404, 'unknown_ref');
  return { ref, sha };
}

/** Resolve a branch name only (not main, a tag or a SHA) to its tip. */
export async function resolveBranchTip(mainRoot: string, name: string): Promise<string> {
  assertSafeRef(name);
  if (name === MAIN_BRANCH) throw new BranchError('main has no changes against itself', 400, 'invalid_ref');
  if (TAG_PREFIXES.some((p) => name.startsWith(p)) || !existingBranchName(name)) {
    throw new BranchError('not a branch name', 400, 'invalid_ref');
  }
  const sha = await revParseCommit(mainRoot, `refs/heads/${name}`);
  if (!sha) throw new BranchError('no such branch', 404, 'unknown_ref');
  return sha;
}

/** `git merge-base` of two commits; 409 `no_merge_base` only when git says there is none (exit 1). */
export async function mergeBaseOf(mainRoot: string, a: string, b: string): Promise<string> {
  try {
    return (await git(mainRoot, ['merge-base', a, b])).trim();
  } catch (err) {
    if (/\(exit 1\)/.test((err as Error).message)) throw new BranchError('the branch shares no history with main', 409, 'no_merge_base');
    throw err;
  }
}

/** Where `branch` left main: `git merge-base main <branch>`. */
export async function mergeBase(mainRoot: string, branch: string): Promise<string> {
  const tip = await resolveBranchTip(mainRoot, branch);
  const main = await resolveDiffRef(mainRoot, MAIN_BRANCH);
  return mergeBaseOf(mainRoot, main.sha, tip);
}

// ─── Schema-derived array rules ────────────────────────────────────────────

/** Path patterns (segments joined by `/`, `*` for array items) per type. */
export interface ArrayRules {
  sets: Set<string>;
  ordered: Set<string>;
}

/**
 * Unique arrays whose order means something (kept in order, so a reorder is
 * reported). Every other `uniqueItems` array of scalars is a set.
 */
const ORDERED_UNIQUE: Partial<Record<EntityType, string[]>> = {
  album: ['items'],
};

let rulesCache: Map<EntityType, ArrayRules> | null = null;

type SchemaNode = Record<string, unknown>;

/** Follow an RFC 6901 fragment (`/$defs/x`) inside a schema document. */
function atPointer(doc: SchemaNode, fragment: string): SchemaNode | undefined {
  if (fragment === '' || fragment === '/') return doc;
  let cur: unknown = doc;
  for (const raw of fragment.replace(/^\//, '').split('/')) {
    const k = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~');
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as SchemaNode)[k];
  }
  return cur && typeof cur === 'object' ? (cur as SchemaNode) : undefined;
}

export function loadRules(): Map<EntityType, ArrayRules> {
  if (rulesCache) return rulesCache;
  const dir = defaultSchemaDir();
  const byId = new Map<string, SchemaNode>();
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const s = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as SchemaNode;
    if (typeof s.$id === 'string') byId.set(s.$id, s);
  }
  /** The target of a `$ref`, with the document it lives in; undefined when unknown. */
  const resolve = (ref: string, doc: SchemaNode): { node: SchemaNode; doc: SchemaNode } | undefined => {
    const hash = ref.indexOf('#');
    const base = hash >= 0 ? ref.slice(0, hash) : ref;
    const frag = hash >= 0 ? ref.slice(hash + 1) : '';
    const target = base === '' ? doc : byId.get(base);
    if (!target) return undefined;
    const node = atPointer(target, frag);
    return node ? { node, doc: target } : undefined;
  };
  const out = new Map<EntityType, ArrayRules>();
  for (const [type, file] of Object.entries(ENTITY_SCHEMA_NAMES) as [EntityType, string][]) {
    const sets = new Set<string>();
    const root = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as SchemaNode;
    /** `chain`: the `$ref`s followed to get here, so a cycle stops instead of recursing forever. */
    const deref = (node: unknown, doc: SchemaNode, chain: ReadonlySet<string>): { n: SchemaNode; doc: SchemaNode; chain: ReadonlySet<string> } | null => {
      if (!node || typeof node !== 'object') return null;
      let n = node as SchemaNode;
      let d = doc;
      let c = chain;
      while (typeof n.$ref === 'string') {
        const key = `${String(d.$id ?? '')}|${n.$ref}`;
        if (c.has(key)) return null;
        c = new Set([...c, key]);
        const r = resolve(n.$ref, d);
        if (!r) break;
        // Keep the node's own keywords beside the $ref (2020-12 allows both).
        const { $ref: _ignored, ...rest } = n;
        n = { ...r.node, ...rest };
        d = r.doc;
      }
      return { n, doc: d, chain: c };
    };
    const isScalarItems = (items: unknown, doc: SchemaNode, chain: ReadonlySet<string>): boolean => {
      const r = deref(items, doc, chain);
      if (!r) return false;
      const t = r.n.type;
      return t === 'string' || t === 'number' || t === 'integer' || t === 'boolean';
    };
    const walk = (node: unknown, at: string[], doc: SchemaNode, chain: ReadonlySet<string>) => {
      if (at.length > 12) return;
      const r = deref(node, doc, chain);
      if (!r) return;
      const { n } = r;
      for (const key of ['allOf', 'anyOf', 'oneOf'] as const) {
        const list = n[key];
        if (Array.isArray(list)) for (const s of list) walk(s, at, r.doc, r.chain);
      }
      const props = n.properties;
      if (props && typeof props === 'object') {
        for (const [k, v] of Object.entries(props as SchemaNode)) walk(v, [...at, k], r.doc, r.chain);
      }
      if (n.type === 'array' || n.items !== undefined) {
        if (n.uniqueItems === true && isScalarItems(n.items, r.doc, r.chain)) sets.add(at.join('/'));
        else if (n.items) walk(n.items, [...at, '*'], r.doc, r.chain);
      }
    };
    walk(root, [], root, new Set());
    const ordered = new Set(ORDERED_UNIQUE[type] ?? []);
    for (const o of ordered) sets.delete(o);
    out.set(type, { sets, ordered });
  }
  rulesCache = out;
  return out;
}

// ─── Frontmatter diff ──────────────────────────────────────────────────────

/** Changed on every write; listing them would hide the real change. */
export const IGNORED_TOP_LEVEL = new Set(['updated', 'updated_by']);

/** A plain object: not an array, not a Date (gray-matter parses YAML dates into Dates). */
export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

/** Order-insensitive for object keys, order-sensitive for arrays; Dates by time. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  if (isPlainObject(a)) {
    if (!isPlainObject(b)) return false;
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

/** RFC 6901 escaping of one pointer segment. */
export const seg = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');

const orNull = (v: unknown) => (v === undefined ? null : v);

/** Stable key of an array item: its `id`, or `kind:other_id` for relations. */
export function itemKey(item: unknown): string | null {
  if (!isPlainObject(item)) return null;
  if (typeof item.id === 'string' && item.id) return item.id;
  if (typeof item.kind === 'string' && typeof item.other_id === 'string') return `${item.kind}:${item.other_id}`;
  return null;
}

export function keyedItems(arr: unknown[]): Map<string, unknown> | null {
  const m = new Map<string, unknown>();
  for (const x of arr) {
    const k = itemKey(x);
    if (k === null || m.has(k)) return null;
    m.set(k, x);
  }
  return m;
}

/** A typed key for a set member (`1` and `"1"` differ). */
export const memberKey = (v: unknown) => JSON.stringify(v instanceof Date ? v.toISOString() : v) ?? 'undefined';
/** The pointer segment for a set member: strings as written, anything else as JSON. */
const memberSeg = (v: unknown) => seg(typeof v === 'string' ? v : memberKey(v));

function counts(arr: unknown[]): Map<string, { value: unknown; n: number }> {
  const m = new Map<string, { value: unknown; n: number }>();
  for (const x of arr) {
    const k = memberKey(x);
    const e = m.get(k);
    if (e) e.n++;
    else m.set(k, { value: x, n: 1 });
  }
  return m;
}

/**
 * Field changes from `before` to `after` (frontmatter objects) as JSON-pointer
 * paths. Pure: no git, no I/O (29.6 reuses it for the three-way merge).
 * Arrays of objects with `id` (or relations' `kind:other_id`) match by that
 * key, which is also the pointer segment; `uniqueItems` arrays of scalars are
 * sets (one entry per added or removed member, duplicates counted); album
 * `items` also report `reordered`; other arrays compare by position. A field
 * that is `null` on one side and missing on the other is no change.
 */
export function diffFrontmatter(before: Record<string, unknown> | null, after: Record<string, unknown> | null, type: EntityType): FieldChange[] {
  const rules = loadRules().get(type) ?? { sets: new Set<string>(), ordered: new Set<string>() };
  const out: FieldChange[] = [];

  const walk = (ptr: string, pattern: string[], a: unknown, b: unknown) => {
    if ((a === undefined || a === null) && (b === undefined || b === null)) return;
    if (deepEqual(a, b)) return;
    if (isPlainObject(a) && isPlainObject(b)) {
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
      for (const k of keys) walk(`${ptr}/${seg(k)}`, [...pattern, k], a[k], b[k]);
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      const pat = pattern.join('/');
      const ordered = rules.ordered.has(pat);
      if (rules.sets.has(pat) || ordered) {
        const ca = counts(a);
        const cb = counts(b);
        for (const [k, { value, n }] of ca) for (let i = cb.get(k)?.n ?? 0; i < n; i++) out.push({ path: `${ptr}/${memberSeg(value)}`, before: value, after: null });
        for (const [k, { value, n }] of cb) for (let i = ca.get(k)?.n ?? 0; i < n; i++) out.push({ path: `${ptr}/${memberSeg(value)}`, before: null, after: value });
        if (ordered) {
          const common = (xs: unknown[], other: Map<string, unknown>) => xs.map(memberKey).filter((k) => other.has(k));
          if (common(a, cb).join('\u0000') !== common(b, ca).join('\u0000')) out.push({ path: ptr, before: a, after: b, change: 'reordered' });
        }
        return;
      }
      const ka = keyedItems(a);
      const kb = keyedItems(b);
      if (ka && kb && (ka.size > 0 || kb.size > 0)) {
        const keys = [...new Set([...ka.keys(), ...kb.keys()])];
        for (const k of keys) {
          const x = ka.get(k);
          const y = kb.get(k);
          if (x === undefined) out.push({ path: `${ptr}/${seg(k)}`, before: null, after: y });
          else if (y === undefined) out.push({ path: `${ptr}/${seg(k)}`, before: x, after: null });
          else walk(`${ptr}/${seg(k)}`, [...pattern, '*'], x, y);
        }
        return;
      }
      const n = Math.max(a.length, b.length);
      for (let i = 0; i < n; i++) {
        if (i >= a.length) out.push({ path: `${ptr}/${i}`, before: null, after: b[i] });
        else if (i >= b.length) out.push({ path: `${ptr}/${i}`, before: a[i], after: null });
        else walk(`${ptr}/${i}`, [...pattern, '*'], a[i], b[i]);
      }
      return;
    }
    out.push({ path: ptr, before: orNull(a), after: orNull(b) });
  };

  const a = before ?? {};
  const b = after ?? {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !IGNORED_TOP_LEVEL.has(k)).sort();
  for (const k of keys) walk(`/${seg(k)}`, [k], a[k], b[k]);
  return out;
}

/** Labels for id-keyed items named in `fields` (a conclusion's `fact`, else a `title`). */
function itemLabels(fields: FieldChange[], ...sides: (Record<string, unknown> | null)[]): Record<string, string> | undefined {
  const wanted = new Set<string>();
  for (const f of fields) for (const s of f.path.split('/').slice(1)) wanted.add(s.replace(/~1/g, '/').replace(/~0/g, '~'));
  const out: Record<string, string> = {};
  const visit = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (isPlainObject(v)) {
      if (typeof v.id === 'string' && wanted.has(v.id) && !out[v.id]) {
        const label = typeof v.fact === 'string' ? v.fact : typeof v.title === 'string' ? v.title : null;
        if (label) out[v.id] = label;
      }
      Object.values(v).forEach(visit);
    }
  };
  for (const s of sides) if (s) visit(s);
  return Object.keys(out).length ? out : undefined;
}

// ─── Reading blobs ─────────────────────────────────────────────────────────

const ZERO_SHA = /^0+$/;

/** Blobs by object name (a SHA or `<rev>:<path>`), through one `cat-file --batch`. Missing names are absent. */
export async function readObjects(mainRoot: string, names: string[]): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  if (names.length === 0) return out;
  const buf = await gitBytes(mainRoot, ['cat-file', '--batch'], { input: names.join('\n') + '\n' });
  let pos = 0;
  let i = 0;
  while (pos < buf.length && i < names.length) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) break;
    const header = buf.toString('utf8', pos, nl);
    const name = names[i++]!;
    if (header.endsWith(' missing') || header.endsWith(' ambiguous')) {
      pos = nl + 1;
      continue;
    }
    const size = Number(header.split(' ')[2]);
    if (!Number.isFinite(size)) break;
    out.set(name, buf.subarray(nl + 1, nl + 1 + size));
    pos = nl + 1 + size + 1;
  }
  return out;
}

export interface Side {
  fm: Record<string, unknown> | null;
  body: string;
  error: boolean;
}

export function parseSide(bytes: Buffer | undefined): Side {
  if (!bytes) return { fm: null, body: '', error: false };
  try {
    const f = parseFrontmatter(bytes.toString('utf8'));
    return { fm: f.frontmatter as unknown as Record<string, unknown>, body: f.body, error: false };
  } catch {
    return { fm: null, body: '', error: true };
  }
}

function buildChange(id: string, type: EntityType, change: ChangeKind, from: Side, to: Side, paths: { from?: string; to?: string }): EntityChange {
  const named = to.fm ?? from.fm;
  const out: EntityChange = {
    id,
    type,
    name: named ? pickDisplayName(named as unknown as FrontmatterBase, type) : null,
    change,
    fields: [],
  };
  if (paths.from && paths.to && paths.from !== paths.to) {
    out.from_path = paths.from;
    out.to_path = paths.to;
  }
  if (from.error || to.error) {
    out.parse_error = from.error && to.error ? 'both' : from.error ? 'from' : 'to';
    return out;
  }
  out.fields = diffFrontmatter(from.fm, to.fm, type);
  const labels = itemLabels(out.fields, from.fm, to.fm);
  if (labels) out.item_labels = labels;
  const body = unifiedLineDiff(from.body, to.body);
  if (body) out.body = body;
  return out;
}

// ─── Summary and pages ─────────────────────────────────────────────────────

interface RawEntry {
  id: string;
  type: EntityType;
  change: ChangeKind;
  fromBlob: string | null;
  toBlob: string | null;
  fromPath?: string;
  toPath?: string;
}

const ENTITY_DIRS = Object.values(ENTITY_DIRECTORIES);

async function rawChanges(mainRoot: string, fromSha: string, toSha: string): Promise<RawEntry[]> {
  const out = await git(mainRoot, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', fromSha, toSha, '--', ...ENTITY_DIRS]);
  const tokens = out.split('\0');
  const byId = new Map<string, { type: EntityType; parts: { path: string; old: string; new: string }[] }>();
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const head = tokens[i]!;
    const p = tokens[i + 1]!;
    if (!head.startsWith(':')) break;
    const [, , oldSha, newSha] = head.slice(1).split(' ');
    const m = isEntityRelPath(p);
    // Only files the store reads: not misplaced in a bucket, and in their own type's folder.
    if (!m || m.misplaced || entityTypeOfId(m.id) !== m.type) continue;
    const key = `${m.type}\u0000${m.id}`;
    const e = byId.get(key) ?? { type: m.type, parts: [] };
    e.parts.push({ path: p, old: oldSha ?? '', new: newSha ?? '' });
    byId.set(key, e);
  }
  const entries: RawEntry[] = [];
  for (const [key, { type, parts }] of byId) {
    const id = key.split('\u0000')[1]!;
    const froms = parts.filter((x) => !ZERO_SHA.test(x.old));
    const tos = parts.filter((x) => !ZERO_SHA.test(x.new));
    const f = froms[0];
    const t = tos[0];
    if (!f && t) entries.push({ id, type, change: 'added', fromBlob: null, toBlob: t.new, toPath: t.path });
    else if (f && !t) entries.push({ id, type, change: 'deleted', fromBlob: f.old, toBlob: null, fromPath: f.path });
    else if (f && t) {
      const moved = f.path !== t.path;
      // Same content at the same path: a mode-only change, not a change to the record.
      if (!moved && f.old === t.new) continue;
      entries.push({
        id,
        type,
        change: moved && f.old === t.new ? 'moved' : 'modified',
        fromBlob: f.old,
        toBlob: t.new,
        fromPath: f.path,
        toPath: t.path,
      });
    }
  }
  entries.sort((a, b) => (a.type === b.type ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.type < b.type ? -1 : 1));
  return entries;
}

interface CursorData {
  f: string;
  t: string;
  o: number;
  q: string;
}

const filterKey = (scope: string, types?: readonly string[], ids?: readonly string[], kinds?: readonly string[]) =>
  createHash('sha256')
    .update(JSON.stringify([scope, [...(types ?? [])].sort(), [...(ids ?? [])].sort(), ...(kinds?.length ? [[...kinds].sort()] : [])]))
    .digest('hex')
    .slice(0, 16);

function encodeCursor(c: CursorData): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}

const badCursor = () => new BranchError('the cursor is not valid for this request', 400, 'invalid_cursor');

async function decodeCursor(mainRoot: string, cursor: string, q: string): Promise<CursorData> {
  let c: unknown;
  try {
    c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw badCursor();
  }
  if (!isPlainObject(c)) throw badCursor();
  const { f, t, o } = c;
  if (typeof f !== 'string' || !FULL_SHA.test(f) || typeof t !== 'string' || !FULL_SHA.test(t)) throw badCursor();
  if (typeof o !== 'number' || !Number.isInteger(o) || o < 0) throw badCursor();
  if (c.q !== q) throw badCursor();
  // The commits must still exist (a forged cursor, or one from before a gc).
  if ((await revParseCommit(mainRoot, f)) !== f || (await revParseCommit(mainRoot, t)) !== t) throw badCursor();
  return { f, t, o, q };
}

async function pageOf(mainRoot: string, entries: RawEntry[]): Promise<{ changes: EntityChange[]; names: Record<string, string> }> {
  const blobs = [...new Set(entries.flatMap((e) => [e.fromBlob, e.toBlob]).filter((x): x is string => !!x))];
  const objects = await readObjects(mainRoot, blobs);
  const changes: EntityChange[] = [];
  const names: Record<string, string> = {};
  for (const e of entries) {
    const from = parseSide(e.fromBlob ? objects.get(e.fromBlob) : undefined);
    const to = parseSide(e.toBlob ? objects.get(e.toBlob) : undefined);
    const paths: { from?: string; to?: string } = {};
    if (e.fromPath) paths.from = e.fromPath;
    if (e.toPath) paths.to = e.toPath;
    const c = buildChange(e.id, e.type, e.change, from, to, paths);
    changes.push(c);
    if (c.name) names[c.id] = c.name;
  }
  return { changes, names };
}

/** Summary (first page) and one page between two commits; `scope` ties a cursor to its request. */
async function diffCommits(mainRoot: string, resolve: () => Promise<{ from: string; to: string }>, opts: DiffRefsOptions, scope: string): Promise<DiffPage> {
  const limit = opts.limit ?? DIFF_PAGE_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1 || limit > DIFF_PAGE_MAX) throw new BranchError(`limit must be 1–${DIFF_PAGE_MAX}`, 400, 'invalid_limit');
  const q = filterKey(scope, opts.types, opts.ids, opts.kinds);
  let fromSha: string;
  let toSha: string;
  let offset = 0;
  if (opts.cursor) {
    const c = await decodeCursor(mainRoot, opts.cursor, q);
    fromSha = c.f;
    toSha = c.t;
    offset = c.o;
  } else {
    ({ from: fromSha, to: toSha } = await resolve());
  }
  let entries = await rawChanges(mainRoot, fromSha, toSha);
  if (opts.types?.length) {
    const t = new Set(opts.types);
    entries = entries.filter((e) => t.has(e.type));
  }
  if (opts.ids?.length) {
    const s = new Set(opts.ids);
    entries = entries.filter((e) => s.has(e.id));
  }
  if (opts.kinds?.length) {
    const k = new Set<ChangeKind>(opts.kinds);
    entries = entries.filter((e) => k.has(e.change));
  }
  const slice = entries.slice(offset, offset + limit);
  const { changes, names } = await pageOf(mainRoot, slice);
  const next = offset + limit < entries.length ? encodeCursor({ f: fromSha, t: toSha, o: offset + limit, q }) : null;
  const page: DiffPage = { from_sha: fromSha, to_sha: toSha, changes, names, next_cursor: next };
  if (!opts.cursor) {
    const c: Partial<Record<EntityType, DiffCounts>> = {};
    for (const e of entries) {
      const x = (c[e.type] ??= { added: 0, deleted: 0, modified: 0, moved: 0 });
      x[e.change]++;
    }
    const status: Record<string, ChangeStatus> = {};
    for (const e of entries) if (e.change !== 'moved') status[e.id] = e.change;
    page.summary = { total: entries.length, counts: c, ids: entries.map((e) => e.id), status };
  }
  return page;
}

/**
 * The records changed between `from` and `to` (spec §8): the summary (first
 * page only) and one page of changes. With `cursor`, `from` and `to` are
 * ignored and the cursor's commits are used, so pages stay consistent even if
 * a branch moves meanwhile.
 */
export async function diffRefs(mainRoot: string, from: string, to: string, opts: DiffRefsOptions = {}): Promise<DiffPage> {
  return diffCommits(
    mainRoot,
    async () => ({ from: (await resolveDiffRef(mainRoot, from)).sha, to: (await resolveDiffRef(mainRoot, to)).sha }),
    opts,
    'refs',
  );
}

/**
 * What `branch` changed since it left main (spec §6 `get_branch_changes`).
 * Branches only; the tip is resolved once and the merge base taken from it.
 * A cursor is tied to the branch name, and the name is checked on every page.
 */
export async function diffBranch(mainRoot: string, branch: string, opts: DiffRefsOptions = {}): Promise<DiffPage> {
  const tip = await resolveBranchTip(mainRoot, branch);
  return diffCommits(
    mainRoot,
    async () => {
      const main = await resolveDiffRef(mainRoot, MAIN_BRANCH);
      return { from: await mergeBaseOf(mainRoot, main.sha, tip), to: tip };
    },
    opts,
    `branch:${branch}`,
  );
}

/**
 * What a discarded branch changed (an abandoned hypothesis'
 * page): from where its kept tip (`discarded/<branch>/<time>`) left main to
 * that tip. Discarded tags only; a cursor is tied to the tag.
 */
export async function diffDiscarded(mainRoot: string, tag: string, opts: DiffRefsOptions = {}): Promise<DiffPage> {
  if (!tag.startsWith('discarded/')) throw new BranchError('not a discarded tag', 400, 'invalid_ref');
  const tip = (await resolveDiffRef(mainRoot, tag)).sha;
  return diffCommits(
    mainRoot,
    async () => {
      const main = await resolveDiffRef(mainRoot, MAIN_BRANCH);
      return { from: await mergeBaseOf(mainRoot, main.sha, tip), to: tip };
    },
    opts,
    `discarded:${tag}`,
  );
}

// ─── One entity ────────────────────────────────────────────────────────────

/**
 * The record type of an id, by its prefix; null for anything else:
 * through `entityTypeFromPrefix`, so an artifact is one with either prefix
 * (`AR-`, or the legacy `A-`) — deriving it from `ID_PREFIXES` alone
 * left every `AR-` artifact out of diffs and merges.
 */
export function entityTypeOfId(id: string): EntityType | null {
  const dash = id.indexOf('-');
  if (dash <= 0) return null;
  return entityTypeFromPrefix(id.slice(0, dash));
}

/** The first of `paths` that exists at `sha`, with its blob id (one `cat-file --batch-check`). */
async function blobAt(mainRoot: string, sha: string, paths: string[]): Promise<{ path: string; blob: string } | null> {
  const out = await git(mainRoot, ['cat-file', '--batch-check'], { input: paths.map((p) => `${sha}:${p}`).join('\n') + '\n' });
  const lines = out.split('\n');
  for (let i = 0; i < paths.length; i++) {
    const [oid, kind] = (lines[i] ?? '').split(' ');
    if (kind === 'blob' && oid && FULL_SHA.test(oid)) return { path: paths[i]!, blob: oid };
  }
  return null;
}

/** The store's rule for entity file names (`<PREFIX>-<rest>`, see `isEntityRelPath`), plus a length bound. */
const ID_SHAPE = /^[A-Za-z]+-[A-Za-z0-9_-]+$/;

/** One record between two refs (spec §6 `diff_entity`). */
export async function diffEntity(
  mainRoot: string,
  id: string,
  from: string,
  to: string,
): Promise<{ from_sha: string; to_sha: string; change: EntityChange | UnchangedEntity; names: Record<string, string> }> {
  const type = typeof id === 'string' && id.length <= 100 && ID_SHAPE.test(id) ? entityTypeOfId(id) : null;
  if (!type) throw new BranchError('not a record id', 400, 'invalid_id');
  const f = await resolveDiffRef(mainRoot, from);
  const t = await resolveDiffRef(mainRoot, to);
  const paths = candidatePaths(type, id);
  const [a, b] = await Promise.all([blobAt(mainRoot, f.sha, paths), blobAt(mainRoot, t.sha, paths)]);
  if (!a && !b) throw new BranchError('the record exists at neither point', 404, 'not_found');
  const objects = await readObjects(mainRoot, [...new Set([a?.blob, b?.blob].filter((x): x is string => !!x))]);
  const fromSide = parseSide(a ? objects.get(a.blob) : undefined);
  const toSide = parseSide(b ? objects.get(b.blob) : undefined);
  const names: Record<string, string> = {};
  if (a && b && a.blob === b.blob && a.path === b.path) {
    const fm = toSide.fm ?? fromSide.fm;
    const name = fm ? pickDisplayName(fm as unknown as FrontmatterBase, type) : null;
    if (name) names[id] = name;
    return { from_sha: f.sha, to_sha: t.sha, change: { id, type, name, change: 'unchanged', fields: [] }, names };
  }
  const kind: ChangeKind = !a ? 'added' : !b ? 'deleted' : a.blob === b.blob ? 'moved' : 'modified';
  const paths2: { from?: string; to?: string } = {};
  if (a) paths2.from = a.path;
  if (b) paths2.to = b.path;
  const change = buildChange(id, type, kind, fromSide, toSide, paths2);
  if (change.name) names[id] = change.name;
  return { from_sha: f.sha, to_sha: t.sha, change, names };
}
