/**
 * Story 8.4 — Shared backlinks surface for any entity detail page.
 *
 * The `<BacklinksPanel>` component is consumed by PersonView, SourceView,
 * ArtifactView, and PlaceView (all four entity types with detail pages).
 * Lives outside `features/person/` because backlinks are an archive-wide
 * concept, not Person-specific.
 *
 * Person-only Story 6.4 collaborators (`PromoteToEvidenceDialog`,
 * `PendingReviewChip`) remain in `features/person/`; the panel imports them
 * upward and gates rendering on `targetType === 'person'`.
 */

export { BacklinksPanel } from './BacklinksPanel';
export type { BacklinksPanelProps } from './BacklinksPanel';
export type { Backlink, BacklinksResponse } from './types';
