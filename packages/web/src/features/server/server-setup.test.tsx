import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { buildRouteTree } from '../../router';
import { rootlineTheme } from '../../theme/rootlineTheme';
import { setAuthHooks } from '../../api/auth-hooks';
import { installAuthHooks, setProbeDelaysForTests, useSession } from '../../auth/session-store';
import type { SessionUser } from '../../api/auth';
import type { ServerSetupState, SyncStatus } from '../../api/server-setup';

/** Story 28.6 — the first-run server setup and Settings → Server in the web app. */
const RID = '01HXSERVERSETUP0000000000A';
const OWNER: SessionUser = { id: 'U-O', username: 'olive', display_name: 'Olive Owner', role: 'owner', must_change_password: false };
const VIEWER: SessionUser = { ...OWNER, id: 'U-V', role: 'viewer' };

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': RID } });

function field(over: Record<string, unknown> = {}) {
  return { source: 'default', locked: false, env: 'X', ...over };
}
function setupState(over: Partial<ServerSetupState> = {}): ServerSetupState {
  return {
    server_mode: true,
    configured: false,
    phase: 'needs-config',
    fields: {
      data_repo_root: field({ value: '/data', source: 'env', locked: true, env: 'ANCESTRY_DATA_REPO_ROOT' }),
      git_identity_name: field({ env: 'ANCESTRY_GIT_NAME' }),
      git_identity_email: field({ env: 'ANCESTRY_GIT_EMAIL' }),
      push_interval_minutes: field({ value: 15, env: 'ANCESTRY_PUSH_INTERVAL_MINUTES' }),
      'blob_store.driver': field({ env: 'ANCESTRY_BLOB_DRIVER' }),
      'blob_store.dir': field({ env: 'ANCESTRY_BLOB_DIR' }),
      'blob_store.s3_endpoint': field({ env: 'ANCESTRY_S3_ENDPOINT' }),
      'blob_store.s3_bucket': field({ env: 'ANCESTRY_S3_BUCKET' }),
      'blob_store.s3_region': field({ env: 'ANCESTRY_S3_REGION' }),
      'blob_store.s3_access_key_id': field({ set: false, env: 'ANCESTRY_S3_ACCESS_KEY_ID' }),
      'blob_store.s3_secret_access_key': field({ set: false, env: 'ANCESTRY_S3_SECRET_ACCESS_KEY' }),
    } as ServerSetupState['fields'],
    deploy_key: null,
    repo: { dir: '/data', is_checkout: false, remote_url: null, choice: null },
    lan_urls: ['http://192.168.1.20:3000'],
    sync: null,
    ...over,
  };
}

let routes: Record<string, (init?: RequestInit) => Response>;
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  routes = {};
  fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const key = `${(init?.method ?? 'GET').toUpperCase()} ${new URL(url, 'http://x').pathname}`;
    const handler = routes[key];
    return Promise.resolve(handler ? handler(init) : json({}));
  });
  vi.stubGlobal('fetch', fetchMock);
  installAuthHooks();
  setProbeDelaysForTests([0, 0, 0]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAuthHooks(null);
});

function renderAt(path: string, user: SessionUser = OWNER) {
  useSession.setState({ mode: 'auth', user, csrfToken: 'csrf', setupRequired: false, loggedOut: false, loggedOutByUser: false });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(buildRouteTree(), { initialEntries: [path] });
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return router;
}

