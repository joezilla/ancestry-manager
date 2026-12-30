/**
 * Story 27.7 — local mode (auth off) must look exactly as before: the header
 * markup and the account menu's items are compared with fixtures taken from
 * the shell BEFORE the auth UI was added. Regenerate only on purpose:
 * UPDATE_LOCAL_HEADER_FIXTURE=1 pnpm exec vitest run <this file>.
 *
 * Regenerated on purpose for Rootline 2.0 Story 32.2 (2026-12-30): branch
 * switcher instead of the tree stub, no Share button, menu button and the
 * trimmed user menu (docs/ui/ui-rules.md §1).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { buildRouteTree } from '../router';
import { rootlineTheme } from '../theme/rootlineTheme';
import { useSession } from '../auth/session-store';

const here = path.dirname(fileURLToPath(import.meta.url));
const HEADER_FIXTURE = path.join(here, '__fixtures__', 'local-mode-header.html');
const MENU_FIXTURE = path.join(here, '__fixtures__', 'local-mode-menu.json');
const UPDATE = process.env.UPDATE_LOCAL_HEADER_FIXTURE === '1';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': '01HXSHELL0TEST000000000000' } });
}

beforeEach(() => {
  window.localStorage.clear();
  globalThis.fetch = vi.fn().mockImplementation((url: string) => {
    // Local mode: the server has no auth routes.
    if (url === '/api/auth/session') {
      return Promise.resolve(new Response(JSON.stringify({ type: 'x/not-found', title: 'Not found', status: 404, detail: 'no route', instance: 'request:x' }), { status: 404, headers: { 'content-type': 'application/problem+json', 'x-request-id': '01HXSHELL0TEST000000000000' } }));
    }
    if (url.startsWith('/api/list_staged_writes')) return Promise.resolve(json({ rows: [], total: 3 }));
    if (url.startsWith('/api/query')) return Promise.resolve(json({ rows: [], total: 0 }));
    if (url.startsWith('/api/blob_queue')) return Promise.resolve(json({ queued: [] }));
    return Promise.resolve(json({}));
  });
});
afterEach(() => vi.restoreAllMocks());

function renderAt(p: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(buildRouteTree(), { initialEntries: [p] });
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

/** Strip MUI's generated ids (they depend on render order, not on the design). */
const normalise = (html: string) => html.replace(/(id|aria-controls|aria-labelledby|aria-describedby)="[^"]*:r[0-9a-z]+:[^"]*"/g, '$1="…"').replace(/ :r[0-9a-z]+:/g, '');

describe('local mode looks exactly as before (Story 27.7)', () => {
  it('header markup and account menu items match the pre-27.7 fixtures', async () => {
    // Run the real session probe: the 404 above must put the app in local mode.
    useSession.setState({ mode: 'unknown', user: null, csrfToken: null, setupRequired: false, loggedOut: false, loggedOutByUser: false });
    await useSession.getState().load();
    expect(useSession.getState().mode).toBe('local');
    renderAt('/people');
    await waitFor(() => expect(screen.getByRole('button', { name: /Review queue \(3 waiting\)/ })).toBeTruthy());
    const header = document.querySelector('header.sh-top');
    expect(header).not.toBeNull();
    const html = normalise(header!.outerHTML);
    fireEvent.click(screen.getByRole('button', { name: 'Account and more pages' }));
    const items = (await screen.findAllByRole('menuitem')).map((m) => m.textContent?.trim());
    const subheads = Array.from(document.querySelectorAll('.sh-menu-h')).map((h) => h.textContent?.trim());
    const menu = { subheads, items };
    if (UPDATE) {
      writeFileSync(HEADER_FIXTURE, html);
      writeFileSync(MENU_FIXTURE, JSON.stringify(menu, null, 2) + '\n');
    }
    // A missing fixture is a failure, never a fresh snapshot of new code.
    expect(existsSync(HEADER_FIXTURE) && existsSync(MENU_FIXTURE)).toBe(true);
    expect(html).toBe(readFileSync(HEADER_FIXTURE, 'utf8'));
    expect(menu).toEqual(JSON.parse(readFileSync(MENU_FIXTURE, 'utf8')));
  });
});
