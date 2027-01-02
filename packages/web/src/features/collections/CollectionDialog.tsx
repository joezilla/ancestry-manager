import { Alert, Button, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from '@mui/material';
import { AppDialog, DIALOG_FORM_STYLE } from '../../ui/AppDialog';
import { useState } from 'react';
import type { CollectionNode } from '../../api/collections';

/** Create or edit a collection: title, description and (when editing) where it sits. */
export interface CollectionFormValue {
  title: string;
  description: string;
  parent_id: string | null;
}

export function CollectionDialog({
  heading,
  submitLabel,
  initial,
  parents,
  onClose,
  onSubmit,
}: {
  heading: string;
  submitLabel: string;
  initial?: Partial<CollectionFormValue>;
  /** When given, the dialog offers "Inside" (collections it may move into). */
  parents?: CollectionNode[];
  onClose: () => void;
  onSubmit: (v: CollectionFormValue) => Promise<void>;
}) {
  const [v, setV] = useState<CollectionFormValue>({ title: initial?.title ?? '', description: initial?.description ?? '', parent_id: initial?.parent_id ?? null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <AppDialog open onClose={onClose} fullWidth maxWidth="sm">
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
            setError((err as Error).message || 'Could not save the collection');
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle>{heading}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label="Title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} autoFocus required slotProps={{ htmlInput: { maxLength: 200 } }} />
            {parents && (
              <TextField select label="Inside" value={v.parent_id ?? ''} onChange={(e) => setV({ ...v, parent_id: e.target.value || null })}>
                <MenuItem value="">Top level</MenuItem>
                {parents.map((p) => (
                  <MenuItem key={p.id} value={p.id}>
                    {p.title}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField label="Description (optional, Markdown)" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} multiline minRows={3} />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !v.title.trim()} data-testid="collection-dialog-save">
            {submitLabel}
          </Button>
        </DialogActions>
      </form>
    </AppDialog>
  );
}
