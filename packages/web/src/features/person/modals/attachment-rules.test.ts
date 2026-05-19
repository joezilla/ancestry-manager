import { describe, it, expect } from 'vitest';
import {
  KIND_RULES as CORE_KIND_RULES,
  kindForMime as coreKindForMime,
  type AttachmentKind as CoreKind,
} from '@ancestry-manager/core';
import { KIND_RULES, kindForMime, type AttachmentKind } from './attachment-rules';

/**
 * Structural parity guard for the web-side mirror of core's `KIND_RULES`
 * table. The mirror file (`attachment-rules.ts`) duplicates the table because
 * the web bundle cannot depend on `@ancestry-manager/core` at runtime (core
 * re-exports Node-only modules through its barrel; see `format-fidelity-summary.ts`
 * for the same pattern).
 *
 * Tests are excluded from the production bundle by `tsconfig.app.json`, so
 * this file can safely import core at test time. If core's table drifts, this
 * test fails and the mirror must be updated.
 */

describe('attachment-rules — structural parity with core/attachments/rules.ts', () => {
  it('AttachmentKind union matches core', () => {
    const coreKinds = Object.keys(CORE_KIND_RULES).sort() as CoreKind[];
    const webKinds = Object.keys(KIND_RULES).sort() as AttachmentKind[];
    expect(webKinds).toEqual(coreKinds);
  });

  it('every kind has the same mimes (order-sensitive)', () => {
    for (const kind of Object.keys(KIND_RULES) as AttachmentKind[]) {
      expect(KIND_RULES[kind].mimes).toEqual(CORE_KIND_RULES[kind].mimes);
    }
  });

  it('every kind has the same exts (order-sensitive)', () => {
    for (const kind of Object.keys(KIND_RULES) as AttachmentKind[]) {
      expect(KIND_RULES[kind].exts).toEqual(CORE_KIND_RULES[kind].exts);
    }
  });

  it('every kind has the same hard_max', () => {
    for (const kind of Object.keys(KIND_RULES) as AttachmentKind[]) {
      expect(KIND_RULES[kind].hard_max).toBe(CORE_KIND_RULES[kind].hard_max);
    }
  });

  it('kindForMime returns identical results for every MIME in every kind', () => {
    for (const kind of Object.keys(KIND_RULES) as AttachmentKind[]) {
      for (const mime of KIND_RULES[kind].mimes) {
        expect(kindForMime(mime)).toBe(coreKindForMime(mime));
      }
    }
  });

  it('kindForMime returns null for an unknown MIME (parity)', () => {
    expect(kindForMime('application/nonsense')).toBeNull();
    expect(coreKindForMime('application/nonsense')).toBeNull();
  });

  it('kindForMime strips RFC 6838 parameters and is case-insensitive (parity)', () => {
    expect(kindForMime('TEXT/PLAIN; charset=utf-8')).toBe('text');
    expect(coreKindForMime('TEXT/PLAIN; charset=utf-8')).toBe('text');
  });
});
