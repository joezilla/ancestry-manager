import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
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

/** "This branch", "This hypothesis", "Your workspace", "This workspace". */
function whoOf(place: ChangePlace): string {
  return place === 'on this hypothesis' ? 'This hypothesis' : place === 'in your workspace' ? 'Your workspace' : place === 'in this workspace' ? 'This workspace' : 'This branch';
}

/** The view with nothing in it: "This branch hasn't changed any sources." */
export function changedEmpty(place: ChangePlace, lib: ChangedLibrary): string {
  return `${whoOf(place)} hasn’t changed any ${NOUN[lib][1]}.`;
}

/** The status map could not be read: "This branch’s changes couldn’t be loaded." */
export function changedFailed(place: ChangePlace): string {
  return `${whoOf(place)}’s changes couldn’t be loaded.`;
}

/** A Changed view whose only records are deleted ones that are not listed (yet): "This branch deleted 2 sources." */
export function changedOnlyDeleted(place: ChangePlace, n: number, lib: ChangedLibrary): string {
  return `${whoOf(place)} deleted ${libraryCount(n, lib)}.`;
}

/** New or changed records the library doesn't list yet: "2 new or changed sources aren’t listed yet." */
export function changedNotListed(n: number, lib: ChangedLibrary): string {
  return `${libraryCount(n, lib).replace(/^(\S+) /, '$1 new or changed ')} ${n === 1 ? 'isn’t' : 'aren’t'} listed yet.`;
}

