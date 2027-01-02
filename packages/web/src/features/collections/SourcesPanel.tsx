import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import type { LibraryCollection } from '../../api/collections';
import { useCan } from '../../auth/use-can';
import { Icon } from '../../ui';
import { LibIcon, PanelRow } from '../../ui/PanelRow';
import { BranchCountSuffix, ChangedTile } from '../../branch/ChangedParts';
import { changedTitle, libraryCount, useLibraryChanges } from '../../branch/changed-view';
import { collectionCount, countLabel, isFiltered, matches, NEEDS, setCount, sourceCount, type Library, type NeedKey, type SourceFilter } from './source-library';

/**
 * Sources redesign — the left panel: the library (all collections, all
 * sources, sources that need a transcript or a date) and your collections. A
 * collection with collections inside opens them in the panel, with a way back.
 */

export type SourcesView = { kind: 'home' } | { kind: 'all' } | { kind: 'changed' } | { kind: 'collection'; id: string };

export const SOURCES_PANEL_WIDTH = 280;

/** The library job in view: "Needs a transcript" or "Needs a date" (all sources, that one filter alone). */
export function jobOf(view: SourcesView, f: SourceFilter): NeedKey | null {
  if (view.kind !== 'all' || f.needs.length !== 1 || f.from || f.to || f.people.length || f.kinds.length || f.files.length) return null;
  return f.needs[0] === 'text' || f.needs[0] === 'date' ? f.needs[0] : null;
}

