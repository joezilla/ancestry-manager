import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type { BranchStatus } from '../../api/branches';

vi.mock('../../api/branches', async (orig) => ({
  ...(await orig<object>()),
  getBranches: vi.fn(),
  switchBranch: vi.fn(() => Promise.resolve({ data: { current: 'dev', branches: [] }, request_id: 'x' })),
  resetBranchToMain: vi.fn(() => Promise.resolve({ data: { current: 'dev', branches: [], discarded_ref: 'refs/discarded/dev/x' }, request_id: 'x' })),
}));
vi.mock('../../api/health', () => ({ getHealth: vi.fn() }));

import * as api from '../../api/branches';
import * as health from '../../api/health';
import { BranchPanel } from './BranchPanel';
import { BranchBadge, BranchBanner } from './BranchBanner';

const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });
const status = (current: string, ahead = 0): BranchStatus => ({
  current,
  branches: [
    { name: 'main', ahead: 0, behind: 0 },
    { name: 'dev', ahead, behind: 0 },
  ],
});

function renderIt(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

describe('Settings → Working branch', () => {
  it('switches the branch from the list', async () => {
    mock(api.getBranches).mockResolvedValue(ok(status('main', 2)));
    renderIt(<BranchPanel />);
    fireEvent.mouseDown(await screen.findByLabelText('Branch in use'));
    fireEvent.click(await screen.findByRole('option', { name: 'dev (2 changes)' }));
    await waitFor(() => expect(api.switchBranch).toHaveBeenCalledWith('dev'));
    expect(screen.queryByTestId('branch-discard')).toBeNull(); // nothing to discard on main
  });

  it('creates a branch from main', async () => {
    mock(api.getBranches).mockResolvedValue(ok(status('main')));
    renderIt(<BranchPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'New branch from main' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'test-letters' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create and switch' }));
    await waitFor(() => expect(api.switchBranch).toHaveBeenCalledWith('test-letters', true));
  });

  it('asks before discarding the changes on a branch', async () => {
    mock(api.getBranches).mockResolvedValue(ok(status('dev', 3)));
    renderIt(<BranchPanel />);
    expect(await screen.findByText(/has 3 changes that main doesn’t have/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('branch-discard'));
    expect(screen.getByText(/its 3 changes disappear from the app/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(api.resetBranchToMain).toHaveBeenCalledWith('dev'));
  });

  it('hides itself on the Docker server (the route answers 409)', async () => {
    mock(api.getBranches).mockRejectedValue(new Error('409'));
    const { container } = renderIt(<BranchPanel />);
    await waitFor(() => expect(api.getBranches).toHaveBeenCalled());
    expect(container.querySelector('[data-testid="branch-panel"]')).toBeNull();
  });
});

describe('branch banner and badge', () => {
  it('show only while not on main', async () => {
    mock(health.getHealth).mockResolvedValue(ok({ ok: true, version: 't', branch: 'dev', blob_store: { configured: false } }));
    renderIt(
      <>
        <BranchBanner />
        <BranchBadge />
      </>,
    );
    expect(await screen.findByTestId('branch-banner')).toHaveTextContent('Working on branch dev');
    expect(screen.getByTestId('branch-badge')).toHaveTextContent('dev');
  });

  it('nothing on main', async () => {
    mock(health.getHealth).mockResolvedValue(ok({ ok: true, version: 't', branch: 'main', blob_store: { configured: false } }));
    renderIt(<BranchBanner />);
    await waitFor(() => expect(health.getHealth).toHaveBeenCalled());
    expect(screen.queryByTestId('branch-banner')).toBeNull();
  });
});
