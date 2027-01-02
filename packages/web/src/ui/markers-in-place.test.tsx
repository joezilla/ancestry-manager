/**
 * Branch markers on the list, wall, search and title surfaces: each reads the
 * one status map, shows the kind's chip (or badge), and nothing off a branch
 * or with "Show branch markers" off.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { BranchStatusValue, type BranchStatus } from '../branch/branch-status';
import { usePreferences } from '../preferences/preferences-store';
import { renderWithProviders } from '../test-utils/render';
import { PanelRow } from './PanelRow';
import { TitleBar } from './TitleBar';
import { SearchResultItem } from '../features/search/SearchResultItem';
import { PhotoWall } from '../features/albums/PhotoWall';
import type { LibraryPhoto } from '../api/photos';
import type { LibrarySource } from '../api/collections';
import { SourceRow } from '../features/collections/CollectionsPage';
import { PeopleListView } from '../features/person/PeopleListView';
import { SourcesListView } from '../features/source/SourcesListView';
import { ArtifactsListView } from '../features/artifact/ArtifactsListView';
import { mockFetch, reply } from '../test-utils/fetch';

const NEW = 'AL-01AAAAAAAAAAAAAAAAAAAAAA01';
const CHANGED = 'S-01AAAAAAAAAAAAAAAAAAAAAA02';
const PHOTO = 'PH-01AAAAAAAAAAAAAAAAAAAAAA03';
const SAME = 'P-01AAAAAAAAAAAAAAAAAAAAAA09';
const NEW_P = 'P-01AAAAAAAAAAAAAAAAAAAAAA10';
const ART = 'AR-01AAAAAAAAAAAAAAAAAAAAAA11';

/** Render under a matchMedia that answers for this viewport width. */
function withWidth(width: number, run: () => void) {
  const prev = window.matchMedia;
  window.matchMedia = ((q: string) => {
    const min = /min-width:\s*([\d.]+)px/.exec(q);
    const max = /max-width:\s*([\d.]+)px/.exec(q);
    const matches = (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
    return { matches, media: q, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false };
  }) as typeof window.matchMedia;
  try {
    run();
  } finally {
    window.matchMedia = prev;
  }
}
const map: Partial<BranchStatus> = { active: true, loaded: true, status: { [NEW]: 'added', [CHANGED]: 'modified', [PHOTO]: 'added' }, place: 'on this branch' };

const on = (ui: ReactNode, value: Partial<BranchStatus> = map) => renderWithProviders(<BranchStatusValue value={value}>{ui}</BranchStatusValue>);

afterEach(() => usePreferences.setState({ showBranchMarkers: true }));

describe('markers in place', () => {
  it('a library row shows its record’s chip after the name', () => {
    on(
      <>
        <PanelRow to="/albums/x" selected={false} thumb={null} title="Keller letters" sub="3 photos" mark={NEW} testId="row-new" />
        <PanelRow to="/albums/y" selected={false} thumb={null} title="Old" sub="1 photo" mark={SAME} testId="row-same" />
      </>,
    );
    expect(screen.getByTestId('row-new')).toHaveTextContent('New on this branch');
    expect(screen.getByTestId('row-same').querySelector('[data-kind]')).toBeNull();
  });

  it('a search result: one mark, the chip on wider screens, the icon alone (named) on phones; part of the row link', () => {
    const hit = { id: CHANGED, type: 'source', displayName: 'Passenger list, Bremen', snippet: '', rank: -1 } as const;
    const a = on(<SearchResultItem hit={hit} />);
    expect(screen.getByTestId(`change-mark-${CHANGED}`)).toHaveTextContent('Changed');
    expect(screen.queryByTestId(`change-mark-icon-${CHANGED}`)).toBeNull();
    expect(screen.getByRole('link')).toHaveAccessibleName(/Changed on this branch/);
    a.unmount();
    withWidth(360, () => {
      on(<SearchResultItem hit={hit} />);
      expect(screen.getByTestId(`change-mark-icon-${CHANGED}`)).toHaveAttribute('aria-label', 'Changed on this branch');
      expect(screen.getByTestId(`change-mark-icon-${CHANGED}`)).not.toHaveAttribute('tabindex');
      expect(screen.queryByTestId(`change-mark-${CHANGED}`)).toBeNull();
    });
  });

  it('a search result with no page (an event): the mark stands alone, so it is a tab stop', () => {
    const EVENT = 'E-01AAAAAAAAAAAAAAAAAAAAAA07';
    on(<SearchResultItem hit={{ id: EVENT, type: 'event', displayName: 'Marriage', snippet: '', rank: -1 }} />, { ...map, status: { [EVENT]: 'added' } });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByTestId(`change-mark-${EVENT}`)).toHaveAttribute('tabindex', '0');
  });

  it('the Sources library row: one mark, on the second line on phones and in the status area on wider screens', () => {
    const src = { id: CHANGED, title: 'Passenger list, Bremen', excerpt: 'Dear Anna, the ship…', scan: false, people: [], source_type: 'letter', document_date: null } as unknown as LibrarySource;
    const a = on(<SourceRow s={src} job={null} phone onOpen={() => undefined} />);
    expect(screen.getByTestId(`change-mark-line-${CHANGED}`)).toHaveTextContent('Changed');
    expect(screen.getAllByText('Changed')).toHaveLength(1);
    expect(screen.getByTestId(`source-row-${CHANGED}`)).toHaveAccessibleName(/Changed on this branch/);
    a.unmount();
    on(<SourceRow s={src} job={null} phone={false} onOpen={() => undefined} />);
    expect(screen.queryByTestId(`change-mark-line-${CHANGED}`)).toBeNull();
    expect(screen.getByTestId(`change-mark-${CHANGED}`)).toHaveTextContent('Changed');
    expect(screen.getAllByText('Changed')).toHaveLength(1);
  });

  it('the People, Sources and Artifacts tables: the chip after the name link, not inside it', async () => {
    mockFetch({
      'GET /api/query': ({ query }) =>
        reply({
          rows:
            query.get('type') === 'person'
              ? [{ id: SAME, type: 'person', display_name: 'Brandt, Erna', tags: [] }, { id: NEW_P, type: 'person', display_name: 'Achterberg, Ida', tags: [] }]
              : query.get('type') === 'source'
                ? [{ id: CHANGED, type: 'source', display_name: 'Passenger list, Bremen', created: '2026-05-01T00:00:00.000Z', source_type: 'letter', tags: [] }]
                : [{ id: ART, type: 'artifact', display_name: 'Pocket watch', tags: [], attachments: [], updated: '2026-05-01T00:00:00.000Z' }],
          total: 2,
          next_cursor: null,
        }),
    }, { allowUnhandled: true });
    const value = { ...map, status: { ...map.status, [NEW_P]: 'added' as const, [ART]: 'modified' as const } };
    const a = on(<PeopleListView />, value);
    const mark = await screen.findByTestId(`change-mark-${NEW_P}`);
    expect(mark).toHaveTextContent('New');
    expect(mark.closest('a')).toBeNull();
    expect(screen.queryByTestId(`change-mark-${SAME}`)).toBeNull();
    a.unmount();
    const b = on(<SourcesListView />, value);
    expect(await screen.findByTestId(`change-mark-${CHANGED}`)).toHaveTextContent('Changed');
    b.unmount();
    on(<ArtifactsListView />, value);
    expect(await screen.findByTestId(`change-mark-${ART}`)).toHaveTextContent('Changed');
  });

  it('a title row: the chip follows the title and IdCopy', () => {
    const head = { phone: false, toggle: null, openList: () => undefined, listOpen: false };
    on(<TitleBar head={head} title="Keller letters" idCopy={NEW} meta="3 photos" filterButton={null} />);
    expect(screen.getByTestId('record-change-mark')).toHaveAttribute('data-kind', 'added');
  });

  it('the photo wall: the badge first in the tile’s badge row, named by its phrase; the tile link carries the phrase', () => {
    const photo = { id: PHOTO, display_name: 'Harbour, 1902', front: { sha256: null }, people_count: 2, has_back: false, has_back_text: false, date: null } as unknown as LibraryPhoto;
    on(<PhotoWall photos={[photo]} hrefOf={() => '/photos/x'} />);
    const badge = screen.getByTestId(`change-badge-${PHOTO}`);
    expect(badge).toHaveAccessibleName('New on this branch');
    expect(badge.parentElement!.firstElementChild).toBe(badge);
    expect(screen.getByRole('link', { name: 'Open Harbour, 1902, new on this branch' })).toBeInTheDocument();
  });

  it('the photo wall in select mode: the badge row keeps clear of the check box', () => {
    const photo = { id: PHOTO, display_name: 'Harbour, 1902', front: { sha256: null }, people_count: 2, has_back: true, has_back_text: false, date: null } as unknown as LibraryPhoto;
    on(<PhotoWall photos={[photo]} hrefOf={() => '/photos/x'} coverId={PHOTO} selected={new Set()} onToggle={() => undefined} />);
    const row = screen.getByTestId(`change-badge-${PHOTO}`).parentElement!;
    const style = getComputedStyle(row);
    expect(style.left).toBe('40px');
    expect(style.flexWrap).toBe('wrap');
  });

  it('a record title: the chip is a tab stop; the row wraps only when a mark shows', () => {
    const head = { phone: false, toggle: null, openList: () => undefined, listOpen: false };
    const a = on(<TitleBar head={head} title="Keller letters" idCopy={NEW} meta="3 photos" filterButton={null} />);
    const mark = screen.getByTestId('record-change-mark');
    expect(mark).toHaveAttribute('tabindex', '0');
    expect(getComputedStyle(mark.parentElement!).flexWrap).toBe('wrap');
    a.unmount();
    on(<TitleBar head={head} title="Old letters" idCopy={SAME} meta="3 photos" filterButton={null} />);
    const h1 = screen.getByRole('heading', { name: 'Old letters' });
    expect(getComputedStyle(h1.parentElement!).flexWrap).toBe('nowrap');
  });

  it('a library row: no tooltip on a tap (the tap opens the row)', () => {
    on(<PanelRow to="/albums/x" selected={false} thumb={null} title="Keller letters" sub="3 photos" mark={NEW} testId="row-new" />);
    const chip = screen.getByTestId(`change-mark-${NEW}`);
    fireEvent.touchStart(chip);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('nothing with the preference off, or on main', () => {
    usePreferences.setState({ showBranchMarkers: false });
    const a = on(<PanelRow to="/albums/x" selected={false} thumb={null} title="Keller letters" sub="3 photos" mark={NEW} testId="row-new" />);
    expect(screen.getByTestId('row-new').querySelector('[data-kind]')).toBeNull();
    a.unmount();
    usePreferences.setState({ showBranchMarkers: true });
    on(<PanelRow to="/albums/x" selected={false} thumb={null} title="Keller letters" sub="3 photos" mark={NEW} testId="row-new" />, { ...map, active: false });
    expect(screen.getByTestId('row-new').querySelector('[data-kind]')).toBeNull();
  });
});
