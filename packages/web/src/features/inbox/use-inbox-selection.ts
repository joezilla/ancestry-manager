import { useCallback, useRef, useState } from 'react';

/**
 * Story 6.3 — selection state for the inbox bulk-tag UI.
 *
 * State: `Set<string>` of selected item ids. Plus a ref tracking the last
 * toggled id so shift-click range select can compute the contiguous run.
 *
 * Range semantics: caller passes the ordered list of currently-visible ids
 * (typically `sortedItems.map(i => i.id)`) into `toggleRange(toId, list)`.
 * The hook computes the indices of `toId` and the last-toggled id and ADDS
 * every id in the contiguous range [min, max] to the selection (it does not
 * toggle / deselect). Matches OS file-manager shift-click convention.
 * Deselection happens via single click on a row or "Clear selection".
 * P9 review patch: prior JSDoc described an older toggling behavior that
 * never matched the implementation.
 */

export interface InboxSelectionApi {
  selectedIds: Set<string>;
  isSelected: (id: string) => boolean;
  toggle: (id: string) => void;
  toggleRange: (toId: string, orderedIds: readonly string[]) => void;
  selectAllInView: (orderedIds: readonly string[]) => void;
  clear: () => void;
  /** Count helper for the bulk toolbar. */
  size: () => number;
}

export function useInboxSelection(): InboxSelectionApi {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const lastToggledRef = useRef<string | null>(null);

  const isSelected = useCallback((id: string): boolean => selected.has(id), [selected]);

  const toggle = useCallback((id: string): void => {
    lastToggledRef.current = id;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleRange = useCallback(
    (toId: string, orderedIds: readonly string[]): void => {
      // First click in the session — degenerate to a single toggle.
      if (lastToggledRef.current === null) {
        toggle(toId);
        return;
      }
      const fromId = lastToggledRef.current;
      const fromIdx = orderedIds.indexOf(fromId);
      const toIdx = orderedIds.indexOf(toId);
      if (fromIdx === -1 || toIdx === -1) {
        // Fallback — one of the endpoints isn't in the list. Treat as single.
        toggle(toId);
        return;
      }
      const lo = Math.min(fromIdx, toIdx);
      const hi = Math.max(fromIdx, toIdx);
      lastToggledRef.current = toId;
      // Per AC2: shift-range SELECTS the contiguous range (it doesn't toggle
      // / deselect). Matches OS file-manager convention. Deselection happens
      // via single click or "Clear selection".
      setSelected((prev) => {
        const next = new Set(prev);
        for (let i = lo; i <= hi; i += 1) {
          const id = orderedIds[i]!;
          next.add(id);
        }
        return next;
      });
    },
    [toggle],
  );

  const selectAllInView = useCallback((orderedIds: readonly string[]): void => {
    setSelected((prev) => {
      // If everything in view is already selected, treat as a toggle-off.
      const allSelected = orderedIds.every((id) => prev.has(id));
      const next = new Set(prev);
      if (allSelected) {
        for (const id of orderedIds) next.delete(id);
      } else {
        for (const id of orderedIds) next.add(id);
      }
      return next;
    });
  }, []);

  const clear = useCallback((): void => {
    lastToggledRef.current = null;
    setSelected(new Set());
  }, []);

  const size = useCallback((): number => selected.size, [selected]);

  return { selectedIds: selected, isSelected, toggle, toggleRange, selectAllInView, clear, size };
}
