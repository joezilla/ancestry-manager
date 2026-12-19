/**
 * Epic 18 — data hooks for the tree explorer.
 *
 *  useTreeGraph(ids)  the explorer's {people, unions, links} for the given
 *                     people plus one step out (POST /api/tree_neighborhood),
 *                     indexed for the model functions. Keeps showing the
 *                     previous graph while a wider one loads, so revealing
 *                     relatives never blanks the canvas.
 *  useSavedViews()    saved views from the data repo, plus create/update/delete.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  createSavedView,
  deleteSavedView,
  fetchFirstPerson,
  fetchTreeNeighborhood,
  listSavedViews,
  updateSavedView,
  type SavedViewDto,
  type ViewStateDto,
} from '../../api/tree';
import { buildIndex, type SavedView, type TreeIndex, type View } from './model';
import { readLineageAnchor } from '../person/use-lineage-path';

export const TREE_QUERY_KEYS = {
  neighborhood: (ids: string[]) => ['tree', 'neighborhood', ids] as const,
  savedViews: ['tree', 'saved-views'] as const,
  home: ['tree', 'home-person'] as const,
};

/**
 * The tree's central person, used when /tree opens with nobody selected:
 * the "you" anchor if this browser has one, otherwise the archive's first
 * person (the GEDCOM home person for an imported tree). `null` when the
 * archive has no people.
 */
export function useHomePerson(enabled: boolean): { homeId: string | null; isLoading: boolean } {
  const anchor = readLineageAnchor();
  const q = useQuery({
    queryKey: TREE_QUERY_KEYS.home,
    queryFn: async ({ signal }) => (await fetchFirstPerson({ signal })).data.rows[0]?.id ?? null,
    enabled: enabled && !anchor,
    staleTime: Infinity,
  });
  if (anchor) return { homeId: anchor, isLoading: false };
  return { homeId: q.data ?? null, isLoading: enabled && q.isLoading };
}

const EMPTY_INDEX = buildIndex([], [], []);

export interface TreeGraphState {
  ix: TreeIndex;
  /** People whose relatives are fully loaded: their handles can show counts. */
  complete: Set<string>;
  missing: Set<string>;
  isLoading: boolean;
  isFetching: boolean;
  error: unknown;
}

export function useTreeGraph(ids: Iterable<string>): TreeGraphState {
  const key = useMemo(() => [...new Set(ids)].sort(), [ids]);
  const q = useQuery({
    queryKey: TREE_QUERY_KEYS.neighborhood(key),
    queryFn: async ({ signal }) => (await fetchTreeNeighborhood(key, { signal })).data,
    enabled: key.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
  const ix = useMemo(() => (q.data ? buildIndex(q.data.people, q.data.unions, q.data.links) : EMPTY_INDEX), [q.data]);
  const complete = useMemo(() => new Set(q.data?.complete ?? []), [q.data]);
  const missing = useMemo(() => new Set(q.data?.missing ?? []), [q.data]);
  return { ix, complete, missing, isLoading: q.isLoading, isFetching: q.isFetching, error: q.error };
}

/* ---------- saved views ---------- */
export function fromDto(d: SavedViewDto): SavedView {
  return {
    id: d.id,
    name: d.name,
    savedAt: d.saved_at,
    view: {
      center: d.view.center,
      visible: d.view.visible,
      parentChoice: d.view.parent_choice,
      pinned: d.view.pinned,
      zoom: d.view.zoom,
      notes: d.notes,
    },
  };
}
export function toDto(v: View): ViewStateDto {
  return { center: v.center, visible: v.visible, parent_choice: v.parentChoice, pinned: v.pinned, zoom: v.zoom };
}

/** Structural equality of two views (key order independent). Drives the "Edited" tag. */
export function sameView(a: View, b: View): boolean {
  const sameRecord = (x: Record<string, unknown>, y: Record<string, unknown>) => {
    const kx = Object.keys(x), ky = Object.keys(y);
    return kx.length === ky.length && kx.every((k) => x[k] === y[k]);
  };
  return (
    a.center === b.center &&
    a.zoom === b.zoom &&
    a.notes === b.notes &&
    a.visible.length === b.visible.length &&
    a.visible.every((id, i) => id === b.visible[i]) &&
    sameRecord(a.parentChoice, b.parentChoice) &&
    sameRecord(a.pinned, b.pinned)
  );
}

export function useSavedViews() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: TREE_QUERY_KEYS.savedViews,
    queryFn: async ({ signal }) => (await listSavedViews({ signal })).data.rows.map(fromDto),
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: TREE_QUERY_KEYS.savedViews });
  const create = useMutation({
    mutationFn: async ({ name, view }: { name: string; view: View }) =>
      fromDto((await createSavedView({ name, view: toDto(view), notes: view.notes })).data.saved_view),
    onSuccess: invalidate,
  });
  const update = useMutation({
    mutationFn: async ({ id, view }: { id: string; view: View }) =>
      fromDto((await updateSavedView(id, { view: toDto(view), notes: view.notes })).data.saved_view),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await deleteSavedView(id)).data,
    onSuccess: invalidate,
  });
  return { views: q.data ?? [], isLoading: q.isLoading, error: q.error, create, update, remove };
}
