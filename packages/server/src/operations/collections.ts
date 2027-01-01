/**
 * Collections of sources (CL-) and the people on a source by role.
 *
 * Like every registry operation these stage over MCP (an agent's proposals
 * wait for review, with provenance and `_batch_id` batches); the web app sends
 * `direct_execute: true` so the user's own edits apply at once.
 *
 *   create_collection        title, description, parent, first sources
 *   update_collection        rename, describe, move (no cycles)
 *   update_collection_items  add / remove sources and sub-collections
 *   update_source_people     add / remove / set people by role on a source
 *
 * Safe to re-run: membership and roles behave as sets, so applying twice never
 * duplicates anything, and `existing` answers `unchanged` (already in place),
 * `exists` (a collection of that title already sits there) or
 * `already_proposed` (the same proposal is waiting for review) instead of
 * staging again. A source is never modified by collection membership.
 */
import {
  getEntityRow,
  isCollectionWithin,
  listCollectionTree,
  loadStagingFile,
  newCollectionId,
  newFrontmatterBase,
  readEntity,
  SOURCE_ROLES,
  type SourceRole,
  type TransactionContext,
} from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type { ExistingOutcome, OperationDefinition, OperationExecutionCtx } from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';
import { requestFingerprint } from './execute.js';

const U = '[0-9A-HJKMNP-TV-Z]{26}';
const COLLECTION_ID = new RegExp(`^CL-${U}$`);
const SOURCE_ID = new RegExp(`^S-${U}$`);
const PERSON_ID = new RegExp(`^P-${U}$`);
const MAX_ITEMS = 1000;

type Prov = OperationExecutionCtx['provenance'] | { kind: 'human' };
type Rec = Record<string, unknown>;
interface Proposed {
  proposed_by: Prov;
  proposed_at: string;
}

/* ------------------------------------------------------------ parsing helpers */

class Bad extends Error {}
const hasControl = (s: string, newlines: boolean) =>
  [...s].some((c) => c.charCodeAt(0) < 0x20 && !(newlines && (c === '\n' || c === '\t' || c === '\r')));
function text(op: string, key: string, v: unknown, max: number, newlines = false): string {
  if (typeof v !== 'string' || v.length > max || hasControl(v, newlines)) throw new Bad(`${op}: ${key} must be text of at most ${max} characters`);
  return v;
}
function id(op: string, key: string, v: unknown, re: RegExp, what: string): string {
  if (typeof v !== 'string' || !re.test(v)) throw new Bad(`${op}: ${key} must be ${what}`);
  return v;
}
function idList(op: string, key: string, v: unknown, re: RegExp, what: string): string[] {
  if (!Array.isArray(v) || v.length > MAX_ITEMS) throw new Bad(`${op}: ${key} must be an array of at most ${MAX_ITEMS} ${what}`);
  // Repeats are harmless (set semantics): keep the first.
  return [...new Set(v.map((x, i) => id(op, `${key}[${i}]`, x, re, what)))];
}
function only(op: string, v: Rec, allowed: string[]): void {
  for (const k of Object.keys(v)) if (!allowed.includes(k)) throw new Bad(`${op}: unexpected property '${k}' (allowed: ${allowed.join(', ')})`);
}
function parse<T>(op: string, input: unknown, requestId: string, fn: (v: Rec) => T): T | ProblemDetails {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return validationProblem(requestId, `${op}: args must be an object`);
  try {
    return fn(input as Rec);
  } catch (e) {
    if (e instanceof Bad) return validationProblem(requestId, e.message);
    throw e;
  }
}
const titleKey = (t: string) => t.trim().toLocaleLowerCase();
const bodyOf = (s: string | undefined) => (s && s.trim() ? `${s.trim()}\n` : '');
const by = (p: Prov): Rec => (p.kind === 'human' ? { ...actingHumanProvenance() } : (p as unknown as Rec));
const stamp = (fm: Rec, p: Prov, now: string): Rec => ({ ...fm, updated: now, updated_by: by(p) });
const exists = (ctx: ServerContext, entityId: string, type: string) => getEntityRow(ctx.index, entityId)?.type === type;
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function missing(op: string, ectx: OperationExecutionCtx, refs: { collections?: string[]; sources?: string[]; persons?: string[] }): ProblemDetails | null {
  const fail = (m: string) => validationProblem(ectx.requestId, `${op}: ${m}`);
  for (const c of refs.collections ?? []) if (!exists(ectx.ctx, c, 'collection')) return fail(`no collection ${c}`);
  for (const s of refs.sources ?? []) if (!exists(ectx.ctx, s, 'source')) return fail(`no source ${s}`);
  for (const p of refs.persons ?? []) if (!exists(ectx.ctx, p, 'person')) return fail(`no person ${p}`);
  return null;
}

