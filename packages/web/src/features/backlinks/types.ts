/**
 * Story 8.4 — Backlinks types relocated out of `features/person/types.ts`.
 *
 * Backlinks are not Person-specific: PersonView and SourceView already render
 * them, and Story 8.4 extends rendering to ArtifactView + PlaceView. Keeping
 * the type definitions under `features/person/` was a Story-2.4-era artifact
 * (the first consumer was the Person page).
 *
 * Shape is wire-identical to the server's `GET /api/get_backlinks` response
 * (`packages/server/src/routes/get-backlinks.ts` → core's
 * `getBacklinksWithDisplayNames`). Do NOT add fields here without matching
 * the server response shape — `apiGet` does not validate, so a client-only
 * field silently becomes `undefined`.
 */

export interface Backlink {
  source_id: string;
  /** Always 'explicit' since Rootline 2.0 (tag matches were removed). */
  link_kind: 'explicit' | 'tag_match';
  /**
   * Source entity's display_name when available. Null when the source has
   * no display_name OR no entities-table row. Added in Story 2.4 so
   * `EntityLink` can render friendly names without N+1 fetches.
   */
  display_name: string | null;
  /**
   * Story 6.4: tag_match rows only — the source's full tag set (sorted).
   * Empty array on `'explicit'` rows.
   */
  source_tags: string[];
  /**
   * Story 6.4: tag_match rows only — the intersection of the source's tags
   * with the target entity's tags (categories excluded). Empty on
   * `'explicit'` rows.
   */
  matched_tags: string[];
}

export interface BacklinksResponse {
  backlinks: Backlink[];
}
