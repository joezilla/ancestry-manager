/**
 * Story 27.7 — auth UI: mode detection, the client's CSRF and auth-error
 * hooks, login / setup / password screens, the gate, the account menu,
 * users and tokens screens, and role-aware controls.
 */
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { buildRouteTree } from '../router';
import { otletTheme } from '../theme/otletTheme';
import { apiGet, apiPost } from '../api/client';
import { fetchSession, type SessionUser } from '../api/auth';
import { setAuthHooks } from '../api/auth-hooks';
import { installAuthHooks, initials, setProbeDelaysForTests, useSession } from './session-store';
import { safeNext } from './safe-next';
import { canRole } from './use-can';
import { UsersTable } from '../features/account/UsersPage';
import { TokensPage, grantableScopes } from '../features/account/TokensPage';
import { StagedWriteDetailView } from '../features/review-queue/StagedWriteDetailView';

const RID = '01HXAUTHUI0TEST00000000000';
const ERR = 'https://ancestry-manager.dev/errors/';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': RID, ...headers } });
}
function problem(status: number, type: string, detail: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ type: `${ERR}${type}`, title: type, status, detail, instance: `request:${RID}` }), {
    status,
    headers: { 'content-type': 'application/problem+json', 'x-request-id': RID, ...headers },
  });
}

const OWNER: SessionUser = { id: 'U-OWNER', username: 'olive', display_name: 'Olive Owner', role: 'owner', must_change_password: false };
const EDITOR: SessionUser = { ...OWNER, id: 'U-ED', username: 'eddie', display_name: 'Eddie Editor', role: 'editor' };
const VIEWER: SessionUser = { ...OWNER, id: 'U-VI', username: 'vera', display_name: 'Vera Viewer', role: 'viewer' };

function setSession(partial: Partial<ReturnType<typeof useSession.getState>>) {
  useSession.setState({ mode: 'auth', user: null, csrfToken: null, setupRequired: false, loggedOut: false, loggedOutByUser: false, ...partial });
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.localStorage.clear();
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
      <ThemeProvider theme={otletTheme}>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return { router, qc };
}

function Wrap({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={otletTheme}>
        <MemoryRouter>{children}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('mode detection and helpers', () => {
  it('404 or a body without mode:auth → local; an auth body → auth', async () => {
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(404, 'not-found', 'no route')));
    expect((await fetchSession()).mode).toBe('local');
    fetchMock.mockImplementationOnce(() => Promise.resolve(json({})));
    expect((await fetchSession()).mode).toBe('local');
    fetchMock.mockImplementationOnce(() => Promise.resolve(json({ mode: 'auth', setup_required: false, user: OWNER, csrf_token: 'c1' })));
    expect(await fetchSession()).toEqual({ mode: 'auth', setup_required: false, user: OWNER, csrf_token: 'c1' });
  });

  it('a network error or 5xx is retried, then shown as unreachable — never treated as local; Retry recovers', async () => {
    setProbeDelaysForTests([0, 0, 0]);
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    await useSession.getState().load();
    expect(fetchMock).toHaveBeenCalledTimes(4); // first try + 3 retries
    expect(useSession.getState().mode).toBe('unreachable');
    fetchMock.mockReset();
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(500, 'internal', 'boom'))).mockImplementation(() => Promise.resolve(json({ mode: 'auth', setup_required: false, user: OWNER, csrf_token: 'c' })));
    useSession.setState({ mode: 'unknown' });
    await useSession.getState().load();
    expect(useSession.getState().mode).toBe('auth'); // a 5xx is retried, not read as local
  });

  it('the gate shows a neutral loading state while the mode is unknown, and Retry when unreachable', async () => {
    setProbeDelaysForTests([0, 0, 0]);
    useSession.setState({ mode: 'unknown' });
    renderRoutes('/people');
    expect(screen.getByRole('status', { name: 'Loading' })).toBeTruthy();
    expect(document.querySelector('header.sh-top')).toBeNull(); // no shell, no owner controls flash
    act(() => useSession.setState({ mode: 'unreachable' }));
    expect(await screen.findByRole('heading', { name: 'Can’t reach the server' })).toBeTruthy();
    fetchMock.mockImplementation(() => Promise.resolve(json({})));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(useSession.getState().mode).toBe('local'));
  });

  it('safeNext accepts only app paths', () => {
    expect(safeNext('/people/P-1?x=1')).toBe('/people/P-1?x=1');
    for (const bad of ['//evil.test', 'https://evil.test', '/\\evil', '/javascript:alert(1)', null, '', 'people', '/login', '/setup', '/\t/evil.test', '/\n/evil.test', '/%0a', '/login?x=1'])
      expect(safeNext(bad as string | null)).toBe(bad === '/%0a' ? '/%0a' : '/tree');
    expect(safeNext('/people/P-1?tab=facts#notes')).toBe('/people/P-1?tab=facts#notes');
  });

  it('initials and role capabilities', () => {
    expect(initials('Ada Lovelace')).toBe('AL');
    expect(initials('Cher')).toBe('CH');
    expect(canRole('viewer', 'auth', 'write')).toBe(false);
    expect(canRole('viewer', 'auth', 'review')).toBe(true);
    expect(canRole('editor', 'auth', 'maintenance')).toBe(false);
    expect(canRole(undefined, 'local', 'users')).toBe(true);
    expect(grantableScopes('viewer')).toEqual(['read']);
    expect(grantableScopes('editor')).toEqual(['read', 'write', 'approve']);
  });
});

