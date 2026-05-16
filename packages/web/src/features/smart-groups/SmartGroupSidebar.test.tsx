import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { SmartGroupSidebar } from './SmartGroupSidebar';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73TESTREQUEST00000000AA',
    },
  });
}

function renderSidebar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ThemeProvider theme={theme}>
          <SmartGroupSidebar />
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SmartGroupSidebar (Story 8.2 AC19)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the "Saved Groups" section header', () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderSidebar();
    expect(screen.getByText(/Saved Groups/i)).toBeDefined();
  });

  it('renders the empty-state copy when no groups exist', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderSidebar();
    await waitFor(() => {
      expect(screen.getByText(/No saved groups yet/)).toBeDefined();
    });
  });

  it('renders one NavLink per saved group', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [
          {
            id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
            name: 'Cologne Reppots',
            query: { text: 'Reppot AND Cologne' },
            created: '2026-05-15T00:00:00.000Z',
            updated: '2026-05-15T00:00:00.000Z',
          },
          {
            id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0Y',
            name: 'Living Reppots',
            query: { text: 'Reppot' },
            created: '2026-05-15T00:00:00.000Z',
            updated: '2026-05-15T00:00:00.000Z',
          },
        ],
        total: 2,
      }),
    );
    renderSidebar();
    await waitFor(() => {
      expect(screen.getByText('Cologne Reppots')).toBeDefined();
      expect(screen.getByText('Living Reppots')).toBeDefined();
    });
  });
});
