import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router';
import type { BranchChanges } from '../api/diff';
import type { BranchList } from '../api/branches';
import type { StagedWritesStreamOptions } from '../api/sse';
import { LiveUpdatesProvider } from '../live/LiveUpdatesProvider';
import { useSession } from '../auth/session-store';
import { BranchBanner } from '../features/settings/BranchBanner';
import { mockFetch, reply } from '../test-utils/fetch';
import { renderWithProviders } from '../test-utils/render';
import { usePreferences } from '../preferences/preferences-store';
import { ChangeMark } from '../ui/ChangeMark';
import { getQueryClient, refreshQueryClient } from '../api/query-client';
import { BranchStatusProvider, invalidateBranchChanges, useBranchStatus } from './branch-status';
import { MAIN_BRANCH, useBranchStore } from './branch-store';

const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const P2 = 'P-01AAAAAAAAAAAAAAAAAAAAAA02';
const P3 = 'P-01AAAAAAAAAAAAAAAAAAAAAA03';
const P4 = 'P-01AAAAAAAAAAAAAAAAAAAAAA04';
const BRANCH = 'hypo/reppot-father';

const changes = (status: Record<string, 'added' | 'modified' | 'deleted'>): BranchChanges => ({
  branch: BRANCH,
  from_sha: 'a'.repeat(40),
  to_sha: 'b'.repeat(40),
  summary: { total: Object.keys(status).length, counts: {}, ids: Object.keys(status), status },
  changes: [],
  names: {},
  next_cursor: null,
});
const branches = (): BranchList => ({
  branches: [
    { name: MAIN_BRANCH, ahead: 0, behind: 0, open: true },
    { name: BRANCH, ahead: 3, behind: 0, open: true, kind: 'hypo', title: 'Reppot’s father' },
  ],
});

function Where() {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
}
function Count() {
  const s = useBranchStatus();
  return <div data-testid="count">{s.active ? `${Object.keys(s.status).length} ${s.place}` : 'inactive'}</div>;
}

let emit: ((e: Parameters<StagedWritesStreamOptions['onEvent']>[0]) => void) | null = null;
const connect = (o: StagedWritesStreamOptions) => {
  emit = o.onEvent;
  return { close: () => undefined };
};

function show(ui: React.ReactNode, route: string, client?: ReturnType<typeof getQueryClient>) {
  return renderWithProviders(
    <LiveUpdatesProvider connect={connect} coalesceMs={10}>
      <BranchStatusProvider>
        {ui}
        <Where />
      </BranchStatusProvider>
    </LiveUpdatesProvider>,
    { route, ...(client ? { client } : {}) },
  );
}
const changed = () =>
  emit!({ type: 'changed', at: '2027-01-01T00:00:00Z', request_id: '01KS0000000000000000000001', operation: 'x', actor: { kind: 'agent', label: 'a' }, entities: [], staged: [], branch: BRANCH });

beforeEach(() => {
  useSession.setState({ mode: 'local', user: null });
  usePreferences.setState({ showBranchMarkers: true });
});
afterEach(() => {
  useBranchStore.setState({ viewed: MAIN_BRANCH });
  emit = null;
});

describe('BranchStatusProvider', () => {
  it('off main: one first page with limit=1 and no filter; the map and the words by branch kind', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    const api = mockFetch({
      'GET /api/branches/changes': () => reply(changes({ [P1]: 'added', [P2]: 'modified' })),
      'GET /api/branches': () => reply(branches()),
    });
    show(<Count />, `/people?branch=${BRANCH}`);
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('2 on this hypothesis'));
    const calls = api.calls.filter((c) => c.route === 'GET /api/branches/changes');
    expect(calls).toHaveLength(1);
    expect(Object.fromEntries(calls[0]!.query)).toEqual({ name: BRANCH, limit: '1' });
  });

  it('on main and on a snapshot: no request, empty map', async () => {
    for (const viewed of [MAIN_BRANCH, 'snap/vorher']) {
      useBranchStore.setState({ viewed });
      const api = mockFetch({ 'GET /api/branches': () => reply(branches()) }, { allowUnhandled: true });
      const v = show(<Count />, '/people');
      expect(screen.getByTestId('count')).toHaveTextContent('inactive');
      await act(async () => undefined);
      expect(api.calls.filter((c) => c.route === 'GET /api/branches/changes')).toHaveLength(0);
      v.unmount();
      api.restore();
    }
  });

  it('refetches on a live change of the viewed branch', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    let status: Record<string, 'added' | 'modified' | 'deleted'> = { [P1]: 'added' };
    const api = mockFetch({
      'GET /api/branches/changes': () => reply(changes(status)),
      'GET /api/branches': () => reply(branches()),
    });
    show(<Count />, `/people?branch=${BRANCH}`);
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('1 on this hypothesis'));
    status = { [P1]: 'added', [P2]: 'deleted' };
    act(() => changed());
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('2 on this hypothesis'), { timeout: 3000 });
    expect(api.calls.filter((c) => c.route === 'GET /api/branches/changes').length).toBeGreaterThanOrEqual(2);
  });
});

