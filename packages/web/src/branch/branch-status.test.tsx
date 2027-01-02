import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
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
import { BranchStatusProvider, useBranchStatus } from './branch-status';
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

function show(ui: React.ReactNode, route: string) {
  return renderWithProviders(
    <LiveUpdatesProvider connect={connect} coalesceMs={10}>
      <BranchStatusProvider>
        {ui}
        <Where />
      </BranchStatusProvider>
    </LiveUpdatesProvider>,
    { route },
  );
}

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
    act(() => emit!({ type: 'changed', at: '2027-01-01T00:00:00Z', request_id: '01KS0000000000000000000001', operation: 'x', actor: { kind: 'agent', label: 'a' }, entities: [], staged: [], branch: BRANCH }));
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('2 on this hypothesis'), { timeout: 3000 });
    expect(api.calls.filter((c) => c.route === 'GET /api/branches/changes').length).toBeGreaterThanOrEqual(2);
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
});
