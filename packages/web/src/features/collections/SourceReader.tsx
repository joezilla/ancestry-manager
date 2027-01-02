import {
  Alert,
  Box,
  Button,
  ButtonBase,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  ListItemIcon,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { ChangeMark, useChangeMarker } from '../../ui/ChangeMark';
import { AppDialog } from '../../ui/AppDialog';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from '../../ui/Link';
import { getAttachmentEntity, getSourceById } from '../../api/entities';
import { ROLE_LABEL, SOURCE_ROLES, updateCollectionItems, updateSourcePeople, type LibrarySource, type SourceRole } from '../../api/collections';
import { useCan } from '../../auth/use-can';
import { Icon, IdCopy, Markdown, PersonPicker, formatDateText } from '../../ui';
import { sortByRolePriority } from '../attachments';
import { kindLabel } from './source-library';

/**
 * Sources redesign — reading a source without leaving the list: its text (the
 * transcription of its first transcribed file), the people on it, and its
 * files. Earlier and Later step through the sources in view, filters and all.
 * The full source page (scans, regions, evidence) is one tap away.
 */
export function SourceReader({
  source,
  list,
  from,
  onClose,
  onStep,
  collectionId,
  phone,
}: {
  source: LibrarySource;
  /** The sources in view, in order (Earlier and Later move through these). */
  list: LibrarySource[];
  /** Where the reader was opened from ("All sources", a collection's title). */
  from: string;
  onClose: () => void;
  onStep: (id: string) => void;
  /** The collection in view, when the source is one of its own (it can be removed from it). */
  collectionId: string | null;
  phone: boolean;
}) {
  const qc = useQueryClient();
  const canWrite = useCan('write');
  const marked = useChangeMarker(source.id) !== null;
  const at = list.findIndex((s) => s.id === source.id);
  const prev = at > 0 ? list[at - 1] : undefined;
  const next = at >= 0 ? list[at + 1] : undefined;
  const pos = at >= 0 ? `${(at + 1).toLocaleString('en')} of ${list.length.toLocaleString('en')}` : '';

  const entity = useQuery({ queryKey: ['source', source.id] as const, queryFn: () => getSourceById(source.id) });
  const refs = sortByRolePriority(entity.data?.data.frontmatter.attachments ?? []);
  const files = useQueries({
    queries: refs.map((r) => ({
      queryKey: ['attachment', r.attachment_id] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) => getAttachmentEntity(r.attachment_id, { signal }),
    })),
  });
  const transcribed = files.find((f) => f.data?.data.body.trim());
  const notes = withoutTitle(entity.data?.data.body ?? '', source.title);

  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['collections'] }), qc.invalidateQueries({ queryKey: ['source-people', source.id] })]);
  const remove = async () => {
    if (!collectionId) return;
    setMenu(null);
    setError(null);
    try {
      await updateCollectionItems({ collection_id: collectionId, remove_sources: [source.id] });
      onClose();
      await refresh();
    } catch (e) {
      setError((e as Error).message || 'Could not remove the source');
    }
  };

  const meta = [source.date ? formatDateText(source.date) : 'No date', kindLabel(source.source_type), source.transcribed ? 'Transcribed' : source.scan ? 'No transcript yet' : null].filter(Boolean).join(' · ');
  const more = (
    <>
      <Tooltip title="More source actions">
        <IconButton aria-label="More source actions" aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget)} data-testid="reader-more">
          <Icon name="more_horiz" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem component={Link} to={`/sources/${source.id}`} onClick={() => setMenu(null)} data-testid="reader-open-source">
          <ListItemIcon>
            <Icon name="open_in_full" />
          </ListItemIcon>
          Open the source page
        </MenuItem>
        {canWrite && collectionId && (
          <MenuItem onClick={() => void remove()} data-testid="reader-remove">
            <ListItemIcon>
              <Icon name="remove_circle_outline" />
            </ListItemIcon>
            Remove from this collection
          </MenuItem>
        )}
      </Menu>
    </>
  );
  const back = (
    <ButtonBase onClick={onClose} data-testid="reader-back" sx={{ gap: 0.25, minWidth: 0, minHeight: 44, px: 0.5, ml: -0.75, borderRadius: 'var(--radius-sm)', color: 'var(--accent)', fontSize: 14, fontWeight: 500, justifyContent: 'flex-start' }}>
      <Icon name="chevron_left" />
      <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {from}
      </Box>
    </ButtonBase>
  );

  return (
    <Box component="article" aria-label={source.title ?? 'Source'} data-testid="source-reader" sx={{ px: { xs: 2, sm: 3 }, pt: { xs: 0.5, sm: 1.5 }, pb: phone ? 'calc(88px + env(safe-area-inset-bottom))' : 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex' }}>{back}</Box>
        {!phone && (
          <>
            <Typography variant="body2" sx={{ color: 'var(--fg-3)', whiteSpace: 'nowrap' }} data-testid="reader-pos">
              {pos}
            </Typography>
            <Tooltip title="Earlier source">
              <span>
                <IconButton aria-label="Earlier source" disabled={!prev} onClick={() => prev && onStep(prev.id)} data-testid="reader-prev">
                  <Icon name="chevron_left" />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title="Later source">
              <span>
                <IconButton aria-label="Later source" disabled={!next} onClick={() => next && onStep(next.id)} data-testid="reader-next">
                  <Icon name="chevron_right" />
                </IconButton>
              </span>
            </Tooltip>
          </>
        )}
        {more}
      </Box>
      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      <Box>
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: marked ? 'wrap' : 'nowrap', gap: 0.5, minWidth: 0 }}>
          <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 'var(--text-headline)', lineHeight: 1.12, letterSpacing: '-0.01em', overflowWrap: 'anywhere', minWidth: 0 }}>
            {source.title ?? 'Untitled source'}
          </Typography>
          <IdCopy id={source.id} />
          <ChangeMark id={source.id} focusable testId="record-change-mark" />
        </Box>
        <Typography variant="body2" sx={{ mt: 0.75, color: 'var(--fg-3)' }} data-testid="reader-meta">
          {meta}
        </Typography>
      </Box>

      <Box sx={{ maxWidth: 640, fontSize: 17, lineHeight: 1.65, color: 'var(--fg-1)', '& p': { fontSize: 17, lineHeight: 1.65 } }} data-testid="reader-text">
        {transcribed?.data ? (
          <Box lang={transcribed.data.data.frontmatter.transcription_language || undefined}>
            <Markdown>{transcribed.data.data.body}</Markdown>
          </Box>
        ) : entity.isLoading || files.some((f) => f.isLoading) ? (
          <Typography sx={{ color: 'var(--fg-3)' }}>Loading the text…</Typography>
        ) : (
          <>
            <Typography sx={{ color: 'var(--fg-3)', fontSize: 15 }}>
              {source.scan ? 'No transcript yet.' : 'No text or scan for this source.'}
              {source.scan && canWrite && (
                <>
                  {' '}
                  <Link to={`/sources/${source.id}`}>Transcribe it on the source page</Link>
                </>
              )}
            </Typography>
            {notes && (
              <Box sx={{ mt: 2, fontSize: 15, color: 'var(--fg-2)' }}>
                <Markdown className="md-compact">{notes}</Markdown>
              </Box>
            )}
          </>
        )}
      </Box>

      <Box component="section" aria-labelledby="reader-people" sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Typography id="reader-people" component="h2" sx={{ fontSize: 13, fontWeight: 600, color: 'var(--fg-2)' }}>
          People in this source
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {source.people.map((p) => (
            <ButtonBase
              key={`${p.person_id}-${p.role}`}
              component={Link}
              to={`/people/${p.person_id}`}
              sx={{ height: 40, pl: 1.25, pr: 1.75, gap: 0.75, borderRadius: 999, border: '1px solid var(--border-2)', color: 'var(--fg-1)', fontSize: 14, '&:hover': { backgroundColor: 'var(--neutral-96)' } }}
            >
              <Icon name="person" style={{ fontSize: 18, color: 'var(--accent)' }} />
              {p.name ?? 'Unknown person'}
              <Box component="span" sx={{ color: 'var(--fg-3)' }}>
                · {ROLE_LABEL[p.role]}
              </Box>
            </ButtonBase>
          ))}
          {source.people.length === 0 && !canWrite && (
            <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
              Nobody linked yet.
            </Typography>
          )}
          {canWrite && (
            <ButtonBase onClick={() => setLinking(true)} data-testid="reader-link-person" sx={{ height: 40, pl: 1.25, pr: 1.75, gap: 0.75, borderRadius: 999, border: '1px dashed var(--border-3)', color: 'var(--fg-1)', fontSize: 14 }}>
              <Icon name="person_add" style={{ fontSize: 18, color: 'var(--accent)' }} />
              Link a person
            </ButtonBase>
          )}
        </Box>
      </Box>

      <Box component="section" aria-labelledby="reader-files" sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Typography id="reader-files" component="h2" sx={{ fontSize: 13, fontWeight: 600, color: 'var(--fg-2)' }}>
          Files
        </Typography>
        {refs.length === 0 ? (
          <FileRow icon="attach_file" name={entity.isLoading ? 'Loading…' : 'No scan attached'} action={canWrite && !entity.isLoading ? 'Attach a scan' : null} to={`/sources/${source.id}`} />
        ) : (
          refs.map((r, i) => {
            const fm = files[i]?.data?.data.frontmatter;
            return <FileRow key={r.attachment_id} icon={fm?.kind === 'img' ? 'image' : 'description'} name={r.caption?.trim() || fm?.original_filename || `File ${i + 1}`} action="Open" to={`/sources/${source.id}`} />;
          })
        )}
      </Box>

      {phone && (
        <Box sx={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 3, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, px: 1, pt: 1, pb: 'calc(8px + env(safe-area-inset-bottom))', backgroundColor: 'var(--surface)', borderTop: '1px solid var(--border-2)' }} data-testid="reader-bar">
          <Button startIcon={<Icon name="chevron_left" />} disabled={!prev} onClick={() => prev && onStep(prev.id)} sx={{ minHeight: 44 }} aria-label="Earlier source">
            Earlier
          </Button>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }} data-testid="reader-pos">
            {pos}
          </Typography>
          <Button endIcon={<Icon name="chevron_right" />} disabled={!next} onClick={() => next && onStep(next.id)} sx={{ minHeight: 44 }} aria-label="Later source">
            Later
          </Button>
        </Box>
      )}

      {linking && <LinkPersonDialog sourceId={source.id} onClose={() => setLinking(false)} onDone={refresh} />}
    </Box>
  );
}

