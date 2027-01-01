import { Alert, Box, Button, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Icon, Markdown, MARKDOWN_HINT } from '../../ui';
import { apiGet, apiPost } from '../../api/client';
import { HUMAN_UI_PROVENANCE_HEADERS } from '../../api/entities';
import { newRequestId } from '../../api/types';
import { useCan } from '../../auth/use-can';

/**
 * A document's text, beside the document: the transcription (as written,
 * kept on the Attachment) and its translations (one Markdown file per
 * language code). Read in tabs, edit in place; your edits apply at once
 * (agents' versions arrive as proposals).
 */

export interface TranslationRef {
  language: string;
  path: string;
  updated?: string;
}

const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** 'en' → 'English', 'en-GB' → 'British English'; the code itself if unknown. */
export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
    return name && name.toLowerCase() !== code.toLowerCase() ? name : code;
  } catch {
    return code;
  }
}

export function saveTranscription(attachmentId: string, transcription: string, language: string | null) {
  return apiPost(
    '/api/update_attachment_transcription',
    { attachment_id: attachmentId, transcription, language, direct_execute: true },
    { headers: HUMAN_UI_PROVENANCE_HEADERS, request_id: newRequestId() },
  );
}

export function saveTranslation(attachmentId: string, language: string, translation: string) {
  return apiPost(
    '/api/update_attachment_translation',
    { attachment_id: attachmentId, language, translation, direct_execute: true },
    { headers: HUMAN_UI_PROVENANCE_HEADERS, request_id: newRequestId() },
  );
}

const ADD = '__add';

export function TranscriptionPane({
  attachmentId,
  text,
  language,
  translations = [],
}: {
  attachmentId: string;
  text: string;
  language: string | null;
  translations?: TranslationRef[];
}) {
  const [tab, setTab] = useState<string>('transcription');
  const canWrite = useCan('write');
  const current = tab === 'transcription' || (tab === ADD && canWrite) || translations.some((t) => t.language === tab) ? tab : 'transcription';
  return (
    <Box data-testid="transcription-pane" sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      <Tabs
        value={current}
        onChange={(_, v: string) => setTab(v)}
        variant="scrollable"
        scrollButtons="auto"
        sx={{ minHeight: 36, mb: 1.5, borderBottom: '1px solid var(--border-1)', '& .MuiTab-root': { minHeight: 36, py: 0.5, textTransform: 'none' } }}
        aria-label="Transcription and translations"
      >
        <Tab
          value="transcription"
          data-testid="text-tab-transcription"
          label={
            <span>
              Transcription
              {language && (
                <Typography component="span" variant="caption" sx={{ color: 'var(--fg-3)', ml: 0.75 }}>
                  {language}
                </Typography>
              )}
            </span>
          }
        />
        {translations.map((t) => (
          <Tab
            key={t.language}
            value={t.language}
            data-testid={`text-tab-${t.language}`}
            label={
              <span>
                {languageName(t.language)}
                <Typography component="span" variant="caption" sx={{ color: 'var(--fg-3)', ml: 0.75, fontFamily: 'var(--font-mono)' }}>
                  {t.language}
                </Typography>
              </span>
            }
          />
        ))}
        {canWrite && (
          <Tab value={ADD} data-testid="text-tab-add" icon={<Icon name="add" style={{ fontSize: 16 }} />} iconPosition="start" label="Translation" />
        )}
      </Tabs>

      {current === 'transcription' ? (
        <TextEditor
          key={`t-${attachmentId}`}
          kind="transcription"
          initialText={text}
          initialLanguage={language ?? ''}
          onSave={(t, lang) => saveTranscription(attachmentId, t, lang.trim() || null)}
          attachmentId={attachmentId}
        />
      ) : current === ADD ? (
        <TextEditor
          key={`add-${attachmentId}`}
          kind="new-translation"
          initialText=""
          initialLanguage=""
          taken={translations.map((t) => t.language)}
          onSave={async (t, lang) => {
            await saveTranslation(attachmentId, lang.trim(), t);
            setTab(lang.trim());
          }}
          attachmentId={attachmentId}
        />
      ) : (
        <TranslationTab key={`${attachmentId}-${current}`} attachmentId={attachmentId} language={current} onRemoved={() => setTab('transcription')} />
      )}
    </Box>
  );
}

function TranslationTab({ attachmentId, language, onRemoved }: { attachmentId: string; language: string; onRemoved: () => void }) {
  const q = useQuery({
    queryKey: ['attachment', attachmentId, 'translation', language],
    queryFn: ({ signal }) => apiGet<{ language: string; text: string }>(`/api/attachments/${encodeURIComponent(attachmentId)}/translations/${encodeURIComponent(language)}`, { signal }),
  });
  if (q.isLoading) return <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>Loading…</Typography>;
  if (q.isError) return <Alert severity="error">Could not load the {languageName(language)} translation.</Alert>;
  return (
    <TextEditor
      kind="translation"
      initialText={q.data?.data.text ?? ''}
      initialLanguage={language}
      onSave={(t) => saveTranslation(attachmentId, language, t)}
      onRemove={async () => {
        await saveTranslation(attachmentId, language, '');
        onRemoved();
      }}
      attachmentId={attachmentId}
    />
  );
}

