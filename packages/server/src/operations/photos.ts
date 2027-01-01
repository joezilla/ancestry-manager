/**
 * Epic 24 — photo albums: operations on albums (AL-) and photos (PH-).
 *
 * Like every registry operation these stage over MCP (an agent's proposals —
 * a transcription of a photo's back, who is in it — wait for approval). The
 * web app sends `direct_execute: true` so the user's own edits apply at once
 * (see registerWriteRoute's direct path).
 *
 *   create_album        title, parent, kind, description, date range, original
 *   update_album        rename, move (no cycles), cover, description, …
 *   update_album_items  add / remove / reorder photos
 *   create_photo        front (+ back) attachment, details, albums to join
 *   update_photo        details, back, transcription, events, people
 *                       (add / update / remove face entries)
 */
import { randomBytes } from 'node:crypto';
import {
  getEntityRow,
  isAlbumWithin,
  newAlbumId,
  newFrontmatterBase,
  newPhotoId,
  readEntity,
  type TransactionContext,
} from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type { JsonSchemaFragment, OperationDefinition, OperationExecutionCtx } from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

const U = '[0-9A-HJKMNP-TV-Z]{26}';
const ALBUM_ID = new RegExp(`^AL-${U}$`);
const PHOTO_ID = new RegExp(`^PH-${U}$`);
const ATTACHMENT_ID = new RegExp(`^AT-${U}$`);
const PERSON_ID = new RegExp(`^P-${U}$`);
const PLACE_ID = new RegExp(`^PL-${U}$`);
const ARTIFACT_ID = new RegExp(`^(A|AR)-${U}$`);
const FACE_ID = new RegExp(`^FACE-${U}$`);
const EVENT_REF = new RegExp(`^(P-${U}#CO-${U}|E-${U})$`);
const KINDS = ['personal', 'family-history', 'other'] as const;
type AlbumKind = (typeof KINDS)[number];

type Prov = OperationExecutionCtx['provenance'] | { kind: 'human' };
type Rec = Record<string, unknown>;

/* ------------------------------------------------------------ helpers */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A ULID-shaped id for a face entry (time + randomness, Crockford base32). */
export function newFaceId(): string {
  let t = Date.now();
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const rnd = [...randomBytes(16)].map((b) => CROCKFORD[b % 32]).join('');
  return `FACE-${time}${rnd}`;
}

const hasControl = (s: string, newlines: boolean) =>
  [...s].some((c) => c.charCodeAt(0) < 0x20 && !(newlines && (c === '\n' || c === '\t' || c === '\r')));

class Bad extends Error {}
function text(op: string, key: string, v: unknown, max: number, newlines = false): string {
  if (typeof v !== 'string' || v.length > max || hasControl(v, newlines)) throw new Bad(`${op}: ${key} must be text of at most ${max} characters`);
  return v;
}
function id(op: string, key: string, v: unknown, re: RegExp, what: string): string {
  if (typeof v !== 'string' || !re.test(v)) throw new Bad(`${op}: ${key} must be ${what}`);
  return v;
}
function idList(op: string, key: string, v: unknown, re: RegExp, what: string, max: number): string[] {
  if (!Array.isArray(v) || v.length > max) throw new Bad(`${op}: ${key} must be an array of at most ${max} ${what}`);
  const out = v.map((x, i) => id(op, `${key}[${i}]`, x, re, what));
  if (new Set(out).size !== out.length) throw new Bad(`${op}: ${key} lists an id twice`);
  return out;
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

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}
function region(op: string, key: string, v: unknown): Region {
  if (!v || typeof v !== 'object') throw new Bad(`${op}: ${key} must be {x, y, w, h}`);
  const r = v as Rec;
  only(op, r, ['x', 'y', 'w', 'h']);
  const n = (k: string) => {
    const x = r[k];
    if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > 1) throw new Bad(`${op}: ${key}.${k} must be a number from 0 to 1`);
    return Math.round(x * 10000) / 10000;
  };
  const out = { x: n('x'), y: n('y'), w: n('w'), h: n('h') };
  if (out.w <= 0 || out.h <= 0 || out.x + out.w > 1.0001 || out.y + out.h > 1.0001) throw new Bad(`${op}: ${key} must lie inside the picture`);
  return out;
}

const exists = (ctx: ServerContext, entityId: string, type: string) => getEntityRow(ctx.index, entityId)?.type === type;

