import { Alert, Button, Checkbox, DialogActions, DialogContent, DialogTitle, List, ListItemButton, ListItemIcon, ListItemText, Stack, TextField, Typography } from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { searchEntities } from '../../api/search';

/**
 * Find sources by title or text and add the ticked ones to a collection.
 * Adding never changes the source itself.
 */
export function AddSourcesDialog({ existing, onClose, onAdd }: { existing: Set<string>; onClose: () => void; onAdd: (ids: string[]) => Promise<void> }) {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = text.trim();
  const hits = useQuery({
    queryKey: ['search', 'collection-add', q],
    queryFn: ({ signal }) => searchEntities({ text: q, limit: 100 }, { signal }),
    enabled: q.length >= 2,
  });
  const sources = (hits.data?.data.hits ?? []).filter((h) => h.type === 'source');
  const toggle = (id: string, name: string) =>
    setPicked((m) => {
      const n = new Map(m);
      if (n.has(id)) n.delete(id);
      else n.set(id, name);
      return n;
    });
  return (
    <AppDialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add sources</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField label="Search sources" placeholder="Title, name or words in the text" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          {q.length >= 2 && !hits.isLoading && sources.length === 0 && (
            <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
              No sources found.
            </Typography>
          )}
          <List dense sx={{ maxHeight: 360, overflow: 'auto' }} aria-label="Matching sources">
            {sources.map((s) => {
              const already = existing.has(s.id);
              const name = s.displayName ?? s.id;
              return (
                <ListItemButton key={s.id} onClick={() => !already && toggle(s.id, name)} disabled={already}>
                  <ListItemIcon sx={{ minWidth: 36 }}>
                    <Checkbox edge="start" size="small" checked={already || picked.has(s.id)} tabIndex={-1} disableRipple slotProps={{ input: { 'aria-label': name } }} />
                  </ListItemIcon>
                  <ListItemText primary={name} secondary={already ? 'Already in this collection' : undefined} />
                </ListItemButton>
              );
            })}
          </List>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="contained"
          disabled={busy || picked.size === 0}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onAdd([...picked.keys()]);
              onClose();
            } catch (e) {
              setError((e as Error).message || 'Could not add the sources');
            } finally {
              setBusy(false);
            }
          }}
        >
          {picked.size ? `Add ${picked.size} source${picked.size === 1 ? '' : 's'}` : 'Add'}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
