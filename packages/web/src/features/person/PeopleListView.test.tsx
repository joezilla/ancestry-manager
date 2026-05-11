import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { PeopleListView } from './PeopleListView';
import { newRequestId } from '../../api/types';

// Story 2.3 patch P2: rows are real <RouterLink> elements now, so the click
// path doesn't go through useNavigate. We assert on the rendered `<a href>`.

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function renderInRouterAndQuery(initialEntry: string = '/people') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const router = createMemoryRouter(
    [
      { path: '/people', element: <PeopleListView /> },
      { path: '/people/:id', element: <div>Detail page for :id</div> },
    ],
    { initialEntries: [initialEntry] },
  );
  return render(<RouterProvider router={router} />, { wrapper: Wrapper });
}

describe('PeopleListView', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders 3 rows + the page heading + the pagination summary', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [
            { id: 'P-01HXALPHA000000000000000AA', display_name: 'Alpha, Anna' },
            { id: 'P-01HXBETA00000000000000000B', display_name: 'Beta, Bob' },
            { id: 'P-01HXGAMMA00000000000000C0', display_name: 'Gamma, Carol' },
          ],
          total: 3,
        },
        { 'x-request-id': newRequestId() },
      ),
    );

    renderInRouterAndQuery();
    expect(await screen.findByText('Alpha, Anna')).toBeInTheDocument();
    expect(screen.getByText('Beta, Bob')).toBeInTheDocument();
    expect(screen.getByText('Gamma, Carol')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'People' })).toBeInTheDocument();
    expect(screen.getByText(/Showing 1–3 of 3 people/)).toBeInTheDocument();
  });

  it('renders display_name as a real <RouterLink> pointing at /people/:id (keyboard-accessible)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [{ id: 'P-01HXALPHA000000000000000AA', display_name: 'Alpha, Anna' }],
          total: 1,
        },
        { 'x-request-id': newRequestId() },
      ),
    );

    renderInRouterAndQuery();
    const link = await screen.findByRole('link', { name: 'Alpha, Anna' });
    expect(link.getAttribute('href')).toBe('/people/P-01HXALPHA000000000000000AA');
  });

  it('renders an empty-state message when the archive has 0 people', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    renderInRouterAndQuery();
    expect(await screen.findByText('No people in the archive yet.')).toBeInTheDocument();
  });

  it('reads the page from URL search params (offset advances accordingly)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { rows: [{ id: 'P-01HXY000000000000000000ZZ', display_name: 'Y' }], total: 200 },
        { 'x-request-id': newRequestId() },
      ),
    );
    renderInRouterAndQuery('/people?page=3');
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('offset=100'); // (3-1) * 50
  });

  it('renders an error Alert when the query fails with a Problem-Details', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/internal',
          title: 'Internal server error',
          status: 500,
          detail: 'database unavailable',
          instance: `request:${newRequestId()}`,
        }),
        {
          status: 500,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': newRequestId(),
          },
        },
      ),
    );
    renderInRouterAndQuery();
    expect(await screen.findByText('Internal server error')).toBeInTheDocument();
  });
});
