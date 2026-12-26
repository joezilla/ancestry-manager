import { useState } from 'react';
import { Box, Button, IconButton, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import AddLinkIcon from '@mui/icons-material/AddLink';
import { EntityLink, Icon, ProblemDetailsDisplay, SectionHeading } from '../../ui';
import type { Backlink } from './types';
// Story 8.4: Person-specific collaborators stay in `features/person/` —
// the promote-to-Evidence flow is gated by `canPromote = targetType === 'person'`
// (line 58 below) so it only renders when this panel is hosted on a Person
// detail page. The upward import keeps the dependency one-directional
// (Person → backlinks, never backlinks → Person except for these two).
import { PromoteToEvidenceDialog } from '../person/PromoteToEvidenceDialog';
import { PendingReviewChip } from '../person/PendingReviewChip';
import { Can } from '../../auth/Can';

/** Tag matches shown before "Show all". */
const TAGGED_PREVIEW = 6;

function iconFor(id: string): string {
  if (id.startsWith('S-')) return 'description';
  if (id.startsWith('P-')) return 'person';
  if (id.startsWith('AR-') || id.startsWith('A-')) return 'inventory_2';
  if (id.startsWith('PL-')) return 'place';
  if (id.startsWith('E-')) return 'event';
  return 'link';
}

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
  const [showAllTagged, setShowAllTagged] = useState(false);

  const sorted = [...(backlinks ?? [])].sort((a, b) =>
    a.link_kind !== b.link_kind
      ? a.link_kind === 'explicit'
        ? -1
        : 1
      : (a.display_name ?? a.source_id).localeCompare(b.display_name ?? b.source_id),
  );
  const explicit = sorted.filter((b) => b.link_kind === 'explicit');
  const tagged = sorted.filter((b) => b.link_kind === 'tag_match');
  const sharedTags = [...new Set(tagged.flatMap((b) => b.matched_tags))].sort();

  const renderRow = (bl: Backlink) => {
    const rowKey = `${bl.source_id}|${bl.link_kind}`;
    const stagedReq = stagedEvidenceByRow[rowKey];
    const isSourceRow = bl.source_id.startsWith('S-');
    return (
      <Box
        component="li"
        key={rowKey}
        data-link-kind={bl.link_kind}
        sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, py: 0.625, listStyle: 'none' }}
      >
        <Box component="span" sx={{ display: 'inline-flex', color: 'var(--fg-3)', mt: '1px', flex: 'none', '& .material-symbols-rounded': { fontSize: 18 } }}>
          <Icon name={iconFor(bl.source_id)} aria-hidden />
        </Box>
        <Typography variant="body2" component="span" sx={{ flex: 1, minWidth: 0 }}>
          <EntityLink id={bl.source_id} displayName={bl.display_name} />
        </Typography>
        {bl.link_kind === 'tag_match' && canPromote && isSourceRow && !stagedReq && (
          <Can cap="write">
            <Tooltip title="Promote tag-match to an explicit Evidence claim">
              <IconButton
                size="small"
                onClick={() => setOpenFor(bl)}
                aria-label={`Promote tag-match to Evidence: ${bl.source_id}`}
                sx={{ mt: '-4px' }}
              >
                <AddLinkIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Can>
        )}
        {/* Story 8.4 review patch P5: only on Person targets (matches canPromote). */}
        {bl.link_kind === 'tag_match' && stagedReq && targetId && targetType === 'person' && (
          <PendingReviewChip
            requestId={stagedReq}
            scope={{ entityType: 'person', entityId: targetId }}
            proposedReasoning={`Promote tag-match (${bl.source_id} → ${targetId}) to explicit Evidence claim`}
            onResolved={() => {
              setStagedEvidenceByRow((prev) => {
                const next = { ...prev };
                delete next[rowKey];
                return next;
              });
            }}
          />
        )}
      </Box>
    );
  };

  const visibleTagged = showAllTagged ? tagged : tagged.slice(0, TAGGED_PREVIEW);

  return (
    <Box component="section" aria-labelledby="backlinks-heading">
      <SectionHeading id="backlinks-heading" {...(backlinks && backlinks.length > 0 ? { count: backlinks.length } : {})}>
        Backlinks
      </SectionHeading>
      {isLoading ? (
        <Box>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} variant="text" width={`${70 - i * 12}%`} />
          ))}
        </Box>
      ) : error ? (
        <ProblemDetailsDisplay error={error} />
      ) : sorted.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No backlinks.
        </Typography>
      ) : (
        <Stack spacing={2}>
          {explicit.length > 0 && (
            <Box>
              <Typography variant="caption" component="h3" sx={{ color: 'var(--fg-3)', m: 0 }}>
                Linked directly
              </Typography>
              <Box component="ul" sx={{ m: 0, p: 0 }}>
                {explicit.map(renderRow)}
              </Box>
            </Box>
          )}
          {tagged.length > 0 && (
            <Box>
              <Typography variant="caption" component="h3" sx={{ color: 'var(--fg-3)', m: 0 }}>
                {sharedTags.length > 0
                  ? `Shares the tag${sharedTags.length === 1 ? '' : 's'} ${sharedTags.join(', ')}`
                  : 'Shares a tag'}{' '}
                ({tagged.length})
              </Typography>
              <Box component="ul" sx={{ m: 0, p: 0 }}>
                {visibleTagged.map(renderRow)}
              </Box>
              {tagged.length > TAGGED_PREVIEW && (
                <Button size="small" onClick={() => setShowAllTagged((v) => !v)} sx={{ mt: 0.5, ml: -1 }}>
                  {showAllTagged ? 'Show fewer' : `Show all ${tagged.length}`}
                </Button>
              )}
            </Box>
          )}
        </Stack>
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
