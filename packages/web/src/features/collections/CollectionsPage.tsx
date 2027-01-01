import {
  Badge as MuiBadge,
  Box,
  Breadcrumbs,
  Button,
  ButtonBase,
  Drawer,
  Fab,
  IconButton,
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
import { useMemo, useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { Link } from '../../ui/Link';
import { useNavigate } from '../../ui/useAppNavigate';
import { ConfirmDeleteDialog, Icon, IdCopy, Markdown, ProblemDetailsDisplay } from '../../ui';
import { useUrlParams } from '../../ui/useUrlState';
import {
  createCollection,
  deleteCollection,
  getSourceLibrary,
  sourceLibraryKey,
  updateCollection,
  updateCollectionItems,
  type LibraryCollection,
  type LibrarySource,
} from '../../api/collections';
import { Can } from '../../auth/Can';
import { useCan } from '../../auth/use-can';
import { SheetHandle } from '../albums/FilterPopover';
import { CollectionDialog } from './CollectionDialog';
import { AddSourcesDialog } from './AddSourcesDialog';
import { SourceFilterPopover } from './SourceFilterPopover';
import { SourceReader } from './SourceReader';
import { SourcesPanel, SOURCES_PANEL_WIDTH, jobOf, type SourcesView } from './SourcesPanel';
import {
  NEEDS,
  NO_FILTER,
  about,
  activeChips,
  buildLibrary,
  byStartYear,
  collectionCount,
  countLabel,
  dayLabel,
  filterParams,
  isFiltered,
  kindLabel,
  matches,
  readFilter,
  sourceCount,
  tileLimit,
  titleAndRange,
  yearGroups,
  yearRange,
  type Library,
  type SourceFilter,
} from './source-library';

/**
 * Collections, redesigned (the Sources tab opens here): a hideable panel on
 * the left (the library and your collections, opening nested collections in
 * place) and on the right all collections as cards, all sources, or one
 * collection (its sources and those of the collections inside it) by
 * document date, grouped by year. Tap a source to read it here; Earlier and
 * Later step through what is in view. Filter by period, people, kind, files
 * and what still needs work; the filter lives in the URL and stays on while
 * you move between collections. Adding or removing a source never changes the
 * source. Your own edits apply at once.
 *
 * URL: /collections (all collections), /collections?view=sources (all
 * sources), /collections/:collectionId; read=S-… opens the reader; filters:
 * from, to, people, kinds, files, needs (comma lists).
 */

export const collectionKeys = { all: ['collections'] as const };

const PANEL_KEY = 'rootline.sources.panelHidden';
const STEP = 200;

export function CollectionsPage() {
  const { collectionId } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const theme = useTheme();
  // The side panel from tablet width up (the mockups are 834 px wide); phones get the title sheet.
  const wide = useMediaQuery(theme.breakpoints.up('sm'));
  const url = useUrlParams();
  const libQ = useQuery({ queryKey: sourceLibraryKey, queryFn: ({ signal }) => getSourceLibrary({ signal }) });
  const lib = useMemo(() => buildLibrary(libQ.data?.data), [libQ.data]);
  const filter = readFilter(url.get);
  const view: SourcesView = collectionId ? { kind: 'collection', id: collectionId } : url.get('view') === 'sources' ? { kind: 'all' } : { kind: 'home' };
  const filterSearch = new URLSearchParams(Object.entries(filterParams(filter)).filter((e): e is [string, string] => !!e[1])).toString();

  const [panelHidden, setPanelHidden] = useState(() => {
    try {
      return window.localStorage.getItem(PANEL_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  const panelOpen = wide ? !panelHidden : sheetOpen;
  const togglePanel = () => {
    if (!wide) return setSheetOpen((o) => !o);
    setPanelHidden((h) => {
      try {
        window.localStorage.setItem(PANEL_KEY, h ? '0' : '1');
      } catch {
        // private mode: just not remembered
      }
      return !h;
    });
  };

  const [creating, setCreating] = useState<{ parent: string | null } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['collections'] });
  // Filters refine what is in view: replace, so Back skips each tap (docs/ui/ui-rules.md §2.4).
  const setFilter = (f: SourceFilter) => url.set(filterParams(f), 'replace');

  const panel = (
    <SourcesPanel
      lib={lib}
      view={view}
      filter={filter}
      search={filterSearch}
      onNew={(parent) => setCreating({ parent })}
      onNavigate={wide ? undefined : (drilled) => !drilled && setSheetOpen(false)}
      fullWidth={!wide}
    />
  );
  const toggle = (
    <Tooltip title={panelOpen ? 'Hide collections panel' : 'Show collections panel'}>
      <IconButton aria-label={panelOpen ? 'Hide collections panel' : 'Show collections panel'} aria-expanded={panelOpen} aria-controls="sources-panel" onClick={togglePanel} data-testid="sources-panel-toggle" sx={{ color: panelOpen && wide ? 'var(--accent)' : 'var(--fg-1)' }}>
        <Icon name={panelOpen ? 'left_panel_close' : 'left_panel_open'} />
      </IconButton>
    </Tooltip>
  );
  const head: Head = { phone: !wide, toggle: wide ? toggle : null, openList: () => setSheetOpen(true), listOpen: sheetOpen };

  const col = view.kind === 'collection' ? lib.colById.get(view.id) : undefined;
  const scope = view.kind === 'collection' ? lib.subtree(view.id) : lib.sources;
  const hits = isFiltered(filter) ? scope.filter((s) => matches(s, filter)) : scope;
  const readId = url.get('read');
  const reading = readId ? lib.byId.get(readId) : undefined;
  const job = jobOf(view, filter);
  const title = col ? col.title : view.kind === 'all' ? (job === 'text' ? 'Needs a transcript' : job === 'date' ? 'Needs a date' : 'All sources') : 'All collections';

  let content: ReactNode;
  if (libQ.isError) {
    content = (
      <Box sx={{ p: 3 }}>
        <ProblemDetailsDisplay error={libQ.error} />
      </Box>
    );
  } else if (libQ.isLoading) {
    content = <Skeleton variant="rectangular" height={320} sx={{ m: 2.5, borderRadius: 'var(--radius-lg)' }} />;
  } else if (view.kind === 'collection' && !col) {
    content = (
      <Box sx={{ p: 3 }}>
        <Typography component="h1" variant="h5" gutterBottom>
          Collection not found
        </Typography>
        <Link to="/collections">All collections</Link>
      </Box>
    );
  } else if (reading) {
    content = (
      <SourceReader
        key={reading.id}
        source={reading}
        list={hits.some((s) => s.id === reading.id) ? hits : scope}
        from={title}
        onClose={() => url.set({ read: null }, 'push')}
        onStep={(id) => url.set({ read: id }, 'replace')}
        collectionId={col && lib.own(col.id).includes(reading.id) ? col.id : null}
        phone={!wide}
      />
    );
  } else if (view.kind === 'collection' && col) {
    content = <CollectionView key={col.id} col={col} lib={lib} hits={hits} scope={scope} filter={filter} setFilter={setFilter} head={head} search={filterSearch} onNewSub={() => setCreating({ parent: col.id })} />;
  } else if (view.kind === 'all') {
    content = <AllSourcesView title={title} lib={lib} hits={hits} filter={filter} setFilter={setFilter} head={head} job={job} />;
  } else {
    content = <HomeView lib={lib} filter={filter} setFilter={setFilter} head={head} search={filterSearch} onNew={() => setCreating({ parent: null })} />;
  }

  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'stretch', position: 'relative' }} data-testid="collections-page">
      {wide ? (
        <Box
          component="aside"
          id="sources-panel"
          aria-label="Collections panel"
          sx={{
            flexShrink: 0,
            width: panelOpen ? SOURCES_PANEL_WIDTH : 0,
            visibility: panelOpen ? 'visible' : 'hidden',
            overflowX: 'hidden',
            overflowY: 'auto',
            backgroundColor: 'var(--surface)',
            borderRight: '1px solid var(--border-1)',
            transition: 'width 240ms cubic-bezier(0.2, 0, 0, 1), visibility 240ms',
            '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
          }}
        >
          {libQ.isLoading ? <Skeleton variant="rectangular" height={240} sx={{ m: 1.5, borderRadius: 'var(--radius-md)' }} /> : panel}
        </Box>
      ) : (
        <Drawer
          anchor="bottom"
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          slotProps={{ paper: { id: 'sources-panel', 'aria-label': 'Choose from your collections', sx: { maxHeight: '90dvh', borderRadius: '24px 24px 0 0', backgroundColor: 'var(--surface)', pb: 'env(safe-area-inset-bottom)' } } }}
        >
          <SheetHandle />
          {panel}
        </Drawer>
      )}
      <Box component="main" sx={{ flex: 1, minWidth: 0, overflowY: 'auto' }}>
        {content}
      </Box>
      {creating && (
        <CollectionDialog
          heading={creating.parent ? 'New sub-collection' : 'New collection'}
          submitLabel="Create collection"
          onClose={() => setCreating(null)}
          onSubmit={async (v) => {
            const res = await createCollection({ title: v.title, ...(creating.parent ? { parent_id: creating.parent } : {}), ...(v.description.trim() ? { description: v.description } : {}) });
            if (res.data.status === 'exists') throw new Error(`A collection titled “${v.title}” already exists here.`);
            await refresh();
            if (res.data.collection_id) navigate(`/collections/${res.data.collection_id}`);
          }}
        />
      )}
    </Box>
  );
}

/** How the title row behaves: a panel toggle on wide screens; on phones the title opens the collection list. */
export interface Head {
  phone: boolean;
  toggle: ReactNode;
  openList: () => void;
  listOpen: boolean;
}

export function TitleBar({ head, title, idCopy, meta, above, actions, filterButton, titleTestId = 'sources-title-button' }: { head: Head; title: string; idCopy?: string; meta: string; above?: ReactNode; actions?: ReactNode; filterButton: ReactNode; titleTestId?: string }) {
  const heading = head.phone ? (
    <ButtonBase
      onClick={head.openList}
      aria-haspopup="dialog"
      aria-expanded={head.listOpen}
      data-testid={titleTestId}
      sx={{ justifyContent: 'flex-start', textAlign: 'left', minHeight: 44, borderRadius: 'var(--radius-sm)', color: 'var(--fg-1)', '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}
    >
      <Box component="span" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 30, lineHeight: 1.1, letterSpacing: '-0.01em', textWrap: 'balance', overflowWrap: 'anywhere' }}>
        {title}
        <Icon name="unfold_more" style={{ fontSize: 24, marginLeft: 6, verticalAlign: -3, color: 'var(--accent)' }} />
      </Box>
    </ButtonBase>
  ) : (
    title
  );
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: { xs: 0.5, sm: 1.5 }, flexWrap: head.phone ? 'nowrap' : 'wrap', pl: 2, pr: { xs: 1, sm: 2 }, pt: { xs: 1.5, sm: 2 }, pb: { xs: 1.5, sm: 1.75 } }}>
      {head.toggle && <Box sx={{ pt: 0.5 }}>{head.toggle}</Box>}
      <Box sx={{ flex: '1 1 200px', minWidth: 0 }}>
        {above}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
          <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 'var(--text-headline)', lineHeight: 1.15, letterSpacing: '-0.01em', overflowWrap: 'anywhere', minWidth: 0 }}>
            {heading}
          </Typography>
          {idCopy && <IdCopy id={idCopy} />}
        </Box>
        <Typography variant="body2" sx={{ mt: 0.25, color: 'var(--fg-3)' }} data-testid="sources-meta">
          {meta}
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: head.phone ? 'nowrap' : 'wrap', ml: 'auto', pt: head.phone ? (above ? 3.5 : 0) : 0 }}>
        {filterButton}
        {actions}
      </Box>
    </Box>
  );
}

