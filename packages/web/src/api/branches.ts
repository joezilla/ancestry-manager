import { apiGet, apiPost, type ApiResult } from './client';

/** Story 31.2, reworked by Story 29.4 — branches of the archive, viewed beside main. */
export { MAIN_BRANCH } from '../branch/branch-store';

export interface BranchInfo {
  name: string;
  /** Commits on this branch that main doesn't have. */
  ahead: number;
  /** Commits on main that this branch doesn't have. */
  behind: number;
  /** Open on the server now (a worktree beside main). */
  open: boolean;
}
export interface BranchList {
  branches: BranchInfo[];
}

export const branchesKey = ['branches'] as const;

type Opts = { signal?: AbortSignal };
export const getBranches = (opts?: Opts): Promise<ApiResult<BranchList>> => apiGet('/api/branches', opts);
export const createBranch = (name: string) => apiPost<{ name: string }, { name: string }>('/api/branches', { name });
export const discardBranch = (name: string, reasoning: string) =>
  apiPost<{ name: string; reasoning: string }, { discarded_tag: string }>('/api/branches/discard', { name, reasoning });
