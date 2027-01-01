import { apiGet, apiPost, type ApiResult } from './client';
import type { RequestId } from './types';
import { useBranchStore } from '../branch/branch-store';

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

type Opts = { signal?: AbortSignal; request_id?: RequestId };
/** Review 35.3 — every read of the list also tells the branch store which branches are yours (use-can). */
export const getBranches = async (opts?: Opts): Promise<ApiResult<BranchList>> => {
  const r = await apiGet<BranchList>('/api/branches', opts);
  if (Array.isArray(r?.data?.branches)) useBranchStore.getState().setYours(r.data.branches);
  return r;
};
export const createBranch = (name: string) => apiPost<{ name: string }, { name: string }>('/api/branches', { name });
/** Story 29.8 — what opening a branch answers. */
export interface OpenedBranch {
  name: string;
  title: string;
  purpose: string | null;
  kind: 'ai' | 'hypo' | 'work' | 'plain';
  opened_by: string;
  commit: string;
  status: 'opened' | 'exists';
}
/** Story 29.8 — a hypothesis: `hypo/<slug(title)>`, with what would show it as its purpose. */
export const openHypothesis = (title: string, purpose?: string) =>
  apiPost<{ title: string; purpose?: string; kind: 'hypo' }, OpenedBranch>('/api/branches', purpose ? { title, purpose, kind: 'hypo' } : { title, kind: 'hypo' });

/** Story 29.8 — a discarded branch's kept tip (`discarded/<branch>/<time>`) and why it was discarded. */
export interface DiscardedBranch {
  tag: string;
  branch: string;
  title: string | null;
  kind: 'ai' | 'hypo' | 'work' | 'plain';
  reasoning: string | null;
  discarded_by: string | null;
  discarded_at: string | null;
  tip: string;
  /** Review 29.8 — the `merged/…` tag of an earlier promote (kept open), else null. */
  promoted_before?: string | null;
}
/** Under `branchesKey`, so refreshing the branches refreshes this too. */
export const discardedKey = (kind?: DiscardedBranch['kind']) => [...branchesKey, 'discarded', kind ?? 'all'] as const;
/** Review 29.8 — `tag` reads one discarded tag (a deep link older than the list). */
export const getDiscardedBranches = (q: { kind?: DiscardedBranch['kind']; limit?: number; tag?: string } = {}, opts?: Opts): Promise<ApiResult<{ discarded: DiscardedBranch[] }>> => {
  const params = new URLSearchParams();
  if (q.kind) params.set('kind', q.kind);
  if (q.limit) params.set('limit', String(q.limit));
  if (q.tag) params.set('tag', q.tag);
  const qs = params.toString();
  return apiGet(`/api/branches/discarded${qs ? `?${qs}` : ''}`, opts);
};

/** Story 29.9 — open my workspace (`work/<username>/main`) if it is missing; 404 `no_workspace` without one. */
export const ensureWorkspace = () => apiPost<Record<string, never>, { name: string; status: 'opened' | 'exists' }>('/api/branches/workspace', {});

export const discardBranch = (name: string, reasoning: string) =>
  apiPost<{ name: string; reasoning: string }, { discarded_tag: string }>('/api/branches/discard', { name, reasoning });

