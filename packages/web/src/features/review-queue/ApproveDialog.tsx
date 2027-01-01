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
  approveStagedWrite,
  type StagedWriteDetailDto,
} from '../../api/entities';
import { ProblemDetailsDisplay } from '../../ui';
import { stagedWriteQueryKey } from './use-staged-write-detail';
import { invalidatePersonQueries } from '../person/person-query-keys';
import { isPersonId } from './is-person-id';
import { useFullScreenDialog } from '../../ui/use-full-screen-dialog';

/**
 * Story 7.4 — Approve dialog for the single staged-write detail page.
 *
 * Behavior (AC6, AC11, AC12):
 *   - Mints `approval_request_id` ULID once per `open=true` transition (idempotency).
 *   - Optional reasoning; defaults to `'approved'` when blank (UX 9.6 line 970).
 *   - Optimistic update: snapshot + flip status to `approved` immediately;
 *     roll back on Problem-Details error.
 *   - On success: invalidate caches per AC12; navigate back to /review-queue
 *     preserving the prior search string.
 *   - On Problem-Details error: render inline; keep dialog open.
 */
export interface ApproveDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly stagedRequestId: string;
  readonly targetEntity: string | null;
  /**
   * The current search string (?...) the user came from. Captured on the
   * detail-view mount so we can navigate back preserving any review-queue
   * filter state (UX 9.7 — never throw away the user's filter).
   */
  readonly returnSearch?: string;
}

interface ApproveMutationArgs {
  staged_request_id: string;
  human_reasoning: string;
  approval_request_id: string;
}

export function ApproveDialog({
  open,
  onClose,
  stagedRequestId,
  targetEntity,
  returnSearch,
}: ApproveDialogProps) {
  const fullScreen = useFullScreenDialog();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [reasoning, setReasoning] = useState('');

  // Mint a fresh approval_request_id once per dialog OPEN transition (AC6).
  // Reset on close so a future open gets a new ULID.
  const approvalRequestIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (open) {
      approvalRequestIdRef.current = ulid();
      setReasoning('');
    }
  }, [open]);

  // Track mount status so `onSuccess` doesn't force-navigate after the user
  // has already moved away (which would yank them back to /review-queue).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const detailKey = stagedWriteQueryKey(stagedRequestId);

  const mutation = useMutation<
    Awaited<ReturnType<typeof approveStagedWrite>>,
    ApiError,
    ApproveMutationArgs,
    { previousDetail: unknown; previousLists: Array<[readonly unknown[], unknown]> }
  >({
    mutationFn: (args) => approveStagedWrite(args),
    onMutate: async (args) => {
      // Cancel any in-flight queries for the detail key so they don't race
      // with the optimistic state.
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
            status: 'approved' as const,
            human_decision: 'approve' as const,
            human_reasoning: args.human_reasoning,
            updated: new Date().toISOString(),
            updated_by: { kind: 'human' as const },
          },
        };
      });
      // AC11: optimistically mark the matching row in any cached
      // `['review-queue', ...]` list as approved. Snapshot per-key for
      // rollback on error.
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
              ? { ...r, status: 'approved', human_decision: 'approve' }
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
      // AC12 cache invalidations.
      void queryClient.invalidateQueries({ queryKey: ['review-queue'] });
      void queryClient.invalidateQueries({ queryKey: detailKey });
      if (targetEntity !== null) {
        void queryClient.invalidateQueries({ queryKey: ['entity', targetEntity] });
        if (isPersonId(targetEntity)) {
          // Reuse the canonical Person helpers — already invalidates
          // `stagedWrites`, `detail`, `backlinks`, `list`, `recentEdits`.
          invalidatePersonQueries(queryClient, targetEntity);
        }
      }
      // Skip navigation if the user already left the page — onSuccess
      // forcibly redirecting from an unmounted component is hostile UX.
      if (!mountedRef.current) return;
      // Preserve the inbound filter URL (UX 9.7).
      const search = returnSearch ?? location.search ?? '';
      // Push, so Back returns to the detail you just decided (docs/ui/ui-rules.md §2.5).
      navigate(`/review-queue${search}`);
    },
  });

  const handleApprove = () => {
    if (approvalRequestIdRef.current === null) return;
    const trimmed = reasoning.trim();
    mutation.mutate({
      staged_request_id: stagedRequestId,
      human_reasoning: trimmed.length > 0 ? trimmed : 'approved',
      approval_request_id: approvalRequestIdRef.current,
    });
  };

  const handleClose = () => {
    if (mutation.isPending) return;
    onClose();
  };

  return (
    <Dialog fullScreen={fullScreen} open={open} onClose={handleClose} fullWidth maxWidth="sm">
      <DialogTitle>Approve staged write</DialogTitle>
      <DialogContent>
        <Box sx={{ pt: 1 }}>
          <TextField
            label="Reasoning (optional)"
            placeholder="Reasoning (optional). Defaults to 'approved' if blank."
            value={reasoning}
            onChange={(e) => setReasoning(e.target.value)}
            fullWidth
            multiline
            minRows={2}
            disabled={mutation.isPending}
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
          onClick={handleApprove}
          variant="contained"
          color="primary"
          disabled={mutation.isPending}
          startIcon={mutation.isPending ? <CircularProgress size={16} /> : undefined}
        >
          Approve
        </Button>
      </DialogActions>
    </Dialog>
  );
}
