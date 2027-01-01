import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ulid } from 'ulid';
import type { ApiError } from '../../api';
import {
  bulkApproveStagedWrites,
  type BulkApproveStagedWritesResponse,
  type StagedWriteRowDto,
} from '../../api/entities';
import { ProblemDetailsDisplay } from '../../ui';
import { invalidatePersonQueries } from '../person/person-query-keys';
import { isPersonId } from './is-person-id';
import { SpotCheckModal } from './SpotCheckModal';
import type { ReviewQueueFilter } from './use-review-queue-filter-store';
import { useFullScreenDialog } from '../../ui/use-full-screen-dialog';

const SPOT_CHECK_THRESHOLD = 50;
const DEFAULT_REASONING = 'approved in bulk';

/**
 * Story 7.5 — bulk-approve dialog (AC4, AC11, AC12, AC14).
 *
 * Behaviour:
 *  - `bulk_request_id` minted once per `open: false → true` transition
 *    (mirror Story 7.4 P-HIGH-2 pattern — `wasOpenRef` guard).
 *  - Reasoning is OPTIONAL; defaults to `'approved in bulk'` when blank.
 *  - LinearProgress (indeterminate) while pending — AC11 says no optimistic
 *    UI; the user waits for server confirmation, and 30–90s deserves a real
 *    progress affordance, not a spinner.
 *  - Spot-check alert appears at count ≥ 50 (UX 9.6); dismissable.
 *  - On success: parent's `onSuccess(response)` callback fires; this dialog
 *    invalidates `['review-queue']` and per-entity caches per AC12.
 *  - Mounted-ref guard: skip side-effects if the dialog unmounted mid-flight
 *    (Story 7.4 P-MEDIUM-4 fix).
 */
export interface BulkApproveDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** Set of staged_request_id ULIDs to act on. */
  readonly selectedIds: ReadonlySet<string>;
  /**
   * Map from staged_request_id to its row (used to invalidate per-entity
   * caches once the mutation lands). Optional; if absent, only the
   * `['review-queue']` invalidation runs.
   */
  readonly rowsById?: ReadonlyMap<string, StagedWriteRowDto>;
  /**
   * Called once on a successful response so the parent can show a toast.
   * Receives the full server response (per-item failures included).
   */
  readonly onSuccess: (response: BulkApproveStagedWritesResponse) => void;
  /**
   * Current review-queue filter — used by the embedded `<SpotCheckModal>`.
   * The modal samples from the filter, not the selection (AC6).
   */
  readonly filter: ReviewQueueFilter;
}

export function BulkApproveDialog({
  open,
  onClose,
  selectedIds,
  rowsById,
  onSuccess,
  filter,
}: BulkApproveDialogProps) {
  const fullScreen = useFullScreenDialog();
  const queryClient = useQueryClient();
  const [humanReasoning, setHumanReasoning] = useState('');
  const [spotCheckAlertDismissed, setSpotCheckAlertDismissed] = useState(false);
  const [spotCheckOpen, setSpotCheckOpen] = useState(false);

  // Mint a stable bulk_request_id once per open transition.
  const bulkRequestIdRef = useRef<string | null>(null);
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      bulkRequestIdRef.current = ulid();
      setHumanReasoning('');
      setSpotCheckAlertDismissed(false);
      setSpotCheckOpen(false);
    }
    wasOpenRef.current = open;
  }, [open]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const count = selectedIds.size;

  const mutation = useMutation<
    Awaited<ReturnType<typeof bulkApproveStagedWrites>>,
    ApiError
  >({
    mutationFn: async () => {
      if (bulkRequestIdRef.current === null) {
        throw new Error('bulk_request_id not minted');
      }
      const trimmed = humanReasoning.trim();
      return bulkApproveStagedWrites({
        staged_request_ids: [...selectedIds],
        human_reasoning: trimmed.length > 0 ? trimmed : DEFAULT_REASONING,
        bulk_request_id: bulkRequestIdRef.current,
      });
    },
    onSuccess: (result) => {
      if (!mountedRef.current) return;

      // AC12: invalidate the review-queue list.
      void queryClient.invalidateQueries({ queryKey: ['review-queue'] });

      // Per-entity invalidations for the approved items.
      const response = result.data;
      const approvedItems = response.per_item.filter((p) => p.status === 'approved');
      const seenEntities = new Set<string>();
      for (const item of approvedItems) {
        const row = rowsById?.get(item.staged_request_id);
        const target = row?.target_entity;
        if (target && !seenEntities.has(target)) {
          seenEntities.add(target);
          void queryClient.invalidateQueries({ queryKey: ['entity', target] });
          if (isPersonId(target)) {
            invalidatePersonQueries(queryClient, target);
          }
        }
      }

      onSuccess(response);
      onClose();
    },
    onError: () => {
      // Mint a fresh bulk_request_id after a failure so retry isn't blocked
      // by the server's idempotency cache returning the cached failure
      // aggregate.
      bulkRequestIdRef.current = ulid();
    },
  });

  const handleSubmit = () => {
    mutation.mutate();
  };

  const handleClose = () => {
    if (mutation.isPending) return;
    onClose();
  };

  const showSpotCheckAlert =
    count >= SPOT_CHECK_THRESHOLD && !spotCheckAlertDismissed && !spotCheckOpen;

  return (
    <>
      <Dialog fullScreen={fullScreen} open={open} onClose={handleClose} fullWidth maxWidth="sm">
        <DialogTitle>Approve {count} staged write{count === 1 ? '' : 's'}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            These will commit to the canonical store in chunked git commits
            (≤ 50 per commit). This operation may take up to 90 seconds for
            500 items.
          </Typography>

          {showSpotCheckAlert && (
            <Alert
              severity="info"
              sx={{ mb: 2 }}
              action={
                <Box sx={{ display: 'flex', gap: 1 }}>
                  <Button
                    color="inherit"
                    size="small"
                    onClick={() => setSpotCheckOpen(true)}
                  >
                    Spot-check 30
                  </Button>
                  <Button
                    color="inherit"
                    size="small"
                    onClick={() => setSpotCheckAlertDismissed(true)}
                  >
                    Dismiss
                  </Button>
                </Box>
              }
            >
              Consider running Spot-check 30 first — UX 9.6: any bulk action ≥
              50 items offers a SpotCheck option.
            </Alert>
          )}

          <TextField
            label="Reasoning (optional)"
            placeholder='Reasoning (optional). Defaults to "approved in bulk" if blank.'
            value={humanReasoning}
            onChange={(e) => setHumanReasoning(e.target.value)}
            fullWidth
            multiline
            minRows={2}
            disabled={mutation.isPending}
          />

          {mutation.isPending && (
            <Box sx={{ mt: 2 }}>
              <LinearProgress aria-label="bulk approve in progress" />
              <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                Approving {count} writes…
              </Typography>
            </Box>
          )}
          {mutation.isError && (
            <Box sx={{ mt: 2 }}>
              <ProblemDetailsDisplay error={mutation.error} />
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={handleClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          {mutation.isError && !mutation.isPending && (
            <Button onClick={handleSubmit} variant="outlined">
              Try again
            </Button>
          )}
          <Button
            onClick={handleSubmit}
            variant="contained"
            color="primary"
            disabled={mutation.isPending || count === 0}
          >
            Approve {count}
          </Button>
        </DialogActions>
      </Dialog>
      <SpotCheckModal
        open={spotCheckOpen}
        onClose={() => setSpotCheckOpen(false)}
        filter={filter}
      />
    </>
  );
}