async function checkRefs(
  op: string,
  ectx: OperationExecutionCtx,
  refs: { albums?: string[]; photos?: string[]; attachments?: string[]; persons?: string[]; places?: string[]; artifacts?: string[]; events?: string[] },
): Promise<ProblemDetails | null> {
  const { ctx, requestId } = ectx;
  const fail = (m: string) => validationProblem(requestId, `${op}: ${m}`);
  for (const a of refs.albums ?? []) if (!exists(ctx, a, 'album')) return fail(`no album ${a}`);
  for (const p of refs.photos ?? []) if (!exists(ctx, p, 'photo')) return fail(`no photo ${p}`);
  for (const a of refs.attachments ?? []) if (!exists(ctx, a, 'attachment')) return fail(`no attachment ${a} (upload it first with upload_attachment + create_attachment)`);
  for (const p of refs.persons ?? []) if (!exists(ctx, p, 'person')) return fail(`no person ${p}`);
  for (const p of refs.places ?? []) if (!exists(ctx, p, 'place')) return fail(`no place ${p}`);
  for (const a of refs.artifacts ?? []) if (!exists(ctx, a, 'artifact')) return fail(`no artifact ${a}`);
  for (const e of refs.events ?? []) {
    if (e.startsWith('E-')) {
      if (!exists(ctx, e, 'event')) return fail(`no event ${e}`);
      continue;
    }
    const [pid, co] = e.split('#') as [string, string];
    try {
      const fm = (await readEntity(ctx.dataRepoRoot, 'person', pid)).frontmatter as Rec;
      const cs = Array.isArray(fm.conclusions) ? (fm.conclusions as Rec[]) : [];
      if (!cs.some((c) => c.id === co)) return fail(`${pid} has no fact ${co}`);
    } catch {
      return fail(`no person ${pid}`);
    }
  }
  return null;
}

function by(p: Prov): Rec {
  return p.kind === 'human' ? { ...actingHumanProvenance() } : (p as unknown as Rec);
}
function stamp(fm: Rec, p: Prov, now: string): Rec {
  return { ...fm, updated: now, updated_by: by(p) };
}
const bodyOf = (s: string | undefined) => (s && s.trim() ? `${s.trim()}\n` : '');

interface Proposed {
  proposed_by: Prov;
  proposed_at: string;
}

/* ------------------------------------------------------------ create_album */

export interface CreateAlbumArgs {
  title: string;
  parent_id?: string;
  kind?: AlbumKind;
  description?: string;
  date_range?: string;
  original_artifact_id?: string;
}
export interface CreateAlbumPayload extends CreateAlbumArgs, Proposed {
  album_id: string;
}

const albumFields = {
  title: { type: 'string', minLength: 1, maxLength: 200 },
  kind: { type: 'string', enum: [...KINDS] },
  description: { type: 'string', maxLength: 20000, description: 'Markdown.' },
  date_range: { type: 'string', maxLength: 100, description: "Free text, e.g. '1920s–1950s'." },
  original_artifact_id: { type: 'string', pattern: ARTIFACT_ID.source, description: 'The physical album, if recorded as an Artifact.' },
} as const;

export const createAlbumOperation: OperationDefinition<CreateAlbumArgs, CreateAlbumPayload> = {
  name: 'create_album',
  description:
    'Create a photo album, optionally inside another album (parent_id). Albums hold photos in order; a photo can be in several albums. Staged; approve via approve_staged_write. Returns the new album id in the staged payload.',
  argsSchema: {
    type: 'object',
    properties: { ...albumFields, parent_id: { type: 'string', pattern: ALBUM_ID.source } },
    required: ['title'],
    additionalProperties: false,
  },
  parseArgs: (input, rid) =>
    parse('create_album', input, rid, (v) => {
      only('create_album', v, ['title', 'parent_id', 'kind', 'description', 'date_range', 'original_artifact_id']);
      const title = text('create_album', 'title', v.title, 200).trim();
      if (!title) throw new Bad('create_album: title is required');
      const out: CreateAlbumArgs = { title };
      if (v.parent_id !== undefined) out.parent_id = id('create_album', 'parent_id', v.parent_id, ALBUM_ID, 'an album id (AL-…)');
      if (v.kind !== undefined) {
        if (!KINDS.includes(v.kind as AlbumKind)) throw new Bad(`create_album: kind must be one of ${KINDS.join(', ')}`);
        out.kind = v.kind as AlbumKind;
      }
      if (v.description !== undefined) out.description = text('create_album', 'description', v.description, 20000, true);
      if (v.date_range !== undefined) out.date_range = text('create_album', 'date_range', v.date_range, 100).trim();
      if (v.original_artifact_id !== undefined) out.original_artifact_id = id('create_album', 'original_artifact_id', v.original_artifact_id, ARTIFACT_ID, 'an artifact id');
      return out;
    }),
  validateAsync: (a, ectx) =>
    checkRefs('create_album', ectx, { albums: a.parent_id ? [a.parent_id] : [], artifacts: a.original_artifact_id ? [a.original_artifact_id] : [] }),
  buildPayload: (a, ectx) => ({ ...a, album_id: newAlbumId(), proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() }),
  targetEntity: (a) => a.parent_id ?? null,
  apply(tx: TransactionContext, p: CreateAlbumPayload, ctx: ServerContext) {
    const now = ctx.now();
    const fm: Rec = {
      ...newFrontmatterBase({ id: p.album_id, type: 'album', schemaVersion: 1, now, by: by(p.proposed_by) as never }),
      title: p.title,
      kind: p.kind ?? 'family-history',
      items: [],
      ...(p.parent_id ? { parent_id: p.parent_id } : {}),
      ...(p.date_range ? { date_range: p.date_range } : {}),
      ...(p.original_artifact_id ? { original_artifact_id: p.original_artifact_id } : {}),
    };
    tx.writeEntity('album', { frontmatter: fm as never, body: bodyOf(p.description) });
  },
};

