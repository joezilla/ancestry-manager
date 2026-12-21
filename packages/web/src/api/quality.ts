import { apiGet, apiPost, type ApiResult } from './client';
import { newRequestId } from './types';

/** Epic 23 — tree quality and repository statistics. */
export type Rag = 'red' | 'amber' | 'green';
export type Area = 'missing' | 'inconsistent' | 'evidence' | 'duplicates';
export type Lineage = 'home' | 'ancestor' | 'close' | 'other';
export type PersonTab = 'overview' | 'facts' | 'family' | 'evidence' | 'gallery';

export interface CheckSummary {
  id: string;
  area: Area;
  title: string;
  hint: string;
  tab: PersonTab;
  people: number;
  issues: number;
  by_lineage: { ancestor: number; close: number; other: number };
  impact: number;
}

export interface QualitySummary {
  computed_at: string;
  home: { id: string | null; name: string | null };
  score: number;
  rag: Rag;
  areas: Record<Area, { score: number; people: number; issues: number; label: string }>;
  rag_counts: Record<Rag, number>;
  people_total: number;
  checks: CheckSummary[];
  duplicate_pairs: number;
}

export interface IssueRow {
  person_id: string;
  name: string;
  birth_year: number | null;
  lineage: Lineage;
  generation?: number;
  score: number;
  rag: Rag;
  issues: Array<{ detail: string; refs: string[]; other_id?: string }>;
  other?: { id: string; name: string; birth_year: number | null };
  has_open_todo: boolean;
  open_todos: number;
}

export interface IssuesResponse {
  check: { id: string; area: Area; title: string; hint: string; tab: PersonTab; area_label: string };
  total: number;
  rows: IssueRow[];
}

export interface PersonIssue {
  check: string;
  title: string;
  area: Area;
  tab: PersonTab;
  hint: string;
  detail: string;
  refs: string[];
  other_id?: string;
}

export interface PersonQuality {
  id: string;
  name: string;
  score: number;
  rag: Rag;
  lineage: Lineage;
  generation?: number;
  areas: Record<Area, number>;
  issues: PersonIssue[];
  rank: number;
  of: number;
  open_todos: number;
  open_todo_checks: string[];
}

export interface PeopleRow {
  id: string;
  name: string;
  lineage: Lineage;
  generation?: number;
  score: number;
  rag: Rag;
  areas: Record<Area, number>;
  issues: number;
  top_issue: string | null;
  open_todos: number;
}

export interface Coverage {
  n: number;
  of: number;
  pct: number;
}

export interface RepoStats {
  computed_at: string;
  contents: {
    people: number;
    sources: number;
    places: number;
    artifacts: number;
    events: number;
    attachments: number;
    facts: number;
    relations: number;
    evidence: number;
    todos_open: number;
    todos_closed: number;
    coverage: { vital_facts_sourced: Coverage; people_with_photo: Coverage; places_linked: Coverage; sources_with_scans: Coverage };
  };
  shape: {
    home: { id: string | null; name: string | null };
    generations: Array<{ generation: number; known: number; possible: number }>;
    deepest_generation: number;
    earliest_ancestor: { id: string; name: string; year: number } | null;
    birth_years: { min: number | null; max: number | null };
    top_surnames: Array<{ name: string; people: number }>;
    top_places: Array<{ name: string; people: number }>;
    by_century: Array<{ century: number; people: number }>;
    ancestors_known: number;
  };
  activity: {
    weeks: Array<{ week: string; you: number; agents: number }>;
    by_author: Array<{ author: string; commits: number }>;
    by_operation: Array<{ operation: string; commits: number }>;
    recent: Array<{ date: string; subject: string; author: string }>;
    total_commits: number;
    commits_last_year: number;
    first_commit: string | null;
  };
  storage: {
    total_bytes: number;
    files: number;
    by_area: Array<{ area: string; bytes: number; files: number }>;
    attachments_by_kind: Array<{ kind: 'images' | 'documents' | 'other'; bytes: number; files: number }>;
    largest: Array<{ path: string; bytes: number }>;
    git_bytes: number;
  };
}

type Opts = { signal?: AbortSignal };
const homeParam = (home: string | null | undefined) => (home ? `home=${encodeURIComponent(home)}` : '');
const qs = (parts: Array<string | number | false | null | undefined>) => parts.filter(Boolean).join('&');

export function getQualitySummary(home: string | null | undefined, opts?: Opts): Promise<ApiResult<QualitySummary>> {
  return apiGet(`/api/quality?${homeParam(home)}`, opts);
}

export function getQualityIssues(
  args: { check: string; home: string | null | undefined; lineage?: Lineage[]; limit?: number; offset?: number },
  opts?: Opts,
): Promise<ApiResult<IssuesResponse>> {
  return apiGet(
    `/api/quality/issues?${qs([
      `check=${encodeURIComponent(args.check)}`,
      homeParam(args.home),
      args.lineage?.length && `lineage=${args.lineage.join(',')}`,
      args.limit && `limit=${args.limit}`,
      args.offset && `offset=${args.offset}`,
    ])}`,
    opts,
  );
}

export function getPersonQuality(id: string, home: string | null | undefined, opts?: Opts): Promise<ApiResult<PersonQuality>> {
  return apiGet(`/api/quality/person/${encodeURIComponent(id)}?${homeParam(home)}`, opts);
}

export function getQualityPeople(
  args: { home: string | null | undefined; lineage?: Lineage[]; rag?: Rag[]; q?: string; sort?: 'score' | 'name'; limit?: number; offset?: number },
  opts?: Opts,
): Promise<ApiResult<{ total: number; rows: PeopleRow[] }>> {
  return apiGet(
    `/api/quality/people?${qs([
      homeParam(args.home),
      args.lineage?.length && `lineage=${args.lineage.join(',')}`,
      args.rag?.length && `rag=${args.rag.join(',')}`,
      args.q && `q=${encodeURIComponent(args.q)}`,
      args.sort && `sort=${args.sort}`,
      args.limit && `limit=${args.limit}`,
      args.offset && `offset=${args.offset}`,
    ])}`,
    opts,
  );
}

export function getRepoStats(home: string | null | undefined, opts?: Opts): Promise<ApiResult<RepoStats>> {
  return apiGet(`/api/stats?${homeParam(home)}`, opts);
}

export function createTodosFromIssues(args: { check: string; person_ids: string[]; home?: string | null }): Promise<
  ApiResult<{ created: Array<{ person_id: string; todo_id: string }>; skipped: Array<{ person_id: string; reason: string }> }>
> {
  return apiPost(
    '/api/quality/todos',
    { check: args.check, person_ids: args.person_ids, ...(args.home ? { home: args.home } : {}) },
    { request_id: newRequestId() },
  );
}
