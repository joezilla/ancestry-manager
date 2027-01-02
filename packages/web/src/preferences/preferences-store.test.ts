import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitFor } from '@testing-library/react';
import type { ServerPreferences } from '../api/preferences';
import { useSession } from '../auth/session-store';
import { useToastStore } from '../features/smart-groups/use-toast-store';
import { mockFetch, problem, reply } from '../test-utils/fetch';
import { COLOR_MODE_KEY, useColorMode } from '../theme/color-mode';
import { installPreferences, SAVE_FAILED, SHOW_MARKERS_KEY, usePreferences } from './preferences-store';

let uninstall: (() => void) | null = null;

beforeEach(() => {
  localStorage.clear();
  usePreferences.setState({ loaded: false, owner: null, showBranchMarkers: true });
  useColorMode.getState().adopt('light');
  localStorage.removeItem(COLOR_MODE_KEY);
  useSession.setState({ mode: 'unknown', user: null, loggedOut: false });
  useToastStore.setState({ message: null } as never);
});
afterEach(() => {
  uninstall?.();
  uninstall = null;
});

describe('preferences store', () => {
  it('reads the server’s preferences once the session is known; the server wins over this browser’s copies', async () => {
    localStorage.setItem(COLOR_MODE_KEY, 'light');
    const api = mockFetch({ 'GET /api/me/preferences': () => reply<{ preferences: ServerPreferences }>({ preferences: { color_mode: 'dark', show_branch_markers: false } }) });
    uninstall = installPreferences();
    expect(api.calls).toHaveLength(0); // mode not known yet
    useSession.setState({ mode: 'local' });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    expect(usePreferences.getState().showBranchMarkers).toBe(false);
    expect(useColorMode.getState().setting).toBe('dark');
    expect(localStorage.getItem(COLOR_MODE_KEY)).toBe('dark');
    expect(localStorage.getItem(SHOW_MARKERS_KEY)).toBe('0');
    // Nothing is sent back, and the same person isn't read again.
    useSession.setState({ mode: 'local' });
    expect(api.calls.map((c) => c.route)).toEqual(['GET /api/me/preferences']);
  });

  it('moves this browser’s dark-mode choice to the server once, when the server has none', async () => {
    localStorage.setItem(COLOR_MODE_KEY, 'dark');
    const api = mockFetch({
      'GET /api/me/preferences': () => reply<{ preferences: ServerPreferences }>({ preferences: {} }),
      'PATCH /api/me/preferences': ({ body }) => reply<{ preferences: ServerPreferences }>({ preferences: body as ServerPreferences }),
    });
    uninstall = installPreferences();
    useSession.setState({ mode: 'local' });
    await waitFor(() => expect(api.calls.map((c) => c.route)).toContain('PATCH /api/me/preferences'));
    expect(api.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ color_mode: 'dark' });
    expect(usePreferences.getState().showBranchMarkers).toBe(true); // the default
  });

  it('no browser choice: nothing is sent', async () => {
    const api = mockFetch({ 'GET /api/me/preferences': () => reply<{ preferences: ServerPreferences }>({ preferences: {} }) });
    uninstall = installPreferences();
    useSession.setState({ mode: 'local' });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    expect(api.calls.map((c) => c.route)).toEqual(['GET /api/me/preferences']);
  });

  it('a change shows at once and is saved; a refused save rolls back and says so', async () => {
    let fail = false;
    const api = mockFetch({
      'GET /api/me/preferences': () => reply<{ preferences: ServerPreferences }>({ preferences: {} }),
      'PATCH /api/me/preferences': ({ body }) => (fail ? problem(500, 'Server error') : reply<{ preferences: ServerPreferences }>({ preferences: body as ServerPreferences })),
    });
    uninstall = installPreferences();
    useSession.setState({ mode: 'local' });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    usePreferences.getState().setShowBranchMarkers(false);
    expect(usePreferences.getState().showBranchMarkers).toBe(false);
    await waitFor(() => expect(api.calls.filter((c) => c.method === 'PATCH')).toHaveLength(1));
    expect(api.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ show_branch_markers: false });

    fail = true;
    useColorMode.getState().set('dark');
    expect(useColorMode.getState().mode).toBe('dark');
    await waitFor(() => expect(useColorMode.getState().setting).toBe('light'));
    expect(useToastStore.getState().message).toBe(SAVE_FAILED);
    usePreferences.getState().setShowBranchMarkers(true);
    await waitFor(() => expect(usePreferences.getState().showBranchMarkers).toBe(false));
  });

  it('auth mode: read for the signed-in person, again for the next one; not while the password must change', async () => {
    const api = mockFetch({ 'GET /api/me/preferences': () => reply<{ preferences: ServerPreferences }>({ preferences: {} }) });
    uninstall = installPreferences();
    const user = { id: 'U-1', username: 'anna', display_name: 'Anna', role: 'editor', must_change_password: true } as never;
    useSession.setState({ mode: 'auth', user });
    await Promise.resolve();
    expect(api.calls).toHaveLength(0);
    useSession.setState({ mode: 'auth', user: { ...(user as object), must_change_password: false } as never });
    await waitFor(() => expect(api.calls).toHaveLength(1));
    useSession.setState({ mode: 'auth', user: { id: 'U-2', username: 'emil', display_name: 'Emil', role: 'viewer', must_change_password: false } as never });
    await waitFor(() => expect(api.calls).toHaveLength(2));
  });
});
