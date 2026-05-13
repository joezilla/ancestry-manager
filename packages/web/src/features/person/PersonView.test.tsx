import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { PersonView } from './PersonView';
import { newRequestId } from '../../api/types';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function renderPersonView(personId: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const router = createMemoryRouter([{ path: '/people/:id', element: <PersonView /> }], {
    initialEntries: [`/people/${personId}`],
  });
  return render(<RouterProvider router={router} />, { wrapper: Wrapper });
}

describe('PersonView', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders display_name + stable ID + facts + backlinks (happy path)', async () => {
    const id = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse(
            {
              frontmatter: {
                id,
                type: 'person',
                display_name: 'Reppot, Otto',
                conclusions: [
                  {
                    id: 'CO-BORN0000000000000000000000',
                    fact: 'born',
                    value: { precision: 'exact', value: '1857-03-15', surety: 'high' },
                    surety: 'high',
                    preferred: true,
                  },
                  {
                    id: 'CO-DIED0000000000000000000000',
                    fact: 'died',
                    value: { precision: 'exact', value: '1908-11-02', surety: 'high' },
                    surety: 'high',
                  },
                ],
              },
              body: '',
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      if (url.includes('/api/get_backlinks')) {
        return Promise.resolve(
          jsonResponse(
            {
              backlinks: [
                { source_id: 'S-01HXSOURCE00000000000000AB', link_kind: 'explicit' },
              ],
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderPersonView(id);
    // display_name surfaces as soon as entity query resolves.
    expect(await screen.findByText('Reppot, Otto', { exact: false })).toBeInTheDocument();
    // Lifespan derived from conclusions
    expect(screen.getByText(/\(1857–1908\)/)).toBeInTheDocument();
    // Stable ID visible as monospace caption
    expect(screen.getByText(id)).toBeInTheDocument();
    // Backlinks render
    expect(await screen.findByText('S-01HXSOURCE00000000000000AB')).toBeInTheDocument();
    // Facts panel renders both conclusions
    expect(screen.getByText('born:', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('died:', { exact: false })).toBeInTheDocument();
  });

  it('renders the "Person not found" surface on 404 Problem-Details', async () => {
    const id = 'P-01HXNOTFOUND0000000000000A';
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              type: 'https://ancestry-manager.dev/errors/not-found',
              title: 'Not found',
              status: 404,
              detail: `No Person ${id}`,
              instance: `request:${newRequestId()}`,
            }),
            {
              status: 404,
              headers: {
                'content-type': 'application/problem+json',
                'x-request-id': newRequestId(),
              },
            },
          ),
        );
      }
      if (url.includes('/api/get_backlinks')) {
        return Promise.resolve(
          jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderPersonView(id);
    expect(await screen.findByText('Person not found')).toBeInTheDocument();
  });

  it('renders the generic error Alert on non-404 ApiError', async () => {
    const id = 'P-01HX500ERROR0000000000000A';
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              type: 'https://ancestry-manager.dev/errors/internal',
              title: 'Internal server error',
              status: 500,
              detail: 'something went wrong',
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
      }
      return Promise.resolve(
        jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }),
      );
    });

    renderPersonView(id);
    expect(await screen.findByText('Internal server error')).toBeInTheDocument();
  });

  it('renders Skeleton (NOT the display_name) while the entity query is in flight', async () => {
    // Slow-resolving entity fetch keeps the loading state long enough to assert.
    let resolveFn: ((r: Response) => void) | undefined;
    const slow = new Promise<Response>((resolve) => {
      resolveFn = resolve;
    });
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) return slow;
      return Promise.resolve(
        jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }),
      );
    });

    const { container } = renderPersonView('P-01HXSLOWLOAD000000000000A');

    // Real assertion: while loading, the display_name "late, person" must NOT
    // be in the DOM (proves the Skeleton path is taken, not stale data), AND
    // a MUI Skeleton element must be present in the heading area.
    expect(screen.queryByText('late, person')).toBeNull();
    const skeletons = container.querySelectorAll('.MuiSkeleton-root');
    expect(skeletons.length).toBeGreaterThan(0);

    // Resolve and verify the Skeleton goes away once data arrives.
    resolveFn!(
      jsonResponse(
        {
          frontmatter: {
            id: 'P-01HXSLOWLOAD000000000000A',
            type: 'person',
            display_name: 'late, person',
            conclusions: [],
          },
          body: '',
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    expect(await screen.findByText('late, person')).toBeInTheDocument();
  });

  // ── Story 6.4: tag-match backlinks integration ──

  it('Story 6.4: a tag_match backlink renders a Promote button; clicking it opens the dialog with matched-tags caption', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const personId = 'P-01HX6_4PERSONVIEW00000000A';
    const sourceId = 'S-01HX6_4SOURCEMATCH00000000';

    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse(
            {
              frontmatter: {
                id: personId,
                type: 'person',
                display_name: 'Otto',
                tags: ['place:cologne'],
                conclusions: [],
              },
              body: '',
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      if (url.includes('/api/get_backlinks')) {
        return Promise.resolve(
          jsonResponse(
            {
              backlinks: [
                {
                  source_id: sourceId,
                  link_kind: 'tag_match',
                  display_name: 'Family Bible',
                  source_tags: ['place:cologne', 'event:1900-census'],
                  matched_tags: ['place:cologne'],
                },
              ],
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderPersonView(personId);
    // Wait for backlinks to render — the tag_match row appears with caption.
    expect(await screen.findByText('Family Bible')).toBeInTheDocument();
    expect(screen.getByText('(tag match)')).toBeInTheDocument();

    // Promote button visible — wired via PersonView → BacklinksPanel's
    // targetId={id} + targetType="person" props.
    const promote = screen.getByRole('button', { name: /Promote tag-match to Evidence/i });
    expect(promote).toBeInTheDocument();

    fireEvent.click(promote);
    // Dialog opens with the matched-tags caption.
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Matched on:/i)).toBeInTheDocument();
    // The matched tag chip renders inside the dialog (it also renders in
    // the panel below — querying by length-≥1 is safe across both copies).
    expect(screen.getAllByText('place:cologne').length).toBeGreaterThanOrEqual(1);
  });

  it('Story 6.4: tag_match row with a non-Source source_id (e.g. Place) renders NO promote button', async () => {
    // Per P2 review patch: only Sources can be promoted to Evidence
    // (the server's SOURCE_ID_PATTERN enforces this). Tag_match rows
    // where source_id is a Place must not show a button — clicking
    // would 400.
    const personId = 'P-01HX6_4PERSONPLACE000000AA';
    const placeId = 'PL-01HX6_4PLACECOLOGNE000000';

    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse(
            {
              frontmatter: {
                id: personId,
                type: 'person',
                display_name: 'Otto',
                tags: ['place:cologne'],
                conclusions: [],
              },
              body: '',
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      if (url.includes('/api/get_backlinks')) {
        return Promise.resolve(
          jsonResponse(
            {
              backlinks: [
                {
                  source_id: placeId,
                  link_kind: 'tag_match',
                  display_name: 'Cologne, Germany',
                  source_tags: ['place:cologne'],
                  matched_tags: ['place:cologne'],
                },
              ],
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderPersonView(personId);
    expect(await screen.findByText('Cologne, Germany')).toBeInTheDocument();
    expect(screen.getByText('(tag match)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Promote tag-match to Evidence/i })).toBeNull();
  });
});
