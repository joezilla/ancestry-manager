import { describe, expect, it } from 'vitest';
import {
  FIDELITY_CATEGORY_LABELS,
  FIDELITY_CATEGORY_ORDER,
  formatFidelitySummary,
} from './format-fidelity-summary';

describe('formatFidelitySummary', () => {
  it('returns chips in the canonical category order', () => {
    const summary = {
      field_dropped: 3,
      record_landed: 1,
      parse_error: 2,
      field_landed: 5,
    };
    const chips = formatFidelitySummary(summary);
    expect(chips.map((c) => c.key)).toEqual([
      'record_landed',
      'field_landed',
      'field_dropped',
      'parse_error',
    ]);
  });

  it('filters out zero-count entries', () => {
    const summary = { record_landed: 0, field_dropped: 4, parse_error: 0 };
    const chips = formatFidelitySummary(summary);
    expect(chips).toHaveLength(1);
    expect(chips[0]!.key).toBe('field_dropped');
    expect(chips[0]!.count).toBe(4);
  });

  it('returns an empty array for an empty record', () => {
    expect(formatFidelitySummary({})).toEqual([]);
  });

  it('ignores keys outside the canonical category set', () => {
    const summary = { record_landed: 1, mystery_key: 99 };
    const chips = formatFidelitySummary(summary);
    expect(chips.map((c) => c.key)).toEqual(['record_landed']);
  });

  it('FIDELITY_CATEGORY_LABELS and FIDELITY_CATEGORY_ORDER share the same key set (mirror guard)', () => {
    // The web bundle deliberately does NOT depend on @ancestry-manager/core
    // (would create a `web → core` runtime dep). The label map mirrors core's
    // `CATEGORY_TITLES` (see `packages/core/src/gedcom/fidelity-report.ts`).
    // If a future story adds a FidelityCategory in core, update both this
    // file and FIDELITY_CATEGORY_ORDER.
    expect(Object.keys(FIDELITY_CATEGORY_LABELS).sort()).toEqual(
      [...FIDELITY_CATEGORY_ORDER].sort(),
    );
    // Every order entry has a non-empty label.
    for (const key of FIDELITY_CATEGORY_ORDER) {
      expect(FIDELITY_CATEGORY_LABELS[key]).toBeTypeOf('string');
      expect(FIDELITY_CATEGORY_LABELS[key].length).toBeGreaterThan(0);
    }
    // Sanity check on the documented sentence-case style — first letter is
    // uppercase, the second word (if any) is lowercase. Locks SPA voice;
    // drift requires updating this assertion explicitly.
    for (const key of FIDELITY_CATEGORY_ORDER) {
      const label = FIDELITY_CATEGORY_LABELS[key];
      expect(label[0]).toBe(label[0]!.toUpperCase());
      const secondWord = label.split(' ')[1];
      if (secondWord && /^[A-Za-z]/.test(secondWord)) {
        expect(secondWord[0]).toBe(secondWord[0]!.toLowerCase());
      }
    }
  });
});
