import { describe, expect, it } from 'vitest';
import { formatDateText } from './format-date-text';
import { formatAnyDate, formatPreciseDate } from './format-precise-date';

describe('formatDateText', () => {
  it.each([
    ['1891-12-10', '10 Dec 1891'],
    ['1891-02', 'Feb 1891'],
    ['1891', '1891'],
    ['15 FEB 1981', '15 Feb 1981'],
    ['15 Feb 1981', '15 Feb 1981'],
    ['5 feb 1981', '5 Feb 1981'],
    ['05 FEB 1981', '5 Feb 1981'],
    ['FEB 1981', 'Feb 1981'],
    ['February 15, 1981', '15 Feb 1981'],
    ['10.03.1890', '10 Mar 1890'],
    ['12 Mai 1890', '12 May 1890'],
    ['3. Oktober 1901', '3 Oct 1901'],
    ['  15   FEB   1981 ', '15 Feb 1981'],
  ])('%s → %s', (input, expected) => {
    expect(formatDateText(input)).toBe(expected);
  });

  it('spells qualifiers one way', () => {
    for (const t of ['abt 1900', 'Abt 1900', 'Abt. 1900', 'ABT 1900', 'about 1900', 'ca. 1900']) {
      expect(formatDateText(t)).toBe('circa 1900');
      expect(formatDateText(t, { compact: true })).toBe('c. 1900');
    }
    expect(formatDateText('bef 3 MAR 1850')).toBe('before 3 Mar 1850');
    expect(formatDateText('BEF 3 MAR 1850', { compact: true })).toBe('bef. 3 Mar 1850');
    expect(formatDateText('aft 1850')).toBe('after 1850');
    expect(formatDateText('est 1850')).toBe('est. 1850');
    expect(formatDateText('CAL 1850')).toBe('cal. 1850');
  });

  it('shows ranges with an en dash', () => {
    expect(formatDateText('1890-1895')).toBe('1890–1895');
    expect(formatDateText('BET 1890 AND 1895')).toBe('1890–1895');
    expect(formatDateText('FROM 3 JUL 1943 TO APR 1944')).toBe('3 Jul 1943–Apr 1944');
    expect(formatDateText('Jul 1943 - Apr 1944')).toBe('Jul 1943–Apr 1944');
    expect(formatDateText('FROM 1890')).toBe('from 1890');
    expect(formatDateText('TO 1890')).toBe('until 1890');
  });

  it('leaves text it cannot read as written', () => {
    for (const t of ['summer 1938', '1890s', 'unknown', '32 Jan 1900', '1900-13-01', 'Foo 1900']) {
      expect(formatDateText(t)).toBe(t);
    }
    expect(formatDateText('')).toBe('');
    expect(formatDateText(null)).toBe('');
  });
});

describe('formatAnyDate', () => {
  it('reads every shape a record holds the same way', () => {
    expect(formatAnyDate({ precision: 'exact', value: '1891-12-10', surety: 'high' })).toBe('10 Dec 1891');
    expect(formatAnyDate({ date: '10 DEC 1891', place_ref: 'PL-x' })).toBe('10 Dec 1891');
    expect(formatAnyDate('10.12.1891')).toBe('10 Dec 1891');
    expect(formatAnyDate({ place_ref: 'PL-x' })).toBe('');
    expect(formatAnyDate(null)).toBe('');
  });

  it('formats the dates inside a DateValue', () => {
    expect(formatPreciseDate({ precision: 'circa', value: '1850-06', tolerance_years: 2, surety: 'low' })).toBe('circa Jun 1850 (±2y)');
    expect(formatPreciseDate({ precision: 'between', from: '1850-01-02', to: '1851', surety: 'low' })).toBe('2 Jan 1850–1851');
  });
});
