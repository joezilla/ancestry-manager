/**
 * Story 8.4 — Shared backlinks surface for any entity detail page.
 *
 * The `<BacklinksPanel>` component is consumed by PersonView, SourceView,
 * ArtifactView, and PlaceView (all four entity types with detail pages).
 * Lives outside `features/person/` because backlinks are an archive-wide
 * concept, not Person-specific.
 *
 * Rootline 2.0: direct links only; tag matches (and the promote-to-Evidence
 * flow built on them) were removed.
 */

export { BacklinksPanel } from './BacklinksPanel';
export type { BacklinksPanelProps } from './BacklinksPanel';
export type { Backlink, BacklinksResponse } from './types';
