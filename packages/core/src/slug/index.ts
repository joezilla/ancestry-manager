/**
 * Story 5.3 — slugifyDisplayName.
 *
 * Deterministic normalization of an entity display name into a URL-safe
 * slug for the `/disambiguation/:slug` route.
 *
 * Algorithm:
 *   1. NFD-normalize so combining marks (accents, umlauts) split off.
 *   2. Strip combining marks via the `\p{M}` Unicode category.
 *   3. Lowercase.
 *   4. Collapse runs of non-alphanumeric characters into a single `-`.
 *   5. Trim leading / trailing `-`.
 *
 * Examples (covered by test):
 *   "John Smith"        → "john-smith"
 *   "Reppot, Otto"      → "reppot-otto"
 *   "Königsberg"        → "konigsberg"
 *   "O'Brien"           → "o-brien"
 *   "  spaced  "        → "spaced"
 *   "ABC-123"           → "abc-123"
 *   "Müller (Sr.)"      → "muller-sr"
 *   "" / "   "          → "" (empty slug)
 *
 * **Why this lives in `core` rather than `web` or `server`**: the SPA's
 * disambiguation view and the server's `slug` query-route filter must
 * produce bit-identical slugs for the same input. Drifting algorithms
 * would silently break the "click this name → see who else has it" flow.
 * One implementation, one test surface.
 */
export function slugifyDisplayName(name: string): string {
  if (typeof name !== 'string') return '';
  return name
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
