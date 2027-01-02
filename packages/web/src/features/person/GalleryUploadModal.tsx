import {
  Alert,
  Box,
  Button,
  Checkbox,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { useState } from 'react';
import { Icon } from '../../ui';
import {
  attachPortraitToPerson,
  attachToEntity,
  createAttachment,
  createAttachmentFieldsFromUpload,
  isBlobUpload,
  updateConclusion,
  uploadAttachment,
} from '../../api/entities';
import { newRequestId } from '../../api/types';
import { ACCEPT_ATTR, kindForFile } from './modals/upload-helpers';
import { KIND_RULES } from './modals/attachment-rules';
import { factLabel } from './FactCard';
import type { Conclusion } from './types';

/**
 * Story 21.6 — upload a picture or document to a person's gallery. Runs the
 * full chain in one batch, so it is approved together: upload_attachment →
 * create_attachment → attach_to_entity (role 'portrait' when used as the
 * profile photo, else 'other'), plus optionally attach_portrait_to_person
 * and update_conclusion (link to a fact). Returns the staged request ids.
 */
export function GalleryUploadModal({
  personId,
  facts,
  onClose,
  onStaged,
}: {
  personId: string;
  facts: readonly Conclusion[];
  onClose: () => void;
  onStaged: (requestIds: string[]) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState('');
  const [asPortrait, setAsPortrait] = useState(false);
  const [factId, setFactId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const kind = file ? kindForFile(file) : null;
  const tooBig = file && kind ? file.size > KIND_RULES[kind].hard_max : false;

  const save = async () => {
    if (!file || tooBig) return;
    setBusy(true);
    setError(null);
    const batch = `gallery-${newRequestId()}`;
    const staged: string[] = [];
    try {
      const up = (await uploadAttachment(file, newRequestId(), batch)).data;
      const created = await createAttachment(
        {
          ...createAttachmentFieldsFromUpload(up),
          original_filename: up.original_filename,
          _batch_id: batch,
        },
        newRequestId(),
      );
      staged.push(created.data.request_id);
      const attached = await attachToEntity(
        {
          target_entity: personId,
          attachment_id: up.attachment_id,
          role: asPortrait && up.kind === 'img' ? 'portrait' : 'other',
          ...(caption.trim() ? { caption: caption.trim() } : {}),
          _batch_id: batch,
        },
        newRequestId(),
      );
      staged.push(attached.data.request_id);
      // The role `portrait` above makes it the profile photo; the legacy
      // filename portrait is set too for a git upload (Story 26.4b: a blob
      // upload has no file under attachments/img/).
      if (asPortrait && up.kind === 'img' && up.local_path !== undefined && !isBlobUpload(up)) {
        const p = await attachPortraitToPerson({ person_id: personId, attachment_id: up.local_path.slice(up.local_path.lastIndexOf('/') + 1) }, newRequestId());
        if ('request_id' in p.data) staged.push(p.data.request_id);
      }
      const fact = facts.find((c) => c.id === factId);
      if (fact) {
        const linked = await updateConclusion(
          {
            entity_id: personId,
            conclusion_id: fact.id,
            attachment_ids: [...(fact.attachment_ids ?? []), up.attachment_id],
            _batch_id: batch,
          },
          newRequestId(),
        );
        staged.push(linked.data.request_id);
      }
      onStaged(staged);
    } catch (e) {
      if (staged.length > 0) onStaged(staged);
      setError((e as Error).message || 'Upload failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppDialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Add to gallery</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Box
          component="label"
          onDragOver={(e: React.DragEvent) => e.preventDefault()}
          onDrop={(e: React.DragEvent) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) setFile(f);
          }}
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 1,
            p: 3,
            border: '1px dashed var(--border-2)',
            borderRadius: 'var(--radius-md)',
            cursor: 'pointer',
            color: 'var(--fg-2)',
            '&:hover': { backgroundColor: 'var(--neutral-94)' },
          }}
        >
          <Icon name="upload_file" aria-hidden />
          <Typography variant="body2">{file ? file.name : 'Drop a picture or document here, or click to choose'}</Typography>
          <input
            type="file"
            hidden
            accept={ACCEPT_ATTR}
            aria-label="Choose a file"
            data-testid="gallery-upload-input"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Box>
        {tooBig && kind && (
          <Alert severity="error">This file is larger than the {Math.round(KIND_RULES[kind].hard_max / 1024 / 1024)} MB limit for this kind.</Alert>
        )}
        <TextField label="Caption" size="small" value={caption} onChange={(e) => setCaption(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
        {facts.length > 0 && (
          <TextField select size="small" label="Link to a fact (optional)" value={factId} onChange={(e) => setFactId(e.target.value)}>
            <MenuItem value="">None</MenuItem>
            {facts.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {factLabel(c)}
              </MenuItem>
            ))}
          </TextField>
        )}
        {kind === 'img' && (
          <FormControlLabel control={<Checkbox checked={asPortrait} onChange={(e) => setAsPortrait(e.target.checked)} />} label="Use as profile photo" />
        )}
        <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
          The upload is staged; approve it from the gallery or the Review queue.
        </Typography>
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={!file || !!tooBig || busy} data-testid="gallery-upload-save">
          {busy ? 'Uploading…' : 'Upload'}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
