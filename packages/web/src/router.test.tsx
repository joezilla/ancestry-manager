import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildRouteTree } from './router';
import { rootlineTheme as theme } from './theme/rootlineTheme';
import { useSession } from './auth/session-store';

// Story 27.7: the gate renders the shell once the session probe says local.
beforeEach(() => {
  useSession.setState({ mode: 'local' });
});

// Story 35.14 — screens load on demand (React.lazy): wait for the screen, not
// the first render. Generous timeout: a cold dynamic import on a loaded machine.
const LAZY = { timeout: 10_000 };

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
      // Story 3.1: differentiate by id prefix so SourceView gets a
      // source-shaped frontmatter (with title) and PersonView gets a
      // person-shaped one (with display_name). Both routes hit the same
      // endpoint but parse the response differently.
      // P15: anchor to `?id=` or `&id=` so the regex doesn't match an
      // unrelated `xxx_id=…` substring that may appear in future query params.
      const idMatch = /[?&]id=((?:P|S|A|E|PL)-[0-9A-HJKMNP-TV-Z]{26})/.exec(url);
      const id = idMatch?.[1] ?? 'P-01HXROUTE0TEST0000000000000';
      if (id.startsWith('S-')) {
        return Promise.resolve(
          jsonResponse({
            frontmatter: {
              id,
              type: 'source',
              schema_version: 1,
              title: 'Router Test Source',
              visibility: 'private',
              created: '2026-05-01T00:00:00.000Z',
              updated: '2026-05-01T00:00:00.000Z',
              created_by_kind: 'human',
              created_by_agent: null,
            },
            body: '',
          }),
        );
      }
      return Promise.resolve(
        jsonResponse({
          frontmatter: {
            id,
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
    if (url.startsWith('/api/list_staged_writes')) {
      // Story 7.3 — review queue list. Empty list is enough for the
      // router resolver test (we just assert the heading renders).
      return Promise.resolve(jsonResponse({ rows: [], total: 0 }));
    }
    if (url.startsWith('/api/search')) {
      // Story 8.1 — search endpoint mock. Returns a single Person hit so
      // the SearchResultsView renders a row instead of the empty-state.
      return Promise.resolve(
        jsonResponse({
          hits: [
            {
              id: 'P-01HX73ROUTERTEST00000000AB',
              type: 'person',
              displayName: 'Router Test Person',
              snippet: 'Router Test <mark>Person</mark>',
              rank: -1,
            },
          ],
        }),
      );
    }
    if (url.startsWith('/api/get_staged_write')) {
      // Story 7.4 — single staged-write detail. Return a minimal valid
      // shape so the router resolver test's StagedWriteDetailView mounts
      // without crashing on access to nested frontmatter fields.
      const idMatch = /[?&]request_id=([0-9A-HJKMNP-TV-Z]{26})/.exec(url);
      const requestId = idMatch?.[1] ?? '01HXROUTERSTAGED00000000A';
      return Promise.resolve(
        jsonResponse({
          request_id: requestId,
          batch_id: 'batch-router',
          status: 'proposed',
          proposed_by: {
            kind: 'agent',
            model: 'claude-sonnet-4-7',
            version: '2026-04-30',
            prompt_template_id: 'router-test',
          },
          proposed_at: '2026-05-13T00:00:00.000Z',
          target_entity: null,
          operation: 'create_source',
          payload: { title: 'router test' },
          human_decision: null,
          human_reasoning: null,
          updated: '2026-05-13T00:00:00.000Z',
          updated_by: {
            kind: 'agent',
            model: 'claude-sonnet-4-7',
            version: '2026-04-30',
            prompt_template_id: 'router-test',
          },
          body: '',
          file_path: `staging/batch-router/${requestId}.md`,
        }),
      );
    }
    if (url.startsWith('/api/categories')) {
      // Story 8.3 — categories list endpoint mock. Returns two rows so
      // the sidebar + index page have content to render.
      return Promise.resolve(
        jsonResponse({
          rows: [
            { tag: 'category:family/reppot', label: 'family/reppot', count: 2 },
            { tag: 'category:war-veteran', label: 'war-veteran', count: 1 },
          ],
          total: 2,
        }),
      );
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
  // /sources covered separately below — Story 3.1 promoted SourcesListView
  // (h2 "Sources") and SourceView (h1 dynamic title). The placeholder-shape
  // assertion no longer applies to /sources/:id.
  // /places/:id covered separately below — Story 5.1 promoted PlaceView (h1
  // dynamic display_name); the placeholder-shape assertion no longer applies.
  // /artifacts and /artifacts/:id covered separately below — Story 4.1 ships
  // <ArtifactsListView> (h2 "Artifacts") and <ArtifactView> (h1 dynamic
  // display_name); the placeholder-shape assertion no longer applies.
  // /inbox covered separately below — Story 6.1 promoted InboxView (h1
  // "Inbox" + drop zone + upload queue). Placeholder-shape no longer applies.
  // /review-queue covered separately below — Story 7.3 promoted
  // ReviewQueueView (h1 "Review queue" + filter bar + paginated table).
  // The placeholder-shape assertion no longer applies.
];

describe('router', () => {
  for (const { path, expectedHeading } of ROUTES) {
    it(`resolves ${path} → "${expectedHeading}"`, async () => {
      renderAt(path);
      expect(await screen.findByRole('heading', { level: 2, name: expectedHeading }, undefined, LAZY)).toBeDefined();
    });
  }

  it('renders the not-found component for an unknown path', async () => {
    renderAt('/this/path/does/not/exist');
    expect(await screen.findByRole('heading', { level: 2, name: 'Page not found' }, undefined, LAZY)).toBeDefined();
    // The location pathname is rendered inside a <code>.
    expect(screen.getByText('/this/path/does/not/exist')).toBeDefined();
  });

  it('redirects / to /tree inside the app shell (the Dashboard was retired with the shell)', async () => {
    renderAt('/');
    expect((await screen.findByRole('tab', { name: /Tree/ }, LAZY)).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('region', { name: 'Tree' })).toBeDefined();
  });

  it.each([
    ['/timeline', 'Timeline'],
    ['/places', 'Places and migration'],
    ['/collaborators', 'Collaborators'],
  ])('resolves %s → placeholder page "%s"', async (path, heading) => {
    renderAt(path);
    expect(await screen.findByRole('heading', { level: 1, name: heading }, undefined, LAZY)).toBeDefined();
  });

  it('resolves /inbox → InboxView (Story 6.1: h1 "Inbox" + drop zone region)', async () => {
    renderAt('/inbox');
    expect(await screen.findByRole('heading', { level: 1, name: 'Inbox' }, undefined, LAZY)).toBeDefined();
    expect(screen.getByRole('region', { name: /inbox drop zone/i })).toBeDefined();
  });

  it('resolves /review-queue → ReviewQueueView (Story 7.3: h1 "Review queue" + filter bar region)', async () => {
    renderAt('/review-queue');
    expect(await screen.findByRole('heading', { level: 1, name: 'Review queue' }, undefined, LAZY)).toBeDefined();
    expect(screen.getByRole('region', { name: /review queue filters/i })).toBeDefined();
  });

  it('resolves /review-queue/:id → ReviewQueueDetail (Story 7.4: real StagedWriteDetailView)', async () => {
    // ULID must be Crockford-base32 — no I/L/O/U; uppercase + digits only.
    renderAt('/review-queue/01HX73TESTREQ0EST00000000AA');
    expect(await screen.findByRole('heading', { level: 1, name: 'Staged write' }, undefined, LAZY)).toBeDefined();
  });

  it('resolves /people → PeopleListView (renders the People h2 heading)', async () => {
    renderAt('/people');
    expect(await screen.findByRole('heading', { level: 2, name: 'People' }, undefined, LAZY)).toBeDefined();
  });

  it('resolves /sources → SourcesListView (renders the Sources h2 heading)', async () => {
    renderAt('/sources');
    expect(await screen.findByRole('heading', { level: 2, name: 'Sources' }, undefined, LAZY)).toBeDefined();
  });

  it('resolves /artifacts → ArtifactsListView (renders the Artifacts h2 heading)', async () => {
    renderAt('/artifacts');
    expect(await screen.findByRole('heading', { level: 2, name: 'Artifacts' }, undefined, LAZY)).toBeDefined();
  });

  it('resolves /artifacts/:id → ArtifactView (fires the get_entity fetch with the correct id)', async () => {
    renderAt('/artifacts/A-01HX5K3J9P0E2VKQ8M2NWNZA01');
    await waitFor(() => {
      const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map(
        (c) => c[0] as string,
      );
      expect(
        calls.some((u) => u.includes('/api/get_entity?id=A-01HX5K3J9P0E2VKQ8M2NWNZA01')),
      ).toBe(true);
    }, LAZY);
  });

  it('resolves /sources/:id → SourceView (fires both the entity AND backlinks fetches with the correct id)', async () => {
    renderAt('/sources/S-01HX5K3J9P0E2VKQ8M2NWNZA0Y');
    await waitFor(() => {
      const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map(
        (c) => c[0] as string,
      );
      expect(calls.some((u) => u.includes('/api/get_entity?id=S-01HX5K3J9P0E2VKQ8M2NWNZA0Y'))).toBe(true);
      expect(calls.some((u) => u.includes('/api/get_backlinks?id=S-01HX5K3J9P0E2VKQ8M2NWNZA0Y'))).toBe(true);
    }, LAZY);
  });

  it('resolves /export → ExportGedcom7View (Story 7.7: h1 "Export GEDCOM 7")', async () => {
    renderAt('/export');
    expect(await screen.findByRole('heading', { level: 1, name: 'Export GEDCOM 7' }, undefined, LAZY)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Export now' })).toBeDefined();
  });

  it('resolves /search → SearchResultsView (Story 8.1: h1 "Search results for …")', async () => {
    renderAt('/search?q=john');
    await screen.findByRole('heading', { level: 1, name: /Search results for/ }, LAZY);
  });

  it('renders the shell header with section tabs and global search on every page', () => {
    renderAt('/people');
    expect(screen.getByRole('tablist', { name: 'Sections' })).toBeDefined();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Tree'), expect.stringContaining('Quality')]),
    );
    expect(screen.getByRole('combobox', { name: 'Search people and sources' })).toBeDefined();
  });

  it('resolves /categories → CategoriesIndexView (Story 8.3: h1 "Categories")', async () => {
    renderAt('/categories');
    await screen.findByRole('heading', { level: 1, name: 'Categories' }, LAZY);
  });

  it('resolves /categories/:tag → CategoryBrowseView (Story 8.3: heading reflects decoded label + fires category_prefix query)', async () => {
    renderAt(`/categories/${encodeURIComponent('category:family/reppot')}`);
    await screen.findByRole('heading', { level: 1, name: 'family/reppot' }, LAZY);
    const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map(
      (c) => c[0] as string,
    );
    expect(
      calls.some((u) => u.includes('category_prefix=category%3Afamily%2Freppot')),
    ).toBe(true);
  });

  it('resolves /people/:id → PersonView (fires both the entity AND backlinks fetches with the correct id)', async () => {
    renderAt('/people/P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    // PersonView's two parallel queries: get_entity + get_backlinks. Both
    // must be triggered with the correct id from the route param.
    await waitFor(() => {
      const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map(
        (c) => c[0] as string,
      );
      expect(calls.some((u) => u.includes('/api/get_entity?id=P-01HX5K3J9P0E2VKQ8M2NWNZA0X'))).toBe(true);
      expect(calls.some((u) => u.includes('/api/get_backlinks?id=P-01HX5K3J9P0E2VKQ8M2NWNZA0X'))).toBe(true);
    }, LAZY);
  });
});
