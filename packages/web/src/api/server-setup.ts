/**
 * Story 28.6 — first-run server setup and Settings → Server
 * (server: routes/server-setup.ts, routes/server-sync.ts). Secrets go up,
 * never come back: fields only say whether a secret is set.
 */
import { apiGet, apiPost, apiPut, type ApiOptions, type ApiResult } from './client';

export type FieldSource = 'env' | 'toml' | 'app' | 'default';
export interface FieldState {
  source: FieldSource;
  locked: boolean;
  value?: string | number;
  set?: boolean;
  env: string;
  error?: string;
}
export type WizardFieldKey =
  | 'data_repo_root'
  | 'git_identity_name'
  | 'git_identity_email'
  | 'push_interval_minutes'
  | 'blob_store.driver'
  | 'blob_store.dir'
  | 'blob_store.s3_endpoint'
  | 'blob_store.s3_bucket'
  | 'blob_store.s3_region'
  | 'blob_store.s3_access_key_id'
  | 'blob_store.s3_secret_access_key';

export interface SyncStatus {
  state: 'idle' | 'running' | 'ok' | 'offline' | 'auth-failed' | 'conflict' | 'blocked' | 'no-remote';
  last_success_at: string | null;
  last_attempt_at: string | null;
  last_outcome: string | null;
  ahead: number;
  behind: number;
  last_error: string | null;
  conflict_since: string | null;
  next_run_at: string | null;
  /** Story 29.10 — branches and tags the last sync could not send (absent from older servers). */
  refs_failed?: number;
  refs_retry_at?: string | null;
  /** Review 29.10 — the same name on GitHub with other history: not sent, not retried with back-off. */
  refs_conflicted?: number;
  /** Review 29.10 — branches deleted here that stay on GitHub. */
  refs_kept?: number;
}

export interface SetupProgress {
  step: 'repo' | 'blobs' | 'index' | 'sync' | 'done';
  message: string;
  done?: number;
  total?: number;
}

export interface ServerSetupState {
  server_mode: true;
  configured: boolean;
  phase: 'needs-config' | 'finishing' | 'ready' | 'failed';
  fields: Record<WizardFieldKey, FieldState>;
  deploy_key: { public_key: string; fingerprint: string } | null;
  repo: { dir: string; is_checkout: boolean; remote_url: string | null; choice: { mode: RepoMode; remote_url?: string } | null };
  progress?: SetupProgress;
  error?: string;
  lan_urls: string[];
  /** True when the addresses are the container's own (no ANCESTRY_PUBLIC_ORIGIN). */
  lan_urls_are_container?: boolean;
  sync: SyncStatus | null;
}

export type RepoMode = 'clone' | 'existing' | 'empty';
export interface BlobStoreInput {
  driver: 's3' | 'local' | 'none';
  dir?: string;
  s3_endpoint?: string;
  s3_bucket?: string;
  s3_region?: string;
  s3_access_key_id?: string;
  s3_secret_access_key?: string;
}
export interface BasicsInput {
  git_identity_name?: string;
  git_identity_email?: string;
  push_interval_minutes?: number;
}
export interface GitTest {
  read: boolean;
  write: boolean;
  empty: boolean;
  has_main: boolean;
  error?: string;
}
export interface BlobTest {
  ok: boolean;
  steps: Array<{ name: 'put' | 'get' | 'delete'; ok: boolean }>;
  error?: string;
}

export const getServerSetup = (opts?: ApiOptions): Promise<ApiResult<ServerSetupState>> => apiGet<ServerSetupState>('/api/server/setup', opts);
export const createDeployKey = (rotate = false): Promise<ApiResult<{ public_key: string; fingerprint: string }>> =>
  apiPost<{ rotate: boolean }, { public_key: string; fingerprint: string }>('/api/server/deploy-key', { rotate });
export const testGit = (remote_url: string): Promise<ApiResult<GitTest>> => apiPost<{ remote_url: string }, GitTest>('/api/server/test/git', { remote_url });
export const testBlobs = (input: BlobStoreInput): Promise<ApiResult<BlobTest>> => apiPost<BlobStoreInput, BlobTest>('/api/server/test/blobs', input);
export const saveServerSettings = (body: { repo?: { mode: RepoMode; remote_url?: string }; remote_url?: string; blob_store?: BlobStoreInput; basics?: BasicsInput }): Promise<ApiResult<{ ok: true }>> =>
  apiPut<typeof body, { ok: true }>('/api/server/settings', body);
export const finishSetup = (): Promise<ApiResult<{ phase: string }>> => apiPost<Record<string, never>, { phase: string }>('/api/server/finish', {});
export const getSync = (opts?: ApiOptions): Promise<ApiResult<SyncStatus>> => apiGet<SyncStatus>('/api/server/sync', opts);
export const syncNow = (): Promise<ApiResult<SyncStatus>> => apiPost<Record<string, never>, SyncStatus>('/api/server/sync', {});
export const resumeSync = (): Promise<ApiResult<SyncStatus>> => apiPost<Record<string, never>, SyncStatus>('/api/server/sync/resume', {});
