import { Alert, Box, Button, Chip, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from '../../ui/Link';
import { EntityLink, Icon, Markdown, PersonPicker, PlaceEditor, formatDateText } from '../../ui';
import { approveStagedWrite, getStagedWrite, listStagedWrites, rejectStagedWrite } from '../../api/entities';
import {
  listAlbums,
  photoKeys,
  updateAlbumItems,
  updatePhoto,
  uploadBack,
  type PhotoDetail,
  type PhotoPatch,
} from '../../api/photos';
import { faceName } from './PhotoStage';
import { Can } from '../../auth/Can';
import { useCan } from '../../auth/use-can';

/**
 * Epic 24 — everything about one photo: when and where, who is in it, the
 * events it shows, what is written on the back, notes, albums, and any
 * agent proposals waiting for you. Edits save at once.
 */

function Section({ title, action, children, testId }: { title: string; action?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <Box sx={{ py: 2, borderTop: '1px solid var(--border-1)' }} data-testid={testId}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1, minHeight: 28 }}>
        <Typography variant="caption" sx={{ color: 'var(--fg-3)', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600 }}>
          {title}
        </Typography>
        {action}
      </Box>
      {children}
    </Box>
  );
}

/** A text field that saves on blur (or Enter for one-liners) when changed. */
function SavingField({
  label,
  value,
  onSave,
  multiline,
  placeholder,
  maxLength,
  testId,
}: {
  label?: string;
  value: string;
  onSave: (v: string) => Promise<void>;
  multiline?: boolean;
  placeholder?: string;
  maxLength?: number;
  testId?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => {
    if (v !== value) void onSave(v);
  };
  return (
    <TextField
      size="small"
      fullWidth
      {...(label ? { label } : {})}
      {...(placeholder ? { placeholder } : {})}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (!multiline && e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      multiline={!!multiline}
      {...(multiline ? { minRows: 2 } : {})}
      slotProps={{ htmlInput: { ...(maxLength ? { maxLength } : {}), ...(testId ? { 'data-testid': testId } : {}) } }}
    />
  );
}

export function PhotoDetailsPanel({
  detail,
  highlight,
  onHighlight,
  onShowBack,
}: {
  detail: PhotoDetail;
  highlight: string | null;
  onHighlight: (id: string | null) => void;
  onShowBack: () => void;
}) {
  const qc = useQueryClient();
  const canWrite = useCan('write');
  const p = detail.photo;
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notesEdit, setNotesEdit] = useState(false);
  const [notes, setNotes] = useState(p.notes);
  const [back, setBack] = useState({ text: p.back_text?.text ?? '', language: p.back_text?.language ?? '', translation: p.back_text?.translation ?? '' });
  const backFile = useRef<HTMLInputElement>(null);
  const albums = useQuery({ queryKey: photoKeys.albums, queryFn: ({ signal }) => listAlbums({ signal }) });
  useEffect(() => {
    setNotes(p.notes);
    setBack({ text: p.back_text?.text ?? '', language: p.back_text?.language ?? '', translation: p.back_text?.translation ?? '' });
  }, [p.id, p.notes, p.back_text]);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: photoKeys.photo(p.id) });
    await qc.invalidateQueries({ queryKey: ['albums'] });
    await qc.invalidateQueries({ queryKey: ['photos', 'find'] });
  };
  const save = async (patch: Omit<PhotoPatch, 'photo_id'>) => {
    setError(null);
    try {
      await updatePhoto({ photo_id: p.id, ...patch });
      await refresh();
    } catch (e) {
      setError((e as Error).message || 'Could not save');
    }
  };
  const backChanged =
    back.text !== (p.back_text?.text ?? '') || back.language !== (p.back_text?.language ?? '') || back.translation !== (p.back_text?.translation ?? '');
  const linked = new Set(p.events.map((e) => e.ref));
  const options = detail.event_options.filter((o) => !linked.has(o.ref));
  const inAlbums = new Set(detail.albums.map((a) => a.album_id));

  return (
    <Box data-testid="photo-details">
      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 1 }}>
          {error}
        </Alert>
      )}
      {canWrite ? (
        <Stack spacing={1.5} sx={{ pb: 2 }}>
          <SavingField label="Title" value={p.title ?? ''} maxLength={200} onSave={(v) => save({ title: v.trim() || null })} testId="photo-title" />
          <SavingField label="Date" placeholder="12 May 1921, abt. 1925, summer 1938" value={p.date ?? ''} maxLength={100} onSave={(v) => save({ date: v.trim() || null })} testId="photo-date" />
          <PlaceEditor
            place={p.place_ref || p.place_text ? { ...(p.place_ref ? { place_ref: p.place_ref } : {}), ...(p.place_text ? { place_text: p.place_text } : {}) } : null}
            onChange={(next) => void save({ place_ref: next.place_ref ?? null, place_text: next.place_text ?? null })}
          />
        </Stack>
      ) : (
        <Stack spacing={0.5} sx={{ pb: 2 }} data-testid="photo-facts-readonly">
          <Typography variant="subtitle1">{p.title || 'Untitled photo'}</Typography>
          {p.date && <Typography variant="body2">{formatDateText(p.date)}</Typography>}
          {(p.place_ref || p.place_text) && (
            <Typography variant="body2">{p.place_ref ? <EntityLink id={p.place_ref} displayName={p.place_text ?? null} /> : p.place_text}</Typography>
          )}
        </Stack>
      )}

      <Proposals photoId={p.id} onDone={refresh} />

      <Section
        title={`People${p.people.length ? ` · ${p.people.length}` : ''}`}
        testId="photo-people"
        action={
          <Can cap="write">
          <Button size="small" startIcon={<Icon name="person_add" />} onClick={() => setAdding((a) => !a)}>
            Add
          </Button>
          </Can>
        }
      >
        {adding && (
          <Box sx={{ mb: 1.5 }}>
            <PersonPicker
              value={null}
              onChange={(pid) => {
                if (pid) {
                  setAdding(false);
                  void save({ people_add: [{ person_id: pid }] });
                }
              }}
              placeholder="Also in this photo…"
            />
            <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
              To mark where someone is, use “Tag people” on the picture.
            </Typography>
          </Box>
        )}
        {p.people.length === 0 && !adding && (
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
            Nobody tagged yet.
          </Typography>
        )}
        <Stack spacing={0.25}>
          {p.people.map((f) => (
            <Box
              key={f.id}
              onPointerEnter={() => onHighlight(f.id)}
              onPointerLeave={() => onHighlight(null)}
              sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.5, borderRadius: 1, backgroundColor: highlight === f.id ? 'var(--primary-95)' : 'transparent' }}
            >
              <Icon name={f.region ? 'crop_free' : 'person'} style={{ fontSize: 16, color: 'var(--fg-3)' }} />
              {f.person_id ? (
                <Typography variant="body2" component={Link} to={`/people/${f.person_id}`} sx={{ flex: 1, color: 'var(--primary-40)', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }} noWrap>
                  {faceName(f)}
                </Typography>
              ) : (
                <Typography variant="body2" sx={{ flex: 1, color: 'var(--fg-2)', fontStyle: 'italic' }} noWrap>
                  {faceName(f)}
                </Typography>
              )}
              {canWrite && (
                <Tooltip title="Remove">
                  <IconButton size="small" aria-label={`Remove ${faceName(f)}`} onClick={() => void save({ people_remove: [f.id] })}>
                    <Icon name="close" style={{ fontSize: 16 }} />
                  </IconButton>
                </Tooltip>
              )}
            </Box>
          ))}
        </Stack>
      </Section>

      <Section title="Shows" testId="photo-events">
        <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', mb: canWrite && options.length ? 1.5 : 0 }}>
          {p.events.map((e) => (
            <Chip
              key={e.ref}
              size="small"
              label={e.person_name ? `${e.label} · ${e.person_name}` : e.label}
              {...(e.person_id ? { component: Link, to: `/people/${e.person_id}?tab=facts`, clickable: true } : {})}
              {...(canWrite ? { onDelete: () => void save({ events: p.events.filter((x) => x.ref !== e.ref).map((x) => x.ref) }) } : {})}
            />
          ))}
          {p.events.length === 0 && (
            <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
              {detail.event_options.length ? 'Not linked to an event yet.' : 'Tag the people in it to link one of their events (a wedding, a christening…).'}
            </Typography>
          )}
        </Stack>
        {canWrite && options.length > 0 && (
          <TextField
            select
            size="small"
            fullWidth
            label="Link an event"
            value=""
            onChange={(e) => void save({ events: [...p.events.map((x) => x.ref), e.target.value] })}
            slotProps={{ htmlInput: { 'data-testid': 'photo-event-select' } }}
          >
            {options.map((o) => (
              <MenuItem key={o.ref} value={o.ref}>
                {o.label}
                <Typography component="span" variant="caption" sx={{ color: 'var(--fg-3)', ml: 1 }}>
                  {o.person_name}
                </Typography>
              </MenuItem>
            ))}
          </TextField>
        )}
      </Section>

      <Section
        title="Back of the photo"
        testId="photo-back"
        action={
          p.back ? (
            <Button size="small" startIcon={<Icon name="flip" />} onClick={onShowBack}>
              Show
            </Button>
          ) : undefined
        }
      >
        {!p.back && (
          <Can cap="write">
          <Button variant="outlined" size="small" startIcon={<Icon name="add_photo_alternate" />} onClick={() => backFile.current?.click()} sx={{ mb: 1.5 }} data-testid="photo-add-back">
            Add the back
          </Button>
          </Can>
        )}
        <input
          ref={backFile}
          type="file"
          accept="image/*"
          hidden
          data-testid="photo-back-input"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              await uploadBack(f, p.id);
              await refresh();
              onShowBack();
            } catch (err) {
              setError((err as Error).message || 'Could not upload the back');
            }
          }}
        />
        {canWrite && (
          <Stack spacing={1.5}>
            <TextField
              size="small"
              label="What it says"
              placeholder="Transcribe the handwriting as written"
              value={back.text}
              onChange={(e) => setBack({ ...back, text: e.target.value })}
              multiline
              minRows={2}
              slotProps={{ htmlInput: { 'data-testid': 'photo-back-text', maxLength: 10000 } }}
            />
            <Stack direction="row" spacing={1}>
              <TextField size="small" label="Language" placeholder="de" value={back.language} onChange={(e) => setBack({ ...back, language: e.target.value })} sx={{ width: 110 }} />
              <TextField size="small" label="Translation" value={back.translation} onChange={(e) => setBack({ ...back, translation: e.target.value })} multiline sx={{ flex: 1 }} />
            </Stack>
            {backChanged && (
              <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                <Button size="small" onClick={() => setBack({ text: p.back_text?.text ?? '', language: p.back_text?.language ?? '', translation: p.back_text?.translation ?? '' })}>
                  Undo
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  data-testid="photo-back-save"
                  onClick={() =>
                    void save({
                      back_text: back.text.trim()
                        ? { text: back.text, ...(back.language.trim() ? { language: back.language.trim() } : {}), ...(back.translation.trim() ? { translation: back.translation } : {}) }
                        : null,
                    })
                  }
                >
                  Save
                </Button>
              </Box>
            )}
          </Stack>
        )}
        {!canWrite && p.back_text?.text && (
          <Stack spacing={0.5} data-testid="photo-back-readonly">
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
              {p.back_text.text}
              {p.back_text.language && (
                <Typography component="span" variant="caption" sx={{ color: 'var(--fg-3)', ml: 1 }}>
                  {p.back_text.language}
                </Typography>
              )}
            </Typography>
            {p.back_text.translation && (
              <Typography variant="body2" sx={{ color: 'var(--fg-2)', whiteSpace: 'pre-wrap' }}>
                {p.back_text.translation}
              </Typography>
            )}
          </Stack>
        )}
      </Section>

      <Section
        title="Notes"
        testId="photo-notes"
        action={
          !notesEdit ? (
            <Can cap="write">
            <Button size="small" startIcon={<Icon name="edit" />} onClick={() => setNotesEdit(true)}>
              {p.notes ? 'Edit' : 'Add'}
            </Button>
            </Can>
          ) : undefined
        }
      >
        {notesEdit ? (
          <Stack spacing={1}>
            <TextField size="small" multiline minRows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Markdown" autoFocus slotProps={{ htmlInput: { 'data-testid': 'photo-notes-input' } }} />
            <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
              <Button size="small" onClick={() => (setNotes(p.notes), setNotesEdit(false))}>
                Cancel
              </Button>
              <Button size="small" variant="contained" onClick={() => void save({ notes }).then(() => setNotesEdit(false))} data-testid="photo-notes-save">
                Save
              </Button>
            </Box>
          </Stack>
        ) : p.notes ? (
          <Markdown className="md-compact">{p.notes}</Markdown>
        ) : (
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
            No notes.
          </Typography>
        )}
      </Section>

      <Section title="Albums" testId="photo-albums">
        <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', mb: 1 }}>
          {detail.albums.map((a) => (
            <Chip key={a.album_id} size="small" label={a.title} component={Link} to={`/albums/${a.album_id}`} clickable />
          ))}
        </Stack>
        {canWrite && (albums.data?.data.albums ?? []).some((a) => !inAlbums.has(a.album_id)) && (
          <TextField
            select
            size="small"
            fullWidth
            label="Also add to album"
            value=""
            onChange={async (e) => {
              try {
                await updateAlbumItems({ album_id: e.target.value, add: [p.id] });
                await refresh();
              } catch (err) {
                setError((err as Error).message || 'Could not add to the album');
              }
            }}
          >
            {(albums.data?.data.albums ?? [])
              .filter((a) => !inAlbums.has(a.album_id))
              .map((a) => (
                <MenuItem key={a.album_id} value={a.album_id}>
                  {a.title}
                </MenuItem>
              ))}
          </TextField>
        )}
      </Section>
    </Box>
  );
}

