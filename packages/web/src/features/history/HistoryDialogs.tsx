import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useState } from 'react';
import { ApiError } from '../../api';
import { previewSnapshotSlug } from '../../api/snapshots';

const problemText = (e: unknown, fallback: string) => (e instanceof ApiError ? (e.problem.detail ?? e.message) : (e as Error).message) || fallback;

/** ui-rules §4.4 — dialogs with a form are full screen below `sm` (review 29.2). */
function usePhone(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down('sm'));
}

/**
 * Story 29.2 (AC24) — take a snapshot of main, or of the branch the tab views
 * (`at`): a title and why. The name it will get is shown as you type; a name
 * already taken (on another commit) is said under the title.
 */
export function NewSnapshotDialog({ at = null, onClose, onSubmit }: { at?: string | null; onClose: () => void; onSubmit: (title: string, reasoning: string) => Promise<void> }) {
  const phone = usePhone();
  const of = at ?? 'main';
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const slug = previewSnapshotSlug(title);
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="sm" aria-labelledby="new-snapshot-title" data-testid="new-snapshot-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim() || !why.trim()) return;
          setBusy(true);
          setError(null);
          setTitleError(null);
          try {
            await onSubmit(title.trim(), why.trim());
            onClose();
          } catch (err) {
            if (err instanceof ApiError && (err.problem as { code?: string }).code === 'snapshot_exists') setTitleError('A snapshot with this name already exists');
            else if (err instanceof ApiError && (err.problem as { code?: string }).code === 'invalid_title') setTitleError('Use letters or numbers in the title');
            else setError(problemText(err, 'The snapshot could not be taken'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle id="new-snapshot-title" sx={{ overflowWrap: 'anywhere' }}>
          New snapshot of {of}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Title"
              value={title}
              onChange={(e) => (setTitle(e.target.value), setTitleError(null))}
              autoFocus
              required
              error={!!titleError}
              helperText={titleError ?? (slug ? `Name: snap/${slug}` : 'A short name for this point, e.g. Before the census import')}
              slotProps={{ htmlInput: { maxLength: 200, 'data-testid': 'snapshot-title' } }}
            />
            <TextField
              label="Why keep this point?"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              required
              multiline
              minRows={2}
              slotProps={{ htmlInput: { maxLength: 2000, 'data-testid': 'snapshot-reasoning' } }}
            />
            <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
              Keeps {at ? `the branch ${at}` : 'main'} exactly as it is now. You can open it later, read only, and compare any record with main.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !title.trim() || !why.trim()} data-testid="snapshot-save">
            Take snapshot
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Story 29.4's "New branch from main", moved here from Settings. */
export function NewBranchDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (name: string) => Promise<void> }) {
  const phone = usePhone();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="sm" aria-labelledby="new-branch-title" data-testid="new-branch-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy(true);
          setError(null);
          try {
            await onSubmit(name.trim());
            onClose();
          } catch (err) {
            setError(problemText(err, 'The branch could not be made'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle id="new-branch-title">New branch from main</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Branch name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
              helperText="Letters, numbers, dashes and slashes, e.g. test-letters or import/census"
              slotProps={{ htmlInput: { 'data-testid': 'branch-name' } }}
            />
            <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
              Changes on a branch stay there; main, your research, is not touched. The new branch opens at once.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !name.trim()} data-testid="branch-save">
            New branch from main
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
