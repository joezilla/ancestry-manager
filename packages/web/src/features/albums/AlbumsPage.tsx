import {
  Alert,
  Badge as MuiBadge,
  Box,
  Breadcrumbs,
  Button,
  ButtonBase,
  Checkbox,
  FormControlLabel,
  IconButton,
  LinearProgress,
  ListItemIcon,
  Menu,
  MenuItem,
  Skeleton,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { Link } from '../../ui/Link';
import { useNavigate } from '../../ui/useAppNavigate';
import { ConfirmDeleteDialog, Icon, Markdown, ProblemDetailsDisplay } from '../../ui';
import { useUrlParams } from '../../ui/useUrlState';
import { PanelToggle, SidePanelLayout, useSidePanel } from '../../ui/side-panel';
import { AddFab, TitleBar, type Head } from '../../ui/TitleBar';
import {
  createAlbum,
  deleteAlbum,
  deletePhoto,
  getAlbum,
  getPhotoLibrary,
  listAlbums,
  photoKeys,
  updateAlbum,
  updateAlbumItems,
  uploadPhoto,
  type AlbumNode,
  type LibraryPhoto,
} from '../../api/photos';
import { AttachmentThumb } from '../attachments/AttachmentThumb';
import { AlbumDialog } from './AlbumDialog';
import { useUploadQueue } from './use-upload-queue';
import { Can } from '../../auth/Can';
import { useCan } from '../../auth/use-can';
import { AlbumsPanel, PANEL_WIDTH, type AlbumsView } from './AlbumsPanel';
import { FilterPopover } from './FilterPopover';
import { ChangeBadge, PhotoWall } from './PhotoWall';
import { CompareDialog } from '../../ui/CompareDialog';
import { ChangedFailed, DeletedGroup } from '../../branch/ChangedParts';
import { useBranchCompareProps } from '../../branch/use-branch-compare';
import { useViewedBranchSettled } from '../../branch/workspace-default';
import { changedEmpty, changedFailed, changedMeta, changedNotListed, changedTitle, deletedFront, deletedHeading, deletedMatches, libraryCount, useDeletedRecords, useLibraryChanges, type LibraryChanges } from '../../branch/changed-view';
import type { ChangePlace } from '../../branch/branch-words';
import { MissingRecord, isNotFoundError } from '../../branch/MissingRecord';
import {
  activeChips,
  albumCount,
  buildLibrary,
  countLabel,
  coverPhotos,
  filterParams,
  isFiltered,
  matches,
  readFilter,
  yearSpan,
  type Library,
  type PhotoFilter,
} from './library';

/**
 * Epic 24, redesigned — Albums: a hideable panel on the left (the library and
 * your albums, opening nested albums in place) and on the right the album
 * gallery, all photos, or one album (its photos and those of the albums
 * inside it). Filter by period, people, place and what still needs work; the
 * filter lives in the URL and stays on while you move between albums.
 * Upload by dropping files on an album. Your own edits apply at once.
 *
 * URL: /albums (gallery), /albums?view=photos (all photos), /albums/:albumId;
 * filters: from, to, people, places, needs (comma lists); off main,
 * /albums?view=changed shows what the viewed branch changed.
 */

const PANEL_KEY = 'otlet.albums.panelHidden';
const isImage = (f: File) => /^image\//.test(f.type) || /\.(jpe?g|png|tiff?|heic|heif|webp)$/i.test(f.name);

export function AlbumsPage() {
  const { albumId } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const theme = useTheme();
  // The side panel from tablet width up (the iPad mockups are 834 px); phones get the title sheet.
  const wide = useMediaQuery(theme.breakpoints.up('sm'));
  const url = useUrlParams();
  const tree = useQuery({ queryKey: photoKeys.albums, queryFn: ({ signal }) => listAlbums({ signal }) });
  const libQ = useQuery({ queryKey: photoKeys.library, queryFn: ({ signal }) => getPhotoLibrary({ signal }) });
  const albums = useMemo(() => tree.data?.data.albums ?? [], [tree.data]);
  const lib = useMemo(() => buildLibrary(libQ.data?.data, albums), [libQ.data, albums]);
  const filter = readFilter(url.get);
  const changed = useLibraryChanges('photo');
  const viewParam = url.get('view');
  const settled = useViewedBranchSettled();
  const view: AlbumsView = albumId ? { kind: 'album', albumId } : viewParam === 'photos' ? { kind: 'photos' } : viewParam === 'changed' && (changed.active || !settled) ? { kind: 'changed' } : { kind: 'gallery' };
  // The Changed view is only off main: on main or a snapshot the parameter leaves the URL (ui-rules §2.4),
  // once the tab's branch is known (a workspace user's default is opened after the first render).
  const staleChanged = !albumId && viewParam === 'changed' && !changed.active && settled;
  useEffect(() => {
    if (staleChanged) url.set({ view: null }, 'replace');
  }, [staleChanged, url]);
  const filterSearch = new URLSearchParams(Object.entries(filterParams(filter)).filter((e): e is [string, string] => !!e[1])).toString();

  const side = useSidePanel({ storageKey: PANEL_KEY, wide });
  const { panelOpen, sheetOpen, setSheetOpen, togglePanel, closeSheetOnPhone } = side;

  const [dialog, setDialog] = useState<{ parent: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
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
  // Filters refine what is in view: replace, so Back skips each tap (docs/ui/ui-rules.md §2.4).
  const setFilter = (f: PhotoFilter) => url.set(filterParams(f), 'replace');

  const panel = (
    <AlbumsPanel
      albums={albums}
      lib={lib}
      view={view}
      filter={filter}
      search={filterSearch}
      onNew={(parent) => setDialog({ parent })}
      onMove={(id, parent) => void move(id, parent)}
      onNavigate={wide ? undefined : (drilled) => !drilled && closeSheetOnPhone()}
      fullWidth={!wide}
    />
  );
  const toggle = <PanelToggle open={panelOpen} wide={wide} hideLabel="Hide albums panel" showLabel="Show albums panel" controls="albums-panel" onClick={togglePanel} testId="albums-panel-toggle" />;

  // Phones: no panel toggle; the title opens the album list as a sheet.
  const head: Head = { phone: !wide, toggle: wide ? toggle : null, openList: () => setSheetOpen(true), listOpen: sheetOpen };
  const loading = tree.isLoading || libQ.isLoading;
  const failed = tree.isError ? tree.error : libQ.isError ? libQ.error : null;

  return (
    <SidePanelLayout
      wide={wide}
      state={side}
      width={PANEL_WIDTH}
      id="albums-panel"
      label="Albums panel"
      sheetLabel="Choose from your albums"
      panel={panel}
      loading={tree.isLoading}
      testId="albums-page"
    >
      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ m: 2, mb: 0 }}>
          {error}
        </Alert>
      )}
      {failed ? (
        <Box sx={{ p: 3 }}>
          <ProblemDetailsDisplay error={failed} />
        </Box>
      ) : view.kind === 'album' ? (
        <AlbumView key={view.albumId} albumId={view.albumId} lib={lib} libLoading={loading} filter={filter} setFilter={setFilter} head={head} search={filterSearch} onNewSub={() => setDialog({ parent: view.albumId })} />
      ) : view.kind === 'changed' ? (
        <ChangedPhotosView lib={lib} loading={loading} changes={changed.changes} loaded={changed.loaded} failed={changed.failed} onRetry={changed.reload} place={changed.place} filter={filter} setFilter={setFilter} head={head} search={filterSearch} />
      ) : (
        <LibraryView kind={view.kind} albums={albums} lib={lib} loading={loading} filter={filter} setFilter={setFilter} head={head} search={filterSearch} onNew={() => setDialog({ parent: null })} />
      )}
      {dialog && (
        <AlbumDialog
          open
          heading={dialog.parent ? 'New album inside' : 'New album'}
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
    </SidePanelLayout>
  );
}

