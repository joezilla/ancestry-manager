import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router';
import type { BranchList } from '../../api/branches';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  createBranch: vi.fn((name: string) => Promise.resolve({ data: { name }, request_id: 'x' })),
  discardBranch: vi.fn(() => Promise.resolve({ data: { discarded_tag: 'discarded/dev/x' }, request_id: 'x' })),
}));

vi.mock('../../api/snapshots', async (orig) => {
  const real = await orig<typeof import('../../api/snapshots')>();
  const { useQuery } = await import('@tanstack/react-query');
  const getSnapshots = vi.fn(() => Promise.resolve({ data: { snapshots: [] as unknown[] }, request_id: 'x' }));
  // The hooks call the module's own getSnapshots; route them through the mock.
  const useSnapshots = () => {
    const q = useQuery({ queryKey: real.snapshotsKey, queryFn: () => getSnapshots(), retry: false });
    return q.data?.data.snapshots as import('../../api/snapshots').SnapshotInfo[] | undefined;
  };
  return {
    ...real,
    getSnapshots,
    useSnapshots,
    useSnapshot: (name: string) => (real.isSnapshotName(name) ? useSnapshots()?.find((x) => x.name === name) : undefined),
    createSnapshot: vi.fn(),
    deleteSnapshot: vi.fn(() => Promise.resolve({ data: { deleted: 'snap/vorher' }, request_id: 'x' })),
    getSnapshotChanges: vi.fn(),
  };
});
vi.mock('../../api/diff', async (orig) => ({
  ...(await orig<object>()),
  getEntityDiff: vi.fn(),
  getBranchChanges: vi.fn(() => Promise.resolve({ data: { branch: 'dev', from_sha: 'a', to_sha: 'b', changes: [], names: {}, next_cursor: null }, request_id: 'x' })),
}));

import * as api from '../../api/branches';
import * as snaps from '../../api/snapshots';
import * as diff from '../../api/diff';
import { ApiError } from '../../api';
import { HistoryPage } from '../history/HistoryPage';
import { canOnBranch, useCan } from '../../auth/use-can';
import { BranchBanner } from './BranchBanner';
import { BranchSwitcher } from '../../shell/BranchSwitcher';
import { useBranchStore } from '../../branch/branch-store';

/** Story 29.4 — the viewed branch: URL state, switcher, banner. Story 29.2 — snapshots and the History screen. */
const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const list = (ahead = 0): BranchList => ({
  branches: [
    { name: 'main', ahead: 0, behind: 0, open: true },
    { name: 'dev', ahead, behind: 0, open: false },
  ],
});

function Where() {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
}

/** Render at `url`; the store follows the URL as the router does in the app. */
function renderAt(ui: React.ReactNode, url = '/people') {
  useBranchStore.getState().setViewed(new URLSearchParams(url.split('?')[1] ?? '').get('branch') ?? 'main');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        {ui}
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useBranchStore.getState().setViewed('main');
});

describe('branch switcher', () => {
  it('lists the branches; picking one opens the same page on it (no server call)', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list(2)));
    renderAt(<BranchSwitcher />, '/people?q=a');
    const button = await screen.findByTestId('branch-switcher');
    expect(button).toHaveTextContent('main');
    expect(button.className).not.toMatch(/is-off-main/);
    fireEvent.click(button);
    expect(screen.getByText('2 changes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /dev/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/people?q=a&branch=dev');
  });

  it('amber while viewing another branch; main removes the parameter', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list(1)));
    renderAt(<BranchSwitcher />, '/people?branch=dev');
    const button = await screen.findByTestId('branch-switcher');
    expect(button).toHaveTextContent('dev');
    expect(button.className).toMatch(/is-off-main/);
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitemradio', { name: /main/ }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/people$/);
  });

  it('links to Branches and snapshots for creating and discarding', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    renderAt(<BranchSwitcher />);
    fireEvent.click(await screen.findByTestId('branch-switcher'));
    fireEvent.click(screen.getByRole('menuitem', { name: /Branches and snapshots/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/history');
  });

  it('hidden when the list fails', async () => {
    mock(api.getBranches).mockRejectedValue(new Error('403'));
    renderAt(<BranchSwitcher />);
    await waitFor(() => expect(api.getBranches).toHaveBeenCalled());
    expect(screen.queryByTestId('branch-switcher')).toBeNull();
  });
});

