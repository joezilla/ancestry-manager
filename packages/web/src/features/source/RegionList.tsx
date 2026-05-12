import { Box, Button, Stack, Typography } from '@mui/material';
import { Icon } from '../../ui';
import type { Region } from '../person/types';

/**
 * Story 3.3 — list of regions on the current Source with their attachment
 * summary and an Edit button per region.
 *
 * The list is the v0.5 selection surface for the AttachmentEditor: the user
 * clicks "Edit attachments" on a row to open the editor for that region.
 * (The Annotorious-canvas-click → editor flow is a polish item for a future
 * sprint; the list-based selection is the productive v0.5 default.)
 */

function attachmentSummary(region: Region): { label: string; iconName: string } {
  const a = region.attachment;
  if (!a) return { label: 'No attachment yet', iconName: 'add_box' };
  switch (a.kind) {
    case 'transcription':
      return {
        label: a.text.length > 60 ? `${a.text.slice(0, 60)}…` : a.text,
        iconName: 'description',
      };
    case 'claim':
      return { label: `Claim → ${a.evidence_id.slice(0, 12)}…`, iconName: 'science' };
    case 'note':
      return {
        label: a.text.length > 60 ? `${a.text.slice(0, 60)}…` : a.text,
        iconName: 'sticky_note_2',
      };
  }
}

export interface RegionListProps {
  readonly regions: ReadonlyArray<Region>;
  readonly onEdit: (region: Region) => void;
}

export function RegionList({ regions, onEdit }: RegionListProps) {
  if (regions.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        No regions drawn yet. Use Annotate mode above to draw rectangles on the image.
      </Typography>
    );
  }

  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="h6" component="h3" gutterBottom>
        Regions ({regions.length})
      </Typography>
      <Stack spacing={1} aria-label="regions on this source">
        {regions.map((r) => {
          const summary = attachmentSummary(r);
          return (
            <Box
              key={r.id}
              data-region-id={r.id}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                p: 1.5,
                border: '1px solid var(--border-1)',
                borderRadius: 'var(--radius-md, 12px)',
                background: 'var(--surface)',
                boxShadow: 'var(--elev-1)',
              }}
            >
              <Icon name={summary.iconName} aria-hidden />
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Typography
                  variant="caption"
                  component="div"
                  color="text.secondary"
                  sx={{ fontFamily: 'var(--font-mono)' }}
                >
                  {r.id.slice(0, 14)}…
                </Typography>
                <Typography variant="body2" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {summary.label}
                </Typography>
              </Box>
              <Button
                size="small"
                onClick={() => onEdit(r)}
                aria-label={`edit attachment for region ${r.id}`}
              >
                Edit attachments
              </Button>
            </Box>
          );
        })}
      </Stack>
    </Box>
  );
}
