/**
 * Story 5.3 — Web-side shim for `slugifyDisplayName`.
 *
 * The architecture rule (project-context.md) is that the `web` package has
 * NO runtime dep on `@ancestry-manager/core`. The disambiguation surface
 * needs slugification on both sides (server filters `/api/query?slug=...`
 * via core's helper; the SPA renders the "X others share this name" chip
 * via the same algorithm).
 *
 * Duplicate the function here BIT-IDENTICALLY. The parity test below
 * (`slug-shim.test.ts`) asserts every input the core test covers produces
 * the same output here. If you change one, change the other AND keep the
 * test in sync.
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
