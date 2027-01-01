import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Link as MuiLink,
  Skeleton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { useLocation } from 'react-router';
import { Link as RouterLink } from '../../ui/Link';
import { ProblemDetailsDisplay, IdCopy, operationLabel, unknownLabel } from '../../ui';
import { ApiError } from '../../api';
import type { RequestId } from '../../api';
import { useStagedWriteDetail } from './use-staged-write-detail';
import { StagedWriteProvenancePanel } from './StagedWriteProvenancePanel';
import { ProposedDiff } from './ProposedDiff';
import { ApproveDialog } from './ApproveDialog';
import { EditApproveDialog } from './EditApproveDialog';
import { RejectDialog } from './RejectDialog';
import { isEditableOperation } from './edit-approve-operations';
import { useCan } from '../../auth/use-can';

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Story 7.4 — single staged-write detail view (AC1, AC5, AC14).
 *
 * Composition order:
 *   1. <StagedWriteProvenancePanel>
 *   2. <ProposedDiff>
 *   3. Three action buttons (Approve, Edit-then-approve, Reject)
 *
 * Loading: MUI Skeleton.
 * Error (404 or other): <ProblemDetailsDisplay> + back link.
 * Terminal status: buttons disabled + read-only Alert.
 */
export interface StagedWriteDetailViewProps {
  /** ULID from the URL — validated for shape before fetching. */
  readonly id: string | undefined;
}

function malformedIdError(id: string | undefined): ApiError {
  return new ApiError({
    problem: {
      type: 'https://ancestry-manager.dev/errors/validation',
      title: 'Invalid request id',
      status: 400,
      detail: `The URL contains a malformed staged-write id (${id ?? '(missing)'}). Expected a 26-char Crockford ULID.`,
      instance: 'request:client-validation',
    },
    // Synthetic id — the malformed input never reached the server, so any
    // marker string is fine here for the error display.
    request_id: 'client-validation' as unknown as RequestId,
  });
}

