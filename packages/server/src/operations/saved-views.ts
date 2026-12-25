/**
 * Story 18.3 — Saved tree views (TREE_VIEW_V4_SPEC §3, §7, §8 "Storage").
 *
 * A saved view is a `saved_view` entity (`TV-<ULID>`) in the data repo's
 * `saved-views/` directory, committed to git like every other record:
 *   frontmatter.name   display name
 *   frontmatter.view   { center, visible, parent_choice, pinned, zoom }
 *   body               the research notes (markdown; full-text indexed, and
 *                      [[person:P-…]] references become backlinks)
 *   frontmatter.updated  the view's "saved at" instant
 *
 * Direct-execute writes, attributed `kind: 'human'` (like Smart Groups): views
 * are the researcher's own working state, not part of the AI staging surface.
 */
import {
  isValidId,
  newFrontmatterBase,
  newSavedViewId,
  readEntity,
  withTransaction,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  ERROR_TYPES,
  notFoundProblem,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { actingHumanProvenance, actingIdentityOpt } from '../auth/acting.js';

export const SAVED_VIEW_NAME_MAX = 200;
export const SAVED_VIEW_NOTES_MAX = 20_000;
export const SAVED_VIEW_VISIBLE_MAX = 5000;
export const SAVED_VIEW_ID_PATTERN = /^TV-[0-9A-HJKMNP-TV-Z]{26}$/;
const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
// Rejecting control characters is the point of these two patterns.
// eslint-disable-next-line no-control-regex
const NAME_CONTROL_CHARS = /[\x00-\x1f]/;
// eslint-disable-next-line no-control-regex
const NOTES_CONTROL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f]/;

export interface ViewState {
  center: string;
  visible: string[];
  parent_choice: Record<string, string>;
  pinned: Record<string, number>;
  zoom: number;
}
export interface SavedViewDoc {
  id: string;
  name: string;
  saved_at: string;
  created: string;
  view: ViewState;
  notes: string;
}
export interface SavedViewWriteResult {
  saved_view: SavedViewDoc;
  commit_sha: string;
  replayed: boolean;
}

/* ------------------------------------------------------------
   Parsing
   ------------------------------------------------------------ */
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function parseName(v: unknown, op: string, requestId: string): string | ProblemDetails {
  if (typeof v !== 'string') return validationProblem(requestId, `${op}: name must be a string`);
  const name = v.trim();
  if (!name) return validationProblem(requestId, `${op}: name must not be empty`);
  if (name.length > SAVED_VIEW_NAME_MAX) return validationProblem(requestId, `${op}: name exceeds ${SAVED_VIEW_NAME_MAX} chars`);
  if (NAME_CONTROL_CHARS.test(name)) return validationProblem(requestId, `${op}: name must not contain control characters`);
  return name;
}

function parseNotes(v: unknown, op: string, requestId: string): string | ProblemDetails {
  if (typeof v !== 'string') return validationProblem(requestId, `${op}: notes must be a string`);
  if (v.length > SAVED_VIEW_NOTES_MAX) return validationProblem(requestId, `${op}: notes exceed ${SAVED_VIEW_NOTES_MAX} chars`);
  if (NOTES_CONTROL_CHARS.test(v)) {
    return validationProblem(requestId, `${op}: notes must not contain control characters (newlines and tabs allowed)`);
  }
  return v;
}

export function parseViewState(v: unknown, op: string, requestId: string): ViewState | ProblemDetails {
  if (!isObj(v)) return validationProblem(requestId, `${op}: view must be an object`);
  const allowed = new Set(['center', 'visible', 'parent_choice', 'pinned', 'zoom']);
  for (const k of Object.keys(v)) {
    if (!allowed.has(k)) {
      return validationProblem(requestId, `${op}: unknown view field '${k}' (a view stores what is shown, never coordinates)`);
    }
  }
  if (typeof v.center !== 'string' || !PERSON_ID_PATTERN.test(v.center)) {
    return validationProblem(requestId, `${op}: view.center must be a Person id`);
  }
  if (!Array.isArray(v.visible)) return validationProblem(requestId, `${op}: view.visible must be an array of Person ids`);
  if (v.visible.length > SAVED_VIEW_VISIBLE_MAX) {
    return validationProblem(requestId, `${op}: view.visible exceeds ${SAVED_VIEW_VISIBLE_MAX} people`);
  }
  for (const [i, id] of v.visible.entries()) {
    if (typeof id !== 'string' || !PERSON_ID_PATTERN.test(id)) {
      return validationProblem(requestId, `${op}: view.visible[${i}] must be a Person id`);
    }
  }
  if (!isObj(v.parent_choice)) return validationProblem(requestId, `${op}: view.parent_choice must be an object`);
  for (const [k, link] of Object.entries(v.parent_choice)) {
    if (!PERSON_ID_PATTERN.test(k) || typeof link !== 'string' || link.length === 0 || link.length > 200) {
      return validationProblem(requestId, `${op}: view.parent_choice must map Person ids to parent-link ids`);
    }
  }
  if (!isObj(v.pinned)) return validationProblem(requestId, `${op}: view.pinned must be an object`);
  for (const [k, x] of Object.entries(v.pinned)) {
    if (!PERSON_ID_PATTERN.test(k) || typeof x !== 'number' || !Number.isFinite(x)) {
      return validationProblem(requestId, `${op}: view.pinned must map Person ids to finite x positions`);
    }
  }
  if (typeof v.zoom !== 'number' || !Number.isFinite(v.zoom) || v.zoom < 0.4 || v.zoom > 1.4) {
    return validationProblem(requestId, `${op}: view.zoom must be a number between 0.4 and 1.4`);
  }
  return {
    center: v.center,
    visible: [...new Set(v.visible as string[])],
    parent_choice: { ...(v.parent_choice as Record<string, string>) },
    pinned: { ...(v.pinned as Record<string, number>) },
    zoom: v.zoom,
  };
}

