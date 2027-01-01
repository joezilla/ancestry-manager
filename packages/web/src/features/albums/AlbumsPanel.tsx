import { Box, ButtonBase, IconButton, Tooltip, Typography } from '@mui/material';
import { useEffect, useState, type DragEvent, type ReactNode } from 'react';
import { Link } from '../../ui/Link';
import { Icon } from '../../ui';
import type { AlbumNode, LibraryPhoto } from '../../api/photos';
import { AttachmentThumb } from '../attachments/AttachmentThumb';
import { useCan } from '../../auth/use-can';
import { ALBUM_DRAG_TYPE, descendants } from './album-tree';
import { albumCount, countLabel, coverPhotos, isFiltered, matches, NEEDS, photoCount, type Library, type PhotoFilter } from './library';

/**
 * Albums redesign — the left panel: the library (all albums, all photos,
 * photos that need a date) and your albums. An album with albums inside opens
 * them in the panel, with a way back. Drag an album onto another to move it
 * inside, or onto a heading to move it up.
 */

export type AlbumsView = { kind: 'gallery' } | { kind: 'photos' } | { kind: 'album'; albumId: string };

export const PANEL_WIDTH = 280;

export function AlbumsPanel({
  albums,
  lib,
  view,
  filter,
  search,
  onNew,
  onMove,
  onNavigate,
  fullWidth,
}: {
  albums: AlbumNode[];
  lib: Library;
  view: AlbumsView;
  filter: PhotoFilter;
  /** The query string to keep on album links (the filters). */
  search: string;
  onNew: (parent: string | null) => void;
  onMove: (albumId: string, parentId: string | null) => void;
  /** After a link in the panel is followed; `drilled` when it opened albums inside (the phone sheet stays open then). */
  onNavigate?: ((drilled: boolean) => void) | undefined;
  /** Fill the width (the phone sheet) instead of the side column. */
  fullWidth?: boolean | undefined;
}) {
  const canWrite = useCan('write');
  const byId = new Map(albums.map((a) => [a.album_id, a]));
  const selected = view.kind === 'album' ? view.albumId : null;
  // The panel shows the albums inside the open album, or beside it when it has none.
  const home = (id: string | null) => (id ? ((lib.kids.get(id) ?? []).length ? id : (byId.get(id)?.parent_id ?? null)) : null);
  const [folder, setFolder] = useState<string | null>(() => home(selected));
  const homeOfSelected = home(selected);
  useEffect(() => setFolder(homeOfSelected), [homeOfSelected]);
  const open = folder ? byId.get(folder) : undefined;

  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const blocked = dragging ? descendants(lib.kids, dragging) : new Set<string>();
  const dropProps = (target: string | null, key: string) =>
    canWrite
      ? {
          onDragOver: (e: DragEvent) => {
            if (!dragging || (target && blocked.has(target))) return;
            e.preventDefault();
            setOver(key);
          },
          onDragLeave: () => setOver((o) => (o === key ? null : o)),
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            const id = e.dataTransfer.getData(ALBUM_DRAG_TYPE);
            setOver(null);
            setDragging(null);
            if (!id || (target && descendants(lib.kids, id).has(target))) return;
            if ((byId.get(id)?.parent_id ?? null) !== target) onMove(id, target);
          },
        }
      : {};

  const filtered = isFiltered(filter);
  const needsDateOnly = view.kind === 'photos' && filter.needs.length === 1 && filter.needs[0] === 'date' && !filter.people.length && !filter.places.length && !filter.from && !filter.to;
  const withSearch = (path: string) => (search ? `${path}?${search}` : path);
  const photosSearch = new URLSearchParams(search);
  photosSearch.set('view', 'photos');

  const albumRow = (a: AlbumNode, name?: string, drill = true) => {
    const photos = lib.subtree(a.album_id);
    const n = filtered ? photos.filter((p) => matches(p, filter)).length : photos.length;
    const subs = (lib.kids.get(a.album_id) ?? []).length;
    const more = drill && subs > 0;
    const cover = coverPhotos(a, photos, filter)[0];
    return (
      <PanelRow
        key={a.album_id + (name ? ':all' : '')}
        to={withSearch(`/albums/${a.album_id}`)}
        selected={selected === a.album_id}
        dim={filtered && n === 0}
        thumb={<Thumb photo={cover} />}
        title={name ?? a.title}
        sub={filtered && n === 0 ? 'No matches' : countLabel(photos, filter) + (more && !filtered ? ` · ${albumCount(subs)}` : '')}
        chevron={more}
        onClick={() => {
          if (more) setFolder(a.album_id);
          onNavigate?.(more);
        }}
        testId={name ? `album-row-all-${a.album_id}` : `album-row-${a.album_id}`}
        drag={
          canWrite && !name
            ? {
                onDragStart: (e: DragEvent) => {
                  e.dataTransfer.setData(ALBUM_DRAG_TYPE, a.album_id);
                  e.dataTransfer.effectAllowed = 'move';
                  setDragging(a.album_id);
                },
                onDragEnd: () => (setDragging(null), setOver(null)),
              }
            : undefined
        }
        dropping={over === a.album_id}
        dropProps={dropProps(a.album_id, a.album_id)}
      />
    );
  };

  return (
    <Box component="nav" aria-label="Albums" sx={{ width: fullWidth ? '100%' : PANEL_WIDTH, boxSizing: 'border-box', px: 1.25, pt: 1.5, pb: 3, display: 'flex', flexDirection: 'column', gap: 0.25 }} data-testid="albums-panel">
      {!open ? (
        <>
          <Typography component="h2" sx={{ px: 1.25, pt: 1, pb: 0.75, fontSize: 16, fontWeight: 600 }}>
            Library
          </Typography>
          <PanelRow to={filtered ? `/albums?${search}` : '/albums'} selected={view.kind === 'gallery'} thumb={<LibIcon name="grid_view" on={view.kind === 'gallery'} />} title="All albums" sub={albumCount((lib.kids.get(null) ?? []).length)} onClick={() => onNavigate?.(false)} testId="library-albums" />
          <PanelRow
            to={`/albums?${(needsDateOnly ? new URLSearchParams({ view: 'photos' }) : photosSearch).toString()}`}
            selected={view.kind === 'photos' && !needsDateOnly}
            thumb={<LibIcon name="photo_library" on={view.kind === 'photos' && !needsDateOnly} />}
            title="All photos"
            sub={photoCount(lib.all.length)}
            onClick={() => onNavigate?.(false)}
            testId="library-photos"
          />
          <PanelRow
            to="/albums?view=photos&needs=date"
            selected={needsDateOnly}
            thumb={<LibIcon name="event_busy" on={needsDateOnly} />}
            title="Needs a date"
            sub={photoCount(lib.all.filter(NEEDS.date.test).length)}
            onClick={() => onNavigate?.(false)}
            testId="library-needs-date"
          />
          <Box
            {...dropProps(null, '__root')}
            sx={{ display: 'flex', alignItems: 'center', mt: 2, pl: 1.25, borderRadius: 'var(--radius-md)', outline: over === '__root' ? '2px dashed var(--secondary-50)' : 'none' }}
          >
            <Typography component="h2" sx={{ flex: 1, fontSize: 16, fontWeight: 600 }}>
              Your albums
            </Typography>
            {canWrite && (
              <Tooltip title="New album">
                <IconButton aria-label="New album" onClick={() => onNew(null)} data-testid="album-new">
                  <Icon name="add" />
                </IconButton>
              </Tooltip>
            )}
          </Box>
          {(lib.kids.get(null) ?? []).map((a) => albumRow(a))}
          {(lib.kids.get(null) ?? []).length === 0 && (
            <Typography variant="body2" sx={{ px: 1.25, py: 1, color: 'var(--fg-3)' }}>
              No albums yet.
            </Typography>
          )}
        </>
      ) : (
        <>
          <Box
            {...dropProps(open.parent_id ?? null, '__up')}
            sx={{ display: 'flex', alignItems: 'center', gap: 0.25, mb: 0.75, borderRadius: 'var(--radius-md)', outline: over === '__up' ? '2px dashed var(--secondary-50)' : 'none' }}
          >
            <Tooltip title={open.parent_id ? `Back to ${byId.get(open.parent_id)?.title ?? 'the album above'}` : 'Back to your albums'}>
              <IconButton aria-label={open.parent_id ? `Back to ${byId.get(open.parent_id)?.title ?? 'the album above'}` : 'Back to your albums'} onClick={() => setFolder(open.parent_id ?? null)} data-testid="panel-back">
                <Icon name="chevron_left" />
              </IconButton>
            </Tooltip>
            <Typography component="h2" noWrap sx={{ flex: 1, minWidth: 0, fontSize: 16, fontWeight: 600 }}>
              {open.title}
            </Typography>
            {canWrite && (
              <Tooltip title="New album inside">
                <IconButton aria-label="New album inside" onClick={() => onNew(open.album_id)}>
                  <Icon name="add" />
                </IconButton>
              </Tooltip>
            )}
          </Box>
          {albumRow(open, 'All in this album', false)}
          {(lib.kids.get(open.album_id) ?? []).map((a) => albumRow(a))}
        </>
      )}
      {dragging && (
        <Typography variant="caption" sx={{ display: 'block', color: 'var(--fg-3)', mt: 1, px: 1.25 }}>
          Drop on an album to move it inside, or on the heading to move it up.
        </Typography>
      )}
    </Box>
  );
}

