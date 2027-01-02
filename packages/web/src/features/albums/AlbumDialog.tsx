import { Button, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from '@mui/material';
import { AppDialog, DIALOG_FORM_STYLE } from '../../ui/AppDialog';
import { useState } from 'react';
import type { AlbumKind } from '../../api/photos';

/** Epic 24 — create or edit an album's title, kind, date range and description. */
export interface AlbumFormValue {
  title: string;
  kind: AlbumKind;
  date_range: string;
  description: string;
}

export function AlbumDialog({
  open,
  heading,
  initial,
  submitLabel,
  onClose,
  onSubmit,
}: {
  open: boolean;
  heading: string;
  initial?: Partial<AlbumFormValue>;
  submitLabel: string;
  onClose: () => void;
  onSubmit: (v: AlbumFormValue) => Promise<void>;
}) {
  const [v, setV] = useState<AlbumFormValue>({
    title: initial?.title ?? '',
    kind: initial?.kind ?? 'family-history',
    date_range: initial?.date_range ?? '',
    description: initial?.description ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <AppDialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <form
        style={DIALOG_FORM_STYLE}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!v.title.trim()) return;
          setBusy(true);
          setError(null);
          try {
            await onSubmit({ ...v, title: v.title.trim() });
            onClose();
          } catch (err) {
            setError((err as Error).message || 'Could not save the album');
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle>{heading}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label="Title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} autoFocus required slotProps={{ htmlInput: { maxLength: 200 } }} />
            <Stack direction="row" spacing={2}>
              <TextField select label="Kind" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as AlbumKind })} sx={{ minWidth: 200 }}>
                <MenuItem value="family-history">Family history</MenuItem>
                <MenuItem value="personal">My own photos</MenuItem>
                <MenuItem value="other">Other</MenuItem>
              </TextField>
              <TextField label="Years (optional)" placeholder="1920s–1950s" value={v.date_range} onChange={(e) => setV({ ...v, date_range: e.target.value })} sx={{ flex: 1 }} slotProps={{ htmlInput: { maxLength: 100 } }} />
            </Stack>
            <TextField label="Description (optional, Markdown)" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} multiline minRows={3} />
            {error && <TextField error value={error} disabled variant="standard" />}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !v.title.trim()} data-testid="album-dialog-save">
            {submitLabel}
          </Button>
        </DialogActions>
      </form>
    </AppDialog>
  );
}