export function SourcesPanel({
  lib,
  view,
  filter,
  search,
  onNew,
  onNavigate,
  fullWidth,
}: {
  lib: Library;
  view: SourcesView;
  filter: SourceFilter;
  /** The query string to keep on links (the filters). */
  search: string;
  onNew: (parent: string | null) => void;
  /** After a link in the panel is followed; `drilled` when it opened collections inside (the phone sheet stays open then). */
  onNavigate?: ((drilled: boolean) => void) | undefined;
  /** Fill the width (the phone sheet) instead of the side column. */
  fullWidth?: boolean | undefined;
}) {
  const canWrite = useCan('write');
  const changed = useLibraryChanges('source');
  const selected = view.kind === 'collection' ? view.id : null;
  const home = (id: string | null) => (id ? ((lib.kids.get(id) ?? []).length ? id : (lib.colById.get(id)?.parent_id ?? null)) : null);
  const [folder, setFolder] = useState<string | null>(() => home(selected));
  const homeOfSelected = home(selected);
  useEffect(() => setFolder(homeOfSelected), [homeOfSelected]);
  const open = folder ? lib.colById.get(folder) : undefined;

  const filtered = isFiltered(filter);
  const job = jobOf(view, filter);
  const withSearch = (path: string) => (search && !job ? `${path}?${search}` : path);
  const allSearch = new URLSearchParams(job ? '' : search);
  allSearch.set('view', 'sources');
  // The Changed view keeps the filter, like All sources (not a job's).
  const changedSearch = new URLSearchParams(job ? '' : search);
  changedSearch.set('view', 'changed');

  const row = (c: LibraryCollection, name?: string, drill = true) => {
    const list = lib.subtree(c.id);
    const hits = filtered ? list.filter((s) => matches(s, filter)).length : list.length;
    const subs = (lib.kids.get(c.id) ?? []).length;
    const more = drill && subs > 0;
    const first = list.find((s) => s.year !== null)?.year;
    return (
      <PanelRow
        key={c.id + (name ? ':all' : '')}
        to={withSearch(`/collections/${c.id}`)}
        selected={selected === c.id}
        dim={filtered && hits === 0}
        thumb={<YearTile year={first ?? null} />}
        title={name ?? c.title}
        sub={
          filtered && hits === 0 ? (
            'No matches'
          ) : (
            <>
              {countLabel(list, filter) + (more && !filtered ? ` · ${setCount(subs)}` : '')}
              <BranchCountSuffix ids={list.map((s) => s.id)} />
            </>
          )
        }
        chevron={more}
        onClick={() => {
          if (more) setFolder(c.id);
          onNavigate?.(more);
        }}
        testId={name ? `collection-row-all-${c.id}` : `collection-row-${c.id}`}
        mark={c.id}
      />
    );
  };

  const top = lib.kids.get(null) ?? [];
  return (
    <Box component="nav" aria-label="Collections" sx={{ width: fullWidth ? '100%' : SOURCES_PANEL_WIDTH, boxSizing: 'border-box', px: 1.25, pt: 1.5, pb: 3, display: 'flex', flexDirection: 'column', gap: 0.25 }} data-testid="sources-panel">
      {!open ? (
        <>
          <Typography component="h2" sx={{ px: 1.25, pt: 1, pb: 0.75, fontSize: 16, fontWeight: 600 }}>
            Library
          </Typography>
          <PanelRow to={withSearch('/collections')} selected={view.kind === 'home'} thumb={<LibIcon name="collections_bookmark" on={view.kind === 'home'} />} title="All collections" sub={collectionCount(top.length)} onClick={() => onNavigate?.(false)} testId="library-collections" />
          <PanelRow to={`/collections?${allSearch.toString()}`} selected={view.kind === 'all' && !job} thumb={<LibIcon name="article" on={view.kind === 'all' && !job} />} title="All sources" sub={sourceCount(lib.sources.length)} onClick={() => onNavigate?.(false)} testId="library-sources" />
          <PanelRow to="/collections?view=sources&needs=text" selected={job === 'text'} thumb={<LibIcon name="subject" on={job === 'text'} />} title="Needs a transcript" sub={sourceCount(lib.sources.filter(NEEDS.text.test).length)} onClick={() => onNavigate?.(false)} testId="library-needs-text" />
          <PanelRow to="/collections?view=sources&needs=date" selected={job === 'date'} thumb={<LibIcon name="event_busy" on={job === 'date'} />} title="Needs a date" sub={sourceCount(lib.sources.filter(NEEDS.date.test).length)} onClick={() => onNavigate?.(false)} testId="library-needs-date" />
          {changed.active && (
            <PanelRow to={`/collections?${changedSearch.toString()}`} selected={view.kind === 'changed'} thumb={<ChangedTile />} title={changedTitle(changed.place)} sub={changed.failed ? 'Couldn’t be loaded' : changed.loaded ? libraryCount(changed.changes.total, 'source') : ' '} onClick={() => onNavigate?.(false)} testId="library-changed" />
          )}
          <Box sx={{ display: 'flex', alignItems: 'center', mt: 2, pl: 1.25 }}>
            <Typography component="h2" sx={{ flex: 1, fontSize: 16, fontWeight: 600 }}>
              Your collections
            </Typography>
            {canWrite && (
              <Tooltip title="New collection">
                <IconButton aria-label="New collection" onClick={() => onNew(null)} data-testid="collection-new">
                  <Icon name="add" />
                </IconButton>
              </Tooltip>
            )}
          </Box>
          {top.map((c) => row(c))}
          {top.length === 0 && (
            <Typography variant="body2" sx={{ px: 1.25, py: 1, color: 'var(--fg-3)' }}>
              No collections yet.
            </Typography>
          )}
        </>
      ) : (
        <>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, mb: 0.75 }}>
            <Tooltip title={open.parent_id ? `Back to ${lib.colById.get(open.parent_id)?.title ?? 'the collection above'}` : 'Back to your collections'}>
              <IconButton aria-label={open.parent_id ? `Back to ${lib.colById.get(open.parent_id)?.title ?? 'the collection above'}` : 'Back to your collections'} onClick={() => setFolder(open.parent_id ?? null)} data-testid="panel-back">
                <Icon name="chevron_left" />
              </IconButton>
            </Tooltip>
            <Typography component="h2" noWrap sx={{ flex: 1, minWidth: 0, fontSize: 16, fontWeight: 600 }}>
              {open.title}
            </Typography>
            {canWrite && (
              <Tooltip title="New sub-collection">
                <IconButton aria-label="New sub-collection" onClick={() => onNew(open.id)}>
                  <Icon name="add" />
                </IconButton>
              </Tooltip>
            )}
          </Box>
          {row(open, 'All in this collection', false)}
          {(lib.kids.get(open.id) ?? []).map((c) => row(c))}
        </>
      )}
    </Box>
  );
}

/** The row's tile: the first year in the collection, or a folder when nothing is dated. */
function YearTile({ year }: { year: number | null }) {
  return (
    <Box aria-hidden sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', backgroundColor: 'var(--accent-bg)', color: 'var(--accent)', fontFamily: 'var(--font-mono)', fontSize: 12 }}>
      {year ?? (
        <Icon name="folder" style={{ fontSize: 18 }} />
      )}
    </Box>
  );
}
