import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTER,
  parsePageFromSearchParams,
  serializeFilterToSearchParams,
  useReviewQueueFilterStore,
} from './use-review-queue-filter-store';

/**
 * Story 7.3 — review-queue filter store unit tests.
 */

describe('useReviewQueueFilterStore', () => {
  beforeEach(() => {
    // Reset the singleton store before each test.
    useReviewQueueFilterStore.getState().reset();
  });

  it('default state has status=[proposed], all others empty / any', () => {
    expect(useReviewQueueFilterStore.getState().filter).toEqual(DEFAULT_FILTER);
  });

  it('setStatus replaces the status array', () => {
    useReviewQueueFilterStore.getState().setStatus(['approved', 'rejected']);
    expect(useReviewQueueFilterStore.getState().filter.status).toEqual([
      'approved',
      'rejected',
    ]);
  });

  it('setBatchId / setProposedByAgent / setEntityType / setSurety update their respective fields', () => {
    const s = useReviewQueueFilterStore.getState();
    s.setBatchId('01HX73BATCH00000000000000A');
    s.setProposedByAgent('claude');
    s.setEntityType('source');
    s.setSurety('medium');
    const filter = useReviewQueueFilterStore.getState().filter;
    expect(filter.batchId).toBe('01HX73BATCH00000000000000A');
    expect(filter.proposedByAgent).toBe('claude');
    expect(filter.entityType).toBe('source');
    expect(filter.surety).toBe('medium');
  });

  it('reset() restores defaults', () => {
    const s = useReviewQueueFilterStore.getState();
    s.setStatus(['approved']);
    s.setBatchId('test');
    s.reset();
    expect(useReviewQueueFilterStore.getState().filter).toEqual(DEFAULT_FILTER);
  });

  it('hydrateFromSearchParams reads valid values and ignores bogus ones', () => {
    const params = new URLSearchParams(
      'status=approved,rejected&batch_id=01HX73BATCH00000000000000B&entity_type=source&surety=high&proposed_by_agent=claude-sonnet',
    );
    useReviewQueueFilterStore.getState().hydrateFromSearchParams(params);
    const filter = useReviewQueueFilterStore.getState().filter;
    expect(filter.status).toEqual(['approved', 'rejected']);
    expect(filter.batchId).toBe('01HX73BATCH00000000000000B');
    expect(filter.entityType).toBe('source');
    expect(filter.surety).toBe('high');
    expect(filter.proposedByAgent).toBe('claude-sonnet');
  });

  it('hydrateFromSearchParams ignores invalid enum values', () => {
    const params = new URLSearchParams('entity_type=banana&surety=certain');
    useReviewQueueFilterStore.getState().hydrateFromSearchParams(params);
    const filter = useReviewQueueFilterStore.getState().filter;
    // Falls back to defaults for invalid values.
    expect(filter.entityType).toBe('any');
    // 'certain' is intentionally not in the SPA enum (FR44).
    expect(filter.surety).toBe('any');
  });

  it('hydrateFromSearchParams filters out invalid status values', () => {
    const params = new URLSearchParams('status=proposed,nonsense,approved');
    useReviewQueueFilterStore.getState().hydrateFromSearchParams(params);
    expect(useReviewQueueFilterStore.getState().filter.status).toEqual([
      'proposed',
      'approved',
    ]);
  });

  it('hydrateFromSearchParams falls back to DEFAULT status when ?status= has no valid values (P2)', () => {
    // Empty string after `?status=` and an all-bogus value both collapse to
    // zero valid entries; the store must restore the default rather than
    // leaving the UI in an ambiguous empty-array state.
    const empty = new URLSearchParams('status=');
    useReviewQueueFilterStore.getState().hydrateFromSearchParams(empty);
    expect(useReviewQueueFilterStore.getState().filter.status).toEqual(DEFAULT_FILTER.status);

    useReviewQueueFilterStore.getState().reset();

    const bogus = new URLSearchParams('status=banana,fig');
    useReviewQueueFilterStore.getState().hydrateFromSearchParams(bogus);
    expect(useReviewQueueFilterStore.getState().filter.status).toEqual(DEFAULT_FILTER.status);
  });
});

describe('serializeFilterToSearchParams', () => {
  it('omits default status (proposed-only) for clean URLs', () => {
    const params = serializeFilterToSearchParams(DEFAULT_FILTER);
    expect(params.get('status')).toBeNull();
  });

  it('writes status when it diverges from default', () => {
    const params = serializeFilterToSearchParams({
      ...DEFAULT_FILTER,
      status: ['approved'],
    });
    expect(params.get('status')).toBe('approved');
  });

  it('omits empty / any-valued fields', () => {
    const params = serializeFilterToSearchParams(DEFAULT_FILTER);
    expect(params.get('batch_id')).toBeNull();
    expect(params.get('proposed_by_agent')).toBeNull();
    expect(params.get('entity_type')).toBeNull();
    expect(params.get('surety')).toBeNull();
  });

  it('writes all non-default fields with snake_case keys', () => {
    const params = serializeFilterToSearchParams({
      status: ['approved', 'rejected'],
      batchId: '01HX73BATCH00000000000000C',
      proposedByAgent: 'gpt-4',
      entityType: 'source',
      surety: 'high',
    });
    expect(params.get('status')).toBe('approved,rejected');
    expect(params.get('batch_id')).toBe('01HX73BATCH00000000000000C');
    expect(params.get('proposed_by_agent')).toBe('gpt-4');
    expect(params.get('entity_type')).toBe('source');
    expect(params.get('surety')).toBe('high');
  });

  it('round-trips through hydrate', () => {
    const original = {
      status: ['approved' as const],
      batchId: '01HX73BATCH00000000000000D',
      proposedByAgent: 'claude',
      entityType: 'source' as const,
      surety: 'medium' as const,
    };
    const params = serializeFilterToSearchParams(original);
    useReviewQueueFilterStore.getState().hydrateFromSearchParams(params);
    expect(useReviewQueueFilterStore.getState().filter).toEqual(original);
  });

  it('serializes page=N when >1 and omits when 1 (P4)', () => {
    expect(serializeFilterToSearchParams(DEFAULT_FILTER, 1).get('page')).toBeNull();
    expect(serializeFilterToSearchParams(DEFAULT_FILTER, 1).toString()).toBe('');
    expect(serializeFilterToSearchParams(DEFAULT_FILTER, 5).get('page')).toBe('5');
  });
});

describe('parsePageFromSearchParams (P4)', () => {
  it('returns 1 when no page param', () => {
    expect(parsePageFromSearchParams(new URLSearchParams(''))).toBe(1);
  });
  it('parses valid integer page values', () => {
    expect(parsePageFromSearchParams(new URLSearchParams('page=7'))).toBe(7);
  });
  it('returns 1 for non-numeric, negative, or zero values', () => {
    expect(parsePageFromSearchParams(new URLSearchParams('page=abc'))).toBe(1);
    expect(parsePageFromSearchParams(new URLSearchParams('page=-3'))).toBe(1);
    expect(parsePageFromSearchParams(new URLSearchParams('page=0'))).toBe(1);
  });
});
