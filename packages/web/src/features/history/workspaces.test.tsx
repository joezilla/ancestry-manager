import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router';
import type { BranchList } from '../../api/branches';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  getDiscardedBranches: vi.fn(() => Promise.resolve({ data: { discarded: [] }, request_id: 'x' })),
  ensureWorkspace: vi.fn(() => Promise.resolve({ data: { name: 'work/anna/main', status: 'exists' }, request_id: 'x' })),
  getMerges: vi.fn(() => Promise.resolve({ data: { merges: [] }, request_id: 'x' })),
}));
vi.mock('../../api/auth', async (orig) => ({
  ...(await orig<object>()),
  listUsers: vi.fn(),
  updateUser: vi.fn(() => Promise.resolve({ data: { user: {} }, request_id: 'x' })),
  listAudit: vi.fn(() => Promise.resolve({ data: { rows: [], next_before: null }, request_id: 'x' })),
}));
vi.mock('../../api/snapshots', async (orig) => {
  const real = await orig<typeof import('../../api/snapshots')>();
  return { ...real, useSnapshotsResult: () => ({ list: [], error: null }), useSnapshots: () => [] };
});

import * as api from '../../api/branches';
import * as auth from '../../api/auth';
import { HistoryPage } from './HistoryPage';
import { BranchBanner } from '../settings/BranchBanner';
import { BranchSwitcher } from '../../shell/BranchSwitcher';
import { UsersTable } from '../account/UsersPage';
import { branchFromSearch, hrefWithBranch, useBranchStore, withBranchParam } from '../../branch/branch-store';
import { useGoToBranch } from '../../branch/use-branch-navigation';
import { canOnBranch, useCanOnMain } from '../../auth/use-can';
import { useSession } from '../../auth/session-store';
import { reviewItemTitle, whoseLine } from '../../branch/branch-words';
import { installWorkspaceDefault, resetWorkspaceDefaultForTests } from '../../branch/workspace-default';
import { toWithBranch } from '../../ui/Link';

/** Story 29.9 — per-person workspaces in the web app (invented names). */
const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const WS = 'work/anna/main';
const P1 = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
const ANNA = { id: 'U-ANNA', username: 'anna', display_name: 'Anna Keller', role: 'editor' as const, must_change_password: false, default_branch: WS };
const OLIVE = { id: 'U-OLIVE', username: 'olive', display_name: 'Olive Keller', role: 'owner' as const, must_change_password: false, default_branch: null };
const branches: BranchList = {
  branches: [
    { name: 'main', ahead: 0, behind: 0, open: true },
    { name: WS, ahead: 2, behind: 0, open: true, title: 'Anna Keller’s workspace', kind: 'work', review: null, pending_proposals: 0, yours: true, opened_by: 'anna' },
    { name: 'dev', ahead: 1, behind: 0, open: false, title: 'Letters import', kind: 'plain', review: null, pending_proposals: 0, yours: false, opened_by: 'olive' },
  ],
};

