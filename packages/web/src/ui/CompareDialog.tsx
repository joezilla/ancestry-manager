import { Box, Button, DialogActions, DialogContent, DialogTitle, IconButton, Skeleton, Typography, useMediaQuery, useTheme } from '@mui/material';
import { AppDialog } from './AppDialog';
import { useQuery } from '@tanstack/react-query';
import { getEntityDiff } from '../api/diff';
import { ApiError, ERROR_TYPES } from '../api';
import { Icon } from './Icon';
import { IdCopy } from './IdCopy';
import { ProblemDetailsDisplay } from './ProblemDetailsDisplay';
import { unknownLabel } from './record-labels';
import { EntityDiff } from './EntityDiff';

/**
 * One record at two points, side by side: a snapshot
 * beside main now, or main beside a branch. The History diff in a
 * dialog (not in the URL, ui-rules §2.2), full screen on phones (§4.4).
 * Opened from the snapshot banner on a record page and from the change lists
 * on the History screen. `missing`: when `from` no longer has the record
 * either (main deleted a record the branch deleted too), compare from that
 * point instead (where the branch left main) and say so.
 */
export function CompareDialog({
  id,
  from,
  to,
  fromLabel,
  toLabel,
  columns,
  unchangedText,
  missing,
  onClose,
}: {
  id: string;
  /** main, a branch or `snap/<slug>`. */
  from: string;
  to: string;
  /** The chips under the name ("Year end 2026" → "main now"). */
  fromLabel: string;
  toLabel: string;
  /** Column headings of the diff. */
  columns: { before: string; after: string };
  /** What to say when the record is the same at both points. */
  unchangedText?: string;
  missing?: { from: string; text: string } | undefined;
  onClose: () => void;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const q = useQuery({
    queryKey: ['diff', id, from, to],
    queryFn: ({ signal }) => getEntityDiff(id, from, to, { signal }),
    retry: false,
  });
  const gone = !!missing && q.isError && q.error instanceof ApiError && q.error.problem.type === ERROR_TYPES.not_found;
  const fb = useQuery({
    queryKey: ['diff', id, missing?.from ?? '', to],
    queryFn: ({ signal }) => getEntityDiff(id, missing!.from, to, { signal }),
    enabled: gone,
    retry: false,
  });
  const shown = gone ? fb : q;
  const d = shown.data?.data;
  // ui-rules §3.3: the name or a type label, never the bare ID.
  const name = d ? (d.names[id] ?? d.change.name ?? unknownLabel(id)) : null;
  return (
    <AppDialog open onClose={onClose} fullWidth maxWidth="md" aria-labelledby="snap-compare-title" data-testid="snapshot-compare">
      <DialogTitle id="snap-compare-title" sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, pr: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 26, lineHeight: 1.2, overflowWrap: 'anywhere' }}>
            {name ?? 'Compare with main'}
            {name && <IdCopy id={id} />}
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75, mt: 0.75, fontSize: 13, fontWeight: 400 }}>
            <Box component="span" sx={{ px: 1.25, py: 0.25, borderRadius: 'var(--radius-full)', backgroundColor: 'var(--warning-container)', color: 'var(--fg-1)' }}>
              {fromLabel}
            </Box>
            <Icon name="arrow_forward" style={{ fontSize: 16, color: 'var(--fg-3)' }} />
            <Box component="span" sx={{ px: 1.25, py: 0.25, borderRadius: 'var(--radius-full)', backgroundColor: 'var(--accent-bg)', color: 'var(--accent)' }}>
              {toLabel}
            </Box>
          </Box>
        </Box>
        <IconButton aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        {shown.isLoading && <Skeleton variant="rectangular" height={160} sx={{ borderRadius: 'var(--radius-md)' }} />}
        {shown.isError && <ProblemDetailsDisplay error={shown.error} />}
        {gone && d && (
          <Typography data-testid="snapshot-compare-missing" sx={{ color: 'var(--fg-2)', mb: 1.5 }}>
            {missing?.text}
          </Typography>
        )}
        {d &&
          (d.change.change === 'unchanged' ? (
            <Typography data-testid="snapshot-compare-unchanged" sx={{ color: 'var(--fg-2)' }}>
              {unchangedText ?? (from.startsWith('snap/') ? 'No change since this snapshot.' : 'No change here.')}
            </Typography>
          ) : (
            <EntityDiff change={d.change} names={d.names} labels={columns} heading={null} />
          ))}
      </DialogContent>
      {!phone && (
        <DialogActions>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      )}
    </AppDialog>
  );
}
