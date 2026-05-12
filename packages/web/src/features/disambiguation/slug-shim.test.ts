import { describe, expect, it } from 'vitest';
import { slugifyDisplayName } from './slug-shim';

/**
 * Story 5.3 — Parity tests for the web-side slug shim. Mirror every test
 * case from `packages/core/src/slug/index.test.ts`. If the two
 * implementations ever diverge, the disambiguation link in the SPA will
 * resolve to a different slug than the server's `/api/query?slug=...`
 * filter expects, and the chip count will silently misreport.
 */

describe('slugifyDisplayName (web shim — Story 5.3 parity)', () => {
  it('handles simple space-separated names', () => {
    expect(slugifyDisplayName('John Smith')).toBe('john-smith');
  });

  it('handles surname-first comma form', () => {
    expect(slugifyDisplayName('Reppot, Otto')).toBe('reppot-otto');
  });

  it('strips combining diacritics', () => {
    expect(slugifyDisplayName('Königsberg')).toBe('konigsberg');
    expect(slugifyDisplayName('Müller')).toBe('muller');
    expect(slugifyDisplayName('Łódź')).toBe('odz');
  });

  it('replaces apostrophes with separators', () => {
    expect(slugifyDisplayName("O'Brien")).toBe('o-brien');
  });

  it('preserves digits', () => {
    expect(slugifyDisplayName('ABC-123')).toBe('abc-123');
  });

  it('trims leading and trailing separators', () => {
    expect(slugifyDisplayName('  spaced  ')).toBe('spaced');
    expect(slugifyDisplayName('---hello---')).toBe('hello');
  });

  it('returns empty string for empty / non-alpha inputs', () => {
    expect(slugifyDisplayName('')).toBe('');
    expect(slugifyDisplayName('   ')).toBe('');
    expect(slugifyDisplayName('!!!')).toBe('');
  });

  it('returns empty string for non-string input', () => {
    // @ts-expect-error — exercising the type guard
    expect(slugifyDisplayName(undefined)).toBe('');
    // @ts-expect-error — exercising the type guard
    expect(slugifyDisplayName(null)).toBe('');
  });

  it('is idempotent', () => {
    const s = slugifyDisplayName('Reppot, Otto');
    expect(slugifyDisplayName(s)).toBe(s);
  });
});