/** A sibling collection with this title under this parent (case-insensitive), other than `except`. */
function sibling(ctx: ServerContext, title: string, parentId: string | null, except?: string): string | null {
  const key = titleKey(title);
  const hit = listCollectionTree(ctx.index).find((c) => c.collection_id !== except && (c.parent_id ?? null) === parentId && titleKey(c.title) === key);
  return hit?.collection_id ?? null;
}

/** Comparable form of a payload: what was asked, without who/when. */
function argsOf(payload: Rec): string {
  const { proposed_by: _b, proposed_at: _a, ...rest } = payload;
  return requestFingerprint('args', rest);
}

/** Still-pending proposals of `operation` for `target` (null: any target), with their payloads. */
async function pendingProposals(ctx: ServerContext, operation: string, target: string | null): Promise<Array<{ request_id: string; payload: Rec }>> {
  const rows = (
    target === null
      ? ctx.index.db.prepare("SELECT request_id FROM staged_writes WHERE status = 'proposed' AND operation = ?").all(operation)
      : ctx.index.db.prepare("SELECT request_id FROM staged_writes WHERE status = 'proposed' AND operation = ? AND target_entity = ?").all(operation, target)
  ) as Array<{ request_id: string }>;
  const out: Array<{ request_id: string; payload: Rec }> = [];
  for (const r of rows) {
    try {
      const f = await loadStagingFile(ctx.index, ctx.dataRepoRoot, r.request_id);
      const payload = (f.frontmatter as unknown as Rec).payload;
      if (payload && typeof payload === 'object') out.push({ request_id: r.request_id, payload: payload as Rec });
    } catch {
      // decided meanwhile, or unreadable: not a pending duplicate
    }
  }
  return out;
}

async function identicalPending(ctx: ServerContext, operation: string, target: string, args: Rec, what: string): Promise<ExistingOutcome | null> {
  const want = argsOf(args);
  for (const p of await pendingProposals(ctx, operation, target)) {
    if (argsOf(p.payload) === want) {
      return { status: 'already_proposed', detail: `the same ${what} is already waiting for review`, request_id: p.request_id, target_entity: target };
    }
  }
  return null;
}

/* ------------------------------------------------------------ create_collection */

export interface CreateCollectionArgs {
  title: string;
  description?: string;
  parent_id?: string;
  sources?: string[];
}
export interface CreateCollectionPayload extends CreateCollectionArgs, Proposed {
  collection_id: string;
}

