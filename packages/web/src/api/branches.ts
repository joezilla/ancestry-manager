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
  /** Story 29.5 — from the branch's open commit; null for main and for branches made before. */
  title?: string | null;
  purpose?: string | null;
  kind?: 'ai' | 'hypo' | 'work' | 'plain';
  /** Who opened it: a username, an agent's token name, or `owner` (local mode). */
  opened_by?: string | null;
  /** The latest review request; `requested` is false once the branch changed after it. */
  review?: { requested: boolean; summary: string | null; by: string | null; at: string | null } | null;
  /** Proposals made on the branch that still wait for a decision. */
  pending_proposals?: number;
  /** Review 29.5 — the server's answer: your own branch (discard and review with write). */
  yours?: boolean;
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