/** Story 29.6 — merging a branch into main per record (git-refs-spec §9). */
export interface MergeConflict {
  path: string;
  base: unknown;
  main: unknown;
  branch: unknown;
}
export interface MergePlanEntry {
  id: string;
  type: string;
  name: string | null;
  change: 'added' | 'deleted' | 'modified';
  main_changed: boolean;
  branch_changed: boolean;
  conflicts: MergeConflict[];
  files?: string[];
  decision?: 'approve' | 'reject' | null;
  merged?: { frontmatter: Record<string, unknown>; body: string } | null;
}
export interface MergePlan {
  status: 'preview';
  branch: string;
  tip: string;
  main: string;
  merge_base: string;
  entries: MergePlanEntry[];
  counts: { total: number; with_conflicts: number; added: number; deleted: number; modified: number };
  ignored_paths: number;
  merged_since?: string;
}
export interface MergeResult {
  status: 'merged';
  branch: string;
  merge_commit: string;
  merged_tag: string | null;
  branch_deleted: boolean;
  approved: string[];
  rejected: string[];
  written: number;
}
export interface MergeDecisionLine {
  id: string;
  decision: 'approve' | 'reject';
  reasoning?: string;
  /** Review 29.6 — approved, but main already had it (nothing to undo). */
  unchanged?: boolean;
}
export interface MergeInfo {
  commit: string;
  merged_at: string;
  branch: string;
  title: string;
  tip: string | null;
  decided_by: string | null;
  reasoning: string | null;
  decisions: MergeDecisionLine[];
  undone_ids: string[];
  names: Record<string, string>;
}
export interface UpdateResult {
  status: 'updated' | 'up_to_date';
  branch: string;
  commit?: string;
  updated?: string[];
}

export const mergesKey = ['branch-merges'] as const;

/** The merge plan (a dry run); review 29.7: a read-only GET, so the review page also opens for viewers. */
export const planBranchMerge = (name: string, opts?: Opts) => apiGet<MergePlan>(`/api/branches/merge-plan?name=${encodeURIComponent(name)}`, opts);
/** Story 29.7 — how one conflict is settled: main's value, the branch's, or an edited value (`{ value: null }` removes the field). */
export type MergeResolution = 'main' | 'branch' | { value: unknown };
export interface MergeDecisionInput {
  id: string;
  decision: 'approve' | 'reject';
  reasoning?: string;
  /** Conflict path → resolution; approved records only (the server refuses them on a rejection). */
  resolutions?: Record<string, MergeResolution>;
}
/** Story 29.7 — a `422 merge_invalid` problem: what the merged archive would get wrong, per record. */
export interface MergeProblem {
  id: string;
  code: string;
  detail: string;
}
export const mergeBranch = (body: { name: string; all?: 'approve'; decisions?: MergeDecisionInput[]; reasoning: string; keep_branch?: boolean; tip: string; main?: string }) =>
  apiPost<typeof body, MergeResult>('/api/branches/merge', body);
/** Story 35.9 — how each conflict of an update is settled: record id → conflict path → main's, the branch's, or a value. */
export type UpdateResolutions = Record<string, Record<string, MergeResolution>>;
export interface UpdateBranchBody {
  name: string;
  resolutions?: UpdateResolutions;
  /** Review 35.9 — the dry run's branch tip and main tip: a branch or main that moved since is refused (409 `branch_moved` / `main_moved`). */
  tip?: string;
  main?: string;
}
/** Story 35.9 — bring main in; review 35.9: pass the plan's `tip`/`main`, and one `request_id` per plan and choices so a retry replays. */
export const updateBranchFromMain = (body: UpdateBranchBody, opts?: Pick<Opts, 'request_id'>) => {
  const { resolutions, ...rest } = body;
  return apiPost<UpdateBranchBody, UpdateResult>('/api/branches/update', resolutions && Object.keys(resolutions).length ? { ...rest, resolutions } : rest, opts);
};
/**
 * Story 35.9 — what an update would bring in (the dry run): every entry is a
 * record main changed; a conflict's `main` is main's value, `branch` the branch's.
 */
export const planBranchUpdate = (name: string, opts?: Pick<Opts, 'signal'>) => apiPost<{ name: string; dry_run: true }, MergePlan>('/api/branches/update', { name, dry_run: true }, opts);
export const undoMerge = (commit: string, reasoning: string, id?: string) =>
  apiPost<{ commit: string; reasoning: string; id?: string }, { status: 'undone'; commit: string; undone_ids: string[] }>('/api/branches/undo-merge', id ? { commit, reasoning, id } : { commit, reasoning });
export const getMerges = (opts?: Opts): Promise<ApiResult<{ merges: MergeInfo[] }>> => apiGet('/api/branches/merges', opts);
