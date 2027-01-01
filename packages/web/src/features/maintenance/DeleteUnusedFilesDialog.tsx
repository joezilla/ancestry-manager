import { useEffect, useState } from 'react';
import { Box, Button, Checkbox, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, Typography } from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { ProblemDetailsDisplay } from '../../ui';
import type { UnreferencedBlob } from '../../api/blob-maintenance';
import { formatBytes } from './format';

/**
 * Story 26.4b — confirm-and-delete for unused stored files (absorbs the
 * 15-4 modal: the files, their total size, and a checkbox that must be ticked
 * before Delete is enabled). The server re-checks every file at deletion time.
 */
export function DeleteUnusedFilesDialog({
  open,
  files,
  pending,
  error,
  upstreamNote,
  labelOf,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  /** A snapshot taken when the dialog opened: exactly these are confirmed and sent. */
  files: readonly UnreferencedBlob[];
  pending: boolean;
  error: unknown;
  /** What the delete is checked against (or that there is no upstream). */
  upstreamNote?: string | undefined;
  /** Story 32.7 — how to name a file in the list (default: its fingerprint). */
  labelOf?: ((f: UnreferencedBlob) => string) | undefined;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [understood, setUnderstood] = useState(false);
  // Review fix: never open pre-confirmed (the dialog stays mounted between deletes).
  useEffect(() => {
    if (open) setUnderstood(false);
  }, [open]);
  const total = files.reduce((s, f) => s + f.size, 0);
  const close = () => {
    setUnderstood(false);
    onCancel();
  };
  return (
    <AppDialog open={open} onClose={pending ? undefined : close} maxWidth="sm" fullWidth aria-labelledby="delete-unused-title">
      <DialogTitle id="delete-unused-title">
        Delete {files.length} unused {files.length === 1 ? 'file' : 'files'} ({formatBytes(total)})?
      </DialogTitle>
      <DialogContent>
        <DialogContentText>
          These files are in the blob store, but no record, open proposal or pending upload uses them, and none was used in the last grace period. Each is checked again just before it is deleted; anything that gained a use is kept. A report of the clean-up is committed to the data repo&rsquo;s git history.
        </DialogContentText>
        <Box component="ul" sx={{ maxHeight: 240, overflow: 'auto', pl: 2, my: 2, fontFamily: labelOf ? undefined : 'var(--font-mono)', fontSize: 'var(--text-label, 0.8rem)' }} data-testid="delete-unused-list">
          {files.map((f) => (
            <li key={f.sha256}>
              {labelOf ? labelOf(f) : `${f.sha256.slice(0, 12)}…`} · {formatBytes(f.size)}
              {f.age_days !== undefined ? ` · stored ${f.age_days} days ago` : ''}
            </li>
          ))}
        </Box>
        {upstreamNote && (
          <DialogContentText sx={{ mb: 1 }} data-testid="delete-unused-upstream">
            {upstreamNote}
          </DialogContentText>
        )}
        <FormControlLabel
          control={<Checkbox checked={understood} onChange={(e) => setUnderstood(e.target.checked)} disabled={pending} />}
          label="I understand these files will be permanently deleted from the blob store"
        />
        {error !== null && error !== undefined && <ProblemDetailsDisplay error={error} />}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
          Total: {formatBytes(total)}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={pending}>
          Cancel
        </Button>
        <Button color="error" variant="contained" disabled={!understood || pending || files.length === 0} onClick={onConfirm}>
          {pending ? 'Deleting…' : `Delete ${files.length} ${files.length === 1 ? 'file' : 'files'}`}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
