import { useState } from 'react';
import { Button } from '@mui/material';
import BookmarkAddIcon from '@mui/icons-material/BookmarkAdd';
import { SaveSmartGroupDialog } from './SaveSmartGroupDialog';
import { useCan } from '../../auth/use-can';

interface Props {
  query: string;
}

/**
 * Story 8.2 — "Save as Smart Group" button rendered on `/search` results.
 *
 * Disabled when the trimmed query is empty. Opens `<SaveSmartGroupDialog>`
 * for name + description input.
 */
export function SaveSmartGroupButton({ query }: Props) {
  const [open, setOpen] = useState(false);
  const trimmed = query.trim();
  const disabled = trimmed.length === 0;
  const canWrite = useCan('write');
  if (!canWrite) return null;

  return (
    <>
      <Button
        variant="outlined"
        size="small"
        startIcon={<BookmarkAddIcon />}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        Save as Smart Group
      </Button>
      {open && (
        <SaveSmartGroupDialog
          open={open}
          initialQuery={trimmed}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
