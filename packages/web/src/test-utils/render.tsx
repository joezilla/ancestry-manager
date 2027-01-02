/**
 * One way to render a screen in a test: the app's theme, a fresh QueryClient
 * (no retries, so an error shows at once) and a memory router. Replaces the
 * per-file `renderWith`/`freshClient` copies.
 *
 *   const { client, router } = renderWithProviders(<PersonPage />, { path: '/people/:id', route: '/people/P-1' });
 *
 * Without `path` the element renders at every route (`*`); with `path`,
 * `useParams` sees it. `router` is the data router (`router.state.location`,
 * `router.navigate(-1)` for Back checks).
 */
import type { ReactElement, ReactNode } from 'react';
import { render, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { rootlineTheme } from '../theme/rootlineTheme';

export function testQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

export interface RenderOptions {
  /** The URL to start at (default `/`). */
  route?: string;
  /** The route pattern the element is mounted at (default: every path). */
  path?: string;
  /** More routes next to it (e.g. the page a link leads to). */
  routes?: Array<{ path: string; element: ReactNode }>;
  /** Share a client across renders, or pre-fill its cache. */
  client?: QueryClient;
}

export type RenderWithProvidersResult = RenderResult & {
  client: QueryClient;
  router: ReturnType<typeof createMemoryRouter>;
};

export function TestProviders({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <ThemeProvider theme={rootlineTheme}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </ThemeProvider>
  );
}

export function renderWithProviders(ui: ReactElement, opts: RenderOptions = {}): RenderWithProvidersResult {
  const client = opts.client ?? testQueryClient();
  const router = createMemoryRouter([{ path: opts.path ?? '*', element: ui }, ...(opts.routes ?? [])], {
    initialEntries: [opts.route ?? '/'],
  });
  const result = render(
    <TestProviders client={client}>
      <RouterProvider router={router} />
    </TestProviders>,
  );
  return { ...result, client, router };
}