/* ------------------------------------------------------------ update_album */

export interface UpdateAlbumArgs {
  album_id: string;
  title?: string;
  /** null: make it a top-level album. */
  parent_id?: string | null;
  kind?: AlbumKind;
  description?: string;
  date_range?: string | null;
  cover_photo_id?: string | null;
  original_artifact_id?: string | null;
}
export type UpdateAlbumPayload = UpdateAlbumArgs & Proposed;

export const updateAlbumOperation: OperationDefinition<UpdateAlbumArgs, UpdateAlbumPayload> = {
  name: 'update_album',
  description:
    'Rename, move (parent_id; null makes it top-level; an album cannot move into itself or its own sub-albums), describe, or set the cover of a photo album. Fields set to null are cleared. Staged.',
  argsSchema: {
    type: 'object',
    properties: {
      album_id: { type: 'string', pattern: ALBUM_ID.source },
      ...albumFields,
      parent_id: { type: ['string', 'null'], pattern: ALBUM_ID.source },
      date_range: { type: ['string', 'null'], maxLength: 100 },
      cover_photo_id: { type: ['string', 'null'], pattern: PHOTO_ID.source, description: 'Must be one of the album’s photos.' },
      original_artifact_id: { type: ['string', 'null'], pattern: ARTIFACT_ID.source },
    },
    required: ['album_id'],
    additionalProperties: false,
  },
  parseArgs: (input, rid) =>
    parse('update_album', input, rid, (v) => {
      const op = 'update_album';
      only(op, v, ['album_id', 'title', 'parent_id', 'kind', 'description', 'date_range', 'cover_photo_id', 'original_artifact_id']);
      const out: UpdateAlbumArgs = { album_id: id(op, 'album_id', v.album_id, ALBUM_ID, 'an album id') };
      if (v.title !== undefined) {
        out.title = text(op, 'title', v.title, 200).trim();
        if (!out.title) throw new Bad(`${op}: title cannot be empty`);
      }
      if (v.parent_id !== undefined) out.parent_id = v.parent_id === null ? null : id(op, 'parent_id', v.parent_id, ALBUM_ID, 'an album id');
      if (v.kind !== undefined) {
        if (!KINDS.includes(v.kind as AlbumKind)) throw new Bad(`${op}: kind must be one of ${KINDS.join(', ')}`);
        out.kind = v.kind as AlbumKind;
      }
      if (v.description !== undefined) out.description = text(op, 'description', v.description, 20000, true);
      if (v.date_range !== undefined) out.date_range = v.date_range === null ? null : text(op, 'date_range', v.date_range, 100).trim();
      if (v.cover_photo_id !== undefined) out.cover_photo_id = v.cover_photo_id === null ? null : id(op, 'cover_photo_id', v.cover_photo_id, PHOTO_ID, 'a photo id');
      if (v.original_artifact_id !== undefined)
        out.original_artifact_id = v.original_artifact_id === null ? null : id(op, 'original_artifact_id', v.original_artifact_id, ARTIFACT_ID, 'an artifact id');
      if (Object.keys(out).length === 1) throw new Bad(`${op}: nothing to change`);
      return out;
    }),
  async validateAsync(a, ectx) {
    const bad = await checkRefs('update_album', ectx, {
      albums: [a.album_id, ...(a.parent_id ? [a.parent_id] : [])],
      artifacts: a.original_artifact_id ? [a.original_artifact_id] : [],
    });
    if (bad) return bad;
    if (a.parent_id && isAlbumWithin(ectx.ctx.index, a.parent_id, a.album_id)) {
      return validationProblem(ectx.requestId, 'update_album: an album cannot move into itself or one of its own sub-albums');
    }
    if (a.cover_photo_id) {
      const fm = (await readEntity(ectx.ctx.dataRepoRoot, 'album', a.album_id)).frontmatter as Rec;
      if (!(Array.isArray(fm.items) && fm.items.includes(a.cover_photo_id))) {
        return validationProblem(ectx.requestId, `update_album: ${a.cover_photo_id} is not in this album`);
      }
    }
    return null;
  },
  buildPayload: (a, ectx) => ({ ...a, proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() }),
  targetEntity: (a) => a.album_id,
  async apply(tx, p, ctx) {
    if (p.parent_id && isAlbumWithin(ctx.index, p.parent_id, p.album_id)) throw new Error('update_album.apply: that move would create a cycle');
    const e = await readEntity(ctx.dataRepoRoot, 'album', p.album_id);
    const fm: Rec = stamp(e.frontmatter as Rec, p.proposed_by, ctx.now());
    const setOrClear = (k: string, v: unknown) => {
      if (v === undefined) return;
      if (v === null || v === '') delete fm[k];
      else fm[k] = v;
    };
    if (p.title !== undefined) fm.title = p.title;
    if (p.kind !== undefined) fm.kind = p.kind;
    setOrClear('parent_id', p.parent_id);
    setOrClear('date_range', p.date_range);
    setOrClear('cover_photo_id', p.cover_photo_id);
    setOrClear('original_artifact_id', p.original_artifact_id);
    tx.writeEntity('album', { frontmatter: fm as never, body: p.description !== undefined ? bodyOf(p.description) : e.body });
  },
};

