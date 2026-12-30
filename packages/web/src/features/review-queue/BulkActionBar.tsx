import { Box, Button, Paper, Stack, Tooltip, Typography } from '@mui/material';
import {
  MAX_SELECTION,
  useReviewQueueSelectionStore,
} from './use-review-queue-selection-store';

/**
 * Story 7.5 — floating bulk action bar (AC3).
 *
 * Rendered only when ≥ 1 row is selected. Layout pinned to the viewport
 * bottom via the MUI Snackbar-position pattern. Spot-check button is hidden
 * when fewer than 50 rows are selected per UX 9.6 line 746.
 *
 * Props are intentionally callback-based — parent (`<ReviewQueueView>`)
 * decides what to do (open dialog, open modal, etc.) so this bar stays
 * presentational.
 */

export interface BulkActionBarProps {
  readonly onApprove: () => void;
  readonly onReject: () => void;
  readonly onSpotCheck: () => void;
  readonly onClear: () => void;
  /** Story 27.7 — false for roles without `approve`: Approve/Reject are hidden; Spot-check and Clear stay. */
  readonly canDecide?: boolean;
}

const SPOT_CHECK_MIN_COUNT = 50;

export function BulkActionBar({
  onApprove,
  onReject,
  onSpotCheck,
  canDecide = true,
  onClear,
}: BulkActionBarProps) {
  const count = useReviewQueueSelectionStore((s) => s.selectedIds.size);
  if (count === 0) return null;

  // Story 7.5 review-fix (P-WEB-2): disable Approve/Reject when at the cap so
  // the user has to submit or clear to add more. Tooltip explains why.
  const atCap = count >= MAX_SELECTION;
  const capTooltip = `selection at maximum of ${MAX_SELECTION} — submit or clear to add more`;

  return (
    <Paper
      elevation={6}
      role="region"
      aria-label="bulk action bar"
      sx={{
        position: 'fixed',
        zIndex: 'snackbar',
        px: 2,
        py: 1.25,
        // Rootline 2.0, Story 32.5 (docs/ui/ui-rules.md §4.6): full width at the bottom on phones, with safe-area padding.
        bottom: { xs: 0, sm: 16 },
        left: { xs: 0, sm: '50%' },
        right: { xs: 0, sm: 'auto' },
        transform: { xs: 'none', sm: 'translateX(-50%)' },
        minWidth: { xs: 0, sm: 360 },
        borderRadius: { xs: '16px 16px 0 0', sm: 1 },
        pb: { xs: 'calc(10px + env(safe-area-inset-bottom))', sm: 1.25 },
      }}
    >
      <Stack direction="row" spacing={{ xs: 1, sm: 2 }} sx={{ alignItems: 'center' }}>
        <Box sx={{ minWidth: { xs: 0, sm: 96 } }}>
          <Typography variant="body2" component="span">
            <strong>{count}</strong> selected
          </Typography>
        </Box>
        <Button size="small" color="inherit" onClick={onClear}>
          Clear
        </Button>
        <Box sx={{ flex: 1 }} />
        {canDecide ? (
        <>
        {atCap ? (
          <Tooltip title={capTooltip}>
            <span tabIndex={0}>
              <Button
                variant="contained"
                color="primary"
                size="small"
                onClick={onApprove}
                disabled
                aria-label={`approve all ${count} selected staged writes`}
              >
                Approve all ({count})
              </Button>
            </span>
          </Tooltip>
        ) : (
          <Button
            variant="contained"
            color="primary"
            size="small"
            onClick={onApprove}
            aria-label={`approve all ${count} selected staged writes`}
          >
            Approve all ({count})
          </Button>
        )}
        {atCap ? (
          <Tooltip title={capTooltip}>
            <span tabIndex={0}>
              <Button
                variant="contained"
                color="error"
                size="small"
                onClick={onReject}
                disabled
                aria-label={`reject all ${count} selected staged writes`}
              >
                Reject all… ({count})
              </Button>
            </span>
          </Tooltip>
        ) : (
          <Button
            variant="contained"
            color="error"
            size="small"
            onClick={onReject}
            aria-label={`reject all ${count} selected staged writes`}
          >
            Reject all… ({count})
          </Button>
        )}
        </>
        ) : null}
        {count >= SPOT_CHECK_MIN_COUNT && (
          <Button
            variant="outlined"
            size="small"
            onClick={onSpotCheck}
            aria-label="spot-check 30 random selected items"
          >
            Spot-check 30
          </Button>
        )}
      </Stack>
    </Paper>
  );
}

export const BULK_ACTION_BAR_SPOT_CHECK_MIN = SPOT_CHECK_MIN_COUNT;
