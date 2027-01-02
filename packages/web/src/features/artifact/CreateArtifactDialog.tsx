import { useState } from 'react';
import {
  Box,
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { ulid } from 'ulid';
import { ProblemDetailsDisplay } from '../../ui';
import { newRequestId } from '../../api';
import { useCreateArtifact } from './use-create-artifact';
import { PersonPicker } from './PersonPicker';

/**
 * Story 4.1 — Create-artifact dialog.
 *
 * Two required fields: `description` + `current_custodian_id`. Optional:
 * `display_name` (falls back to "Untitled artifact" server-side),
 * `artifact_type`.
 *
 * Mints `AR-<ULID>` client-side via ulid() (Story 35.5: the artifact prefix;
 * earlier versions minted `A-`, which stays valid) so the post-save navigation can
 * route directly to the new artifact's detail page without waiting for the
 * server to settle and return the id. Server validates the EV-ish prefix
 * pattern and rejects malformed inputs (same P3 lesson as Story 3.3).
 */
export interface CreateArtifactDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /**
   * Fired after the SPA receives a staged-write response. The dialog
   * forwards the client-minted artifact_id so the parent can navigate.
   */
  readonly onCreated: (artifactId: string, requestId: string) => void;
}

function newArtifactIdClientSide(): string {
  return `AR-${ulid()}`;
}

export function CreateArtifactDialog({ open, onClose, onCreated }: CreateArtifactDialogProps) {
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [artifactType, setArtifactType] = useState('');
  const [custodianId, setCustodianId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const create = useCreateArtifact();

  function resetForm(): void {
    setDisplayName('');
    setDescription('');
    setArtifactType('');
    setCustodianId(null);
    setSubmitError(null);
  }

  async function handleSave(): Promise<void> {
    setSubmitError(null);
    const trimmedDescription = description.trim();
    if (trimmedDescription.length === 0) {
      setSubmitError('Description is required.');
      return;
    }
    if (custodianId === null) {
      setSubmitError('Current custodian is required.');
      return;
    }
    const artifactId = newArtifactIdClientSide();
    const requestId = newRequestId();
    try {
      const result = await create.mutateAsync({
        args: {
          description: trimmedDescription,
          current_custodian_id: custodianId,
          artifact_id: artifactId,
          ...(displayName.trim() ? { display_name: displayName.trim() } : {}),
          ...(artifactType.trim() ? { artifact_type: artifactType.trim() } : {}),
        },
        requestId,
      });
      onCreated(artifactId, result.data.request_id);
      resetForm();
    } catch {
      // Surfaces via create.error below.
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void handleSave();
    }
  }

  function handleClose(): void {
    if (create.isPending) return;
    resetForm();
    onClose();
  }

  return (
    <AppDialog open={open} onClose={handleClose} fullWidth maxWidth="sm" onKeyDown={handleKeyDown}>
      <DialogTitle>Add a new artifact</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            Heirlooms, photographs, documents, medals — anything physical worth tracking.
          </Typography>
          <TextField
            label="Display name (optional)"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            helperText="A short name. Defaults to &ldquo;Untitled artifact&rdquo;."
            fullWidth
            autoFocus
          />
          <TextField
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            multiline
            minRows={3}
            helperText="What is this? Physical characteristics, inscriptions, distinguishing features."
            fullWidth
          />
          <TextField
            label="Artifact type (optional)"
            value={artifactType}
            onChange={(e) => setArtifactType(e.target.value)}
            helperText="e.g., medal, bible, photograph, letter, jewelry."
            fullWidth
          />
          <PersonPicker
            label="Current custodian"
            required
            value={custodianId}
            onChange={setCustodianId}
            helperText="The Person who currently holds this artifact."
          />
          {submitError && (
            <Typography variant="body2" color="error" role="alert">
              {submitError}
            </Typography>
          )}
          {create.isError && (
            <Box>
              <ProblemDetailsDisplay error={create.error} />
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} disabled={create.isPending}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={() => void handleSave()}
          disabled={create.isPending}
          aria-label="save artifact"
        >
          Save (⌘↵)
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
