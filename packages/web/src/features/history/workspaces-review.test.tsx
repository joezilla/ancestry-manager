import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate as useRouterNavigate } from 'react-router';
import type { BranchList } from '../../api/branches';
import { ApiError } from '../../api/types';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  getDiscardedBranches: vi.fn(() => Promise.resolve({ data: { discarded: [] }, request_id: 'x' })),
  ensureWorkspace: vi.fn(),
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
import { apiPost } from '../../api/client';
import { queryClient } from '../../api/query-client';
import { setAuthHooks } from '../../api/auth-hooks';
import { HistoryPage } from './HistoryPage';
import { BranchBanner } from '../settings/BranchBanner';
import { BranchSwitcher } from '../../shell/BranchSwitcher';
import { UsersTable } from '../account/UsersPage';
import { useBranchStore } from '../../branch/branch-store';
import { useGoToBranch } from '../../branch/use-branch-navigation';
import { mayMergeBranch, workspaceUserOf } from '../../auth/use-can';
import { useSession } from '../../auth/session-store';
import { toSessionUser } from '../../auth/AuthScreens';
import { installWorkspaceDefault, resetWorkspaceDefaultForTests, useWorkspaceStatus } from '../../branch/workspace-default';
import { Link } from '../../ui/Link';

/** Review 29.9 — the web side of the workspace patches (invented names). */
const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const WS = 'work/anna/main';
const ANNA = { id: 'U-ANNA', username: 'anna', display_name: 'Anna Keller', role: 'editor' as const, must_change_password: false, default_branch: WS };
const OLIVE = { id: 'U-OLIVE', username: 'olive', display_name: 'Olive Keller', role: 'owner' as const, must_change_password: false, default_branch: null };
const EDDIE = { id: 'U-EDDIE', username: 'eddie', display_name: 'Eddie Brandt', role: 'editor' as const, must_change_password: false, default_branch: null };
const MAIN_ONLY: BranchList = { branches: [{ name: 'main', ahead: 0, behind: 0, open: true }] };
const WITH_WS: BranchList = {
  branches: [
    { name: 'main', ahead: 0, behind: 0, open: true },
    { name: WS, ahead: 2, behind: 0, open: true, title: 'Anna Keller’s workspace', kind: 'work', review: null, pending_proposals: 0, yours: false, opened_by: 'anna' },
  ],
};
const problem = (status: number, code: string, detail: string) => new ApiError({ problem: { type: 'https://ancestry-manager.dev/errors/x', title: 't', status, detail: `${code}: ${detail}`, code } as never, request_id: 'x' as never });