/* ------------------------------------------------------------ update_album_items */

export interface UpdateAlbumItemsArgs {
  album_id: string;
  add?: string[];
  /** Index to insert the added photos at (default: the end). */
  position?: number;
  remove?: string[];
  /** The full new order; must list exactly the album's photos (after add/remove). */
  order?: string[];
}
export type UpdateAlbumItemsPayload = UpdateAlbumItemsArgs & Proposed;

export function nextItems(current: string[], a: UpdateAlbumItemsArgs): string[] {
  let items = current.filter((x) => !(a.remove ?? []).includes(x));
  const add = (a.add ?? []).filter((x) => !items.includes(x));
  const at = a.position === undefined ? items.length : Math.min(Math.max(a.position, 0), items.length);
  items = [...items.slice(0, at), ...add, ...items.slice(at)];
  if (a.order) {
    const same = a.order.length === items.length && a.order.every((x) => items.includes(x));
    if (!same) throw new Error('order must list exactly the album’s photos');
    items = [...a.order];
  }
  return items;
}

export const updateAlbumItemsOperation: OperationDefinition<UpdateAlbumItemsArgs, UpdateAlbumItemsPayload> = {
  name: 'update_album_items',
  description:
    'Add photos to an album (at position, default the end), remove them (the photo itself stays), or set the full order. Staged.',
  argsSchema: {
    type: 'object',
    properties: {
      album_id: { type: 'string', pattern: ALBUM_ID.source },
      add: { type: 'array', items: { type: 'string', pattern: PHOTO_ID.source }, maxItems: 1000 },
      position: { type: 'integer', minimum: 0 },
      remove: { type: 'array', items: { type: 'string', pattern: PHOTO_ID.source }, maxItems: 1000 },
      order: { type: 'array', items: { type: 'string', pattern: PHOTO_ID.source }, maxItems: 5000 },
    },
    required: ['album_id'],
    additionalProperties: false,
  },
  parseArgs: (input, rid) =>
    parse('update_album_items', input, rid, (v) => {
      const op = 'update_album_items';
      only(op, v, ['album_id', 'add', 'position', 'remove', 'order']);
      const out: UpdateAlbumItemsArgs = { album_id: id(op, 'album_id', v.album_id, ALBUM_ID, 'an album id') };
      if (v.add !== undefined) out.add = idList(op, 'add', v.add, PHOTO_ID, 'photo ids', 1000);
      if (v.remove !== undefined) out.remove = idList(op, 'remove', v.remove, PHOTO_ID, 'photo ids', 1000);
      if (v.order !== undefined) out.order = idList(op, 'order', v.order, PHOTO_ID, 'photo ids', 5000);
      if (v.position !== undefined) {
        if (!Number.isInteger(v.position) || (v.position as number) < 0) throw new Bad(`${op}: position must be a whole number ≥ 0`);
        out.position = v.position as number;
      }
      if (!out.add?.length && !out.remove?.length && !out.order) throw new Bad(`${op}: give add, remove or order`);
      return out;
    }),
  async validateAsync(a, ectx) {
    const bad = await checkRefs('update_album_items', ectx, { albums: [a.album_id], photos: a.add ?? [] });
    if (bad) return bad;
    const fm = (await readEntity(ectx.ctx.dataRepoRoot, 'album', a.album_id)).frontmatter as Rec;
    try {
      nextItems(Array.isArray(fm.items) ? (fm.items as string[]) : [], a);
    } catch (e) {
      return validationProblem(ectx.requestId, `update_album_items: ${(e as Error).message}`);
    }
    return null;
  },
  buildPayload: (a, ectx) => ({ ...a, proposed_by: ectx.provenance, proposed_at: ectx.ctx.now() }),
  targetEntity: (a) => a.album_id,
  async apply(tx, p, ctx) {
    const e = await readEntity(ctx.dataRepoRoot, 'album', p.album_id);
    const fm = stamp(e.frontmatter as Rec, p.proposed_by, ctx.now());
    const items = nextItems(Array.isArray(fm.items) ? (fm.items as string[]) : [], p);
    fm.items = items;
    if (typeof fm.cover_photo_id === 'string' && !items.includes(fm.cover_photo_id)) delete fm.cover_photo_id;
    tx.writeEntity('album', { frontmatter: fm as never, body: e.body });
  },
};

/* ------------------------------------------------------------ photos: shared fields */