export function PanelRow({
  to,
  selected,
  dim,
  thumb,
  title,
  sub,
  chevron,
  onClick,
  testId,
  drag,
  dropping,
  dropProps,
}: {
  to: string;
  selected: boolean;
  dim?: boolean | undefined;
  thumb: ReactNode;
  title: string;
  sub: string;
  chevron?: boolean | undefined;
  onClick?: (() => void) | undefined;
  testId?: string | undefined;
  drag?: { onDragStart: (e: DragEvent) => void; onDragEnd: () => void } | undefined;
  dropping?: boolean | undefined;
  dropProps?: object | undefined;
}) {
  return (
    <ButtonBase
      component={Link}
      to={to}
      onClick={onClick}
      aria-current={selected ? 'page' : undefined}
      data-testid={testId}
      draggable={!!drag}
      {...(drag ?? {})}
      {...(dropProps ?? {})}
      sx={{
        width: '100%',
        minHeight: 56,
        px: 1.25,
        py: 0.75,
        gap: 1.5,
        justifyContent: 'flex-start',
        textAlign: 'left',
        borderRadius: 'var(--radius-md)',
        color: 'var(--fg-1)',
        backgroundColor: selected ? 'var(--accent-bg)' : dropping ? 'var(--secondary-95)' : 'transparent',
        outline: dropping ? '2px dashed var(--secondary-50)' : 'none',
        '&:hover': { backgroundColor: selected ? 'var(--accent-bg)' : 'var(--neutral-96)' },
        '&.Mui-focusVisible': { outline: '2px solid transparent', outlineOffset: -2, boxShadow: 'inset var(--ring)' },
      }}
    >
      <Box sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: 'var(--radius-sm)', overflow: 'hidden', opacity: dim ? 0.35 : 1 }}>{thumb}</Box>
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <Typography noWrap sx={{ fontSize: 14, fontWeight: selected ? 600 : 500, lineHeight: 1.4, color: selected ? 'var(--accent)' : 'var(--fg-1)' }}>
          {title}
        </Typography>
        <Typography noWrap sx={{ fontSize: 12, lineHeight: 1.4, color: 'var(--fg-3)' }}>
          {sub}
        </Typography>
      </Box>
      {chevron && <Icon name="chevron_right" style={{ color: 'var(--fg-3)' }} />}
    </ButtonBase>
  );
}

export function LibIcon({ name, on }: { name: string; on: boolean }) {
  return (
    <Box sx={{ width: '100%', height: '100%', backgroundColor: 'var(--surface-variant)', display: 'grid', placeItems: 'center' }}>
      <Icon name={name} style={{ color: on ? 'var(--accent)' : 'var(--fg-2)' }} />
    </Box>
  );
}

function Thumb({ photo }: { photo: LibraryPhoto | undefined }) {
  const blank = (
    <Box sx={{ width: '100%', height: '100%', backgroundColor: 'var(--surface-variant)', display: 'grid', placeItems: 'center' }}>
      <Icon name="photo_library" style={{ fontSize: 18, color: 'var(--fg-3)' }} />
    </Box>
  );
  if (!photo) return blank;
  return <AttachmentThumb attachmentId={photo.front.attachment_id} alt="" fallback={blank} sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />;
}