/** Phones: a sideways strip of chips for an album with albums inside (or one of them): All, then each album. */
function SubAlbumStrip({ albumId, lib, filter, search }: { albumId: string; lib: Library; filter: PhotoFilter; search: string }) {
  const byId = new Map([...lib.kids.values()].flat().map((a) => [a.album_id, a]));
  const self = byId.get(albumId);
  const home = (lib.kids.get(albumId) ?? []).length ? albumId : (self?.parent_id ?? null);
  const homeAlbum = home ? byId.get(home) : undefined;
  const onRef = (el: HTMLElement | null) => {
    if (el?.parentElement) el.parentElement.scrollLeft = Math.max(0, el.offsetLeft - 60);
  };
  if (!homeAlbum) return null;
  const items = [homeAlbum, ...(lib.kids.get(homeAlbum.album_id) ?? [])];
  const n = (id: string) => lib.subtree(id).filter((p) => matches(p, filter)).length;
  return (
    <Box role="group" aria-label="Albums inside" data-testid="sub-album-strip" sx={{ display: 'flex', gap: 1, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, px: 2, pb: 1.5 }}>
      {items.map((a, i) => {
        const on = a.album_id === albumId;
        return (
          <ButtonBase
            key={a.album_id}
            ref={on ? onRef : undefined}
            component={Link}
            to={search ? `/albums/${a.album_id}?${search}` : `/albums/${a.album_id}`}
            aria-current={on ? 'page' : undefined}
            sx={{ flexShrink: 0, whiteSpace: 'nowrap', height: 44, px: 1.75, borderRadius: 999, border: '1px solid', borderColor: on ? 'var(--primary-50)' : 'var(--border-2)', backgroundColor: on ? 'var(--accent-bg)' : 'transparent', color: on ? 'var(--accent)' : 'var(--fg-1)', fontSize: 14, fontWeight: 500, '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}
          >
            {i === 0 ? 'All' : a.title} {n(a.album_id)}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

/** The filter button (with how many filters are on), its popover, and the chips row. */
function useFilterUi(photos: LibraryPhoto[], filter: PhotoFilter, setFilter: (f: PhotoFilter) => void, lib: Library) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const on = activeChips(filter, (kind, id) => {
    for (const p of lib.all) {
      if (kind === 'person') {
        const x = p.people.find((q) => q.person_id === id);
        if (x?.name) return x.name;
      } else if (p.place?.place_ref === id && p.place.name) return p.place.name;
    }
    return kind === 'person' ? 'Unknown person' : 'Unknown place';
  });
  const label = on.length ? `Filter, ${on.length} on` : 'Filter';
  const button = (
    <>
      <Tooltip title={label}>
        <IconButton
          aria-label={label}
          aria-expanded={!!anchor}
          aria-haspopup="dialog"
          onClick={(e) => setAnchor(e.currentTarget)}
          data-testid="photo-filter-button"
          sx={{ backgroundColor: on.length || anchor ? 'var(--accent-bg)' : 'transparent', color: on.length || anchor ? 'var(--accent)' : 'var(--fg-1)' }}
        >
          <MuiBadge badgeContent={on.length} color="primary" invisible={!on.length}>
            <Icon name="filter_list" />
          </MuiBadge>
        </IconButton>
      </Tooltip>
      <FilterPopover anchor={anchor} onClose={() => setAnchor(null)} photos={photos} filter={filter} onChange={setFilter} />
    </>
  );
  const chips = on.length > 0 && (
    <Box role="group" aria-label="Active filters" sx={{ display: 'flex', alignItems: 'center', flexWrap: { xs: 'nowrap', sm: 'wrap' }, overflowX: { xs: 'auto', sm: 'visible' }, scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, '& > *': { flexShrink: 0, whiteSpace: 'nowrap' }, gap: 1, px: { xs: 2, sm: 2.5 }, pb: 1.75 }}>
      {on.map((c) => (
        <ButtonBase
          key={c.key}
          aria-label={`Remove filter: ${c.label}`}
          onClick={() => setFilter(c.without)}
          sx={{ height: 44, pl: 1.75, pr: 1, gap: 0.5, borderRadius: 999, border: '1px solid var(--primary-50)', backgroundColor: 'var(--accent-bg)', color: 'var(--accent)', fontSize: 14, fontWeight: 500, '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}
        >
          {c.label}
          <Icon name="close" style={{ fontSize: 18 }} />
        </ButtonBase>
      ))}
      <Button onClick={() => setFilter({ from: null, to: null, people: [], places: [], needs: [] })}>Clear all</Button>
    </Box>
  );
  return { button, chips };
}

/** Phones: "‹ All albums" (or the album above) over the title. */
function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <ButtonBase component={Link} to={to} data-testid="albums-back-link" sx={{ gap: 0.25, ml: -0.75, minHeight: 32, px: 0.5, borderRadius: 'var(--radius-sm)', color: 'var(--accent)', fontSize: 14, fontWeight: 500 }}>
      <Icon name="chevron_left" />
      {label}
    </ButtonBase>
  );
}

function NoMatches({ onClear }: { onClear: () => void }) {
  return (
    <Box sx={{ py: 9, px: 3, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.75, textAlign: 'center' }} data-testid="albums-no-matches">
      <Icon name="photo_library" style={{ fontSize: 36, color: 'var(--fg-3)' }} />
      <Typography sx={{ fontSize: 16, fontWeight: 600 }}>No photos match these filters</Typography>
      <Button onClick={onClear}>Clear all filters</Button>
    </Box>
  );
}

const CLEAR: PhotoFilter = { from: null, to: null, people: [], places: [], needs: [] };

function LibraryView({
  kind,
  albums,
  lib,
  loading,
  filter,
  setFilter,
  head,
  search,
  onNew,
}: {
  kind: 'gallery' | 'photos';
  albums: AlbumNode[];
  lib: Library;
  loading: boolean;
  filter: PhotoFilter;
  setFilter: (f: PhotoFilter) => void;
  head: Head;
  search: string;
  onNew: () => void;
}) {
  const ui = useFilterUi(lib.all, filter, setFilter, lib);
  const filtered = isFiltered(filter);
  const top = lib.kids.get(null) ?? [];
  const shownAlbums = filtered ? top.filter((a) => lib.subtree(a.album_id).some((p) => matches(p, filter))) : top;
  const hits = lib.all.filter((p) => matches(p, filter));
  const meta =
    kind === 'gallery'
      ? `${filtered ? `${shownAlbums.length} of ` : ''}${albumCount(top.length)} · ${countLabel(lib.all, filter)}`
      : countLabel(lib.all, filter);

  return (
    <>
      <TitleBar
        titleTestId="albums-title-button"
        metaTestId="albums-meta"
        head={head}
        title={kind === 'gallery' ? 'All albums' : 'All photos'}
        meta={loading ? ' ' : meta}
        above={head.phone && kind === 'photos' && <BackLink to={search ? `/albums?${search}` : '/albums'} label="All albums" />}
        filterButton={ui.button}
        actions={
          kind === 'gallery' && !head.phone && (
            <Can cap="write">
              <Button variant="contained" startIcon={<Icon name="add" />} onClick={onNew} sx={{ ml: 0.75, whiteSpace: 'nowrap' }}>
                New album
              </Button>
            </Can>
          )
        }
      />
      {ui.chips}
      {loading ? (
        <Box sx={{ px: 2.5 }}>
          <Skeleton variant="rectangular" height={240} sx={{ borderRadius: 'var(--radius-lg)' }} />
        </Box>
      ) : kind === 'gallery' && albums.length === 0 ? (
        <EmptyLibrary onNew={onNew} />
      ) : (kind === 'gallery' ? shownAlbums.length : hits.length) === 0 ? (
        filtered ? (
          <NoMatches onClear={() => setFilter(CLEAR)} />
        ) : (
          <Typography variant="body2" sx={{ p: 6, textAlign: 'center', color: 'var(--fg-3)' }}>
            No photos yet. Open an album to add some.
          </Typography>
        )
      ) : kind === 'gallery' ? (
        <Box sx={{ px: { xs: 2, sm: 2.5 }, pb: { xs: 12, sm: 5 }, display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(auto-fill, minmax(210px, 1fr))' }, gap: { xs: '20px 12px', sm: '24px 16px' } }}>
          {shownAlbums.map((a) => (
            <AlbumCard key={a.album_id} a={a} lib={lib} filter={filter} search={search} />
          ))}
        </Box>
      ) : (
        <Box sx={{ pb: { xs: 12, sm: 5 } }}>
          <PhotoWall photos={hits} hrefOf={(p) => `/photos/${p.id}`} />
        </Box>
      )}
      {head.phone && kind === 'gallery' && (
        <Can cap="write">
          <AddFab label="New album" icon="add" onClick={onNew} testId="albums-fab" />
        </Can>
      )}
    </>
  );
}

/**
 * What the viewed branch changed among the photos: its new and changed ones
 * on the wall, then the ones it deleted as faded tiles (main's image), by
 * their old date, each opening the comparison with main. The filter refines
 * both (a deleted photo judged by its old fields; a filter on needs leaves
 * none of them), and the meta line counts what it leaves. The badges show
 * whatever the markers preference says: this view is asked for.
 */
function ChangedPhotosView({
  lib,
  loading,
  changes,
  loaded,
  failed,
  onRetry,
  place,
  filter,
  setFilter,
  head,
  search,
}: {
  lib: Library;
  loading: boolean;
  changes: LibraryChanges;
  loaded: boolean;
  failed: boolean;
  onRetry: () => void;
  place: ChangePlace;
  filter: PhotoFilter;
  setFilter: (f: PhotoFilter) => void;
  head: Head;
  search: string;
}) {
  const ids = new Set([...changes.added, ...changes.modified]);
  const scope = lib.all.filter((p) => ids.has(p.id));
  const ui = useFilterUi(scope, filter, setFilter, lib);
  const hits = scope.filter((p) => matches(p, filter));
  const deleted = useDeletedRecords('photo', changes.deleted);
  const compare = useBranchCompareProps();
  const [comparing, setComparing] = useState<string | null>(null);
  const filtered = isFiltered(filter);
  const goneList = filtered ? deleted.list.filter((c) => deletedMatches(c, { from: filter.from, to: filter.to, people: filter.people, places: filter.places, unanswerable: filter.needs.length > 0 })) : deleted.list;
  const added = new Set(changes.added);
  const newShown = hits.filter((p) => added.has(p.id)).length;
  const shown = filtered ? { added: newShown, modified: hits.length - newShown, deleted: goneList.length } : undefined;
  const ready = loaded && !loading;
  const gone = changes.deleted.length > 0 && (!filtered || deleted.loading || deleted.error != null || goneList.length > 0) && (
    <DeletedGroup
      title={deletedHeading(place)}
      count={`${libraryCount(filtered ? goneList.length : changes.deleted.length, 'photo')} · opens the comparison with main`}
      lib="photo"
      listed={deleted.list.length}
      total={changes.deleted.length}
      loading={deleted.loading}
      error={deleted.error}
      onRetry={deleted.retry}
    >
      <Box sx={{ '--row': { xs: '112px', sm: '150px', lg: '180px' }, display: 'flex', flexWrap: 'wrap', gap: '4px', pt: 0.5 } as object}>
        {goneList.map((c) => {
          const name = deleted.names[c.id] ?? c.name ?? 'Untitled photo';
          const front = deletedFront(c);
          return (
            <ButtonBase
              key={c.id}
              onClick={() => setComparing(c.id)}
              aria-label={`${name}, deleted ${place}. Compare with main`}
              data-testid={`deleted-tile-${c.id}`}
              sx={{ position: 'relative', flex: '1 1 calc(var(--row) * 1.33)', maxWidth: 'calc(var(--row) * 2)', height: 'var(--row)', overflow: 'hidden', backgroundColor: 'var(--surface-variant)', '&.Mui-focusVisible': { outline: '2px solid var(--accent)', outlineOffset: -2 } }}
            >
              {/* The image faded; the icon standing in for a missing one stays readable in both themes. */}
              {front ? (
                <AttachmentThumb attachmentId={front} alt="" fromMain fallback={<GhostFallback />} sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block', opacity: 0.45 }} />
              ) : (
                <GhostFallback />
              )}
              <Box sx={{ position: 'absolute', top: 6, right: 6, display: 'flex', gap: 0.5, pointerEvents: 'none' }}>
                <ChangeBadge id={c.id} kind="deleted" force />
              </Box>
              {/* The name on the badge ground, so it reads on a faded image in both themes. */}
              <Box sx={{ position: 'absolute', left: 6, right: 6, bottom: 6, display: 'flex' }}>
                <Typography variant="caption" noWrap sx={{ minWidth: 0, px: 0.75, borderRadius: 'var(--radius-full)', backgroundColor: 'var(--surface)', color: 'var(--fg-2)', fontWeight: 500 }}>
                  {name}
                </Typography>
              </Box>
            </ButtonBase>
          );
        })}
        <Box aria-hidden sx={{ flex: '1000 1 0px', height: 0 }} />
      </Box>
    </DeletedGroup>
  );
  let body: ReactNode;
  if (failed) body = <ChangedFailed text={changedFailed(place)} onRetry={onRetry} />;
  else if (!ready)
    body = (
      <Box sx={{ px: 2.5 }} data-testid="changed-loading">
        <Skeleton variant="rectangular" height={240} sx={{ borderRadius: 'var(--radius-lg)' }} />
      </Box>
    );
  else if (changes.total === 0)
    body = (
      <Typography variant="body2" sx={{ px: 2.5, py: 4, color: 'var(--fg-3)' }} data-testid="changed-empty">
        {changedEmpty(place, 'photo')}
      </Typography>
    );
  else
    body = (
      <Box sx={{ pb: { xs: 12, sm: 5 } }}>
        {hits.length > 0 ? (
          <PhotoWall photos={hits} hrefOf={(p) => `/photos/${p.id}`} forceMarks />
        ) : filtered && !gone ? (
          <NoMatches onClear={() => setFilter(CLEAR)} />
        ) : !gone ? (
          <Typography variant="body2" sx={{ px: 2.5, py: 4, color: 'var(--fg-3)' }} data-testid="changed-not-listed">
            {changedNotListed(changes.added.length + changes.modified.length, 'photo')}
          </Typography>
        ) : null}
        {gone}
      </Box>
    );
  return (
    <Box data-testid="changed-view">
      <TitleBar
        titleTestId="albums-title-button"
        metaTestId="albums-meta"
        head={head}
        title={changedTitle(place)}
        meta={ready ? changedMeta(changes, 'photo', shown) : ' '}
        above={head.phone && <BackLink to={search ? `/albums?${search}` : '/albums'} label="All albums" />}
        filterButton={ui.button}
      />
      {ui.chips}
      {body}
      {comparing && <CompareDialog id={comparing} {...compare} onClose={() => setComparing(null)} />}
    </Box>
  );
}

function GhostFallback() {
  return (
    <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--fg-2)' }}>
      <Icon name="hide_image" />
    </Box>
  );
}

function EmptyLibrary({ onNew }: { onNew: () => void }) {
  return (
    <Box sx={{ mx: { xs: 2, sm: 2.5 }, p: 5, textAlign: 'center', borderRadius: 'var(--radius-lg)', border: '1px dashed var(--border-2)' }}>
      <Icon name="photo_library" style={{ fontSize: 48, color: 'var(--fg-3)' }} />
      <Typography variant="body1" sx={{ mt: 1, fontWeight: 600 }}>
        No albums yet
      </Typography>
      <Typography variant="body2" sx={{ color: 'var(--fg-3)', mb: 2 }}>
        Create one for each album you scan, and nest them (e.g. Grandma’s albums › Wedding 1921).
      </Typography>
      <Can cap="write">
        <Button variant="outlined" onClick={onNew}>
          Create the first album
        </Button>
      </Can>
    </Box>
  );
}

/** A gallery card: three photos as a mosaic, the title, the years and the count. */
export function AlbumCard({ a, lib, filter, search }: { a: AlbumNode; lib: Library; filter: PhotoFilter; search: string }) {
  const photos = lib.subtree(a.album_id);
  const covers = coverPhotos(a, photos, filter);
  const subs = (lib.kids.get(a.album_id) ?? []).length;
  const span = yearSpan(isFiltered(filter) ? photos.filter((p) => matches(p, filter)) : photos);
  const meta = [span, countLabel(photos, filter), subs && !isFiltered(filter) ? albumCount(subs) : null].filter(Boolean).join(' · ');
  const img = (p: LibraryPhoto | undefined, sx: object) =>
    p ? (
      <AttachmentThumb attachmentId={p.front.attachment_id} alt="" fallback={<Box sx={{ ...sx, backgroundColor: 'var(--surface-variant)' }} />} sx={{ ...sx, width: '100%', height: '100%', objectFit: 'cover', display: 'block', minHeight: 0 }} />
    ) : (
      <Box sx={{ ...sx, backgroundColor: 'var(--surface-variant)' }} />
    );
  return (
    <ButtonBase
      component={Link}
      to={search ? `/albums/${a.album_id}?${search}` : `/albums/${a.album_id}`}
      data-testid={`album-card-${a.album_id}`}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'stretch',
        gap: 1.25,
        textAlign: 'left',
        color: 'var(--fg-1)',
        borderRadius: 'var(--radius-lg)',
        '&:hover .cover, &.Mui-focusVisible .cover': { outline: '2px solid var(--primary-50)', outlineOffset: 3 },
      }}
    >
      <Box
        className="cover"
        sx={{
          width: '100%',
          aspectRatio: '4 / 3',
          borderRadius: 'var(--radius-lg)',
          overflow: 'hidden',
          display: 'grid',
          gap: '3px',
          backgroundColor: 'var(--surface-variant)',
          ...(covers.length >= 3
            ? { gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gridTemplateRows: 'minmax(0, 1fr) minmax(0, 1fr)' }
            : covers.length === 2
              ? { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gridTemplateRows: 'minmax(0, 1fr)' }
              : { gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: 'minmax(0, 1fr)' }),
        }}
      >
        {covers.length === 0 ? (
          <Box sx={{ display: 'grid', placeItems: 'center' }}>
            <Icon name="photo_library" style={{ fontSize: 40, color: 'var(--fg-3)' }} />
          </Box>
        ) : (
          <>
            {img(covers[0], covers.length >= 3 ? { gridRow: '1 / 3' } : {})}
            {covers[1] && img(covers[1], {})}
            {covers[2] && img(covers[2], {})}
          </>
        )}
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
        <Typography sx={{ fontSize: 16, fontWeight: 600, lineHeight: 1.35 }}>{a.title}</Typography>
        <Typography sx={{ fontSize: 13, lineHeight: 1.5, color: 'var(--fg-3)' }}>{meta}</Typography>
      </Box>
    </ButtonBase>
  );
}

const KIND_LABEL: Record<string, string> = { 'family-history': 'Family history', personal: 'My own photos', other: 'Other' };

function AlbumView({
  albumId,
  lib,
  libLoading,
  filter,
  setFilter,
  head,
  search,
  onNewSub,
}: {
  albumId: string;
  lib: Library;
  libLoading: boolean;
  filter: PhotoFilter;
  setFilter: (f: PhotoFilter) => void;
  head: Head;
  search: string;
  onNewSub: () => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: photoKeys.album(albumId), queryFn: ({ signal }) => getAlbum(albumId, { signal }) });
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [alsoPhotos, setAlsoPhotos] = useState(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [order, setOrder] = useState<string[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const canWrite = useCan('write');
  const refresh = () => qc.invalidateQueries({ queryKey: ['albums'] });
  const upload = useUploadQueue((f) => uploadPhoto(f, albumId), { onDone: () => void refresh() });

  const all = lib.subtree(albumId);
  const ui = useFilterUi(all, filter, setFilter, lib);
  // A new filter hides photos: start the selection again.
  const filterKey = JSON.stringify(filter);
  useEffect(() => setSelected(new Set()), [filterKey]);

  if (q.isError) {
    const problem = <Box sx={{ p: 3 }}>{head.toggle}<ProblemDetailsDisplay error={q.error} /></Box>;
    // The page's own controls stay above the deleted page: the panel toggle, and on phones the way to every album.
    const chrome = (head.toggle || head.phone) && (
      <Box sx={{ px: { xs: 2.5, sm: 3 }, pt: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
        {head.toggle}
        {head.phone && <BackLink to={search ? `/albums?${search}` : '/albums'} label="All albums" />}
      </Box>
    );
    return isNotFoundError(q.error) ? <MissingRecord id={albumId} fallback={problem} chrome={chrome} /> : problem;
  }
  const d = q.data?.data;
  if (!d || libLoading) return <Box sx={{ p: 2.5 }}><Skeleton variant="rectangular" height={320} sx={{ borderRadius: 'var(--radius-lg)' }} /></Box>;

  const filtered = isFiltered(filter);
  const subs = d.children.length;
  const ordered = order ? order.map((id) => lib.photos.get(id)).filter((p): p is LibraryPhoto => !!p) : all;
  const hits = filtered ? ordered.filter((p) => matches(p, filter)) : ordered;
  const span = d.album.date_range ?? yearSpan(all);
  const meta = [span, countLabel(all, filter), subs && !filtered ? albumCount(subs) : null, KIND_LABEL[d.album.kind] ?? null].filter(Boolean).join(' · ');
  // Reordering is for the album's own photos, all in view: no filter, no albums inside.
  const canReorder = canWrite && !filtered && subs === 0 && all.length > 1;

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
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setSelected(new Set());
      await refresh();
    } catch (e) {
      setError((e as Error).message || 'Could not update the album');
    }
  };
  /** Take the selected photos out of this album and every album inside it that holds them. */
  const removeSelected = () =>
    act(async () => {
      const ids = [...selected];
      const byAlbum = new Map<string, string[]>();
      const inTree = (id: string): string[] => [id, ...(lib.kids.get(id) ?? []).flatMap((k) => inTree(k.album_id))];
      for (const a of inTree(albumId)) {
        const own = new Set(lib.own(a));
        const hit = ids.filter((x) => own.has(x));
        if (hit.length) byAlbum.set(a, hit);
      }
      for (const [a, remove] of byAlbum) await updateAlbumItems({ album_id: a, remove });
    });
  const reorder = async (ids: string[]) => {
    setOrder(ids);
    await act(() => updateAlbumItems({ album_id: albumId, order: ids }));
    setOrder(null);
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
      sx={{ position: 'relative', minHeight: '100%' }}
      data-testid="album-view"
    >
      {dropping && (
        <Box sx={{ position: 'absolute', inset: 8, zIndex: 5, border: '2px dashed var(--primary-50)', borderRadius: 'var(--radius-lg)', backgroundColor: 'var(--accent-bg)', display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
          <Typography sx={{ fontWeight: 600, color: 'var(--accent)' }}>Drop photos to add them to “{d.album.title}”</Typography>
        </Box>
      )}
      <TitleBar
        titleTestId="albums-title-button"
        metaTestId="albums-meta"
        head={head}
        title={d.album.title}
        idCopy={albumId}
        meta={meta}
        above={
          head.phone ? (
            <BackLink
              to={(() => {
                const up = d.breadcrumb[d.breadcrumb.length - 1];
                const path = up ? `/albums/${up.id}` : '/albums';
                return search ? `${path}?${search}` : path;
              })()}
              label={d.breadcrumb[d.breadcrumb.length - 1]?.title ?? 'All albums'}
            />
          ) : (
            d.breadcrumb.length > 0 && (
              <Breadcrumbs sx={{ fontSize: 'var(--text-label)', mb: 0.25 }}>
                {d.breadcrumb.map((b) => (
                  <Typography key={b.id} component={Link} to={`/albums/${b.id}`} variant="caption" sx={{ color: 'var(--accent)', textDecoration: 'none' }}>
                    {b.title}
                  </Typography>
                ))}
              </Breadcrumbs>
            )
          )
        }
        filterButton={ui.button}
        actions={
          <Can cap="write">
            <Tooltip title="More album actions">
              <IconButton aria-label="More album actions" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(e.currentTarget)} data-testid="album-more">
                <Icon name="more_horiz" />
              </IconButton>
            </Tooltip>
            <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
              <MenuItem onClick={() => (setMenu(null), setEditing(true))} data-testid="album-edit">
                <ListItemIcon><Icon name="edit" /></ListItemIcon>
                Edit album
              </MenuItem>
              <MenuItem onClick={() => (setMenu(null), onNewSub())} data-testid="album-new-sub">
                <ListItemIcon><Icon name="create_new_folder" /></ListItemIcon>
                New album inside
              </MenuItem>
              <MenuItem onClick={() => (setMenu(null), setDeleting(true))} data-testid="album-delete">
                <ListItemIcon><Icon name="delete" /></ListItemIcon>
                Delete album
              </MenuItem>
            </Menu>
            {head.phone ? (
              <AddFab label="Add photos" icon="upload" onClick={() => fileInput.current?.click()} testId="album-upload" />
            ) : (
              <Button variant="contained" startIcon={<Icon name="upload" />} onClick={() => fileInput.current?.click()} data-testid="album-upload" sx={{ ml: 0.75, whiteSpace: 'nowrap' }}>
                Add photos
              </Button>
            )}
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
          </Can>
        }
      />
      {head.phone && <SubAlbumStrip albumId={albumId} lib={lib} filter={filter} search={search} />}
      {ui.chips}
      {d.album.description && (
        <Box sx={{ px: { xs: 2, sm: 2.5 }, mb: 2, maxWidth: 760, color: 'var(--fg-2)' }}>
          <Markdown className="md-compact">{d.album.description}</Markdown>
        </Box>
      )}
      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mx: 2.5, mb: 2 }}>
          {error}
        </Alert>
      )}
      <UploadProgress items={upload.items} onClear={upload.clear} />
      {selected.size > 0 && (
        <Box sx={{ position: 'sticky', top: 0, zIndex: 2, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, px: { xs: 2, sm: 2.5 }, py: 1, backgroundColor: 'var(--surface)', borderBottom: '1px solid var(--border-1)' }} data-testid="photo-selection-bar">
          <Typography variant="body2" sx={{ fontWeight: 600, mr: 'auto' }}>
            {selected.size} selected
          </Typography>
          {selected.size === 1 && (
            <Button size="small" onClick={() => void act(() => updateAlbum({ album_id: albumId, cover_photo_id: [...selected][0]! }))}>
              Make cover
            </Button>
          )}
          <Button size="small" color="inherit" onClick={() => void removeSelected()} data-testid="photos-remove">
            Remove from album
          </Button>
          <Button size="small" color="error" onClick={() => setConfirmDelete(true)} data-testid="photos-delete">
            Delete
          </Button>
          <Button size="small" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </Box>
      )}
      {all.length === 0 ? (
        canWrite ? (
          <ButtonBase onClick={() => fileInput.current?.click()} sx={{ mx: { xs: 2, sm: 2.5 }, width: { xs: 'calc(100% - 32px)', sm: 'calc(100% - 40px)' }, display: 'block', p: 6, textAlign: 'center', borderRadius: 'var(--radius-lg)', border: '1px dashed var(--border-2)', color: 'var(--fg-3)' }}>
            <Icon name="add_photo_alternate" style={{ fontSize: 44 }} />
            <Typography variant="body1" sx={{ fontWeight: 600, color: 'var(--fg-1)', mt: 1 }}>
              Drop scans or photos here
            </Typography>
            <Typography variant="body2">or click to choose files. Add the back of each print afterwards, on the photo.</Typography>
          </ButtonBase>
        ) : (
          <Typography variant="body2" sx={{ p: 6, textAlign: 'center', color: 'var(--fg-3)' }}>
            No photos in this album yet.
          </Typography>
        )
      ) : hits.length === 0 ? (
        <NoMatches onClear={() => setFilter(CLEAR)} />
      ) : (
        <Box sx={{ pb: { xs: 12, sm: 5 } }}>
          {canReorder && (
            <Typography variant="caption" sx={{ display: 'block', px: { xs: 2, sm: 2.5 }, pb: 1, color: 'var(--fg-3)' }}>
              Drag photos to reorder them
            </Typography>
          )}
          <PhotoWall
            photos={hits}
            hrefOf={(p) => `/albums/${albumId}/photos/${p.id}`}
            coverId={d.album.cover_photo_id}
            {...(canWrite
              ? {
                  selected,
                  onToggle: (id: string) =>
                    setSelected((s) => {
                      const n = new Set(s);
                      if (n.has(id)) n.delete(id);
                      else n.add(id);
                      return n;
                    }),
                }
              : {})}
            {...(canReorder ? { onReorder: (ids: string[]) => void reorder(ids) } : {})}
          />
        </Box>
      )}

      {confirmDelete && (
        <ConfirmDeleteDialog
          title={selected.size === 1 ? 'Delete this photo?' : `Delete ${selected.size} photos?`}
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            for (const id of selected) await deletePhoto(id);
            setSelected(new Set());
            await refresh();
          }}
        >
          {selected.size === 1 ? 'The photo' : 'The photos'} leave every album they are in, with their people, dates and back
          transcriptions. To only take {selected.size === 1 ? 'it' : 'them'} out of this album, use “Remove from album”.
        </ConfirmDeleteDialog>
      )}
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
    <Box sx={{ mx: { xs: 2, sm: 2.5 }, mb: 2, p: 2, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-1)', backgroundColor: 'var(--surface)' }} data-testid="upload-progress">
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