/** Phones: the add action as a floating button at the bottom right ("New collection", "Add sources"). */
export function AddFab({ label, onClick, testId }: { label: string; onClick: () => void; testId: string }) {
  return (
    <Fab color="primary" aria-label={label} title={label} onClick={onClick} data-testid={testId} sx={{ position: 'fixed', right: 16, bottom: 'calc(24px + env(safe-area-inset-bottom))', zIndex: 3, width: 56, height: 56, borderRadius: '16px', boxShadow: 'var(--elev-3)' }}>
      <Icon name="add" style={{ fontSize: 26 }} />
    </Fab>
  );
}

/** The filter button (with how many filters are on), its popover or sheet, and the row of chips that are on. */
function useFilterUi(sources: LibrarySource[], filter: SourceFilter, setFilter: (f: SourceFilter) => void, lib: Library) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const on = activeChips(filter, (id) => {
    for (const s of lib.sources) {
      const p = s.people.find((q) => q.person_id === id);
      if (p?.name) return p.name;
    }
    return 'Unknown person';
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
          data-testid="source-filter-button"
          sx={{ backgroundColor: on.length || anchor ? 'var(--accent-bg)' : 'transparent', color: on.length || anchor ? 'var(--accent)' : 'var(--fg-1)' }}
        >
          <MuiBadge badgeContent={on.length} color="primary" invisible={!on.length}>
            <Icon name="filter_list" />
          </MuiBadge>
        </IconButton>
      </Tooltip>
      <SourceFilterPopover anchor={anchor} onClose={() => setAnchor(null)} sources={sources} filter={filter} onChange={setFilter} />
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
      <Button onClick={() => setFilter(NO_FILTER)}>Clear all</Button>
    </Box>
  );
  return { button, chips };
}

