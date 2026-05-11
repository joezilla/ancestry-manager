import { Box, List, ListItem, Skeleton, Typography } from '@mui/material';
import { EntityLink, ProblemDetailsDisplay } from '../../ui';
import type { Backlink } from './types';

export interface BacklinksPanelProps {
  backlinks: Backlink[] | undefined;
  isLoading?: boolean;
  /**
   * Story 2.4: widened from `ApiError | null` to `unknown` so any error shape
   * passes cleanly to ProblemDetailsDisplay (which normalizes them).
   */
  error?: unknown;
}

export function BacklinksPanel({ backlinks, isLoading = false, error = null }: BacklinksPanelProps) {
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
            .map((bl) => (
              // Story 2.4 patch P8: composite key — the backlinks PK is
              // (source_id, target_id, link_kind), so a single source can
              // legitimately appear twice (once explicit, once tag_match).
              // Keying on source_id alone would collide.
              <ListItem key={`${bl.source_id}|${bl.link_kind}`} disableGutters>
                <EntityLink id={bl.source_id} displayName={bl.display_name} />
                {bl.link_kind === 'tag_match' && (
                  <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                    (tag match)
                  </Typography>
                )}
              </ListItem>
            ))}
        </List>
      )}
    </Box>
  );
}
