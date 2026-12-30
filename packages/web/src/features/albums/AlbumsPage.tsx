import { Alert, Box, Breadcrumbs, Button, ButtonBase, Checkbox, FormControlLabel, LinearProgress, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ConfirmDeleteDialog, Icon, Markdown, ProblemDetailsDisplay } from '../../ui';
import {
  createAlbum,
  deleteAlbum,
  deletePhoto,
  getAlbum,
  imageRefUrl,
  listAlbums,
  photoKeys,
  updateAlbum,
  updateAlbumItems,
  uploadPhoto,
  type AlbumDetail,
  type AlbumNode,
  type PhotoSummary,
} from '../../api/photos';
import { AlbumTree, childrenOf } from './AlbumTree';
import { UploadPendingBadge } from '../attachments/UploadPendingBadge';
import { AttachmentThumb } from '../attachments/AttachmentThumb';
import { AlbumDialog } from './AlbumDialog';
import { useUploadQueue } from './use-upload-queue';
import { Can } from '../../auth/Can';
import { useCan } from '../../auth/use-can';

/**
 * Epic 24 — Albums: nested albums on the left; the open album on the right
 * with its sub-albums and photos. Upload by dropping files on the album.
 * Your own edits apply at once (agents' proposals go to review).
 */

const KIND_LABEL: Record<string, string> = { 'family-history': 'Family history', personal: 'My own photos', other: 'Other' };
const isImage = (f: File) => /^image\//.test(f.type) || /\.(jpe?g|png|tiff?|heic|heif|webp)$/i.test(f.name);

export function AlbumsPage() {
  const { albumId } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const tree = useQuery({ queryKey: photoKeys.albums, queryFn: ({ signal }) => listAlbums({ signal }) });
  const [dialog, setDialog] = useState<{ parent: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const albums = tree.data?.data.albums ?? [];

  const refresh = () => qc.invalidateQueries({ queryKey: ['albums'] });
  const move = async (id: string, parent: string | null) => {
    setError(null);
    try {
      await updateAlbum({ album_id: id, parent_id: parent });
      await refresh();
    } catch (e) {
      setError((e as Error).message || 'Could not move the album');
    }
  };

  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '260px minmax(0, 1fr)' }, gap: 4, maxWidth: 1400, mx: 'auto', px: { xs: 2, md: 4 }, py: 3 }} data-testid="albums-page">
      <Box>
        {tree.isLoading ? <Skeleton variant="rectangular" height={240} sx={{ borderRadius: 'var(--radius-md)' }} /> : <AlbumTree albums={albums} selected={albumId ?? null} onMove={move} onNew={() => setDialog({ parent: null })} />}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        {error && (
          <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        {tree.isError ? (
          <ProblemDetailsDisplay error={tree.error} />
        ) : albumId ? (
          <AlbumView key={albumId} albumId={albumId} onNewSub={() => setDialog({ parent: albumId })} />
        ) : (
          <AllAlbums albums={albums} loading={tree.isLoading} onNew={() => setDialog({ parent: null })} />
        )}
      </Box>
      {dialog && (
        <AlbumDialog
          open
          heading={dialog.parent ? 'New sub-album' : 'New album'}
          submitLabel="Create album"
          onClose={() => setDialog(null)}
          onSubmit={async (v) => {
            const res = await createAlbum({
              title: v.title,
              kind: v.kind,
              ...(dialog.parent ? { parent_id: dialog.parent } : {}),
              ...(v.date_range.trim() ? { date_range: v.date_range.trim() } : {}),
              ...(v.description.trim() ? { description: v.description } : {}),
            });
            await refresh();
            if (res.data.album_id) navigate(`/albums/${res.data.album_id}`);
          }}
        />
      )}
    </Box>
  );
}

function Cover({ a, size = 180 }: { a: AlbumNode; size?: number }) {
  return (
    <Box sx={{ position: 'relative', height: size, borderRadius: 'var(--radius-md)', overflow: 'hidden', backgroundColor: 'var(--neutral-94)', display: 'grid', placeItems: 'center' }}>
      <UploadPendingBadge sha256={a.cover?.sha256} overlay />
      {a.cover && imageRefUrl(a.cover) ? (
        <AttachmentThumb attachmentId={a.cover.attachment_id} alt="" fallback={<Icon name="photo_library" style={{ fontSize: 40, color: 'var(--fg-3)' }} />} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        <Icon name="photo_library" style={{ fontSize: 40, color: 'var(--fg-3)' }} />
      )}
    </Box>
  );
}