function Where() {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
}
function renderAt(url: string, ui: React.ReactNode) {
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
const signIn = (user: typeof ANNA | typeof OLIVE) => useSession.setState({ mode: 'auth', user, csrfToken: 'c', setupRequired: false, loggedOut: false, loggedOutByUser: false });

beforeEach(() => {
  vi.clearAllMocks();
  mock(api.getBranches).mockResolvedValue(ok(branches));
  useBranchStore.setState({ viewed: 'main', defaultBranch: 'main' });
});
afterEach(() => {
  useSession.setState({ mode: 'local', user: null });
  useBranchStore.setState({ viewed: 'main', defaultBranch: 'main' });
  resetWorkspaceDefaultForTests();
});

describe('the default branch (Story 29.9)', () => {
  it('a URL without branch views the workspace; main is then explicit; server URLs always name a branch off main', () => {
    useBranchStore.getState().setDefault(WS);
    expect(branchFromSearch('')).toBe(WS);
    expect(branchFromSearch('?branch=main')).toBe('main');
    expect(hrefWithBranch('/people', WS)).toBe('/people');
    expect(hrefWithBranch('/people', 'main')).toBe('/people?branch=main');
    expect(toWithBranch('/tree', 'main')).toBe('/tree?branch=main');
    expect(toWithBranch('/tree', WS)).toBe('/tree');
    expect(withBranchParam('/api/attachment?path=x', WS)).toBe(`/api/attachment?path=x&branch=${encodeURIComponent(WS)}`);
    useBranchStore.getState().setDefault(null);
    expect(branchFromSearch('')).toBe('main');
    expect(hrefWithBranch('/people', 'main')).toBe('/people');
  });

  it('choosing main writes branch=main (push) and choosing the workspace removes it', async () => {
    useBranchStore.getState().setDefault(WS);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/people']}>
        {children}
        <Where />
      </MemoryRouter>
    );
    const { result } = renderHook(() => useGoToBranch(), { wrapper });
    act(() => result.current('main'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/people?branch=main'));
    act(() => result.current(WS));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/people'));
  });

  it('the session makes the workspace the default after opening it; signing out goes back to main', async () => {
    const stop = installWorkspaceDefault();
    signIn(ANNA);
    await waitFor(() => expect(useBranchStore.getState().defaultBranch).toBe(WS));
    expect(api.ensureWorkspace).toHaveBeenCalledTimes(1);
    useSession.setState({ user: null });
    await waitFor(() => expect(useBranchStore.getState().defaultBranch).toBe('main'));
    stop();
  });
});

describe('what a workspace user may do (Story 29.9)', () => {
  it('canOnBranch mirrors the server: main is read only for a workspace user; someone else’s workspace is theirs and the owner’s', () => {
    const anna = { username: 'anna', workspace: WS };
    expect(canOnBranch('editor', 'auth', 'write', 'main', anna)).toBe(false);
    expect(canOnBranch('editor', 'auth', 'approve', 'main', anna)).toBe(false);
    expect(canOnBranch('editor', 'auth', 'read', 'main', anna)).toBe(true);
    expect(canOnBranch('editor', 'auth', 'write', WS, anna)).toBe(true);
    expect(canOnBranch('editor', 'auth', 'write', 'dev', anna)).toBe(true);
    expect(canOnBranch('editor', 'auth', 'write', WS, { username: 'eddie' })).toBe(false);
    expect(canOnBranch('editor', 'auth', 'write', 'main', { username: 'eddie' })).toBe(true);
    expect(canOnBranch('owner', 'auth', 'write', WS, { username: 'olive' })).toBe(true);
    expect(canOnBranch(undefined, 'local', 'write', WS)).toBe(true);
    signIn(ANNA);
    expect(renderHook(() => useCanOnMain('approve')).result.current).toBe(false);
    expect(renderHook(() => useCanOnMain('write')).result.current).toBe(true);
  });

  it('words: a workspace’s whose-line and review title', () => {
    expect(whoseLine(branches.branches[1]!, 'anna')).toBe('Your workspace');
    expect(whoseLine({ ...branches.branches[1]!, yours: false }, 'olive')).toBe('Workspace of anna');
    expect(reviewItemTitle({ title: 'Anna Keller’s workspace', kind: 'work', opened_by: 'anna' })).toBe('Anna Keller’s workspace');
    expect(reviewItemTitle({ title: null, kind: 'work', opened_by: 'anna' })).toBe('Untitled workspace');
  });
});

describe('screens (Story 29.9)', () => {
  it('the banner on your workspace says where your changes go; on main it offers the way back', async () => {
    signIn(ANNA);
    useBranchStore.setState({ viewed: WS, defaultBranch: WS });
    renderAt(`/people/${P1}`, <BranchBanner />);
    await waitFor(() => expect(screen.getByTestId('branch-banner')).toHaveTextContent('Viewing your workspace. Your changes stay here until they are reviewed and merged into main.'));
    expect(screen.getByTestId('banner-compare')).toBeInTheDocument();
  });

  it('on main a workspace user is told main is read only for them, with Go to your workspace', async () => {
    signIn(ANNA);
    useBranchStore.setState({ viewed: 'main', defaultBranch: WS });
    renderAt('/people?branch=main', <BranchBanner />);
    const banner = await screen.findByTestId('branch-banner');
    expect(banner).toHaveTextContent('Main is read only for you; your changes go to your workspace.');
    fireEvent.click(within(banner).getByRole('button', { name: 'Go to your workspace' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/people'));
  });

  it('the owner sees someone’s workspace by its title', async () => {
    signIn(OLIVE);
    useBranchStore.setState({ viewed: WS, defaultBranch: 'main' });
    renderAt(`/people?branch=${encodeURIComponent(WS)}`, <BranchBanner />);
    await waitFor(() => expect(screen.getByTestId('branch-banner')).toHaveTextContent('Viewing Anna Keller’s workspace, a workspace.'));
  });

  it('the switcher calls the workspace "Your workspace" and main read only', async () => {
    signIn(ANNA);
    useBranchStore.setState({ viewed: WS, defaultBranch: WS });
    renderAt('/people', <BranchSwitcher />);
    const pill = await screen.findByTestId('branch-switcher');
    expect(pill).toHaveTextContent('Your workspace');
    fireEvent.click(pill);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Your workspace')).toBeInTheDocument();
    expect(within(menu).getByText('where your changes go')).toBeInTheDocument();
    expect(within(menu).getByText('read only for you')).toBeInTheDocument();
  });

  it('History lists workspaces in their own group; its person can’t merge it, the owner can', async () => {
    signIn(ANNA);
    renderAt('/history', <HistoryPage />);
    const panel = await screen.findByTestId('history-panel');
    await within(panel).findByText('Anna Keller’s workspace');
    expect(within(panel).getByText('Workspaces')).toBeInTheDocument();
    expect(panel).not.toHaveTextContent(WS);
  });

  it('on the workspace page its person sees no merge; the owner does', async () => {
    signIn(ANNA);
    const { unmount } = renderAt(`/history?branch_name=${encodeURIComponent(WS)}`, <HistoryPage />);
    const page = await screen.findByTestId('branch-detail');
    expect(within(page).getByTestId('branch-meta')).toHaveTextContent('Your workspace');
    expect(within(page).queryByTestId('branch-merge')).toBeNull();
    unmount();
    signIn(OLIVE);
    renderAt(`/history?branch_name=${encodeURIComponent(WS)}`, <HistoryPage />);
    const owner = await screen.findByTestId('branch-detail');
    expect(await within(owner).findByTestId('branch-merge')).toBeInTheDocument();
  });

  it('Users and activity: a Workspace switch for editors sends default_branch', async () => {
    signIn(OLIVE);
    mock(auth.listUsers).mockResolvedValue(
      ok({
        users: [
          { ...OLIVE, email: null, commit_email: 'o@example.test', status: 'active', locked: false, last_login_at: null, created_at: '', updated_at: '' },
          { ...ANNA, default_branch: null, email: null, commit_email: 'a@example.test', status: 'active', locked: false, last_login_at: null, created_at: '', updated_at: '' },
        ],
      }),
    );
    renderAt('/settings/users', <UsersTable />);
    const sw = await screen.findByRole('switch', { name: 'Workspace for anna' });
    expect(screen.queryByRole('switch', { name: 'Workspace for olive' })).toBeNull();
    fireEvent.click(sw);
    await waitFor(() => expect(auth.updateUser).toHaveBeenCalledWith('U-ANNA', { default_branch: WS }));
  });
});