export interface BackText {
  text: string;
  language?: string;
  translation?: string;
}
export interface FaceInput {
  person_id?: string;
  label?: string;
  region?: Region;
}

const regionSchema = {
  type: 'object',
  properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
  required: ['x', 'y', 'w', 'h'],
  additionalProperties: false,
  description: 'Face box on the front, as fractions of the width/height (0..1).',
} as const;
const backTextSchema = {
  type: 'object',
  properties: {
    text: { type: 'string', maxLength: 10000, description: 'What is written on the back, as written (keep spelling and line breaks).' },
    language: { type: 'string', maxLength: 40 },
    translation: { type: 'string', maxLength: 10000 },
  },
  required: ['text'],
  additionalProperties: false,
} as const;
const photoFields = {
  title: { type: 'string', maxLength: 200 },
  date: { type: 'string', maxLength: 100, description: "When it was taken, as written: '12 May 1921', 'abt. 1925', 'summer 1938'." },
  place_ref: { type: 'string', pattern: PLACE_ID.source },
  place_text: { type: 'string', maxLength: 300 },
  notes: { type: 'string', maxLength: 20000, description: 'Markdown notes about the picture.' },
  events: {
    type: 'array',
    items: { type: 'string', pattern: EVENT_REF.source },
    maxItems: 50,
    description: 'What it shows: a person’s fact (P-…#CO-…, e.g. their marriage) or an Event (E-…). Replaces the list.',
  },
  back_text: backTextSchema,
  original_artifact_id: { type: 'string', pattern: ARTIFACT_ID.source, description: 'The physical print, if recorded as an Artifact.' },
  tags: { type: 'array', items: { type: 'string', maxLength: 100 }, maxItems: 50 },
} as const;

function backText(op: string, v: unknown): BackText {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Bad(`${op}: back_text must be {text, language?, translation?}`);
  const b = v as Rec;
  only(op, b, ['text', 'language', 'translation']);
  const out: BackText = { text: text(op, 'back_text.text', b.text, 10000, true) };
  if (b.language !== undefined) out.language = text(op, 'back_text.language', b.language, 40).trim();
  if (b.translation !== undefined) out.translation = text(op, 'back_text.translation', b.translation, 10000, true);
  return out;
}
function face(op: string, key: string, v: unknown): FaceInput {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Bad(`${op}: ${key} must be an object`);
  const f = v as Rec;
  only(op, f, ['person_id', 'label', 'region']);
  const out: FaceInput = {};
  if (f.person_id !== undefined) out.person_id = id(op, `${key}.person_id`, f.person_id, PERSON_ID, 'a person id');
  if (f.label !== undefined) out.label = text(op, `${key}.label`, f.label, 200).trim();
  if (f.region !== undefined) out.region = region(op, `${key}.region`, f.region);
  if (!out.person_id && !out.label) throw new Bad(`${op}: ${key} needs person_id or a label`);
  return out;
}
function tags(op: string, v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 50) throw new Bad(`${op}: tags must be an array of at most 50`);
  return [...new Set(v.map((t, i) => text(op, `tags[${i}]`, t, 100).trim()).filter(Boolean))];
}

/* ------------------------------------------------------------ create_photo */

export interface CreatePhotoArgs {
  front_attachment_id: string;
  back_attachment_id?: string;
  album_ids?: string[];
  title?: string;
  date?: string;
  place_ref?: string;
  place_text?: string;
  notes?: string;
  events?: string[];
  back_text?: BackText;
  people?: FaceInput[];
  original_artifact_id?: string;
  tags?: string[];
}
export interface CreatePhotoPayload extends Omit<CreatePhotoArgs, 'people'>, Proposed {
  photo_id: string;
  people?: Array<FaceInput & { id: string }>;
}

