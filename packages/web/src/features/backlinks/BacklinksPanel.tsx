import { useState } from 'react';
import { Box, IconButton, List, ListItem, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import AddLinkIcon from '@mui/icons-material/AddLink';
import { EntityLink, ProblemDetailsDisplay } from '../../ui';
import type { Backlink } from './types';
// Story 8.4: Person-specific collaborators stay in `features/person/` —
// the promote-to-Evidence flow is gated by `canPromote = targetType === 'person'`
// (line 58 below) so it only renders when this panel is hosted on a Person
// detail page. The upward import keeps the dependency one-directional
// (Person → backlinks, never backlinks → Person except for these two).
import { PromoteToEvidenceDialog } from '../person/PromoteToEvidenceDialog';
import { PendingReviewChip } from '../person/PendingReviewChip';

export interface BacklinksPanelProps {
  backlinks: Backlink[] | undefined;
  isLoading?: boolean;
  /**
   * Story 2.4: widened from `ApiError | null` to `unknown` so any error shape
   * passes cleanly to ProblemDetailsDisplay (which normalizes them).
   */
  error?: unknown;
  /**
   * Story 6.4: the entity whose backlinks panel this is. Used to wire the
   * Promote-to-Evidence dialog's `subject_refs`. When `targetType !== 'person'`,
   * the promote button is hidden — only Persons are valid subjects of new
   * Evidence claims from this surface.
   *
   * Note: explicit `| undefined` is required because `tsconfig` enables
   * `exactOptionalPropertyTypes` — `targetId?: string` would forbid the
   * caller from passing `targetId={someStringOrUndefined}` even with `?`.
   */
  targetId?: string | undefined;
  targetType?: 'person' | 'source' | 'artifact' | 'place' | 'event' | undefined;
  /**
   * Story 6.4: the target entity's display_name. Surfaced in the dialog so
   * the user sees "Promote evidence linking <source> to <person>" with a
   * friendly name rather than a bare ULID.
   */
  targetDisplayName?: string | null | undefined;
}

export function BacklinksPanel({
  backlinks,
  isLoading = false,
  error = null,
  targetId,
  targetType,
  targetDisplayName,
}: BacklinksPanelProps) {
  // Story 6.4: open-dialog state. `openFor` carries the source backlink the
  // user clicked promote on; null = dialog closed.
  const [openFor, setOpenFor] = useState<Backlink | null>(null);
  // Story 6.4: after a successful promotion the dialog returns the staged
  // Evidence's request_id. We render a PendingReviewChip inline on the
  // matching tag_match row so the user can approve without leaving the page.
  // P6 review patch: key by `${source_id}|${link_kind}` to mirror the row
  // PK contract. A source can legitimately appear as both explicit AND
  // tag_match (Story 2.4 patch P8) — keying by source_id alone collides.
  const [stagedEvidenceByRow, setStagedEvidenceByRow] = useState<
    Record<string, string>
  >({});

  const canPromote = targetType === 'person' && typeof targetId === 'string';

  return (
    <Box>
      <Typography variant="h6" component="h2" gutterBottom>
        Backlinks
      </Typography>
      {isLoading ? (
        <List dense>
          {Array.from({ length: 3 }).map((_, i) => (
            <ListItem key={i}>
              <Skeleton variant="text" width="40%" />
            </ListItem>
          ))}
        </List>
      ) : error ? (
        // Story 2.4 patch P7: drop the hardcoded `severity="warning"`
        // override. Let ProblemDetailsDisplay derive severity from the
        // status so 5xx errors render as red, not yellow.
        <ProblemDetailsDisplay error={error} />
      ) : !backlinks || backlinks.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No backlinks.
        </Typography>
      ) : (
        <List dense>
          {[...backlinks]
            .sort((a, b) => {
              // explicit before tag_match; within group, sort by source_id.
              if (a.link_kind !== b.link_kind) {
                return a.link_kind === 'explicit' ? -1 : 1;
              }
              return a.source_id < b.source_id ? -1 : a.source_id > b.source_id ? 1 : 0;
            })
            .map((bl) => {
              const rowKey = `${bl.source_id}|${bl.link_kind}`;
              const stagedReq = stagedEvidenceByRow[rowKey];
              // P2 review patch: only Sources can be the target of new
              // Evidence (per `SOURCE_ID_PATTERN` on `create_evidence`).
              // tag_match rows where `source_id` is a Person/Place/etc.
              // must not show a Promote button — submitting would 400.
              const isSourceRow = bl.source_id.startsWith('S-');
              return (
                // Story 2.4 patch P8: composite key — the backlinks PK is
                // (source_id, target_id, link_kind), so a single source can
                // legitimately appear twice (once explicit, once tag_match).
                // Keying on source_id alone would collide.
                <ListItem key={`${bl.source_id}|${bl.link_kind}`} disableGutters>
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: 'center', flexWrap: 'wrap', width: '100%' }}
                  >
                    <EntityLink id={bl.source_id} displayName={bl.display_name} />
                    {bl.link_kind === 'tag_match' && (
                      <>
                        <Typography variant="caption" color="text.secondary">
                          (tag match)
                        </Typography>
                        {canPromote && isSourceRow && !stagedReq && (
                          <Tooltip title="Promote tag-match to an explicit Evidence claim">
                            <IconButton
                              size="small"
                              onClick={() => setOpenFor(bl)}
                              aria-label={`Promote tag-match to Evidence: ${bl.source_id}`}
                            >
                              <AddLinkIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                        {/* Story 8.4 review patch P5: gate the chip render on
                            targetType === 'person' (matches the canPromote
                            invariant above). Defense-in-depth — the button
                            never fires on non-Person targets, but if any
                            stale stagedReq somehow lingered, this prevents
                            rendering a PendingReviewChip with an incorrect
                            `entityType: 'person'` scope on an Artifact or
                            Place page. */}
                        {stagedReq && targetId && targetType === 'person' && (
                          <PendingReviewChip
                            requestId={stagedReq}
                            scope={{ entityType: 'person', entityId: targetId }}
                            proposedReasoning={`Promote tag-match (${bl.source_id} → ${targetId}) to explicit Evidence claim`}
                            onResolved={() => {
                              // Drop the local staged-request so the row
                              // returns to its normal state once the user
                              // approves/rejects. The cache invalidation in
                              // PendingReviewChip will refetch the panel —
                              // on approval, P1's evidence.subject_refs
                              // backlink-indexer ensures the now-explicit
                              // row replaces this tag_match entirely.
                              setStagedEvidenceByRow((prev) => {
                                const next = { ...prev };
                                delete next[rowKey];
                                return next;
                              });
                            }}
                          />
                        )}
                      </>
                    )}
                  </Stack>
                </ListItem>
              );
            })}
        </List>
      )}
      {openFor && targetId && targetType === 'person' && (
        <PromoteToEvidenceDialog
          open
          sourceId={openFor.source_id}
          sourceDisplayName={openFor.display_name}
          sourceTags={openFor.source_tags}
          matchedTags={openFor.matched_tags}
          personId={targetId}
          personDisplayName={targetDisplayName ?? null}
          onClose={() => setOpenFor(null)}
          onStaged={(requestId, sourceId) => {
            // Match the same composite key used at render time.
            const rowKey = `${sourceId}|tag_match`;
            setStagedEvidenceByRow((prev) => ({ ...prev, [rowKey]: requestId }));
            setOpenFor(null);
          }}
        />
      )}
    </Box>
  );
}