function NoMatches({ onClear }: { onClear: () => void }) {
  return (
    <Box sx={{ py: 9, px: 3, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.75, textAlign: 'center' }} data-testid="sources-no-matches">
      <Icon name="article" style={{ fontSize: 36, color: 'var(--fg-3)' }} />
      <Typography sx={{ fontSize: 16, fontWeight: 600 }}>No sources match these filters</Typography>
      <Button onClick={onClear}>Clear all filters</Button>
    </Box>
  );
}

/* ------------------------------------------------------------------ */
/* All collections                                                    */
/* ------------------------------------------------------------------ */

function HomeView({ lib, filter, setFilter, head, search, onNew }: { lib: Library; filter: SourceFilter; setFilter: (f: SourceFilter) => void; head: Head; search: string; onNew: () => void }) {
  const canWrite = useCan('write');
  const { button, chips } = useFilterUi(lib.sources, filter, setFilter, lib);
  const filtered = isFiltered(filter);
  const top = lib.kids.get(null) ?? [];
  const has = (c: LibraryCollection) => !filtered || lib.subtree(c.id).some((s) => matches(s, filter));
  const shown = top.filter(has);
  const link = (id: string) => (search ? `/collections/${id}?${search}` : `/collections/${id}`);

  return (
    <>
      <TitleBar
        head={head}
        title="All collections"
        meta={`${collectionCount(top.length)} · ${countLabel(lib.sources, filter)}`}
        filterButton={button}
        actions={
          canWrite && !head.phone ? (
            <Button variant="contained" startIcon={<Icon name="add" />} onClick={onNew} sx={{ ml: 0.75 }}>
              New collection
            </Button>
          ) : null
        }
      />
      {chips}
      {top.length === 0 ? (
        <Box sx={{ py: 9, px: 3, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, textAlign: 'center' }} data-testid="collections-empty">
          <Icon name="collections_bookmark" style={{ fontSize: 36, color: 'var(--fg-3)' }} />
          <Typography sx={{ fontSize: 16, fontWeight: 600 }}>No collections yet</Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', maxWidth: 360 }}>
            A collection is a set of sources, such as a family’s letters, listed by the date of each document.
          </Typography>
        </Box>
      ) : shown.length === 0 ? (
        <NoMatches onClear={() => setFilter(NO_FILTER)} />
      ) : (
        <Box sx={{ px: { xs: 2, sm: 2.5 }, pb: head.phone ? 12 : 5, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {shown.map((t) => (
            <CollectionBox key={t.id} c={t} lib={lib} filter={filter} phone={head.phone} link={link} has={has} />
          ))}
        </Box>
      )}
      {canWrite && head.phone && <AddFab label="New collection" onClick={onNew} testId="sources-fab" />}
    </>
  );
}

/** "To transcribe" in amber that reads at 4.5:1 or better on both themes. */
function useTodoColor() {
  return useTheme().palette.mode === 'dark' ? 'var(--secondary-70)' : 'var(--secondary-40)';
}

/** Scans and what is left to transcribe, for a box or a tile. */
function Stats({ list }: { list: LibrarySource[] }) {
  const todoColor = useTodoColor();
  const scans = list.filter((s) => s.scan).length;
  const todo = list.filter(NEEDS.text.test).length;
  return (
    <Box component="span" sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1.75, rowGap: 0.25, fontSize: 13, lineHeight: 1.5, color: 'var(--fg-3)' }}>
      <span>{scans ? `${scans.toLocaleString('en')} ${scans === 1 ? 'scan' : 'scans'}` : 'No scans'}</span>
      {todo > 0 && <Box component="span" sx={{ color: todoColor, fontWeight: 500 }}>{`${todo.toLocaleString('en')} to transcribe`}</Box>}
    </Box>
  );
}

