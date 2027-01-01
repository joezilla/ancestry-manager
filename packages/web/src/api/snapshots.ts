import { useQuery } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost, type ApiResult } from './client';
import type { ChangeKind, EntityChange } from './diff';
import { formatAnyDate } from '../ui/format-precise-date';

/**
 * Story 29.2 — snapshots: named, frozen points of main (git-refs-spec §7).
 * Viewing one is the `branch` URL parameter set to `snap/<slug>` (read only).
 */
export const SNAPSHOT_PREFIX = 'snap/';

export interface SnapshotInfo {
  slug: string;
  /** `snap/<slug>`: the name to view it with. */
  name: string;
  title: string;
  reasoning: string | null;
  created_by: string | null;
  provenance_kind: 'human' | 'agent' | null;
  /** ISO time. */
  created_at: string;
  commit: string;
  /** Open on the server now. */
  open: boolean;
}

export interface SnapshotChanges {
  snapshot: string;
  from_sha: string;
  to_sha: string;
  summary?: { total: number; counts: Record<string, Record<ChangeKind, number>>; ids: string[] };
  changes: EntityChange[];
  names: Record<string, string>;
  next_cursor: string | null;
}

export const snapshotsKey = ['snapshots'] as const;

type Opts = { signal?: AbortSignal };

export const isSnapshotName = (name: string): boolean => name.startsWith(SNAPSHOT_PREFIX);
export const snapshotSlugOf = (name: string): string => (isSnapshotName(name) ? name.slice(SNAPSHOT_PREFIX.length) : name);

export const getSnapshots = (opts?: Opts): Promise<ApiResult<{ snapshots: SnapshotInfo[] }>> => apiGet('/api/snapshots', opts);

export const createSnapshot = (title: string, reasoning: string) =>
  apiPost<{ title: string; reasoning: string }, Omit<SnapshotInfo, 'open'> & { status: 'created' | 'exists' }>('/api/snapshots', { title, reasoning });

export const deleteSnapshot = (slug: string) => apiDelete<{ deleted: string }>(`/api/snapshots/${encodeURIComponent(slug)}`);

/** What changed on main since the snapshot; pass `cursor` for the next page. */
export const getSnapshotChanges = (slug: string, q: { cursor?: string; limit?: number } = {}, opts?: Opts): Promise<ApiResult<SnapshotChanges>> => {
  const p = new URLSearchParams({ slug });
  if (q.cursor) p.set('cursor', q.cursor);
  if (q.limit !== undefined) p.set('limit', String(q.limit));
  return apiGet(`/api/snapshots/changes?${p.toString()}`, opts);
};

/** Every snapshot, newest first (cached; the switcher, banner and History screen share it). */
export function useSnapshots(): SnapshotInfo[] | undefined {
  const q = useQuery({ queryKey: snapshotsKey, queryFn: ({ signal }) => getSnapshots({ signal }), staleTime: 60_000, retry: false });
  const list = q.data?.data?.snapshots;
  return Array.isArray(list) ? list : undefined;
}

/** The snapshot a `snap/…` name refers to, once the list is loaded. */
export function useSnapshot(name: string): SnapshotInfo | undefined {
  const list = useSnapshots();
  return isSnapshotName(name) ? list?.find((s) => s.name === name) : undefined;
}

/** The day it was taken, in the app's one date style ("31 Dec 2026"), local time. */
export function snapshotDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return formatAnyDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
}

/** The name a title becomes, as the server makes it (core `snapshotSlug`): for the create dialog's preview. */
export function previewSnapshotSlug(title: string): string {
  const flat = title
    .replace(/ß/g, 'ss')
    .replace(/ẞ/g, 'SS')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (flat.length <= 60) return flat;
  const cut = flat.slice(0, 60);
  const dash = cut.lastIndexOf('-');
  return (dash >= 20 ? cut.slice(0, dash) : cut).replace(/-+$/g, '');
}