export const createCollectionOperation: OperationDefinition<CreateCollectionArgs, CreateCollectionPayload> = {
  name: 'create_collection',
  description:
    'Create a collection: a titled, described set of sources (e.g. a family\'s letters), optionally inside another collection (parent_id) and with its first sources. Adding a source never changes or re-uploads it. Titles are unique among siblings (case-insensitive): if one with this title already sits under the same parent, nothing is created and the answer is {status: "exists", collection_id}; if the same create is already waiting for review, {status: "already_proposed"}. New collections are private. Staged; approve via approve_staged_write. The new id is collection_id in the staged payload.',
  argsSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200 },
      description: { type: 'string', maxLength: 20000, description: 'Markdown.' },
      parent_id: { type: 'string', pattern: COLLECTION_ID.source, description: 'The collection to create it in; omit for a top-level collection.' },
      sources: { type: 'array', items: { type: 'string', pattern: SOURCE_ID.source }, maxItems: MAX_ITEMS, description: 'Sources to put in it straight away.' },
    },
    required: ['title'],
    additionalProperties: false,
  },
  parseArgs: (input, rid) =>
    parse('create_collection', input, rid, (v) => {
      const op = 'create_collection';
      only(op, v, ['title', 'description', 'parent_id', 'sources']);
      const title = text(op, 'title', v.title, 200).trim();
      if (!title) throw new Bad(`${op}: title is required`);
      const out: CreateCollectionArgs = { title };
      if (v.description !== undefined) out.description = text(op, 'description', v.description, 20000, true);
      if (v.parent_id !== undefined) out.parent_id = id(op, 'parent_id', v.parent_id, COLLECTION_ID, 'a collection id (CL-…)');
      if (v.sources !== undefined) out.sources = idList(op, 'sources', v.sources, SOURCE_ID, 'source ids (S-…)');
      return out;
    }),
  validateAsync: async (a, ectx) => missing('create_collection', ectx, { collections: a.parent_id ? [a.parent_id] : [], sources: a.sources ?? [] }),
  async existing(a, ectx, { direct }) {
    const parent = a.parent_id ?? null;
    const hit = sibling(ectx.ctx, a.title, parent);
    if (hit) return { status: 'exists', detail: `a collection titled "${a.title}" already exists here`, target_entity: hit, ids: { collection_id: hit } };
    if (direct) return null;
    for (const p of await pendingProposals(ectx.ctx, 'create_collection', null)) {
      if (typeof p.payload.title === 'string' && titleKey(p.payload.title) === titleKey(a.title) && ((p.payload.parent_id as string | undefined) ?? null) === parent) {
        const cid = typeof p.payload.collection_id === 'string' ? p.payload.collection_id : undefined;
        return { status: 'already_proposed', detail: `creating "${a.title}" here is already waiting for review`, request_id: p.request_id, ...(cid ? { ids: { collection_id: cid } } : {}) };
      }
    }
    return null;
  },
  buildPayload: (a, ectx) => ({ ...a, collection_id: newCollectionId(), proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() }),
  targetEntity: (a) => a.parent_id ?? null,
  apply(tx: TransactionContext, p: CreateCollectionPayload, ctx: ServerContext) {
    // Approval may come later: a sibling of the same title may exist by then.
    const hit = sibling(ctx, p.title, p.parent_id ?? null);
    if (hit) throw new Error(`create_collection.apply: a collection titled "${p.title}" already exists here (${hit})`);
    const now = ctx.now();
    const fm: Rec = {
      ...newFrontmatterBase({ id: p.collection_id, type: 'collection', schemaVersion: 1, now, by: by(p.proposed_by) as never }),
      visibility: 'private',
      title: p.title,
      sources: [...new Set(p.sources ?? [])],
      ...(p.parent_id ? { parent_id: p.parent_id } : {}),
    };
    tx.writeEntity('collection', { frontmatter: fm as never, body: bodyOf(p.description) });
  },
};

/* ------------------------------------------------------------ update_collection */

export interface UpdateCollectionArgs {
  collection_id: string;
  title?: string;
  description?: string;
  /** null: make it a top-level collection. */
  parent_id?: string | null;
}
export type UpdateCollectionPayload = UpdateCollectionArgs & Proposed;

