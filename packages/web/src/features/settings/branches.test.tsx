import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router';
import type { BranchList } from '../../api/branches';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  createBranch: vi.fn((name: string) => Promise.resolve({ data: { name }, request_id: 'x' })),
  discardBranch: vi.fn(() => Promise.resolve({ data: { discarded_tag: 'discarded/dev/x' }, request_id: 'x' })),
}));

import * as api from '../../api/branches';
import { BranchPanel } from './BranchPanel';
import { BranchBanner } from './BranchBanner';
import { BranchSwitcher } from '../../shell/BranchSwitcher';
import { useBranchStore } from '../../branch/branch-store';

/** Story 29.4 — the viewed branch: URL state, switcher, banner, Settings. */
const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const list = (ahead = 0): BranchList => ({
  branches: [
    { name: 'main', ahead: 0, behind: 0, open: true },
    { name: 'dev', ahead, behind: 0, open: false },
  ],
});

function Where() {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
}

/** Render at `url`; the store follows the URL as the router does in the app. */
function renderAt(ui: React.ReactNode, url = '/people') {
  useBranchStore.getState().setViewed(new URLSearchParams(url.split('?')[1] ?? '').get('branch') ?? 'main');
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

beforeEach(() => {
  vi.clearAllMocks();
  useBranchStore.getState().setViewed('main');
});

describe('branch switcher', () => {
  it('lists the branches; picking one opens the same page on it (no server call)', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list(2)));
    renderAt(<BranchSwitcher />, '/people?q=a');
    const button = await screen.findByTestId('branch-switcher');
    expect(button).toHaveTextContent('main');
    expect(button.className).not.toMatch(/is-off-main/);
    fireEvent.click(button);
    expect(screen.getByText('2 changes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /dev/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/people?q=a&branch=dev');
  });

  it('amber while viewing another branch; main removes the parameter', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list(1)));
    renderAt(<BranchSwitcher />, '/people?branch=dev');
    const button = await screen.findByTestId('branch-switcher');
    expect(button).toHaveTextContent('dev');
    expect(button.className).toMatch(/is-off-main/);
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitemradio', { name: /main/ }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/people$/);
  });

  it('settings link for creating and discarding branches', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    renderAt(<BranchSwitcher />);
    fireEvent.click(await screen.findByTestId('branch-switcher'));
    fireEvent.click(screen.getByRole('menuitem', { name: /New branch or discard/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/settings');
  });

  it('hidden when the list fails', async () => {
    mock(api.getBranches).mockRejectedValue(new Error('403'));
    renderAt(<BranchSwitcher />);
    await waitFor(() => expect(api.getBranches).toHaveBeenCalled());
    expect(screen.queryByTestId('branch-switcher')).toBeNull();
  });
});

describe('branch banner', () => {
  it('nothing on main', () => {
    renderAt(<BranchBanner />);
    expect(screen.queryByTestId('branch-banner')).toBeNull();
  });
  it('says which branch is viewed and goes back to main', () => {
    renderAt(<BranchBanner />, '/sources/S-1?branch=dev');
    expect(screen.getByTestId('branch-banner')).toHaveTextContent('Viewing branch dev. Changes here stay on this branch.');
    fireEvent.click(screen.getByRole('button', { name: 'Back to main' }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/sources\/S-1$/);
  });
});

describe('Settings → Branches', () => {
  it('creates a branch from main and opens it', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list()));
    renderAt(<BranchPanel />, '/settings');
    fireEvent.change(await screen.findByLabelText('New branch name'), { target: { value: 'test-letters' } });
    fireEvent.click(screen.getByRole('button', { name: 'New branch from main' }));
    await waitFor(() => expect(api.createBranch).toHaveBeenCalledWith('test-letters'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/settings?branch=test-letters'));
  });

  it('asks why before discarding a branch, then goes back to main', async () => {
    mock(api.getBranches).mockResolvedValue(ok(list(3)));
    renderAt(<BranchPanel />, '/settings?branch=dev');
    expect(await screen.findByText(/3 changes main doesn’t have/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('branch-discard'));
    fireEvent.click(screen.getByTestId('confirm-delete'));
    expect(await screen.findByText('Say why the branch is discarded.')).toBeInTheDocument();
    expect(api.discardBranch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('branch-discard-reason'), { target: { value: 'Test run' } });
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(api.discardBranch).toHaveBeenCalledWith('dev', 'Test run'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/settings$/));
  });

  it('hides itself when the list fails', async () => {
    mock(api.getBranches).mockRejectedValue(new Error('403'));
    const { container } = renderAt(<BranchPanel />);
    await waitFor(() => expect(api.getBranches).toHaveBeenCalled());
    expect(container.querySelector('[data-testid="branch-panel"]')).toBeNull();
  });
});