describe('API client hooks', () => {
  it('writes carry X-CSRF-Token; reads don’t; local mode adds nothing', async () => {
    await apiPost('/api/x', {});
    expect((fetchMock.mock.calls[0]![1] as RequestInit).headers).not.toHaveProperty('x-csrf-token');
    setSession({ user: OWNER, csrfToken: 'tok-1' });
    await apiPost('/api/x', {});
    expect((fetchMock.mock.calls[1]![1] as RequestInit).headers).toMatchObject({ 'x-csrf-token': 'tok-1' });
    await apiGet('/api/y');
    expect((fetchMock.mock.calls[2]![1] as RequestInit).headers).not.toHaveProperty('x-csrf-token');
  });

  it('a stale CSRF token refreshes the session and retries once', async () => {
    setSession({ user: OWNER, csrfToken: 'old' });
    fetchMock
      .mockImplementationOnce(() => Promise.resolve(problem(403, 'csrf', 'stale')))
      .mockImplementationOnce(() => Promise.resolve(json({ mode: 'auth', setup_required: false, user: OWNER, csrf_token: 'new' })))
      .mockImplementationOnce(() => Promise.resolve(json({ ok: true })));
    const r = await apiPost<object, { ok: boolean }>('/api/x', {});
    expect(r.data).toEqual({ ok: true });
    expect((fetchMock.mock.calls[2]![1] as RequestInit).headers).toMatchObject({ 'x-csrf-token': 'new' });
  });

  it('401 → logged out; 503 setup-required → setup; 403 password-change-required → must change', async () => {
    setSession({ user: OWNER, csrfToken: 'c' });
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(401, 'unauthenticated', 'Log in to continue.')));
    await expect(apiGet('/api/stats')).rejects.toBeTruthy();
    expect(useSession.getState().loggedOut).toBe(true);
    setSession({ user: OWNER });
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(403, 'password-change-required', 'Change it')));
    await expect(apiGet('/api/stats')).rejects.toBeTruthy();
    expect(useSession.getState().user?.must_change_password).toBe(true);
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(503, 'setup-required', 'setup')));
    await expect(apiGet('/api/stats')).rejects.toBeTruthy();
    expect(useSession.getState().setupRequired).toBe(true);
  });

  it('a 401 while the mode was thought local switches to auth mode (server turned auth on)', async () => {
    useSession.setState({ mode: 'local' });
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(401, 'unauthenticated', 'Log in to continue.')));
    await expect(apiGet('/api/stats')).rejects.toBeTruthy();
    expect(useSession.getState()).toMatchObject({ mode: 'auth', loggedOut: true });
  });
});

