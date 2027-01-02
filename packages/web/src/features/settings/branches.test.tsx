import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import type { BranchList } from '../../api/branches';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  createBranch: vi.fn((name: string) => Promise.resolve({ data: { name }, request_id: 'x' })),
  discardBranch: vi.fn(() => Promise.resolve({ data: { discarded_tag: 'discarded/dev/x' }, request_id: 'x' })),
  getMerges: vi.fn(() => Promise.resolve({ data: { merges: [] }, request_id: 'x' })),
}));

vi.mock('../../api/snapshots', async (orig) => {
  const real = await orig<typeof import('../../api/snapshots')>();
  const { useQuery } = await import('@tanstack/react-query');
  const getSnapshots = vi.fn(() => Promise.resolve({ data: { snapshots: [] as unknown[] }, request_id: 'x' }));
  // The hooks call the module's own getSnapshots; route them through the mock.
  const useSnapshotsResult = () => {
    const q = useQuery({ queryKey: real.snapshotsKey, queryFn: () => getSnapshots(), retry: false });
    return { list: q.data?.data.snapshots as import('../../api/snapshots').SnapshotInfo[] | undefined, error: q.isError ? q.error : null };
  };
  const useSnapshots = () => useSnapshotsResult().list;
  return {
    ...real,
    getSnapshots,
    useSnapshotsResult,
    useSnapshots,
    useSnapshot: (name: string) => (real.isSnapshotName(name) ? useSnapshots()?.find((x) => x.name === name) : undefined),
    createSnapshot: vi.fn(),
    deleteSnapshot: vi.fn(() => Promise.resolve({ data: { deleted: 'snap/vorher' }, request_id: 'x' })),
    getSnapshotChanges: vi.fn(),
  };
});
vi.mock('../../ui/copy-text', () => ({ copyText: vi.fn(() => Promise.resolve(true)) }));
vi.mock('../../api/diff', async (orig) => ({
  ...(await orig<object>()),
  getEntityDiff: vi.fn(),
  getBranchChanges: vi.fn(() => Promise.resolve({ data: { branch: 'dev', from_sha: 'a', to_sha: 'b', changes: [], names: {}, next_cursor: null }, request_id: 'x' })),
}));

import * as api from '../../api/branches';
import * as snaps from '../../api/snapshots';
import * as diff from '../../api/diff';
import { ApiError } from '../../api';
import { HistoryPage, mayDiscardBranch } from '../history/HistoryPage';
import { canOnBranch, useCan } from '../../auth/use-can';
import { BranchBanner } from './BranchBanner';
import { BranchSwitcher } from '../../shell/BranchSwitcher';
import { useBranchStore } from '../../branch/branch-store';
import { useSession } from '../../auth/session-store';
import { copyText } from '../../ui/copy-text';
import { useToastStore } from '../smart-groups';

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
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="where">{`${l.pathname}${l.search}`}</div>
      <button type="button" data-testid="go-back" onClick={() => void navigate(-1)}>
        back
      </button>
    </>
  );
}

let lastClient: QueryClient;

