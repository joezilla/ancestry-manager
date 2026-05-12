import { describe, expect, it } from 'vitest';
import { validatePreciseDate } from './validate-precise-date';
import type { DateValue } from '../features/person/types';

describe('validatePreciseDate (Story 5.2)', () => {
  it('returns an error for null / undefined when treated as required', () => {
    expect(validatePreciseDate(null)).toMatch(/required/i);
    expect(validatePreciseDate(undefined)).toMatch(/required/i);
  });

  // ── Exact ──────────────────────────────────────────────────────────
  it('accepts an ISO YYYY-MM-DD exact date', () => {
    const dv: DateValue = { precision: 'exact', value: '1850-01-15', surety: 'high' };
    expect(validatePreciseDate(dv)).toBeNull();
  });

  it('rejects a year-only exact date (schema requires YYYY-MM-DD)', () => {
    const dv: DateValue = { precision: 'exact', value: '1850', surety: 'high' };
    expect(validatePreciseDate(dv)).toMatch(/exact.*YYYY-MM-DD/i);
  });

  // ── Circa ──────────────────────────────────────────────────────────
  it('accepts a YYYY-only circa value', () => {
    const dv: DateValue = { precision: 'circa', value: '1850', surety: 'medium' };
    expect(validatePreciseDate(dv)).toBeNull();
  });

  it('accepts YYYY-MM and YYYY-MM-DD circa values', () => {
    expect(
      validatePreciseDate({ precision: 'circa', value: '1850-06', surety: 'medium' }),
    ).toBeNull();
    expect(
      validatePreciseDate({ precision: 'circa', value: '1850-06-15', surety: 'medium' }),
    ).toBeNull();
  });

  it('rejects a non-year circa value', () => {
    expect(
      validatePreciseDate({ precision: 'circa', value: 'maybe-1850', surety: 'medium' }),
    ).toMatch(/circa year/i);
  });

  it('rejects negative or zero tolerance_years', () => {
    expect(
      validatePreciseDate({
        precision: 'circa',
        value: '1850',
        tolerance_years: 0,
        surety: 'medium',
      }),
    ).toMatch(/positive integer/i);
    expect(
      validatePreciseDate({
        precision: 'circa',
        value: '1850',
        tolerance_years: -1,
        surety: 'medium',
      }),
    ).toMatch(/positive integer/i);
  });

  it('rejects non-integer tolerance_years', () => {
    expect(
      validatePreciseDate({
        precision: 'circa',
        value: '1850',
        tolerance_years: 2.5,
        surety: 'medium',
      }),
    ).toMatch(/integer/i);
  });

  // ── Before / After ────────────────────────────────────────────────
  it('accepts year-only before/after', () => {
    expect(
      validatePreciseDate({ precision: 'before', value: '1857', surety: 'low' }),
    ).toBeNull();
    expect(
      validatePreciseDate({ precision: 'after', value: '1850', surety: 'low' }),
    ).toBeNull();
  });

  it('rejects garbage before/after values', () => {
    expect(
      validatePreciseDate({ precision: 'before', value: 'soon', surety: 'low' }),
    ).toMatch(/YYYY/);
  });

  // ── Between ───────────────────────────────────────────────────────
  it('accepts a normal between range', () => {
    expect(
      validatePreciseDate({
        precision: 'between',
        from: '1855',
        to: '1860',
        surety: 'medium',
      }),
    ).toBeNull();
  });

  it('rejects between when from > to (year-only)', () => {
    expect(
      validatePreciseDate({
        precision: 'between',
        from: '1860',
        to: '1855',
        surety: 'medium',
      }),
    ).toMatch(/from must be ≤/);
  });

  it('accepts between when from == to (single-year range)', () => {
    expect(
      validatePreciseDate({
        precision: 'between',
        from: '1855',
        to: '1855',
        surety: 'medium',
      }),
    ).toBeNull();
  });

  it('rejects between with malformed endpoints', () => {
    expect(
      validatePreciseDate({
        precision: 'between',
        from: 'sometime',
        to: '1860',
        surety: 'medium',
      }),
    ).toMatch(/from must be YYYY/);
  });
});
