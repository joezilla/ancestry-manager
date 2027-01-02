import { useQuery } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost, type ApiResult } from './client';
import type { ChangeKind, EntityChange } from './diff';
import { formatAnyDate } from '../ui/format-precise-date';

/**
 * Snapshots: named, frozen points of main (git-refs-spec §7).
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

/** Take a snapshot of main, or of the branch `at` (the branch the tab views). */
export const createSnapshot = (title: string, reasoning: string, at?: string) =>
  apiPost<{ title: string; reasoning: string; at?: string }, Omit<SnapshotInfo, 'open'> & { status: 'created' | 'exists' }>('/api/snapshots', at ? { title, reasoning, at } : { title, reasoning });

export const deleteSnapshot = (slug: string) => apiDelete<{ deleted: string }>(`/api/snapshots/${encodeURIComponent(slug)}`);

/** What changed on main since the snapshot; pass `cursor` for the next page. */
export const getSnapshotChanges = (slug: string, q: { cursor?: string; limit?: number } = {}, opts?: Opts): Promise<ApiResult<SnapshotChanges>> => {
  const p = new URLSearchParams({ slug });
  if (q.cursor) p.set('cursor', q.cursor);
  if (q.limit !== undefined) p.set('limit', String(q.limit));
  return apiGet(`/api/snapshots/changes?${p.toString()}`, opts);
};

/**
 * Every snapshot, newest first, and the error when the list could not be
 * loaded (the History screen shows it instead of waiting forever). Cached
 * briefly and refetched when the tab comes back into focus, so snapshots
 * taken or deleted elsewhere (MCP, another tab) show up.
 */
export function useSnapshotsResult(): { list: SnapshotInfo[] | undefined; error: unknown } {
  const q = useQuery({ queryKey: snapshotsKey, queryFn: ({ signal }) => getSnapshots({ signal }), staleTime: 10_000, refetchOnWindowFocus: true, retry: false });
  const list = q.data?.data?.snapshots;
  return { list: Array.isArray(list) ? list : undefined, error: q.isError ? q.error : null };
}

/** Every snapshot, newest first (the switcher, banner and History screen share it). */
export function useSnapshots(): SnapshotInfo[] | undefined {
  return useSnapshotsResult().list;
}

/** The snapshot a `snap/…` name refers to, once the list is loaded. */
export function useSnapshot(name: string): SnapshotInfo | undefined {
  const list = useSnapshots();
  return isSnapshotName(name) ? list?.find((s) => s.name === name) : undefined;
}

/** The day it was taken, in the app's one date style ("31 Dec 2026"), local time; '' when it has no date. */
export function snapshotDate(iso: string): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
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

/** Record types with a page that can be compared with main, by id prefix (artifacts: AR-, or the older A-). */
const COMPARABLE_ID = /^(P|S|PL|AR|A|AL|PH|CL)-[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The record a page shows, when its path names one that can be compared
 * (/people/P-…, /albums/AL-…/photos/PH-… gives the photo): the last id in the
 * path. A malformed path segment is skipped, never thrown on.
 */
export function comparableIdOfPath(pathname: string): string | null {
  const parts = pathname.split('/').filter(Boolean);
  for (let i = parts.length - 1; i > 0; i--) {
    let p: string;
    try {
      p = decodeURIComponent(parts[i]!);
    } catch {
      continue;
    }
    if (COMPARABLE_ID.test(p)) return p;
  }
  return null;
}

/**
 * The record a screen shows: the Sources reader's `?read=S-…` when it names
 * one that can be compared (it is the record on screen, over the collection in
 * the path), else the path's record.
 */
export function comparableIdOfLocation(pathname: string, search: string): string | null {
  const read = new URLSearchParams(search).get('read');
  if (read && COMPARABLE_ID.test(read)) return read;
  return comparableIdOfPath(pathname);
}