export function AlbumCard({ a, subCount }: { a: AlbumNode; subCount: number }) {
  return (
    <ButtonBase
      component={Link}
      to={`/albums/${a.album_id}`}
      data-testid={`album-card-${a.album_id}`}
      sx={{ display: 'block', textAlign: 'left', p: 1, borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-1)', backgroundColor: 'var(--neutral-99)', '&:hover': { borderColor: 'var(--primary-60)' } }}
    >
      <Cover a={a} />
      <Typography variant="body2" sx={{ fontWeight: 600, mt: 1, px: 0.5 }} noWrap>
        {a.title}
      </Typography>
      <Typography variant="caption" sx={{ color: 'var(--fg-3)', px: 0.5 }}>
        {(() => {
          const n = a.total_photo_count ?? a.photo_count;
          return `${n} photo${n === 1 ? '' : 's'}${subCount ? ` · ${subCount} album${subCount === 1 ? '' : 's'}` : ''}`;
        })()}
      </Typography>
    </ButtonBase>
  );
}

function AllAlbums({ albums, loading, onNew }: { albums: AlbumNode[]; loading: boolean; onNew: () => void }) {
  const kids = childrenOf(albums);
  const top = kids.get(null) ?? [];
  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 2, mb: 3, flexWrap: 'wrap' }}>
        <Box>
          <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-headline)', lineHeight: 1.15 }}>
            Albums
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', mt: 0.5 }}>
            Your own photos and the family’s old albums. Tag who is in each picture, link it to the event it shows, and keep the handwriting on the back.
          </Typography>
        </Box>
        <Can cap="write">
        <Button variant="contained" startIcon={<Icon name="add" />} onClick={onNew} sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
          New album
        </Button>
        </Can>
      </Box>
      {loading ? null : top.length === 0 ? (
        <Box sx={{ p: 5, textAlign: 'center', borderRadius: 'var(--radius-lg)', border: '1px dashed var(--border-2, var(--neutral-80))' }}>
          <Icon name="photo_library" style={{ fontSize: 48, color: 'var(--fg-3)' }} />
          <Typography variant="body1" sx={{ mt: 1, fontWeight: 600 }}>
            No albums yet
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', mb: 2 }}>
            Create one for each album you scan, and nest them (e.g. Grandma’s albums › Wedding 1921).
          </Typography>
          <Button variant="outlined" onClick={onNew}>
            Create the first album
          </Button>
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 2 }}>
          {top.map((a) => (
            <AlbumCard key={a.album_id} a={a} subCount={(kids.get(a.album_id) ?? []).length} />
          ))}
        </Box>
      )}
    </Box>
  );
}