describe('screens and gate', () => {
  it('the gate sends a logged-out browser to /login, keeping the page to return to', async () => {
    setSession({ user: null, loggedOut: true });
    const { router } = renderRoutes('/people?x=1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/people?x=1')}`);
    expect(await screen.findByRole('heading', { name: 'Log in' }, { timeout: 10_000 })).toBeTruthy();
  });

  it('login: wrong password shows the server message; success returns to next', async () => {
    setSession({ user: null, loggedOut: true });
    const { router } = renderRoutes('/login?next=%2Fpeople');
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(401, 'unauthenticated', 'Username or password is wrong.')));
    fireEvent.change(screen.getByLabelText(/Username/), { target: { value: 'olive' } });
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'wrong wrong wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Username or password is wrong.');
    expect((screen.getByLabelText(/Password/) as HTMLInputElement).value).toBe(''); // cleared
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(url === '/api/auth/login' ? json({ user: { ...OWNER, email: null, commit_email: 'o@x', status: 'active', locked: false, last_login_at: null, created_at: '', updated_at: '' }, csrf_token: 'c9', must_change_password: false }) : json({ rows: [], total: 0 })),
    );
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'right pass phrase 1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/people'));
    expect(useSession.getState()).toMatchObject({ user: { username: 'olive' }, csrfToken: 'c9', loggedOut: false });
  });

  it('login: 429 shows the wait; a temporary password goes to the password screen', async () => {
    setSession({ user: null, loggedOut: true });
    const { router } = renderRoutes('/login');
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(429, 'rate-limited', 'Too many attempts; try again in 600 s.', { 'retry-after': '600' })));
    fireEvent.change(screen.getByLabelText(/Username/), { target: { value: 'olive' } });
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'whatever whatever' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 600 s.'); // from Retry-After
    fetchMock.mockImplementationOnce(() => Promise.resolve(json({ user: { ...VIEWER, must_change_password: true }, csrf_token: 'c', must_change_password: true })));
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'temporary pass 12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/account/password'));
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/tree')}`);
    // The password page is lazy-loaded: the URL changes before it renders (slow on CI runners).
    expect(await screen.findByRole('heading', { name: 'Choose a new password' }, { timeout: 10_000 })).toBeTruthy();
  });

  it('setup: the repeat must match; 409 sends you to login', async () => {
    setSession({ setupRequired: true });
    const { router } = renderRoutes('/tree');
    await waitFor(() => expect(router.state.location.pathname).toBe('/setup'));
    expect(screen.getByText(/printed in the server’s terminal/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Setup code/), { target: { value: 'ABCD-EF12' } });
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'olive' } });
    fireEvent.change(screen.getByLabelText(/Display name/), { target: { value: 'Olive' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a long pass phrase' } });
    fireEvent.change(screen.getByLabelText(/Repeat password/), { target: { value: 'different phrase' } });
    expect(screen.getByRole('button', { name: /Create owner/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Repeat password/), { target: { value: 'a long pass phrase' } });
    fetchMock.mockImplementationOnce(() => Promise.resolve(problem(409, 'conflict', 'setup is already done; log in instead')));
    fireEvent.click(screen.getByRole('button', { name: /Create owner/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });

  it('local mode: /login and /setup go to the tree', async () => {
    useSession.setState({ mode: 'local' });
    const { router } = renderRoutes('/login');
    await waitFor(() => expect(router.state.location.pathname).toBe('/tree'));
  });
});

describe('account menu and role-filtered pages', () => {
  async function openMenu(user: SessionUser) {
    setSession({ user, csrfToken: 'c' });
    fetchMock.mockImplementation((url: string) => Promise.resolve(url.startsWith('/api/list_staged_writes') ? json({ rows: [], total: 0 }) : json({ rows: [], total: 0 })));
    renderRoutes('/people');
    fireEvent.click(await screen.findByRole('button', { name: `Account: ${user.display_name}, ${user.role}` }));
    return (await screen.findAllByRole('menuitem')).map((m) => m.textContent ?? '');
  }

  it('owner: account group, users page, everything else', async () => {
    const items = (await openMenu(OWNER)).join('|');
    for (const t of ['Personal tokens', 'Change password', 'Log out', 'Log out everywhere', 'Export GEDCOM', 'Storage maintenance', 'Settings', 'Users and activity']) expect(items).toContain(t);
    // Otlet 2.0 (Story 32.2): Inbox has its header button, not a menu entry (one menu per destination).
    expect(items).not.toContain('Inbox');
    expect(screen.getByRole('button', { name: 'Inbox', hidden: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Account: Olive Owner/, hidden: true })).toHaveTextContent('OO'); // the open menu hides the header from a11y queries
  });

  it('viewer: no inbox, export, maintenance, settings or users; no upload chip or inbox button', async () => {
    const items = (await openMenu(VIEWER)).join('|');
    for (const t of ['Inbox', 'Export GEDCOM', 'Storage maintenance', 'Users and activity']) expect(items).not.toContain(t);
    expect(items).toContain('Settings'); // review 2-1: Settings is for everyone (its MCP panel is owner-only)
    expect(screen.getByRole('button', { name: /^Review queue/, hidden: true })).toBeTruthy(); // the bell, for every role
    expect(items).toContain('Personal tokens');
    expect(screen.queryByRole('button', { name: 'Inbox' })).toBeNull();
  });

  it('log out goes to plain /login (no next=), unlike an expired session', async () => {
    setSession({ user: EDITOR, csrfToken: 'c' });
    fetchMock.mockImplementation(() => Promise.resolve(json({ rows: [], total: 0 })));
    const { router } = renderRoutes('/settings/tokens');
    fireEvent.click(await screen.findByRole('button', { name: /Account: Eddie Editor/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^logoutLog out$|^Log out$/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe('');
    expect(fetchMock.mock.calls.some(([u, i]) => u === '/api/auth/logout' && (i as RequestInit | undefined)?.method === 'POST')).toBe(true);
  });

  it('log out everywhere asks first', async () => {
    await openMenu(EDITOR);
    fireEvent.click(screen.getByRole('menuitem', { name: /Log out everywhere/ }));
    expect(await screen.findByRole('dialog', { name: 'Log out everywhere?' })).toBeTruthy();
  });

  it('write-only pages show “no access” to a viewer', async () => {
    setSession({ user: VIEWER, csrfToken: 'c' });
    fetchMock.mockImplementation(() => Promise.resolve(json({ rows: [], total: 0 })));
    renderRoutes('/inbox');
    expect(await screen.findByText(/You don’t have access to the inbox/)).toBeTruthy();
  });
});

describe('users and tokens screens', () => {
  it('add user shows the temporary password once; last-owner refusal is explained', async () => {
    setSession({ user: OWNER, csrfToken: 'c' });
    const base = { email: null, commit_email: 'o@x', role: 'owner', status: 'active', must_change_password: false, locked: false, last_login_at: null, created_at: '', updated_at: '' };
    const users = [
      { ...base, id: 'U-OWNER', username: 'olive', display_name: 'Olive Owner' },
      { ...base, id: 'U-OTHER', username: 'otto', display_name: 'Otto Other' },
    ];
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/users' && (!init?.method || init.method === 'GET')) return Promise.resolve(json({ users }));
      if (url === '/api/users' && init?.method === 'POST') return Promise.resolve(json({ user: { ...users[0], id: 'U-NEW', username: 'newbie', display_name: 'New Bie', role: 'viewer' }, temporary_password: 'TempPass23456789' }, 201));
      if (url.startsWith('/api/users/U-OTHER') && init?.method === 'PATCH') return Promise.resolve(problem(409, 'last-owner', 'there must always be at least one active owner'));
      return Promise.resolve(json({}));
    });
    render(<Wrap><UsersTable /></Wrap>);
    expect(await screen.findByText('Olive Owner')).toBeTruthy();
    // Review 3-1: your own row offers only "Change password"; the other row has the actions.
    const mine = screen.getByText('Olive Owner').closest('tr')!;
    expect(within(mine).queryByRole('button', { name: 'Disable' })).toBeNull();
    expect(within(mine).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(within(mine).getByRole('link', { name: 'Change password' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
    const dlg = await screen.findByRole('dialog', { name: 'Add user' });
    fireEvent.change(within(dlg).getByLabelText(/Username/), { target: { value: 'newbie' } });
    fireEvent.change(within(dlg).getByLabelText(/Display name/), { target: { value: 'New Bie' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Add' }));
    const secret = await screen.findByRole('dialog', { name: /New Bie can log in/ });
    expect((within(secret).getByLabelText('Temporary password') as HTMLInputElement).value).toBe('TempPass23456789');
    fireEvent.click(within(secret).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByDisplayValue('TempPass23456789')).toBeNull());
    const other = screen.getByText('Otto Other').closest('tr')!;
    fireEvent.click(await within(other).findByRole('button', { name: 'Disable' })); // after the dialog's close transition
    expect(await screen.findByRole('alert')).toHaveTextContent('There must always be at least one active owner.');
  });

  it('tokens: a viewer can grant read only and can’t choose “never”; the new token shows once and is cleared', async () => {
    setSession({ user: VIEWER, csrfToken: 'c' });
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/tokens' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        expect(body).toMatchObject({ scopes: ['read'], expires_days: 90, current_password: 'my pass phrase 1' });
        return Promise.resolve(json({ token: 'amt_SECRETsecretSECRETsecretSECRETsecretSECRE', record: {} }, 201));
      }
      return Promise.resolve(json({ tokens: [] }));
    });
    render(<Wrap><TokensPage /></Wrap>);
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    const dlg = await screen.findByRole('dialog', { name: 'Create token' });
    expect(within(dlg).queryByLabelText(/Write/)).toBeNull();
    expect(within(dlg).queryByLabelText(/Approve/)).toBeNull();
    fireEvent.mouseDown(within(dlg).getByRole('combobox', { name: /Expires/ }));
    expect(screen.queryByRole('option', { name: 'never' })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.change(within(dlg).getByLabelText(/^Name/), { target: { value: 'my agent' } });
    fireEvent.change(within(dlg).getByLabelText(/Your password/), { target: { value: 'my pass phrase 1' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Create' }));
    const shown = await screen.findByRole('dialog', { name: 'Your new token' });
    expect((within(shown).getByLabelText('Token') as HTMLInputElement).value).toMatch(/^amt_SECRET/);
    fireEvent.click(within(shown).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByDisplayValue(/amt_SECRET/)).toBeNull());
    expect(window.localStorage.length).toBe(0);
  });

  it('35.2: the tokens screen says approve is the switch and marks each write-only token once', async () => {
    setSession({ user: OWNER, csrfToken: 'c' });
    const tok = (id: string, name: string, scopes: string[], extra: Record<string, unknown> = {}) => ({ id, name, hint: 'abcd', scopes, effective_scopes: scopes, created_at: '2026-12-30T10:00:00.000Z', last_used_at: null, expires_at: null, revoked_at: null, source: 'user', ...extra });
    fetchMock.mockImplementation(() =>
      Promise.resolve(json({ tokens: [
        tok('TK-1', 'Writer agent', ['read', 'write']),
        tok('TK-2', 'Trusted agent', ['read', 'write', 'approve']),
        tok('TK-3', 'Reader', ['read']),
        tok('TK-4', 'Old writer', ['read', 'write'], { revoked_at: '2026-12-31T10:00:00.000Z' }),
        tok('TK-5', 'Narrowed', ['read', 'write', 'approve'], { effective_scopes: ['read', 'write'] }),
      ] })),
    );
    render(<Wrap><TokensPage /></Wrap>);
    expect(screen.getByText(/Tokens that can approve may also change main directly\./)).toBeTruthy();
    const row = async (name: string) => (await screen.findByText(name)).closest('tr')!;
    expect(within(await row('Writer agent')).getAllByText('Writes go to review')).toHaveLength(1);
    expect(within(await row('Narrowed')).getAllByText('Writes go to review')).toHaveLength(1);
    expect(within(await row('Trusted agent')).queryByText('Writes go to review')).toBeNull();
    expect(within(await row('Reader')).queryByText('Writes go to review')).toBeNull();
    expect(within(await row('Old writer')).queryByText('Writes go to review')).toBeNull();
    // Review 35.2 — the reason opens on keyboard focus too (ui-rules 4.5), not on hover only
    const chip = within(await row('Writer agent')).getByText('Writes go to review').closest('[tabindex]') as HTMLElement;
    expect(chip.getAttribute('tabindex')).toBe('0');
    act(() => chip.focus());
    expect(await screen.findByRole('tooltip')).toHaveProperty('textContent', expect.stringMatching(/can’t approve, so its changes to main wait in the review queue/));
    expect(screen.getByLabelText('Tokens').closest('.MuiTableContainer-root')).toBeTruthy();
  });

  it('tokens: any signed-in user sees the plugin install lines and this address, never a token', async () => {
    setSession({ user: VIEWER, csrfToken: 'c' });
    fetchMock.mockImplementation(() => Promise.resolve(json({ tokens: [] })));
    render(<Wrap><TokensPage /></Wrap>);
    const plugin = within(screen.getByRole('region', { name: 'Use a token with the Claude Code plugin' }));
    expect(plugin.getByTestId('plugin-line-marketplace').textContent).toContain('/plugin marketplace add joezilla/otlet');
    expect(plugin.getByTestId('plugin-line-install').textContent).toContain('/plugin install otlet@otlet');
    expect(plugin.getByTestId('plugin-server-address').textContent).toContain(window.location.origin);
    expect(plugin.getByTestId('plugin-token-hint').textContent).toMatch(/the read scope \(your role can read only\)/);
    expect(plugin.queryByText(/amt_/)).toBeNull();
    // The block reads nothing from the server: only the token list was fetched.
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('/api/tokens'))).toBe(true);
  });

  it('tokens: an editor is told read and write for the plugin, approve optional', async () => {
    setSession({ user: EDITOR, csrfToken: 'c' });
    fetchMock.mockImplementation(() => Promise.resolve(json({ tokens: [] })));
    render(<Wrap><TokensPage /></Wrap>);
    const hint = within(screen.getByRole('region', { name: 'Use a token with the Claude Code plugin' })).getByTestId('plugin-token-hint');
    expect(hint.textContent).toMatch(/read and write scopes \(add approve only if/);
  });

  it('tokens: an owner may choose “never”', async () => {
    setSession({ user: OWNER, csrfToken: 'c' });
    fetchMock.mockImplementation(() => Promise.resolve(json({ tokens: [] })));
    render(<Wrap><TokensPage /></Wrap>);
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    const dlg = await screen.findByRole('dialog', { name: 'Create token' });
    expect(within(dlg).getByLabelText(/Approve/)).toBeTruthy();
    fireEvent.mouseDown(within(dlg).getByRole('combobox', { name: /Expires/ }));
    expect(await screen.findByRole('option', { name: 'never' })).toBeTruthy();
  });
});

describe('role-aware controls', () => {
  const STAGED_ID = '01HXSTAGED0000000000000000';
  const DETAIL = {
    request_id: STAGED_ID,
    batch_id: 'b',
    status: 'proposed',
    proposed_by: { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' },
    proposed_at: '2026-05-13T12:00:00.000Z',
    target_entity: null,
    operation: 'create_source',
    payload: { title: 't', source_type: 'document' },
    human_decision: null,
    human_reasoning: null,
    updated: '2026-05-13T12:00:00.000Z',
    updated_by: { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' },
    body: '',
    file_path: 'staging/b/x.md',
  };
  it.each([
    [VIEWER, false],
    [EDITOR, true],
  ])('a proposal’s approve/reject controls: %s → %s', async (user, visible) => {
    setSession({ user, csrfToken: 'c' });
    fetchMock.mockImplementation(() => Promise.resolve(json(DETAIL)));
    await act(async () => {
      render(<Wrap><StagedWriteDetailView id={STAGED_ID} /></Wrap>);
    });
    await screen.findByText(/create_source|t/);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve' }) !== null).toBe(visible));
    expect(screen.queryByRole('button', { name: 'Reject' }) !== null).toBe(visible);
    if (!visible) expect(screen.getByText(/Only owners and editors can approve/)).toBeTruthy();
  });
});
