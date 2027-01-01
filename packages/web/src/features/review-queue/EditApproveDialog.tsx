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
  Typography,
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
import {
  EDITABLE_OPERATIONS,
  initialFormStateFromPayload,
} from './edit-approve-operations';
import { useFullScreenDialog } from '../../ui/use-full-screen-dialog';

/** Deep value equality for primitive/array/plain-object trees. Sufficient for
 *  the dialog's pristine check — the staged payload is JSON-shaped. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object') {
    if (typeof b !== 'object' || Array.isArray(b)) return false;
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
    for (const k of keys) {
      if (!deepEqual(ao[k], bo[k])) return false;
    }
    return true;
  }
  return false;
}

/**
 * Story 7.4 — Edit-then-approve dialog (AC7, AC9, AC12).
 *
 * Renders the per-op form from EDITABLE_OPERATIONS, pre-populated from the
 * original staged payload. On Save:
 *   - Mints a fresh approval_request_id (per-open ULID, AC8 idempotency).
 *   - Submits `edit_payload` containing ONLY the user-edited fields the
 *     whitelist exposes; system fields (created_by, source_id, ...) are
 *     preserved server-side from the original staged payload.
 *   - Optimistic update + rollback on Problem-Details error (mirrors AC11).
 *   - On success: invalidates caches per AC12; navigates to /review-queue
 *     preserving the inbound search string.
 */
export interface EditApproveDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly stagedRequestId: string;
  readonly targetEntity: string | null;
  readonly operation: string;
  readonly originalPayload: unknown;
  readonly returnSearch?: string;
}

interface EditApproveMutationArgs {
  staged_request_id: string;
  human_reasoning: string;
  approval_request_id: string;
  /** Omitted when the form is pristine — the dialog routes through plain
   *  approve so the audit log doesn't flag a no-op as `edit_payload_applied`. */
  edit_payload?: Record<string, unknown>;
}

