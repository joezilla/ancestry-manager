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
import type { SmartGroupDetail, UpdateSmartGroupArgs } from '../../api/smart-groups';
import { ProblemDetailsDisplay } from '../../ui';
import { useUpdateSmartGroup } from './use-smart-group-mutations';
import { useToastStore } from './use-toast-store';

interface Props {
  open: boolean;
  detail: SmartGroupDetail;
  onClose: () => void;
}

/**
 * Story 8.2 — edit dialog. Patches name / description / query.text. Save is
 * disabled until at least one field differs from the loaded detail (`isDirty`).
 */
export function EditSmartGroupDialog({ open, detail, onClose }: Props) {
  const [name, setName] = useState(detail.name);
  const [description, setDescription] = useState(detail.description ?? '');
  const [queryText, setQueryText] = useState(detail.query.text);
  const update = useUpdateSmartGroup(detail.id);
  const pushToast = useToastStore((s) => s.push);

  const isDirty =
    name.trim() !== detail.name ||
    description !== (detail.description ?? '') ||
    queryText !== detail.query.text;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isDirty || name.trim().length === 0) return;
    const patch: UpdateSmartGroupArgs = {};
    if (name.trim() !== detail.name) patch.name = name.trim();
    if (description !== (detail.description ?? '')) patch.description = description;
    if (queryText !== detail.query.text) patch.query = { text: queryText };
    update.mutate(patch, {
      onSuccess: () => {
        pushToast('Updated.');
        onClose();
      },
    });
  };

  return (
    <AppDialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <form style={DIALOG_FORM_STYLE} onSubmit={handleSubmit}>
        <DialogTitle>Edit Smart Group</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Name"
              required
              fullWidth
              value={name}
              onChange={(e) => setName(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 200 } }}
            />
            <TextField
              label="Description"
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
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 1024 } }}
              helperText="FTS5 syntax: phrase, AND/OR/NOT, joh* prefix, grouping."
            />
            {update.isError && <ProblemDetailsDisplay error={update.error} />}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={update.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={!isDirty || name.trim().length === 0 || update.isPending}
          >
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </form>
    </AppDialog>
  );
}
