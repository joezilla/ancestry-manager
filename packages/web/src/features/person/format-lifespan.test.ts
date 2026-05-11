import { describe, expect, it } from 'vitest';
import { formatLifespan } from './format-lifespan';
import type { Conclusion, DateValue } from './types';

function c(fact: string, value: Conclusion['value'], preferred = false): Conclusion {
  return {
    id: `CO-${fact.toUpperCase()}00000000000000000000000A`.slice(0, 29),
    fact,
    value,
    surety: 'medium',
    preferred,
  };
}

const exact = (date: string): DateValue => ({ precision: 'exact', value: date, surety: 'medium' });
const circa = (date: string): DateValue => ({ precision: 'circa', value: date, surety: 'medium' });
const before = (date: string): DateValue => ({ precision: 'before', value: date, surety: 'medium' });
const after = (date: string): DateValue => ({ precision: 'after', value: date, surety: 'medium' });
const between = (from: string, to: string): DateValue => ({
  precision: 'between',
  from,
  to,
  surety: 'medium',
});

describe('formatLifespan', () => {
  it('returns empty string for undefined or empty conclusions', () => {
    expect(formatLifespan(undefined)).toBe('');
    expect(formatLifespan([])).toBe('');
  });

  it('returns empty when neither born nor died is recorded', () => {
    expect(formatLifespan([c('occupation', 'farmer')])).toBe('');
  });

  it('formats both born + died with YYYY–YYYY', () => {
    expect(formatLifespan([c('born', exact('1857-03-15')), c('died', exact('1908-11-02'))])).toBe(
      '(1857–1908)',
    );
  });

  it('handles born-only (lifespan open on the right)', () => {
    expect(formatLifespan([c('born', exact('1900-01-01'))])).toBe('(1900– )');
  });

  it('handles died-only (lifespan open on the left)', () => {
    expect(formatLifespan([c('died', exact('1950-01-01'))])).toBe('( –1950)');
  });

  it('prefers the conclusion with preferred=true when multiple exist for the same fact', () => {
    const conclusions = [
      c('born', exact('1850-01-01')),
      c('born', exact('1857-03-15'), true),
      c('died', exact('1908-11-02')),
    ];
    expect(formatLifespan(conclusions)).toBe('(1857–1908)');
  });

  it('falls back to the first occurrence when no preferred is set', () => {
    const conclusions = [
      c('born', exact('1857-03-15')),
      c('born', exact('1860-01-01')),
      c('died', exact('1908-11-02')),
    ];
    expect(formatLifespan(conclusions)).toBe('(1857–1908)');
  });

  it.each([
    ['circa', circa('1857')],
    ['before', before('1860')],
    ['after', after('1855')],
  ])('handles DateValue precision: %s', (_label, dv) => {
    const result = formatLifespan([c('born', dv)]);
    expect(result).toMatch(/^\(\d{4}– \)$/);
  });

  it('uses the from-year for "between" DateValue precision', () => {
    expect(formatLifespan([c('born', between('1855', '1860'))])).toBe('(1855– )');
  });

  it('extracts the year from a bare-string value when no DateValue is present', () => {
    expect(formatLifespan([c('born', '1857-03-15'), c('died', '1908')])).toBe('(1857–1908)');
  });

  it('returns empty when the DateValue contains a non-conformant string (does NOT print garbage like "abc–")', () => {
    expect(formatLifespan([c('born', { precision: 'exact', value: 'abc-EF-GH', surety: 'low' })])).toBe('');
    expect(formatLifespan([c('born', { precision: 'circa', value: '', surety: 'low' })])).toBe('');
  });

  it('rejects 3-digit years (year < 1000 not supported in this format)', () => {
    expect(formatLifespan([c('born', { precision: 'exact', value: '850-01-01', surety: 'medium' })])).toBe('');
  });

  it('rejects values where the leading 4 characters are not all digits', () => {
    // The previous slice(0,4) bug would return "ab12" here — now returns empty.
    expect(formatLifespan([c('born', { precision: 'exact', value: 'ab12-CD-EF', surety: 'medium' })])).toBe('');
  });

  it('extracts year from prose-style bare strings like "Born 1857"', () => {
    expect(formatLifespan([c('born', 'Born 1857')])).toBe('(1857– )');
  });
});
