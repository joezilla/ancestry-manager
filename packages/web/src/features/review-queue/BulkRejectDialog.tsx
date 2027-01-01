import { useEffect, useRef, useState } from 'react';
import {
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
  bulkRejectStagedWrites,
  type BulkRejectStagedWritesResponse,
  type StagedWriteRowDto,
} from '../../api/entities';
import { ProblemDetailsDisplay } from '../../ui';
import { invalidatePersonQueries } from '../person/person-query-keys';
import { isPersonId } from './is-person-id';
import { useFullScreenDialog } from '../../ui/use-full-screen-dialog';

/**
 * Story 7.5 — bulk-reject dialog (AC5, AC11, AC12, AC14).
 *
 * Differences from `<BulkApproveDialog>`:
 *  - Reasoning is REQUIRED — Reject button disabled while trim is empty.
 *  - No canonical-store invalidations (reject doesn't change canonical
 *    rows); still invalidates per-Person `stagedWrites` so the Person
 *    page's panel reflects the reject.
 *  - The dialog itself IS the confirmation (UX 9.7) — no second modal.
 */
export interface BulkRejectDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly selectedIds: ReadonlySet<string>;
  readonly rowsById?: ReadonlyMap<string, StagedWriteRowDto>;
  readonly onSuccess: (response: BulkRejectStagedWritesResponse) => void;
}

export function BulkRejectDialog({
  open,
  onClose,
  selectedIds,
  rowsById,
  onSuccess,
}: BulkRejectDialogProps) {
  const fullScreen = useFullScreenDialog();
  const queryClient = useQueryClient();
  const [humanReasoning, setHumanReasoning] = useState('');

  const bulkRequestIdRef = useRef<string | null>(null);
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      bulkRequestIdRef.current = ulid();
      setHumanReasoning('');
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
  const reasoningValid = humanReasoning.trim().length > 0;

  const mutation = useMutation<
    Awaited<ReturnType<typeof bulkRejectStagedWrites>>,
    ApiError
  >({
    mutationFn: async () => {
      if (bulkRequestIdRef.current === null) {
        throw new Error('bulk_request_id not minted');
      }
      return bulkRejectStagedWrites({
        staged_request_ids: [...selectedIds],
        human_reasoning: humanReasoning.trim(),
        bulk_request_id: bulkRequestIdRef.current,
      });
    },
    onSuccess: (result) => {
      if (!mountedRef.current) return;

      void queryClient.invalidateQueries({ queryKey: ['review-queue'] });

      // Per AC12: skip entity-cache invalidations for reject (canonical
      // unchanged), but invalidate Person `stagedWrites` for each affected
      // Person so the Person page panel updates.
      const response = result.data;
      const rejectedItems = response.per_item.filter((p) => p.status === 'rejected');
      const seenPersons = new Set<string>();
      for (const item of rejectedItems) {
        const row = rowsById?.get(item.staged_request_id);
        const target = row?.target_entity;
        if (target && isPersonId(target) && !seenPersons.has(target)) {
          seenPersons.add(target);
          invalidatePersonQueries(queryClient, target);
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

  return (
    <Dialog fullScreen={fullScreen} open={open} onClose={handleClose} fullWidth maxWidth="sm">
      <DialogTitle>Reject {count} staged write{count === 1 ? '' : 's'}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Rejecting will mark these writes as <em>rejected</em> in their staging
          files. The canonical store is not changed.
        </Typography>
        <TextField
          label="Reasoning (required)"
          placeholder="Why are you rejecting these proposals? (required)"
          value={humanReasoning}
          onChange={(e) => setHumanReasoning(e.target.value)}
          fullWidth
          multiline
          required
          minRows={2}
          disabled={mutation.isPending}
        />
        {mutation.isPending && (
          <Box sx={{ mt: 2 }}>
            <LinearProgress aria-label="bulk reject in progress" />
            <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
              Rejecting {count} writes…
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
          <Button
            onClick={handleSubmit}
            variant="outlined"
            disabled={count === 0 || !reasoningValid}
          >
            Try again
          </Button>
        )}
        <Button
          onClick={handleSubmit}
          variant="contained"
          color="error"
          disabled={mutation.isPending || count === 0 || !reasoningValid}
        >
          Reject {count}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