export const updateCollectionOperation: OperationDefinition<UpdateCollectionArgs, UpdateCollectionPayload> = {
  name: 'update_collection',
  description:
    'Rename, describe or move a collection (parent_id; null makes it top-level; a collection cannot move into itself or its own sub-collections, and titles stay unique among siblings). Answers {status: "unchanged"} when it already looks like that. Staged.',
  argsSchema: {
    type: 'object',
    properties: {
      collection_id: { type: 'string', pattern: COLLECTION_ID.source },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      description: { type: 'string', maxLength: 20000, description: 'Markdown; replaces the description.' },
      parent_id: { type: ['string', 'null'], pattern: COLLECTION_ID.source },
    },
    required: ['collection_id'],
    additionalProperties: false,
  },
  parseArgs: (input, rid) =>
    parse('update_collection', input, rid, (v) => {
      const op = 'update_collection';
      only(op, v, ['collection_id', 'title', 'description', 'parent_id']);
      const out: UpdateCollectionArgs = { collection_id: id(op, 'collection_id', v.collection_id, COLLECTION_ID, 'a collection id (CL-…)') };
      if (v.title !== undefined) {
        out.title = text(op, 'title', v.title, 200).trim();
        if (!out.title) throw new Bad(`${op}: title cannot be empty`);
      }
      if (v.description !== undefined) out.description = text(op, 'description', v.description, 20000, true);
      if (v.parent_id !== undefined) out.parent_id = v.parent_id === null ? null : id(op, 'parent_id', v.parent_id, COLLECTION_ID, 'a collection id (CL-…)');
      if (Object.keys(out).length === 1) throw new Bad(`${op}: nothing to change`);
      return out;
    }),
  async validateAsync(a, ectx) {
    const bad = missing('update_collection', ectx, { collections: [a.collection_id, ...(a.parent_id ? [a.parent_id] : [])] });
    if (bad) return bad;
    if (a.parent_id && isCollectionWithin(ectx.ctx.index, a.parent_id, a.collection_id)) {
      return validationProblem(ectx.requestId, 'update_collection: a collection cannot move into itself or one of its own sub-collections');
    }
    const fm = (await readEntity(ectx.ctx.dataRepoRoot, 'collection', a.collection_id)).frontmatter as Rec;
    const title = a.title ?? (fm.title as string);
    const parent = a.parent_id !== undefined ? a.parent_id : ((fm.parent_id as string | undefined) ?? null);
    if (sibling(ectx.ctx, title, parent, a.collection_id)) return validationProblem(ectx.requestId, `update_collection: a collection titled "${title}" already exists there`);
    return null;
  },
  async existing(a, ectx, { direct }) {
    const e = await readEntity(ectx.ctx.dataRepoRoot, 'collection', a.collection_id);
    const fm = e.frontmatter as Rec;
    const same =
      (a.title === undefined || a.title === fm.title) &&
      (a.parent_id === undefined || (a.parent_id ?? null) === ((fm.parent_id as string | undefined) ?? null)) &&
      (a.description === undefined || bodyOf(a.description) === e.body);
    if (same) return { status: 'unchanged', detail: 'the collection already looks like that', target_entity: a.collection_id };
    return direct ? null : identicalPending(ectx.ctx, 'update_collection', a.collection_id, a as unknown as Rec, 'change');
  },
  buildPayload: (a, ectx) => ({ ...a, proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() }),
  targetEntity: (a) => a.collection_id,
  async apply(tx, p, ctx) {
    if (p.parent_id && isCollectionWithin(ctx.index, p.parent_id, p.collection_id)) throw new Error('update_collection.apply: that move would create a cycle');
    const e = await readEntity(ctx.dataRepoRoot, 'collection', p.collection_id);
    const fm = stamp(e.frontmatter as Rec, p.proposed_by, ctx.now());
    if (p.title !== undefined) fm.title = p.title;
    if (p.parent_id !== undefined) {
      if (p.parent_id === null) delete fm.parent_id;
      else fm.parent_id = p.parent_id;
    }
    tx.writeEntity('collection', { frontmatter: fm as never, body: p.description !== undefined ? bodyOf(p.description) : e.body });
  },
};

/* ------------------------------------------------------------ update_collection_items */

export interface UpdateCollectionItemsArgs {
  collection_id: string;
  add_sources?: string[];
  remove_sources?: string[];
  /** Collections to move into this one (their parent becomes this collection). */
  add_subcollections?: string[];
  /** Sub-collections to take out (they become top-level). */
  remove_subcollections?: string[];
}
export type UpdateCollectionItemsPayload = UpdateCollectionItemsArgs & Proposed;

interface ItemsEffect {
  addSources: string[];
  removeSources: string[];
  addSubs: string[];
  removeSubs: string[];
}

/** What a call would actually change; items already in place are skipped. */
async function itemsEffect(ctx: ServerContext, a: UpdateCollectionItemsArgs): Promise<ItemsEffect> {
  const fm = (await readEntity(ctx.dataRepoRoot, 'collection', a.collection_id)).frontmatter as Rec;
  const current = new Set(strList(fm.sources));
  const parentOf = new Map(listCollectionTree(ctx.index).map((c) => [c.collection_id, c.parent_id]));
  return {
    addSources: (a.add_sources ?? []).filter((s) => !current.has(s)),
    removeSources: (a.remove_sources ?? []).filter((s) => current.has(s)),
    addSubs: (a.add_subcollections ?? []).filter((c) => parentOf.get(c) !== a.collection_id),
    removeSubs: (a.remove_subcollections ?? []).filter((c) => parentOf.get(c) === a.collection_id),
  };
}

