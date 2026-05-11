import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildRouteTree } from './router';
import { theme } from './theme';

function renderAt(path: string): void {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const memoryRouter = createMemoryRouter(buildRouteTree(), { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider theme={theme}>
        <RouterProvider router={memoryRouter} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // Story 2.3: /people and /people/:id now make API calls — and they call
  // DIFFERENT endpoints with DIFFERENT response shapes. The mock must be
  // URL-aware so PersonView's two parallel useQuery calls each get a body
  // its consumer can deserialize without throwing.
  function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXROUTE0TEST0000000000000',
      },
    });
  }
  globalThis.fetch = vi.fn().mockImplementation((url: string) => {
    if (url.startsWith('/api/query')) {
      return Promise.resolve(jsonResponse({ rows: [], total: 0 }));
    }
    if (url.startsWith('/api/get_entity')) {
      return Promise.resolve(
        jsonResponse({
          frontmatter: {
            id: 'P-01HXROUTE0TEST0000000000000',
            type: 'person',
            display_name: 'Router Test Person',
          },
          body: '',
        }),
      );
    }
    if (url.startsWith('/api/get_backlinks')) {
      return Promise.resolve(jsonResponse({ backlinks: [] }));
    }
    return Promise.resolve(jsonResponse({}));
  }) as unknown as typeof fetch;
});

afterEach(() => {
  vi.restoreAllMocks();
});

const ROUTES: Array<{ path: string; expectedHeading: string }> = [
  // / (Dashboard) covered separately below — Story 2.7 promoted Dashboard
  // to h1 + "Recent Edits" as h2, so the level=2 loop assertion no longer
  // applies.
  // /people and /people/:id covered separately below — PersonView's heading is
  // dynamic on the loaded display_name, so the placeholder-shape assertion
  // doesn't apply anymore.
  { path: '/sources', expectedHeading: 'Sources' },
  { path: '/sources/S-01HX5K3J9P0E2VKQ8M2NWNZA0Y', expectedHeading: 'Source — S-01HX5K3J9P0E2VKQ8M2NWNZA0Y' },
  { path: '/places/PL-01HX5K3J9P0E2VKQ8M2NWNZA0Z', expectedHeading: 'Place — PL-01HX5K3J9P0E2VKQ8M2NWNZA0Z' },
  { path: '/artifacts/A-01HX5K3J9P0E2VKQ8M2NWNZA01', expectedHeading: 'Artifact — A-01HX5K3J9P0E2VKQ8M2NWNZA01' },
  { path: '/review-queue', expectedHeading: 'Review queue' },
  { path: '/inbox', expectedHeading: 'Inbox' },
];

describe('router', () => {
  for (const { path, expectedHeading } of ROUTES) {
    it(`resolves ${path} → "${expectedHeading}"`, () => {
      renderAt(path);
      expect(screen.getByRole('heading', { level: 2, name: expectedHeading })).toBeDefined();
    });
  }

  it('renders the not-found component for an unknown path', () => {
    renderAt('/this/path/does/not/exist');
    expect(screen.getByRole('heading', { level: 2, name: 'Page not found' })).toBeDefined();
    // The location pathname is rendered inside a <code>.
    expect(screen.getByText('/this/path/does/not/exist')).toBeDefined();
  });

  it('resolves / → RecentEdits dashboard (Story 2.7: h1 "Dashboard" + h2 "Recent Edits")', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: 'Recent Edits' })).toBeDefined();
  });

  it('resolves /people → PeopleListView (renders the People h2 heading)', () => {
    renderAt('/people');
    expect(screen.getByRole('heading', { level: 2, name: 'People' })).toBeDefined();
  });

  it('resolves /people/:id → PersonView (fires both the entity AND backlinks fetches with the correct id)', () => {
    renderAt('/people/P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map(
      (c) => c[0] as string,
    );
    // PersonView's two parallel queries: get_entity + get_backlinks. Both
    // must be triggered with the correct id from the route param.
    expect(calls.some((u) => u.includes('/api/get_entity?id=P-01HX5K3J9P0E2VKQ8M2NWNZA0X'))).toBe(
      true,
    );
    expect(calls.some((u) => u.includes('/api/get_backlinks?id=P-01HX5K3J9P0E2VKQ8M2NWNZA0X'))).toBe(
      true,
    );
  });
});
