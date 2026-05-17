import { describe, expect, it } from 'vitest';
import { RECIPROCAL_KIND, reciprocalKindOf } from './reciprocal.js';

describe('RECIPROCAL_KIND map', () => {
  it('round-trips every entry: reciprocalOf(reciprocalOf(k)) === k', () => {
    for (const k of Object.keys(RECIPROCAL_KIND)) {
      const r = reciprocalKindOf(k);
      expect(r).not.toBeNull();
      const rr = reciprocalKindOf(r!);
      expect(rr).toBe(k);
    }
  });

  it('returns null for unknown kinds', () => {
    expect(reciprocalKindOf('cousin')).toBeNull();
    expect(reciprocalKindOf('step-parent')).toBeNull();
    expect(reciprocalKindOf('')).toBeNull();
  });

  it('exposes exactly the 9 spec-defined relation kinds', () => {
    const keys = Object.keys(RECIPROCAL_KIND).sort();
    expect(keys).toEqual(
      [
        'child',
        'godchild',
        'godparent',
        'guardian',
        'parent',
        'partner',
        'sibling',
        'spouse',
        'ward',
      ].sort(),
    );
  });

  it('frozen — attempting to mutate throws in strict mode', () => {
    expect(Object.isFrozen(RECIPROCAL_KIND)).toBe(true);
  });
});