describe('branch banner', () => {
  it('nothing on main', () => {
    renderAt(<BranchBanner />);
    expect(screen.queryByTestId('branch-banner')).toBeNull();
  });
  it('says which branch is viewed and goes back to main', () => {
    renderAt(<BranchBanner />, '/sources/S-1?branch=dev');
    expect(screen.getByTestId('branch-banner')).toHaveTextContent('Viewing branch dev. Changes here stay on this branch.');
    fireEvent.click(screen.getByRole('button', { name: 'Back to main' }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/sources\/S-1$/);
  });
});


const SNAPS: snaps.SnapshotInfo[] = [
  { slug: 'nach-dem-zensus', name: 'snap/nach-dem-zensus', title: 'Nach dem Zensus', reasoning: 'Vor dem Abgleich.', created_by: 'Forschungsagent', provenance_kind: 'agent', created_at: '2026-12-18T10:00:00Z', commit: 'b'.repeat(40), open: false },
  { slug: 'vorher', name: 'snap/vorher', title: 'Vorher', reasoning: 'Sicher ist sicher.', created_by: 'owner', provenance_kind: 'human', created_at: '2026-12-02T10:00:00Z', commit: 'a'.repeat(40), open: false },
];
const withSnaps = () => mock(snaps.getSnapshots).mockResolvedValue(ok({ snapshots: SNAPS }));
beforeEach(() => mock(snaps.getSnapshots).mockResolvedValue(ok({ snapshots: [] })));

describe('snapshots in the switcher and banner (Story 29.2)', () => {
  it('shows the switcher when only main exists but a snapshot does; picking one views it', async () => {
    mock(api.getBranches).mockResolvedValue(ok({ branches: [{ name: 'main', ahead: 0, behind: 0, open: true }] }));
    withSnaps();
    renderAt(<BranchSwitcher />, '/people');
    fireEvent.click(await screen.findByTestId('branch-switcher'));
    expect(await screen.findByText('Snapshot')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('switcher-snapshot-vorher'));
    expect(screen.getByTestId('where')).toHaveTextContent('/people?branch=snap%2Fvorher');
  });

  it('names a viewed snapshot by title, with the history icon', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    renderAt(<BranchSwitcher />, '/people?branch=snap/vorher');
    const button = await screen.findByTestId('branch-switcher');
    await waitFor(() => expect(button).toHaveTextContent('Vorher'));
    expect(button).toHaveTextContent('history');
    expect(button).not.toHaveTextContent('snap/vorher');
  });

  it('the banner says read only by title and date; Compare with main on a record page opens the diff', async () => {
    withSnaps();
    mock(diff.getEntityDiff).mockResolvedValue(ok({ from_sha: 'a', to_sha: 'b', change: { id: 'P-01AAAAAAAAAAAAAAAAAAAAAA01', type: 'person', name: 'Brandt, Anna', change: 'unchanged', fields: [] }, names: {} }));
    renderAt(<BranchBanner />, '/people/P-01AAAAAAAAAAAAAAAAAAAAAA01?branch=snap/vorher');
    const banner = screen.getByTestId('branch-banner');
    await waitFor(() => expect(banner).toHaveTextContent('Read only: snapshot Vorher of 2 Dec 2026. Nothing here can be changed.'));
    fireEvent.click(screen.getByTestId('banner-compare'));
    expect(await screen.findByTestId('snapshot-compare-unchanged')).toHaveTextContent('No change since this snapshot.');
    expect(diff.getEntityDiff).toHaveBeenCalledWith('P-01AAAAAAAAAAAAAAAAAAAAAA01', 'snap/vorher', 'main', expect.anything());
  });

  it('no Compare on a page that is not a record', () => {
    renderAt(<BranchBanner />, '/people?branch=snap/vorher');
    expect(screen.queryByTestId('banner-compare')).toBeNull();
  });
});

describe('useCan on a snapshot (Story 29.2, AC22)', () => {
  it('write and approve are off on snap/ even in local mode; read and settings stay', () => {
    expect(canOnBranch(undefined, 'local', 'write', 'snap/vorher')).toBe(false);
    expect(canOnBranch(undefined, 'local', 'approve', 'snap/vorher')).toBe(false);
    expect(canOnBranch(undefined, 'local', 'read', 'snap/vorher')).toBe(true);
    expect(canOnBranch(undefined, 'local', 'settings', 'snap/vorher')).toBe(true);
    expect(canOnBranch(undefined, 'local', 'write', 'dev')).toBe(true);
    expect(canOnBranch('owner', 'auth', 'write', 'snap/vorher')).toBe(false);
  });
  it('the hook follows the viewed branch', () => {
    function Probe() {
      return <span data-testid="can">{String(useCan('write'))}</span>;
    }
    renderAt(<Probe />, '/people?branch=snap/vorher');
    expect(screen.getByTestId('can')).toHaveTextContent('false');
  });
});

