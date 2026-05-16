import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { CategoriesIndexView } from './CategoriesIndexView';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73CATEGINDEX00000000AA',
    },
  });
}

function renderView() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ThemeProvider theme={theme}>
          <CategoriesIndexView />
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('CategoriesIndexView (Story 8.3 AC4)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the empty-state copy when no categories exist', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderView();
    await waitFor(() => {
      expect(screen.getByText(/No categories yet/)).toBeDefined();
    });
  });

  it('renders a card per category with label + count', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [
          { tag: 'category:family/reppot', label: 'family/reppot', count: 3 },
          { tag: 'category:war-veteran', label: 'war-veteran', count: 1 },
        ],
        total: 2,
      }),
    );
    renderView();
    await waitFor(() => {
      expect(screen.getByText('family/reppot')).toBeDefined();
      expect(screen.getByText('war-veteran')).toBeDefined();
      expect(screen.getByText('3 entities')).toBeDefined();
      expect(screen.getByText('1 entity')).toBeDefined();
    });
  });

  it('renders the "Categories" h1 heading even when loading', () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderView();
    expect(screen.getByRole('heading', { name: /Categories/i, level: 1 })).toBeDefined();
  });
});