/** Agent proposals for this photo (e.g. a transcription of the back), to accept or reject. */
function Proposals({ photoId, onDone }: { photoId: string; onDone: () => Promise<void> }) {
  const q = useQuery({
    queryKey: ['photos', photoId, 'proposals'],
    queryFn: async () => {
      const list = (await listStagedWrites({ status: ['proposed'], target_entity: photoId, limit: 20 })).data.rows;
      return Promise.all(list.map(async (r) => (await getStagedWrite(r.request_id)).data));
    },
  });
  const [busy, setBusy] = useState(false);
  const rows = q.data ?? [];
  if (!rows.length) return null;
  const decide = async (id: string, approve: boolean) => {
    setBusy(true);
    try {
      if (approve) await approveStagedWrite({ staged_request_id: id, human_reasoning: 'Accepted on the photo page' });
      else await rejectStagedWrite({ staged_request_id: id, human_reasoning: 'Rejected on the photo page' });
      await q.refetch();
      await onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box sx={{ mb: 2, p: 1.5, borderRadius: 'var(--radius-md)', backgroundColor: 'var(--secondary-95)', border: '1px solid var(--secondary-80)' }} data-testid="photo-proposals">
      <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
        {rows.length} suggestion{rows.length === 1 ? '' : 's'} from {rows[0]!.proposed_by.model}
      </Typography>
      <Stack spacing={1.5}>
        {rows.map((r) => {
          const pl = (r.payload ?? {}) as Record<string, unknown>;
          const bt = pl.back_text as { text?: string; translation?: string } | undefined;
          const parts = [
            bt?.text ? `Back: “${bt.text}”${bt.translation ? ` (${bt.translation})` : ''}` : null,
            typeof pl.date === 'string' ? `Date: ${pl.date}` : null,
            typeof pl.place_text === 'string' ? `Place: ${pl.place_text}` : null,
            Array.isArray(pl.people_add) ? `${pl.people_add.length} ${pl.people_add.length === 1 ? 'person' : 'people'} to tag` : null,
            Array.isArray(pl.events) ? `${pl.events.length} event${pl.events.length === 1 ? '' : 's'}` : null,
          ].filter(Boolean);
          return (
            <Box key={r.request_id}>
              {parts.map((t, i) => (
                <Typography key={i} variant="body2" sx={{ color: 'var(--fg-1)', whiteSpace: 'pre-wrap' }}>
                  {t}
                </Typography>
              ))}
              <Can cap="approve">
                <Stack direction="row" spacing={1} sx={{ mt: 0.75 }}>
                  <Button size="small" variant="contained" disabled={busy} onClick={() => void decide(r.request_id, true)}>
                    Accept
                  </Button>
                  <Button size="small" disabled={busy} onClick={() => void decide(r.request_id, false)}>
                    Reject
                  </Button>
                </Stack>
              </Can>
            </Box>
          );
        })}
      </Stack>
    </Box>
  );
}
