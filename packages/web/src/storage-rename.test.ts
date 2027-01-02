import { beforeEach, describe, expect, it } from 'vitest';
import { carryOverRenamedKeys, RENAMED_STORAGE_KEYS } from './storage-rename';

describe('preferences saved under the old names', () => {
  beforeEach(() => window.localStorage.clear());

  it('move to the new keys once, and the old keys are removed', () => {
    window.localStorage.setItem('rootline.colorMode', 'dark');
    window.localStorage.setItem('rootline.tree.savedViewsHidden', '1');
    window.localStorage.setItem('ancestry-manager:lineage-anchor', 'P-01TESTANCHOR');
    carryOverRenamedKeys(window.localStorage);
    expect(window.localStorage.getItem('otlet.colorMode')).toBe('dark');
    expect(window.localStorage.getItem('otlet.tree.savedViewsHidden')).toBe('1');
    expect(window.localStorage.getItem('otlet:lineage-anchor')).toBe('P-01TESTANCHOR');
    for (const [from] of RENAMED_STORAGE_KEYS) expect(window.localStorage.getItem(from)).toBeNull();
  });

  it('never overwrite a value already saved under the new key', () => {
    window.localStorage.setItem('otlet.colorMode', 'light');
    window.localStorage.setItem('rootline.colorMode', 'dark');
    carryOverRenamedKeys(window.localStorage);
    expect(window.localStorage.getItem('otlet.colorMode')).toBe('light');
    expect(window.localStorage.getItem('rootline.colorMode')).toBeNull();
  });

  it('do nothing without storage', () => {
    expect(() => carryOverRenamedKeys(undefined)).not.toThrow();
  });
});
