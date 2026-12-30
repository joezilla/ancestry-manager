import { useEffect, useState } from 'react';
import { ulid } from 'ulid';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { EntityLink, Icon, ProblemDetailsDisplay } from '../../ui';
import { searchEntities, type SearchHit } from '../../api/search';
import { attachToEntity, createAttachment, type AttachmentRole, type CreateAttachmentArgs } from '../../api/entities';
import { blobContentUrl } from '../../api/blob-maintenance';
import { apiHeadContentType } from '../../api/client';
import { formatBytes } from './format';
import { unusedName, type UnusedRow } from './FreeUpSpace';

/**
 * Story 32.7 — look at an unused file and, if it's still wanted, attach it to
 * a record. Reattaching makes a new attachment record that points at the
 * stored file (no upload) and adds it to the chosen record, so the file is no
 * longer unused. Both writes apply at once, like every edit in the web app.
 */

type Target = 'person' | 'source' | 'artifact';
const TARGETS: readonly Target[] = ['person', 'source', 'artifact'];
const ROLES: Record<Target, Array<{ role: AttachmentRole; label: string }>> = {
  source: [
    { role: 'supporting_scan', label: 'Another scan of this source' },
    { role: 'primary_scan', label: 'Main scan' },
  ],
  person: [
    { role: 'supporting_scan', label: 'A document about them' },
    { role: 'portrait', label: 'Portrait' },
  ],
  artifact: [
    { role: 'supporting_scan', label: 'Another image' },
    { role: 'primary_scan', label: 'Main image' },
  ],
};
const TARGET_ICON: Record<Target, string> = { person: 'person', source: 'description', artifact: 'inventory_2' };