function TextEditor({
  kind,
  initialText,
  initialLanguage,
  taken = [],
  onSave,
  onRemove,
  attachmentId,
}: {
  kind: 'transcription' | 'translation' | 'new-translation';
  initialText: string;
  initialLanguage: string;
  taken?: string[];
  onSave: (text: string, language: string) => Promise<unknown>;
  onRemove?: () => Promise<unknown>;
  attachmentId: string;
}) {
  const qc = useQueryClient();
  const canWrite = useCan('write');
  const has = initialText.trim().length > 0;
  const [editing, setEditing] = useState(!has);
  const [draft, setDraft] = useState(initialText);
  const [lang, setLang] = useState(initialLanguage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isNew = kind === 'new-translation';
  const langError =
    isNew && lang.trim() && !LANGUAGE_CODE.test(lang.trim())
      ? 'Use a language code: en, de, nl, en-GB…'
      : isNew && taken.includes(lang.trim())
        ? 'That language already has a translation'
        : null;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['attachment', attachmentId] });
      setEditing(false);
    } catch (e) {
      setError((e as Error).message || 'Could not save');
    } finally {
      setBusy(false);
    }
  };
  const unchanged = draft === initialText && lang === initialLanguage;
  const placeholder =
    kind === 'transcription'
      ? 'Type what the document says, as written. Markdown works: **bold**, headings, lists…'
      : 'The translation, in Markdown.';

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 1 }}>
          {error}
        </Alert>
      )}
      {editing && canWrite ? (
        <Stack spacing={1.5} sx={{ flex: 1, minHeight: 0 }}>
          {isNew && (
            <TextField
              size="small"
              label="Language code"
              placeholder="en"
              value={lang}
              onChange={(e) => setLang(e.target.value.trim())}
              error={!!langError}
              helperText={langError ?? (LANGUAGE_CODE.test(lang) ? languageName(lang) : 'e.g. en, de, nl, en-GB')}
              sx={{ width: 220 }}
              slotProps={{ htmlInput: { maxLength: 20, 'data-testid': 'translation-language' } }}
              autoFocus
            />
          )}
          <TextField
            multiline
            minRows={14}
            maxRows={28}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            slotProps={{
              htmlInput: {
                'data-testid': kind === 'transcription' ? 'transcription-input' : 'translation-input',
                'aria-label': kind === 'transcription' ? 'Transcription' : 'Translation',
                style: { fontFamily: 'var(--font-mono)', fontSize: 13, lineHeight: 1.55 },
              },
            }}
            helperText={MARKDOWN_HINT}
          />
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            {kind === 'transcription' && (
              <TextField size="small" label="Language" placeholder="nl, de, Early Modern Dutch…" value={lang} onChange={(e) => setLang(e.target.value)} sx={{ width: 220 }} slotProps={{ htmlInput: { maxLength: 60 } }} />
            )}
            <Box sx={{ flex: 1 }} />
            {has && (
              <Button size="small" onClick={() => (setDraft(initialText), setLang(initialLanguage), setEditing(false))} disabled={busy}>
                Cancel
              </Button>
            )}
            <Button
              size="small"
              variant="contained"
              onClick={() => void run(() => onSave(draft, lang))}
              disabled={busy || unchanged || (isNew && (!lang.trim() || !!langError || !draft.trim()))}
              data-testid={kind === 'transcription' ? 'transcription-save' : 'translation-save'}
            >
              Save
            </Button>
          </Stack>
        </Stack>
      ) : (
        <>
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mb: 0.5 }}>
            {onRemove && canWrite && (
              <Button size="small" color="inherit" startIcon={<Icon name="delete" />} onClick={() => void run(onRemove)} disabled={busy} sx={{ color: 'var(--fg-3)' }} data-testid="translation-remove">
                Remove
              </Button>
            )}
            {canWrite && (
              <Button size="small" startIcon={<Icon name="edit" />} onClick={() => setEditing(true)} data-testid={kind === 'transcription' ? 'transcription-edit' : 'translation-edit'}>
                Edit
              </Button>
            )}
          </Box>
          <Box sx={{ overflowY: 'auto', maxHeight: '68dvh', pr: 1 }} data-testid={kind === 'transcription' ? 'transcription-text' : 'translation-text'}>
            <Markdown>{initialText}</Markdown>
          </Box>
        </>
      )}
    </Box>
  );
}
