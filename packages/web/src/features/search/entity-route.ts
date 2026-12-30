/**
 * Story 14.6 review patch P10 — single source of truth for entity-prefix →
 * detail-page route mapping. Previously duplicated 3x across
 * `SearchResultItem.tsx`, `AttachmentSearchResultItem.tsx`, and
 * `EntityLink.tsx`'s prefix map. Drift risk: adding/moving a route required
 * 3 edits with no compile-time enforcement.
 *
 * Longest-prefix-first ordering matters here: `AR-` BEFORE `A-`, `PL-`
 * BEFORE `P-` (the latter is a true necessity — `'PL-ULID'.startsWith('P-')`
 * is FALSE because char 2 is `L` not `-`, but it pays to be explicit about
 * intent for future prefix additions).
 *
 * Returns `null` when no prefix matches (e.g., for event ids — events have
 * no detail page in v0.5; the caller renders non-clickable text).
 */

export function routeForEntity(id: string): string | null {
  if (id.startsWith('PL-')) return `/places/${id}`;
  if (id.startsWith('SG-')) return `/smart-groups/${id}`;
  if (id.startsWith('AR-')) return `/artifacts/${id}`;
  if (id.startsWith('AL-')) return `/albums/${id}`;
  if (id.startsWith('CL-')) return `/collections/${id}`;
  if (id.startsWith('PH-')) return `/photos/${id}`;
  if (id.startsWith('P-')) return `/people/${id}`;
  if (id.startsWith('S-')) return `/sources/${id}`;
  if (id.startsWith('A-')) return `/artifacts/${id}`;
  return null;
}
