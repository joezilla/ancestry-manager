import { apiGet, type ApiResult } from './client';

/**
 * Per-record diff between two points of the archive
 * (git-refs-spec §8). Types mirror `EntityChange` in
 * packages/core/src/git/diff.ts (the web can't import core at run time).
 */
export type ChangeKind = 'added' | 'deleted' | 'modified' | 'moved';
/** A record's kind of change for people (a move with the same content is none). */
export type ChangeStatus = 'added' | 'modified' | 'deleted';
export const CHANGE_STATUSES: readonly ChangeStatus[] = ['added', 'modified', 'deleted'];

export interface FieldChange {
  /** JSON pointer; array items by id (`/conclusions/CO-…/value`) or `kind:other_id` for relations. */
  path: string;
  before: unknown;
  after: unknown;
  change?: 'reordered';
}

export interface EntityChange {
  id: string;
  type: string;
  name: string | null;
  change: ChangeKind | 'unchanged';
  from_path?: string;
  to_path?: string;
  fields: FieldChange[];
  body?: { hunks: string[] } | { too_large: true };
  parse_error?: 'from' | 'to' | 'both';
  /** Labels for id-keyed items the paths name (a conclusion's fact). */
  item_labels?: Record<string, string>;
}

export interface EntityDiffResult {
  from_sha: string;
  to_sha: string;
  change: EntityChange;
  names: Record<string, string>;
}

export interface BranchChanges {
  branch: string;
  from_sha: string;
  to_sha: string;
  summary?: { total: number; counts: Record<string, Record<ChangeKind, number>>; ids: string[]; status: Record<string, ChangeStatus> };
  changes: EntityChange[];
  names: Record<string, string>;
  next_cursor: string | null;
}

type Opts = { signal?: AbortSignal };

/** One record between `from` and `to` (main, a branch, snap/…, or a commit SHA). */
export const getEntityDiff = (id: string, from: string, to: string, opts?: Opts): Promise<ApiResult<EntityDiffResult>> =>
  apiGet(`/api/diff?id=${encodeURIComponent(id)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, opts);

/** What a branch changed since it left main; pass `cursor` for the next page. */
export const getBranchChanges = (
  name: string,
  q: { types?: string[]; kinds?: readonly ChangeStatus[]; cursor?: string; limit?: number } = {},
  opts?: Opts,
): Promise<ApiResult<BranchChanges>> => {
  const p = new URLSearchParams({ name });
  if (q.types?.length) p.set('types', q.types.join(','));
  if (q.kinds?.length) p.set('kinds', q.kinds.join(','));
  if (q.cursor) p.set('cursor', q.cursor);
  if (q.limit !== undefined) p.set('limit', String(q.limit));
  return apiGet(`/api/branches/changes?${p.toString()}`, opts);
};
