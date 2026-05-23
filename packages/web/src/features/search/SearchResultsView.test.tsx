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

  // Story 14.6 — toggle + two-section layout + URL persistence
  it('Story 14.6: toggle off (default) — attachment section hidden, fetch URL omits include_attachments', async () => {
    fetchSpy.mockResolvedValue(jsonResponse({ hits: [] }));
    renderAt('/search?q=otto');
    await waitFor(() => {
      expect(screen.getByTestId('include-attachments-toggle')).toBeDefined();
    });
    // Toggle starts unchecked.
    const toggleInput = screen
      .getByTestId('include-attachments-toggle')
      .querySelector('input') as HTMLInputElement;
    expect(toggleInput.checked).toBe(false);
    // No attachment-results section when off.
    expect(screen.queryByTestId('attachment-results-section')).toBeNull();
    // Fetch URL should NOT include include_attachments=true.
    const calledUrls = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(calledUrls.some((u) => u.includes('include_attachments=true'))).toBe(false);
  });

  it("Story 14.6: ?include_attachments=true URL — toggle starts ON, attachment section renders, fetch URL carries flag", async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({
        hits: [],
        attachmentHits: [
          {
            attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A',
            page_number: 1,
            snippet: '<mark>match</mark>',
            rank: -1,
            sha256_of_content: 'a'.repeat(64),
            attachment_kind: 'doc',
            attachment_filename: 'register.pdf',
            parents: [
              {
                entity_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA01',
                entity_type: 'source',
                display_name: 'Register',
                role: 'primary_scan',
              },
            ],
          },
        ],
      }),
    );
    renderAt('/search?q=match&include_attachments=true');
    await waitFor(() => {
      expect(screen.getByTestId('attachment-results-section')).toBeInTheDocument();
    });
    // Toggle starts checked because URL has the flag.
    const toggleInput = screen
      .getByTestId('include-attachments-toggle')
      .querySelector('input') as HTMLInputElement;
    expect(toggleInput.checked).toBe(true);
    // Fetch URL carries include_attachments=true.
    const calledUrls = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(calledUrls.some((u) => u.includes('include_attachments=true'))).toBe(true);
    // Attachment result row renders.
    expect(screen.getByTestId('attachment-search-result')).toBeInTheDocument();
  });
});
