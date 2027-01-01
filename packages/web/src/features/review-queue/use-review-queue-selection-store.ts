import { create } from 'zustand';
import { onUserReset } from '../../auth/session-store';

/**
 * Story 7.5 — ephemeral selection state for the review queue.
 *
 * The selection lives in memory only — unlike the filter store (Story 7.3),
 * it does NOT persist to URL. Selections build across pages within one
 * review-queue session and clear on navigation away or on explicit Clear.
 *
 * `selectAllFetched` is a one-bit flag set when the user used the
 * "Select all N matching filter" affordance (AC2). It lets the
 * `<BulkActionBar>` render the right caption ("N selected (all matching)").
 */

// Story 7.5 review-fix (P-WEB-2): hard ceiling on selection size.
// Matches the server's BULK_MAX_ITEMS ceiling (NFR7) so the client cannot
// build a selection that the server would reject as oversized.
export const MAX_SELECTION = 500;

export interface ReviewQueueSelectionStore {
  selectedIds: Set<string>;
  selectAllFetched: boolean;
  toggle: (id: string) => void;
  setMany: (ids: readonly string[], on: boolean) => void;
  clear: () => void;
  markSelectAllFetched: (fetched: boolean) => void;
}

export const useReviewQueueSelectionStore = create<ReviewQueueSelectionStore>((set) => ({
  selectedIds: new Set<string>(),
  selectAllFetched: false,
  toggle: (id) =>
    set((state) => {
      const next = new Set(state.selectedIds);
      if (next.has(id)) {
        next.delete(id);
      } else {
        // Story 7.5 review-fix (P-WEB-2): cap selection at MAX_SELECTION to
        // match the server's BULK_MAX_ITEMS ceiling. Refuse to add when at cap.
        if (next.size >= MAX_SELECTION) {
          // Review 35.9 — development only, and no staged-write id (privacy rule).
          if (import.meta.env.DEV) console.warn(`[review-queue] selection at MAX_SELECTION (${MAX_SELECTION}); not adding another`);
          return state;
        }
        next.add(id);
      }
      return { selectedIds: next, selectAllFetched: false };
    }),
  setMany: (ids, on) =>
    set((state) => {
      const next = new Set(state.selectedIds);
      if (on) {
        // Story 7.5 review-fix (P-WEB-2): take up to MAX_SELECTION - next.size
        // ids before stopping, matching the server's BULK_MAX_ITEMS ceiling.
        let remaining = MAX_SELECTION - next.size;
        for (const id of ids) {
          if (remaining <= 0) break;
          if (!next.has(id)) {
            next.add(id);
            remaining -= 1;
          }
        }
      } else {
        for (const id of ids) next.delete(id);
      }
      // Story 7.5 review-fix (P-WEB-3): ANY manual mutation invalidates the
      // "all matching" flag — it's only meaningful immediately after the
      // markSelectAllFetched(true) call from the AC2 affordance.
      return { selectedIds: next, selectAllFetched: false };
    }),
  clear: () => set({ selectedIds: new Set<string>(), selectAllFetched: false }),
  markSelectAllFetched: (fetched) => set({ selectAllFetched: fetched }),
}));

// ── Selector helpers ────────────────────────────────────────────────────

export function useSelectionCount(): number {
  return useReviewQueueSelectionStore((s) => s.selectedIds.size);
}

/**
 * True when every visible id is currently in the selection (used by the
 * table's tri-state header checkbox).
 */
export function useSelectionContainsAll(visibleIds: readonly string[]): boolean {
  return useReviewQueueSelectionStore((s) => {
    if (visibleIds.length === 0) return false;
    for (const id of visibleIds) {
      if (!s.selectedIds.has(id)) return false;
    }
    return true;
  });
}

// Story 27.7 review patch 7: the next user in this tab starts with no selection.
onUserReset(() => useReviewQueueSelectionStore.getState().clear());
