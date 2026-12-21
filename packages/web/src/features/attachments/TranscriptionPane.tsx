import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Icon, Markdown, MARKDOWN_HINT } from '../../ui';
import { apiPost } from '../../api/client';
import { HUMAN_UI_PROVENANCE_HEADERS } from '../../api/entities';
import { newRequestId } from '../../api/types';

/**
 * The transcription of a document (PDF, scan, letter), kept on the
 * Attachment itself as Markdown. Read beside the document; edit in place.
 * Your edits apply at once (agents' transcriptions arrive as proposals).
 */
export function saveTranscription(attachmentId: string, transcription: string, language: string | null) {
  return apiPost(
    '/api/update_attachment_transcription',
    { attachment_id: attachmentId, transcription, language, direct_execute: true },
    { headers: HUMAN_UI_PROVENANCE_HEADERS, request_id: newRequestId() },
  );
}

export function TranscriptionPane({ attachmentId, text, language }: { attachmentId: string; text: string; language: string | null }) {
  const qc = useQueryClient();
  const has = text.trim().length > 0;
  const [editing, setEditing] = useState(!has);
  const [draft, setDraft] = useState(text);
  const [lang, setLang] = useState(language ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveTranscription(attachmentId, draft, lang.trim() || null);
      await qc.invalidateQueries({ queryKey: ['attachment', attachmentId] });
      setEditing(false);
    } catch (e) {
      setError((e as Error).message || 'Could not save the transcription');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box data-testid="transcription-pane" sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
        <Icon name="subject" style={{ fontSize: 18, color: 'var(--fg-3)' }} />
        <Typography variant="body2" sx={{ fontWeight: 600, flex: 1 }}>
          Transcription
          {language && !editing && (
            <Typography component="span" variant="caption" sx={{ color: 'var(--fg-3)', ml: 1, fontWeight: 400 }}>
              {language}
            </Typography>
          )}
        </Typography>
        {!editing && (
          <Button size="small" startIcon={<Icon name="edit" />} onClick={() => (setDraft(text), setLang(language ?? ''), setEditing(true))} data-testid="transcription-edit">
            Edit
          </Button>
        )}
      </Box>
      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 1 }}>
          {error}
        </Alert>
      )}
      {editing ? (
        <Stack spacing={1.5} sx={{ flex: 1, minHeight: 0 }}>
          <TextField
            multiline
            minRows={14}
            maxRows={28}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Type what the document says, as written. Markdown works: **bold**, headings, lists…"
            slotProps={{ htmlInput: { 'data-testid': 'transcription-input', 'aria-label': 'Transcription', style: { fontFamily: 'var(--font-mono)', fontSize: 13, lineHeight: 1.55 } } }}
            helperText={MARKDOWN_HINT}
          />
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <TextField size="small" label="Language" placeholder="nl, de, Early Modern Dutch…" value={lang} onChange={(e) => setLang(e.target.value)} sx={{ width: 220 }} slotProps={{ htmlInput: { maxLength: 60 } }} />
            <Box sx={{ flex: 1 }} />
            {has && (
              <Button size="small" onClick={() => setEditing(false)} disabled={busy}>
                Cancel
              </Button>
            )}
            <Button size="small" variant="contained" onClick={() => void save()} disabled={busy || draft === text && (lang.trim() || null) === (language ?? null)} data-testid="transcription-save">
              Save
            </Button>
          </Stack>
        </Stack>
      ) : (
        <Box sx={{ overflowY: 'auto', maxHeight: '72vh', pr: 1, fontFamily: 'var(--font-serif, Georgia, serif)' }} data-testid="transcription-text">
          <Markdown>{text}</Markdown>
        </Box>
      )}
    </Box>
  );
}