export const updateCollectionItemsOperation: OperationDefinition<UpdateCollectionItemsArgs, UpdateCollectionItemsPayload> = {
  name: 'update_collection_items',
  description:
    'Add sources to a collection or remove them (the source itself is never changed, deleted or re-uploaded), and add or remove sub-collections (adding moves that collection under this one; removing makes it top-level). Items already in place are skipped, so re-running is safe; when nothing would change the answer is {status: "unchanged"}. Up to 1000 ids per list. Staged.',
  argsSchema: {
    type: 'object',
    properties: {
      collection_id: { type: 'string', pattern: COLLECTION_ID.source },
      add_sources: { type: 'array', items: { type: 'string', pattern: SOURCE_ID.source }, maxItems: MAX_ITEMS },
      remove_sources: { type: 'array', items: { type: 'string', pattern: SOURCE_ID.source }, maxItems: MAX_ITEMS },
      add_subcollections: { type: 'array', items: { type: 'string', pattern: COLLECTION_ID.source }, maxItems: MAX_ITEMS },
      remove_subcollections: { type: 'array', items: { type: 'string', pattern: COLLECTION_ID.source }, maxItems: MAX_ITEMS },
    },
    required: ['collection_id'],
    additionalProperties: false,
  },
  parseArgs: (input, rid) =>
    parse('update_collection_items', input, rid, (v) => {
      const op = 'update_collection_items';
      only(op, v, ['collection_id', 'add_sources', 'remove_sources', 'add_subcollections', 'remove_subcollections']);
      const out: UpdateCollectionItemsArgs = { collection_id: id(op, 'collection_id', v.collection_id, COLLECTION_ID, 'a collection id (CL-…)') };
      if (v.add_sources !== undefined) out.add_sources = idList(op, 'add_sources', v.add_sources, SOURCE_ID, 'source ids (S-…)');
      if (v.remove_sources !== undefined) out.remove_sources = idList(op, 'remove_sources', v.remove_sources, SOURCE_ID, 'source ids (S-…)');
      if (v.add_subcollections !== undefined) out.add_subcollections = idList(op, 'add_subcollections', v.add_subcollections, COLLECTION_ID, 'collection ids (CL-…)');
      if (v.remove_subcollections !== undefined) out.remove_subcollections = idList(op, 'remove_subcollections', v.remove_subcollections, COLLECTION_ID, 'collection ids (CL-…)');
      const n = (out.add_sources?.length ?? 0) + (out.remove_sources?.length ?? 0) + (out.add_subcollections?.length ?? 0) + (out.remove_subcollections?.length ?? 0);
      if (n === 0) throw new Bad(`${op}: give add_sources, remove_sources, add_subcollections or remove_subcollections`);
      const both = (x?: string[], y?: string[]) => (x ?? []).find((i) => (y ?? []).includes(i));
      const clash = both(out.add_sources, out.remove_sources) ?? both(out.add_subcollections, out.remove_subcollections);
      if (clash) throw new Bad(`${op}: ${clash} is both added and removed`);
      if ((out.add_subcollections ?? []).includes(out.collection_id)) throw new Bad(`${op}: a collection cannot contain itself`);
      return out;
    }),
  async validateAsync(a, ectx) {
    const op = 'update_collection_items';
    const bad = missing(op, ectx, { collections: [a.collection_id, ...(a.add_subcollections ?? []), ...(a.remove_subcollections ?? [])], sources: a.add_sources ?? [] });
    if (bad) return bad;
    for (const c of a.add_subcollections ?? []) {
      // Moving c under this collection is a cycle when this collection sits inside c.
      if (isCollectionWithin(ectx.ctx.index, a.collection_id, c)) return validationProblem(ectx.requestId, `${op}: ${c} contains this collection, so it cannot go inside it`);
      const row = listCollectionTree(ectx.ctx.index).find((x) => x.collection_id === c);
      if (row && row.parent_id !== a.collection_id && sibling(ectx.ctx, row.title, a.collection_id, c)) {
        return validationProblem(ectx.requestId, `${op}: this collection already has a sub-collection titled "${row.title}"`);
      }
    }
    for (const c of a.remove_subcollections ?? []) {
      const row = listCollectionTree(ectx.ctx.index).find((x) => x.collection_id === c);
      if (row && row.parent_id === a.collection_id && sibling(ectx.ctx, row.title, null, c)) {
        return validationProblem(ectx.requestId, `${op}: a top-level collection titled "${row.title}" already exists`);
      }
    }
    return null;
  },
  async existing(a, ectx, { direct }) {
    const e = await itemsEffect(ectx.ctx, a);
    if (!e.addSources.length && !e.removeSources.length && !e.addSubs.length && !e.removeSubs.length) {
      return { status: 'unchanged', detail: 'the collection already holds exactly these items', target_entity: a.collection_id };
    }
    return direct ? null : identicalPending(ectx.ctx, 'update_collection_items', a.collection_id, a as unknown as Rec, 'change');
  },
  buildPayload: (a, ectx) => ({ ...a, proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() }),
  targetEntity: (a) => a.collection_id,
  async apply(tx, p, ctx) {
    const now = ctx.now();
    for (const c of p.add_subcollections ?? []) {
      if (isCollectionWithin(ctx.index, p.collection_id, c)) throw new Error(`update_collection_items.apply: moving ${c} here would create a cycle`);
    }
    const e = await readEntity(ctx.dataRepoRoot, 'collection', p.collection_id);
    const fm = e.frontmatter as Rec;
    const current = strList(fm.sources);
    const remove = new Set(p.remove_sources ?? []);
    const next = [...new Set([...current.filter((s) => !remove.has(s)), ...(p.add_sources ?? [])])];
    if (next.length !== current.length || next.some((s, i) => s !== current[i])) {
      tx.writeEntity('collection', { frontmatter: { ...stamp(fm, p.proposed_by, now), sources: next } as never, body: e.body });
    }
    // Sub-collections: the child records its parent.
    for (const c of p.add_subcollections ?? []) {
      const child = await readEntity(ctx.dataRepoRoot, 'collection', c);
      const cfm = child.frontmatter as Rec;
      if (cfm.parent_id === p.collection_id) continue;
      tx.writeEntity('collection', { frontmatter: { ...stamp(cfm, p.proposed_by, now), parent_id: p.collection_id } as never, body: child.body });
    }
    for (const c of p.remove_subcollections ?? []) {
      const child = await readEntity(ctx.dataRepoRoot, 'collection', c);
      const cfm = child.frontmatter as Rec;
      if (cfm.parent_id !== p.collection_id) continue;
      const { parent_id: _gone, ...rest } = stamp(cfm, p.proposed_by, now);
      tx.writeEntity('collection', { frontmatter: rest as never, body: child.body });
    }
  },
};