describe('first-run server setup', () => {
  it('a signed-in owner is sent to the wizard while the server needs setup', async () => {
    routes['GET /api/health'] = () => json({ ok: true, version: 'x', status: 'setup-required', server_mode: true, blob_store: { configured: false } });
    routes['GET /api/server/setup'] = () => json(setupState());
    const router = renderAt('/tree');
    await waitFor(() => expect(router.state.location.pathname).toBe('/setup/server'));
    expect(await screen.findByRole('heading', { name: 'Set up the server' })).toBeTruthy();
    expect(screen.getByText('Step 3 of 6')).toBeTruthy();
  });

  it('a viewer sees that the owner is still setting up', async () => {
    routes['GET /api/server/setup'] = () => json(setupState());
    renderAt('/setup/server', VIEWER);
    expect(await screen.findByRole('heading', { name: 'The server is being set up' })).toBeTruthy();
  });

  it('clone needs a deploy key and a passing access test before Continue', async () => {
    let state = setupState();
    routes['GET /api/server/setup'] = () => json(state);
    routes['POST /api/server/deploy-key'] = () => {
      state = setupState({ deploy_key: { public_key: 'ssh-ed25519 AAAAEXAMPLE ancestry-manager@box', fingerprint: 'SHA256:abc' } });
      return json(state.deploy_key);
    };
    routes['POST /api/server/test/git'] = () => json({ read: true, write: false, empty: false, has_main: true, error: 'the deploy key can read but not write' });
    renderAt('/setup/server');
    fireEvent.change(await screen.findByLabelText(/GitHub repository/), { target: { value: 'git@github.com:me/tree.git' } });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Create SSH key' }));
    expect(await screen.findByLabelText('SSH public key')).toHaveTextContent('ssh-ed25519 AAAAEXAMPLE');
    expect(screen.getByText(/Allow write access/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Test access' }));
    expect(await screen.findByText(/can read but not write/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    routes['POST /api/server/test/git'] = () => json({ read: true, write: true, empty: false, has_main: true });
    fireEvent.click(screen.getByRole('button', { name: 'Test access' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
  });

  it('binaries: saved secrets are never shown, locked fields name their source', async () => {
    const state = setupState();
    state.fields['blob_store.driver'] = field({ value: 's3', source: 'app' }) as never;
    state.fields['blob_store.s3_secret_access_key'] = field({ set: true, source: 'app', env: 'ANCESTRY_S3_SECRET_ACCESS_KEY' }) as never;
    state.fields['blob_store.s3_endpoint'] = field({ value: 'https://r2.example', source: 'app' }) as never;
    state.repo.choice = { mode: 'empty' };
    routes['GET /api/server/setup'] = () => json(state);
    routes['PUT /api/server/settings'] = () => json({ ok: true });
    renderAt('/setup/server');
    fireEvent.click(await screen.findByRole('radio', { name: /Start an empty archive/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByLabelText('Secret access key')).toHaveValue('Saved');
    expect(screen.getByRole('button', { name: 'Replace' })).toBeTruthy();
  });

  it('shows progress while finishing, then offers to open the archive', async () => {
    routes['GET /api/server/setup'] = () => json(setupState({ phase: 'finishing', progress: { step: 'repo', message: 'Receiving objects', done: 50, total: 200 } }));
    renderAt('/setup/server');
    expect(await screen.findByText('Receiving objects (25%)')).toBeTruthy();
  });

  it('when ready, offers to open the archive with a full page load', async () => {
    routes['GET /api/server/setup'] = () => json(setupState({ configured: true, phase: 'ready' }));
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    renderAt('/setup/server');
    expect(await screen.findByText('Your archive is ready.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open the archive' }));
    expect(assign).toHaveBeenCalledWith('/tree');
  });

  it('basics: prefilled name, both fields required, then on to Finish', async () => {
    const state = setupState();
    state.repo.choice = { mode: 'empty' };
    routes['GET /api/server/setup'] = () => json(state);
    const saved: unknown[] = [];
    routes['PUT /api/server/settings'] = (init) => {
      saved.push(JSON.parse(String(init?.body ?? '{}')));
      return json({ ok: true });
    };
    renderAt('/setup/server');
    fireEvent.click(await screen.findByRole('radio', { name: /Start an empty archive/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save and continue' })); // binaries: none
    const name = await screen.findByLabelText(/Commit name/);
    expect(name).toHaveValue('Olive Owner');
    const next = screen.getByRole('button', { name: 'Save and continue' });
    expect(next).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Commit email/), { target: { value: 'server@example.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Ready to finish:')).toBeTruthy();
    expect(saved).toContainEqual({ basics: { git_identity_name: 'Olive Owner', git_identity_email: 'server@example.invalid', push_interval_minutes: 15 } });
  });

  it('a failed finish says what went wrong and stays in the wizard', async () => {
    routes['GET /api/server/setup'] = () => json(setupState({ phase: 'failed', error: 'the clone failed: permission denied' }));
    renderAt('/setup/server');
    expect(await screen.findByRole('alert')).toHaveTextContent('the clone failed: permission denied');
  });
});

describe('Settings → Server', () => {
  it('shows the sync panel; Resume after a conflict', async () => {
    const sync: SyncStatus = { state: 'conflict', last_success_at: null, last_attempt_at: null, last_outcome: 'conflict', ahead: 2, behind: 1, last_error: 'GitHub has changes that conflict', conflict_since: '2026-12-26T00:00:00Z', next_run_at: null };
    routes['GET /api/health'] = () => json({ ok: true, version: 'x', status: 'ready', server_mode: true, blob_store: { configured: false } });
    routes['GET /api/server/setup'] = () => json(setupState({ configured: true, phase: 'ready', sync, repo: { dir: '/data', is_checkout: true, remote_url: 'git@github.com:me/tree.git', choice: null } }));
    routes['GET /api/server/sync'] = () => json(sync);
    const resume = vi.fn(() => json(sync, 202));
    routes['POST /api/server/sync/resume'] = resume;
    renderAt('/settings/server');
    // The page loads on demand (Story 35.14): a longer wait on a loaded machine.
    expect(await screen.findByRole('heading', { name: 'Server' }, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByText(/2 commit\(s\) to push/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(resume).toHaveBeenCalled());
    // The shell banner tells the owner on every page.
    expect(await screen.findByText(/Pushing to GitHub is paused/)).toBeTruthy();
  });
});
