import { Autocomplete, Box, Button, ButtonBase, Chip, Popover, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Icon } from '../../ui';
import { updatePersonMetadata } from '../../api/entities';
import { listCategories } from '../../api/categories';
import { newRequestId } from '../../api/types';
import { PendingReviewChip } from './PendingReviewChip';
import { invalidatePersonQueries } from './person-query-keys';
import { useCan } from '../../auth/use-can';

/** Server limits (validateTagsArray): ≤200 tags, each 1–200 chars, no control chars. */
const TAG_MAX_LENGTH = 200;
// Control characters (U+0000–U+001F), as a code-point test.
const hasControlChars = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20);

/**
 * The tag pill in the person header, now editable: click to open a small
 * panel listing the tags (remove with ×), add one by typing (Enter) or
 * picking a category suggestion, then Save. Saving stages an
 * `update_person_metadata` write like every edit made in the app; the
 * pending-review chip appears in place so it can be approved right there.
 */
export function PersonTagsEditor({ personId, tags }: { personId: string; tags: readonly string[] }) {
  const queryClient = useQueryClient();
  const canWrite = useCan('write');
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ requestId: string; summary: string } | null>(null);

  const open = anchor !== null;
  const categories = useQuery({
    queryKey: ['categories'] as const,
    queryFn: () => listCategories(),
    enabled: open,
    staleTime: 60 * 1000,
  });
  const suggestions = useMemo(
    () => (categories.data?.data.rows ?? []).map((r) => r.tag).filter((t) => !draft.includes(t)),
    [categories.data, draft],
  );

  const changed = draft.length !== tags.length || draft.some((t, i) => t !== tags[i]);

  const openEditor = (el: HTMLElement) => {
    setDraft([...tags]);
    setInput('');
    setError(null);
    setAnchor(el);
  };

  const add = (raw: string) => {
    const tag = raw.trim();
    if (!tag) return;
    if (tag.length > TAG_MAX_LENGTH || hasControlChars(tag)) {
      setError(`A tag is 1–${TAG_MAX_LENGTH} characters, without control characters.`);
      return;
    }
    setError(null);
    setDraft((d) => (d.includes(tag) ? d : [...d, tag]));
    setInput('');
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await updatePersonMetadata({ entity_id: personId, frontmatter: { tags: draft } }, newRequestId());
      const added = draft.filter((t) => !tags.includes(t));
      const removed = tags.filter((t) => !draft.includes(t));
      const summary = [
        added.length ? `add ${added.join(', ')}` : '',
        removed.length ? `remove ${removed.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; ');
      setPending({ requestId: res.data.request_id, summary: `Tags: ${summary}` });
      invalidatePersonQueries(queryClient, personId);
      setAnchor(null);
    } catch (e) {
      setError((e as Error).message || 'Could not save the tags');
    } finally {
      setSaving(false);
    }
  };

  const label = tags.length === 0 ? 'Add tags' : `${tags.length} ${tags.length === 1 ? 'tag' : 'tags'}`;

  // Story 27.7 — viewers see the tags, not the editor.
  if (!canWrite) {
    if (tags.length === 0) return null;
    return (
      <Box
        component="span"
        data-testid="tag-count-pill"
        title={tags.join(', ')}
        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1.5, py: 0.5, borderRadius: 999, backgroundColor: 'var(--success-container)', color: 'var(--primary-30)', fontSize: 'var(--text-label)', fontFamily: 'var(--font-sans)' }}
      >
        <Icon name="label" />
        {label}
      </Box>
    );
  }

  return (
    <>
      <ButtonBase
        data-testid="tag-count-pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={tags.length === 0 ? 'Add tags' : `Tags: ${tags.join(', ')}. Edit tags`}
        onClick={(e) => openEditor(e.currentTarget)}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.5,
          px: 1.5,
          py: 0.5,
          borderRadius: 999,
          backgroundColor: 'var(--success-container)',
          color: 'var(--primary-30)',
          fontSize: 'var(--text-label)',
          fontFamily: 'var(--font-sans)',
          '&:hover': { backgroundColor: 'var(--primary-90)' },
          '&:focus-visible': { outline: 'none', boxShadow: 'var(--ring)' },
        }}
      >
        <Icon name="label" />
        {label}
      </ButtonBase>
      {pending && (
        <PendingReviewChip
          requestId={pending.requestId}
          scope={{ entityType: 'person', entityId: personId }}
          proposedReasoning={pending.summary}
          onResolved={() => {
            setPending(null);
            invalidatePersonQueries(queryClient, personId);
          }}
        />
      )}
      <Popover
        open={open}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { mt: 1, p: 2, width: 340, borderRadius: 'var(--radius-lg)' } } }}
      >
        <Box role="dialog" aria-label="Edit tags">
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
            Tags
          </Typography>
          {draft.length === 0 ? (
            <Typography variant="body2" sx={{ color: 'var(--fg-3)', mb: 1.5 }}>
              No tags yet.
            </Typography>
          ) : (
            <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75, mb: 1.5 }} data-testid="tag-editor-chips">
              {draft.map((t) => (
                <Chip
                  key={t}
                  label={t}
                  size="small"
                  onDelete={() => setDraft((d) => d.filter((x) => x !== t))}
                  // A plain element so Chip's click handler reaches it (Icon
                  // does not forward onClick).
                  deleteIcon={
                    <Box component="span" role="button" aria-label={`Remove ${t}`} className="material-symbols-rounded" sx={{ fontSize: '16px !important' }}>
                      close
                    </Box>
                  }
                />
              ))}
            </Stack>
          )}
          <Autocomplete
            freeSolo
            options={suggestions}
            inputValue={input}
            onInputChange={(_e, v) => setInput(v)}
            onChange={(_e, v) => {
              if (typeof v === 'string') add(v);
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                size="small"
                placeholder="Add a tag"
                helperText={error ?? 'Press Enter to add'}
                error={error !== null}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && input.trim()) {
                    e.preventDefault();
                    add(input);
                  }
                }}
                slotProps={{
                  ...params.slotProps,
                  htmlInput: { ...params.slotProps.htmlInput, 'aria-label': 'Add a tag' },
                }}
              />
            )}
          />
          <Stack direction="row" sx={{ justifyContent: 'flex-end', gap: 1, mt: 1.5 }}>
            <Button size="small" onClick={() => setAnchor(null)} disabled={saving}>
              Cancel
            </Button>
            <Button size="small" variant="contained" onClick={save} disabled={!changed || saving} data-testid="tag-editor-save">
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </Stack>
        </Box>
      </Popover>
    </>
  );
}
