import { useRef, useState, type MouseEvent } from 'react';
import { Box, Button, Chip, Collapse, Stack, Typography } from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import {
  useApproveStagedWrite,
  useRejectStagedWrite,
  type StagedWriteScope,
} from '../staging/use-staged-write-resolution';
import { newRequestId } from '../../api';
import { Can } from '../../auth/Can';

export interface PendingReviewChipProps {
  /** The staged write's request_id (ULID minted server-side at staging time). */
  requestId: string;
  /**
   * Story 3.2 review D1: entity scope drives cache invalidation. Pass
   * `{ entityType: 'person', entityId: 'P-...' }` from FactsPanel, or
   * `{ entityType: 'source', entityId: 'S-...' }` from SourceView. Future
   * entity types extend the union in `use-staged-write-resolution.ts`.
   */
  scope: StagedWriteScope;
  /** The proposed value (rendered when the user expands the chip). */
  proposedReasoning: string;
  /**
   * Story 2.6 review patch P4: called after approve OR reject mutation
   * resolves successfully. Used by callers to clear local pending state so
   * the chip unmounts rather than lingering as a zombie.
   */
  onResolved?: () => void;
}

/**
 * Story 2.6 — inline pending-review affordance. Renders a Chip "Pending review"
 * that, when clicked, expands to show the proposed change + Approve/Reject
 * buttons.
 *
 * Story 3.2 review D1: scope-aware cache invalidation (see prop docs).
 * Story 3.2 review D2: per-chip-mount approval/rejection ULIDs for
 * retry-after-disconnect idempotency — refs allocated once, reused on any
 * subsequent click. A failed Approve followed by a successful Approve hits
 * the server's `processed_requests` dedupe table; the second call returns
 * the original write's result rather than a terminal-state error.
 *
 * The full Review Queue surface is Epic 7 (Story 7.3-7.5); this is the
 * minimal v0.5 per-item approve/reject.
 */
export function PendingReviewChip({
  requestId,
  scope,
  proposedReasoning,
  onResolved,
}: PendingReviewChipProps) {
  const [open, setOpen] = useState(false);
  const approve = useApproveStagedWrite(scope);
  const reject = useRejectStagedWrite(scope);

  // D2: stable ULIDs per chip mount. Allocated lazily — useRef initializer
  // runs once even under React StrictMode's double-invoke. A retry of the
  // same Approve action reuses approvalRequestIdRef.current; a chip remount
  // (e.g., user navigates away and back) gets a fresh pair, which is correct
  // because each "session" of attempting to approve is a logically distinct
  // request from the server's perspective.
  const approvalRequestIdRef = useRef<string | null>(null);
  const rejectionRequestIdRef = useRef<string | null>(null);

  const isPending = approve.isPending || reject.isPending;
  // Story 2.6 review patch P5: track which mutation was LAST invoked and
  // surface only its error.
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
    if (!approvalRequestIdRef.current) {
      approvalRequestIdRef.current = newRequestId();
    }
    approve.mutate(
      {
        staged_request_id: requestId,
        human_reasoning: 'inline approval',
        approval_request_id: approvalRequestIdRef.current,
      },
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
    if (!rejectionRequestIdRef.current) {
      rejectionRequestIdRef.current = newRequestId();
    }
    reject.mutate(
      {
        staged_request_id: requestId,
        human_reasoning: 'inline rejection',
        rejection_request_id: rejectionRequestIdRef.current,
      },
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
            Proposed change:
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>
            {proposedReasoning}
          </Typography>
          <Can cap="approve">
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
          </Can>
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
