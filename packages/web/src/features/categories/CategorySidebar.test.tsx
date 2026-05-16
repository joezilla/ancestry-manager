import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { CategorySidebar } from './CategorySidebar';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73CATSIDEBAR00000000AA',
    },
  });
}

function renderSidebar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ThemeProvider theme={theme}>
          <CategorySidebar />
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('CategorySidebar (Story 8.3 AC6)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the "Categories" overline label', () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderSidebar();
    expect(screen.getByText(/Categories/i)).toBeDefined();
  });

  it('renders empty-state copy when no categories exist', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderSidebar();
    await waitFor(() => {
      expect(screen.getByText(/No categories yet/)).toBeDefined();
    });
  });

  it('aggregates top-level categories with summed counts', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [
          { tag: 'category:family/reppot', label: 'family/reppot', count: 3 },
          { tag: 'category:family/mueller', label: 'family/mueller', count: 2 },
          { tag: 'category:war-veteran', label: 'war-veteran', count: 1 },
        ],
        total: 3,
      }),
    );
    renderSidebar();
    await waitFor(() => {
      expect(screen.getByText('family (5)')).toBeDefined();
      expect(screen.getByText('war-veteran (1)')).toBeDefined();
    });
  });

  it('shows an error message when the fetch fails', async () => {
    fetchSpy.mockRejectedValueOnce(new Error('network down'));
    renderSidebar();
    await waitFor(() => {
      expect(screen.getByText(/Couldn.t load categories/)).toBeDefined();
    });
  });
});
