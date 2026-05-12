import { describe, expect, it } from 'vitest';
import { slugifyDisplayName } from './index.js';

describe('slugifyDisplayName (Story 5.3)', () => {
  it('handles simple space-separated names', () => {
    expect(slugifyDisplayName('John Smith')).toBe('john-smith');
  });

  it('handles surname-first comma form', () => {
    expect(slugifyDisplayName('Reppot, Otto')).toBe('reppot-otto');
  });

  it('strips combining diacritics (German umlaut)', () => {
    expect(slugifyDisplayName('Königsberg')).toBe('konigsberg');
  });

  it('strips combining diacritics (mixed letters)', () => {
    expect(slugifyDisplayName('Müller')).toBe('muller');
    // 'Ł' is precomposed Latin (no NFD decomposition to ASCII 'L'); it
    // becomes a separator. 'ó' and 'ź' decompose to their base letter +
    // a combining mark; the marks strip and the base letters stay. Final
    // sluggable letters: o, d, z. Leading/trailing separators trim.
    expect(slugifyDisplayName('Łódź')).toBe('odz');
  });

  it('replaces apostrophes with separators (collapsed)', () => {
    expect(slugifyDisplayName("O'Brien")).toBe('o-brien');
  });

  it('preserves digits', () => {
    expect(slugifyDisplayName('ABC-123')).toBe('abc-123');
  });

  it('trims leading and trailing whitespace / separators', () => {
    expect(slugifyDisplayName('  spaced  ')).toBe('spaced');
    expect(slugifyDisplayName('---hello---')).toBe('hello');
  });

  it('collapses runs of non-alphanumerics', () => {
    expect(slugifyDisplayName('a   b___c!!!d')).toBe('a-b-c-d');
  });

  it('returns empty string for empty input', () => {
    expect(slugifyDisplayName('')).toBe('');
    expect(slugifyDisplayName('   ')).toBe('');
    expect(slugifyDisplayName('!!!')).toBe('');
  });

  it('handles parens + suffix correctly', () => {
    expect(slugifyDisplayName('Müller (Sr.)')).toBe('muller-sr');
  });

  it('is idempotent — slugifying a slug yields the same slug', () => {
    const s = slugifyDisplayName('Reppot, Otto');
    expect(slugifyDisplayName(s)).toBe(s);
  });

  it('returns empty string for non-string input (defensive)', () => {
    // @ts-expect-error — exercising the type guard
    expect(slugifyDisplayName(undefined)).toBe('');
    // @ts-expect-error — exercising the type guard
    expect(slugifyDisplayName(null)).toBe('');
  });
});