/* ------------------------------------------------------------ update_source_people */

export interface PersonRole {
  person_id: string;
  role: SourceRole;
}
export interface UpdateSourcePeopleArgs {
  source_id: string;
  add?: PersonRole[];
  remove?: PersonRole[];
  /** Replace the whole list (not with add/remove). */
  set?: PersonRole[];
}
export type UpdateSourcePeoplePayload = UpdateSourcePeopleArgs & Proposed;

const ROLE_SET = new Set<string>(SOURCE_ROLES);
const personRoleSchema = {
  type: 'object',
  properties: { person_id: { type: 'string', pattern: PERSON_ID.source }, role: { type: 'string', enum: [...SOURCE_ROLES] } },
  required: ['person_id', 'role'],
  additionalProperties: false,
} as const;

function personRoles(op: string, key: string, v: unknown): PersonRole[] {
  if (!Array.isArray(v) || v.length > 500) throw new Bad(`${op}: ${key} must be an array of at most 500 {person_id, role}`);
  const out: PersonRole[] = [];
  const seen = new Set<string>();
  v.forEach((x, i) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Bad(`${op}: ${key}[${i}] must be {person_id, role}`);
    only(op, x as Rec, ['person_id', 'role']);
    const pid = id(op, `${key}[${i}].person_id`, (x as Rec).person_id, PERSON_ID, 'a person id (P-…)');
    const role = (x as Rec).role;
    if (typeof role !== 'string' || !ROLE_SET.has(role)) throw new Bad(`${op}: ${key}[${i}].role must be one of ${SOURCE_ROLES.join(', ')}`);
    const k = `${pid}|${role}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ person_id: pid, role: role as SourceRole });
  });
  return out;
}

const keyOf = (p: PersonRole) => `${p.person_id}|${p.role}`;
function currentPeople(fm: Rec): PersonRole[] {
  const out: PersonRole[] = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(fm.people) ? (fm.people as Rec[]) : []) {
    if (typeof p?.person_id !== 'string' || typeof p?.role !== 'string' || !ROLE_SET.has(p.role)) continue;
    const e = { person_id: p.person_id, role: p.role as SourceRole };
    if (seen.has(keyOf(e))) continue;
    seen.add(keyOf(e));
    out.push(e);
  }
  return out;
}
/** The list after the call: set replaces; otherwise remove, then add what is missing (order kept). */
export function nextPeople(current: PersonRole[], a: UpdateSourcePeopleArgs): PersonRole[] {
  if (a.set) return a.set;
  const gone = new Set((a.remove ?? []).map(keyOf));
  const kept = current.filter((p) => !gone.has(keyOf(p)));
  const have = new Set(kept.map(keyOf));
  return [...kept, ...(a.add ?? []).filter((p) => !have.has(keyOf(p)))];
}
const samePeople = (x: PersonRole[], y: PersonRole[]) => x.length === y.length && x.every((p, i) => keyOf(p) === keyOf(y[i]!));

export const updateSourcePeopleOperation: OperationDefinition<UpdateSourcePeopleArgs, UpdateSourcePeoplePayload> = {
  name: 'update_source_people',
  description:
    'Set who wrote a source, who received it and who is mentioned in it: add and remove {person_id, role} entries (role: writer, recipient or mentioned; a source can have several people in each role, and one person can hold several roles), or replace the whole list with set. Separate from evidence: existing evidence and its links are not touched. Entries already in place are skipped; when nothing would change the answer is {status: "unchanged"}. Staged.',
  argsSchema: {
    type: 'object',
    properties: {
      source_id: { type: 'string', pattern: SOURCE_ID.source },
      add: { type: 'array', items: personRoleSchema, maxItems: 500 },
      remove: { type: 'array', items: personRoleSchema, maxItems: 500 },
      set: { type: 'array', items: personRoleSchema, maxItems: 500, description: 'The complete list; use instead of add/remove. An empty list removes everyone.' },
    },
    required: ['source_id'],
    additionalProperties: false,
  },
  parseArgs: (input, rid) =>
    parse('update_source_people', input, rid, (v) => {
      const op = 'update_source_people';
      only(op, v, ['source_id', 'add', 'remove', 'set']);
      const out: UpdateSourcePeopleArgs = { source_id: id(op, 'source_id', v.source_id, SOURCE_ID, 'a source id (S-…)') };
      if (v.set !== undefined) {
        if (v.add !== undefined || v.remove !== undefined) throw new Bad(`${op}: give either set, or add/remove`);
        out.set = personRoles(op, 'set', v.set);
        return out;
      }
      if (v.add !== undefined) out.add = personRoles(op, 'add', v.add);
      if (v.remove !== undefined) out.remove = personRoles(op, 'remove', v.remove);
      if (!out.add?.length && !out.remove?.length) throw new Bad(`${op}: give add, remove or set`);
      const removing = new Set((out.remove ?? []).map(keyOf));
      const clash = (out.add ?? []).find((p) => removing.has(keyOf(p)));
      if (clash) throw new Bad(`${op}: ${clash.person_id} as ${clash.role} is both added and removed`);
      return out;
    }),
  validateAsync: async (a, ectx) =>
    missing('update_source_people', ectx, { sources: [a.source_id], persons: [...new Set([...(a.add ?? []), ...(a.set ?? [])].map((p) => p.person_id))] }),
  async existing(a, ectx, { direct }) {
    const fm = (await readEntity(ectx.ctx.dataRepoRoot, 'source', a.source_id)).frontmatter as Rec;
    const cur = currentPeople(fm);
    const next = nextPeople(cur, a);
    // set compares as a set (order does not matter); add/remove by effect.
    const unchanged = a.set ? cur.length === next.length && new Set(cur.map(keyOf)).size === new Set([...cur, ...next].map(keyOf)).size : samePeople(cur, next);
    if (unchanged) return { status: 'unchanged', detail: 'the source already lists exactly these people and roles', target_entity: a.source_id };
    return direct ? null : identicalPending(ectx.ctx, 'update_source_people', a.source_id, a as unknown as Rec, 'change');
  },
  buildPayload: (a, ectx) => ({ ...a, proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() }),
  targetEntity: (a) => a.source_id,
  async apply(tx, p, ctx) {
    const e = await readEntity(ctx.dataRepoRoot, 'source', p.source_id);
    const fm = e.frontmatter as Rec;
    const next = nextPeople(currentPeople(fm), p);
    const out = stamp(fm, p.proposed_by, ctx.now());
    if (next.length) out.people = next.map((x) => ({ person_id: x.person_id, role: x.role }));
    else delete out.people;
    tx.writeEntity('source', { frontmatter: out as never, body: e.body });
  },
};

export const COLLECTION_OPERATIONS = [createCollectionOperation, updateCollectionOperation, updateCollectionItemsOperation, updateSourcePeopleOperation] as const;
