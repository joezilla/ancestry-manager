/**
 * The "Changed on this branch" views and the page of a record the branch
 * deleted: the Sources view lists the branch's sources and its deleted ones
 * (named from the changes page), leaves the URL on main; the deleted page,
 * "added on main later" and "not found" are told apart; an album or
 * collection row counts its new records.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { SourceLibrary } from '../api/collections';
import type { BranchChanges, EntityDiffResult } from '../api/diff';

vi.mock('../api/collections', async (orig) => ({ ...(await orig<object>()), getSourceLibrary: vi.fn() }));
vi.mock('../api/diff', async (orig) => ({ ...(await orig<object>()), getBranchChanges: vi.fn(), getEntityDiff: vi.fn() }));

import * as collections from '../api/collections';
import * as diff from '../api/diff';
import { ApiError, ERROR_TYPES } from '../api';
import { BranchStatusValue, type BranchStatus } from './branch-status';
import { usePreferences } from '../preferences/preferences-store';
import { renderWithProviders } from '../test-utils/render';
import { CollectionsPage } from '../features/collections/CollectionsPage';
import { MissingRecord } from './MissingRecord';
import { BranchCountSuffix } from './ChangedParts';
import { ChangeMark } from '../ui/ChangeMark';

const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const NEW = 'S-01AAAAAAAAAAAAAAAAAAAAAA01';
const CHANGED = 'S-01AAAAAAAAAAAAAAAAAAAAAA02';
const SAME = 'S-01AAAAAAAAAAAAAAAAAAAAAA03';
const GONE = 'S-01AAAAAAAAAAAAAAAAAAAAAA04';
const GONE_PERSON = 'P-01AAAAAAAAAAAAAAAAAAAAAA05';
const LATER = 'P-01AAAAAAAAAAAAAAAAAAAAAA06';

const src = (id: string, title: string, year: number) => ({ id, title, source_type: 'letter', date: String(year), year, sort_key: String(year), people: [], scan: false, transcribed: false, excerpt: null });
const library: SourceLibrary = { collections: [], sources: [src(NEW, 'Brief aus Bremen', 1852), src(CHANGED, 'Taufe in Köln', 1856), src(SAME, 'Kirchenbuch', 1860)], collection_items: {} };

const branchMap: Partial<BranchStatus> = { active: true, loaded: true, status: { [NEW]: 'added', [CHANGED]: 'modified', [GONE]: 'deleted', [GONE_PERSON]: 'deleted' }, place: 'on this branch', fromSha: 'a'.repeat(40) };
const on = (ui: ReactNode, value: Partial<BranchStatus> = branchMap, route = '/') =>
  renderWithProviders(<BranchStatusValue value={value}>{ui}</BranchStatusValue>, { route });

const deletedPage = (ids: Array<[string, string]>): BranchChanges => ({
  branch: 'b',
  from_sha: 'a'.repeat(40),
  to_sha: 'b'.repeat(40),
  changes: ids.map(([id, name]) => ({ id, type: id.startsWith('P-') ? 'person' : 'source', name, change: 'deleted', fields: [{ path: '/document_date', before: '1856-02-03', after: null }] })),
  names: {},
  next_cursor: null,
});
const diffOf = (id: string, change: 'deleted' | 'modified', name: string): EntityDiffResult => ({ from_sha: 'a'.repeat(40), to_sha: 'b'.repeat(40), change: { id, type: 'person', name, change, fields: [] }, names: { [id]: name } });

beforeEach(() => {
  vi.mocked(collections.getSourceLibrary).mockResolvedValue(ok(library) as never);
  vi.mocked(diff.getBranchChanges).mockImplementation((_b, q) => Promise.resolve(ok(deletedPage(q?.types?.includes('source') ? [[GONE, 'Taufe, zweite Abschrift']] : [[GONE, 'Taufe, zweite Abschrift'], [GONE_PERSON, 'Verena Dellbrück']]))) as never);
});
afterEach(() => {
  vi.clearAllMocks();
  usePreferences.setState({ showBranchMarkers: true });
});

describe('Sources, Changed on this branch', () => {
  it('lists the branch’s new and changed sources, then the deleted ones, with the library row selected', async () => {
    usePreferences.setState({ showBranchMarkers: false });
    on(<CollectionsPage />, branchMap, '/collections?view=changed');
    const view = await screen.findByTestId('changed-view');
    expect(within(view).getByRole('heading', { level: 1 })).toHaveTextContent('Changed on this branch');
    expect(screen.getByTestId('sources-meta')).toHaveTextContent('3 sources · 1 new · 1 changed · 1 deleted');
    expect(screen.getByTestId(`source-row-${NEW}`)).toBeInTheDocument();
    expect(screen.getByTestId(`source-row-${CHANGED}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`source-row-${SAME}`)).toBeNull();
    // The view is asked for: its chips show with the preference off.
    expect(within(screen.getByTestId(`source-row-${NEW}`)).getAllByText(/New/).length).toBeGreaterThan(0);
    const row = await screen.findByTestId(`deleted-row-${GONE}`);
    expect(row).toHaveTextContent('Taufe, zweite Abschrift');
    expect(row).toHaveTextContent('1856');
    expect(row).toHaveTextContent('Still on main until the branch is merged');
    expect(within(screen.getByTestId('deleted-group')).getByRole('heading', { level: 2 })).toHaveTextContent('Deleted on this branch');
    expect(diff.getBranchChanges).toHaveBeenCalledWith(expect.any(String), { kinds: ['deleted'], types: ['source'], limit: 200 }, expect.anything());
    const rowLink = screen.getByTestId('library-changed');
    expect(rowLink).toHaveAttribute('aria-current', 'page');
    expect(rowLink).toHaveTextContent('3 sources');
  });

  it('says so when the branch changed no sources', async () => {
    on(<CollectionsPage />, { ...branchMap, status: {}, place: 'on this hypothesis' }, '/collections?view=changed');
    expect(await screen.findByTestId('changed-empty')).toHaveTextContent('This hypothesis hasn’t changed any sources.');
    expect(screen.getByTestId('library-changed')).toHaveTextContent('Changed on this hypothesis');
  });

  it('on main there is no row, and view=changed leaves the URL', async () => {
    const { router } = on(<CollectionsPage />, { active: false }, '/collections?view=changed');
    await screen.findByTestId('sources-panel');
    expect(screen.queryByTestId('library-changed')).toBeNull();
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(diff.getBranchChanges).not.toHaveBeenCalled();
  });

  it('opens from the library row (push) and Back returns', async () => {
    const { router } = on(<CollectionsPage />, branchMap, '/collections?view=sources');
    fireEvent.click(await screen.findByTestId('library-changed'));
    await waitFor(() => expect(router.state.location.search).toBe('?view=changed'));
    await router.navigate(-1);
    await waitFor(() => expect(router.state.location.search).toBe('?view=sources'));
  });
});

describe('a record missing on the branch', () => {
  it('deleted here: the name from where the branch left main, the chip, Compare and Open it on main', async () => {
    vi.mocked(diff.getEntityDiff).mockResolvedValue(ok(diffOf(GONE_PERSON, 'deleted', 'Verena Dellbrück')) as never);
    on(<MissingRecord id={GONE_PERSON} fallback={<p>not found</p>} />);
    expect(await screen.findByTestId('deleted-record-text')).toHaveTextContent('Verena Dellbrück was deleted on this branch. It stays on main until the branch is merged.');
    expect(diff.getEntityDiff).toHaveBeenCalledWith(GONE_PERSON, 'a'.repeat(40), expect.any(String), expect.anything());
    expect(screen.getByTestId('missing-change-mark')).toHaveAttribute('data-kind', 'deleted');
    expect(screen.getByRole('button', { name: 'Compare with main' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open it on main' })).toBeInTheDocument();
    // The other deleted record is listed, this one not.
    const others = await screen.findByTestId('other-deleted');
    expect(within(others).getByText('Taufe, zweite Abschrift')).toBeInTheDocument();
    expect(within(others).queryByText('Verena Dellbrück')).toBeNull();
  });

  it('not in the map but on main: added on main after the branch started', async () => {
    vi.mocked(diff.getEntityDiff).mockResolvedValue(ok(diffOf(LATER, 'deleted', 'Ottilie Brandt')) as never);
    on(<MissingRecord id={LATER} fallback={<p>not found</p>} />, { ...branchMap, place: 'in your workspace' });
    expect(await screen.findByTestId('added-on-main-text')).toHaveTextContent('Added on main after your workspace started.');
    expect(diff.getEntityDiff).toHaveBeenCalledWith(LATER, 'main', expect.any(String), expect.anything());
    expect(screen.getByRole('button', { name: 'Open it on main' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Compare with main' })).toBeNull();
  });

  it('unknown anywhere: the page’s own “not found”', async () => {
    vi.mocked(diff.getEntityDiff).mockRejectedValue(new ApiError({ problem: { type: ERROR_TYPES.not_found, title: 'Not found', status: 404 } as never, request_id: 'x' as never }));
    on(<MissingRecord id={LATER} fallback={<p>not found</p>} />);
    expect(await screen.findByText('not found')).toBeInTheDocument();
  });

  it('on main: the page’s own “not found”, no request', () => {
    on(<MissingRecord id={GONE_PERSON} fallback={<p>not found</p>} />, { active: false });
    expect(screen.getByText('not found')).toBeInTheDocument();
    expect(diff.getEntityDiff).not.toHaveBeenCalled();
  });
});

describe('album and collection rows, History marks', () => {
  it('count the new and changed records of the branch, only with the preference on', () => {
    const { unmount } = on(<span data-testid="sub">3 sources<BranchCountSuffix ids={[NEW, CHANGED, SAME]} /></span>);
    expect(screen.getByTestId('sub')).toHaveTextContent('3 sources · 1 new · 1 changed');
    unmount();
    usePreferences.setState({ showBranchMarkers: false });
    const off = on(<span data-testid="sub">3 sources<BranchCountSuffix ids={[NEW]} /></span>);
    expect(screen.getByTestId('sub')).toHaveTextContent(/^3 sources$/);
    off.unmount();
    usePreferences.setState({ showBranchMarkers: true });
    on(<span data-testid="sub">3 sources<BranchCountSuffix ids={[NEW]} /></span>, { active: false });
    expect(screen.getByTestId('sub')).toHaveTextContent(/^3 sources$/);
  });

  it('a forced mark shows off a branch, in the words it is given (an abandoned hypothesis in History)', () => {
    usePreferences.setState({ showBranchMarkers: false });
    on(<ChangeMark id={GONE} kind="deleted" force place="on this hypothesis" iconOnly />, { active: false });
    expect(screen.getByRole('img', { name: 'Deleted on this hypothesis' })).toBeInTheDocument();
  });
});
