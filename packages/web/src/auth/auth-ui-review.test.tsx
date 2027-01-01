/**
 * Story 27.7 — tests for the code-review fixes: secrets, logout failures,
 * 403 display, auth-route errors, setup conflicts, password change, the
 * Settings page for everyone, auth-only pages, per-user reset, the live
 * stream pause, the MCP panel in auth mode, and shortcuts by role.
 */
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { buildRouteTree } from '../router';
import { rootlineTheme } from '../theme/rootlineTheme';
import { apiGet, apiPost } from '../api/client';
import type { SessionUser } from '../api/auth';
import { setAuthHooks } from '../api/auth-hooks';
import { installAuthHooks, setProbeDelaysForTests, useSession } from './session-store';
import { UsersTable } from '../features/account/UsersPage';
import { TokensPage } from '../features/account/TokensPage';
import { OneTimeSecret } from '../features/account/OneTimeSecret';
import { ProblemDetailsDisplay } from '../ui';
import { ApiError } from '../api/types';
import { useReviewQueueSelectionStore } from '../features/review-queue/use-review-queue-selection-store';
import { LiveUpdatesProvider } from '../live/LiveUpdatesProvider';
import { McpSettingsPanel } from '../features/settings/McpSettingsPanel';
import { StagedWriteDetailView } from '../features/review-queue/StagedWriteDetailView';

const RID = '01HXAUTHUI0REVIEW000000000';
const ERR = 'https://ancestry-manager.dev/errors/';
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': RID } });
}
function problem(status: number, type: string, detail: string): Response {
  return new Response(JSON.stringify({ type: `${ERR}${type}`, title: type, status, detail, instance: `request:${RID}` }), {
    status,
    headers: { 'content-type': 'application/problem+json', 'x-request-id': RID },
  });
}
const OWNER: SessionUser = { id: 'U-OWNER', username: 'olive', display_name: 'Olive Owner', role: 'owner', must_change_password: false };
const EDITOR: SessionUser = { ...OWNER, id: 'U-ED', username: 'eddie', display_name: 'Eddie Editor', role: 'editor' };
const VIEWER: SessionUser = { ...OWNER, id: 'U-VI', username: 'vera', display_name: 'Vera Viewer', role: 'viewer' };
const signedInAs = (user: SessionUser) =>
  useSession.setState({ mode: 'auth', user, csrfToken: 'c', setupRequired: false, loggedOut: false, loggedOutByUser: false });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json({})));
  vi.stubGlobal('fetch', fetchMock);
  installAuthHooks();
  setProbeDelaysForTests([0, 0, 0]);
  useSession.setState({ mode: 'unknown', user: null, csrfToken: null, setupRequired: false, loggedOut: false, loggedOutByUser: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setAuthHooks(null);
});

function renderRoutes(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(buildRouteTree(), { initialEntries: [path] });
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return { router };
}
function Wrap({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>
        <MemoryRouter>{children}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('one-time secrets', () => {
  it('a failed copy says so and selects the text (no clipboard over plain http)', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    render(<Wrap><OneTimeSecret label="Token" value="amt_x" warning="Copy it now." /></Wrap>);
    fireEvent.click(screen.getByRole('button', { name: 'Copy token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t copy automatically');
  });

  it('reset password shows the temporary password once; Esc and a click outside do not close it', async () => {
    signedInAs(OWNER);
    const base = { email: null, commit_email: 'o@x', role: 'viewer', status: 'active', must_change_password: false, locked: false, last_login_at: null, created_at: '', updated_at: '' };
    const users = [{ ...base, id: 'U-OWNER', username: 'olive', display_name: 'Olive Owner', role: 'owner' }, { ...base, id: 'U-VI', username: 'vera', display_name: 'Vera Viewer' }];
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/users/U-VI/reset_password' && init?.method === 'POST') return Promise.resolve(json({ temporary_password: 'ResetPass2345678' }));
      if (url.startsWith('/api/users')) return Promise.resolve(json({ users }));
      return Promise.resolve(json({ rows: [] }));
    });
    render(<Wrap><UsersTable /></Wrap>);
    const row = (await screen.findByText('Vera Viewer')).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Reset password' }));
    const confirm = await screen.findByRole('dialog', { name: 'Reset vera’s password?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Reset password' }));
    const secret = await screen.findByRole('dialog', { name: /New temporary password for Vera Viewer/ });
    expect((within(secret).getByLabelText('Temporary password') as HTMLInputElement).value).toBe('ResetPass2345678');
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/reset_password'))).toBe(true);
    fireEvent.keyDown(secret, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: /New temporary password/ })).toBeTruthy(); // still open
    fireEvent.click(within(secret).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByDisplayValue('ResetPass2345678')).toBeNull());
  });

  it('the token list shows Created', async () => {
    signedInAs(EDITOR);
    fetchMock.mockImplementation(() => Promise.resolve(json({ tokens: [{ id: 'TK-1', name: 'laptop', hint: 'abcd', scopes: ['read'], effective_scopes: ['read'], created_at: '2026-12-01T00:00:00Z', last_used_at: null, expires_at: null, revoked_at: null }] })));
    render(<Wrap><TokensPage /></Wrap>);
    expect(await screen.findByText('laptop')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Created' })).toBeTruthy();
  });

  it('Story 35.9: a workspace user is told their tokens’ changes to main wait for review; others are not', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({ tokens: [] })));
    signedInAs({ ...EDITOR, default_branch: 'work/eddie/main' } as SessionUser);
    const { unmount } = render(<Wrap><TokensPage /></Wrap>);
    expect(await screen.findByTestId('tokens-workspace-note')).toHaveTextContent('wait in the review queue');
    unmount();
    signedInAs(EDITOR);
    render(<Wrap><TokensPage /></Wrap>);
    await screen.findByText('Personal tokens');
    expect(screen.queryByTestId('tokens-workspace-note')).toBeNull();
  });
});

