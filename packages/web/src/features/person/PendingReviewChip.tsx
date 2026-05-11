import { useState, type MouseEvent } from 'react';
import { Box, Button, Chip, Collapse, Stack, Typography } from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import { useApproveStagedWrite, useRejectStagedWrite } from './use-update-conclusion';

export interface PendingReviewChipProps {
  requestId: string;
  personId: string;
  /** The proposed value (rendered when the user expands the chip). */
  proposedReasoning: string;
  /**
   * Story 2.6 review patch P4: called after approve OR reject mutation
   * resolves successfully. Parent (FactsPanel) uses this to clear the
   * conclusion's `pendingMap` entry so the chip unmounts rather than
   * lingering as a zombie.
   */
  onResolved?: () => void;
}

/**
 * Story 2.6 — inline pending-review affordance. Renders a Chip "Pending review"
 * that, when clicked, expands to show the proposed change + Approve/Reject
 * buttons. Used per-Conclusion to indicate that a staged write exists.
 *
 * The full Review Queue surface is Epic 7 (Story 7.3-7.5); this is the
 * minimal v0.5 per-item approve/reject.
 */
export function PendingReviewChip({
  requestId,
  personId,
  proposedReasoning,
  onResolved,
}: PendingReviewChipProps) {
  const [open, setOpen] = useState(false);
  const approve = useApproveStagedWrite(personId);
  const reject = useRejectStagedWrite(personId);

  const isPending = approve.isPending || reject.isPending;
  // Story 2.6 review patch P5: track which mutation was LAST invoked and
  // surface only its error. Without this, switching between approve→reject
  // (or vice versa) left a stale error from the prior mutation visible
  // after the new one succeeded.
  const [lastAction, setLastAction] = useState<'approve' | 'reject' | null>(null);
  const lastError =
    lastAction === 'approve' ? approve.error : lastAction === 'reject' ? reject.error : null;

  // Story 2.6 review patch P12: stop click bubbling to the parent
  // ListItemButton (FactsPanel row toggle).
  const toggleOpen = (e: MouseEvent): void => {
    e.stopPropagation();
    setOpen((v) => !v);
  };

  const handleApprove = (): void => {
    setLastAction('approve');
    reject.reset();
    approve.mutate(
      { staged_request_id: requestId, human_reasoning: 'inline approval' },
      {
        onSuccess: () => {
          setOpen(false);
          onResolved?.();
        },
      },
    );
  };

  const handleReject = (): void => {
    setLastAction('reject');
    approve.reset();
    reject.mutate(
      { staged_request_id: requestId, human_reasoning: 'inline rejection' },
      {
        onSuccess: () => {
          setOpen(false);
          onResolved?.();
        },
      },
    );
  };

  return (
    <Box component="span" sx={{ display: 'inline-block', mr: 1 }}>
      <Chip
        size="small"
        color="warning"
        label="Pending review"
        clickable
        onClick={toggleOpen}
        aria-expanded={open}
        aria-label={open ? 'collapse pending review details' : 'expand pending review details'}
      />
      <Collapse in={open}>
        <Box
          sx={{
            mt: 1,
            p: 1,
            border: 1,
            borderColor: 'warning.main',
            borderRadius: 1,
            maxWidth: 480,
          }}
          // Story 2.6 review patch P12: also stop bubbling on the expanded
          // panel — buttons inside fire their own handlers; we don't want
          // clicks-around-the-buttons closing/expanding the parent row.
          onClick={(e) => e.stopPropagation()}
        >
          <Typography variant="caption" color="text.secondary">
            Proposed reasoning:
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>
            {proposedReasoning}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
            <Button
              size="small"
              variant="contained"
              color="success"
              onClick={handleApprove}
              disabled={isPending}
              aria-label="approve staged write"
            >
              {approve.isPending ? 'Approving…' : 'Approve'}
            </Button>
            <Button
              size="small"
              variant="outlined"
              color="error"
              onClick={handleReject}
              disabled={isPending}
              aria-label="reject staged write"
            >
              {reject.isPending ? 'Rejecting…' : 'Reject'}
            </Button>
          </Stack>
          {lastError && (
            <Box sx={{ mt: 1 }}>
              <ProblemDetailsDisplay error={lastError} />
            </Box>
          )}
        </Box>
      </Collapse>
    </Box>
  );
}