describe('BranchStatusProvider refreshes', () => {
  it('a storm of live events never cancels the read in flight; one more read follows it', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    let slow: ((r: ReturnType<typeof reply>) => void) | null = null;
    let n = 0;
    const api = mockFetch({
      'GET /api/branches/changes': () => {
        n++;
        if (n === 2) return new Promise((r) => (slow = r));
        return reply(changes(n === 1 ? { [P1]: 'added' } : { [P1]: 'added', [P2]: 'added', [P3]: 'added' }));
      },
      'GET /api/branches': () => reply(branches()),
    });
    show(<Count />, `/people?branch=${BRANCH}`);
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('1 on this hypothesis'));
    act(() => changed());
    await waitFor(() => expect(n).toBe(2), { timeout: 2000 });
    const reads = () => api.fetch.mock.calls.filter(([u]) => String(u).includes('/api/branches/changes'));
    const signal = (reads()[1]![1] as RequestInit).signal!;
    // Events keep coming for well over the refresh interval while the read runs.
    for (let i = 0; i < 8; i++) {
      act(() => changed());
      await act(() => new Promise((r) => setTimeout(r, 200)));
    }
    expect(signal.aborted).toBe(false);
    expect(n).toBe(2);
    act(() => slow!(reply(changes({ [P1]: 'added', [P2]: 'added' }))));
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('2 on this hypothesis'));
    // The events during the read are not lost: one more read, with the latest state.
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('3 on this hypothesis'), { timeout: 3000 });
    expect(n).toBe(3);
  });

  it('Update from main (the viewed branch’s cache refreshed) and a merge that keeps the branch read the map again', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    let status: Record<string, 'added' | 'modified' | 'deleted'> = { [P1]: 'added', [P2]: 'modified' };
    mockFetch({
      'GET /api/branches/changes': () => reply(changes(status)),
      'GET /api/branches': () => reply(branches()),
    });
    const client = getQueryClient(BRANCH);
    try {
      show(<Count />, `/people?branch=${BRANCH}`, client);
      await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('2 on this hypothesis'));
      status = { [P1]: 'added' };
      act(() => refreshQueryClient(BRANCH));
      await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('1 on this hypothesis'));
      status = {};
      await act(() => invalidateBranchChanges(BRANCH));
      await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('0 on this hypothesis'));
    } finally {
      client.clear();
    }
  });
});

