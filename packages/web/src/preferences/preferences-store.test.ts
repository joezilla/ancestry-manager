import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitFor } from '@testing-library/react';
import type { ServerPreferences } from '../api/preferences';
import { useSession } from '../auth/session-store';
import { useToastStore } from '../features/smart-groups/use-toast-store';
import { mockFetch, problem, reply } from '../test-utils/fetch';
import { COLOR_MODE_KEY, useColorMode } from '../theme/color-mode';
import { installPreferences, SAVE_FAILED, SERVER_BACKED_KEY, SHOW_MARKERS_KEY, usePreferences } from './preferences-store';

let uninstall: (() => void) | null = null;

/** A promise the test settles by hand (a slow server). */
function later<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
const prefs = (p: ServerPreferences) => reply<{ preferences: ServerPreferences }>({ preferences: p });
const anna = { id: 'U-1', username: 'anna', display_name: 'Anna Reppot', role: 'editor', must_change_password: false } as never;
const emil = { id: 'U-2', username: 'emil', display_name: 'Emil Brandt', role: 'editor', must_change_password: false } as never;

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
    // Back to what the server holds (nothing stored: the default).
    await waitFor(() => expect(useColorMode.getState().setting).toBe('system'));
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

  it('one save per setting at a time: a refused save of one setting rolls back even while another setting saves', async () => {
    const markers = later<Response>();
    const api = mockFetch({
      'GET /api/me/preferences': () => prefs({}),
      'PATCH /api/me/preferences': ({ body }) => ('show_branch_markers' in (body as object) ? markers.promise : prefs(body as ServerPreferences)),
    });
    uninstall = installPreferences();
    useSession.setState({ mode: 'local' });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    usePreferences.getState().setShowBranchMarkers(false);
    useColorMode.getState().set('dark');
    await waitFor(() => expect(api.callsTo('PATCH /api/me/preferences')).toHaveLength(2));
    markers.resolve(problem(500, 'Server error'));
    await waitFor(() => expect(usePreferences.getState().showBranchMarkers).toBe(true));
    expect(localStorage.getItem(SHOW_MARKERS_KEY)).toBe('1');
    expect(useColorMode.getState().setting).toBe('dark');
    expect(useToastStore.getState().message).toBe(SAVE_FAILED);
  });

  it('changes to one setting are sent in order, and only the latest of those made while a save runs', async () => {
    const first = later<Response>();
    let n = 0;
    const api = mockFetch({
      'GET /api/me/preferences': () => prefs({}),
      'PATCH /api/me/preferences': ({ body }) => (++n === 1 ? first.promise : prefs(body as ServerPreferences)),
    });
    uninstall = installPreferences();
    useSession.setState({ mode: 'local' });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    usePreferences.getState().setShowBranchMarkers(false);
    usePreferences.getState().setShowBranchMarkers(true);
    usePreferences.getState().setShowBranchMarkers(false);
    await Promise.resolve();
    expect(api.callsTo('PATCH /api/me/preferences')).toHaveLength(1);
    first.resolve(problem(500, 'Server error')); // a newer choice is waiting: no rollback
    await waitFor(() => expect(api.callsTo('PATCH /api/me/preferences')).toHaveLength(2));
    expect(api.callsTo('PATCH /api/me/preferences').map((c) => c.body)).toEqual([{ show_branch_markers: false }, { show_branch_markers: false }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(usePreferences.getState().showBranchMarkers).toBe(false);
    expect(useToastStore.getState().message).toBeNull();
  });

  it('a change made while the preferences are being read wins over the read’s answer', async () => {
    const read = later<Response | ReturnType<typeof prefs>>();
    const api = mockFetch({
      'GET /api/me/preferences': () => read.promise,
      'PATCH /api/me/preferences': ({ body }) => prefs(body as ServerPreferences),
    });
    uninstall = installPreferences();
    useSession.setState({ mode: 'local' });
    await waitFor(() => expect(api.callsTo('GET /api/me/preferences')).toHaveLength(1));
    usePreferences.getState().setShowBranchMarkers(false);
    useColorMode.getState().set('dark');
    read.resolve(prefs({ show_branch_markers: true, color_mode: 'light' }));
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    expect(usePreferences.getState().showBranchMarkers).toBe(false);
    expect(useColorMode.getState().setting).toBe('dark');
    expect(api.callsTo('PATCH /api/me/preferences').map((c) => c.body)).toEqual([{ show_branch_markers: false }, { color_mode: 'dark' }]);
  });

  it('a change made before the session is known is saved once it names a person', async () => {
    const api = mockFetch({
      'GET /api/me/preferences': () => prefs({ show_branch_markers: true }),
      'PATCH /api/me/preferences': ({ body }) => prefs(body as ServerPreferences),
    });
    uninstall = installPreferences();
    usePreferences.getState().setShowBranchMarkers(false);
    expect(api.calls).toHaveLength(0);
    useSession.setState({ mode: 'local' });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    expect(usePreferences.getState().showBranchMarkers).toBe(false);
    expect(api.callsTo('PATCH /api/me/preferences').map((c) => c.body)).toEqual([{ show_branch_markers: false }]);
  });

  it('nobody signed in (login, password to change): a change stays in this browser, nothing is sent and no message shows', async () => {
    const api = mockFetch({});
    uninstall = installPreferences();
    useSession.setState({ mode: 'auth', user: null, loggedOut: true });
    useColorMode.getState().set('dark');
    usePreferences.getState().setShowBranchMarkers(false);
    useSession.setState({ mode: 'auth', user: { ...(anna as object), must_change_password: true } as never, loggedOut: false });
    useColorMode.getState().set('light');
    await new Promise((r) => setTimeout(r, 0));
    expect(api.calls).toHaveLength(0);
    expect(useColorMode.getState().setting).toBe('light');
    expect(usePreferences.getState().showBranchMarkers).toBe(false);
    expect(useToastStore.getState().message).toBeNull();
  });

  it('a save still running when the person changes is dropped: no rollback or message for the next person', async () => {
    const slow = later<Response>();
    const api = mockFetch({
      'GET /api/me/preferences': () => prefs({ color_mode: 'light' }),
      'PATCH /api/me/preferences': () => slow.promise,
    });
    uninstall = installPreferences();
    useSession.setState({ mode: 'auth', user: anna });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    useColorMode.getState().set('dark');
    await waitFor(() => expect(api.callsTo('PATCH /api/me/preferences')).toHaveLength(1));
    const signal = (api.fetch.mock.calls.at(-1)![1] as RequestInit).signal!;
    useSession.setState({ mode: 'auth', user: null, loggedOut: true });
    expect(signal.aborted).toBe(true);
    useSession.setState({ mode: 'auth', user: emil, loggedOut: false });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    slow.resolve(problem(500, 'Server error'));
    await new Promise((r) => setTimeout(r, 0));
    expect(useColorMode.getState().setting).toBe('light');
    expect(useToastStore.getState().message).toBeNull();
    expect(api.callsTo('PATCH /api/me/preferences')).toHaveLength(1);
  });

  it('signing out clears the last person’s values; their choice is never sent as the next person’s', async () => {
    const api = mockFetch({
      'GET /api/me/preferences': () => prefs({}),
      'PATCH /api/me/preferences': ({ body }) => prefs(body as ServerPreferences),
    });
    api.on({ 'GET /api/me/preferences': () => prefs({ color_mode: 'dark', show_branch_markers: false }) });
    uninstall = installPreferences();
    useSession.setState({ mode: 'auth', user: anna });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    expect(localStorage.getItem(COLOR_MODE_KEY)).toBe('dark');
    expect(localStorage.getItem(SERVER_BACKED_KEY)).toBe('1');

    useSession.setState({ mode: 'auth', user: null, loggedOut: true });
    expect(useColorMode.getState().setting).toBe('system');
    expect(usePreferences.getState().showBranchMarkers).toBe(true);
    expect(localStorage.getItem(COLOR_MODE_KEY)).toBeNull();
    expect(localStorage.getItem(SHOW_MARKERS_KEY)).toBeNull();

    // Even a choice left in this browser (e.g. made on the login screen) stays out of Emil's record.
    localStorage.setItem(COLOR_MODE_KEY, 'dark');
    api.on({ 'GET /api/me/preferences': () => prefs({}) });
    useSession.setState({ mode: 'auth', user: emil, loggedOut: false });
    await waitFor(() => expect(usePreferences.getState().loaded).toBe(true));
    expect(api.callsTo('PATCH /api/me/preferences')).toHaveLength(0);
    expect(useColorMode.getState().setting).toBe('system');
  });
});
