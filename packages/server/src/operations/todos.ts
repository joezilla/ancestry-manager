/**
 * Story 22.1 — research to-dos: things missing, inconsistent or unresolved
 * about a record (usually a Person), flagged by the researcher or an agent.
 *
 * To-dos are notes about the research, not claims about the family, so they
 * are written DIRECTLY (one git commit each, with the author's provenance)
 * rather than staged for approval — the user's decision. Fixing the data a
 * to-do is about still goes through the usual staged writes.
 *
 * Stored as `todos/TD-<ULID>.md`: frontmatter (title, subject, kind,
 * priority, status, refs, resolution) and the details as the markdown body.
 */
import {
  getEntityRow,
  listTodos,
  newFrontmatterBase,
  newTodoId,
  readEntity,
  withTransaction,
  type Provenance,
  type TodoRow,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, notFoundProblem, problem, validationProblem, type ProblemDetails } from '../problem-details.js';
import { actingHumanProvenance, actingIdentityOpt } from '../auth/acting.js';

export const TODO_KINDS = ['missing', 'inconsistent', 'duplicate', 'unsourced', 'question', 'other'] as const;
export const TODO_PRIORITIES = ['low', 'normal', 'high'] as const;
export const TODO_STATUSES = ['open', 'done', 'wontfix'] as const;
export type TodoKind = (typeof TODO_KINDS)[number];
export type TodoPriority = (typeof TODO_PRIORITIES)[number];
export type TodoStatus = (typeof TODO_STATUSES)[number];