describe('the banner count line', () => {
  it('counts each kind from the map and links to History filtered by kind (push); markers off keeps it', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    mockFetch({
      'GET /api/branches/changes': () => reply(changes({ [P1]: 'added', [P2]: 'added', [P3]: 'modified', [P4]: 'deleted' })),
      'GET /api/branches': () => reply(branches()),
      'GET /api/snapshots': () => reply({ snapshots: [] }),
    });
    usePreferences.setState({ showBranchMarkers: false });
    const { router } = show(<BranchBanner />, `/people?branch=${encodeURIComponent(BRANCH)}`);
    await waitFor(() => expect(screen.getByTestId('branch-change-counts')).toHaveTextContent('4 records changed here: 2 new, 1 changed, 1 deleted.'));
    fireEvent.click(screen.getByTestId('branch-count-deleted'));
    expect(screen.getByTestId('where').textContent).toBe(`/history?branch_name=${encodeURIComponent(BRANCH)}&kind=deleted&branch=${encodeURIComponent(BRANCH)}`);
    await act(async () => router.navigate(-1));
    expect(screen.getByTestId('where').textContent).toBe(`/people?branch=${encodeURIComponent(BRANCH)}`);
  });

  it('“No records changed yet.” when the map is empty; one kind alone, singular', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    let status: Record<string, 'added' | 'modified' | 'deleted'> = {};
    mockFetch({
      'GET /api/branches/changes': () => reply(changes(status)),
      'GET /api/branches': () => reply(branches()),
      'GET /api/snapshots': () => reply({ snapshots: [] }),
    });
    const v = show(<BranchBanner />, `/people?branch=${BRANCH}`);
    await waitFor(() => expect(screen.getByTestId('branch-change-counts')).toHaveTextContent('No records changed yet.'));
    v.unmount();
    status = { [P1]: 'modified' };
    show(<BranchBanner />, `/people?branch=${BRANCH}`);
    await waitFor(() => expect(screen.getByTestId('branch-change-counts')).toHaveTextContent('1 record changed here: 1 changed.'));
  });

  it('the tree’s compact strip: one “n changed” link among the actions (no second line), nothing when none', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    let status: Record<string, 'added' | 'modified' | 'deleted'> = { [P1]: 'added', [P2]: 'modified', [P3]: 'deleted' };
    mockFetch({
      'GET /api/branches/changes': () => reply(changes(status)),
      'GET /api/branches': () => reply(branches()),
      'GET /api/snapshots': () => reply({ snapshots: [] }),
    });
    const v = show(<BranchBanner compact />, `/tree?branch=${encodeURIComponent(BRANCH)}`);
    const link = await screen.findByTestId('branch-change-counts');
    expect(link).toHaveTextContent('3 changed');
    // A deletion has no place in the tree: the link opens History on the deleted ones (the row is the second tap).
    expect(link).toHaveAccessibleName('3 records changed here: 1 new, 1 changed, 1 deleted. Open the deleted ones in History');
    expect(link.closest('.MuiAlert-action')).not.toBeNull();
    fireEvent.click(link);
    expect(screen.getByTestId('where').textContent).toBe(`/history?branch_name=${encodeURIComponent(BRANCH)}&kind=deleted&branch=${encodeURIComponent(BRANCH)}`);
    v.unmount();
    status = { [P1]: 'added', [P2]: 'modified' };
    const w = show(<BranchBanner compact />, `/tree?branch=${encodeURIComponent(BRANCH)}`);
    const plain = await screen.findByTestId('branch-change-counts');
    expect(plain).toHaveAccessibleName('2 records changed here: 1 new, 1 changed. Open in History');
    fireEvent.click(plain);
    expect(screen.getByTestId('where').textContent).toBe(`/history?branch_name=${encodeURIComponent(BRANCH)}&branch=${encodeURIComponent(BRANCH)}`);
    w.unmount();
    status = {};
    show(<BranchBanner compact />, `/tree?branch=${encodeURIComponent(BRANCH)}`);
    await waitFor(() => expect(screen.getByTestId('branch-banner')).toBeInTheDocument());
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByTestId('branch-change-counts')).toBeNull();
  });

  it('no count line on a snapshot', async () => {
    useBranchStore.setState({ viewed: 'snap/vorher' });
    mockFetch({ 'GET /api/branches': () => reply(branches()), 'GET /api/snapshots': () => reply({ snapshots: [] }) }, { allowUnhandled: true });
    show(<BranchBanner />, '/people?branch=snap/vorher');
    await waitFor(() => expect(screen.getByTestId('branch-banner')).toBeInTheDocument());
    expect(screen.queryByTestId('branch-change-counts')).toBeNull();
  });

  it('ChangeMark reads the provider’s map', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    mockFetch({
      'GET /api/branches/changes': () => reply(changes({ [P1]: 'added' })),
      'GET /api/branches': () => reply(branches()),
    });
    show(<ChangeMark id={P1} iconOnly />, `/people?branch=${BRANCH}`);
    expect(await screen.findByRole('img', { name: 'New on this hypothesis' })).toBeInTheDocument();
  });
  it('a record page: “See what changed” for a changed record, the “Only on this hypothesis” line for a new one; neither with the markers off', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    mockFetch({
      'GET /api/branches/changes': () => reply(changes({ [P1]: 'added', [P2]: 'modified' })),
      'GET /api/branches': () => reply(branches()),
      'GET /api/snapshots': () => reply({ snapshots: [] }),
    });
    const a = show(<BranchBanner />, `/people/${P2}?branch=${encodeURIComponent(BRANCH)}`);
    expect(await screen.findByRole('button', { name: 'See what changed' })).toBeInTheDocument();
    expect(screen.queryByTestId('banner-only-here')).toBeNull();
    a.unmount();
    const b = show(<BranchBanner />, `/people/${P1}?branch=${encodeURIComponent(BRANCH)}`);
    expect(await screen.findByTestId('banner-only-here')).toHaveTextContent('Only on this hypothesis. It reaches main when the hypothesis is promoted.');
    // Nothing on main to compare a new record with.
    expect(screen.queryByRole('button', { name: 'Compare with main' })).toBeNull();
    expect(screen.queryByTestId('banner-compare')).toBeNull();
    b.unmount();
    usePreferences.setState({ showBranchMarkers: false });
    show(<BranchBanner />, `/people/${P2}?branch=${encodeURIComponent(BRANCH)}`);
    await waitFor(() => expect(screen.getByTestId('branch-change-counts')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Compare with main' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'See what changed' })).toBeNull();
  });
  it('the Sources reader: the banner follows the ?read= source, not the collection in the path', async () => {
    const CL = 'CL-01AAAAAAAAAAAAAAAAAAAAAA05';
    const S = 'S-01AAAAAAAAAAAAAAAAAAAAAA06';
    useBranchStore.setState({ viewed: BRANCH });
    mockFetch({
      'GET /api/branches/changes': () => reply(changes({ [CL]: 'modified', [S]: 'added' })),
      'GET /api/branches': () => reply(branches()),
      'GET /api/snapshots': () => reply({ snapshots: [] }),
    });
    const a = show(<BranchBanner />, `/collections/${CL}?read=${S}&branch=${encodeURIComponent(BRANCH)}`);
    expect(await screen.findByTestId('banner-only-here')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'See what changed' })).toBeNull();
    a.unmount();
    show(<BranchBanner />, `/collections?read=${S}&branch=${encodeURIComponent(BRANCH)}`);
    expect(await screen.findByTestId('banner-only-here')).toBeInTheDocument();
  });
  it('the record button waits for the map, so its label never flips from “Compare with main” to “See what changed”', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    let answer: (() => void) | null = null;
    mockFetch({
      'GET /api/branches/changes': () => new Promise((resolve) => (answer = () => resolve(reply(changes({ [P2]: 'modified' }))))),
      'GET /api/branches': () => reply(branches()),
      'GET /api/snapshots': () => reply({ snapshots: [] }),
    });
    show(<BranchBanner />, `/people/${P2}?branch=${encodeURIComponent(BRANCH)}`);
    await screen.findByText(/Reppot’s father/);
    expect(screen.queryByTestId('banner-compare')).toBeNull();
    await waitFor(() => expect(answer).not.toBeNull());
    act(() => answer!());
    expect(await screen.findByRole('button', { name: 'See what changed' })).toBeInTheDocument();
  });
  it('a map that fails to load says so (after quiet retries), with Try again; the record can still be compared', async () => {
    useBranchStore.setState({ viewed: BRANCH });
    let fail = true;
    mockFetch({
      'GET /api/branches/changes': () => (fail ? reply({ title: 'boom' }, 500) : reply(changes({ [P2]: 'modified' }))),
      'GET /api/branches': () => reply(branches()),
      'GET /api/snapshots': () => reply({ snapshots: [] }),
    });
    show(<BranchBanner />, `/people/${P2}?branch=${encodeURIComponent(BRANCH)}`);
    const note = await screen.findByTestId('branch-changes-failed', {}, { timeout: 6000 });
    expect(note).toHaveTextContent('couldn’t be loaded');
    expect(screen.getByRole('button', { name: 'Compare with main' })).toBeInTheDocument();
    fail = false;
    fireEvent.click(within(note).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'See what changed' })).toBeInTheDocument();
    expect(screen.queryByTestId('branch-changes-failed')).toBeNull();
  }, 10_000);
});
