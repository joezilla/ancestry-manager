import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { RecentEdits } from './RecentEdits';
import { newRequestId } from '../../api/types';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function renderRecentEdits() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const router = createMemoryRouter([{ path: '/', element: <RecentEdits /> }], {
    initialEntries: ['/'],
  });
  return render(<RouterProvider router={router} />, { wrapper: Wrapper });
}

describe('RecentEdits (Story 2.7)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the Dashboard h1 + Recent Edits h2 (AC8 semantic hierarchy)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    renderRecentEdits();
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Recent Edits' })).toBeInTheDocument();
  });

  it('renders the empty-state copy when there are 0 rows (AC5)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    renderRecentEdits();
    expect(
      await screen.findByText(/No edits recorded yet.*importing a GEDCOM/i),
    ).toBeInTheDocument();
  });

  it('renders 3 rows with type chip + EntityLink + relative time (AC2)', async () => {
    const recentIso = new Date(Date.now() - 5 * 60 * 1000).toISOString(); // 5m ago
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [
            {
              id: 'P-01HXALPHA000000000000000AA',
              type: 'person',
              display_name: 'Alpha, Anna',
              updated: recentIso,
            },
            {
              id: 'S-01HXSOURCE00000000000000AB',
              type: 'source',
              display_name: '1900 Census',
              updated: recentIso,
            },
            {
              id: 'E-01HXEVENT00000000000000000',
              type: 'event',
              display_name: 'Wedding',
              updated: recentIso,
            },
          ],
          total: 3,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    renderRecentEdits();

    // EntityLink for Person (clickable)
    expect(
      await screen.findByRole('link', { name: 'Alpha, Anna' }),
    ).toBeInTheDocument();
    // EntityLink for Source (clickable)
    expect(screen.getByRole('link', { name: '1900 Census' })).toBeInTheDocument();
    // Event renders as plain text via EntityLink's E-prefix behavior
    expect(screen.queryByRole('link', { name: 'Wedding' })).toBeNull();
    expect(screen.getByText('Wedding')).toBeInTheDocument();
    // Type chips
    expect(screen.getByText('person')).toBeInTheDocument();
    expect(screen.getByText('source')).toBeInTheDocument();
    // Relative time
    expect(screen.getAllByText(/minute/i).length).toBeGreaterThan(0);
  });

  it('renders ProblemDetailsDisplay on query error', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/internal',
          title: 'Internal server error',
          status: 500,
          detail: 'down',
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
    renderRecentEdits();
    expect(await screen.findByText('Internal server error')).toBeInTheDocument();
  });

  it('clicking a Person row navigates to /people/:id via EntityLink (Story 2.4 routing)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [
            {
              id: 'P-01HXALPHA000000000000000AA',
              type: 'person',
              display_name: 'Alpha, Anna',
              updated: new Date().toISOString(),
            },
          ],
          total: 1,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    renderRecentEdits();
    const link = await screen.findByRole('link', { name: 'Alpha, Anna' });
    expect(link.getAttribute('href')).toBe('/people/P-01HXALPHA000000000000000AA');
  });

  it('renders Skeleton during initial load (AC4)', () => {
    // fetch never resolves
    fetchSpy.mockReturnValueOnce(new Promise(() => {}));
    const { container } = renderRecentEdits();
    expect(container.querySelector('.MuiSkeleton-root')).toBeInTheDocument();
  });

  it('shows the empty-state copy after explicit success with empty rows (await needed)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    renderRecentEdits();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText(/No edits recorded yet/),
    ).toBeInTheDocument();
  });
});
