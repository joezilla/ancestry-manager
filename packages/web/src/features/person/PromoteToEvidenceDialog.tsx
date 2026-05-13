import { useRef, useState } from 'react';
import {
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
  type SelectChangeEvent,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createEvidence, type ClaimSurety } from '../../api/entities';
import { newRequestId, type RequestId } from '../../api';
import { EntityLink, ProblemDetailsDisplay } from '../../ui';
import { invalidatePersonQueries } from './person-query-keys';

/**
 * Story 6.4 — single-action promote-tag_match-to-Evidence dialog.
 *
 * Renders a small modal with:
 *   - read-only Source + Person links,
 *   - a "Matched on tag(s): …" caption (server-computed intersection),
 *   - a multiline `<TextField>` for the Evidence statement (required),
 *   - a `<Select>` for surety (default `medium`).
 *
 * Submit calls `POST /api/create_evidence` (existing op) — the Evidence
 * is staged per FR60. The parent BacklinksPanel renders an inline
 * `<PendingReviewChip>` on the originating row using the request_id this
 * dialog returns via `onStaged`. On approval, the Evidence materializes
 * the explicit `[[source:S-...]]` ref; the next index pass picks it up as
 * an explicit backlink and the tag_match row is suppressed by the query's
 * NOT EXISTS dedup.
 *
 * Error path: 4xx Problem-Details from the server renders inline (the
 * draft is preserved so the user can retry). The dialog stays open.
 */

const STATEMENT_MAX_LENGTH = 1000;

export interface PromoteToEvidenceDialogProps {
  readonly open: boolean;
  readonly sourceId: string;
  readonly sourceDisplayName: string | null;
  readonly sourceTags: string[];
  readonly matchedTags: string[];
  readonly personId: string;
  readonly personDisplayName: string | null;
  readonly onClose: () => void;
  /**
   * Called after the server confirms the Evidence has been staged. The
   * `requestId` is the staged write's id (echoed in the response body) — the
   * panel uses it to render a `<PendingReviewChip>` inline on the row. The
   * `sourceId` is forwarded so the panel knows which row to update without
   * threading more state.
   */
  readonly onStaged: (requestId: string, sourceId: string) => void;
}

export function PromoteToEvidenceDialog({
  open,
  sourceId,
  sourceDisplayName,
  sourceTags,
  matchedTags,
  personId,
  personDisplayName,
  onClose,
  onStaged,
}: PromoteToEvidenceDialogProps) {
  const queryClient = useQueryClient();
  const [statement, setStatement] = useState('');
  const [surety, setSurety] = useState<ClaimSurety>('medium');
  // P4 review patch: stable request_id allocated once per dialog mount.
  // A retry-after-flaky-network with the same id hits the server's
  // `processed_requests` dedupe table and returns the original write's
  // result instead of staging a duplicate Evidence. Mirrors the
  // PendingReviewChip pattern. The parent unmounts this component on
  // close, so each fresh open gets a fresh id.
  const requestIdRef = useRef<RequestId>(newRequestId());

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await createEvidence(
        {
          target_source_id: sourceId,
          subject_refs: [personId],
          statement: statement.trim(),
          surety,
        },
        requestIdRef.current,
      );
      return res.data;
    },
    onSuccess: (data) => {
      // Invalidate the person's caches so the next render of the panel
      // reflects any new staged-writes state. The panel itself drives the
      // inline PendingReviewChip via local state seeded by onStaged().
      invalidatePersonQueries(queryClient, personId);
      // P10 review patch: do NOT call setStatement('') / setSurety('medium')
      // after onStaged — the parent flips `openFor` to null in response,
      // which unmounts this component. The state resets would warn in dev
      // mode and are dead writes in prod. The parent's remount on next
      // open creates fresh state.
      onStaged(data.request_id, sourceId);
    },
  });

  const trimmedLength = statement.trim().length;
  const canSubmit = trimmedLength > 0 && trimmedLength <= STATEMENT_MAX_LENGTH && !mutation.isPending;

  function handleSubmit(): void {
    if (!canSubmit) return;
    mutation.mutate();
  }

  function handleClose(): void {
    if (mutation.isPending) return;
    // Preserve the draft locally — only reset on successful submit. If the
    // user reopens after closing, they'd start fresh because the component
    // remounts (parent's `openFor` flips back to null). That's fine; v0.5
    // doesn't promise cross-open persistence.
    onClose();
  }

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
      <DialogTitle>Promote to Evidence claim</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Stage a new Evidence claim linking this Source to this Person. The
            Evidence enters the review queue and materializes the explicit
            link on approval (FR60).
          </Typography>

          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="body2" sx={{ minWidth: 64 }}>
              Source:
            </Typography>
            <EntityLink id={sourceId} displayName={sourceDisplayName} />
          </Stack>

          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="body2" sx={{ minWidth: 64 }}>
              Person:
            </Typography>
            <EntityLink id={personId} displayName={personDisplayName} />
          </Stack>

          {matchedTags.length > 0 && (
            <Stack
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center', flexWrap: 'wrap' }}
            >
              <Typography variant="body2" sx={{ minWidth: 64 }}>
                Matched on:
              </Typography>
              {matchedTags.map((t) => (
                <Chip key={t} label={t} size="small" variant="outlined" />
              ))}
            </Stack>
          )}

          {sourceTags.length > 0 && (
            <Typography variant="caption" color="text.secondary">
              Source has {sourceTags.length} tag{sourceTags.length === 1 ? '' : 's'} in total.
            </Typography>
          )}

          <TextField
            label="Evidence statement"
            placeholder="e.g. This photograph depicts Otto Reppot circa 1900 in Cologne."
            multiline
            minRows={3}
            maxRows={8}
            fullWidth
            required
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            // MUI v9 — `inputProps` is deprecated; use `slotProps.htmlInput`.
            slotProps={{ htmlInput: { maxLength: STATEMENT_MAX_LENGTH } }}
            helperText={`${trimmedLength}/${STATEMENT_MAX_LENGTH} characters`}
            disabled={mutation.isPending}
            // Story 6.4 a11y: TextField's `name` lets test queries reach the
            // input by accessible-name.
            name="statement"
          />

          <FormControl size="small" sx={{ minWidth: 160 }} disabled={mutation.isPending}>
            <InputLabel id="promote-surety-label">Surety</InputLabel>
            <Select
              labelId="promote-surety-label"
              label="Surety"
              value={surety}
              onChange={(e: SelectChangeEvent) => setSurety(e.target.value as ClaimSurety)}
            >
              <MenuItem value="negligible">negligible</MenuItem>
              <MenuItem value="low">low</MenuItem>
              <MenuItem value="medium">medium</MenuItem>
              <MenuItem value="high">high</MenuItem>
            </Select>
          </FormControl>

          {mutation.isError && (
            <ProblemDetailsDisplay error={mutation.error} />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button
          onClick={handleSubmit}
          variant="contained"
          disabled={!canSubmit}
          startIcon={mutation.isPending ? <CircularProgress size={14} color="inherit" /> : null}
        >
          Stage Evidence
        </Button>
      </DialogActions>
    </Dialog>
  );
}