export function StagedWriteDetailView({ id }: StagedWriteDetailViewProps) {
  const isValidId = typeof id === 'string' && ULID_PATTERN.test(id);
  const detailQuery = useStagedWriteDetail(isValidId ? id : undefined);

  // Capture inbound search string via the router (not `window.location`,
  // which is SSR-unsafe and bypasses router abstractions). The ref pins
  // the value at mount so subsequent navigate calls preserve the user's
  // original filter (UX 9.7) — even if the URL bar's search changes
  // during the detail view's lifetime.
  const location = useLocation();
  const returnSearchRef = useRef<string>(location.search);

  const canApprove = useCan('approve'); // Story 27.7

  const [approveOpen, setApproveOpen] = useState(false);
  const [editApproveOpen, setEditApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);

  // Story 7.4 Task 13 — keyboard shortcuts (a/r/e). Scoped to the document
  // but no-op when an interactive editing element has focus or any dialog
  // is open. Matches lowercased key so Shift+A is treated the same as 'a'.
  // Gating on `detail?.status === 'proposed'` (and NOT on `isSuccess`) keeps
  // shortcuts live during background refetches — `isSuccess` can briefly drop
  // while TanStack re-fetches even though the cached `data` is still present.
  useEffect(() => {
    if (!isValidId) return;
    const detail = detailQuery.data?.data;
    if (!detail || detail.status !== 'proposed') return;
    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
      if (target.isContentEditable) return true;
      const role = target.getAttribute('role');
      if (role === 'textbox' || role === 'combobox' || role === 'listbox') {
        return true;
      }
      return false;
    };
    const handleKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (approveOpen || editApproveOpen || rejectOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!canApprove) return; // Story 27.7: no approve/reject/edit shortcuts without `approve`
      const key = e.key.toLowerCase();
      if (key === 'a') {
        e.preventDefault();
        setApproveOpen(true);
      } else if (key === 'r') {
        e.preventDefault();
        setRejectOpen(true);
      } else if (key === 'e' && isEditableOperation(detail.operation)) {
        e.preventDefault();
        setEditApproveOpen(true);
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isValidId, detailQuery.data, approveOpen, editApproveOpen, rejectOpen, canApprove]);

  const editable = useMemo(() => {
    const op = detailQuery.data?.data.operation;
    return op !== undefined && isEditableOperation(op);
  }, [detailQuery.data]);

  if (!isValidId) {
    return (
      <Box>
        <Typography variant="h4" component="h1" gutterBottom>
          Staged write
        </Typography>
        <ProblemDetailsDisplay error={malformedIdError(id)} />
        <Box sx={{ mt: 2 }}>
          <MuiLink component={RouterLink} to="/review-queue">
            ← Back to review queue
          </MuiLink>
        </Box>
      </Box>
    );
  }

  if (detailQuery.isLoading) {
    return (
      <Box>
        <Typography variant="h4" component="h1" gutterBottom>
          Staged write
        </Typography>
        <Skeleton variant="rectangular" height={60} sx={{ mb: 2 }} />
        <Skeleton variant="rectangular" height={300} />
      </Box>
    );
  }

  if (detailQuery.isError) {
    // AC14: 5xx renders a "Try again" button that re-runs the query;
    // 404 (the not-found 4xx case) just gets a back link, since retrying
    // a deleted resource is pointless.
    const status = detailQuery.error instanceof ApiError ? detailQuery.error.problem.status : undefined;
    const isRetryable = status === undefined || status >= 500;
    return (
      <Box>
        <Typography variant="h4" component="h1" gutterBottom>
          Staged write
        </Typography>
        <ProblemDetailsDisplay error={detailQuery.error} />
        <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
          {isRetryable && (
            <Button
              variant="outlined"
              size="small"
              onClick={() => {
                void detailQuery.refetch();
              }}
            >
              Try again
            </Button>
          )}
          <MuiLink component={RouterLink} to="/review-queue">
            ← Back to review queue
          </MuiLink>
        </Stack>
      </Box>
    );
  }

  const detail = detailQuery.data?.data;
  if (!detail) {
    return null;
  }

  const isTerminal = detail.status !== 'proposed';

  return (
    <Box>
      {/* Rootline 2.0 (docs/ui/ui-rules.md §3): the change and its target by name; IDs behind the tag icons. */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 2, flexWrap: 'wrap' }}>
        <Typography variant="h4" component="h1" sx={{ m: 0 }}>
          {operationLabel(detail.operation)}
          {detail.target_entity ? `: ${detail.target_name || unknownLabel(detail.target_entity)}` : ''}
        </Typography>
        <IdCopy id={detail.request_id} size="medium" />
      </Box>

      <Box sx={{ mb: 3 }}>
        <StagedWriteProvenancePanel detail={detail} />
      </Box>

      <Box sx={{ mb: 3 }}>
        <ProposedDiff
          operation={detail.operation}
          payload={detail.payload}
          targetEntity={detail.target_entity}
          {...(detail.names ? { names: detail.names } : {})}
          body={detail.body}
        />
      </Box>

      {isTerminal ? (
        <Alert severity="info">
          This staged write is in a terminal state ({detail.status}) and cannot be acted on.
        </Alert>
      ) : !canApprove ? (
        <Alert severity="info">Only owners and editors can approve or reject proposals.</Alert>
      ) : (
        <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            color="primary"
            onClick={() => setApproveOpen(true)}
          >
            Approve
          </Button>
          {editable ? (
            <Button
              variant="outlined"
              color="primary"
              onClick={() => setEditApproveOpen(true)}
            >
              Edit then approve
            </Button>
          ) : (
            <Tooltip title="Editing this operation type isn't supported in v0.5 — approve, reject, or open the entity to edit directly afterwards.">
              <span>
                <Button variant="outlined" color="primary" disabled>
                  Edit then approve
                </Button>
              </span>
            </Tooltip>
          )}
          <Button
            variant="contained"
            color="error"
            onClick={() => setRejectOpen(true)}
          >
            Reject
          </Button>
        </Stack>
      )}

      <ApproveDialog
        open={approveOpen}
        onClose={() => setApproveOpen(false)}
        stagedRequestId={detail.request_id}
        targetEntity={detail.target_entity}
        returnSearch={returnSearchRef.current}
      />
      <EditApproveDialog
        open={editApproveOpen}
        onClose={() => setEditApproveOpen(false)}
        stagedRequestId={detail.request_id}
        targetEntity={detail.target_entity}
        operation={detail.operation}
        originalPayload={detail.payload}
        returnSearch={returnSearchRef.current}
      />
      <RejectDialog
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        stagedRequestId={detail.request_id}
        targetEntity={detail.target_entity}
        returnSearch={returnSearchRef.current}
      />
    </Box>
  );
}
