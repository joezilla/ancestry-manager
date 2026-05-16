import { describe, expect, it } from 'vitest';
import { extractYear } from './extract-year';
import type { DateValue } from './types';

const dv = (over: Partial<DateValue> & { precision: DateValue['precision'] }): DateValue => {
  const base = { surety: 'medium' as const };
  switch (over.precision) {
    case 'between':
      return { ...base, precision: 'between', from: '1855', to: '1860', ...(over as object) };
    default:
      return { ...base, precision: over.precision, value: '1857', ...(over as object) };
  }
};

describe('extractYear', () => {
  it('returns null for non-year strings', () => {
    expect(extractYear('not a year')).toBe(null);
  });

  it('extracts 4-digit year from bare-string prefix', () => {
    expect(extractYear('1857-03-15')).toBe('1857');
  });

  it('falls back to mid-string year match for prose ("Born 1857")', () => {
    expect(extractYear('Born 1857')).toBe('1857');
  });

  it('rejects 3-digit years', () => {
    expect(extractYear('850-01-01')).toBe(null);
  });

  it('rejects 5-digit prefix masquerading as a year', () => {
    expect(extractYear('18570-01-01')).toBe(null);
  });

  it('extracts from DateValue exact precision', () => {
    expect(extractYear(dv({ precision: 'exact', value: '1900-01-01' } as DateValue))).toBe('1900');
  });

  it.each(['circa', 'before', 'after'] as const)(
    'extracts from DateValue %s precision',
    (precision) => {
      expect(extractYear(dv({ precision, value: '1908' } as DateValue))).toBe('1908');
    },
  );

  it('extracts the earlier bound from between precision', () => {
    expect(extractYear(dv({ precision: 'between' } as DateValue))).toBe('1855');
  });

  it('returns null for null/undefined/object-without-precision values', () => {
    expect(extractYear(null as unknown as string)).toBe(null);
    expect(extractYear(undefined as unknown as string)).toBe(null);
    expect(extractYear({ not: 'a date-value' })).toBe(null);
  });
});
