/**
 * Story 7.3 — review-queue filter: the five filter dimensions per AC2.
 * Story 35.13 — the URL is the only state (`useReviewQueueFilter`); these are
 * the pure parse and serialize functions.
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

/**
 * Story 35.13 — the filter as the URL says (the URL is the only state: Back
 * and Forward rewind it, a link shares it). Bogus values fall back to the
 * defaults; a `?status=` with no valid value is the default status (P2).
 */
export function parseFilterFromSearchParams(params: URLSearchParams): ReviewQueueFilter {
  const filter: ReviewQueueFilter = { ...DEFAULT_FILTER };
  const statusRaw = params.get('status');
  if (statusRaw !== null) {
    const arr = statusRaw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => STATUS_VALUES.has(s));
    filter.status = arr.length > 0 ? (arr as ReviewQueueStatus[]) : DEFAULT_FILTER.status;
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
  return filter;
}

/**
 * Story 7.3 — serialize the filter to a URLSearchParams object for
 * `setSearchParams` consumption. Omits empty / default values to keep URLs
 * clean (`?status=proposed` only shown when it diverges from default).
 *
 * Story 7.3 review patch P4: `page` is serialized as `?page=N` when N > 1
 * so share-via-link preserves pagination position. Caller passes the
 * current page (Story 35.13: the page lives in the URL too).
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
