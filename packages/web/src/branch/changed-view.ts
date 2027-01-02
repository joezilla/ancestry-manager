import { useQuery } from '@tanstack/react-query';
import { getBranchChanges, type ChangeStatus, type EntityChange } from '../api/diff';
import { useBranchStatus } from './branch-status';
import { useViewedBranch } from './branch-store';
import type { ChangePlace } from './branch-words';

/**
 * The "Changed on this branch" library views (Sources, Albums): their words
 * by branch kind, what the status map says about one library, and the list of
 * that library's records the branch deleted (names from where the branch left
 * main, as the branch no longer has them).
 */

/** The libraries with a Changed view, by their record type and id prefix. */
export type ChangedLibrary = 'source' | 'photo';

const PREFIX: Record<ChangedLibrary, string> = { source: 'S-', photo: 'PH-' };
const NOUN: Record<ChangedLibrary, [string, string]> = { source: ['source', 'sources'], photo: ['photo', 'photos'] };

/** At most this many deleted records are named in a view; more send you to History. */
export const DELETED_LIMIT = 200;

/** "Changed on this branch", "Changed on this hypothesis", "Changed in your workspace". */
export const changedTitle = (place: ChangePlace): string => `Changed ${place}`;

/** "Deleted on this branch". */
export const deletedHeading = (place: ChangePlace): string => `Deleted ${place}`;

/** The view with nothing in it: "This branch hasn't changed any sources." */
export function changedEmpty(place: ChangePlace, lib: ChangedLibrary): string {
  const who = place === 'on this hypothesis' ? 'This hypothesis' : place === 'in your workspace' ? 'Your workspace' : place === 'in this workspace' ? 'This workspace' : 'This branch';
  return `${who} hasn’t changed any ${NOUN[lib][1]}.`;
}

/** A deleted record's line: "Still on main until the branch is merged." */
export function stillOnMain(place: ChangePlace): string {
  if (place === 'on this hypothesis') return 'Still on main until the hypothesis is promoted';
  if (place === 'in your workspace' || place === 'in this workspace') return 'Still on main until the workspace is merged';
  return 'Still on main until the branch is merged';
}

/** "1 source", "12 photos". */
export const libraryCount = (n: number, lib: ChangedLibrary): string => `${n.toLocaleString('en')} ${NOUN[lib][n === 1 ? 0 : 1]}`;

export interface LibraryChanges {
  added: string[];
  modified: string[];
  deleted: string[];
  total: number;
}

/** One library's records in a status map, by kind. */
export function libraryChanges(status: Readonly<Record<string, ChangeStatus>>, lib: ChangedLibrary): LibraryChanges {
  const out: LibraryChanges = { added: [], modified: [], deleted: [], total: 0 };
  const prefix = PREFIX[lib];
  for (const [id, kind] of Object.entries(status)) {
    if (!id.startsWith(prefix)) continue;
    out[kind].push(id);
    out.total++;
  }
  return out;
}

/** The view's facts line: "5 sources · 2 new · 2 changed · 1 deleted" (parts with none left out). */
export function changedMeta(c: LibraryChanges, lib: ChangedLibrary): string {
  const parts = [libraryCount(c.total, lib)];
  if (c.added.length) parts.push(`${c.added.length.toLocaleString('en')} new`);
  if (c.modified.length) parts.push(`${c.modified.length.toLocaleString('en')} changed`);
  if (c.deleted.length) parts.push(`${c.deleted.length.toLocaleString('en')} deleted`);
  return parts.join(' · ');
}

/** The Changed view of the viewed branch: on (off main and snapshots), the words, and this library's ids by kind. */
export function useLibraryChanges(lib: ChangedLibrary): { active: boolean; loaded: boolean; place: ChangePlace; changes: LibraryChanges } {
  const { active, loaded, status, place } = useBranchStatus();
  return { active, loaded, place, changes: libraryChanges(status, lib) };
}

/**
 * The library's records the viewed branch deleted, with their names (and old
 * fields) from the branch's changes page. Only asked for when the map has
 * some; refreshed with the branch's other change lists.
 */
export function useDeletedRecords(lib: ChangedLibrary, count: number, limit: number = DELETED_LIMIT): { list: EntityChange[]; names: Record<string, string>; loading: boolean; error: unknown } {
  const branch = useViewedBranch();
  const { active } = useBranchStatus();
  const q = useQuery({
    queryKey: ['branch-changes', branch, 'deleted', lib, limit],
    queryFn: async ({ signal }) => (await getBranchChanges(branch, { kinds: ['deleted'], types: [lib], limit }, { signal })).data,
    enabled: active && count > 0,
    retry: false,
    staleTime: 30_000,
  });
  return { list: active && count > 0 ? (q.data?.changes ?? []) : [], names: q.data?.names ?? {}, loading: active && count > 0 && q.isLoading, error: q.error };
}

/** The value a deleted record had at `path` (`/document_date`, `/front`), from its change. */
export const before = (c: EntityChange, path: string): unknown => c.fields.find((f) => f.path === path)?.before;

/** A deleted source's year, from its old document date, or null. */
export function deletedYear(c: EntityChange): number | null {
  const v = before(c, '/document_date');
  if (v === undefined || v === null) return null;
  const m = /\b(\d{4})\b/.exec(typeof v === 'string' ? v : JSON.stringify(v));
  return m ? Number(m[1]) : null;
}

/** A deleted photo's front image (its attachment id), or null. */
export function deletedFront(c: EntityChange): string | null {
  const v = before(c, '/front');
  return v && typeof v === 'object' && typeof (v as { attachment_id?: unknown }).attachment_id === 'string' ? (v as { attachment_id: string }).attachment_id : null;
}
