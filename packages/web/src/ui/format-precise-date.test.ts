import { describe, expect, it } from 'vitest';
import { formatPreciseDate } from './format-precise-date';
import type { DateValue } from '../features/person/types';

describe('formatPreciseDate (Story 5.2)', () => {
  it('returns empty string for null / undefined', () => {
    expect(formatPreciseDate(null)).toBe('');
    expect(formatPreciseDate(undefined)).toBe('');
  });

  it('renders exact dates as day, short month, year', () => {
    const dv: DateValue = { precision: 'exact', value: '1850-01-15', surety: 'high' };
    expect(formatPreciseDate(dv)).toBe('15 Jan 1850');
  });

  it('renders circa with tolerance (long form)', () => {
    const dv: DateValue = {
      precision: 'circa',
      value: '1850',
      tolerance_years: 5,
      surety: 'medium',
    };
    expect(formatPreciseDate(dv)).toBe('circa 1850 (±5y)');
  });

  it('renders circa with compact prefix', () => {
    const dv: DateValue = {
      precision: 'circa',
      value: '1850',
      tolerance_years: 5,
      surety: 'medium',
    };
    expect(formatPreciseDate(dv, { compact: true })).toBe('c. 1850 (±5y)');
  });

  it('renders circa without tolerance suffix when tolerance_years is undefined', () => {
    const dv: DateValue = { precision: 'circa', value: '1850', surety: 'medium' };
    expect(formatPreciseDate(dv)).toBe('circa 1850');
  });

  it('preserves tolerance_years: 0 (edge case from Story 3.1 review P11)', () => {
    const dv: DateValue = {
      precision: 'circa',
      value: '1850',
      tolerance_years: 0,
      surety: 'medium',
    };
    expect(formatPreciseDate(dv)).toBe('circa 1850 (±0y)');
  });

  it('renders before / after long-form', () => {
    expect(formatPreciseDate({ precision: 'before', value: '1857', surety: 'low' })).toBe(
      'before 1857',
    );
    expect(formatPreciseDate({ precision: 'after', value: '1850', surety: 'low' })).toBe(
      'after 1850',
    );
  });

  it('renders before / after compact', () => {
    expect(
      formatPreciseDate({ precision: 'before', value: '1857', surety: 'low' }, { compact: true }),
    ).toBe('bef. 1857');
    expect(
      formatPreciseDate({ precision: 'after', value: '1850', surety: 'low' }, { compact: true }),
    ).toBe('aft. 1850');
  });

  it('renders between with an en-dash separator', () => {
    expect(
      formatPreciseDate({
        precision: 'between',
        from: '1855',
        to: '1860',
        surety: 'medium',
      }),
    ).toBe('1855–1860');
  });
});
