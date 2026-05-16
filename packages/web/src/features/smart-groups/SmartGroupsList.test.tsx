import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { SmartGroupsList } from './SmartGroupsList';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73TESTREQUEST00000000AA',
    },
  });
}

function renderList() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ThemeProvider theme={theme}>
          <SmartGroupsList />
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SmartGroupsList (Story 8.2 AC15)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the page heading', () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderList();
    expect(screen.getByRole('heading', { name: /smart groups/i, level: 1 })).toBeDefined();
  });

  it('renders empty-state copy when no groups exist', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderList();
    await waitFor(() => {
      expect(screen.getByText(/No Smart Groups yet/)).toBeDefined();
    });
  });

  it('renders one card per group with name and query chip', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [
          {
            id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
            name: 'Cologne Reppots',
            description: 'Born in Cologne',
            query: { text: 'Reppot AND Cologne' },
            created: '2026-05-15T00:00:00.000Z',
            updated: '2026-05-15T12:34:56.000Z',
          },
        ],
        total: 1,
      }),
    );
    renderList();
    await waitFor(() => {
      expect(screen.getByText('Cologne Reppots')).toBeDefined();
      expect(screen.getByText('Born in Cologne')).toBeDefined();
      expect(screen.getByText('Reppot AND Cologne')).toBeDefined();
      expect(screen.getByText(/updated 2026-05-15/)).toBeDefined();
    });
  });
});
