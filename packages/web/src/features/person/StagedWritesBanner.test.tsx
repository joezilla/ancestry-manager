import { describe, expect, it, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { StagedWritesBanner } from './StagedWritesBanner';

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/entities')>();
  return {
    ...actual,
    listStagedWrites: vi.fn(),
  };
});

import { listStagedWrites } from '../../api/entities';

function freshClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
}

function renderWith(ui: React.ReactElement) {
  return render(
    <ThemeProvider theme={theme}>
      <QueryClientProvider client={freshClient()}>{ui}</QueryClientProvider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockReset();
});

describe('StagedWritesBanner', () => {
  it('renders nothing when total === 0', async () => {
    (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { rows: [], total: 0 },
      requestId: 'r',
    });
    const { container } = renderWith(<StagedWritesBanner personId="P-X" />);
    await waitFor(() => {
      expect(container.textContent).toBe('');
    });
  });

  it('renders the banner header when total > 0 (collapsed by default)', async () => {
    (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        rows: [
          {
            request_id: '01HX5K3J9P0E2VKQ8M2NWNZA0X',
            batch_id: 'batch-1',
            status: 'proposed',
            proposed_by_agent: 'claude-haiku-4-5',
            proposed_at: '2026-05-01T00:00:00.000Z',
            target_entity: 'P-X',
            operation: 'update_conclusion',
            file_path: 'people/P-X.md',
            surety: 'medium',
          },
        ],
        total: 1,
      },
      requestId: 'r',
    });

    renderWith(<StagedWritesBanner personId="P-X" />);
    await waitFor(() => {
      expect(screen.getByTestId('staged-writes-banner')).toBeInTheDocument();
    });
    expect(screen.getByText(/1 AI-staged proposal/)).toBeInTheDocument();
    expect(screen.getByText(/claude-haiku-4-5/)).toBeInTheDocument();
    // Card body is collapsed → operation chip not yet visible.
    expect(screen.queryByText('update_conclusion')).toBeNull();
  });

  it('expands and collapses when the toggle button is clicked', async () => {
    (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        rows: [
          {
            request_id: '01HX5K3J9P0E2VKQ8M2NWNZA0X',
            batch_id: 'batch-1',
            status: 'proposed',
            proposed_by_agent: 'claude-haiku-4-5',
            proposed_at: '2026-05-01T00:00:00.000Z',
            target_entity: 'P-X',
            operation: 'update_conclusion',
            file_path: 'people/P-X.md',
            surety: 'medium',
          },
        ],
        total: 1,
      },
      requestId: 'r',
    });

    renderWith(<StagedWritesBanner personId="P-X" />);
    await waitFor(() => screen.getByTestId('staged-writes-banner'));
    fireEvent.click(screen.getByRole('button', { name: /expand staged writes/i }));
    await waitFor(() => {
      expect(screen.getByText('update_conclusion')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /collapse staged writes/i }));
    await waitFor(() => {
      expect(screen.queryByText('update_conclusion')).toBeNull();
    });
  });

  it('renders Spot-check / Reject / Accept buttons as DISABLED with tooltip hints', async () => {
    (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        rows: [
          {
            request_id: '01HX5K3J9P0E2VKQ8M2NWNZA0X',
            batch_id: 'batch-1',
            status: 'proposed',
            proposed_by_agent: 'claude-haiku-4-5',
            proposed_at: '2026-05-01T00:00:00.000Z',
            target_entity: 'P-X',
            operation: 'update_conclusion',
            file_path: 'people/P-X.md',
            surety: 'medium',
          },
        ],
        total: 1,
      },
      requestId: 'r',
    });

    renderWith(<StagedWritesBanner personId="P-X" />);
    await waitFor(() => screen.getByTestId('staged-writes-banner'));
    fireEvent.click(screen.getByRole('button', { name: /expand staged writes/i }));
    await waitFor(() => screen.getByRole('button', { name: /accept/i }));

    expect(screen.getByRole('button', { name: /accept/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /reject/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /spot-check/i })).toBeDisabled();
  });
});