describe('History screen (Story 29.2)', () => {
  it('lists snapshots by year and opens one with what changed on main since', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list(2)));
    withSnaps();
    mock(snaps.getSnapshotChanges).mockResolvedValue(ok({ snapshot: 'snap/vorher', from_sha: 'a', to_sha: 'b', summary: { total: 1, counts: {}, ids: [] }, changes: [{ id: 'P-01AAAAAAAAAAAAAAAAAAAAAA02', type: 'person', name: null, change: 'added', fields: [] }], names: { 'P-01AAAAAAAAAAAAAAAAAAAAAA02': 'Vogel, Emil' }, next_cursor: null }));
    renderAt(<HistoryPage />, '/history');
    expect(await screen.findByTestId('snapshot-row-vorher')).toHaveTextContent('Vorher');
    expect(screen.getByTestId('snapshot-row-nach-dem-zensus')).toHaveTextContent('by Forschungsagent');
    expect(screen.getByRole('heading', { name: '2026' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('snapshot-row-vorher'));
    expect(screen.getByTestId('where')).toHaveTextContent('/history?snapshot=vorher');
    expect(await screen.findByTestId('history-change-P-01AAAAAAAAAAAAAAAAAAAAAA02')).toHaveTextContent('Vogel, Emil');
    fireEvent.click(screen.getByTestId('snapshot-view'));
    expect(screen.getByTestId('where')).toHaveTextContent('/people?branch=snap%2Fvorher');
  });

  it('takes a snapshot: the name preview, then a name taken elsewhere is said under the title', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    mock(snaps.createSnapshot).mockRejectedValue(new ApiError({ problem: { type: 'x', title: 'No', status: 409, code: 'snapshot_exists' } as never, request_id: 'x' as never }));
    renderAt(<HistoryPage />, '/history');
    fireEvent.click(await screen.findByTestId('history-new-snapshot-button'));
    fireEvent.change(screen.getByTestId('snapshot-title'), { target: { value: 'Vor der Hochzeit ß' } });
    expect(screen.getByText('Name: snap/vor-der-hochzeit-ss')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('snapshot-reasoning'), { target: { value: 'Bevor ich zusammenführe.' } });
    fireEvent.click(screen.getByTestId('snapshot-save'));
    expect(await screen.findByText('A snapshot with this name already exists')).toBeInTheDocument();
    expect(snaps.createSnapshot).toHaveBeenCalledWith('Vor der Hochzeit ß', 'Bevor ich zusammenführe.');
  });

  it('creates a branch from main and opens it', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    renderAt(<HistoryPage />, '/history');
    fireEvent.click(await screen.findByTestId('history-new-branch'));
    fireEvent.change(screen.getByTestId('branch-name'), { target: { value: 'test-letters' } });
    fireEvent.click(screen.getByTestId('branch-save'));
    await waitFor(() => expect(api.createBranch).toHaveBeenCalledWith('test-letters'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/people?branch=test-letters'));
  });

  it('asks why before discarding a branch, then goes back to main', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list(3)));
    renderAt(<HistoryPage />, '/history?branch_name=dev&branch=dev');
    expect(await screen.findByTestId('branch-detail')).toHaveTextContent('3 changes of its own · viewing now');
    fireEvent.click(screen.getByTestId('history-more'));
    fireEvent.click(screen.getByTestId('branch-discard'));
    fireEvent.click(screen.getByTestId('confirm-delete'));
    expect(await screen.findByText('Say why the branch is discarded.')).toBeInTheDocument();
    expect(api.discardBranch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('branch-discard-reason'), { target: { value: 'Test run' } });
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(api.discardBranch).toHaveBeenCalledWith('dev', 'Test run'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/history$/));
  });

  it('deletes a snapshot after a confirm that names it', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    mock(snaps.getSnapshotChanges).mockResolvedValue(ok({ snapshot: 'snap/vorher', from_sha: 'a', to_sha: 'a', changes: [], names: {}, next_cursor: null }));
    renderAt(<HistoryPage />, '/history?snapshot=vorher');
    expect(await screen.findByTestId('history-no-changes')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('history-more'));
    fireEvent.click(screen.getByTestId('snapshot-delete'));
    expect(screen.getByText('Delete the snapshot “Vorher”?')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(snaps.deleteSnapshot).toHaveBeenCalledWith('vorher'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/history$/));
  });

  it('no create or discard controls on a snapshot', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    renderAt(<HistoryPage />, '/history?branch=snap/vorher');
    await screen.findByTestId('snapshot-row-vorher');
    expect(screen.queryByTestId('history-new-snapshot-button')).toBeNull();
    expect(screen.queryByTestId('history-new-branch')).toBeNull();
  });
});