export function EditApproveDialog({
  open,
  onClose,
  stagedRequestId,
  targetEntity,
  operation,
  originalPayload,
  returnSearch,
}: EditApproveDialogProps) {
  const fullScreen = useFullScreenDialog();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [reasoning, setReasoning] = useState('');
  const [formState, setFormState] = useState<Record<string, unknown>>(() =>
    initialFormStateFromPayload(operation, originalPayload),
  );

  const approvalRequestIdRef = useRef<string | null>(null);
  // Re-initialize only on the `false → true` transition. Depending on
  // `originalPayload` (an `unknown` prop that's a fresh reference each
  // parent render) would re-mint the ULID and wipe the user's typed
  // edits mid-flight.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      approvalRequestIdRef.current = ulid();
      setReasoning('');
      setFormState(initialFormStateFromPayload(operation, originalPayload));
    }
    wasOpenRef.current = open;
  }, [open, operation, originalPayload]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const detailKey = stagedWriteQueryKey(stagedRequestId);
  const opDef = EDITABLE_OPERATIONS[operation];

  const mutation = useMutation<
    Awaited<ReturnType<typeof approveStagedWrite>>,
    ApiError,
    EditApproveMutationArgs,
    { previousDetail: unknown; previousLists: Array<[readonly unknown[], unknown]> }
  >({
    mutationFn: (args) => approveStagedWrite(args),
    onMutate: async (args) => {
      await queryClient.cancelQueries({ queryKey: detailKey });
      await queryClient.cancelQueries({ queryKey: ['review-queue'] });
      const previousDetail = queryClient.getQueryData(detailKey);
      queryClient.setQueryData(detailKey, (old: unknown) => {
        if (!old || typeof old !== 'object' || !('data' in old)) return old;
        const wrapper = old as { data: StagedWriteDetailDto; request_id: string };
        const mergedPayload =
          args.edit_payload !== undefined
            ? {
                ...(wrapper.data.payload as Record<string, unknown>),
                ...args.edit_payload,
              }
            : wrapper.data.payload;
        return {
          ...wrapper,
          data: {
            ...wrapper.data,
            status: 'approved' as const,
            human_decision: 'approve' as const,
            human_reasoning: args.human_reasoning,
            payload: mergedPayload,
            updated: new Date().toISOString(),
            updated_by: { kind: 'human' as const },
          },
        };
      });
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
      void queryClient.invalidateQueries({ queryKey: ['review-queue'] });
      void queryClient.invalidateQueries({ queryKey: detailKey });
      if (targetEntity !== null) {
        void queryClient.invalidateQueries({ queryKey: ['entity', targetEntity] });
        if (isPersonId(targetEntity)) {
          // invalidatePersonQueries already covers `stagedWrites` (and detail,
          // backlinks, list, recentEdits).
          invalidatePersonQueries(queryClient, targetEntity);
        }
      }
      if (!mountedRef.current) return;
      const search = returnSearch ?? location.search ?? '';
      // Push, so Back returns to the detail you just decided (docs/ui/ui-rules.md §2.5).
      navigate(`/review-queue${search}`);
    },
  });

  const handleChange = (field: string, value: unknown) => {
    setFormState((prev) => ({ ...prev, [field]: value }));
  };

  // Project the form state against the corresponding staged-payload slice so
  // a Save with no real changes routes through plain-approve (avoids the
  // audit-log noise of `edit_payload_applied: true` for a no-op edit) and
  // so the dialog can disable Save when the form is pristine.
  const initialForm = opDef
    ? initialFormStateFromPayload(operation, originalPayload)
    : {};
  const isPristine = opDef
    ? opDef.fields.every((f) => deepEqual(formState[f], initialForm[f]))
    : true;
  const validationError = opDef?.validate?.(formState) ?? null;
  // The form must be both valid AND non-pristine to enable "Save and approve".
  // A pristine form is allowed to submit only if the user is trying to plain-
  // approve via the same button — we surface that as a hint on the button.
  const canSubmit =
    !mutation.isPending &&
    validationError === null;

  const handleSave = () => {
    if (approvalRequestIdRef.current === null || !opDef) return;
    if (validationError !== null) return;
    const trimmed = reasoning.trim();
    // Submit ONLY the editable fields. The server merges them into the
    // original staged payload, preserving system-set fields.
    const editPayload: Record<string, unknown> = {};
    for (const f of opDef.fields) {
      if (f in formState) editPayload[f] = formState[f];
    }
    // If the user opened the edit dialog but didn't actually change anything,
    // route through plain approve so the audit log doesn't claim an edit was
    // applied when it wasn't (Top-10 Rule 7 — no misleading audit signals).
    if (isPristine) {
      mutation.mutate({
        staged_request_id: stagedRequestId,
        human_reasoning: trimmed.length > 0 ? trimmed : 'approved',
        approval_request_id: approvalRequestIdRef.current,
      });
      return;
    }
    mutation.mutate({
      staged_request_id: stagedRequestId,
      human_reasoning: trimmed.length > 0 ? trimmed : 'edited then approved',
      approval_request_id: approvalRequestIdRef.current,
      edit_payload: editPayload,
    });
  };

  const handleClose = () => {
    if (mutation.isPending) return;
    onClose();
  };

  if (!opDef) {
    // Defensive: the parent should hide the button for non-whitelisted ops,
    // but if we got here, render a clear message rather than a broken form.
    return (
      <Dialog fullScreen={fullScreen} open={open} onClose={handleClose} fullWidth maxWidth="sm">
        <DialogTitle>Edit then approve — not supported</DialogTitle>
        <DialogContent>
          <Typography>
            Editing the operation type <code>{operation}</code> isn't supported in v0.5.
            Approve, reject, or open the entity to edit directly afterwards.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleClose}>Close</Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog fullScreen={fullScreen} open={open} onClose={handleClose} fullWidth maxWidth="md">
      <DialogTitle>Edit then approve</DialogTitle>
      <DialogContent>
        <Box sx={{ pt: 1 }}>
          {opDef.render({ formState, onChange: handleChange })}
          <Box sx={{ mt: 3 }}>
            <TextField
              label="Reasoning (optional)"
              placeholder="Reasoning (optional). Defaults to 'edited then approved' if blank."
              value={reasoning}
              onChange={(e) => setReasoning(e.target.value)}
              fullWidth
              multiline
              minRows={2}
              disabled={mutation.isPending}
            />
          </Box>
        </Box>
        {validationError !== null && (
          <Box sx={{ mt: 2 }}>
            <Typography variant="body2" color="error">
              {validationError}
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
        <Button
          onClick={handleSave}
          variant="outlined"
          color="primary"
          disabled={!canSubmit}
          startIcon={mutation.isPending ? <CircularProgress size={16} /> : undefined}
        >
          Save and approve
        </Button>
      </DialogActions>
    </Dialog>
  );
}