/** A source's own notes, without the heading that only repeats its title (new sources start with one). */
export function withoutTitle(body: string, title: string | null): string {
  const t = (title ?? '').trim().toLowerCase();
  return body
    .split('\n')
    .filter((line) => !(/^#{1,6}\s/.test(line) && line.replace(/^#{1,6}\s+/, '').trim().toLowerCase() === t))
    .join('\n')
    .trim();
}

function FileRow({ icon, name, action, to }: { icon: string; name: string; action: string | null; to: string }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minHeight: 56, boxSizing: 'border-box', pl: 2, pr: 1, py: 0.75, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-2)', backgroundColor: 'var(--surface)' }}>
      <Icon name={icon} style={{ color: 'var(--fg-3)' }} />
      <Typography sx={{ flex: 1, minWidth: 0, fontSize: 14, overflowWrap: 'anywhere' }}>{name}</Typography>
      {action && (
        <Button component={Link} to={to}>
          {action}
        </Button>
      )}
    </Box>
  );
}

function LinkPersonDialog({ sourceId, onClose, onDone }: { sourceId: string; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [person, setPerson] = useState<string | null>(null);
  const [role, setRole] = useState<SourceRole>('writer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!person) return;
    setBusy(true);
    setError(null);
    try {
      await updateSourcePeople({ source_id: sourceId, add: [{ person_id: person, role }] });
      await onDone();
      onClose();
    } catch (e) {
      setError((e as Error).message || 'Could not link the person');
    } finally {
      setBusy(false);
    }
  };
  return (
    <AppDialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Link a person</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <PersonPicker value={person} onChange={setPerson} placeholder="Search by name or year…" />
          <TextField select size="small" label="Role" value={role} onChange={(e) => setRole(e.target.value as SourceRole)}>
            {SOURCE_ROLES.map((r) => (
              <MenuItem key={r} value={r}>
                {ROLE_LABEL[r]}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!person || busy} onClick={() => void save()} data-testid="reader-link-save">
          Link
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