function AlbumView({ albumId, onNewSub }: { albumId: string; onNewSub: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: photoKeys.album(albumId), queryFn: ({ signal }) => getAlbum(albumId, { signal }) });
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [alsoPhotos, setAlsoPhotos] = useState(false);
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const canWrite = useCan('write');
  const refresh = () => qc.invalidateQueries({ queryKey: ['albums'] });
  const upload = useUploadQueue((f) => uploadPhoto(f, albumId), { onDone: () => void refresh() });

  if (q.isError) return <ProblemDetailsDisplay error={q.error} />;
  const d = q.data?.data;
  if (!d) return <Skeleton variant="rectangular" height={320} sx={{ borderRadius: 'var(--radius-lg)' }} />;

  const onFiles = (files: FileList | File[] | null) => {
    if (!canWrite) return;
    const list = [...(files ?? [])].filter(isImage);
    if (list.length) upload.add(list);
  };
  const onDrop = (e: DragEvent) => {
    if (!canWrite || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setDropping(false);
    onFiles(e.dataTransfer.files);
  };

  return (
    <Box
      onDragOver={(e) => {
        if (canWrite && e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDropping(false);
      }}
      onDrop={onDrop}
      sx={{ position: 'relative', minHeight: 400 }}
      data-testid="album-view"
    >
      {dropping && (
        <Box sx={{ position: 'absolute', inset: -8, zIndex: 5, border: '2px dashed var(--primary-50)', borderRadius: 'var(--radius-lg)', backgroundColor: 'rgba(227,241,234,0.85)', display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
          <Typography sx={{ fontWeight: 600, color: 'var(--primary-30)' }}>Drop photos to add them to “{d.album.title}”</Typography>
        </Box>
      )}
      <Breadcrumbs sx={{ mb: 1, fontSize: 'var(--text-label)' }}>
        <Typography component={Link} to="/albums" variant="caption" sx={{ color: 'var(--primary-40)', textDecoration: 'none' }}>
          All albums
        </Typography>
        {d.breadcrumb.map((b) => (
          <Typography key={b.id} component={Link} to={`/albums/${b.id}`} variant="caption" sx={{ color: 'var(--primary-40)', textDecoration: 'none' }}>
            {b.title}
          </Typography>
        ))}
      </Breadcrumbs>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-headline)', lineHeight: 1.15 }}>
            {d.album.title}
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', mt: 0.5 }}>
            {KIND_LABEL[d.album.kind] ?? d.album.kind}
            {d.album.date_range ? ` · ${d.album.date_range}` : ''} · {d.photos.length} photo{d.photos.length === 1 ? '' : 's'}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Can cap="write">
          <Button size="small" startIcon={<Icon name="edit" />} onClick={() => setEditing(true)}>
            Edit
          </Button>
          </Can>
          <Can cap="write">
          <Button size="small" color="inherit" startIcon={<Icon name="delete" />} onClick={() => setDeleting(true)} data-testid="album-delete">
            Delete
          </Button>
          </Can>
          <Can cap="write">
          <Button size="small" startIcon={<Icon name="create_new_folder" />} onClick={onNewSub}>
            Sub-album
          </Button>
          </Can>
          <Can cap="write">
          <Button size="small" variant="contained" startIcon={<Icon name="upload" />} onClick={() => fileInput.current?.click()} data-testid="album-upload">
            Add photos
          </Button>
          </Can>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            data-testid="album-upload-input"
            onChange={(e) => {
              onFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </Stack>
      </Box>
      {d.album.description && (
        <Box sx={{ mb: 3, maxWidth: 760, color: 'var(--fg-2)' }}>
          <Markdown className="md-compact">{d.album.description}</Markdown>
        </Box>
      )}
      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      <UploadProgress items={upload.items} onClear={upload.clear} />

      {d.children.length > 0 && (
        <Box sx={{ mb: 4 }}>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
            Albums inside
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 2 }}>
            {d.children.map((a) => (
              <AlbumCard key={a.album_id} a={a} subCount={0} />
            ))}
          </Box>
        </Box>
      )}

      <PhotoGrid album={d} onError={setError} onRefresh={refresh} onUpload={() => fileInput.current?.click()} />

      {deleting && (
        <ConfirmDeleteDialog
          title={`Delete “${d.album.title}”?`}
          confirmLabel="Delete album"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await deleteAlbum(albumId, alsoPhotos ? 'delete' : 'keep');
            await refresh();
            navigate(d.album.parent_id ? `/albums/${d.album.parent_id}` : '/albums');
          }}
        >
          {d.children.length > 0 && <p>The albums inside it move up a level.</p>}
          {d.photos.length > 0 && (
            <>
              <p>
                {d.album.parent_id
                  ? `Its photos move to “${d.breadcrumb[d.breadcrumb.length - 1]?.title ?? 'the album above'}”.`
                  : 'Photos that are in no other album will no longer be in an album, but stay on the people’s pages and in search.'}
              </p>
              <FormControlLabel
                control={<Checkbox checked={alsoPhotos} onChange={(e) => setAlsoPhotos(e.target.checked)} />}
                label="Also delete the photos that are in no other album"
              />
            </>
          )}
        </ConfirmDeleteDialog>
      )}
      {editing && (
        <AlbumDialog
          open
          heading="Edit album"
          submitLabel="Save"
          initial={{ title: d.album.title, kind: d.album.kind, date_range: d.album.date_range ?? '', description: d.album.description }}
          onClose={() => setEditing(false)}
          onSubmit={async (v) => {
            await updateAlbum({
              album_id: albumId,
              title: v.title,
              kind: v.kind,
              date_range: v.date_range.trim() || null,
              description: v.description,
            });
            await refresh();
          }}
        />
      )}
    </Box>
  );
}