export interface CreateSavedViewArgs {
  name: string;
  view: ViewState;
  notes: string;
}
export function parseCreateSavedViewArgs(input: unknown, requestId: string): CreateSavedViewArgs | ProblemDetails {
  const op = 'create_saved_view';
  if (!isObj(input)) return validationProblem(requestId, `${op}: body must be an object`);
  for (const k of Object.keys(input)) {
    if (k !== 'name' && k !== 'view' && k !== 'notes') {
      return validationProblem(requestId, `${op}: unknown field '${k}' (allowed: name, view, notes)`);
    }
  }
  const name = parseName(input.name, op, requestId);
  if (typeof name !== 'string') return name;
  const view = parseViewState(input.view, op, requestId);
  if ('status' in view) return view;
  const notes = input.notes === undefined ? '' : parseNotes(input.notes, op, requestId);
  if (typeof notes !== 'string') return notes;
  return { name, view, notes };
}

export interface UpdateSavedViewArgs {
  id: string;
  name?: string;
  view?: ViewState;
  notes?: string;
}
export function parseUpdateSavedViewArgs(id: string, input: unknown, requestId: string): UpdateSavedViewArgs | ProblemDetails {
  const op = 'update_saved_view';
  if (!SAVED_VIEW_ID_PATTERN.test(id) || !isValidId(id, 'TV')) {
    return validationProblem(requestId, `${op}: id must match /^TV-[0-9A-HJKMNP-TV-Z]{26}$/`);
  }
  if (!isObj(input)) return validationProblem(requestId, `${op}: body must be an object`);
  const out: UpdateSavedViewArgs = { id };
  for (const k of Object.keys(input)) {
    if (k !== 'name' && k !== 'view' && k !== 'notes') {
      return validationProblem(requestId, `${op}: unknown field '${k}' (allowed: name, view, notes)`);
    }
  }
  if (input.name !== undefined) {
    const name = parseName(input.name, op, requestId);
    if (typeof name !== 'string') return name;
    out.name = name;
  }
  if (input.view !== undefined) {
    const view = parseViewState(input.view, op, requestId);
    if ('status' in view) return view;
    out.view = view;
  }
  if (input.notes !== undefined) {
    const notes = parseNotes(input.notes, op, requestId);
    if (typeof notes !== 'string') return notes;
    out.notes = notes;
  }
  if (out.name === undefined && out.view === undefined && out.notes === undefined) {
    return validationProblem(requestId, `${op}: at least one of name, view, notes is required`);
  }
  return out;
}

/* ------------------------------------------------------------
   Reading
   ------------------------------------------------------------ */
export function toSavedViewDoc(id: string, frontmatter: Record<string, unknown>, body: string): SavedViewDoc {
  const v = isObj(frontmatter.view) ? frontmatter.view : {};
  return {
    id,
    name: typeof frontmatter.name === 'string' ? frontmatter.name : '',
    saved_at: typeof frontmatter.updated === 'string' ? frontmatter.updated : '',
    created: typeof frontmatter.created === 'string' ? frontmatter.created : '',
    view: {
      center: typeof v.center === 'string' ? v.center : '',
      visible: Array.isArray(v.visible) ? (v.visible as string[]) : [],
      parent_choice: isObj(v.parent_choice) ? (v.parent_choice as Record<string, string>) : {},
      pinned: isObj(v.pinned) ? (v.pinned as Record<string, number>) : {},
      zoom: typeof v.zoom === 'number' ? v.zoom : 0.9,
    },
    notes: body.replace(/\n$/, ''),
  };
}

