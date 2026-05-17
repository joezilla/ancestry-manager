/**
 * Story 12.4 — RECIPROCAL_KIND map (web mirror).
 *
 * Mirrors `packages/core/src/relations/reciprocal.ts`. Two copies exist
 * because `web` cannot import from `@ancestry-manager/core` at runtime
 * (per package topology in project-context.md). A drift-detection test
 * in `entities.test.ts` asserts the two stay structurally equal.
 *
 * Source of truth: the spec defines exactly 9 reciprocal kinds matching
 * the Person.relations.kind enum in `person.schema.json`.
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

export function reciprocalKindOf(kind: string): string | null {
  return RECIPROCAL_KIND[kind] ?? null;
}
