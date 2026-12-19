import { describe, expect, it } from 'vitest';
import { parsePartialDate, validateDateValue } from './validate-date-value.js';

describe('Story 20.2 — validateDateValue', () => {
  it.each([
    [{ precision: 'exact', value: '1850-02-28', surety: 'high' }],
    [{ precision: 'exact', value: '1848-02-29', surety: 'high' }], // leap year
    [{ precision: 'exact', value: '2000-02-29', surety: 'high' }], // 400-year rule
    [{ precision: 'circa', value: '1850', surety: 'medium' }],
    [{ precision: 'circa', value: '1850-06', tolerance_years: 2, surety: 'low' }],
    [{ precision: 'before', value: '1850-12-31', surety: 'medium' }],
    [{ precision: 'after', value: '1850', surety: 'medium' }],
    [{ precision: 'between', from: '1850', to: '1851', surety: 'medium' }],
    [{ precision: 'between', from: '1850-05', to: '1850', surety: 'medium' }], // May 1850 … some time in 1850
    [{ precision: 'between', from: '1850-05-01', to: '1850-05-01', surety: 'medium' }],
    [{ precision: 'circa', value: '1850' }], // surety left to the schema
  ])('accepts %j', (v) => {
    expect(validateDateValue(v)).toBeNull();
  });

  it.each([
    [{ precision: 'exact', value: '1850-02-29', surety: 'high' }, /1850-02 has 28 days/],
    [{ precision: 'exact', value: '1900-02-29', surety: 'high' }, /1900-02 has 28 days/],
    [{ precision: 'exact', value: '1850-04-31', surety: 'high' }, /has 30 days/],
    [{ precision: 'exact', value: '1850-00-10', surety: 'high' }, /no month 00/],
    [{ precision: 'circa', value: '1850-13', surety: 'high' }, /no month 13/],
    [{ precision: 'before', value: '1850-12-32', surety: 'high' }, /not a real date/],
    [{ precision: 'exact', value: '1850', surety: 'high' }, /full YYYY-MM-DD/],
    [{ precision: 'exact', value: '15 May 1850', surety: 'high' }, /must be YYYY/],
    [{ precision: 'between', from: '1851', to: '1850-12', surety: 'high' }, /between\.from must be ≤ between\.to \('1851' is after '1850-12'\)/],
    [{ precision: 'between', from: '1850-13', to: '1851', surety: 'high' }, /date\.from/],
    [{ precision: 'circa', value: '1850', tolerance_years: 0, surety: 'high' }, /positive integer/],
    [{ precision: 'about', value: '1850' }, /unknown/],
    [{ value: '1850' }, /precision is required/],
    [{ precision: 'exact', value: '1850-01-01', surety: 'sure' }, /surety must be one of/],
    [{ precision: 'exact', value: '1850-01-01', from: '1850' }, /from is not allowed/],
    ['1850-01-01', /must be an object/],
  ])('rejects %j', (v, msg) => {
    expect(validateDateValue(v)).toMatch(msg);
  });

  it('prefixes messages with the given field path', () => {
    expect(validateDateValue({ precision: 'exact', value: '1850-02-30' }, 'names[2].from')).toMatch(
      /^names\[2\]\.from\.value '1850-02-30'/,
    );
  });

  it('parsePartialDate returns the parts', () => {
    expect(parsePartialDate('1850-06', 'x')).toEqual({ year: 1850, month: 6 });
  });
});
