import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { GitHubSyncPanel, syncStanding } from './GitHubSyncPanel';
import { syncOutcomeText, type DataSyncStatus } from '../../api/data-sync';
import { SyncPanel } from '../server/ServerForms';
import type { SyncStatus } from '../../api/server-setup';
import { whenQueriesSettle } from '../../test-utils/queries';

/** Story 32.8 — Settings → GitHub sync (local mode). */

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': '01J0000000000000000000000Q' } });
const base: DataSyncStatus = { mode: 'local', remote: 'origin/main', has_remote: true, branch: 'main', on_main: true, ahead: 2, behind: 5, checked_at: '2026-12-30T19:00:00Z', check_error: null, running: false, last_sync: null };

const renderPanel = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <GitHubSyncPanel />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
};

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
    const { container, client } = renderPanel();
    await whenQueriesSettle(client); // Story 35.15: the status answered (was: a 50 ms sleep)
    expect(container).toBeEmptyDOMElement();
  });

  it('Story 29.10: says how many branches and snapshots were sent, and warns when some were not', () => {
    const last = { at: '2027-01-01T10:00:00Z', outcome: 'up-to-date' as const, pulled: 0, pushed: false };
    expect(syncOutcomeText({ ...last, refs: { pushed: 3, deleted: 1, fetched: 1, kept: 0, failed: 0 } })).toEqual({
      severity: 'success',
      text: 'Already up to date with GitHub. Sent 3 branches and snapshots to GitHub. Got 1 snapshot from GitHub. Removed 1 closed branch from GitHub (their last state is kept on GitHub).',
    });
    expect(syncOutcomeText({ ...last, refs: { pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 2 } })).toEqual({
      severity: 'warning',
      text: 'Already up to date with GitHub. 2 branches and snapshots could not be sent; the next sync tries again.',
    });
    expect(syncOutcomeText({ ...last, refs: { pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 0 } }).text).toBe('Already up to date with GitHub.');
  });

  it('review 29.10: conflicts and kept branches are said; a conflict makes it a warning', () => {
    const last = { at: '2027-01-01T10:00:00Z', outcome: 'up-to-date' as const, pulled: 0, pushed: false };
    const r = syncOutcomeText({ ...last, refs: { pushed: 0, deleted: 0, fetched: 0, kept: 1, failed: 0, conflicted: 2 } });
    expect(r.severity).toBe('warning');
    expect(r.text).toContain('1 branch deleted here is still on GitHub');
    expect(r.text).toContain('2 branches and snapshots were not sent: GitHub has the same name with other history');
  });

  it('Story 29.10: Settings → Server warns when branches or snapshots could not be sent', () => {
    const st: SyncStatus = { state: 'ok', last_success_at: null, last_attempt_at: null, last_outcome: 'pushed', ahead: 0, behind: 0, last_error: null, conflict_since: null, next_run_at: null, refs_failed: 0, refs_retry_at: null };
    const { rerender } = render(<SyncPanel sync={st} onChanged={() => undefined} />);
    expect(screen.queryByTestId('sync-refs-failed')).toBeNull();
    rerender(<SyncPanel sync={{ ...st, refs_failed: 2, refs_retry_at: '2020-01-01T10:02:00Z' }} onChanged={() => undefined} />);
    expect(screen.getByTestId('sync-refs-failed')).toHaveTextContent('2 branches and snapshots could not be sent to GitHub');
    // Review 29.10: a retry time already past reads "with the next sync"; conflicts and kept branches get their own lines.
    expect(screen.getByTestId('sync-refs-failed')).toHaveTextContent('Trying again with the next sync');
    rerender(<SyncPanel sync={{ ...st, refs_conflicted: 1, refs_kept: 2 }} onChanged={() => undefined} />);
    expect(screen.queryByTestId('sync-refs-failed')).toBeNull();
    expect(screen.getByTestId('sync-refs-conflicted')).toHaveTextContent('1 branch or snapshot was not sent');
    expect(screen.getByTestId('sync-refs-kept')).toHaveTextContent('2 branches deleted here are still on GitHub');
    rerender(<SyncPanel sync={{ ...st, state: 'conflict' }} onChanged={() => undefined} />);
    expect(screen.getByRole('status')).toHaveTextContent('Branches and snapshots are not sent to GitHub either');
  });
});
