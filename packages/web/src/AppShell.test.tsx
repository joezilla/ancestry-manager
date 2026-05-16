import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildRouteTree } from './router';
import { rootlineTheme as theme } from './theme/rootlineTheme';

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
  // Story 2.3: /people route now fetches data. Mock URL-aware so the
  // different endpoints get correctly-shaped responses (was previously
  // returning {rows, total} for everything, which the get_entity / get_backlinks
  // consumers couldn't deserialize correctly — fixed via Story 2.3 patch P13).
  function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXAPPSHELLTEST00000000000',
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
          frontmatter: { id: 'P-x', type: 'person', display_name: 'Test' },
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

describe('AppShell', () => {
  it('renders the app title in the AppBar', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { level: 1, name: 'ancestry_manager' })).toBeDefined();
  });

  it('renders every top-level nav link in the Drawer', () => {
    renderAt('/');
    for (const label of ['Dashboard', 'People', 'Sources', 'Artifacts', 'Inbox', 'Review queue']) {
      // ListItemButton (component={NavLink}) becomes an <a>; getByRole('link', { name }) finds it.
      expect(screen.getByRole('link', { name: label })).toBeDefined();
    }
  });

  it('marks the Dashboard nav item active when at /', () => {
    renderAt('/');
    const dashLink = screen.getByRole('link', { name: 'Dashboard' });
    expect(dashLink.getAttribute('aria-current')).toBe('page');
  });

  it('marks the People nav item active when at /people', () => {
    renderAt('/people');
    const peopleLink = screen.getByRole('link', { name: 'People' });
    expect(peopleLink.getAttribute('aria-current')).toBe('page');
    // Dashboard should NOT be marked active simultaneously — `end` prop on the
    // root NavLink prevents '/' from matching every path.
    const dashLink = screen.getByRole('link', { name: 'Dashboard' });
    expect(dashLink.getAttribute('aria-current')).not.toBe('page');
  });
});