function Where() {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
}
function Back() {
  const navigate = useRouterNavigate();
  return (
    <button type="button" onClick={() => void navigate(-1)}>
      back
    </button>
  );
}
function renderAt(url: string, ui: React.ReactNode, client?: QueryClient) {
  const qc = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        {ui}
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const signIn = (user: typeof ANNA | typeof OLIVE | typeof EDDIE) => useSession.setState({ mode: 'auth', user, csrfToken: 'c', setupRequired: false, loggedOut: false, loggedOutByUser: false });

beforeEach(() => {
  vi.clearAllMocks();
  mock(api.getBranches).mockResolvedValue(ok(WITH_WS));
  mock(api.ensureWorkspace).mockResolvedValue(ok({ name: WS, status: 'exists' }));
  useBranchStore.setState({ viewed: 'main', defaultBranch: 'main' });
});
afterEach(() => {
  setAuthHooks(null);
  useSession.setState({ mode: 'local', user: null });
  useBranchStore.setState({ viewed: 'main', defaultBranch: 'main' });
  resetWorkspaceDefaultForTests();
});

describe('signing in keeps the workspace (review 29.9)', () => {
  it('toSessionUser carries default_branch for an editor, null for others', () => {
    const base = { email: null, commit_email: 'x@example.test', status: 'active' as const, locked: false, last_login_at: null, created_at: '', updated_at: '' };
    expect(toSessionUser({ ...ANNA, ...base })).toMatchObject({ username: 'anna', default_branch: WS });
    expect(toSessionUser({ ...OLIVE, ...base, default_branch: 'work/olive/main' }).default_branch).toBeNull();
    expect(toSessionUser({ ...EDDIE, ...base, default_branch: undefined }).default_branch).toBeNull();
  });
});

describe('opening the workspace (review 29.9)', () => {
  it('a failure keeps main as the default and says why, with Try again', async () => {
    mock(api.ensureWorkspace).mockRejectedValueOnce(problem(409, 'branch_pool_full', 'too many branches are open'));
    const stop = installWorkspaceDefault();
    signIn(ANNA);
    await waitFor(() => expect(useWorkspaceStatus.getState().error).toBe('too many branches are open'));
    expect(useBranchStore.getState().defaultBranch).toBe('main');
    renderAt('/people', <BranchBanner />);
    const banner = await screen.findByTestId('branch-banner');
    expect(banner).toHaveTextContent('Your workspace couldn’t be opened, so main is shown, read only for you. too many branches are open');
    fireEvent.click(within(banner).getByTestId('workspace-retry'));
    await waitFor(() => expect(useBranchStore.getState().defaultBranch).toBe(WS));
    expect(useWorkspaceStatus.getState().error).toBeNull();
    stop();
  });

  it('no_workspace (turned off meanwhile) re-reads the session and keeps main', async () => {
    const refreshSession = vi.fn(() => Promise.resolve());
    setAuthHooks({ csrfToken: () => null, refreshSession, onAuthError: () => undefined });
    mock(api.ensureWorkspace).mockRejectedValueOnce(problem(404, 'no_workspace', 'you have no workspace'));
    const stop = installWorkspaceDefault();
    signIn(ANNA);
    await waitFor(() => expect(refreshSession).toHaveBeenCalled());
    expect(useBranchStore.getState().defaultBranch).toBe('main');
    expect(useWorkspaceStatus.getState().error).toBeNull();
    stop();
  });

  it('the first open never reads as "merged or discarded": the list is refetched before the switch', async () => {
    mock(api.getBranches).mockResolvedValueOnce(ok(MAIN_ONLY)).mockResolvedValue(ok(WITH_WS));
    mock(api.ensureWorkspace).mockResolvedValue(ok({ name: WS, status: 'opened' }));
    signIn(ANNA);
    // the app's own (registered) client, whose cached list still lacks the workspace
    queryClient.clear();
    renderAt('/people', <BranchBanner />, queryClient);
    await waitFor(() => expect(api.getBranches).toHaveBeenCalledTimes(1));
    const stop = installWorkspaceDefault();
    await waitFor(() => expect(useBranchStore.getState().defaultBranch).toBe(WS));
    await waitFor(() => expect(screen.getByTestId('branch-banner')).toHaveTextContent('Viewing your workspace.'));
    expect(screen.getByTestId('branch-banner')).not.toHaveTextContent('merged or discarded');
    expect(api.ensureWorkspace).toHaveBeenCalledTimes(1);
    expect(api.getBranches).toHaveBeenCalledTimes(2);
    stop();
    queryClient.clear();
  });

  it('a workspace_only answer re-reads the session (the owner turned the workspace on meanwhile)', async () => {
    const refreshSession = vi.fn(() => Promise.resolve());
    setAuthHooks({ csrfToken: () => null, refreshSession, onAuthError: () => undefined });
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ type: 'https://ancestry-manager.dev/errors/forbidden', title: 'Not written', status: 403, detail: 'workspace_only: x', instance: '/api/create_person', code: 'workspace_only' }), { status: 403, headers: { 'content-type': 'application/problem+json' } })),
    ) as unknown as typeof fetch;
    await expect(apiPost('/api/create_person', {})).rejects.toBeInstanceOf(ApiError);
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });
});