function UploadProgress({ items, onClear }: { items: ReturnType<typeof useUploadQueue>['items']; onClear: () => void }) {
  if (!items.length) return null;
  const done = items.filter((i) => i.status === 'done').length;
  const failed = items.filter((i) => i.status === 'error');
  const busy = items.some((i) => i.status === 'queued' || i.status === 'uploading');
  return (
    <Box sx={{ mb: 3, p: 2, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-1)', backgroundColor: 'var(--neutral-99)' }} data-testid="upload-progress">
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          {busy ? `Uploading ${done} of ${items.length}…` : `${done} photo${done === 1 ? '' : 's'} added${failed.length ? `, ${failed.length} failed` : ''}`}
        </Typography>
        {!busy && (
          <Button size="small" onClick={onClear}>
            Dismiss
          </Button>
        )}
      </Box>
      <LinearProgress variant="determinate" value={(done / items.length) * 100} sx={{ borderRadius: 999, height: 6 }} />
      {failed.map((f) => (
        <Typography key={f.key} variant="caption" sx={{ display: 'block', color: 'var(--error)', mt: 0.5 }}>
          {f.name}: {f.error}
        </Typography>
      ))}
    </Box>
  );
}

function PhotoGrid({ album, onError, onRefresh, onUpload }: { album: AlbumDetail; onError: (m: string) => void; onRefresh: () => Promise<unknown>; onUpload: () => void }) {
  const albumId = album.album.id;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canWrite = useCan('write');
  const photos = order ? order.map((id) => album.photos.find((p) => p.id === id)!).filter(Boolean) : album.photos;

  if (album.photos.length === 0) {
    if (!canWrite) {
      return (
        <Typography variant="body2" sx={{ p: 6, textAlign: 'center', color: 'var(--fg-3)' }}>
          No photos in this album yet.
        </Typography>
      );
    }
    return (
      <ButtonBase onClick={onUpload} sx={{ width: '100%', display: 'block', p: 6, textAlign: 'center', borderRadius: 'var(--radius-lg)', border: '1px dashed var(--neutral-80)', color: 'var(--fg-3)' }}>
        <Icon name="add_photo_alternate" style={{ fontSize: 44 }} />
        <Typography variant="body1" sx={{ fontWeight: 600, color: 'var(--fg-1)', mt: 1 }}>
          Drop scans or photos here
        </Typography>
        <Typography variant="body2">or click to choose files. Add the back of each print afterwards, on the photo.</Typography>
      </ButtonBase>
    );
  }

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setSelected(new Set());
      await onRefresh();
    } catch (e) {
      onError((e as Error).message || 'Could not update the album');
    }
  };
  const dropOn = async (targetId: string) => {
    if (!canWrite || !dragId || dragId === targetId) return;
    const ids = photos.map((p) => p.id).filter((x) => x !== dragId);
    ids.splice(ids.indexOf(targetId), 0, dragId);
    setOrder(ids);
    setDragId(null);
    await act(() => updateAlbumItems({ album_id: albumId, order: ids }));
    setOrder(null);
  };

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 36, mb: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 600, flex: 1 }}>
          Photos
          {canWrite && (
            <Typography component="span" variant="caption" sx={{ color: 'var(--fg-3)', ml: 1, fontWeight: 400 }}>
              Drag to reorder
            </Typography>
          )}
        </Typography>
        {selected.size > 0 && (
          <>
            <Typography variant="body2" sx={{ color: 'var(--fg-2)' }}>
              {selected.size} selected
            </Typography>
            {selected.size === 1 && (
              <Can cap="write">
                <Button size="small" onClick={() => void act(() => updateAlbum({ album_id: albumId, cover_photo_id: [...selected][0]! }))}>
                  Make cover
                </Button>
              </Can>
            )}
            <Can cap="write">
            <Button size="small" color="inherit" onClick={() => void act(() => updateAlbumItems({ album_id: albumId, remove: [...selected] }))} data-testid="photos-remove">
              Remove from album
            </Button>
            </Can>
            <Can cap="write">
            <Button size="small" color="error" onClick={() => setConfirmDelete(true)} data-testid="photos-delete">
              Delete
            </Button>
            </Can>
            <Button size="small" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </>
        )}
      </Box>
      {confirmDelete && (
        <ConfirmDeleteDialog
          title={selected.size === 1 ? 'Delete this photo?' : `Delete ${selected.size} photos?`}
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            for (const id of selected) await deletePhoto(id);
            setSelected(new Set());
            await onRefresh();
          }}
        >
          {selected.size === 1 ? 'The photo' : 'The photos'} leave every album they are in, with their people, dates and back
          transcriptions. To only take {selected.size === 1 ? 'it' : 'them'} out of this album, use “Remove from album”.
        </ConfirmDeleteDialog>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 1.5 }} data-testid="photo-grid">
        {photos.map((p) => (
          <PhotoTile
            key={p.id}
            p={p}
            albumId={albumId}
            isCover={album.album.cover_photo_id === p.id}
            selected={selected.has(p.id)}
            onToggle={() =>
              setSelected((s) => {
                const n = new Set(s);
                if (n.has(p.id)) n.delete(p.id);
                else n.add(p.id);
                return n;
              })
            }
            onDragStart={() => setDragId(p.id)}
            onDropOn={() => void dropOn(p.id)}
            dragging={dragId === p.id}
            editable={canWrite}
          />
        ))}
      </Box>
    </Box>
  );
}

