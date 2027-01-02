import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTER,
  parsePageFromSearchParams,
  parseFilterFromSearchParams,
  serializeFilterToSearchParams,
} from './review-queue-filter';

/**
 * Story 7.3 — review-queue filter unit tests (Story 35.13: parse and serialize only).
 */

describe('parseFilterFromSearchParams (Story 35.13: the URL is the state)', () => {
  it('no params: the default filter', () => {
    expect(parseFilterFromSearchParams(new URLSearchParams())).toEqual(DEFAULT_FILTER);
  });

  it('reads valid values', () => {
    const filter = parseFilterFromSearchParams(
      new URLSearchParams('status=approved,rejected&batch_id=01HX73BATCH00000000000000B&entity_type=source&surety=high&proposed_by_agent=claude-sonnet'),
    );
    expect(filter.status).toEqual(['approved', 'rejected']);
    expect(filter.batchId).toBe('01HX73BATCH00000000000000B');
    expect(filter.entityType).toBe('source');
    expect(filter.surety).toBe('high');
    expect(filter.proposedByAgent).toBe('claude-sonnet');
  });

  it('ignores invalid enum values', () => {
    const filter = parseFilterFromSearchParams(new URLSearchParams('entity_type=banana&surety=certain'));
    expect(filter.entityType).toBe('any');
    // 'certain' is intentionally not in the SPA enum (FR44).
    expect(filter.surety).toBe('any');
  });

  it('filters out invalid status values', () => {
    expect(parseFilterFromSearchParams(new URLSearchParams('status=proposed,nonsense,approved')).status).toEqual(['proposed', 'approved']);
  });

  it('falls back to DEFAULT status when ?status= has no valid values (P2)', () => {
    expect(parseFilterFromSearchParams(new URLSearchParams('status=')).status).toEqual(DEFAULT_FILTER.status);
    expect(parseFilterFromSearchParams(new URLSearchParams('status=banana,fig')).status).toEqual(DEFAULT_FILTER.status);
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

  it('round-trips through parse', () => {
    const original = {
      status: ['approved' as const],
      batchId: '01HX73BATCH00000000000000D',
      proposedByAgent: 'claude',
      entityType: 'source' as const,
      surety: 'medium' as const,
    };
    const params = serializeFilterToSearchParams(original);
    expect(parseFilterFromSearchParams(params)).toEqual(original);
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
