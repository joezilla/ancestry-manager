import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { useNavigate } from '../../ui/useAppNavigate';
import { ulid } from 'ulid';
import type { ApiError } from '../../api';
import {
  rejectStagedWrite,
  type StagedWriteDetailDto,
} from '../../api/entities';
import { ProblemDetailsDisplay } from '../../ui';
import { stagedWriteQueryKey } from './use-staged-write-detail';
import { invalidatePersonQueries } from '../person/person-query-keys';
import { isPersonId } from './is-person-id';
import { useFullScreenDialog } from '../../ui/use-full-screen-dialog';

/**
 * Story 7.4 — Reject dialog (AC10, AC11, AC12).
 *
 * Reasoning is REQUIRED — Save is disabled while the field is empty or
 * whitespace-only. Per UX 9.7: "a bulk-reject with reason confirms once
 * because reasoning is required" — single-item reject is similarly
 * confirmed-via-reasoning. The dialog itself IS the confirmation; no
 * extra "Are you sure?" modal.
 */
export interface RejectDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly stagedRequestId: string;
  readonly targetEntity: string | null;
  readonly returnSearch?: string;
}

interface RejectMutationArgs {
  staged_request_id: string;
  human_reasoning: string;
  rejection_request_id: string;
}


export function RejectDialog({
  open,
  onClose,
  stagedRequestId,
  targetEntity,
  returnSearch,
}: RejectDialogProps) {
  const fullScreen = useFullScreenDialog();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [reasoning, setReasoning] = useState('');

  const rejectionRequestIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (open) {
      rejectionRequestIdRef.current = ulid();
      setReasoning('');
    }
  }, [open]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const detailKey = stagedWriteQueryKey(stagedRequestId);

  const mutation = useMutation<
    Awaited<ReturnType<typeof rejectStagedWrite>>,
    ApiError,
    RejectMutationArgs,
    { previousDetail: unknown; previousLists: Array<[readonly unknown[], unknown]> }
  >({
    mutationFn: (args) => rejectStagedWrite(args),
    onMutate: async (args) => {
      await queryClient.cancelQueries({ queryKey: detailKey });
      await queryClient.cancelQueries({ queryKey: ['review-queue'] });
      const previousDetail = queryClient.getQueryData(detailKey);
      queryClient.setQueryData(detailKey, (old: unknown) => {
        if (!old || typeof old !== 'object' || !('data' in old)) return old;
        const wrapper = old as { data: StagedWriteDetailDto; request_id: string };
        return {
          ...wrapper,
          data: {
            ...wrapper.data,
            status: 'rejected' as const,
            human_decision: 'reject' as const,
            human_reasoning: args.human_reasoning,
            updated: new Date().toISOString(),
            updated_by: { kind: 'human' as const },
          },
        };
      });
      // AC11: optimistically flip the matching row in any cached
      // `['review-queue', ...]` list. Snapshot for rollback.
      const previousLists: Array<[readonly unknown[], unknown]> = [];
      const listEntries = queryClient.getQueriesData({ queryKey: ['review-queue'] });
      for (const [key, value] of listEntries) {
        previousLists.push([key, value]);
        queryClient.setQueryData(key, (old: unknown) => {
          if (!old || typeof old !== 'object') return old;
          const o = old as { data?: { rows?: Array<Record<string, unknown>> } };
          const rows = o.data?.rows;
          if (!Array.isArray(rows)) return old;
          const next = rows.map((r) =>
            r.request_id === stagedRequestId
              ? { ...r, status: 'rejected', human_decision: 'reject' }
              : r,
          );
          return { ...o, data: { ...o.data, rows: next } };
        });
      }
      return { previousDetail, previousLists };
    },
    onError: (_err, _args, context) => {
      if (context?.previousDetail !== undefined) {
        queryClient.setQueryData(detailKey, context.previousDetail);
      }
      if (context?.previousLists) {
        for (const [key, value] of context.previousLists) {
          queryClient.setQueryData(key, value);
        }
      }
    },
    onSuccess: () => {
      // AC12: invalidate review queue + this detail. Do NOT invalidate the
      // entity cache (canonical record didn't change). DO still invalidate
      // Person staged-writes panel if target is a Person — the reject is
      // visible there.
      void queryClient.invalidateQueries({ queryKey: ['review-queue'] });
      void queryClient.invalidateQueries({ queryKey: detailKey });
      if (targetEntity !== null && isPersonId(targetEntity)) {
        // invalidatePersonQueries already covers `stagedWrites` along with
        // detail, backlinks, list, recentEdits.
        invalidatePersonQueries(queryClient, targetEntity);
      }
      if (!mountedRef.current) return;
      const search = returnSearch ?? location.search ?? '';
      // Push, so Back returns to the detail you just decided (docs/ui/ui-rules.md §2.5).
      navigate(`/review-queue${search}`);
    },
  });

  const trimmed = reasoning.trim();
  const canSubmit = trimmed.length > 0 && !mutation.isPending;

  const handleReject = () => {
    if (rejectionRequestIdRef.current === null || !canSubmit) return;
    mutation.mutate({
      staged_request_id: stagedRequestId,
      human_reasoning: trimmed,
      rejection_request_id: rejectionRequestIdRef.current,
    });
  };

  const handleClose = () => {
    if (mutation.isPending) return;
    onClose();
  };

  return (
    <Dialog fullScreen={fullScreen} open={open} onClose={handleClose} fullWidth maxWidth="sm">
      <DialogTitle>Reject staged write</DialogTitle>
      <DialogContent>
        <Box sx={{ pt: 1 }}>
          <TextField
            label="Reasoning (required)"
            placeholder="Why are you rejecting this proposal? (required)"
            value={reasoning}
            onChange={(e) => setReasoning(e.target.value)}
            fullWidth
            multiline
            minRows={3}
            disabled={mutation.isPending}
            required
          />
        </Box>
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
        <Button
          onClick={handleReject}
          variant="contained"
          color="error"
          disabled={!canSubmit}
          startIcon={mutation.isPending ? <CircularProgress size={16} /> : undefined}
        >
          Reject
        </Button>
      </DialogActions>
    </Dialog>
  );
}