function PhotoTile({
  p,
  albumId,
  isCover,
  selected,
  onToggle,
  onDragStart,
  onDropOn,
  dragging,
  editable,
}: {
  p: PhotoSummary;
  albumId: string;
  isCover: boolean;
  selected: boolean;
  onToggle: () => void;
  onDragStart: () => void;
  onDropOn: () => void;
  dragging: boolean;
  editable: boolean;
}) {
  return (
    <Box
      draggable={editable}
      onDragStart={(e) => {
        if (!editable) return;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', p.id);
        onDragStart();
      }}
      onDragOver={(e) => {
        if (editable) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!editable || e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        onDropOn();
      }}
      data-testid={`photo-tile-${p.id}`}
      sx={{
        position: 'relative',
        borderRadius: 'var(--radius-md)',
        overflow: 'hidden',
        opacity: dragging ? 0.4 : 1,
        outline: selected ? '3px solid var(--primary-50)' : 'none',
        backgroundColor: 'var(--neutral-94)',
        '&:hover .tile-check, & .tile-check.on': { opacity: 1 },
      }}
    >
      <Link to={`/albums/${albumId}/photos/${p.id}`} aria-label={`Open ${p.display_name}`} style={{ display: 'block' }}>
        <Box sx={{ position: 'relative', aspectRatio: '1 / 1' }}>
          <UploadPendingBadge sha256={p.front.sha256} overlay />
          {imageRefUrl(p.front) ? (
            <AttachmentThumb attachmentId={p.front.attachment_id} alt={p.display_name} fallback={<Icon name="image" />} sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          ) : (
            <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
              <Icon name="image" />
            </Box>
          )}
        </Box>
      </Link>
      {editable && (
        <Checkbox
          className={`tile-check${selected ? ' on' : ''}`}
          checked={selected}
          onChange={onToggle}
          size="small"
          slotProps={{ input: { 'aria-label': `Select ${p.display_name}` } }}
          sx={{ position: 'absolute', top: 4, left: 4, opacity: 0, p: 0.25, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)', '&:hover': { backgroundColor: '#fff' } }}
        />
      )}
      <Box sx={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 0.5 }}>
        {isCover && <Badge icon="star" title="Album cover" />}
        {p.has_back && <Badge icon="flip" title={p.has_back_text ? 'Back scanned and transcribed' : 'Back scanned, not transcribed'} dim={!p.has_back_text} />}
        {p.people_count > 0 && <Badge icon="face" title={`${p.people_count} ${p.people_count === 1 ? 'person' : 'people'} tagged`} text={String(p.people_count)} />}
      </Box>
      <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, px: 1, py: 0.5, background: 'linear-gradient(transparent, rgba(0,0,0,0.55))', pointerEvents: 'none' }}>
        <Typography variant="caption" noWrap sx={{ color: '#fff', display: 'block' }}>
          {p.date ?? p.title ?? ''}
        </Typography>
      </Box>
    </Box>
  );
}

function Badge({ icon, title, text, dim }: { icon: string; title: string; text?: string; dim?: boolean }) {
  return (
    <Tooltip title={title}>
      <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, px: 0.5, height: 22, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.9)', color: dim ? 'var(--warning)' : 'var(--fg-2)', fontSize: 11 }}>
        <Icon name={icon} style={{ fontSize: 15 }} aria-label={title} />
        {text}
      </Box>
    </Tooltip>
  );
}
