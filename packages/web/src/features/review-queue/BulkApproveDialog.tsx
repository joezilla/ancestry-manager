import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, LinearProgress, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ulid } from 'ulid';
import type { ApiError } from '../../api';
import {
  bulkApproveStagedWrites,
  type BulkApproveStagedWritesResponse,
  type StagedWriteRowDto,
} from '../../api/entities';
import { ConfirmDialog, ProblemDetailsDisplay } from '../../ui';
import { invalidatePersonQueries } from '../person/person-query-keys';
import { isPersonId } from '../../ui/record-ids';
import { SpotCheckModal } from './SpotCheckModal';
import type { ReviewQueueFilter } from './review-queue-filter';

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
  const queryClient = useQueryClient();
  const [spotCheckAlertDismissed, setSpotCheckAlertDismissed] = useState(false);
  const [spotCheckOpen, setSpotCheckOpen] = useState(false);

  // Mint a stable bulk_request_id once per open transition.
  const bulkRequestIdRef = useRef<string | null>(null);
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      bulkRequestIdRef.current = ulid();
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
    ApiError,
    string
  >({
    mutationFn: async (humanReasoning) => {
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


  const showSpotCheckAlert =
    count >= SPOT_CHECK_THRESHOLD && !spotCheckAlertDismissed && !spotCheckOpen;

  return (
    <>
      <ConfirmDialog
        open={open}
        title={`Approve ${count} staged write${count === 1 ? '' : 's'}`}
        reason={{ required: false, placeholder: 'Reasoning (optional). Defaults to "approved in bulk" if blank.', minRows: 2, autoFocus: false, maxLength: 4000 }}
        confirmLabel={`Approve ${count}`}
        confirmDisabled={count === 0}
        busy={mutation.isPending}
        onClose={onClose}
        onConfirm={(text) => mutation.mutate(text)}
        extraActions={(text) =>
          mutation.isError && !mutation.isPending ? (
            <Button onClick={() => mutation.mutate(text)} variant="outlined" sx={{ minHeight: 40 }}>
              Try again
            </Button>
          ) : null
        }
        after={
          <>
            {mutation.isPending && (
              <Box>
                <LinearProgress aria-label="bulk approve in progress" />
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                  Approving {count} writes…
                </Typography>
              </Box>
            )}
            {mutation.isError && <ProblemDetailsDisplay error={mutation.error} />}
          </>
        }
      >
        <Typography variant="body2" color="text.secondary">
          These will commit to the canonical store in chunked git commits
          (≤ 50 per commit). This operation may take up to 90 seconds for
          500 items.
        </Typography>

        {showSpotCheckAlert && (
          <Alert
            severity="info"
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
      </ConfirmDialog>
      <SpotCheckModal
        open={spotCheckOpen}
        onClose={() => setSpotCheckOpen(false)}
        filter={filter}
      />
    </>
  );
}