const KIND_FOR: Array<[RegExp, CreateAttachmentArgs['kind']]> = [
  [/^image\//, 'img'],
  [/^application\/pdf$/, 'doc'],
  [/^audio\//, 'audio'],
  [/^video\//, 'video'],
  [/^text\//, 'text'],
];

/** The file's type: from history, else what the server serves it as. */
function useFileType(row: UnusedRow | null): { mime: string | null; kind: CreateAttachmentArgs['kind'] | null; loading: boolean } {
  const known = row?.known?.mime ?? null;
  const probe = useQuery({
    queryKey: ['blob-maintenance', 'type', row?.sha256],
    enabled: !!row && !known,
    staleTime: Infinity,
    queryFn: async () => {
      const t = await apiHeadContentType(blobContentUrl(row!.sha256));
      return t && t !== 'application/octet-stream' ? t : null;
    },
  });
  const mime = known ?? probe.data ?? null;
  const kind = (row?.known?.kind as CreateAttachmentArgs['kind'] | null | undefined) ?? KIND_FOR.find(([re]) => mime && re.test(mime))?.[1] ?? null;
  return { mime, kind, loading: probe.isLoading && !known };
}

export function UnusedFileDialog({ row, mode, onClose, onAttached }: { row: UnusedRow | null; mode: 'view' | 'reattach'; onClose: () => void; onAttached: (where: { id: string; name: string | null }) => void }) {
  const phone = useMediaQuery('(max-width: 599.98px)');
  const open = row !== null;
  const { name } = row ? unusedName(row) : { name: '' };
  const type = useFileType(row);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [target, setTarget] = useState<SearchHit | null>(null);
  const [role, setRole] = useState<AttachmentRole>('supporting_scan');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setDebounced('');
    setTarget(null);
    setRole('supporting_scan');
    setError(null);
  }, [open, row?.sha256]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  const results = useQuery({
    queryKey: ['blob-maintenance', 'reattach-search', debounced],
    enabled: open && debounced.length >= 2,
    queryFn: async () => (await searchEntities({ text: debounced, limit: 25 })).data.hits.filter((h): h is SearchHit & { type: Target } => (TARGETS as readonly string[]).includes(h.type)).slice(0, 8),
  });

  const targetType = (target?.type ?? null) as Target | null;
  const canAttach = !!row && !!target && !!type.mime && !!type.kind && !busy;

  const attach = async () => {
    if (!row || !target || !type.mime || !type.kind) return;
    setBusy(true);
    setError(null);
    try {
      const attachmentId = `AT-${ulid()}`;
      await createAttachment({
        attachment_id: attachmentId,
        kind: type.kind,
        mime: type.mime,
        storage: 'blob',
        sha256: row.sha256,
        size_bytes: row.size,
        ...(row.known?.original_filename ? { original_filename: row.known.original_filename } : {}),
        direct_execute: true,
      });
      await attachToEntity({ target_entity: target.id, attachment_id: attachmentId, role, direct_execute: true });
      onAttached({ id: target.id, name: target.displayName });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const preview = (() => {
    if (!row) return null;
    const url = blobContentUrl(row.sha256);
    if (type.mime?.startsWith('image/') && !/tiff|heic|heif/.test(type.mime)) return <Box component="img" src={url} alt={`Preview of ${name}`} sx={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 'var(--radius-sm)', boxShadow: 'var(--elev-4)' }} />;
    if (type.mime === 'application/pdf' || type.mime?.startsWith('text/')) return <Box component="iframe" title={`Preview of ${name}`} src={url} sx={{ width: '100%', height: '100%', border: 0, bgcolor: 'var(--surface)', borderRadius: 'var(--radius-sm)' }} />;
    if (type.mime?.startsWith('audio/')) return <audio controls src={url} aria-label={`Play ${name}`} />;
    if (type.mime?.startsWith('video/')) return <Box component="video" controls src={url} aria-label={`Play ${name}`} sx={{ maxWidth: '100%', maxHeight: '100%' }} />;
    return (
      <Typography sx={{ color: 'var(--fg-2)' }}>{type.loading ? 'Loading…' : 'No preview for this type of file. Download it to look at it.'}</Typography>
    );
  })();

  const last = row?.known?.last_used_by;
  const roles = targetType ? ROLES[targetType] : [];
  const attachLabel = target ? `Attach to ${target.displayName ?? 'this record'}` : 'Attach';

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullScreen={phone} maxWidth="lg" fullWidth aria-labelledby="unused-file-title" data-testid="unused-file-dialog">
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, minHeight: { md: 560 }, height: { xs: '100%', md: 'auto' } }}>
        <Box sx={{ flex: { md: '1 1 58%' }, minWidth: 0, minHeight: { xs: 240, md: 'auto' }, bgcolor: 'var(--surface-variant)', display: 'flex', alignItems: 'center', justifyContent: 'center', p: { xs: 2, md: 3 } }}>
          <Box sx={{ width: '100%', height: { xs: 240, md: 500 }, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{preview}</Box>
        </Box>
        <Stack spacing={2} sx={{ flex: { md: '1 1 42%' }, minWidth: 0, p: { xs: 2, md: 3 }, overflow: 'auto' }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                Unused file
              </Typography>
              <Typography id="unused-file-title" component="h2" sx={{ fontSize: 20, fontWeight: 600, overflowWrap: 'anywhere' }}>
                {name}
              </Typography>
            </Box>
            <IconButton onClick={onClose} disabled={busy} aria-label="Close">
              <Icon name="close" />
            </IconButton>
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr)', rowGap: 0.75, fontSize: 14 }}>
            <Box sx={{ color: 'var(--fg-3)' }}>Last used by</Box>
            <Box>
              {last ? (
                <>
                  {last.deleted ? last.display_name ?? 'a record' : <EntityLink id={last.id} displayName={last.display_name} />}{' '}
                  <Box component="span" sx={{ color: 'var(--fg-3)' }}>
                    ({last.type ?? 'record'}
                    {last.deleted ? ', deleted' : ''})
                  </Box>
                </>
              ) : (
                'Not known'
              )}
            </Box>
            <Box sx={{ color: 'var(--fg-3)' }}>Unused since</Box>
            <Box>{row?.known?.unused_since ? new Date(row.known.unused_since).toLocaleDateString() : row?.modified ? new Date(row.modified).toLocaleDateString() : 'Not known'}</Box>
            <Box sx={{ color: 'var(--fg-3)' }}>Size</Box>
            <Box>
              {row ? formatBytes(row.size) : ''}
              {type.mime ? ` · ${type.mime}` : ''}
            </Box>
          </Box>

          <Box sx={{ borderTop: '1px solid var(--border-1)', pt: 2 }}>
            <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600, mb: 1.5 }}>
              Reattach to a record
            </Typography>
            {!type.loading && (!type.mime || !type.kind) ? (
              <Alert severity="info">This file’s type isn’t known, so it can’t be attached here. Download it and add it to a record as a new upload.</Alert>
            ) : (
              <Stack spacing={1.5}>
                <TextField
                  size="small"
                  label="Attach to"
                  placeholder="Search people, sources and artifacts"
                  value={query}
                  autoFocus={mode === 'reattach'}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setTarget(null);
                  }}
                  slotProps={{ input: { startAdornment: (<InputAdornment position="start"><Icon name="search" aria-hidden /></InputAdornment>) } }}
                />
                {target ? (
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Icon name={TARGET_ICON[target.type as Target]} style={{ color: 'var(--primary-40)' }} aria-hidden />
                    <Typography sx={{ flex: 1, fontWeight: 600 }}>{target.displayName ?? 'Unnamed record'}</Typography>
                    <Button size="small" onClick={() => setTarget(null)}>
                      Change
                    </Button>
                  </Stack>
                ) : debounced.length >= 2 ? (
                  results.isError ? (
                    <ProblemDetailsDisplay error={results.error} />
                  ) : (
                    <List dense aria-label="Matching records" sx={{ py: 0 }}>
                      {(results.data ?? []).map((h) => (
                        <ListItemButton
                          key={h.id}
                          onClick={() => {
                            setTarget(h);
                            setRole(ROLES[h.type as Target][0]!.role);
                          }}
                          sx={{ borderRadius: 'var(--radius-sm)', minHeight: 40 }}
                        >
                          <ListItemIcon sx={{ minWidth: 34 }}>
                            <Icon name={TARGET_ICON[h.type as Target]} aria-hidden />
                          </ListItemIcon>
                          <ListItemText primary={h.displayName ?? 'Unnamed record'} secondary={h.type} />
                        </ListItemButton>
                      ))}
                      {results.data && results.data.length === 0 && (
                        <Typography variant="body2" sx={{ color: 'var(--fg-3)', px: 1 }}>
                          No people, sources or artifacts match.
                        </Typography>
                      )}
                    </List>
                  )
                ) : null}
                {target && (
                  <Box>
                    <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                      As
                    </Typography>
                    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mt: 0.5 }}>
                      {roles.map((r) => (
                        <Chip key={r.role} label={r.label} color={role === r.role ? 'primary' : 'default'} variant={role === r.role ? 'filled' : 'outlined'} onClick={() => setRole(r.role)} aria-pressed={role === r.role} />
                      ))}
                    </Stack>
                  </Box>
                )}
                <Typography variant="body2" sx={{ color: 'var(--fg-2)' }}>
                  The file stays where it is. This adds an attachment that points to it, so it’s no longer unused and won’t be deleted.
                </Typography>
                {error !== null && <ProblemDetailsDisplay error={error} />}
              </Stack>
            )}
          </Box>
        </Stack>
      </Box>
      <DialogActions sx={{ px: 3, pb: 2, flexWrap: 'wrap', gap: 1 }}>
        {row && (
          <Button component="a" href={blobContentUrl(row.sha256)} download={row.known?.original_filename ?? undefined} startIcon={<Icon name="download" aria-hidden />}>
            Download
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="contained" disabled={!canAttach} onClick={() => void attach()} startIcon={<Icon name="add_link" aria-hidden />}>
          {busy ? 'Attaching…' : attachLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
