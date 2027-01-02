/**
 * App shell (APP_SHELL.md): tabs, routes, keyboard, global search, and the
 * Tree screen keeping its state across tabs. Uses the real route tree and the
 * tree explorer's sample data behind a fake server.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { buildRouteTree } from '../router';
import { rootlineTheme } from '../theme/rootlineTheme';
import { SAMPLE_LINKS, SAMPLE_PEOPLE, SAMPLE_UNIONS } from '../features/tree/__fixtures__/sample-data';
import { givenFirst } from './ShellSearch';
import { sectionForPath } from './sections';
import { useSession } from '../auth/session-store';

// Story 27.7: the gate renders the shell once the session probe says local.
beforeEach(() => {
  useSession.setState({ mode: 'local' });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': '01HXSHELL0TEST000000000000' } });
}

beforeEach(() => {
  window.localStorage.clear();
  globalThis.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    if (url === '/api/tree_neighborhood') {
      const ids = (body as { ids: string[] }).ids;
      const known = new Set(SAMPLE_PEOPLE.map((p) => p.id));
      return Promise.resolve(json({ people: SAMPLE_PEOPLE, unions: SAMPLE_UNIONS, links: SAMPLE_LINKS, complete: ids.filter((i) => known.has(i)), missing: ids.filter((i) => !known.has(i)) }));
    }
    if (url === '/api/saved_views') return Promise.resolve(json({ rows: [] }));
    if (url.startsWith('/api/query?type=person&order_by=id')) return Promise.resolve(json({ rows: [{ id: 'p-mo', display_name: "O'Sullivan, Margaret" }], total: 1 }));
    if (url.startsWith('/api/search')) {
      const text = new URL(url, 'http://x').searchParams.get('text') ?? '';
      const hits = /kelleher/i.test(text) ? [{ id: 'p-jk', type: 'person', displayName: 'Kelleher, James', snippet: '', rank: -1 }, { id: 'S-1', type: 'source', displayName: 'A source', snippet: '', rank: -1 }] : [];
      return Promise.resolve(json({ hits }));
    }
    if (url.startsWith('/api/list_staged_writes')) return Promise.resolve(json({ rows: [], total: 3 }));
    if (url.startsWith('/api/smart_groups')) {
      return Promise.resolve(json({ rows: [{ id: 'SG-01HXAAAAAAAAAAAAAAAAAAAAAA', name: 'Walsh family in Cork', query: { text: 'Walsh' }, created: '', updated: '' }], total: 1 }));
    }
    if (url.startsWith('/api/query?limit=12&order_by=updated_desc')) {
      return Promise.resolve(
        json({
          rows: [
            { id: 'P-01HXAAAAAAAAAAAAAAAAAAAAAB', type: 'person', display_name: 'Walsh, Patrick', updated: '' },
            { id: 'S-01HXAAAAAAAAAAAAAAAAAAAAAC', type: 'source', display_name: 'U.S., Cemetery Collection', updated: '' },
            { id: 'TV-01HXAAAAAAAAAAAAAAAAAAAAAD', type: 'saved_view', display_name: 'A view', updated: '' },
          ],
          total: 3,
        }),
      );
    }
    if (url.startsWith('/api/query')) return Promise.resolve(json({ rows: [], total: 0 }));
    return Promise.resolve(json({}));
  });
});
afterEach(() => vi.restoreAllMocks());

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(buildRouteTree(), { initialEntries: [path] });
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return router;
}
const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(name) });
const search = () => screen.getByRole('combobox', { name: 'Search people and sources' });

describe('sectionForPath', () => {
  it.each([
    ['/tree', 'tree'],
    ['/tree/P-1', 'tree'],
    ['/people/P-1', 'tree'],
    ['/sources/S-1', 'sources'],
    ['/artifacts', 'sources'],
    ['/places/PL-1', 'sources'], // Places has no tab until its overview exists (Rootline 2.0)
    ['/todos', 'quality'],
    ['/timeline', null], // hidden from the tab bar for now
    ['/collaborators', null], // hidden from the tab bar for now
    ['/inbox', null],
    ['/review-queue', null],
    ['/treehouse', null],
  ])('%s -> %s', (path, section) => expect(sectionForPath(path)).toBe(section));
});

describe('RootlineShell', () => {
  // Keep this first: it needs the Collections screen's code not loaded yet.
  it('Story 35.14 review: leaving the tree for a screen still loading keeps the tree, no skeleton flash', async () => {
    const router = renderAt('/tree/p-mo');
    await screen.findByRole('button', { name: /^Margaret O'Sullivan,.*center$/ });
    fireEvent.click(tab('Sources'));
    expect(router.state.location.pathname).toBe('/collections');
    // A transition on an already shown boundary: the tree stays until the screen is ready.
    expect(screen.queryByTestId('route-fallback')).toBeNull();
    await waitFor(
      () => {
        expect(screen.queryByTestId('route-fallback')).toBeNull();
        expect(screen.queryByRole('region', { name: 'Tree' })).toBeNull();
      },
      { timeout: 10_000 },
    );
    expect(document.querySelector('.sh-page:not([hidden])')).not.toBeNull();
  });

  it('one header: menu button, logo, four tabs (Places, Timeline and Collaborators hidden), search, actions; no dead controls', () => {
    renderAt('/timeline');
    expect(screen.getByRole('link', { name: 'Rootline' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Menu' })).toBeDefined(); // shown by CSS below md
    expect(screen.queryByTitle('Switch family tree (one tree for now)')).toBeNull();
    expect(screen.queryByRole('button', { name: /Share/ })).toBeNull();
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.replace(/^[a-z_]+/, ''))).toEqual(['Tree', 'Sources', 'Albums', 'Quality']);
    expect(search()).toBeDefined();
    expect(screen.getByRole('button', { name: /^Review queue/ })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Inbox' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Account and more pages' })).toBeDefined();
  });

  it('highlights the tab a page belongs to; pages outside the sections select none', () => {
    const router = renderAt('/artifacts');
    expect(tab('Sources').getAttribute('aria-selected')).toBe('true');
    act(() => void router.navigate('/inbox'));
    expect(screen.getAllByRole('tab').filter((t) => t.getAttribute('aria-selected') === 'true')).toHaveLength(0);
    // the first tab stays reachable with Tab
    expect(tab('Tree').getAttribute('tabindex')).toBe('0');
  });

  it('← and → move between tabs (wrapping) and navigate', async () => {
    const router = renderAt('/albums');
    tab('Albums').focus();
    fireEvent.keyDown(tab('Albums'), { key: 'ArrowRight' });
    expect(router.state.location.pathname).toBe('/quality');
    await waitFor(() => expect(document.activeElement).toBe(tab('Quality')));
    fireEvent.keyDown(tab('Quality'), { key: 'ArrowLeft' });
    fireEvent.keyDown(tab('Albums'), { key: 'ArrowLeft' });
    fireEvent.keyDown(tab('Sources'), { key: 'ArrowLeft' });
    fireEvent.keyDown(tab('Tree'), { key: 'ArrowLeft' });
    expect(router.state.location.pathname).toBe('/quality');
  });

  it('⌘K and Ctrl+K focus the global search', () => {
    renderAt('/timeline');
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(document.activeElement).toBe(search());
    search().blur();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(search());
  });

  it('picking a person opens Tree centered on them', async () => {
    const router = renderAt('/timeline');
    fireEvent.change(search(), { target: { value: 'Kelleher' } });
    fireEvent.click(await screen.findByRole('option', { name: /James Kelleher/ }));
    expect(router.state.location.pathname).toBe('/tree/p-jk');
    expect(await screen.findByRole('button', { name: /^James Kelleher,.*center$/ })).toBeDefined();
    expect(tab('Tree').getAttribute('aria-selected')).toBe('true');
  });

  it('Enter before results arrive picks the first person; the last option searches everything', async () => {
    const router = renderAt('/timeline');
    fireEvent.change(search(), { target: { value: 'Kelleher' } });
    fireEvent.keyDown(search(), { key: 'Enter' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/tree/p-jk'));
    fireEvent.change(search(), { target: { value: 'Rosenmeyer' } });
    fireEvent.click(await screen.findByRole('option', { name: /Search all records for “Rosenmeyer”/ }));
    expect(router.state.location.pathname + router.state.location.search).toBe('/search?q=Rosenmeyer');
  });

  it('the Tree screen keeps its state when you switch tabs and come back', async () => {
    const router = renderAt('/tree/p-mo');
    await screen.findByRole('button', { name: /^Margaret O'Sullivan,.*center$/ });
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('100%')).toBeDefined();
    fireEvent.click(tab('Albums'));
    expect(router.state.location.pathname).toBe('/albums');
    // Hidden, not unmounted (once the Albums screen's code has arrived: Story 35.14).
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Tree' })).toBeNull(), { timeout: 10_000 });
    fireEvent.click(tab('Tree'));
    expect(router.state.location.pathname).toBe('/tree/p-mo');
    expect(screen.getByText('100%')).toBeDefined();
    expect(screen.getByRole('button', { name: /^Margaret O'Sullivan,.*center$/ })).toBeDefined();
  });

  it('inside the shell the tree has no logo or search of its own', async () => {
    renderAt('/tree/p-mo');
    await screen.findByRole('button', { name: /center$/ });
    expect(screen.getAllByRole('link', { name: 'Rootline' })).toHaveLength(1);
    expect(screen.queryByRole('combobox', { name: 'Find a person, place or year' })).toBeNull();
    expect(document.querySelector('.x4-shell.is-embedded')).not.toBeNull();
  });

  it('/tree opens on the home person; / redirects there', async () => {
    const router = renderAt('/');
    expect(await screen.findByRole('button', { name: /^Margaret O'Sullivan,.*center$/ })).toBeDefined();
    await waitFor(() => expect(router.state.location.pathname).toBe('/tree/p-mo'));
  });

  it('the bell opens the review queue and shows how many items wait; Inbox has its own button', async () => {
    const router = renderAt('/timeline');
    const bell = await screen.findByRole('button', { name: 'Review queue (3 waiting)' });
    expect(bell.parentElement!.querySelector('.sh-badge')!.textContent).toBe('3');
    fireEvent.click(bell);
    expect(router.state.location.pathname).toBe('/review-queue');
    fireEvent.click(screen.getByRole('button', { name: 'Inbox' }));
    expect(router.state.location.pathname).toBe('/inbox');
  });

  it('Story 29.7: the bell also counts branches waiting for review', async () => {
    const base = globalThis.fetch as ReturnType<typeof vi.fn>;
    const inner = base.getMockImplementation()!;
    base.mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/branches') {
        return Promise.resolve(
          json({
            branches: [
              { name: 'main', ahead: 0, behind: 0, open: true },
              { name: 'ai/claude/keller', ahead: 2, behind: 0, open: false, title: 'Keller letters', kind: 'ai', review: { requested: true, summary: 's', by: 'Claude', at: null } },
              { name: 'dev', ahead: 1, behind: 0, open: false, review: { requested: false, summary: null, by: null, at: null } },
            ],
          }),
        );
      }
      return inner(url, init);
    });
    renderAt('/timeline');
    expect(await screen.findByRole('button', { name: 'Review queue (4 waiting)' })).toBeDefined();
  });

  it('the user menu holds only what has no other home: data tools, settings, dark mode, About (one menu per destination)', () => {
    const router = renderAt('/timeline');
    fireEvent.click(screen.getByRole('button', { name: 'Account and more pages' }));
    for (const h of ['Data', 'App']) expect(screen.getByText(h)).toBeDefined();
    for (const h of ['Browse', 'Work']) expect(screen.queryByText(h)).toBeNull();
    const items = screen.getAllByRole('menuitem').map((m) => m.textContent?.replace(/^[a-z_0-9]+/, ''));
    // Story 29.2: 'Branches and snapshots' only while the branch switcher is hidden (only main, no snapshot)
    expect(items).toEqual(['Export GEDCOM', 'Storage maintenance', 'Branches and snapshots', 'Settings', 'About Rootline']);
    // dark mode is a checkbox item, not a page
    expect(screen.getByRole('menuitemcheckbox', { name: /Dark mode/ }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('menuitem', { name: /Settings/ }));
    expect(router.state.location.pathname).toBe('/settings');
  });

  it('Story 29.2: once a snapshot exists the switcher shows and the menu drops Branches and snapshots (one way in)', async () => {
    const base = (globalThis.fetch as ReturnType<typeof vi.fn>).getMockImplementation()!;
    globalThis.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) =>
      url === '/api/branches'
        ? Promise.resolve(json({ branches: [{ name: 'main', ahead: 0, behind: 0, open: true }] }))
        : url === '/api/snapshots'
          ? Promise.resolve(json({ snapshots: [{ slug: 'vorher', name: 'snap/vorher', title: 'Vorher', reasoning: 'x', created_by: 'owner', provenance_kind: 'human', created_at: '2026-12-02T10:00:00Z', commit: 'a'.repeat(40), open: false }] }))
          : base(url, init),
    );
    renderAt('/timeline');
    await screen.findAllByTestId('branch-switcher');
    fireEvent.click(screen.getByRole('button', { name: 'Account and more pages' }));
    expect(screen.queryByRole('menuitem', { name: /Branches and snapshots/ })).toBeNull();
  });

  it('Story 32.8: when GitHub has new changes, the avatar shows a dot and the menu offers to get them', async () => {
    const base = (globalThis.fetch as ReturnType<typeof vi.fn>).getMockImplementation()!;
    globalThis.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) =>
      url.startsWith('/api/sync/status')
        ? Promise.resolve(json({ mode: 'local', remote: 'origin/main', has_remote: true, branch: 'main', on_main: true, ahead: 0, behind: 3, checked_at: null, check_error: null, running: false, last_sync: null }))
        : base(url, init),
    );
    const router = renderAt('/timeline');
    const avatar = await screen.findByRole('button', { name: 'Account and more pages; 3 new on GitHub' });
    expect(avatar.className).toContain('is-behind');
    fireEvent.click(avatar);
    fireEvent.click(screen.getByRole('menuitem', { name: /Get latest from GitHub/ }));
    expect(router.state.location.pathname).toBe('/settings');
    expect(router.state.location.hash).toBe('#github-sync');
  });

  it('Quality has its own pages: Quality | To-dos', () => {
    const router = renderAt('/todos');
    const nav = screen.getByRole('navigation', { name: 'Quality pages' });
    expect(within(nav).getByRole('link', { name: 'To-dos' }).getAttribute('aria-current')).toBe('page');
    expect(tab('Quality').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(within(nav).getByRole('link', { name: 'Quality' }));
    expect(router.state.location.pathname).toBe('/quality');
  });

  it('the menu drawer lists every section with its pages, navigates and closes', async () => {
    const router = renderAt('/inbox');
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const drawer = await screen.findByRole('navigation', { name: 'Menu' });
    const sub = within(drawer).getByRole('list', { name: 'Sources pages' });
    expect(within(sub).getAllByRole('link').map((a) => a.textContent)).toEqual(['Collections', 'Artifacts', 'All Sources']);
    expect(within(drawer).getByRole('list', { name: 'Quality pages' })).toBeDefined();
    expect(within(drawer).getByRole('link', { name: /Inbox/ }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(within(sub).getByRole('link', { name: 'Collections' }));
    expect(router.state.location.pathname).toBe('/collections');
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Menu' })).toBeNull());
  });

  it('on phones the search box opens from an icon and closes again', async () => {
    renderAt('/timeline');
    const box = search().closest('.sh-search')!;
    expect(box.className).not.toContain('is-expanded');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(box.className).toContain('is-expanded');
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    expect(box.className).not.toContain('is-expanded');
  });

  it('section sub-navigation: Tree has Explorer | People, Sources has Sources | Artifacts', () => {
    const router = renderAt('/people');
    const treeNav = screen.getByRole('navigation', { name: 'Tree pages' });
    expect(within(treeNav).getByRole('link', { name: 'People' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(within(treeNav).getByRole('link', { name: 'Explorer' }));
    expect(router.state.location.pathname).toBe('/tree');
    act(() => void router.navigate('/artifacts'));
    const srcNav = screen.getByRole('navigation', { name: 'Sources pages' });
    expect(within(srcNav).getByRole('link', { name: 'Artifacts' }).getAttribute('aria-current')).toBe('page');
    expect(tab('Sources').getAttribute('aria-selected')).toBe('true');
    // sections with a single page have no sub-navigation
    act(() => void router.navigate('/albums'));
    expect(screen.queryByRole('navigation', { name: /pages$/ })).toBeNull();
  });

  it('the Sources tab returns to the Sources page you were on (Artifacts)', () => {
    const router = renderAt('/artifacts');
    fireEvent.click(tab('Albums'));
    fireEvent.click(tab('Sources'));
    expect(router.state.location.pathname).toBe('/artifacts');
  });

  it('with nothing typed, search offers saved searches, recent edits and categories', async () => {
    const router = renderAt('/timeline');
    fireEvent.focus(search());
    expect(await screen.findByRole('option', { name: /Walsh family in Cork/ })).toBeDefined();
    expect(await screen.findByRole('option', { name: /Patrick Walsh/ })).toBeDefined(); // person: given name first
    expect(screen.getByRole('option', { name: /U\.S\., Cemetery Collection/ })).toBeDefined(); // titles untouched
    expect(screen.queryByRole('option', { name: /A view/ })).toBeNull(); // no page to open
    for (const g of ['Saved searches', 'Recently edited', 'Browse']) expect(screen.getByText(g)).toBeDefined();
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(router.state.location.pathname).toBe('/smart-groups/SG-01HXAAAAAAAAAAAAAAAAAAAAAA');
    fireEvent.focus(search());
    fireEvent.click(await screen.findByRole('option', { name: /Categories/ }));
    expect(router.state.location.pathname).toBe('/categories');
  });

  it('lists search results given-name first', () => {
    expect(givenFirst('Walsh, Patrick (1832–1908)')).toBe('Patrick Walsh');
  });
});
