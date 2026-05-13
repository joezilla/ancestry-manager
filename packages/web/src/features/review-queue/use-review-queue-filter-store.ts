import { create } from 'zustand';

/**
 * Story 7.3 — review-queue filter state.
 *
 * The store holds the five filter dimensions per AC2. URLSearchParams is the
 * canonical persistence layer (refresh / share-via-link); the store is the
 * in-memory mirror that components subscribe to with selectors. A separate
 * effect mirrors store → URL after each change.
 */

export type ReviewQueueStatus = 'proposed' | 'approved' | 'rejected';
export type ReviewQueueEntityType =
  | 'person'
  | 'source'
  | 'artifact'
  | 'place'
  | 'event'
  | 'any';
export type ReviewQueueSurety = 'negligible' | 'low' | 'medium' | 'high' | 'any';

export interface ReviewQueueFilter {
  status: ReviewQueueStatus[];
  batchId: string;
  proposedByAgent: string;
  entityType: ReviewQueueEntityType;
  surety: ReviewQueueSurety;
}

const STATUS_VALUES: ReadonlySet<string> = new Set(['proposed', 'approved', 'rejected']);
const ENTITY_TYPE_VALUES: ReadonlySet<string> = new Set([
  'person',
  'source',
  'artifact',
  'place',
  'event',
  'any',
]);
const SURETY_VALUES: ReadonlySet<string> = new Set([
  'negligible',
  'low',
  'medium',
  'high',
  'any',
]);

export const DEFAULT_FILTER: ReviewQueueFilter = {
  // AC1: default focus is the actionable triage queue (proposed only).
  status: ['proposed'],
  batchId: '',
  proposedByAgent: '',
  entityType: 'any',
  surety: 'any',
};

interface ReviewQueueFilterStore {
  filter: ReviewQueueFilter;
  setStatus: (status: ReviewQueueStatus[]) => void;
  setBatchId: (batchId: string) => void;
  setProposedByAgent: (proposedByAgent: string) => void;
  setEntityType: (entityType: ReviewQueueEntityType) => void;
  setSurety: (surety: ReviewQueueSurety) => void;
  reset: () => void;
  hydrateFromSearchParams: (params: URLSearchParams) => void;
}

export const useReviewQueueFilterStore = create<ReviewQueueFilterStore>((set) => ({
  filter: DEFAULT_FILTER,
  setStatus: (status) => set((s) => ({ filter: { ...s.filter, status } })),
  setBatchId: (batchId) => set((s) => ({ filter: { ...s.filter, batchId } })),
  setProposedByAgent: (proposedByAgent) =>
    set((s) => ({ filter: { ...s.filter, proposedByAgent } })),
  setEntityType: (entityType) => set((s) => ({ filter: { ...s.filter, entityType } })),
  setSurety: (surety) => set((s) => ({ filter: { ...s.filter, surety } })),
  reset: () => set({ filter: DEFAULT_FILTER }),
  hydrateFromSearchParams: (params) => {
    const filter: ReviewQueueFilter = { ...DEFAULT_FILTER };
    // status — comma-separated list of valid values.
    // Story 7.3 review patch P2: if the URL has a `status=` param that
    // produces zero valid values (empty string, all-bogus values), fall
    // back to the default rather than ending up with empty status — the
    // UI would otherwise show "no chips selected" but the server would
    // see `status: undefined` and return everything, a three-way drift.
    const statusRaw = params.get('status');
    if (statusRaw !== null) {
      const arr = statusRaw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => STATUS_VALUES.has(s));
      filter.status =
        arr.length > 0 ? (arr as ReviewQueueStatus[]) : DEFAULT_FILTER.status;
    }
    const batchId = params.get('batch_id');
    if (batchId !== null) filter.batchId = batchId;
    const proposedByAgent = params.get('proposed_by_agent');
    if (proposedByAgent !== null) filter.proposedByAgent = proposedByAgent;
    const entityType = params.get('entity_type');
    if (entityType !== null && ENTITY_TYPE_VALUES.has(entityType)) {
      filter.entityType = entityType as ReviewQueueEntityType;
    }
    const surety = params.get('surety');
    if (surety !== null && SURETY_VALUES.has(surety)) {
      filter.surety = surety as ReviewQueueSurety;
    }
    set({ filter });
  },
}));

/**
 * Story 7.3 — serialize the store back to a URLSearchParams object for
 * `setSearchParams` consumption. Omits empty / default values to keep URLs
 * clean (`?status=proposed` only shown when it diverges from default).
 *
 * Story 7.3 review patch P4: `page` is serialized as `?page=N` when N > 1
 * so share-via-link preserves pagination position. Caller passes the
 * current page; pagination state itself lives in `ReviewQueueView` local
 * state, not the store.
 */
export function serializeFilterToSearchParams(
  filter: ReviewQueueFilter,
  page = 1,
): URLSearchParams {
  const out = new URLSearchParams();
  // Status: write only if it's NOT the default ['proposed'].
  const isDefaultStatus =
    filter.status.length === DEFAULT_FILTER.status.length &&
    filter.status.every((s, i) => s === DEFAULT_FILTER.status[i]);
  if (!isDefaultStatus && filter.status.length > 0) {
    out.set('status', filter.status.join(','));
  }
  if (filter.batchId.length > 0) out.set('batch_id', filter.batchId);
  if (filter.proposedByAgent.length > 0) {
    out.set('proposed_by_agent', filter.proposedByAgent);
  }
  if (filter.entityType !== 'any') out.set('entity_type', filter.entityType);
  if (filter.surety !== 'any') out.set('surety', filter.surety);
  if (page > 1) out.set('page', String(page));
  return out;
}

/**
 * Story 7.3 review patch P4: parse the `?page=N` value from URL search params.
 * Returns 1 for missing / invalid values (negative, NaN, non-integer).
 */
export function parsePageFromSearchParams(params: URLSearchParams): number {
  const raw = params.get('page');
  if (raw === null) return 1;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return n;
}
