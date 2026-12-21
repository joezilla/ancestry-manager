import { describe, expect, it } from 'vitest';
import { computeAge, lifeStatus } from './compute-age';
import type { DateValue } from './types';

const ex = (v: string): DateValue => ({ precision: 'exact', value: v, surety: 'medium' });
const circa = (v: string): DateValue => ({ precision: 'circa', value: v, surety: 'medium' });

describe('computeAge', () => {
  it('returns null for null born', () => {
    expect(computeAge(null, ex('1972-11-08'))).toBeNull();
  });

  it('returns full age when died month is AFTER born month', () => {
    expect(computeAge(ex('1894-03-14'), ex('1972-11-08'))).toBe(78);
  });

  it('subtracts a year when died month is BEFORE born month (P2 fix)', () => {
    // Born 1894-12-15, died 1972-03-08 → actual age at death is 77
    expect(computeAge(ex('1894-12-15'), ex('1972-03-08'))).toBe(77);
  });

  it('subtracts a year when died is on the day BEFORE the birthday', () => {
    expect(computeAge(ex('1894-03-14'), ex('1972-03-13'))).toBe(77);
  });

  it('returns full age when died is on the birthday itself', () => {
    expect(computeAge(ex('1894-03-14'), ex('1972-03-14'))).toBe(78);
  });

  it('falls back to year-only arithmetic when month is missing', () => {
    expect(computeAge(circa('1894'), circa('1972'))).toBe(78);
  });

  it('uses today as reference when died is null (living person)', () => {
    const tenYearsAgo = new Date().getFullYear() - 10;
    expect(computeAge(ex(`${tenYearsAgo}-01-01`), null)).toBe(10);
  });

  it('clamps negative ages (transposed born/died) to null', () => {
    expect(computeAge(ex('1972-01-01'), ex('1894-01-01'))).toBeNull();
  });

  it('rejects ages ≥ 150 (data error)', () => {
    expect(computeAge(ex('1700-01-01'), ex('1900-01-01'))).toBeNull();
  });

  it('returns null on unparseable input (NaN avoidance)', () => {
    expect(computeAge(ex('not-a-date'), ex('1900-01-01'))).toBeNull();
  });
});

describe('lifeStatus', () => {
  const dv = (value: string) => ({ precision: 'exact', value, surety: 'high' }) as never;
  it('living with a plausible age when there is no death record', () => {
    expect(lifeStatus({ bornDV: dv('1990-01-01'), diedDV: null, hasDeathRecord: false })).toMatchObject({ kind: 'living' });
  });
  it('died when there is a death record, even without a date', () => {
    expect(lifeStatus({ bornDV: dv('1990-01-01'), diedDV: null, hasDeathRecord: true })).toEqual({ kind: 'died', age: null });
  });
  it('unknown when too old to be alive or marked not living', () => {
    expect(lifeStatus({ bornDV: dv('1817-10-18'), diedDV: null, hasDeathRecord: false })).toEqual({ kind: 'unknown' });
    expect(lifeStatus({ bornDV: dv('1990-01-01'), diedDV: null, hasDeathRecord: false, living: false })).toEqual({ kind: 'unknown' });
  });
});
