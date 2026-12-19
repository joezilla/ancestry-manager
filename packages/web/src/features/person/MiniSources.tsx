import { Box, Button, Card, CardContent, Typography } from '@mui/material';
import { EntityLink } from '../../ui';
import type { Backlink } from '../backlinks/types';

export interface MiniSourcesProps {
  backlinks: Backlink[] | undefined;
  onJumpToEvidence: () => void;
}

/**
 * Story 12.1 — Overview pillar. Top 3 explicit-link backlinks
 * (sources that explicitly reference this person) + jump CTA.
 */
export function MiniSources({ backlinks, onJumpToEvidence }: MiniSourcesProps) {
  const explicit = (backlinks ?? []).filter((b) => b.link_kind === 'explicit').slice(0, 3);

  return (
    <Card variant="outlined" data-testid="mini-sources">
      <CardContent>
        <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
          Sources
        </Typography>
        <Box sx={{ mt: 1, mb: 2, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          {explicit.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No sources cite this person yet.
            </Typography>
          ) : (
            explicit.map((b) => (
              <Typography key={b.source_id} variant="body2" component="div">
                <EntityLink id={b.source_id} displayName={b.display_name} />
              </Typography>
            ))
          )}
        </Box>
        <Button
          fullWidth
          variant="outlined"
          onClick={onJumpToEvidence}
          data-testid="mini-sources-cta"
          sx={{
            backgroundColor: 'var(--primary-95)',
            borderColor: 'var(--primary-90)',
            color: 'var(--primary-30)',
          }}
        >
          View all sources →
        </Button>
      </CardContent>
    </Card>
  );
}
