import {
  Button,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { ProblemDetailsDisplay } from '../../ui';
import { useDeleteSmartGroup } from './use-smart-group-mutations';
import { useToastStore } from './use-toast-store';

interface Props {
  open: boolean;
  id: string;
  name: string;
  onClose: () => void;
  onDeleted: () => void;
}

/**
 * Story 8.2 — destructive confirmation dialog. The git-history mention is
 * intentional per AC20: reminds the user the action is auditable
 * (project-context.md Top-10 Rule 10).
 */
export function DeleteSmartGroupConfirm({ open, id, name, onClose, onDeleted }: Props) {
  const del = useDeleteSmartGroup(id);
  const pushToast = useToastStore((s) => s.push);

  const handleDelete = () => {
    del.mutate(undefined, {
      onSuccess: () => {
        pushToast('Deleted.');
        onDeleted();
      },
    });
  };

  return (
    <AppDialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Delete Smart Group?</DialogTitle>
      <DialogContent>
        <DialogContentText>
          Delete Smart Group <strong>{name}</strong>? This commits the deletion
          to the data repo&rsquo;s git history.
        </DialogContentText>
        {del.isError && <ProblemDetailsDisplay error={del.error} />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={del.isPending}>
          Cancel
        </Button>
        <Button onClick={handleDelete} color="error" disabled={del.isPending}>
          {del.isPending ? 'Deleting…' : 'Delete'}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
