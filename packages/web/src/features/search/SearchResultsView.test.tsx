import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { SearchResultsView } from './SearchResultsView';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73TESTSEARCH00000000AA',
    },
  });
}

function renderAt(path: string, children: ReactNode = <SearchResultsView />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <ThemeProvider theme={theme}>{children}</ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SearchResultsView (Story 8.1 AC14)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('empty query: renders the prompt copy', () => {
    renderAt('/search');
    expect(screen.getByText(/Type a term in the search bar/)).toBeDefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('non-empty query with hits: renders one row per hit', async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({
        hits: [
          {
            id: 'P-01HX73PERSONA0000000000AAA',
            type: 'person',
            displayName: 'Otto Reppot',
            snippet: 'Otto <mark>Reppot</mark> was born',
            rank: -1,
          },
        ],
      }),
    );
    renderAt('/search?q=otto');
    await waitFor(() => {
      expect(screen.getByText('Otto Reppot')).toBeDefined();
    });
    expect(screen.getByText(/Search results for/)).toBeDefined();
  });

  it('non-empty query with zero hits: renders the no-matches copy', async () => {
    fetchSpy.mockResolvedValue(jsonResponse({ hits: [] }));
    renderAt('/search?q=zzzzz');
    await waitFor(() => {
      expect(screen.getByText(/No matches for/)).toBeDefined();
    });
  });
});