export async function loadSavedView(ctx: ServerContext, id: string): Promise<SavedViewDoc | null> {
  try {
    const file = await readEntity(ctx.dataRepoRoot, 'saved_view', id);
    return toSavedViewDoc(id, file.frontmatter as Record<string, unknown>, file.body);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/* ------------------------------------------------------------
   Writing
   ------------------------------------------------------------ */
// One trailing newline is added on write and removed on read, so notes round-trip exactly.
const bodyFor = (notes: string) => (notes ? `${notes}\n` : '');

function txOptions(ctx: ServerContext, requestId: string, operation: string, summary: string, reasoning: string) {
  const opts: Parameters<typeof withTransaction>[0] = {
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    meta: { operation, scope: 'saved_view', summary, requestId, provenance: actingHumanProvenance(), reasoning },
    now: ctx.now,
  };
  Object.assign(opts, actingIdentityOpt(ctx));
  return opts;
}

function txFailure(op: string, requestId: string, result: { errors?: Array<{ message: string; path?: string }> }): ProblemDetails {
  const first = result.errors?.[0];
  const internal = first?.path === '/';
  return problem({
    type: internal ? ERROR_TYPES.internal : ERROR_TYPES.validation,
    title: internal ? 'Internal server error' : 'Validation failed',
    status: internal ? 500 : 400,
    detail: `${op}: ${first?.message ?? 'unknown error'}`,
    requestId,
  });
}

export async function executeCreateSavedView(
  ctx: ServerContext,
  requestId: string,
  args: CreateSavedViewArgs,
): Promise<SavedViewWriteResult | ProblemDetails> {
  // The id is minted inside the closure so idempotent replays return the original id.
  const result = await withTransaction(
    txOptions(ctx, requestId, 'create_saved_view', args.name, 'save tree view'),
    (tx) => {
      const id = newSavedViewId();
      const fm = newFrontmatterBase({ id, type: 'saved_view', schemaVersion: 2, now: ctx.now(), by: actingHumanProvenance() });
      const frontmatter = { ...fm, name: args.name, view: args.view };
      tx.writeEntity('saved_view', { frontmatter, body: bodyFor(args.notes) });
      return toSavedViewDoc(id, frontmatter as unknown as Record<string, unknown>, bodyFor(args.notes));
    },
  );
  if (!result.ok) return txFailure('create_saved_view', requestId, result);
  if (!result.commitSha || !result.data) {
    return problem({ type: ERROR_TYPES.internal, title: 'Internal server error', status: 500, detail: 'create_saved_view: transaction returned no commit', requestId });
  }
  ctx.logger.info({ msg: 'create_saved_view', request_id: requestId, saved_view_id: result.data.id, visible: args.view.visible.length }, 'create_saved_view');
  return { saved_view: result.data, commit_sha: result.commitSha, replayed: result.replayed === true };
}

export async function executeUpdateSavedView(
  ctx: ServerContext,
  requestId: string,
  args: UpdateSavedViewArgs,
): Promise<SavedViewWriteResult | ProblemDetails> {
  if (!(await loadSavedView(ctx, args.id))) {
    return notFoundProblem(requestId, `update_saved_view: no saved view with id ${args.id}`);
  }
  const fields = (['name', 'view', 'notes'] as const).filter((k) => args[k] !== undefined);
  const result = await withTransaction(
    txOptions(ctx, requestId, 'update_saved_view', `${args.id} (${fields.join(', ')})`, `update tree view ${fields.join(', ')}`),
    async (tx) => {
      const existing = await readEntity(ctx.dataRepoRoot, 'saved_view', args.id);
      const now = ctx.now();
      const frontmatter = {
        ...existing.frontmatter,
        ...(args.name !== undefined ? { name: args.name } : {}),
        ...(args.view !== undefined ? { view: args.view } : {}),
        updated: now,
        updated_by: { kind: 'human' as const },
      };
      const body = args.notes !== undefined ? bodyFor(args.notes) : existing.body;
      tx.writeEntity('saved_view', { frontmatter, body });
      return toSavedViewDoc(args.id, frontmatter as unknown as Record<string, unknown>, body);
    },
  );
  if (!result.ok) return txFailure('update_saved_view', requestId, result);
  if (!result.commitSha || !result.data) {
    return problem({ type: ERROR_TYPES.internal, title: 'Internal server error', status: 500, detail: 'update_saved_view: transaction returned no commit', requestId });
  }
  ctx.logger.info({ msg: 'update_saved_view', request_id: requestId, saved_view_id: args.id, fields }, 'update_saved_view');
  return { saved_view: result.data, commit_sha: result.commitSha, replayed: result.replayed === true };
}

export async function executeDeleteSavedView(
  ctx: ServerContext,
  requestId: string,
  id: string,
): Promise<{ deleted: true; id: string; commit_sha: string } | ProblemDetails> {
  if (!SAVED_VIEW_ID_PATTERN.test(id) || !isValidId(id, 'TV')) {
    return validationProblem(requestId, 'delete_saved_view: id must match /^TV-[0-9A-HJKMNP-TV-Z]{26}$/');
  }
  if (!(await loadSavedView(ctx, id))) {
    return notFoundProblem(requestId, `delete_saved_view: no saved view with id ${id}`);
  }
  const result = await withTransaction(txOptions(ctx, requestId, 'delete_saved_view', id, 'delete tree view'), (tx) => {
    tx.deleteEntity('saved_view', id);
  });
  if (!result.ok) return txFailure('delete_saved_view', requestId, result);
  if (!result.commitSha) {
    return problem({ type: ERROR_TYPES.internal, title: 'Internal server error', status: 500, detail: 'delete_saved_view: transaction returned no commit', requestId });
  }
  ctx.logger.info({ msg: 'delete_saved_view', request_id: requestId, saved_view_id: id }, 'delete_saved_view');
  return { deleted: true, id, commit_sha: result.commitSha };
}
