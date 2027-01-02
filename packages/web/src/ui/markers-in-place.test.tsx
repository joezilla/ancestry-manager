/**
 * Branch markers on the list, wall, search and title surfaces: each reads the
 * one status map, shows the kind's chip (or badge), and nothing off a branch
 * or with "Show branch markers" off.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { BranchStatusValue, type BranchStatus } from '../branch/branch-status';
import { usePreferences } from '../preferences/preferences-store';
import { renderWithProviders } from '../test-utils/render';
import { PanelRow } from './PanelRow';
import { TitleBar } from './TitleBar';
import { SearchResultItem } from '../features/search/SearchResultItem';
import { PhotoWall } from '../features/albums/PhotoWall';
import type { LibraryPhoto } from '../api/photos';

const NEW = 'AL-01AAAAAAAAAAAAAAAAAAAAAA01';
const CHANGED = 'S-01AAAAAAAAAAAAAAAAAAAAAA02';
const PHOTO = 'PH-01AAAAAAAAAAAAAAAAAAAAAA03';
const SAME = 'P-01AAAAAAAAAAAAAAAAAAAAAA09';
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

  it('a search result: the chip at the right, and the icon alone (named) for phones', () => {
    on(<SearchResultItem hit={{ id: CHANGED, type: 'source', displayName: 'Passenger list, Bremen', snippet: '', rank: -1 }} />);
    expect(screen.getByTestId(`change-mark-${CHANGED}`)).toHaveTextContent('Changed');
    expect(screen.getByTestId(`change-mark-icon-${CHANGED}`)).toHaveAttribute('aria-label', 'Changed on this branch');
  });

  it('a title row: the chip follows the title and IdCopy', () => {
    const head = { phone: false, toggle: null, openList: () => undefined, listOpen: false };
    on(<TitleBar head={head} title="Keller letters" idCopy={NEW} meta="3 photos" filterButton={null} />);
    expect(screen.getByTestId('record-change-mark')).toHaveAttribute('data-kind', 'added');
  });

  it('the photo wall: the badge first in the tile’s badge row, named by its phrase', () => {
    const photo = { id: PHOTO, display_name: 'Harbour, 1902', front: { sha256: null }, people_count: 2, has_back: false, has_back_text: false, date: null } as unknown as LibraryPhoto;
    on(<PhotoWall photos={[photo]} hrefOf={() => '/photos/x'} />);
    const badge = screen.getByTestId(`change-badge-${PHOTO}`);
    expect(badge).toHaveAccessibleName('New on this branch');
    expect(badge.parentElement!.firstElementChild).toBe(badge);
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
