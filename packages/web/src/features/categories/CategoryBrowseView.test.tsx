import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { CategoryBrowseView } from './CategoryBrowseView';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73CATBROWSE000000000AA',
    },
  });
}

function renderAt(initialPath: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialPath]}>
        <ThemeProvider theme={theme}>
          <Routes>
            <Route path="/categories/:tag" element={<CategoryBrowseView />} />
          </Routes>
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('CategoryBrowseView (Story 8.3 AC5)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('decodes the URL tag and shows the label as a heading', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderAt(`/categories/${encodeURIComponent('category:family/reppot')}`);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'family/reppot', level: 1 })).toBeDefined();
    });
  });

  it('renders breadcrumb segments for nested categories', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderAt(`/categories/${encodeURIComponent('category:family/reppot')}`);
    await waitFor(() => {
      // Breadcrumb shows "Categories", "family", "reppot"
      expect(screen.getByText('Categories')).toBeDefined();
      expect(screen.getByText('family')).toBeDefined();
      expect(screen.getByText('reppot')).toBeDefined();
    });
  });

  it('renders empty-state when zero entities match', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderAt(`/categories/${encodeURIComponent('category:foo')}`);
    await waitFor(() => {
      expect(screen.getByText(/No entities in this Category yet/)).toBeDefined();
    });
  });

  it('groups results by entity type', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [
          {
            id: 'P-01HX73PERSONA0000000000AAA',
            type: 'person',
            display_name: 'Otto Reppot',
            visibility: 'private',
            created: '2026-05-15T00:00:00.000Z',
            updated: '2026-05-15T00:00:00.000Z',
            tags: ['category:family/reppot'],
          },
          {
            id: 'S-01HX73SOURCE00000000000AAA',
            type: 'source',
            display_name: 'Birth Certificate',
            visibility: 'private',
            created: '2026-05-15T00:00:00.000Z',
            updated: '2026-05-15T00:00:00.000Z',
            tags: ['category:family/reppot'],
          },
        ],
        total: 2,
      }),
    );
    renderAt(`/categories/${encodeURIComponent('category:family')}`);
    await waitFor(() => {
      expect(screen.getByText(/People \(1\)/)).toBeDefined();
      expect(screen.getByText(/Sources \(1\)/)).toBeDefined();
    });
  });
});