/** Render at `url`; the store follows the URL as the router does in the app. */
function renderAt(ui: React.ReactNode, url = '/people') {
  useBranchStore.getState().setViewed(new URLSearchParams(url.split('?')[1] ?? '').get('branch') ?? 'main');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  lastClient = qc;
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
  it('says which branch is viewed and goes back to main', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    renderAt(<BranchBanner />, '/sources/S-1?branch=dev');
    // Review 29.8 — an untitled branch says so; its name is behind the copy button, never the text.
    await waitFor(() => expect(screen.getByTestId('branch-banner')).toHaveTextContent('Viewing branch Untitled branch. Changes here stay on this branch.'));
    expect(screen.getByTestId('branch-banner')).not.toHaveTextContent(/\bdev\b/);
    expect(screen.getByRole('button', { name: 'Copy ID dev' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to main' }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/sources\/S-1$/);
  });
  it('review 29.8: while the list loads it names no title; a branch gone from the list says so, without Compare', async () => {
    let resolve: (v: unknown) => void = () => {};
    mock(api.getBranches).mockReturnValue(new Promise((r) => (resolve = r)) as never);
    renderAt(<BranchBanner />, '/people/P-01AAAAAAAAAAAAAAAAAAAAAA01?branch=hypo/anna-s-father');
    expect(screen.getByTestId('branch-banner')).toHaveTextContent('Viewing a hypothesis. Changes here stay on it.');
    expect(screen.getByTestId('branch-banner')).not.toHaveTextContent('hypo/anna-s-father');
    resolve(ok(list()));
    await waitFor(() => expect(screen.getByTestId('branch-banner')).toHaveTextContent('This hypothesis no longer exists. It was promoted or abandoned.'));
    expect(screen.queryByTestId('banner-compare')).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to main' })).toBeInTheDocument();
  });
});


const SNAPS: snaps.SnapshotInfo[] = [
  { slug: 'nach-dem-zensus', name: 'snap/nach-dem-zensus', title: 'Nach dem Zensus', reasoning: 'Vor dem Abgleich.', created_by: 'Forschungsagent', provenance_kind: 'agent', created_at: '2026-12-18T10:00:00Z', commit: 'b'.repeat(40), open: false },
  { slug: 'vorher', name: 'snap/vorher', title: 'Vorher', reasoning: 'Sicher ist sicher.', created_by: 'owner', provenance_kind: 'human', created_at: '2026-12-02T10:00:00Z', commit: 'a'.repeat(40), open: false },
];
const withSnaps = () => mock(snaps.getSnapshots).mockResolvedValue(ok({ snapshots: SNAPS }));
// A block body: a function returned from beforeEach is run as its teardown (it would call the mock).
beforeEach(() => {
  mock(snaps.getSnapshots).mockResolvedValue(ok({ snapshots: [] }));
});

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

  it('review 29.2: Compare uses the last record id of the path (the photo, not its album)', async () => {
    withSnaps();
    mock(diff.getEntityDiff).mockResolvedValue(ok({ from_sha: 'a', to_sha: 'b', change: { id: 'PH-01AAAAAAAAAAAAAAAAAAAAAA02', type: 'photo', name: 'Foto', change: 'unchanged', fields: [] }, names: {} }));
    renderAt(<BranchBanner />, '/albums/AL-01AAAAAAAAAAAAAAAAAAAAAA01/photos/PH-01AAAAAAAAAAAAAAAAAAAAAA02?branch=snap/vorher');
    fireEvent.click(await screen.findByTestId('banner-compare'));
    await waitFor(() => expect(diff.getEntityDiff).toHaveBeenCalledWith('PH-01AAAAAAAAAAAAAAAAAAAAAA02', 'snap/vorher', 'main', expect.anything()));
  });

  it('review 29.2: a malformed path never breaks the banner', () => {
    renderAt(<BranchBanner />, '/people/%E0%A4%A?branch=snap/vorher');
    expect(screen.getByTestId('branch-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('banner-compare')).toBeNull();
  });

  it('review 29.2: a snapshot deleted elsewhere says so and offers Back to main', async () => {
    withSnaps();
    renderAt(<BranchBanner />, '/people?branch=snap/geloescht');
    const banner = screen.getByTestId('branch-banner');
    await waitFor(() => expect(banner).toHaveTextContent('The snapshot geloescht no longer exists. It was deleted.'));
    fireEvent.click(screen.getByRole('button', { name: 'Back to main' }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/people$/);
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
    // review 29.2: GEDCOM export is refused by the server on a snapshot, so it is not offered
    expect(canOnBranch(undefined, 'local', 'export', 'snap/vorher')).toBe(false);
    expect(canOnBranch('owner', 'auth', 'export', 'dev')).toBe(true);
  });
  it('the hook follows the viewed branch', () => {
    function Probe() {
      return <span data-testid="can">{String(useCan('write'))}</span>;
    }
    renderAt(<Probe />, '/people?branch=snap/vorher');
    expect(screen.getByTestId('can')).toHaveTextContent('false');
  });
});

describe('useCan on someone else’s ai/ branch (review 35.3, mirrors the server)', () => {
  it('only its opener, or someone who may approve without a workspace, is offered changes', () => {
    const ai = 'ai/claude/census';
    // a workspace user (approve is no override): only when the server said the branch is theirs
    for (const cap of ['write', 'approve', 'export'] as const) {
      expect(canOnBranch('editor', 'auth', cap, ai, { username: 'anna', workspace: 'work/anna/main' }), cap).toBe(false);
      expect(canOnBranch('editor', 'auth', cap, ai, { username: 'anna', workspace: 'work/anna/main', yours: false }), cap).toBe(false);
      expect(canOnBranch('editor', 'auth', cap, ai, { username: 'anna', workspace: 'work/anna/main', yours: true }), cap).toBe(true);
    }
    expect(canOnBranch('editor', 'auth', 'read', ai, { username: 'anna', workspace: 'work/anna/main', yours: false })).toBe(true);
    // the override: approve and no workspace (an editor, the owner), and local mode
    expect(canOnBranch('editor', 'auth', 'write', ai, { username: 'eddie', yours: false })).toBe(true);
    expect(canOnBranch('owner', 'auth', 'write', ai, { username: 'olive', yours: false })).toBe(true);
    expect(canOnBranch(undefined, 'local', 'write', ai)).toBe(true);
    // other branches are not affected
    expect(canOnBranch('editor', 'auth', 'write', 'hypo/born-in-bremen', { username: 'anna', workspace: 'work/anna/main', yours: false })).toBe(true);
  });

  it('the hook reads the branch list’s answer (yours)', () => {
    const before = useSession.getState();
    useSession.setState({ mode: 'auth', user: { username: 'anna', role: 'editor', default_branch: 'work/anna/main' } as never });
    useBranchStore.getState().setYours([{ name: 'ai/claude/census', yours: false }, { name: 'ai/anna-helper/notes', yours: true }]);
    function Probe() {
      return <span data-testid="can">{String(useCan('write'))}</span>;
    }
    try {
      renderAt(<Probe />, '/people?branch=ai/claude/census');
      expect(screen.getByTestId('can')).toHaveTextContent('false');
      cleanup();
      renderAt(<Probe />, '/people?branch=ai/anna-helper/notes');
      expect(screen.getByTestId('can')).toHaveTextContent('true');
    } finally {
      useSession.setState(before, true);
      useBranchStore.setState({ yours: {} });
    }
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
    expect(snaps.createSnapshot).toHaveBeenCalledWith('Vor der Hochzeit ß', 'Bevor ich zusammenführe.', undefined);
    expect(screen.getByRole('heading', { name: 'New snapshot of main' })).toBeInTheDocument();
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

  it('Story 29.5: an agent’s branch shows its title, whose it is, the purpose, a review request and waiting proposals', async () => {
    mock(api.getBranches).mockResolvedValue(
      ok({
        branches: [
          { name: 'main', ahead: 0, behind: 0, open: true },
          {
            name: 'ai/claude/smith-letters',
            ahead: 4,
            behind: 0,
            open: false,
            title: 'Smith letters',
            purpose: 'Twelve letters of the\nSmith family',
            kind: 'ai',
            opened_by: 'Claude',
            review: { requested: true, summary: '4 people from the letters', by: 'Claude', at: '2027-01-01T10:00:00Z' },
            pending_proposals: 2,
          },
        ],
      }),
    );
    renderAt(<HistoryPage />, '/history');
    const row = await screen.findByTestId('history-branch-ai/claude/smith-letters');
    expect(row).toHaveTextContent('Smith letters');
    expect(row).toHaveTextContent('Review requested · Claude’s branch · 4 changes of its own');
    fireEvent.click(row);
    const detail = await screen.findByTestId('branch-detail');
    expect(detail.querySelector('h1')).toHaveTextContent('Smith letters');
    // Review 29.5 (UI rule 3.7): the name is behind the copy button only, not bare text.
    expect(screen.getByTestId('branch-meta')).toHaveTextContent(/^Claude’s branch · 4 changes of its own$/);
    expect(detail.querySelector('[data-testid="id-copy"][data-id="ai/claude/smith-letters"]')).not.toBeNull();
    expect(screen.getByTestId('branch-purpose')).toHaveTextContent('Twelve letters of the Smith family');
    expect(screen.getByTestId('branch-review')).toHaveTextContent('Review requested by Claude');
    expect(screen.getByTestId('branch-review')).toHaveTextContent('4 people from the letters');
    expect(screen.getByTestId('branch-pending')).toHaveTextContent('2 proposals on this branch still wait for a decision');
  });

  it('Story 29.5: a viewer is offered no discard; a branch opened by you says so', async () => {
    mock(api.getBranches).mockResolvedValue(ok({ branches: [{ name: 'main', ahead: 0, behind: 0, open: true }, { name: 'try', ahead: 0, behind: 0, open: false, title: 'Try', kind: 'plain', opened_by: 'leser', review: null, pending_proposals: 0 }] }));
    const before = useSession.getState();
    useSession.setState({ mode: 'auth', user: { username: 'leser', role: 'viewer' } as never });
    try {
      renderAt(<HistoryPage />, '/history?branch_name=try');
      expect(await screen.findByTestId('branch-meta')).toHaveTextContent(/^Opened by you · No changes of its own$/);
      expect(screen.queryByTestId('history-more')).toBeNull();
    } finally {
      useSession.setState(before, true);
    }
  });

  it('review 29.5: discard is offered with write on a branch the server says is yours, with approve on any', async () => {
    const mine = { name: 'mine', ahead: 1, behind: 0, open: false, title: 'Mine', kind: 'plain' as const, opened_by: 'schreiber', yours: true };
    const other = { name: 'ai/claude/other', ahead: 1, behind: 0, open: false, title: 'Other', kind: 'ai' as const, opened_by: 'Claude', yours: false };
    // The server's answer wins over the name (it compares the opener's id).
    const lookalike = { ...other, opened_by: 'schreiber', yours: false };
    expect(mayDiscardBranch(mine, 'schreiber', { approve: false, write: true })).toBe(true);
    expect(mayDiscardBranch(other, 'schreiber', { approve: false, write: true })).toBe(false);
    expect(mayDiscardBranch(lookalike, 'schreiber', { approve: false, write: true })).toBe(false);
    expect(mayDiscardBranch(other, 'schreiber', { approve: true, write: true })).toBe(true);
    expect(mayDiscardBranch(mine, 'schreiber', { approve: false, write: false })).toBe(false);
    expect(mayDiscardBranch({ name: 'main', ahead: 0, behind: 0, open: true }, null, { approve: true, write: true })).toBe(false);
    // Rendered: an editor sees Discard on a branch of their own.
    mock(api.getBranches).mockResolvedValue(ok({ branches: [{ name: 'main', ahead: 0, behind: 0, open: true }, { ...mine, review: null, pending_proposals: 0 }] }));
    const before = useSession.getState();
    useSession.setState({ mode: 'auth', user: { username: 'schreiber', role: 'editor' } as never });
    try {
      renderAt(<HistoryPage />, '/history?branch_name=mine');
      const detail = await screen.findByTestId('branch-detail');
      fireEvent.click(detail.querySelector('[data-testid="history-more"]')!);
      expect(await screen.findByTestId('branch-discard')).toBeInTheDocument();
    } finally {
      useSession.setState(before, true);
    }
  });

  it('asks why before discarding a branch, then goes back to main', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list(3)));
    renderAt(<HistoryPage />, '/history?branch_name=dev&branch=dev');
    expect(await screen.findByTestId('branch-detail')).toHaveTextContent('3 changes of its own · viewing now');
    fireEvent.click(screen.getByTestId('history-more'));
    fireEvent.click(screen.getByTestId('branch-discard'));
    // Story 35.13 — the shared confirm dialog: Discard stays disabled until a reason is typed.
    expect(screen.getByTestId('confirm-delete')).toBeDisabled();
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
    expect(screen.getByText(/Main and every record in it stay exactly as they are/)).toBeInTheDocument();
    expect(screen.queryByText(/only if it was pushed/)).toBeNull();
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(snaps.deleteSnapshot).toHaveBeenCalledWith('vorher'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/history$/));
  });

  it('review 29.2: main-only actions stay while a snapshot is viewed (the role decides); a viewer gets none', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    const { unmount } = renderAt(<HistoryPage />, '/history?branch=snap/vorher');
    await screen.findByTestId('snapshot-row-vorher');
    expect(screen.getByTestId('history-new-snapshot-button')).toBeInTheDocument();
    expect(screen.getByTestId('history-new-branch')).toBeInTheDocument();
    unmount();
    const before = useSession.getState();
    useSession.setState({ mode: 'auth', user: { username: 'leser', role: 'viewer' } as never });
    try {
      renderAt(<HistoryPage />, '/history?branch=snap/vorher');
      await screen.findByTestId('snapshot-row-vorher');
      expect(screen.queryByTestId('history-new-snapshot-button')).toBeNull();
      expect(screen.queryByTestId('history-new-branch')).toBeNull();
    } finally {
      useSession.setState(before, true);
    }
  });

  it('review 29.2: on a branch the new snapshot is of that branch (at), and its title says so', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    mock(snaps.createSnapshot).mockResolvedValue(ok({ ...SNAPS[1]!, slug: 'zweig', name: 'snap/zweig', title: 'Zweig', status: 'created' }));
    renderAt(<HistoryPage />, '/history?branch=dev');
    fireEvent.click(await screen.findByTestId('history-new-snapshot-button'));
    expect(screen.getByRole('heading', { name: 'New snapshot of dev' })).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('snapshot-title'), { target: { value: 'Zweig' } });
    fireEvent.change(screen.getByTestId('snapshot-reasoning'), { target: { value: 'Stand des Zweigs.' } });
    fireEvent.click(screen.getByTestId('snapshot-save'));
    await waitFor(() => expect(snaps.createSnapshot).toHaveBeenCalledWith('Zweig', 'Stand des Zweigs.', 'dev'));
  });

  it('review 29.2: a repeat that answers exists says the first reason was kept', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    mock(snaps.createSnapshot).mockResolvedValue(ok({ ...SNAPS[1]!, status: 'exists' }));
    renderAt(<HistoryPage />, '/history');
    fireEvent.click(await screen.findByTestId('history-new-snapshot-button'));
    fireEvent.change(screen.getByTestId('snapshot-title'), { target: { value: 'Vorher' } });
    fireEvent.change(screen.getByTestId('snapshot-reasoning'), { target: { value: 'Neuer Grund.' } });
    fireEvent.click(screen.getByTestId('snapshot-save'));
    await waitFor(() => expect(useToastStore.getState().message).toBe('“Vorher” already keeps this point; its first reason was kept'));
  });

  it('review 29.2: a failed snapshot list is shown, not an endless skeleton', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    const failure = new ApiError({ problem: { type: 'x', title: 'Server trouble', status: 500, detail: 'kaputt' } as never, request_id: 'x' as never });
    mock(snaps.getSnapshots).mockImplementation(() => Promise.reject(failure));
    renderAt(<HistoryPage />, '/history');
    expect(await screen.findByTestId('history-snapshots-error')).toBeInTheDocument();
    expect(screen.queryByText('No snapshots yet')).toBeNull();
  });

  it('review 29.2: who took it — an agent is never “you”, a hand-made tag names nobody; no date groups as “No date”', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    mock(snaps.getSnapshots).mockResolvedValue(
      ok({
        snapshots: [
          { ...SNAPS[0]!, slug: 'agent-lokal', name: 'snap/agent-lokal', title: 'Agent lokal', created_by: 'owner', provenance_kind: 'agent' },
          { ...SNAPS[1]!, slug: 'von-hand', name: 'snap/von-hand', title: 'Von Hand', created_by: null, provenance_kind: null, reasoning: null, created_at: '' },
        ],
      }),
    );
    renderAt(<HistoryPage />, '/history');
    expect(await screen.findByTestId('snapshot-row-agent-lokal')).toHaveTextContent('by an agent');
    expect(screen.getByTestId('snapshot-row-von-hand')).not.toHaveTextContent('by you');
    expect(screen.getByRole('heading', { name: 'No date' })).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).toBeNull();
  });

  it('review 29.2: Newer and Older are off at the ends of the list', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    mock(snaps.getSnapshotChanges).mockResolvedValue(ok({ snapshot: 'snap/x', from_sha: 'a', to_sha: 'a', changes: [], names: {}, next_cursor: null }));
    renderAt(<HistoryPage />, '/history?snapshot=nach-dem-zensus');
    expect(await screen.findByTestId('history-newer')).toBeDisabled();
    expect(screen.getByTestId('history-older')).toBeEnabled();
    fireEvent.click(screen.getByTestId('history-older'));
    await waitFor(() => expect(screen.getByTestId('history-older')).toBeDisabled());
    expect(screen.getByTestId('history-newer')).toBeEnabled();
  });

  it('review 29.2: Copy name says what happened, by title (and the name itself when the browser refuses)', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    mock(snaps.getSnapshotChanges).mockResolvedValue(ok({ snapshot: 'snap/vorher', from_sha: 'a', to_sha: 'a', changes: [], names: {}, next_cursor: null }));
    renderAt(<HistoryPage />, '/history?snapshot=vorher');
    fireEvent.click(await screen.findByTestId('history-more'));
    fireEvent.click(screen.getByTestId('snapshot-copy-name'));
    await waitFor(() => expect(useToastStore.getState().message).toBe('Copied the name of “Vorher”'));
    expect(copyText).toHaveBeenCalledWith('snap/vorher');
    mock<boolean>(copyText).mockResolvedValueOnce(false);
    fireEvent.click(screen.getByTestId('history-more'));
    fireEvent.click(screen.getByTestId('snapshot-copy-name'));
    await waitFor(() => expect(useToastStore.getState().message).toBe('Could not copy; the name is snap/vorher'));
  });

  it('review 29.2: "Show more" pages are dropped when the first page refetches', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    const page = (id: string, next: string | null) => ok({ snapshot: 'snap/vorher', from_sha: 'a', to_sha: 'b', changes: [{ id, type: 'person', name: null, change: 'added', fields: [] }], names: { [id]: `Brandt ${id.slice(-2)}` }, next_cursor: next });
    mock(snaps.getSnapshotChanges).mockImplementation(((_slug: string, q: { cursor?: string }) => Promise.resolve(q.cursor ? page('P-01AAAAAAAAAAAAAAAAAAAAAA12', null) : page('P-01AAAAAAAAAAAAAAAAAAAAAA11', 'c1'))) as never);
    renderAt(<HistoryPage />, '/history?snapshot=vorher');
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByTestId('history-change-P-01AAAAAAAAAAAAAAAAAAAAAA12')).toBeInTheDocument();
    await lastClient.refetchQueries({ queryKey: ['snapshot-changes'] });
    await waitFor(() => expect(screen.queryByTestId('history-change-P-01AAAAAAAAAAAAAAAAAAAAAA12')).toBeNull());
    expect(screen.getByTestId('history-change-P-01AAAAAAAAAAAAAAAAAAAAAA11')).toBeInTheDocument();
  });

  it('review 29.2 (ui-rules §2.7): Back steps through ?snapshot= and ?branch_name= as they were pushed', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    withSnaps();
    mock(snaps.getSnapshotChanges).mockResolvedValue(ok({ snapshot: 'snap/vorher', from_sha: 'a', to_sha: 'a', changes: [], names: {}, next_cursor: null }));
    renderAt(<HistoryPage />, '/history');
    fireEvent.click(await screen.findByTestId('snapshot-row-vorher'));
    expect(screen.getByTestId('where')).toHaveTextContent('/history?snapshot=vorher');
    fireEvent.click(screen.getByTestId('history-branch-dev'));
    expect(screen.getByTestId('where')).toHaveTextContent('/history?branch_name=dev');
    fireEvent.click(screen.getByTestId('go-back'));
    expect(screen.getByTestId('where')).toHaveTextContent('/history?snapshot=vorher');
    expect(await screen.findByTestId('snapshot-detail')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('go-back'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/history$/);
  });
});
