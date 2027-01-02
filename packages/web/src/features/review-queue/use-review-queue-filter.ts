import { useCallback, useEffect, useMemo } from 'react';
import { useUrlParams, type UrlValue } from '../../ui/useUrlState';
import {
  DEFAULT_FILTER,
  parseFilterFromSearchParams,
  parsePageFromSearchParams,
  serializeFilterToSearchParams,
  type ReviewQueueFilter,
} from './review-queue-filter';

/**
 * Story 35.13 — the review queue's filter and page, read from the URL and
 * written back to it (ui-rules §2.6: URL state only through useUrlState).
 * Filter tweaks and paging replace the history entry (they don't fill the
 * Back stack); Back and Forward across real navigations rewind the filter
 * because the URL is its only home. A filter change goes back to page 1.
 */
export interface ReviewQueueFilterState {
  filter: ReviewQueueFilter;
  page: number;
  setFilter: (patch: Partial<ReviewQueueFilter>) => void;
  setPage: (page: number) => void;
  reset: () => void;
}

/** The URL keys a filter patch writes (defaults are left out, for clean URLs). */
function urlPatch(patch: Partial<ReviewQueueFilter>): Record<string, UrlValue> {
  const out: Record<string, UrlValue> = { page: null };
  if (patch.status !== undefined) {
    const isDefault = patch.status.length === 0 || (patch.status.length === DEFAULT_FILTER.status.length && patch.status.every((s, i) => s === DEFAULT_FILTER.status[i]));
    out.status = isDefault ? null : patch.status.join(',');
  }
  if (patch.batchId !== undefined) out.batch_id = patch.batchId || null;
  if (patch.proposedByAgent !== undefined) out.proposed_by_agent = patch.proposedByAgent || null;
  if (patch.entityType !== undefined) out.entity_type = patch.entityType === 'any' ? null : patch.entityType;
  if (patch.surety !== undefined) out.surety = patch.surety === 'any' ? null : patch.surety;
  return out;
}

/** The URL keys this hook owns (anything else, e.g. `branch`, is left alone). */
const KEYS = ['status', 'batch_id', 'proposed_by_agent', 'entity_type', 'surety', 'page'] as const;
const FILTER_KEYS = KEYS.filter((k) => k !== 'page');

export function useReviewQueueFilter(): ReviewQueueFilterState {
  const { params, set } = useUrlParams();
  // Review 35.13 — keyed on the filter keys only, so paging or another parameter keeps the same filter object.
  const key = FILTER_KEYS.map((k) => `${k}=${params.get(k) ?? ''}`).join('&');
  const filter = useMemo(() => parseFilterFromSearchParams(params), [key]);
  const page = parsePageFromSearchParams(params);
  // Review 35.13 — as the old store did: values that parse to defaults (bogus, empty, page=1) leave the
  // URL once (replace), so a copied link carries what the screen shows.
  const normalized = serializeFilterToSearchParams(filter, page);
  const stray = KEYS.filter((k) => params.get(k) !== normalized.get(k));
  const strayKey = stray.join(',');
  useEffect(() => {
    if (stray.length === 0) return;
    set(Object.fromEntries(stray.map((k) => [k, normalized.get(k)])), 'replace');
  }, [strayKey, key, page]);
  // Patches apply to the URL as it is then, so two quick changes (a debounced text field and a chip) both land.
  const setFilter = useCallback((patch: Partial<ReviewQueueFilter>) => set(urlPatch(patch), 'replace'), [set]);
  const setPage = useCallback((p: number) => set({ page: p > 1 ? p : null }, 'replace'), [set]);
  const reset = useCallback(() => set(urlPatch(DEFAULT_FILTER), 'replace'), [set]);
  return { filter, page, setFilter, setPage, reset };
}