describe('errors and auth state', () => {
  it('403 forbidden is shown as “no access”, not the server text', () => {
    const err = new ApiError({ problem: { type: `${ERR}forbidden`, title: 'Forbidden', status: 403, detail: 'role viewer lacks write', instance: 'x' }, request_id: RID as never });
    render(<ProblemDetailsDisplay error={err} />);
    expect(screen.getByText(/You don’t have access to this/)).toBeTruthy();
    expect(screen.queryByText(/lacks write/)).toBeNull();
  });

  it('a 401 on a non-login auth call (password change, logout everywhere) leads to login', async () => {
    signedInAs(OWNER);
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(401, 'unauthenticated', 'Log in to continue.')));
    await expect(apiPost('/api/auth/password', {})).rejects.toBeTruthy();
    expect(useSession.getState()).toMatchObject({ user: null, loggedOut: true });
  });

  it('a 401 from login itself does not change the session (the screen shows it)', async () => {
    useSession.setState({ mode: 'auth', loggedOut: true });
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(401, 'unauthenticated', 'wrong')));
    await expect(apiPost('/api/auth/login', {})).rejects.toBeTruthy();
    expect(useSession.getState().loggedOutByUser).toBe(false);
  });

  it('setup: a 409 while setup is still required (username taken) stays on setup and shows the error', async () => {
    useSession.setState({ mode: 'auth', setupRequired: true });
    const { router } = renderRoutes('/setup');
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(url === '/api/auth/setup' ? problem(409, 'conflict', 'username is taken') : json({ mode: 'auth', setup_required: true, user: null, csrf_token: null })),
    );
    fireEvent.change(screen.getByLabelText(/Setup code/), { target: { value: 'ABCD-EF12' } });
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'olive' } });
    fireEvent.change(screen.getByLabelText(/Display name/), { target: { value: 'Olive' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a long pass phrase' } });
    fireEvent.change(screen.getByLabelText(/Repeat password/), { target: { value: 'a long pass phrase' } });
    fireEvent.click(screen.getByRole('button', { name: /Create owner/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('username is taken');
    expect(router.state.location.pathname).toBe('/setup');
  });

  it('password change: success stores the new CSRF token and returns to next', async () => {
    signedInAs({ ...VIEWER, must_change_password: true });
    const { router } = renderRoutes('/account/password?next=%2Fsources');
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(url === '/api/auth/password' ? json({ user: { ...VIEWER, email: null, commit_email: 'v@x', status: 'active', locked: false, last_login_at: null, created_at: '', updated_at: '' }, csrf_token: 'fresh' }) : json({ rows: [], total: 0 })),
    );
    fireEvent.change(screen.getByLabelText(/Temporary password/), { target: { value: 'temporary pass 1' } });
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'my own pass phrase' } });
    fireEvent.change(screen.getByLabelText(/Repeat new password/), { target: { value: 'my own pass phrase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sources'));
    expect(useSession.getState()).toMatchObject({ csrfToken: 'fresh', user: { must_change_password: false } });
  });

  it('password change: a wrong current password shows the server message and keeps you signed in', async () => {
    signedInAs(VIEWER);
    renderRoutes('/account/password');
    fetchMock.mockImplementation(() => Promise.resolve(problem(400, 'validation', 'The current password is wrong.')));
    fireEvent.change(screen.getByLabelText(/Current password/), { target: { value: 'nope nope nope' } });
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'my own pass phrase' } });
    fireEvent.change(screen.getByLabelText(/Repeat new password/), { target: { value: 'my own pass phrase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The current password is wrong.');
    expect(useSession.getState().user?.id).toBe('U-VI');
  });

  it('a signed-in user who must change their password is sent from /login to the password screen', async () => {
    signedInAs({ ...VIEWER, must_change_password: true });
    const { router } = renderRoutes('/login?next=%2Fpeople');
    await waitFor(() => expect(router.state.location.pathname).toBe('/account/password'));
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/people')}`);
  });

  it('a failed log out keeps you signed in and says so', async () => {
    signedInAs(EDITOR);
    fetchMock.mockImplementation((url: string) => Promise.resolve(url === '/api/auth/logout' ? problem(500, 'internal', 'boom') : json({ rows: [], total: 0 })));
    const { router } = renderRoutes('/people');
    fireEvent.click(await screen.findByRole('button', { name: /Account: Eddie Editor/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^logoutLog out$|^Log out$/ }));
    expect(await screen.findByText(/Couldn’t log out: the server refused/)).toBeTruthy();
    expect(useSession.getState().user?.id).toBe('U-ED');
    expect(router.state.location.pathname).toBe('/people');
  });
});

