/**
 * Story 8.5 — entity body markdown renderer + Smart Group inline embeds.
 *
 * Public surface:
 *   - `<EntityBodyContent body>` — wire into entity detail pages
 *   - `<SmartGroupEmbed slug>` — used internally by EntityBodyContent
 *   - `useSmartGroupBySlug` — slug → Smart Group resolution hook
 *   - `parseBodyForEmbeds` — exported for tests; in-app code uses
 *     `<EntityBodyContent>` instead.
 */

export { EntityBodyContent, parseBodyForEmbeds } from './EntityBodyContent';
export { SmartGroupEmbed } from './SmartGroupEmbed';
export { useSmartGroupBySlug } from './use-smart-group-by-slug';
export type { SmartGroupBySlugResult } from './use-smart-group-by-slug';
