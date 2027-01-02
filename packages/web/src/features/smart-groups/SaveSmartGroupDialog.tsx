import { useState } from 'react';
import {
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
} from '@mui/material';
import { AppDialog, DIALOG_FORM_STYLE } from '../../ui/AppDialog';
import { useNavigate } from '../../ui/useAppNavigate';
import { ProblemDetailsDisplay } from '../../ui';
import { useCreateSmartGroup } from './use-smart-group-mutations';
import { useToastStore } from './use-toast-store';

interface Props {
  open: boolean;
  initialQuery: string;
  onClose: () => void;
}

/**
 * Story 8.2 — "Save as Smart Group" dialog rendered on `/search` results.
 *
 * Pre-fills the active search query into `query.text`. On Save: creates the
 * SG, invalidates the sidebar/list queries, and navigates to the new SG's
 * detail page. No optimistic update (project-context.md Framework Rules).
 */
export function SaveSmartGroupDialog({ open, initialQuery, onClose }: Props) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const create = useCreateSmartGroup();
  const pushToast = useToastStore((s) => s.push);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length === 0) return;
    create.mutate(
      {
        name: name.trim(),
        ...(description.length > 0 ? { description } : {}),
        query: { text: initialQuery },
      },
      {
        onSuccess: (result) => {
          // P6 review patch: emit toast through the global store so it
          // survives the navigate-away that follows immediately.
          pushToast('Smart Group saved.');
          onClose();
          setName('');
          setDescription('');
          navigate(`/smart-groups/${result.smart_group_id}`);
        },
      },
    );
  };

  return (
    <AppDialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <form style={DIALOG_FORM_STYLE} onSubmit={handleSubmit}>
        <DialogTitle>Save as Smart Group</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Name"
              required
              autoFocus
              fullWidth
              value={name}
              onChange={(e) => setName(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 200 } }}
              helperText="Shown in the sidebar and on the Smart Groups list."
            />
            <TextField
              label="Description (optional)"
              fullWidth
              multiline
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 2000 } }}
            />
            <TextField
              label="Query"
              fullWidth
              value={initialQuery}
              disabled
              helperText="The search query you saved. Edit later from the Smart Group page."
            />
            {create.isError && <ProblemDetailsDisplay error={create.error} />}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={create.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={name.trim().length === 0 || create.isPending}
          >
            {create.isPending ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </form>
    </AppDialog>
  );
}
