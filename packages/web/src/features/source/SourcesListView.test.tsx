import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { SourcesListView } from './SourcesListView';
import { newRequestId } from '../../api/types';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function renderInRouterAndQuery(initialEntry: string = '/sources') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const router = createMemoryRouter(
    [
      { path: '/sources', element: <SourcesListView /> },
      { path: '/sources/:id', element: <div>Detail page for :id</div> },
    ],
    { initialEntries: [initialEntry] },
  );
  return render(<RouterProvider router={router} />, { wrapper: Wrapper });
}

describe('SourcesListView', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders 3 rows with title links + the page heading + summary', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [
            {
              id: 'S-01HXSOURCE00000000000000AA',
              type: 'source',
              display_name: '1900 US Census, Cologne',
              created: '2026-05-01T00:00:00.000Z',
              source_type: 'census',
              tags: [],
            },
            {
              id: 'S-01HXSOURCE0000000000000B0B',
              type: 'source',
              display_name: 'Otto baptism record',
              created: '2026-04-15T00:00:00.000Z',
              source_type: 'baptismal_record',
              tags: [],
            },
            {
              id: 'S-01HXSOURCE0000000000000C00',
              type: 'source',
              display_name: '', // empty title → falls back to "Untitled"
              created: '2026-03-01T00:00:00.000Z',
              source_type: null,
              tags: [],
            },
          ],
          total: 3,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    renderInRouterAndQuery();
    // Wait for an actual row to land — the h2 renders even during loading.
    expect(await screen.findByText('1900 US Census, Cologne')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sources' })).toBeInTheDocument();
    expect(screen.getByText('Otto baptism record')).toBeInTheDocument();
    expect(screen.getByText('Untitled')).toBeInTheDocument();
    expect(screen.getByText(/Showing 1–3 of 3 sources/)).toBeInTheDocument();
  });

  it('renders the real source_type and tag chips from the row (Story 3.1 D2)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [
            {
              id: 'S-01HXSOURCE00000000000000AA',
              type: 'source',
              display_name: '1900 US Census, Cologne',
              created: '2026-05-01T00:00:00.000Z',
              source_type: 'census',
              tags: ['1900', 'cologne'],
            },
          ],
          total: 1,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    renderInRouterAndQuery();
    await screen.findByText('1900 US Census, Cologne');
    // The type chip carries the real source_type, not a literal "source".
    expect(screen.getByText('census')).toBeInTheDocument();
    // Both tags appear as chips.
    expect(screen.getByText('1900')).toBeInTheDocument();
    expect(screen.getByText('cologne')).toBeInTheDocument();
  });

  it('falls back to "source" chip when source_type is null (legacy data)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [
            {
              id: 'S-01HXSOURCE0000000000000ZZZ',
              type: 'source',
              display_name: 'Legacy capture',
              created: '2026-04-01T00:00:00.000Z',
              source_type: null,
              tags: [],
            },
          ],
          total: 1,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    renderInRouterAndQuery();
    await screen.findByText('Legacy capture');
    expect(screen.getByText('source')).toBeInTheDocument();
  });

  it('renders title as a RouterLink to /sources/:id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [
            {
              id: 'S-01HXSOURCE00000000000000AA',
              type: 'source',
              display_name: 'Letter, 1923',
              created: '2026-05-01T00:00:00.000Z',
              source_type: null,
              tags: [],
            },
          ],
          total: 1,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    renderInRouterAndQuery();
    const link = await screen.findByRole('link', { name: 'Letter, 1923' });
    expect(link.getAttribute('href')).toBe('/sources/S-01HXSOURCE00000000000000AA');
  });

  it('renders empty state when there are 0 sources', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    renderInRouterAndQuery();
    expect(await screen.findByText('No Sources recorded yet.')).toBeInTheDocument();
  });

  it('honors ?page=3 from URL (offset=100)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [
            { id: 'S-01HXSOURCE0000000000000Z00', type: 'source', display_name: 'X', created: '2026-05-01T00:00:00.000Z', source_type: null, tags: [] },
          ],
          total: 200,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    renderInRouterAndQuery('/sources?page=3');
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('offset=100');
  });

  it('renders ProblemDetailsDisplay on query failure', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/internal',
          title: 'Internal server error',
          status: 500,
          detail: 'db unavailable',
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
