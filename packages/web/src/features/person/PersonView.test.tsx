import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { PersonView } from './PersonView';
import PeopleDetailEdit from '../../routes/people-detail-edit';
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
    <QueryClientProvider client={client}>
      <ThemeProvider theme={theme}>{children}</ThemeProvider>
    </QueryClientProvider>
  );
  const router = createMemoryRouter(
    [
      { path: '/people/:id', element: <PersonView /> },
      { path: '/people/:id/edit', element: <PeopleDetailEdit /> },
    ],
    {
      initialEntries: [`/people/${personId}`],
    },
  );
  return render(<RouterProvider router={router} />, { wrapper: Wrapper });
}

describe('PersonView (Story 12.1 layout)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockHappyPath(id: string) {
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
                {
                  source_id: 'S-01HXSOURCE00000000000000AB',
                  link_kind: 'explicit',
                  display_name: 'Census 1880',
                  source_tags: [],
                  matched_tags: [],
                },
              ],
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      if (url.includes('/api/list_staged_writes')) {
        return Promise.resolve(
          jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
  }

  it('renders the new identity header (display_name) with the Overview tab active by default', async () => {
    const id = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    mockHappyPath(id);

    renderPersonView(id);
    // After P4 splitName fix, "Reppot, Otto" splits into surname=Reppot,
    // given=Otto. Heading text is "Otto Reppot" (split across spans).
    expect(await screen.findByRole('heading', { level: 1, name: /Otto.*Reppot/ })).toBeInTheDocument();
    // Tab bar is visible.
    expect(screen.getByTestId('tab-bar-v2')).toBeInTheDocument();
    expect(screen.getByTestId('tab-overview')).toHaveAttribute('aria-selected', 'true');
    // Overview tab is the default — vital cards render.
    expect(await screen.findByTestId('vital-born')).toBeInTheDocument();
  });

  it('switches to the Facts tab placeholder when the Facts tab is clicked', async () => {
    const id = 'P-01HXTABSWITCH00000000000A';
    mockHappyPath(id);

    renderPersonView(id);
    await screen.findByTestId('tab-bar-v2');
    fireEvent.click(screen.getByTestId('tab-facts'));
    expect(await screen.findByTestId('tab-placeholder-facts')).toBeInTheDocument();
    // Placeholder body mentions Story 12.2 (intentional in two places —
    // the overline and the body copy), so test the structure not the text.
    expect(screen.getByTestId('tab-placeholder-facts').textContent).toMatch(/Story 12\.2/);
  });

  it('does NOT render the legacy FactsPanel "born:" / "died:" labels (FactsPanel removed from PersonView)', async () => {
    const id = 'P-01HXNOFACTSPANEL00000000A';
    mockHappyPath(id);

    renderPersonView(id);
    await screen.findByRole('heading', { level: 1, name: /Otto.*Reppot/ });
    // Old FactsPanel rendered "born:" + "died:" inline text — those are gone.
    expect(screen.queryByText(/^born:/i)).toBeNull();
    expect(screen.queryByText(/^died:/i)).toBeNull();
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
      if (url.includes('/api/list_staged_writes')) {
        return Promise.resolve(
          jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderPersonView(id);
    expect(await screen.findByText('Person not found')).toBeInTheDocument();
  });

  it('renders the generic ProblemDetailsDisplay on non-404 ApiError', async () => {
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
      if (url.includes('/api/list_staged_writes')) {
        return Promise.resolve(
          jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
        );
      }
      return Promise.resolve(
        jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }),
      );
    });

    renderPersonView(id);
    expect(await screen.findByText('Internal server error')).toBeInTheDocument();
  });

  it('renders Skeletons in the identity header while the entity query is in flight', async () => {
    let resolveFn: ((r: Response) => void) | undefined;
    const slow = new Promise<Response>((resolve) => {
      resolveFn = resolve;
    });
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) return slow;
      if (url.includes('/api/list_staged_writes')) {
        return Promise.resolve(
          jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
        );
      }
      return Promise.resolve(
        jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }),
      );
    });

    const { container } = renderPersonView('P-01HXSLOWLOAD000000000000A');
    expect(screen.queryByText('late, person')).toBeNull();
    expect(container.querySelectorAll('.MuiSkeleton-root').length).toBeGreaterThan(0);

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
    // The new identity header splits the display_name into given+surname.
    // Assert against the h1 element which contains the full split content.
    const heading = await screen.findByRole('heading', { level: 1 });
    expect(heading.textContent ?? '').toContain('late');
    expect(heading.textContent ?? '').toContain('person');
  });

  // ── Story 6.4 tag-match → Promote integration tests, restored 2026-05-15
  // per code review P6 (auditor finding: AC9/AC11 said "do not delete tests
  // wholesale"). Story 12.1's Evidence-tab placeholder renders the existing
  // BacklinksPanel so these assertions keep their targets until Story 12.3
  // ships the Source-grouped Evidence view.

  it('Story 6.4: tag_match backlink renders a Promote button on the Evidence tab; clicking opens the dialog with matched-tags caption', async () => {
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
      if (url.includes('/api/list_staged_writes')) {
        return Promise.resolve(
          jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderPersonView(personId);
    await screen.findByTestId('tab-bar-v2');
    fireEvent.click(screen.getByTestId('tab-evidence'));
    expect(await screen.findByTestId('tab-placeholder-evidence')).toBeInTheDocument();
    expect(await screen.findByText('Family Bible')).toBeInTheDocument();
    expect(screen.getByText('(tag match)')).toBeInTheDocument();

    const promote = screen.getByRole('button', { name: /Promote tag-match to Evidence/i });
    expect(promote).toBeInTheDocument();

    fireEvent.click(promote);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Matched on:/i)).toBeInTheDocument();
    expect(screen.getAllByText('place:cologne').length).toBeGreaterThanOrEqual(1);
  });

  it('Story 6.4: tag_match row with a non-Source source_id (Place) renders NO promote button', async () => {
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
      if (url.includes('/api/list_staged_writes')) {
        return Promise.resolve(
          jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderPersonView(personId);
    await screen.findByTestId('tab-bar-v2');
    fireEvent.click(screen.getByTestId('tab-evidence'));
    expect(await screen.findByText('Cologne, Germany')).toBeInTheDocument();
    expect(screen.getByText('(tag match)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Promote tag-match to Evidence/i })).toBeNull();
  });
});
