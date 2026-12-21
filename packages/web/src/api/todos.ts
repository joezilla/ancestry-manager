import { apiGet, apiPatch, apiPost, type ApiResult } from './client';
import { newRequestId } from './types';

/** Story 22.1 — research to-dos (written directly, not staged). */
export type TodoKind = 'missing' | 'inconsistent' | 'duplicate' | 'unsourced' | 'question' | 'other';
export type TodoPriority = 'low' | 'normal' | 'high';
export type TodoStatus = 'open' | 'done' | 'wontfix';

export interface TodoRow {
  id: string;
  subject_id: string;
  subject_name: string | null;
  status: TodoStatus;
  kind: TodoKind;
  priority: TodoPriority;
  title: string;
  created: string | null;
  updated: string | null;
  /** 'human' or the agent identifier (model@version/template). */
  created_by: string | null;
}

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
  created_by: { kind: 'human' } | { kind: 'agent'; model: string; version: string; prompt_template_id: string };
}

export function listTodos(
  args: { subject?: string; status?: TodoStatus[]; kind?: TodoKind[]; limit?: number } = {},
  opts?: { signal?: AbortSignal },
): Promise<ApiResult<{ rows: TodoRow[]; total: number }>> {
  const p = new URLSearchParams();
  if (args.subject) p.set('subject', args.subject);
  if (args.status?.length) p.set('status', args.status.join(','));
  if (args.kind?.length) p.set('kind', args.kind.join(','));
  if (args.limit) p.set('limit', String(args.limit));
  return apiGet(`/api/todos?${p.toString()}`, opts);
}

export function getTodo(id: string, opts?: { signal?: AbortSignal }): Promise<ApiResult<{ todo: TodoDoc }>> {
  return apiGet(`/api/todos/${encodeURIComponent(id)}`, opts);
}

export interface CreateTodoArgs {
  subject: string;
  title: string;
  kind: TodoKind;
  priority?: TodoPriority;
  details?: string;
}

export function createTodo(args: CreateTodoArgs): Promise<ApiResult<{ todo: TodoDoc }>> {
  return apiPost('/api/todos', args, { request_id: newRequestId() });
}

export function updateTodo(
  id: string,
  patch: Partial<Pick<TodoDoc, 'title' | 'kind' | 'priority' | 'status' | 'details' | 'resolution'>>,
): Promise<ApiResult<{ todo: TodoDoc }>> {
  return apiPatch(`/api/todos/${encodeURIComponent(id)}`, patch, { request_id: newRequestId() });
}
