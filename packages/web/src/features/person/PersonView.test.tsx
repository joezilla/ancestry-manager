import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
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

function renderPersonView(personId: string, search = '') {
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
      initialEntries: [`/people/${personId}${search}`],
    },
  );
  const result = render(<RouterProvider router={router} />, { wrapper: Wrapper });
  return Object.assign(result, { router });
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

  it('opens the tab named in ?tab= (deep link / refresh)', async () => {
    const id = 'P-01HXTABDEEPLINK0000000000A';
    mockHappyPath(id);
    renderPersonView(id, '?tab=facts');
    expect(await screen.findByTestId('tab-content-facts')).toBeInTheDocument();
    expect(screen.getByTestId('tab-facts')).toHaveAttribute('aria-selected', 'true');
  });

  it('an unknown or locked ?tab= falls back to Overview', async () => {
    const id = 'P-01HXTABUNKNOWN00000000000A';
    mockHappyPath(id);
    renderPersonView(id, '?tab=lifestory');
    await screen.findByTestId('tab-bar-v2');
    expect(screen.getByTestId('tab-overview')).toHaveAttribute('aria-selected', 'true');
  });

  it('clicking a tab puts it in the URL; Overview removes it', async () => {
    const id = 'P-01HXTABURL000000000000000A';
    mockHappyPath(id);
    const { router } = renderPersonView(id);
    await screen.findByTestId('tab-bar-v2');
    fireEvent.click(screen.getByTestId('tab-notes'));
    await waitFor(() => expect(router.state.location.search).toBe('?tab=notes'));
    fireEvent.click(screen.getByTestId('tab-overview'));
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  // Rootline 2.0, Story 32.3: another tab is a different thing, so it pushes (docs/ui/ui-rules.md §2.3).
  it('Back returns to the tab you were on', async () => {
    const id = 'P-01HXTABURL000000000000000B';
    mockHappyPath(id);
    const { router } = renderPersonView(id);
    await screen.findByTestId('tab-bar-v2');
    fireEvent.click(screen.getByTestId('tab-notes'));
    await waitFor(() => expect(router.state.location.search).toBe('?tab=notes'));
    fireEvent.click(screen.getByTestId('tab-facts'));
    await waitFor(() => expect(router.state.location.search).toBe('?tab=facts'));
    act(() => void router.navigate(-1));
    await waitFor(() => expect(screen.getByTestId('tab-notes')).toHaveAttribute('aria-selected', 'true'));
    act(() => void router.navigate(-1));
    await waitFor(() => expect(screen.getByTestId('tab-overview')).toHaveAttribute('aria-selected', 'true'));
  });

  it('switches to the Facts tab content when the Facts tab is clicked', async () => {
    const id = 'P-01HXTABSWITCH00000000000A';
    mockHappyPath(id);

    renderPersonView(id);
    await screen.findByTestId('tab-bar-v2');
    fireEvent.click(screen.getByTestId('tab-facts'));
    // Story 12.2: placeholder replaced with real <FactsTab>.
    expect(await screen.findByTestId('tab-content-facts')).toBeInTheDocument();
    expect(screen.getByText('Life arc · facts')).toBeInTheDocument();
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

});