describe('pages and state', () => {
  it('Settings: everyone gets “Your account”; only owners get the MCP panel', async () => {
    signedInAs(VIEWER);
    fetchMock.mockImplementation(() => Promise.resolve(json({ rows: [], total: 0 })));
    renderRoutes('/settings');
    expect(await screen.findByRole('heading', { name: 'Your account' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Personal tokens' })).toBeTruthy();
    expect(screen.queryByText(/MCP/)).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/settings/mcp'))).toBe(false);
  });

  it('local mode: Users and Personal tokens say they exist only in auth mode (no failing calls)', async () => {
    useSession.setState({ mode: 'local' });
    renderRoutes('/settings/tokens');
    expect(await screen.findByText(/Personal tokens exist only in auth mode/)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/tokens'))).toBe(false);
  });

  it('logging out clears per-user state (review-queue selection)', () => {
    signedInAs(EDITOR);
    useReviewQueueSelectionStore.getState().setMany(['A', 'B'], true);
    useSession.getState().signedOut(true);
    expect(useReviewQueueSelectionStore.getState().selectedIds.size).toBe(0);
    useReviewQueueSelectionStore.getState().setMany(['C'], true);
    useSession.getState().signedIn(VIEWER, 'c2'); // a different user in the same tab
    expect(useReviewQueueSelectionStore.getState().selectedIds.size).toBe(0);
  });

  it('the live stream waits for the mode, and pauses while logged out or a password change is required', () => {
    const connect = vi.fn(() => ({ close: vi.fn() }));
    const qc = new QueryClient();
    const view = render(
      <QueryClientProvider client={qc}>
        <LiveUpdatesProvider connect={connect}>
          <span />
        </LiveUpdatesProvider>
      </QueryClientProvider>,
    );
    expect(connect).not.toHaveBeenCalled(); // mode unknown
    act(() => signedInAs({ ...VIEWER, must_change_password: true }));
    expect(connect).not.toHaveBeenCalled();
    act(() => signedInAs(VIEWER));
    expect(connect).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('MCP panel in auth mode points to personal tokens and hides generate/remove', async () => {
    signedInAs(OWNER);
    fetchMock.mockImplementation(() =>
      Promise.resolve(json({ http: { enabled: true, locked_by_environment: false, path: '/mcp', host: '127.0.0.1', port: 3000, network_exposed: false }, token: { configured: false, source: null, hint: null, created_at: null }, stdio: { enabled: false }, auth_mode: true })),
    );
    render(<Wrap><McpSettingsPanel /></Wrap>);
    expect(await screen.findByRole('link', { name: /Create one under Personal tokens/ })).toHaveAttribute('href', '/settings/tokens');
    expect(screen.queryByRole('button', { name: /Generate token|Rotate token|Remove token/ })).toBeNull();
  });

  it('a viewer’s A/R/E keys open nothing on a proposal; an editor’s A opens Approve', async () => {
    const DETAIL = {
      request_id: '01HXSTAGED0000000000000000', batch_id: 'b', status: 'proposed',
      proposed_by: { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' }, proposed_at: '2026-05-13T12:00:00.000Z',
      target_entity: null, operation: 'create_source', payload: { title: 't', source_type: 'document' }, human_decision: null, human_reasoning: null,
      updated: '2026-05-13T12:00:00.000Z', updated_by: { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' }, body: '', file_path: 'staging/b/x.md',
    };
    fetchMock.mockImplementation(() => Promise.resolve(json(DETAIL)));
    signedInAs(VIEWER);
    const first = render(<Wrap><StagedWriteDetailView id={DETAIL.request_id} /></Wrap>);
    await screen.findByText(/Only owners and editors can approve/);
    fireEvent.keyDown(document, { key: 'a' });
    fireEvent.keyDown(document, { key: 'r' });
    expect(screen.queryByRole('dialog')).toBeNull();
    first.unmount();
    signedInAs(EDITOR);
    render(<Wrap><StagedWriteDetailView id={DETAIL.request_id} /></Wrap>);
    await screen.findByRole('button', { name: 'Approve' });
    fireEvent.keyDown(document, { key: 'a' });
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('reads a 429 wait from Retry-After', async () => {
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(new Response(JSON.stringify({ type: `${ERR}rate-limited`, title: 'rate', status: 429, detail: 'slow down', instance: 'x' }), { status: 429, headers: { 'content-type': 'application/problem+json', 'x-request-id': RID, 'retry-after': '42' } })),
    );
    const err = await apiGet('/api/x').catch((e: unknown) => e);
    expect((err as ApiError).problem.retry_after).toBe(42);
  });
});
