import { describe, expect, it } from 'vitest';
import { shortName } from './short-name';

describe('shortName', () => {
  it('uses the given name in capitals, else the first one', () => {
    expect(shortName('Brandt, KARL Otto Friedrich Wilhelm')).toBe('Karl Brandt');
    expect(shortName('Hoff, Anna MARIA')).toBe('Maria Hoff');
    expect(shortName('Muster, Karl Friedrich')).toBe('Karl Muster');
    expect(shortName('Muster, ANNA-MARIA Luise')).toBe('Anna-Maria Muster');
  });
  it('leaves out nicknames in parentheses or quotes', () => {
    expect(shortName('Brandt, Hans (Hänschen) Georg')).toBe('Hans Brandt');
    expect(shortName('Brandt, (Fritz) FRIEDRICH')).toBe('Friedrich Brandt');
    expect(shortName('Brandt, Elise "Lies"')).toBe('Elise Brandt');
  });
  it('copes with a missing surname or given name, and no comma', () => {
    expect(shortName(', KARL Otto')).toBe('Karl');
    expect(shortName('Brandt,')).toBe('Brandt');
    expect(shortName('Karl Brandt')).toBe('Karl Brandt');
    expect(shortName('BRANDT, Karl')).toBe('Karl Brandt');
    expect(shortName('')).toBe('');
  });
});