/** Main deleted the record too (after the branch left): the comparison shows it as it was then. */
export function goneFromMainToo(place: ChangePlace): string {
  const start = place === 'on this hypothesis' ? 'this hypothesis' : place === 'in your workspace' ? 'your workspace' : place === 'in this workspace' ? 'this workspace' : 'this branch';
  return `Main no longer has it either. This is how it was when ${start} started.`;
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

/** How many of each kind a filter leaves. */
export interface ShownCounts {
  added: number;
  modified: number;
  deleted: number;
}

/**
 * The view's facts line: "5 sources · 2 new · 2 changed · 1 deleted" (parts
 * with none left out); with a filter on, what it leaves: "2 of 5 sources ·
 * 1 new · 1 deleted".
 */
export function changedMeta(c: LibraryChanges, lib: ChangedLibrary, shown?: ShownCounts): string {
  const n = shown ?? { added: c.added.length, modified: c.modified.length, deleted: c.deleted.length };
  const parts = [shown ? `${(n.added + n.modified + n.deleted).toLocaleString('en')} of ${libraryCount(c.total, lib)}` : libraryCount(c.total, lib)];
  if (n.added) parts.push(`${n.added.toLocaleString('en')} new`);
  if (n.modified) parts.push(`${n.modified.toLocaleString('en')} changed`);
  if (n.deleted) parts.push(`${n.deleted.toLocaleString('en')} deleted`);
  return parts.join(' · ');
}

/** The Changed view of the viewed branch: on (off main and snapshots), the words, and this library's ids by kind. */
export function useLibraryChanges(lib: ChangedLibrary): { active: boolean; loaded: boolean; failed: boolean; reload: () => void; place: ChangePlace; changes: LibraryChanges } {
  const { active, loaded, failed, reload, status, place } = useBranchStatus();
  const changes = useMemo(() => libraryChanges(status, lib), [status, lib]);
  return { active, loaded, failed, reload, place, changes };
}

/** A short fingerprint of a list of ids (the deleted list is read again when the map's list changes). */
function fingerprint(ids: readonly string[]): string {
  let h = 0;
  for (const id of [...ids].sort()) for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  return `${ids.length}:${(h >>> 0).toString(36)}`;
}

/**
 * The library's records the viewed branch deleted (`ids`, from the status
 * map), with their names and old fields from the branch's changes page, by
 * their old date. Only asked for when the map has some, and read again
 * whenever the map's list changes (the key carries its fingerprint), so the
 * list never lags the counts; the previous list stays on screen meanwhile.
 */
export function useDeletedRecords(
  lib: ChangedLibrary,
  ids: readonly string[],
  limit: number = DELETED_LIMIT,
): { list: EntityChange[]; names: Record<string, string>; loading: boolean; error: unknown; retry: () => void } {
  const branch = useViewedBranch();
  const { active } = useBranchStatus();
  const on = active && ids.length > 0;
  const q = useQuery({
    queryKey: ['branch-changes', branch, 'deleted', lib, limit, fingerprint(ids)],
    queryFn: async ({ signal }) => (await getBranchChanges(branch, { kinds: ['deleted'], types: [lib], limit }, { signal })).data,
    enabled: on,
    retry: false,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  const list = useMemo(() => (on ? sortDeleted(q.data?.changes ?? []) : []), [on, q.data]);
  const { refetch } = q;
  const retry = useMemo(() => () => void refetch(), [refetch]);
  return { list, names: q.data?.names ?? {}, loading: on && q.isLoading, error: on ? q.error : null, retry };
}

/** The value a deleted record had at `path` (`/document_date`, `/front`), from its change. */
export const before = (c: EntityChange, path: string): unknown => c.fields.find((f) => f.path === path)?.before;

const PARTIAL = /^(\d{4})(-\d{2})?(-\d{2})?$/;

/**
 * The sort key ('YYYY', 'YYYY-MM' or 'YYYY-MM-DD') of a DateValue, as the
 * index reads it: its value, or `from` for a range; a plain date string too.
 */
function dateKey(v: unknown): string | null {
  if (typeof v === 'string') return PARTIAL.test(v.trim()) ? v.trim() : null;
  if (!v || typeof v !== 'object') return null;
  const d = v as Record<string, unknown>;
  const raw = d.precision === 'between' ? d.from : d.value;
  return typeof raw === 'string' && PARTIAL.test(raw) ? raw : null;
}

/** A deleted record's old date key: a source's document date (else its publication date), a photo's date. */
function deletedDateKey(c: EntityChange): string | null {
  if (c.id.startsWith('PH-')) return dateKey(before(c, '/date'));
  return dateKey(before(c, '/document_date')) ?? dateKey(before(c, '/date_published'));
}

/** A deleted record's year, from its old date (as the library lists it), or null. */
export function deletedYear(c: EntityChange): number | null {
  const k = deletedDateKey(c);
  return k ? Number(k.slice(0, 4)) : null;
}

/** Deleted records by their old date (undated last), then by id. */
function sortDeleted(list: EntityChange[]): EntityChange[] {
  const keyed = list.map((c) => ({ c, k: deletedDateKey(c) }));
  keyed.sort((a, b) => (a.k === b.k ? (a.c.id < b.c.id ? -1 : 1) : a.k === null ? 1 : b.k === null ? -1 : a.k < b.k ? -1 : 1));
  return keyed.map((x) => x.c);
}

/** The person ids a deleted record named (`/people[].person_id`). */
function deletedPeople(c: EntityChange): string[] {
  const v = before(c, '/people');
  return Array.isArray(v) ? v.flatMap((p) => (p && typeof p === 'object' && typeof (p as { person_id?: unknown }).person_id === 'string' ? [(p as { person_id: string }).person_id] : [])) : [];
}

/** What a library filter asks, in the terms a deleted record can answer. */
export interface DeletedFilter {
  from: number | null;
  to: number | null;
  people: readonly string[];
  /** Source kinds (`source_type`). */
  kinds?: readonly string[];
  /** Places (`place_ref`). */
  places?: readonly string[];
  /** A filter the old record can't answer (files, needs): nothing deleted matches it. */
  unanswerable?: boolean;
}

/** Does a deleted record match the view's filter, judged from its old fields? */
export function deletedMatches(c: EntityChange, f: DeletedFilter): boolean {
  if (f.unanswerable) return false;
  if (f.from !== null || f.to !== null) {
    const y = deletedYear(c);
    if (y === null || (f.from !== null && y < f.from) || (f.to !== null && y > f.to)) return false;
  }
  if (f.people.length) {
    const ps = deletedPeople(c);
    if (!ps.some((p) => f.people.includes(p))) return false;
  }
  if (f.kinds?.length) {
    const k = before(c, '/source_type');
    if (!f.kinds.includes(typeof k === 'string' ? k : '')) return false;
  }
  if (f.places?.length) {
    const pl = before(c, '/place_ref');
    if (typeof pl !== 'string' || !f.places.includes(pl)) return false;
  }
  return true;
}

/** A deleted photo's front image (its attachment id), or null. */
export function deletedFront(c: EntityChange): string | null {
  const v = before(c, '/front');
  return v && typeof v === 'object' && typeof (v as { attachment_id?: unknown }).attachment_id === 'string' ? (v as { attachment_id: string }).attachment_id : null;
}
