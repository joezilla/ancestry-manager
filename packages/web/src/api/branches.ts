import { apiGet, apiPost, type ApiResult } from './client';

/** Story 31.2 — the data repo branch the app works on (local mode only). */
export const MAIN_BRANCH = 'main';

export interface BranchInfo {
  name: string;
  /** Commits on this branch that main doesn't have. */
  ahead: number;
  /** Commits on main that this branch doesn't have. */
  behind: number;
}
export interface BranchStatus {
  current: string | null;
  branches: BranchInfo[];
}

type Opts = { signal?: AbortSignal };
export const getBranches = (opts?: Opts): Promise<ApiResult<BranchStatus>> => apiGet('/api/branches', opts);
export const switchBranch = (branch: string, create = false) =>
  apiPost<{ branch: string; create?: boolean }, BranchStatus>('/api/branches/switch', create ? { branch, create: true } : { branch });
export const resetBranchToMain = (branch: string) => apiPost<{ branch: string }, BranchStatus & { discarded_ref: string | null }>('/api/branches/reset', { branch });
