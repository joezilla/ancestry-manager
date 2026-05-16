import { describe, expect, it } from 'vitest';
import {
  bucketConclusionsBy5Years,
  deriveSpan,
} from './life-arc-bucketing';
import type { Conclusion, DateValue } from './types';

const ex = (v: string): DateValue => ({ precision: 'exact', value: v, surety: 'medium' });
const between = (from: string, to: string): DateValue => ({
  precision: 'between',
  from,
  to,
  surety: 'medium',
});

function c(over: Partial<Conclusion> & Pick<Conclusion, 'id' | 'fact' | 'surety' | 'value'>): Conclusion {
  return over as Conclusion;
}

describe('bucketConclusionsBy5Years', () => {
  it('returns empty array when span is invalid', () => {
    expect(bucketConclusionsBy5Years([], { startYear: 1900, endYear: 1850 })).toEqual([]);
  });

  it('returns empty buckets when no conclusions are passed', () => {
    const buckets = bucketConclusionsBy5Years([], { startYear: 1900, endYear: 1910 });
    expect(buckets).toHaveLength(3); // 1900, 1905, 1910
    expect(buckets.every((b) => b.factCount === 0 && b.suretyAvg === 0)).toBe(true);
  });

  it('places one conclusion in the right bucket', () => {
    const buckets = bucketConclusionsBy5Years(
      [c({ id: 'a', fact: 'birth', surety: 'high', value: ex('1872-08-13') })],
      { startYear: 1870, endYear: 1880 },
    );
    expect(buckets[0]?.factCount).toBe(1);
    expect(buckets[0]?.suretyAvg).toBe(4); // 'high' = 4
    expect(buckets[1]?.factCount).toBe(0);
  });

  it('averages surety across multiple conclusions in same bucket', () => {
    const buckets = bucketConclusionsBy5Years(
      [
        c({ id: 'a', fact: 'birth', surety: 'high', value: ex('1872') }), // 4
        c({ id: 'b', fact: 'baptism', surety: 'medium', value: ex('1873') }), // 3
      ],
      { startYear: 1870, endYear: 1880 },
    );
    // both fall in the 1870 bucket; avg = (4 + 3) / 2 = 3.5
    expect(buckets[0]?.factCount).toBe(2);
    expect(buckets[0]?.suretyAvg).toBe(3.5);
  });

  it('handles GEDCOM-shape value objects ({date, place_ref})', () => {
    const buckets = bucketConclusionsBy5Years(
      [
        c({
          id: 'a',
          fact: 'birth',
          surety: 'medium',
          value: { date: '13 Aug 1872', place_ref: 'PL-X' } as unknown as Conclusion['value'],
        }),
      ],
      { startYear: 1870, endYear: 1880 },
    );
    expect(buckets[0]?.factCount).toBe(1);
  });

  it('places between-precision conclusions in the midpoint bucket', () => {
    const buckets = bucketConclusionsBy5Years(
      [c({ id: 'a', fact: 'residence', surety: 'medium', value: between('1900', '1910') })],
      { startYear: 1900, endYear: 1915 },
    );
    // Midpoint = 1905 → bucket [1905, 1910)
    expect(buckets[0]?.factCount).toBe(0);
    expect(buckets[1]?.factCount).toBe(1);
  });

  it('records conclusion ids per bucket', () => {
    const buckets = bucketConclusionsBy5Years(
      [
        c({ id: 'CO-1', fact: 'birth', surety: 'high', value: ex('1872') }),
        c({ id: 'CO-2', fact: 'death', surety: 'high', value: ex('1951') }),
      ],
      { startYear: 1870, endYear: 1955 },
    );
    // 1872 → bucket startYear=1870 (idx 0)
    // 1951 → bucket startYear=1950 (idx 16). The bucket at idx 17
    // (startYear=1955) is empty.
    expect(buckets[0]?.conclusionIds).toEqual(['CO-1']);
    const co2Bucket = buckets.find((b) => b.startYear === 1950);
    expect(co2Bucket?.conclusionIds).toEqual(['CO-2']);
  });

  it('counts sparse buckets correctly', () => {
    const buckets = bucketConclusionsBy5Years(
      [
        c({ id: 'a', fact: 'birth', surety: 'medium', value: ex('1872') }),
        c({ id: 'b', fact: 'death', surety: 'medium', value: ex('1951') }),
      ],
      { startYear: 1870, endYear: 1955 },
    );
    const empty = buckets.filter((b) => b.factCount === 0).length;
    // Years 1872 and 1951 → buckets at 1870 and 1950. Span 1870..1955
    // = 18 buckets total. 16 are sparse.
    expect(buckets.length).toBe(18);
    expect(empty).toBe(16);
  });
});

describe('deriveSpan', () => {
  it('returns null for fewer than 2 dated conclusions', () => {
    expect(deriveSpan([])).toBeNull();
    expect(deriveSpan([c({ id: 'a', fact: 'birth', surety: 'medium', value: ex('1872') })])).toBeNull();
  });

  it('returns min/max years across dated conclusions', () => {
    const span = deriveSpan([
      c({ id: 'a', fact: 'birth', surety: 'medium', value: ex('1872') }),
      c({ id: 'b', fact: 'residence', surety: 'medium', value: ex('1904') }),
      c({ id: 'c', fact: 'death', surety: 'medium', value: ex('1951') }),
    ]);
    expect(span).toEqual({ startYear: 1872, endYear: 1951 });
  });
});