export const createPhotoOperation: OperationDefinition<CreatePhotoArgs, CreatePhotoPayload> = {
  name: 'create_photo',
  description:
    'Create a photo from an uploaded image (front_attachment_id; upload with upload_attachment + create_attachment first), optionally with the back of the print, details, people (person_id or a label, with an optional face box) and the albums to add it to. Staged.',
  argsSchema: {
    type: 'object',
    properties: {
      front_attachment_id: { type: 'string', pattern: ATTACHMENT_ID.source },
      back_attachment_id: { type: 'string', pattern: ATTACHMENT_ID.source },
      album_ids: { type: 'array', items: { type: 'string', pattern: ALBUM_ID.source }, maxItems: 20 },
      ...photoFields,
      people: {
        type: 'array',
        maxItems: 200,
        items: {
          type: 'object',
          properties: { person_id: { type: 'string', pattern: PERSON_ID.source }, label: { type: 'string', maxLength: 200 }, region: regionSchema },
          additionalProperties: false,
        },
      },
    },
    required: ['front_attachment_id'],
    additionalProperties: false,
  },
  parseArgs: (input, rid) =>
    parse('create_photo', input, rid, (v) => {
      const op = 'create_photo';
      only(op, v, ['front_attachment_id', 'back_attachment_id', 'album_ids', 'title', 'date', 'place_ref', 'place_text', 'notes', 'events', 'back_text', 'people', 'original_artifact_id', 'tags']);
      const out: CreatePhotoArgs = { front_attachment_id: id(op, 'front_attachment_id', v.front_attachment_id, ATTACHMENT_ID, 'an attachment id') };
      if (v.back_attachment_id !== undefined) out.back_attachment_id = id(op, 'back_attachment_id', v.back_attachment_id, ATTACHMENT_ID, 'an attachment id');
      if (v.album_ids !== undefined) out.album_ids = idList(op, 'album_ids', v.album_ids, ALBUM_ID, 'album ids', 20);
      if (v.title !== undefined) out.title = text(op, 'title', v.title, 200).trim();
      if (v.date !== undefined) out.date = text(op, 'date', v.date, 100).trim();
      if (v.place_ref !== undefined) out.place_ref = id(op, 'place_ref', v.place_ref, PLACE_ID, 'a place id');
      if (v.place_text !== undefined) out.place_text = text(op, 'place_text', v.place_text, 300).trim();
      if (v.notes !== undefined) out.notes = text(op, 'notes', v.notes, 20000, true);
      if (v.events !== undefined) out.events = idList(op, 'events', v.events, EVENT_REF, 'fact (P-…#CO-…) or event (E-…) refs', 50);
      if (v.back_text !== undefined) out.back_text = backText(op, v.back_text);
      if (v.people !== undefined) {
        if (!Array.isArray(v.people) || v.people.length > 200) throw new Bad(`${op}: people must be an array of at most 200`);
        out.people = v.people.map((f, i) => face(op, `people[${i}]`, f));
      }
      if (v.original_artifact_id !== undefined) out.original_artifact_id = id(op, 'original_artifact_id', v.original_artifact_id, ARTIFACT_ID, 'an artifact id');
      if (v.tags !== undefined) out.tags = tags(op, v.tags);
      if (out.back_text && !out.back_attachment_id) {
        // A transcription without a back image is allowed (the back may be described, not scanned).
      }
      return out;
    }),
  validateAsync: (a, ectx) =>
    checkRefs('create_photo', ectx, {
      attachments: [a.front_attachment_id, ...(a.back_attachment_id ? [a.back_attachment_id] : [])],
      albums: a.album_ids ?? [],
      persons: (a.people ?? []).flatMap((f) => (f.person_id ? [f.person_id] : [])),
      places: a.place_ref ? [a.place_ref] : [],
      artifacts: a.original_artifact_id ? [a.original_artifact_id] : [],
      events: a.events ?? [],
    }),
  buildPayload: (a, ectx) => {
    const { people, ...rest } = a;
    return {
      ...rest,
      ...(people?.length ? { people: people.map((f) => ({ id: newFaceId(), ...f })) } : {}),
      photo_id: newPhotoId(),
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  targetEntity: (a) => a.album_ids?.[0] ?? null,
  async apply(tx, p, ctx) {
    const now = ctx.now();
    const fm: Rec = {
      ...newFrontmatterBase({ id: p.photo_id, type: 'photo', schemaVersion: 1, now, by: by(p.proposed_by) as never }),
      front: { attachment_id: p.front_attachment_id },
      ...(p.back_attachment_id ? { back: { attachment_id: p.back_attachment_id } } : {}),
      ...(p.title ? { title: p.title } : {}),
      ...(p.date ? { date: p.date } : {}),
      ...(p.place_ref ? { place_ref: p.place_ref } : {}),
      ...(p.place_text ? { place_text: p.place_text } : {}),
      ...(p.people?.length ? { people: p.people.map(cleanFace) } : {}),
      ...(p.events?.length ? { events: p.events } : {}),
      ...(p.back_text ? { back_text: p.back_text } : {}),
      ...(p.original_artifact_id ? { original_artifact_id: p.original_artifact_id } : {}),
      ...(p.tags?.length ? { tags: p.tags } : {}),
    };
    tx.writeEntity('photo', { frontmatter: fm as never, body: bodyOf(p.notes) });
    for (const albumId of p.album_ids ?? []) {
      const e = await readEntity(ctx.dataRepoRoot, 'album', albumId);
      const afm = stamp(e.frontmatter as Rec, p.proposed_by, now);
      const items = Array.isArray(afm.items) ? (afm.items as string[]) : [];
      if (!items.includes(p.photo_id)) afm.items = [...items, p.photo_id];
      if (!afm.cover_photo_id) afm.cover_photo_id = p.photo_id;
      tx.writeEntity('album', { frontmatter: afm as never, body: e.body });
    }
  },
};

function cleanFace(f: FaceInput & { id: string }): Rec {
  return { id: f.id, ...(f.person_id ? { person_id: f.person_id } : {}), ...(f.label ? { label: f.label } : {}), ...(f.region ? { region: f.region } : {}) };
}

/* ------------------------------------------------------------ update_photo */

export interface FaceUpdate {
  id: string;
  person_id?: string | null;
  label?: string | null;
  region?: Region | null;
}
export interface UpdatePhotoArgs {
  photo_id: string;
  title?: string | null;
  date?: string | null;
  place_ref?: string | null;
  place_text?: string | null;
  notes?: string;
  events?: string[];
  back_text?: BackText | null;
  front_attachment_id?: string;
  back_attachment_id?: string | null;
  original_artifact_id?: string | null;
  tags?: string[];
  people_add?: FaceInput[];
  people_update?: FaceUpdate[];
  people_remove?: string[];
}
export interface UpdatePhotoPayload extends Omit<UpdatePhotoArgs, 'people_add'>, Proposed {
  people_add?: Array<FaceInput & { id: string }>;
}

const nullable = (s: Rec) => ({ ...s, type: [s.type as string, 'null'] });

export const updatePhotoOperation: OperationDefinition<UpdatePhotoArgs, UpdatePhotoPayload> = {
  name: 'update_photo',
  description:
    "Edit a photo: title, date, place, notes, events (replaces the list), the back image and its transcription (back_text: what is written, its language and a translation — when you transcribe a back, quote the handwriting in your reasoning), and the people in it: people_add (person_id or a label for someone unknown, optional face box), people_update (by face id; null clears a field), people_remove. Fields set to null are cleared. Staged.",
  argsSchema: {
    type: 'object',
    properties: {
      photo_id: { type: 'string', pattern: PHOTO_ID.source },
      ...photoFields,
      title: nullable(photoFields.title),
      date: nullable(photoFields.date),
      place_ref: nullable(photoFields.place_ref),
      place_text: nullable(photoFields.place_text),
      back_text: { oneOf: [backTextSchema, { type: 'null' }] },
      original_artifact_id: nullable(photoFields.original_artifact_id),
      front_attachment_id: { type: 'string', pattern: ATTACHMENT_ID.source },
      back_attachment_id: { type: ['string', 'null'], pattern: ATTACHMENT_ID.source },
      people_add: createPhotoOperation.argsSchema.properties && (createPhotoOperation.argsSchema.properties as Rec).people,
      people_update: {
        type: 'array',
        maxItems: 200,
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', pattern: FACE_ID.source },
            person_id: { type: ['string', 'null'], pattern: PERSON_ID.source },
            label: { type: ['string', 'null'], maxLength: 200 },
            region: { oneOf: [regionSchema, { type: 'null' }] },
          },
          required: ['id'],
          additionalProperties: false,
        },
      },
      people_remove: { type: 'array', items: { type: 'string', pattern: FACE_ID.source }, maxItems: 200 },
    },
    required: ['photo_id'],
    additionalProperties: false,
  } as JsonSchemaFragment,
  parseArgs: (input, rid) =>
    parse('update_photo', input, rid, (v) => {
      const op = 'update_photo';
      only(op, v, [
        'photo_id', 'title', 'date', 'place_ref', 'place_text', 'notes', 'events', 'back_text', 'front_attachment_id',
        'back_attachment_id', 'original_artifact_id', 'tags', 'people_add', 'people_update', 'people_remove',
      ]);
      const out: UpdatePhotoArgs = { photo_id: id(op, 'photo_id', v.photo_id, PHOTO_ID, 'a photo id') };
      const nul = <T>(k: string, f: (x: unknown) => T) => {
        if (v[k] === undefined) return;
        (out as unknown as Rec)[k] = v[k] === null ? null : f(v[k]);
      };
      nul('title', (x) => text(op, 'title', x, 200).trim());
      nul('date', (x) => text(op, 'date', x, 100).trim());
      nul('place_ref', (x) => id(op, 'place_ref', x, PLACE_ID, 'a place id'));
      nul('place_text', (x) => text(op, 'place_text', x, 300).trim());
      nul('back_text', (x) => backText(op, x));
      nul('back_attachment_id', (x) => id(op, 'back_attachment_id', x, ATTACHMENT_ID, 'an attachment id'));
      nul('original_artifact_id', (x) => id(op, 'original_artifact_id', x, ARTIFACT_ID, 'an artifact id'));
      if (v.front_attachment_id !== undefined) out.front_attachment_id = id(op, 'front_attachment_id', v.front_attachment_id, ATTACHMENT_ID, 'an attachment id');
      if (v.notes !== undefined) out.notes = text(op, 'notes', v.notes, 20000, true);
      if (v.events !== undefined) out.events = idList(op, 'events', v.events, EVENT_REF, 'fact or event refs', 50);
      if (v.tags !== undefined) out.tags = tags(op, v.tags);
      if (v.people_add !== undefined) {
        if (!Array.isArray(v.people_add) || v.people_add.length > 200) throw new Bad(`${op}: people_add must be an array of at most 200`);
        out.people_add = v.people_add.map((f, i) => face(op, `people_add[${i}]`, f));
      }
      if (v.people_update !== undefined) {
        if (!Array.isArray(v.people_update) || v.people_update.length > 200) throw new Bad(`${op}: people_update must be an array of at most 200`);
        out.people_update = v.people_update.map((raw, i) => {
          if (!raw || typeof raw !== 'object') throw new Bad(`${op}: people_update[${i}] must be an object`);
          const f = raw as Rec;
          only(op, f, ['id', 'person_id', 'label', 'region']);
          const u: FaceUpdate = { id: id(op, `people_update[${i}].id`, f.id, FACE_ID, 'a face id (FACE-…)') };
          if (f.person_id !== undefined) u.person_id = f.person_id === null ? null : id(op, `people_update[${i}].person_id`, f.person_id, PERSON_ID, 'a person id');
          if (f.label !== undefined) u.label = f.label === null ? null : text(op, `people_update[${i}].label`, f.label, 200).trim();
          if (f.region !== undefined) u.region = f.region === null ? null : region(op, `people_update[${i}].region`, f.region);
          if (Object.keys(u).length === 1) throw new Bad(`${op}: people_update[${i}] changes nothing`);
          return u;
        });
      }
      if (v.people_remove !== undefined) out.people_remove = idList(op, 'people_remove', v.people_remove, FACE_ID, 'face ids', 200);
      if (Object.keys(out).length === 1) throw new Bad(`${op}: nothing to change`);
      return out;
    }),
  async validateAsync(a, ectx) {
    const bad = await checkRefs('update_photo', ectx, {
      photos: [a.photo_id],
      attachments: [...(a.front_attachment_id ? [a.front_attachment_id] : []), ...(a.back_attachment_id ? [a.back_attachment_id] : [])],
      persons: [...(a.people_add ?? []), ...(a.people_update ?? [])].flatMap((f) => (typeof f.person_id === 'string' ? [f.person_id] : [])),
      places: a.place_ref ? [a.place_ref] : [],
      artifacts: a.original_artifact_id ? [a.original_artifact_id] : [],
      events: a.events ?? [],
    });
    if (bad) return bad;
    const fm = (await readEntity(ectx.ctx.dataRepoRoot, 'photo', a.photo_id)).frontmatter as Rec;
    const faces = new Set((Array.isArray(fm.people) ? (fm.people as Rec[]) : []).map((f) => f.id as string));
    for (const fid of [...(a.people_update ?? []).map((u) => u.id), ...(a.people_remove ?? [])]) {
      if (!faces.has(fid)) return validationProblem(ectx.requestId, `update_photo: ${fid} is not on this photo`);
    }
    return null;
  },
  buildPayload: (a, ectx) => {
    const { people_add, ...rest } = a;
    return {
      ...rest,
      ...(people_add?.length ? { people_add: people_add.map((f) => ({ id: newFaceId(), ...f })) } : {}),
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  targetEntity: (a) => a.photo_id,
  async apply(tx, p, ctx) {
    const e = await readEntity(ctx.dataRepoRoot, 'photo', p.photo_id);
    const fm = stamp(e.frontmatter as Rec, p.proposed_by, ctx.now());
    const setOrClear = (k: string, v: unknown) => {
      if (v === undefined) return;
      if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) delete fm[k];
      else fm[k] = v;
    };
    setOrClear('title', p.title);
    setOrClear('date', p.date);
    setOrClear('place_ref', p.place_ref);
    setOrClear('place_text', p.place_text);
    setOrClear('events', p.events);
    setOrClear('back_text', p.back_text);
    setOrClear('original_artifact_id', p.original_artifact_id);
    setOrClear('tags', p.tags);
    if (p.front_attachment_id) fm.front = { attachment_id: p.front_attachment_id };
    if (p.back_attachment_id !== undefined) setOrClear('back', p.back_attachment_id === null ? null : { attachment_id: p.back_attachment_id });

    let people = Array.isArray(fm.people) ? (fm.people as Rec[]).map((f) => ({ ...f })) : [];
    const removed = new Set(p.people_remove ?? []);
    people = people.filter((f) => !removed.has(f.id as string));
    for (const u of p.people_update ?? []) {
      const f = people.find((x) => x.id === u.id);
      if (!f) throw new Error(`update_photo.apply: ${u.id} is no longer on this photo`);
      for (const k of ['person_id', 'label', 'region'] as const) {
        if (u[k] === undefined) continue;
        if (u[k] === null) delete f[k];
        else f[k] = u[k];
      }
      if (!f.person_id && !f.label) throw new Error(`update_photo.apply: ${u.id} would have neither a person nor a label`);
    }
    people.push(...(p.people_add ?? []).map(cleanFace));
    setOrClear('people', people);
    tx.writeEntity('photo', { frontmatter: fm as never, body: p.notes !== undefined ? bodyOf(p.notes) : e.body });
  },
};

export const PHOTO_OPERATIONS = [
  createAlbumOperation,
  updateAlbumOperation,
  updateAlbumItemsOperation,
  createPhotoOperation,
  updatePhotoOperation,
] as const;