export const TODO_ID = /^TD-[0-9A-HJKMNP-TV-Z]{26}$/;
const SUBJECT_ID = /^(P|S|AR|A|PL|E)-[0-9A-HJKMNP-TV-Z]{26}$/;
/** A to-do ref (artifacts `AR-` or the older `A-`); quality to-dos use it too. */
export const TODO_REF = /^(P|S|AR|A|PL|E|AT)-[0-9A-HJKMNP-TV-Z]{26}(#(CO|EV|REL|REG)-[0-9A-HJKMNP-TV-Z]{26})?$/;
const REF = TODO_REF;
const TITLE_MAX = 200;
const DETAILS_MAX = 20_000;
const RESOLUTION_MAX = 2000;
const REFS_MAX = 50;
const hasControlChars = (s: string, allowNewlines: boolean) =>
  [...s].some((c) => c.charCodeAt(0) < 0x20 && !(allowNewlines && (c === '\n' || c === '\t' || c === '\r')));

export interface TodoDoc {
  id: string;
  title: string;
  subject: string;
  kind: TodoKind;
  priority: TodoPriority;
  status: TodoStatus;
  refs: string[];
  details: string;
  resolution?: string;
  resolved_at?: string;
  created: string;
  updated: string;
  created_by: Provenance;
  check?: string;
}

export interface CreateTodoArgs {
  subject: string;
  title: string;
  kind: TodoKind;
  priority?: TodoPriority;
  details?: string;
  refs?: string[];
  /** Story 23.4: the tree-quality check that raised it. */
  check?: string;
}

export const CHECK_ID = /^[a-z][a-z0-9-]{0,39}$/;

export interface UpdateTodoArgs {
  id: string;
  title?: string;
  kind?: TodoKind;
  priority?: TodoPriority;
  status?: TodoStatus;
  details?: string;
  refs?: string[];
  resolution?: string;
}

const prop = {
  title: { type: 'string', minLength: 1, maxLength: TITLE_MAX, description: 'One line: what is missing or wrong.' },
  kind: {
    type: 'string',
    enum: [...TODO_KINDS],
    description:
      'missing (a source, fact or media that should exist), inconsistent (records disagree), duplicate, unsourced (a claim with no evidence), question (open research question), other.',
  },
  priority: { type: 'string', enum: [...TODO_PRIORITIES] },
  details: { type: 'string', maxLength: DETAILS_MAX, description: 'Markdown: what you found, where, and what would resolve it.' },
  refs: {
    type: 'array',
    maxItems: REFS_MAX,
    uniqueItems: true,
    items: { type: 'string', pattern: REF.source },
    description: 'What it points at: records or parts of them, e.g. P-…#CO-… (a fact), S-…#EV-… (evidence), P-…#REL-… (a relation), AT-… (media).',
  },
} as const;

const ENVELOPE = {
  _provenance: {
    type: 'object',
    properties: { model: { type: 'string' }, version: { type: 'string' }, prompt_template_id: { type: 'string' } },
    required: ['model', 'version', 'prompt_template_id'],
  },
  _request_id: {
    type: 'string',
    pattern: '^[0-9A-HJKMNP-TV-Z]{26}$',
    description: 'Optional idempotency key (fresh ULID): a retry with the same id returns the original result.',
  },
} as const;

export const TODO_TOOL_DEFS = [
  {
    name: 'add_todo',
    description:
      "Flag an issue to resolve about a record (usually a person): something missing, inconsistent, duplicated, unsourced, or an open question. Written directly (not staged) — to-dos are research notes, not facts. Check list_todos first to avoid duplicates. Returns the to-do.",
    inputSchema: {
      type: 'object',
      properties: {
        subject: { type: 'string', pattern: SUBJECT_ID.source, description: 'The record it is about: P-… (person), S-…, AR-… (or an older A-…), PL-…, E-….' },
        ...prop,
        check: {
          type: 'string',
          pattern: CHECK_ID.source,
          description: 'Optional: the get_tree_quality check id this to-do resolves (e.g. no-birth), so the quality page shows it as handled.',
        },
        ...ENVELOPE,
      },
      required: ['subject', 'title', 'kind', '_provenance'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_todo',
    description:
      'Update a to-do: close it (status done, with a resolution saying how), mark it wontfix, reopen it, or edit its title, kind, priority, details or refs. Written directly (not staged).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', pattern: TODO_ID.source },
        ...prop,
        status: { type: 'string', enum: [...TODO_STATUSES] },
        resolution: { type: 'string', maxLength: RESOLUTION_MAX, description: 'How it was resolved, or why it will not be.' },
        ...ENVELOPE,
      },
      required: ['id', '_provenance'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_todos',
    description:
      'List to-dos, highest priority first: for one record (subject) or across the archive. Defaults to open ones. Read the details with get_entity on the TD- id.',
    inputSchema: {
      type: 'object',
      properties: {
        subject: { type: 'string', pattern: SUBJECT_ID.source },
        status: { type: 'array', items: { type: 'string', enum: [...TODO_STATUSES] }, description: "Default ['open']." },
        kind: { type: 'array', items: { type: 'string', enum: [...TODO_KINDS] } },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
] as const;

/* ------------------------------------------------------------------ parse */

type Fields = Partial<Pick<UpdateTodoArgs, 'title' | 'kind' | 'priority' | 'status' | 'details' | 'refs' | 'resolution'>>;

function parseFields(op: string, v: Record<string, unknown>, requestId: string): Fields | ProblemDetails {
  const out: Fields = {};
  if (v.title !== undefined) {
    if (typeof v.title !== 'string' || !v.title.trim() || v.title.length > TITLE_MAX || hasControlChars(v.title, false)) {
      return validationProblem(requestId, `${op}: title must be 1–${TITLE_MAX} characters on one line`);
    }
    out.title = v.title.trim();
  }
  if (v.kind !== undefined) {
    if (!(TODO_KINDS as readonly unknown[]).includes(v.kind)) return validationProblem(requestId, `${op}: kind must be one of ${TODO_KINDS.join(', ')}`);
    out.kind = v.kind as TodoKind;
  }
  if (v.priority !== undefined) {
    if (!(TODO_PRIORITIES as readonly unknown[]).includes(v.priority)) return validationProblem(requestId, `${op}: priority must be one of ${TODO_PRIORITIES.join(', ')}`);
    out.priority = v.priority as TodoPriority;
  }
  if (v.status !== undefined) {
    if (!(TODO_STATUSES as readonly unknown[]).includes(v.status)) return validationProblem(requestId, `${op}: status must be one of ${TODO_STATUSES.join(', ')}`);
    out.status = v.status as TodoStatus;
  }
  if (v.details !== undefined) {
    if (typeof v.details !== 'string' || v.details.length > DETAILS_MAX || hasControlChars(v.details, true)) {
      return validationProblem(requestId, `${op}: details must be text of at most ${DETAILS_MAX} characters`);
    }
    out.details = v.details;
  }
  if (v.resolution !== undefined) {
    if (typeof v.resolution !== 'string' || v.resolution.length > RESOLUTION_MAX || hasControlChars(v.resolution, true)) {
      return validationProblem(requestId, `${op}: resolution must be text of at most ${RESOLUTION_MAX} characters`);
    }
    out.resolution = v.resolution.trim();
  }
  if (v.refs !== undefined) {
    if (!Array.isArray(v.refs) || v.refs.length > REFS_MAX) return validationProblem(requestId, `${op}: refs must be an array of at most ${REFS_MAX}`);
    for (const [i, r] of v.refs.entries()) {
      if (typeof r !== 'string' || !REF.test(r)) return validationProblem(requestId, `${op}: refs[${i}] must match ${REF.source}`);
    }
    out.refs = [...new Set(v.refs as string[])];
  }
  return out;
}

const isProblem = (x: unknown): x is ProblemDetails => !!x && typeof x === 'object' && 'type' in x && 'status' in x;

function strip(input: unknown): Record<string, unknown> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (k === '_provenance' || k === '_request_id' || k === '_batch_id') continue;
    out[k] = v;
  }
  return out;
}

export function parseCreateTodoArgs(input: unknown, requestId: string): CreateTodoArgs | ProblemDetails {
  const v = strip(input);
  if (!v) return validationProblem(requestId, 'add_todo: args must be an object');
  for (const k of Object.keys(v)) {
    if (!['subject', 'title', 'kind', 'priority', 'details', 'refs', 'check'].includes(k)) return validationProblem(requestId, `add_todo: unexpected property '${k}'`);
  }
  if (typeof v.subject !== 'string' || !SUBJECT_ID.test(v.subject)) {
    return validationProblem(requestId, 'add_todo: subject must be a record id (P-…, S-…, AR-… or A-…, PL-…, E-…)');
  }
  if (v.title === undefined) return validationProblem(requestId, 'add_todo: title is required');
  if (v.kind === undefined) return validationProblem(requestId, `add_todo: kind is required (${TODO_KINDS.join(', ')})`);
  if (v.check !== undefined && (typeof v.check !== 'string' || !CHECK_ID.test(v.check))) {
    return validationProblem(requestId, 'add_todo: check must be a quality check id like no-birth');
  }
  const f = parseFields('add_todo', v, requestId);
  if (isProblem(f)) return f;
  return {
    ...(typeof v.check === 'string' ? { check: v.check } : {}),
    subject: v.subject,
    title: f.title!,
    kind: f.kind!,
    ...(f.priority ? { priority: f.priority } : {}),
    ...(f.details !== undefined ? { details: f.details } : {}),
    ...(f.refs ? { refs: f.refs } : {}),
  };
}

export function parseUpdateTodoArgs(input: unknown, requestId: string): UpdateTodoArgs | ProblemDetails {
  const v = strip(input);
  if (!v) return validationProblem(requestId, 'update_todo: args must be an object');
  for (const k of Object.keys(v)) {
    if (!['id', 'title', 'kind', 'priority', 'status', 'details', 'refs', 'resolution'].includes(k)) {
      return validationProblem(requestId, `update_todo: unexpected property '${k}'`);
    }
  }
  if (typeof v.id !== 'string' || !TODO_ID.test(v.id)) return validationProblem(requestId, 'update_todo: id must match TD-<ULID>');
  const f = parseFields('update_todo', v, requestId);
  if (isProblem(f)) return f;
  if (Object.keys(f).length === 0) return validationProblem(requestId, 'update_todo: nothing to change');
  return { id: v.id, ...f };
}

/* ---------------------------------------------------------------- execute */

function toDoc(fm: Record<string, unknown>, body: string): TodoDoc {
  return {
    id: String(fm.id),
    title: String(fm.title ?? ''),
    subject: String(fm.subject ?? ''),
    kind: (fm.kind as TodoKind) ?? 'other',
    priority: (fm.priority as TodoPriority) ?? 'normal',
    status: (fm.status as TodoStatus) ?? 'open',
    refs: Array.isArray(fm.refs) ? (fm.refs as string[]) : [],
    details: body.trim(),
    ...(typeof fm.resolution === 'string' ? { resolution: fm.resolution } : {}),
    ...(typeof fm.resolved_at === 'string' ? { resolved_at: fm.resolved_at } : {}),
    created: String(fm.created ?? ''),
    updated: String(fm.updated ?? ''),
    created_by: (fm.created_by as Provenance) ?? actingHumanProvenance(),
    ...(typeof fm.check === 'string' ? { check: fm.check } : {}),
  };
}

const bodyFor = (details: string | undefined) => (details && details.trim() ? `${details.trim()}\n` : '');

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

export async function executeCreateTodo(
  ctx: ServerContext,
  requestId: string,
  args: CreateTodoArgs,
  by: Provenance,
): Promise<{ todo: TodoDoc; replayed: boolean } | ProblemDetails> {
  if (!getEntityRow(ctx.index, args.subject)) {
    return notFoundProblem(requestId, `add_todo: no record with id ${args.subject}`);
  }
  const result = await withTransaction(
    {
      dataRepoRoot: ctx.dataRepoRoot,
      index: ctx.index,
      validator: ctx.validator,
      meta: { operation: 'add_todo', scope: 'todo', summary: `${args.subject}: ${args.title}`, requestId, provenance: by, reasoning: `flag ${args.kind}` },
      ...actingIdentityOpt(ctx),
      now: ctx.now,
    },
    (tx) => {
      // Minted inside the closure so an idempotent replay returns the original id.
      const id = newTodoId();
      const now = ctx.now();
      const frontmatter = {
        ...newFrontmatterBase({ id, type: 'todo', schemaVersion: 1, now, by }),
        title: args.title,
        subject: args.subject,
        kind: args.kind,
        priority: args.priority ?? 'normal',
        status: 'open',
        ...(args.refs && args.refs.length ? { refs: args.refs } : {}),
        ...(args.check ? { check: args.check } : {}),
      };
      const body = bodyFor(args.details);
      tx.writeEntity('todo', { frontmatter, body });
      return toDoc(frontmatter as unknown as Record<string, unknown>, body);
    },
  );
  if (!result.ok || !result.data) return txFailure('add_todo', requestId, result);
  return { todo: result.data, replayed: result.replayed === true };
}

export async function executeUpdateTodo(
  ctx: ServerContext,
  requestId: string,
  args: UpdateTodoArgs,
  by: Provenance,
): Promise<{ todo: TodoDoc; replayed: boolean } | ProblemDetails> {
  if (getEntityRow(ctx.index, args.id)?.type !== 'todo') {
    return notFoundProblem(requestId, `update_todo: no to-do with id ${args.id}`);
  }
  const fields = Object.keys(args).filter((k) => k !== 'id');
  const result = await withTransaction(
    {
      dataRepoRoot: ctx.dataRepoRoot,
      index: ctx.index,
      validator: ctx.validator,
      meta: { operation: 'update_todo', scope: 'todo', summary: `${args.id} (${fields.join(', ')})`, requestId, provenance: by, reasoning: args.resolution ?? `update ${fields.join(', ')}` },
      ...actingIdentityOpt(ctx),
      now: ctx.now,
    },
    async (tx) => {
      const existing = await readEntity(ctx.dataRepoRoot, 'todo', args.id);
      const old = existing.frontmatter as unknown as Record<string, unknown>;
      const now = ctx.now();
      const fm: Record<string, unknown> = {
        ...old,
        ...(args.title !== undefined ? { title: args.title } : {}),
        ...(args.kind !== undefined ? { kind: args.kind } : {}),
        ...(args.priority !== undefined ? { priority: args.priority } : {}),
        ...(args.resolution !== undefined ? { resolution: args.resolution } : {}),
        updated: now,
        updated_by: by,
      };
      if (args.refs !== undefined) {
        if (args.refs.length) fm.refs = args.refs;
        else delete fm.refs;
      }
      if (args.status !== undefined && args.status !== old.status) {
        fm.status = args.status;
        if (args.status === 'open') {
          delete fm.resolved_at;
        } else {
          fm.resolved_at = now;
        }
      }
      if (fm.resolution === '') delete fm.resolution;
      const body = args.details !== undefined ? bodyFor(args.details) : existing.body;
      tx.writeEntity('todo', { frontmatter: fm as unknown as typeof existing.frontmatter, body });
      return toDoc(fm, body);
    },
  );
  if (!result.ok || !result.data) return txFailure('update_todo', requestId, result);
  return { todo: result.data, replayed: result.replayed === true };
}

export interface ListTodosArgs {
  subject?: string;
  status?: TodoStatus[];
  kind?: TodoKind[];
  limit?: number;
  offset?: number;
}

export function parseListTodosArgs(input: unknown, requestId: string): ListTodosArgs | ProblemDetails {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: ListTodosArgs = {};
  if (v.subject !== undefined) {
    if (typeof v.subject !== 'string' || !SUBJECT_ID.test(v.subject)) return validationProblem(requestId, 'list_todos: subject must be a record id');
    out.subject = v.subject;
  }
  const list = (k: 'status' | 'kind', allowed: readonly string[]) => {
    const raw = typeof v[k] === 'string' ? (v[k] as string).split(',') : v[k];
    if (raw === undefined) return undefined;
    if (!Array.isArray(raw) || raw.some((x) => !allowed.includes(x as string))) return null;
    return raw as string[];
  };
  const status = list('status', TODO_STATUSES);
  if (status === null) return validationProblem(requestId, `list_todos: status must be from ${TODO_STATUSES.join(', ')}`);
  const kind = list('kind', TODO_KINDS);
  if (kind === null) return validationProblem(requestId, `list_todos: kind must be from ${TODO_KINDS.join(', ')}`);
  if (status) out.status = status as TodoStatus[];
  if (kind) out.kind = kind as TodoKind[];
  const num = (k: 'limit' | 'offset') => (v[k] === undefined ? undefined : Number(v[k]));
  const limit = num('limit');
  const offset = num('offset');
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 500)) return validationProblem(requestId, 'list_todos: limit must be 1–500');
  if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) return validationProblem(requestId, 'list_todos: offset must be ≥ 0');
  if (limit !== undefined) out.limit = limit;
  if (offset !== undefined) out.offset = offset;
  return out;
}

export interface ListedTodo extends TodoRow {
  subject_name: string | null;
}

export function executeListTodos(ctx: ServerContext, args: ListTodosArgs): { rows: ListedTodo[]; total: number } {
  const { rows, total } = listTodos(ctx.index, {
    ...(args.subject ? { subject_id: args.subject } : {}),
    status: args.status ?? ['open'],
    ...(args.kind ? { kind: args.kind } : {}),
    ...(args.limit !== undefined ? { limit: args.limit } : {}),
    ...(args.offset !== undefined ? { offset: args.offset } : {}),
  });
  return {
    rows: rows.map((r) => ({ ...r, subject_name: getEntityRow(ctx.index, r.subject_id)?.display_name ?? null })),
    total,
  };
}

export async function loadTodo(ctx: ServerContext, id: string): Promise<TodoDoc | null> {
  try {
    const e = await readEntity(ctx.dataRepoRoot, 'todo', id);
    return toDoc(e.frontmatter as unknown as Record<string, unknown>, e.body);
  } catch {
    return null;
  }
}
