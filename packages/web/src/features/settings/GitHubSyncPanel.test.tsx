import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { GitHubSyncPanel, syncStanding } from './GitHubSyncPanel';
import type { DataSyncStatus } from '../../api/data-sync';

/** Story 32.8 — Settings → GitHub sync (local mode). */

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': '01J0000000000000000000000Q' } });
const base: DataSyncStatus = { mode: 'local', remote: 'origin/main', has_remote: true, branch: 'main', on_main: true, ahead: 2, behind: 5, checked_at: '2026-12-30T19:00:00Z', check_error: null, running: false, last_sync: null };

const renderPanel = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <GitHubSyncPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('GitHubSyncPanel (Story 32.8)', () => {
  it('says where this copy stands', () => {
    expect(syncStanding(base)).toBe('5 new changes on GitHub · 2 changes here not on GitHub yet.');
    expect(syncStanding({ ...base, ahead: 0, behind: 0 })).toBe('Up to date with GitHub.');
    expect(syncStanding({ ...base, on_main: false, branch: 'test' })).toContain('checkout is on “test”, not main');
    expect(syncStanding({ ...base, has_remote: false })).toBe('This copy has no GitHub remote.');
  });

  it('syncs and reports the outcome in words', async () => {
    globalThis.fetch = vi.fn((url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === 'POST'
          ? json({ ...base, ahead: 0, behind: 0, last_sync: { at: '2026-12-30T19:01:00Z', outcome: 'merged', pulled: 5, pushed: true } })
          : json(base),
      ),
    ) as unknown as typeof fetch;
    renderPanel();
    expect(await screen.findByTestId('github-sync-standing')).toHaveTextContent('5 new changes on GitHub');
    fireEvent.click(screen.getByRole('button', { name: 'Sync with GitHub' }));
    expect(await screen.findByTestId('github-sync-result')).toHaveTextContent('Got 5 changes from GitHub and combined them with this copy’s own, then sent everything to GitHub.');
    expect(screen.getByTestId('github-sync-standing')).toHaveTextContent('Up to date with GitHub.');
  });

  it('a conflict is explained, and off main the button is off', async () => {
    globalThis.fetch = vi.fn(() => Promise.resolve(json({ ...base, on_main: false, branch: 'test' }))) as unknown as typeof fetch;
    renderPanel();
    expect(await screen.findByTestId('github-sync-standing')).toHaveTextContent('Sync works on main only');
    expect(screen.getByRole('button', { name: 'Sync with GitHub' })).toBeDisabled();
  });

  it('hides itself in server mode (Settings → Server has the sync there)', async () => {
    globalThis.fetch = vi.fn(() => Promise.resolve(json({ ...base, mode: 'server' }))) as unknown as typeof fetch;
    const { container } = renderPanel();
    await new Promise((r) => setTimeout(r, 50));
    expect(container).toBeEmptyDOMElement();
  });
});