describe('navigation while a workspace is the default (review 29.9)', () => {
  it('Back after choosing main returns to the workspace, and forward choices push', async () => {
    useBranchStore.getState().setDefault(WS);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/people']}>
        {children}
        <Back />
        <Where />
      </MemoryRouter>
    );
    const { result } = renderHook(() => useGoToBranch(), { wrapper });
    act(() => result.current('main'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/people?branch=main'));
    fireEvent.click(screen.getByRole('button', { name: 'back' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/people'));
  });

  it('main chosen while the workspace is still opening is written out', async () => {
    useWorkspaceStatus.setState({ opening: WS, error: null });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/people']}>
        {children}
        <Where />
      </MemoryRouter>
    );
    const { result } = renderHook(() => useGoToBranch(), { wrapper });
    act(() => result.current('main'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/people?branch=main'));
  });

  it('links follow a change of the default branch', async () => {
    useBranchStore.setState({ viewed: 'main', defaultBranch: 'main' });
    renderAt('/people?branch=main', <Link to="/tree">Tree</Link>);
    expect(screen.getByRole('link', { name: 'Tree' })).toHaveAttribute('href', '/tree');
    act(() => useBranchStore.setState({ defaultBranch: WS }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Tree' })).toHaveAttribute('href', '/tree?branch=main'));
  });
});

describe('who merges a workspace (review 29.9)', () => {
  it('mayMergeBranch: a workspace only by the owner, in any spelling', () => {
    expect(mayMergeBranch('dev', { approve: true, owner: false })).toBe(true);
    expect(mayMergeBranch(WS, { approve: true, owner: false })).toBe(false);
    expect(mayMergeBranch('Work/anna/main', { approve: true, owner: false })).toBe(false);
    expect(mayMergeBranch(WS, { approve: true, owner: true })).toBe(true);
    expect(mayMergeBranch(WS, { approve: false, owner: true })).toBe(false);
    expect(workspaceUserOf('WORK/Anna/main')).toBe('anna');
  });

  it('another editor sees no merge on someone’s workspace page', async () => {
    signIn(EDDIE);
    renderAt(`/history?branch_name=${encodeURIComponent(WS)}`, <HistoryPage />);
    const page = await screen.findByTestId('branch-detail');
    await within(page).findByTestId('branch-meta');
    expect(within(page).queryByTestId('branch-merge')).toBeNull();
  });
});

describe('words and touch (review 29.9)', () => {
  it('the switcher names someone else’s workspace by its title', async () => {
    signIn(OLIVE);
    useBranchStore.setState({ viewed: WS, defaultBranch: 'main' });
    renderAt(`/people?branch=${encodeURIComponent(WS)}`, <BranchSwitcher />);
    const pill = await screen.findByTestId('branch-switcher');
    expect(pill).toHaveTextContent('Anna Keller’s workspace');
    expect(pill).not.toHaveTextContent(WS);
    fireEvent.click(pill);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Anna Keller’s workspace')).toBeInTheDocument();
  });

  it('Users: the helper text, and the switch has a 40 px touch target', async () => {
    signIn(OLIVE);
    mock(auth.listUsers).mockResolvedValue(
      ok({ users: [{ ...ANNA, default_branch: null, email: null, commit_email: 'a@example.test', status: 'active', locked: false, last_login_at: null, created_at: '', updated_at: '' }] }),
    );
    renderAt('/settings/users', <UsersTable />);
    const input = await screen.findByRole('switch', { name: 'Workspace for anna' });
    expect(screen.getByText('With a workspace, an editor’s changes go to their own branch; you review and merge them into main.')).toBeInTheDocument();
    const base = input.closest('.MuiSwitch-switchBase') as HTMLElement;
    const root = input.closest('.MuiSwitch-root') as HTMLElement;
    expect(getComputedStyle(base).padding).toBe('10px');
    expect(getComputedStyle(root).height).toBe('40px');
  });
});
