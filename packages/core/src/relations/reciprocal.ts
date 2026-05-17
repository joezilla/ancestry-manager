/**
 * Story 12.4 — shared RECIPROCAL_KIND map.
 *
 * Genealogy relations come in reciprocal pairs. When the `update_person_relations`
 * operation runs with `auto_mirror: true`, the reciprocal write on the OTHER
 * person needs the reverse-direction kind from this map.
 *
 * The web `useAsymmetricCheck` hook needs the same data — but the package
 * topology forbids the web runtime from importing `@ancestry-manager/core`
 * directly. Solution: duplicate the constant at
 * `packages/web/src/features/person/reciprocal.ts` and assert deep-equality
 * via the drift test in `entities.test.ts`.
 *
 * Self-pair kinds (spouse↔spouse, partner↔partner, sibling↔sibling) map to
 * the same kind — the mirror still targets the OTHER person, not a self-write.
 */
export const RECIPROCAL_KIND: Readonly<Record<string, string>> = Object.freeze({
  parent: 'child',
  child: 'parent',
  spouse: 'spouse',
  partner: 'partner',
  sibling: 'sibling',
  guardian: 'ward',
  ward: 'guardian',
  godparent: 'godchild',
  godchild: 'godparent',
});

/**
 * Return the reciprocal kind for the given relation kind, or null if the
 * kind isn't reciprocal-mapped (e.g., a future kind not yet in the map).
 */
export function reciprocalKindOf(kind: string): string | null {
  return RECIPROCAL_KIND[kind] ?? null;
}