const clamp2 = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } as const;

/**
 * One top-level collection: a bordered box whose header opens it ("1898 to
 * 1982 · 20 sources in 5 sub-collections"), its sub-collections as tiles
 * inside (by start year; five and "Show N more" past six, three on phones),
 * or, with none, its description and stats right in the box.
 */
function CollectionBox({ c, lib, filter, phone, link, has }: { c: LibraryCollection; lib: Library; filter: SourceFilter; phone: boolean; link: (id: string) => string; has: (c: LibraryCollection) => boolean }) {
  const [expanded, setExpanded] = useState(false);
  const all = lib.subtree(c.id);
  const list = isFiltered(filter) ? all.filter((s) => matches(s, filter)) : all;
  const kids = byStartYear(lib, (lib.kids.get(c.id) ?? []).filter(has));
  const { name, range } = titleAndRange(c.title, all);
  const { shown, more } = tileLimit(kids.length, expanded, phone);
  const subs = kids.length ? ` in ${kids.length.toLocaleString('en')} ${kids.length === 1 ? 'sub-collection' : 'sub-collections'}` : '';
  const blurb = firstParagraph(c.description) || about(list);
  const tileGrid = { display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(max(220px, calc((100% - 24px) / 3)), 1fr))' } as const;

  return (
    <Box component="section" aria-label={c.title} data-testid={`collection-box-${c.id}`} sx={{ border: '1px solid var(--border-2)', borderRadius: 'var(--radius-lg)', backgroundColor: 'var(--surface)', p: { xs: 1.5, sm: 2 }, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <ButtonBase component={Link} to={link(c.id)} data-testid={`collection-section-${c.id}`} sx={{ justifyContent: 'flex-start', textAlign: 'left', gap: 1.25, minHeight: 44, mx: -0.5, px: 0.5, borderRadius: 'var(--radius-sm)', color: 'var(--fg-1)', '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ fontSize: 18, fontWeight: 600, lineHeight: 1.3 }}>
            {name}
          </Typography>
          <Typography component="span" sx={{ display: 'block', mt: 0.25, fontSize: 13, color: 'var(--fg-3)' }}>
            {[range, countLabel(all, filter) + subs].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        <Icon name="chevron_right" style={{ color: 'var(--fg-3)' }} />
      </ButtonBase>
      {kids.length === 0 ? (
        <>
          {blurb && <Typography sx={{ fontSize: 14, lineHeight: 1.5, color: 'var(--fg-2)', textWrap: 'pretty', ...clamp2 }}>{blurb}</Typography>}
          <Stats list={list} />
        </>
      ) : (
        <>
          <Box sx={tileGrid}>
            {kids.slice(0, shown).map((k) => (
              <CollectionCard key={k.id} c={k} lib={lib} filter={filter} to={link(k.id)} />
            ))}
            {!phone && (more > 0 || expanded) && kids.length > 6 && (
              <ButtonBase
                onClick={() => setExpanded((e) => !e)}
                aria-expanded={expanded}
                data-testid={`collection-more-${c.id}`}
                sx={{ minHeight: 96, borderRadius: 'var(--radius-md)', border: '1px dashed var(--border-3)', color: 'var(--accent)', fontSize: 14, fontWeight: 500, '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}
              >
                {expanded ? 'Show fewer' : `Show ${more.toLocaleString('en')} more`}
              </ButtonBase>
            )}
          </Box>
          {phone && (more > 0 || (expanded && kids.length > 3)) && (
            <Button onClick={() => setExpanded((e) => !e)} aria-expanded={expanded} data-testid={`collection-more-${c.id}`} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
              {expanded ? 'Show fewer' : `Show ${more.toLocaleString('en')} more`}
            </Button>
          )}
        </>
      )}
    </Box>
  );
}

/** A sub-collection inside its box: name, dates and count, two lines of description, stats. */
function CollectionCard({ c, lib, filter, to }: { c: LibraryCollection; lib: Library; filter: SourceFilter; to: string }) {
  const all = lib.subtree(c.id);
  const list = isFiltered(filter) ? all.filter((s) => matches(s, filter)) : all;
  const { name, range } = titleAndRange(c.title, all);
  // The collection's own description, else a line written from its sources.
  const blurb = firstParagraph(c.description) || about(list);
  return (
    <ButtonBase
      component={Link}
      to={to}
      data-testid={`collection-card-${c.id}`}
      sx={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', textAlign: 'left', p: 1.75, borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-variant)', color: 'var(--fg-1)', '&:hover': { backgroundColor: 'var(--neutral-90)' }, '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}
    >
      <Typography sx={{ fontSize: 15, fontWeight: 600, lineHeight: 1.35 }}>{name}</Typography>
      <Typography sx={{ fontSize: 13, lineHeight: 1.5, color: 'var(--fg-3)' }}>{[range, countLabel(all, filter)].filter(Boolean).join(' · ')}</Typography>
      {blurb && <Typography sx={{ mt: 1, fontSize: 14, lineHeight: 1.5, color: 'var(--fg-2)', textWrap: 'pretty', ...clamp2 }}>{blurb}</Typography>}
      <Box sx={{ mt: 'auto', pt: 1.25 }}>
        <Stats list={list} />
      </Box>
    </ButtonBase>
  );
}

/** The first paragraph of a Markdown description, as plain text. */
function firstParagraph(md: string): string {
  const p = md.trim().split(/\n\s*\n/)[0] ?? '';
  return p.replace(/^#+\s*/gm, '').replace(/[*_`]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* All sources and one collection: by year                            */
/* ------------------------------------------------------------------ */

function AllSourcesView({ title, lib, hits, filter, setFilter, head, job }: { title: string; lib: Library; hits: LibrarySource[]; filter: SourceFilter; setFilter: (f: SourceFilter) => void; head: Head; job: string | null }) {
  const { button, chips } = useFilterUi(lib.sources, filter, setFilter, lib);
  return (
    <>
      <TitleBar head={head} title={title} meta={countLabel(lib.sources, filter)} filterButton={button} />
      {/* A library job is the filter itself: no chip row for it. */}
      {!job && chips}
      {hits.length === 0 ? isFiltered(filter) && !job ? <NoMatches onClear={() => setFilter(NO_FILTER)} /> : <Nothing job={job} /> : <YearList hits={hits} job={job} phone={head.phone} />}
    </>
  );
}

function Nothing({ job }: { job: string | null }) {
  return (
    <Typography variant="body2" sx={{ px: 2.5, py: 4, color: 'var(--fg-3)' }}>
      {job === 'text' ? 'Every source with a scan has a transcript.' : job === 'date' ? 'Every source has a date.' : 'No sources in your collections yet.'}
    </Typography>
  );
}

function CollectionView({
  col,
  lib,
  hits,
  scope,
  filter,
  setFilter,
  head,
  search,
  onNewSub,
}: {
  col: LibraryCollection;
  lib: Library;
  hits: LibrarySource[];
  scope: LibrarySource[];
  filter: SourceFilter;
  setFilter: (f: SourceFilter) => void;
  head: Head;
  search: string;
  onNewSub: () => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const canWrite = useCan('write');
  const { button, chips } = useFilterUi(scope, filter, setFilter, lib);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['collections'] });
  const crumbs: LibraryCollection[] = [];
  for (let cur = col.parent_id, g = 0; cur && g < 100; g++) {
    const p = lib.colById.get(cur);
    if (!p) break;
    crumbs.unshift(p);
    cur = p.parent_id;
  }
  const link = (id: string | null) => {
    const path = id ? `/collections/${id}` : '/collections';
    return search ? `${path}?${search}` : path;
  };
  const parent = crumbs[crumbs.length - 1];
  const above = head.phone ? (
    <ButtonBase component={Link} to={link(parent?.id ?? null)} data-testid="sources-back-link" sx={{ gap: 0.25, ml: -0.75, minHeight: 32, px: 0.5, borderRadius: 'var(--radius-sm)', color: 'var(--accent)', fontSize: 14, fontWeight: 500 }}>
      <Icon name="chevron_left" />
      {parent?.title ?? 'All collections'}
    </ButtonBase>
  ) : crumbs.length ? (
    <Breadcrumbs sx={{ mb: 0.5, fontSize: 13 }}>
      <Link to={link(null)}>All collections</Link>
      {crumbs.map((b) => (
        <Link key={b.id} to={link(b.id)}>
          {b.title}
        </Link>
      ))}
    </Breadcrumbs>
  ) : undefined;
  const kidsOf = (id: string) => lib.kids.get(id) ?? [];
  // A collection cannot move into itself or any collection inside it.
  const blocked = new Set<string>([col.id]);
  for (const stack = [col.id]; stack.length; ) {
    for (const k of kidsOf(stack.pop()!)) {
      if (blocked.has(k.id)) continue;
      blocked.add(k.id);
      stack.push(k.id);
    }
  }
  const span = yearRange(scope);

  return (
    <Box data-testid="collection-view">
      <TitleBar
        head={head}
        title={col.title}
        idCopy={col.id}
        above={above}
        meta={[span, countLabel(scope, filter)].filter(Boolean).join(' · ')}
        filterButton={button}
        actions={
          <Can cap="write">
            <Tooltip title="More collection actions">
              <IconButton aria-label="More collection actions" aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget)} data-testid="collection-more">
                <Icon name="more_horiz" />
              </IconButton>
            </Tooltip>
            <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
              <MenuItem
                onClick={() => {
                  setMenu(null);
                  setEditing(true);
                }}
                data-testid="collection-edit"
              >
                <ListItemIcon>
                  <Icon name="edit" />
                </ListItemIcon>
                Edit
              </MenuItem>
              <MenuItem
                onClick={() => {
                  setMenu(null);
                  onNewSub();
                }}
                data-testid="collection-new-sub"
              >
                <ListItemIcon>
                  <Icon name="create_new_folder" />
                </ListItemIcon>
                New sub-collection
              </MenuItem>
              <MenuItem
                onClick={() => {
                  setMenu(null);
                  setDeleting(true);
                }}
                data-testid="collection-delete"
              >
                <ListItemIcon>
                  <Icon name="delete" />
                </ListItemIcon>
                Delete
              </MenuItem>
            </Menu>
            {!head.phone && (
              <Button variant="contained" startIcon={<Icon name="add" />} onClick={() => setAdding(true)} sx={{ ml: 0.75 }} data-testid="collection-add-sources">
                Add sources
              </Button>
            )}
          </Can>
        }
      />
      {head.phone && <SubStrip col={col} lib={lib} filter={filter} search={search} />}
      {chips}
      {col.description && !isFiltered(filter) && (
        <Box sx={{ px: { xs: 2, sm: 2.5 }, pb: 1.5, maxWidth: 720, color: 'var(--fg-2)' }}>
          <Markdown className="md-compact">{col.description}</Markdown>
        </Box>
      )}
      {hits.length === 0 ? (
        isFiltered(filter) ? (
          <NoMatches onClear={() => setFilter(NO_FILTER)} />
        ) : (
          <Typography variant="body2" sx={{ px: 2.5, py: 4, color: 'var(--fg-3)' }}>
            No sources in this collection yet.
          </Typography>
        )
      ) : (
        <YearList hits={hits} job={null} phone={head.phone} />
      )}
      {canWrite && head.phone && <AddFab label="Add sources" onClick={() => setAdding(true)} testId="sources-fab" />}

      {editing && (
        <CollectionDialog
          heading="Edit collection"
          submitLabel="Save"
          initial={{ title: col.title, description: col.description, parent_id: col.parent_id }}
          parents={lib.collections.filter((c) => !blocked.has(c.id))}
          onClose={() => setEditing(false)}
          onSubmit={async (v) => {
            await updateCollection({
              collection_id: col.id,
              ...(v.title !== col.title ? { title: v.title } : {}),
              ...(v.description !== col.description ? { description: v.description } : {}),
              ...(v.parent_id !== col.parent_id ? { parent_id: v.parent_id } : {}),
            }).catch((e: Error) => {
              if (/nothing to change/.test(e.message)) return;
              throw e;
            });
            await refresh();
          }}
        />
      )}
      {deleting && (
        <ConfirmDeleteDialog
          title={`Delete “${col.title}”?`}
          confirmLabel="Delete collection"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await deleteCollection(col.id);
            await refresh();
            navigate(col.parent_id ? `/collections/${col.parent_id}` : '/collections');
          }}
        >
          Only the collection goes: its {sourceCount(lib.own(col.id).length)} stay in the archive and in any other collection
          {kidsOf(col.id).length ? ', and its sub-collections move up a level' : ''}.
        </ConfirmDeleteDialog>
      )}
      {adding && (
        <AddSourcesDialog
          existing={new Set(lib.own(col.id))}
          onClose={() => setAdding(false)}
          onAdd={async (ids) => {
            await updateCollectionItems({ collection_id: col.id, add_sources: ids });
            await refresh();
          }}
        />
      )}
    </Box>
  );
}

/** Phones: a sideways strip of chips for a collection with collections inside (or one of them): All, then each one. */
function SubStrip({ col, lib, filter, search }: { col: LibraryCollection; lib: Library; filter: SourceFilter; search: string }) {
  const home = (lib.kids.get(col.id) ?? []).length ? col : col.parent_id ? lib.colById.get(col.parent_id) : undefined;
  const onRef = (el: HTMLElement | null) => {
    if (el?.parentElement) el.parentElement.scrollLeft = Math.max(0, el.offsetLeft - 60);
  };
  if (!home) return null;
  const items = [home, ...(lib.kids.get(home.id) ?? [])];
  const n = (id: string) => lib.subtree(id).filter((s) => matches(s, filter)).length;
  return (
    <Box role="group" aria-label="Collections inside" data-testid="sub-collection-strip" sx={{ display: 'flex', gap: 1, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, px: 2, pb: 1.5 }}>
      {items.map((c, i) => {
        const on = c.id === col.id;
        return (
          <ButtonBase
            key={c.id}
            ref={on ? onRef : undefined}
            component={Link}
            to={search ? `/collections/${c.id}?${search}` : `/collections/${c.id}`}
            aria-current={on ? 'page' : undefined}
            sx={{ flexShrink: 0, whiteSpace: 'nowrap', height: 44, px: 1.75, borderRadius: 999, border: '1px solid', borderColor: on ? 'var(--primary-50)' : 'var(--border-2)', backgroundColor: on ? 'var(--accent-bg)' : 'transparent', color: on ? 'var(--accent)' : 'var(--fg-1)', fontSize: 14, fontWeight: 500, '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}
          >
            {i === 0 ? 'All' : c.title} {n(c.id).toLocaleString('en')}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

/** The sources by year, each a row to open in the reader; the first 200, then more on request. */
function YearList({ hits, job, phone }: { hits: LibrarySource[]; job: string | null; phone: boolean }) {
  const url = useUrlParams();
  const [limit, setLimit] = useState(STEP);
  const shown = hits.slice(0, limit);
  const perYear = new Map<number | null, number>();
  for (const s of hits) perYear.set(s.year, (perYear.get(s.year) ?? 0) + 1);
  return (
    <Box sx={{ px: { xs: 0.5, sm: 1 }, pb: phone ? 12 : 5 }} data-testid="source-list">
      {yearGroups(shown).map((g) => (
        <Box component="section" key={g.year ?? 'none'} aria-label={g.year ? String(g.year) : 'No date'}>
          <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.25, px: 1.5, pt: 1.75, pb: 0.75, borderBottom: '1px solid var(--border-2)' }}>
            <Typography component="h2" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 28, lineHeight: 1.15, color: g.year ? 'var(--fg-1)' : 'var(--secondary-60)' }}>
              {g.year ?? 'No date'}
            </Typography>
            <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
              {sourceCount(perYear.get(g.year) ?? 0)}
            </Typography>
          </Box>
          {g.items.map((s) => (
            <SourceRow key={s.id} s={s} job={job} onOpen={() => url.set({ read: s.id }, 'push')} />
          ))}
        </Box>
      ))}
      {hits.length > shown.length && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, px: 1.5, py: 2.5 }}>
          <Button variant="outlined" onClick={() => setLimit((l) => l + STEP)} data-testid="source-list-more">
            Show more
          </Button>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
            {`Showing ${shown.length.toLocaleString('en')} of ${hits.length.toLocaleString('en')}`}
          </Typography>
        </Box>
      )}
    </Box>
  );
}

function SourceRow({ s, job, onOpen }: { s: LibrarySource; job: string | null; onOpen: () => void }) {
  const who = s.people.filter((p) => p.role !== 'mentioned').map((p) => p.name ?? 'Unknown person');
  const line = s.excerpt ?? (s.scan ? 'No transcript yet' : who.length ? who.join(', ') : kindLabel(s.source_type));
  const todo = NEEDS.text.test(s) && job !== 'text';
  return (
    <ButtonBase
      onClick={onOpen}
      data-testid={`source-row-${s.id}`}
      sx={{ width: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-start', textAlign: 'left', gap: { xs: 1.25, sm: 1.75 }, p: 1.5, borderRadius: 'var(--radius-md)', color: 'var(--fg-1)', '&:hover': { backgroundColor: 'var(--neutral-96)' }, '&.Mui-focusVisible': { outline: '2px solid transparent', outlineOffset: -2, boxShadow: 'inset var(--ring)' } }}
    >
      <Box component="span" sx={{ flex: '0 0 50px', fontFamily: 'var(--font-mono)', fontSize: 13, lineHeight: 1.7, color: 'var(--fg-3)' }}>
        {dayLabel(s)}
      </Box>
      <Box component="span" sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
        <Box component="span" sx={{ fontSize: 15, fontWeight: 600, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
          {s.title ?? 'Untitled source'}
        </Box>
        <Box component="span" sx={{ fontSize: 14, lineHeight: 1.5, color: s.excerpt ? 'var(--fg-2)' : 'var(--fg-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {line}
        </Box>
      </Box>
      <Box component="span" sx={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 1.25, minHeight: 24 }}>
        {todo && (
          <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' }, fontSize: 12, fontWeight: 500, color: 'var(--secondary-60)' }}>
            Needs transcript
          </Box>
        )}
        {s.scan && (
          <Box component="span" role="img" aria-label="Has a scan" title="Has a scan" sx={{ display: 'flex', color: 'var(--fg-3)' }}>
            <Icon name="attach_file" style={{ fontSize: 18 }} />
          </Box>
        )}
      </Box>
    </ButtonBase>
  );
}
