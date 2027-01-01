/**
 * Story 27.7 — auth mode API (server: packages/server/src/auth/routes.ts).
 * In local mode the server has no auth routes: `GET /api/auth/session` is 404.
 */
import { apiDelete, apiGet, apiPatch, apiPost, type ApiResult } from './client';
import { ApiError } from './types';

export type Role = 'owner' | 'editor' | 'viewer';
export type Scope = 'read' | 'write' | 'approve';

export interface SessionUser {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  must_change_password: boolean;
  /** Story 29.9 — the user's workspace (`work/<username>/main`), viewed by default; null or absent: main. */
  default_branch?: string | null;
}

export interface SessionInfo {
  mode: 'local' | 'auth';
  setup_required: boolean;
  user: SessionUser | null;
  csrf_token: string | null;
}

/** 404 (no auth routes) or a body without `mode: 'auth'` → local mode. */
export async function fetchSession(): Promise<SessionInfo> {
  try {
    const { data } = await apiGet<{ mode?: string; setup_required?: boolean; user?: SessionUser; csrf_token?: string }>('/api/auth/session');
    if (!data || data.mode !== 'auth') return { mode: 'local', setup_required: false, user: null, csrf_token: null };
    return { mode: 'auth', setup_required: data.setup_required === true, user: data.user ?? null, csrf_token: data.csrf_token ?? null };
  } catch (err) {
    if (err instanceof ApiError && err.problem.status === 404) return { mode: 'local', setup_required: false, user: null, csrf_token: null };
    throw err;
  }
}

export interface PublicUser {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  commit_email: string;
  role: Role;
  status: 'active' | 'disabled';
  must_change_password: boolean;
  locked: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  /** Story 29.9 — the workspace the owner turned on (`work/<username>/main`), else null. Acts for editors only. */
  default_branch?: string | null;
}

export function login(username: string, password: string): Promise<ApiResult<{ user: PublicUser; csrf_token: string; must_change_password: boolean }>> {
  return apiPost('/api/auth/login', { username, password });
}
export function logout(): Promise<ApiResult<{ ok: true }>> {
  return apiPost('/api/auth/logout', {});
}
export function logoutAll(): Promise<ApiResult<{ ok: true }>> {
  return apiPost('/api/auth/logout_all', {});
}
export function changePassword(current_password: string, new_password: string): Promise<ApiResult<{ user: PublicUser; csrf_token: string }>> {
  return apiPost('/api/auth/password', { current_password, new_password });
}
export function setupOwner(args: { code: string; username: string; display_name: string; password: string }): Promise<ApiResult<{ user: PublicUser; csrf_token: string }>> {
  return apiPost('/api/auth/setup', args);
}

/* users (owner) */
export function listUsers(): Promise<ApiResult<{ users: PublicUser[] }>> {
  return apiGet('/api/users');
}
export function createUser(args: { username: string; display_name: string; role: Role; email?: string; commit_email?: string }): Promise<ApiResult<{ user: PublicUser; temporary_password: string }>> {
  return apiPost('/api/users', args);
}
export function updateUser(id: string, patch: { display_name?: string; role?: Role; status?: 'active' | 'disabled'; email?: string | null; commit_email?: string; default_branch?: string | null }): Promise<ApiResult<{ user: PublicUser }>> {
  return apiPatch(`/api/users/${encodeURIComponent(id)}`, patch);
}
export function deleteUser(id: string): Promise<ApiResult<{ ok: true }>> {
  return apiDelete(`/api/users/${encodeURIComponent(id)}`);
}
export function resetPassword(id: string): Promise<ApiResult<{ temporary_password: string }>> {
  return apiPost(`/api/users/${encodeURIComponent(id)}/reset_password`, {});
}
export function unlockUser(id: string): Promise<ApiResult<{ ok: true }>> {
  return apiPost(`/api/users/${encodeURIComponent(id)}/unlock`, {});
}

export interface AuditRow {
  id: number;
  at: string;
  actor: string | null;
  action: string;
  target: string | null;
  ip: string | null;
  user_agent: string | null;
  detail: string | null;
}
export function listAudit(before?: number, limit = 50): Promise<ApiResult<{ rows: AuditRow[] }>> {
  const q = new URLSearchParams({ limit: String(limit), ...(before !== undefined ? { before: String(before) } : {}) });
  return apiGet(`/api/audit?${q.toString()}`);
}

/* personal tokens */
export interface TokenRecord {
  id: string;
  name: string;
  hint: string;
  scopes: Scope[];
  effective_scopes: Scope[];
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  source: 'user' | 'imported_11_4' | 'oauth';
  username?: string;
}
export function listTokens(all = false): Promise<ApiResult<{ tokens: TokenRecord[] }>> {
  return apiGet(all ? '/api/tokens?all=1' : '/api/tokens');
}
/** The plain token is in this response only. Don't cache it. */
export function createToken(args: { name: string; scopes: Scope[]; expires_days: number | 'none'; current_password: string }): Promise<ApiResult<{ token: string; record: TokenRecord }>> {
  return apiPost('/api/tokens', args);
}
export function revokeToken(id: string): Promise<ApiResult<{ record: TokenRecord }>> {
  return apiDelete(`/api/tokens/${encodeURIComponent(id)}`);
}
