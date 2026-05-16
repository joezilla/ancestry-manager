import { describe, expect, it } from 'vitest';
import {
  BORN_FACTS,
  DIED_FACTS,
  MARRIAGE_FACTS,
  distinctSourceIds,
  markerTone,
  pickPreferred,
  pickPreferredAcrossFacts,
} from './conclusion-helpers';
import type { Conclusion } from './types';

function c(over: Partial<Conclusion> & Pick<Conclusion, 'id' | 'fact' | 'surety'>): Conclusion {
  return { value: 'x', ...over } as Conclusion;
}

describe('distinctSourceIds', () => {
  it('returns empty set for undefined or no refs', () => {
    expect(distinctSourceIds(undefined).size).toBe(0);
    expect(distinctSourceIds([]).size).toBe(0);
  });

  it('extracts source ids from S-…#EV-… composites', () => {
    const set = distinctSourceIds([
      { evidence_refs: ['S-A#EV-1', 'S-A#EV-2'] },
      { evidence_refs: ['S-B#EV-3'] },
    ]);
    expect(Array.from(set).sort()).toEqual(['S-A', 'S-B']);
  });

  it('skips malformed refs', () => {
    expect(distinctSourceIds([{ evidence_refs: ['', '#abc', 'S-C#EV-x'] }]).size).toBe(1);
  });
});

describe('fact-name constants', () => {
  it('BORN_FACTS includes born and birth', () => {
    expect(BORN_FACTS).toEqual(['born', 'birth']);
  });
  it('DIED_FACTS includes died and death', () => {
    expect(DIED_FACTS).toEqual(['died', 'death']);
  });
  it('MARRIAGE_FACTS includes married and marriage', () => {
    expect(MARRIAGE_FACTS).toEqual(['married', 'marriage']);
  });
});

describe('pickPreferred', () => {
  it('returns undefined when no matching conclusion', () => {
    expect(pickPreferred([c({ id: 'a', fact: 'name', surety: 'medium' })], 'born')).toBeUndefined();
  });

  it('honors explicit preferred:true', () => {
    const matches = [
      c({ id: 'a', fact: 'born', surety: 'high', preferred: false }),
      c({ id: 'b', fact: 'born', surety: 'low', preferred: true }),
    ];
    expect(pickPreferred(matches, 'born')?.id).toBe('b');
  });

  it('sorts by surety desc when no explicit preferred', () => {
    const matches = [
      c({ id: 'a', fact: 'born', surety: 'low' }),
      c({ id: 'b', fact: 'born', surety: 'high' }),
      c({ id: 'c', fact: 'born', surety: 'medium' }),
    ];
    expect(pickPreferred(matches, 'born')?.id).toBe('b');
  });

  it('breaks surety ties by id ascending', () => {
    const matches = [
      c({ id: 'z', fact: 'born', surety: 'high' }),
      c({ id: 'a', fact: 'born', surety: 'high' }),
    ];
    expect(pickPreferred(matches, 'born')?.id).toBe('a');
  });
});

describe('pickPreferredAcrossFacts', () => {
  it('returns the first match across alias list', () => {
    const matches = [c({ id: 'a', fact: 'birth', surety: 'medium' })];
    expect(pickPreferredAcrossFacts(matches, BORN_FACTS)?.fact).toBe('birth');
  });

  it('actually iterates past the first alias when only the second matches (Story 12.2 P9 review)', () => {
    const matches = [c({ id: 'a', fact: 'born', surety: 'medium' })];
    // Candidates reversed so 'birth' is tried first (misses), then 'born' (hits).
    expect(pickPreferredAcrossFacts(matches, ['birth', 'born'])?.fact).toBe('born');
  });

  it('returns undefined when no alias matches', () => {
    const matches = [c({ id: 'a', fact: 'occupation', surety: 'medium' })];
    expect(pickPreferredAcrossFacts(matches, BORN_FACTS)).toBeUndefined();
  });
});

describe('markerTone', () => {
  it.each([
    ['birth', 'birth'],
    ['born', 'birth'],
    ['baptism', 'birth'],
    ['baptized', 'birth'],
    ['death', 'death'],
    ['died', 'death'],
    ['buried', 'death'],
    ['marriage', 'marriage'],
    ['married', 'marriage'],
    ['divorce', 'marriage'],
    ['emigration', 'move'],
    ['immigration', 'move'],
    ['residence', 'residence'],
    ['address', 'residence'],
    ['occupation', 'other'],
    ['anything-else', 'other'],
  ])('maps %s → %s', (fact, tone) => {
    expect(markerTone(fact)).toBe(tone);
  });

  it('is case-insensitive', () => {
    expect(markerTone('BIRTH')).toBe('birth');
    expect(markerTone('Death')).toBe('death');
  });
});
