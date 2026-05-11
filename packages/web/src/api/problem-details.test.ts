import { describe, expect, it } from 'vitest';
import { ERROR_TYPES, isProblemDetails } from './problem-details';

describe('isProblemDetails', () => {
  const valid = {
    type: ERROR_TYPES.not_found,
    title: 'Not found',
    status: 404,
    detail: 'Entity P-01HX… does not exist',
    instance: 'request:01HX5K3J9P0E2VKQ8M2NWNZA0X',
  };

  it('returns true for a structurally valid Problem-Details object', () => {
    expect(isProblemDetails(valid)).toBe(true);
  });

  it('returns true with RFC 9457 extension fields present', () => {
    expect(isProblemDetails({ ...valid, balance: 30, accounts: ['/a/1', '/a/2'] })).toBe(true);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['string primitive', 'oops'],
    ['number primitive', 42],
    ['boolean', true],
    ['array', [1, 2, 3]],
    ['empty object', {}],
  ])('returns false for non-object / wrong-shape input: %s', (_label, value) => {
    expect(isProblemDetails(value)).toBe(false);
  });

  it.each(['type', 'title', 'status', 'detail', 'instance'] as const)(
    'returns false when required field "%s" is missing',
    (field) => {
      const missing = { ...valid } as Record<string, unknown>;
      delete missing[field];
      expect(isProblemDetails(missing)).toBe(false);
    },
  );

  it.each([
    ['type as number', { ...valid, type: 404 }],
    ['title as number', { ...valid, title: 404 }],
    ['status as string', { ...valid, status: '404' }],
    ['detail as null', { ...valid, detail: null }],
    ['instance as number', { ...valid, instance: 12345 }],
  ])('returns false when required field has wrong type: %s', (_label, body) => {
    expect(isProblemDetails(body)).toBe(false);
  });
});
