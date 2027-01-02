/**
 * Epic 18 — tree explorer UI against a fake server serving the reference
 * prototype's sample data (the same cases the design was tuned on).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SAMPLE_LINKS, SAMPLE_PEOPLE, SAMPLE_UNIONS } from './__fixtures__/sample-data';
import { TreeExplorer } from './TreeExplorer';
import type { SavedViewDto } from '../../api/tree';
import { BranchStatusValue, type BranchStatus } from '../../branch/branch-status';
import { usePreferences } from '../../preferences/preferences-store';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': '01HXTREE0TEST0000000000000' },
  });
}

let savedViews: SavedViewDto[] = [];
let firstPerson: string | null = 'p-mo';
let calls: Array<{ method: string; url: string; body: unknown }> = [];

const kelleher: SavedViewDto = {
  id: 'TV-01HXKELLEHER00000000000000',
  name: 'Kelleher of Cork and Boston',
  saved_at: '2026-11-28T18:05:00Z',
  created: '2026-11-28T18:05:00Z',
  view: {
    center: 'gp-jk',
    visible: ['gp-jk', 'gp-mm', 'gp-sw', 'p-jk', 's-pk', 's-ek', 's-bk', 'x-bkw', 'ggm-mk', 'ggm-ah'],
    parent_choice: {},
    pinned: {},
    zoom: 0.9,
  },
  notes: "John's two marriages. Bartholomew's mother is still unknown.",
};

beforeEach(() => {
  savedViews = [kelleher];
  firstPerson = 'p-mo';
  calls = [];
  window.localStorage.clear();
  globalThis.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (url === '/api/tree_neighborhood') {
      // The whole sample tree is small: serve all of it, every requested id complete.
      const ids = (body as { ids: string[] }).ids;
      const known = new Set(SAMPLE_PEOPLE.map((p) => p.id));
      return Promise.resolve(
        json({
          people: SAMPLE_PEOPLE,
          unions: SAMPLE_UNIONS,
          links: SAMPLE_LINKS,
          complete: ids.filter((i) => known.has(i)),
          missing: ids.filter((i) => !known.has(i)),
        }),
      );
    }
    if (url === '/api/saved_views' && method === 'GET') return Promise.resolve(json({ rows: savedViews }));
    if (url === '/api/saved_views' && method === 'POST') {
      const b = body as { name: string; view: SavedViewDto['view']; notes: string };
      const doc: SavedViewDto = { id: 'TV-01HXNEW0000000000000000000', name: b.name, saved_at: '2026-12-18T10:00:00Z', created: '2026-12-18T10:00:00Z', view: b.view, notes: b.notes };
      savedViews = [doc, ...savedViews];
      return Promise.resolve(json({ saved_view: doc, commit_sha: 'abc', replayed: false }, 201));
    }
    if (url.startsWith('/api/saved_views/') && method === 'PATCH') {
      const id = decodeURIComponent(url.split('/').pop()!);
      const b = body as { view: SavedViewDto['view']; notes: string };
      savedViews = savedViews.map((s) => (s.id === id ? { ...s, view: b.view, notes: b.notes, saved_at: '2026-12-18T11:00:00Z' } : s));
      return Promise.resolve(json({ saved_view: savedViews.find((s) => s.id === id), commit_sha: 'def', replayed: false }));
    }
    if (url.startsWith('/api/query?type=person&order_by=id&limit=1')) {
      return Promise.resolve(json({ rows: firstPerson ? [{ id: firstPerson, display_name: 'x' }] : [], total: firstPerson ? 1 : 0 }));
    }
    if (url.startsWith('/api/search')) {
      const text = new URL(url, 'http://x').searchParams.get('text') ?? '';
      // Server-side hit for someone not on screen (by surname), like the real FTS.
      const hits = text.toLowerCase().startsWith('lync') ? [{ id: 'cw-hl', type: 'person', displayName: 'Lynch, Honora', snippet: '', rank: -1 }] : [];
      return Promise.resolve(json({ hits }));
    }
    return Promise.resolve(json({ type: 'about:blank', title: 'Not found', status: 404, detail: url }, 404));
  });
});
afterEach(() => vi.restoreAllMocks());

/**
 * The location the screen has rendered with. The router's own state changes at
 * once, but the router hands a navigation to React as a transition, which the
 * cards' move animation can hold back for a while: a check that navigates again
 * must wait for this, not for `router.state`.
 */
function RenderedPath() {
  const l = useLocation();
  return <output data-testid="rendered-path" hidden>{l.pathname + l.search}</output>;
}

function renderAt(path: string, branch?: Partial<BranchStatus>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (
    <>
      <TreeExplorer />
      <RenderedPath />
    </>
  );
  const router = createMemoryRouter([{ path: '/tree/*', element: tree }, { path: '*', element: <div>elsewhere</div> }], { initialEntries: [path] });
  const app = (
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  render(branch ? <BranchStatusValue value={branch}>{app}</BranchStatusValue> : app);
  return router;
}
const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name},`) });

describe('TreeExplorer', () => {
  it('with nobody selected, opens on the tree\'s home person (the archive\'s first person)', async () => {
    renderAt('/tree');
    expect(await screen.findByRole('button', { name: /^Margaret O'Sullivan, 1894 – 1972, center$/ })).toBeDefined();
    expect(screen.getByText('Unsaved view')).toBeDefined();
    // Saved views stay available in the panel.
    expect(screen.getByText('Kelleher of Cork and Boston')).toBeDefined();
  });

  it('the "you" lineage anchor, when set in this browser, wins over the first person', async () => {
    window.localStorage.setItem('otlet:lineage-anchor', 'gp-dw');
    renderAt('/tree');
    expect(await screen.findByRole('button', { name: /^Daniel Walsh,.*center$/ })).toBeDefined();
    expect(calls.some((c) => c.url.startsWith('/api/query'))).toBe(false);
  });

  it('?view= opens a saved view: center card, its people, and "new since saved"', async () => {
    renderAt(`/tree?view=${kelleher.id}`);
    expect(await screen.findByRole('button', { name: /^John Kelleher, 1859 – 1928, center$/ })).toBeDefined();
    for (const n of ['Margaret Murphy', 'SeondWife Jones', 'James Kelleher', 'Bartholomew Kelleher', 'Unknown partner']) expect(card(n)).toBeDefined();
    expect(screen.getByText('Saved view')).toBeDefined();
    // Nora (added 2026-12-15) is one step from Bartholomew, after the view was saved.
    expect(screen.getByText(/1 new relative since saved/)).toBeDefined();
    // Her handle carries the "new" dot.
    expect(screen.getByRole('button', { name: 'Show children of Bartholomew Kelleher' }).className).toContain('is-new');
  });

  it('?person= starts a view from that person and their immediate family', async () => {
    renderAt('/tree?person=p-mo');
    expect(await screen.findByRole('button', { name: /^Margaret O'Sullivan, 1894 – 1972, center$/ })).toBeDefined();
    for (const n of ['Daniel Walsh', "Brigid O'Donovan", 'James Kelleher', 'Thomas Walsh', 'Catherine Kelleher']) expect(card(n)).toBeDefined();
    expect(screen.getByText('Unsaved view')).toBeDefined();
    expect(screen.getByText("Around Margaret O'Sullivan")).toBeDefined();
  });

  it('a handle reveals hidden relatives, then folds them away again', async () => {
    renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /center$/ });
    fireEvent.click(await screen.findByRole('button', { name: 'Show parents of Daniel Walsh' }));
    expect(card('Patrick Walsh')).toBeDefined();
    expect(card('Mary Quirke')).toBeDefined();
    fireEvent.click(await screen.findByRole('button', { name: 'Hide parents of Daniel Walsh' }));
    expect(screen.queryByRole('button', { name: /^Patrick Walsh,/ })).toBeNull();
  });

  it('hiding never removes the path back to the center', async () => {
    renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /center$/ });
    // Catherine's parents are Margaret (the center: her path) and James (not on it).
    fireEvent.click(await screen.findByRole('button', { name: 'Hide parents of Catherine Kelleher' }));
    expect(screen.queryByRole('button', { name: /^James Kelleher,/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Margaret O'Sullivan,.*center$/ })).toBeDefined();
    expect(card('Catherine Kelleher')).toBeDefined();
  });

  it('when every relative that way is on the path, nothing is hidden and it says why', async () => {
    renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /center$/ });
    fireEvent.click(await screen.findByRole('button', { name: 'Hide partners of James Kelleher' }));
    expect(screen.getByText('These relatives connect this person to the center, so they stay')).toBeDefined();
    expect(screen.getByRole('button', { name: /^Margaret O'Sullivan,.*center$/ })).toBeDefined();
  });

  it('quick view lists candidate parent sets with evidence notes, and switching swaps the parents in place', async () => {
    renderAt('/tree?person=ggm-pw');
    await screen.findByRole('button', { name: /^Patrick Walsh,.*center$/ });
    expect(card('Denis Walsh')).toBeDefined(); // default: first candidate set
    fireEvent.contextMenu(card('Patrick Walsh'));
    const dialog = screen.getByRole('dialog', { name: 'Quick view: Patrick Walsh' });
    expect(within(dialog).getByText('Parent sets: choose which to follow')).toBeDefined();
    expect(within(dialog).getByText(/Kilmurry baptism, 1832/)).toBeDefined();
    expect(within(dialog).getByText(/Griffith's Valuation/)).toBeDefined();
    fireEvent.click(within(dialog).getByRole('radio', { name: /Michael Walsh and Ellen Barry/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Denis Walsh,/ })).toBeNull());
    expect(card('Michael Walsh')).toBeDefined();
    expect(screen.getByRole('button', { name: /Show candidate parents|Hide candidate parents/ }).textContent).toContain('2 sets');
  });

  it('a click opens the quick view (Escape closes it); right-click still works', async () => {
    renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /center$/ });
    fireEvent.click(card('James Kelleher'), { detail: 1, clientX: 200, clientY: 150 });
    expect(screen.getByRole('dialog')).toBeDefined();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.contextMenu(card('James Kelleher'));
    expect(screen.getByRole('dialog')).toBeDefined();
  });

  it('double-click opens the person\'s profile page', async () => {
    const router = renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /center$/ });
    const id = card('James Kelleher').getAttribute('data-id');
    fireEvent.doubleClick(card('James Kelleher'));
    expect(router.state.location.pathname).toBe(`/people/${id}`);
  });

  it('arrow keys move focus: up to a parent, down to a child', async () => {
    renderAt('/tree?person=p-mo');
    const me = await screen.findByRole('button', { name: /center$/ });
    me.focus();
    fireEvent.keyDown(me, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(card('Daniel Walsh'));
    fireEvent.keyDown(card('Daniel Walsh'), { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/Walsh|O'Sullivan/);
  });

  it('"Save as new" stores what is shown (never coordinates) with the notes', async () => {
    renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /center$/ });
    fireEvent.change(screen.getByLabelText('Research notes'), { target: { value: 'Start here.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as new' }));
    fireEvent.change(screen.getByLabelText('Name this view'), { target: { value: "Margaret's family" } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved "Margaret\'s family"');
    const post = calls.find((c) => c.url === '/api/saved_views' && c.method === 'POST')!;
    expect(post.body).toMatchObject({ name: "Margaret's family", notes: 'Start here.', view: { center: 'p-mo', parent_choice: {}, pinned: {}, zoom: 0.9 } });
    expect(Object.keys((post.body as { view: object }).view).sort()).toEqual(['center', 'parent_choice', 'pinned', 'visible', 'zoom']);
    expect(await screen.findByText('Saved view')).toBeDefined();
  });

  it('editing a saved view shows "Edited" and "Update view" PATCHes it', async () => {
    renderAt(`/tree?view=${kelleher.id}`);
    await screen.findByRole('button', { name: /^John Kelleher,.*center$/ });
    expect(screen.queryByText('Edited')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show children of Bartholomew Kelleher' }));
    expect(screen.getByText('Edited')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Update view' }));
    await screen.findByText('Saved "Kelleher of Cork and Boston"');
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect((patch.body as { view: { visible: string[] } }).view.visible).toContain('c-bk2');
    await waitFor(() => expect(screen.queryByText('Edited')).toBeNull());
  });

  it('zoom buttons clamp between 40% and 140%', async () => {
    renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /center$/ });
    for (let i = 0; i < 10; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('140%')).toBeDefined();
    for (let i = 0; i < 15; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByText('40%')).toBeDefined();
  });

  it('search finds people by name, place or year and starts from them', async () => {
    renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /center$/ });
    const box = screen.getByLabelText('Find a person, place or year');
    fireEvent.change(box, { target: { value: 'Skibbereen' } });
    fireEvent.click(await screen.findByRole('option', { name: /John O'Donovan/ }));
    expect(await screen.findByRole('button', { name: /^John O'Donovan,.*center$/ })).toBeDefined();
    expect(await screen.findByText("Started from John O'Donovan")).toBeDefined();
  });

  // Otlet 2.0, Story 32.3 (docs/ui/ui-rules.md §2.3).
  it('re-centring on someone else pushes: Back returns to the previous person', async () => {
    const router = renderAt('/tree/p-mo');
    await screen.findByRole('button', { name: /^Margaret O'Sullivan,.*center$/ });
    fireEvent.change(screen.getByLabelText('Find a person, place or year'), { target: { value: 'Skibbereen' } });
    fireEvent.click(await screen.findByRole('option', { name: /John O'Donovan/ }));
    await screen.findByRole('button', { name: /^John O'Donovan,.*center$/ });
    // The card and the URL update in separate renders: wait until the screen has rendered the
    // push itself (the router's state changes first; Back before the screen saw the push would
    // fold both into one update, and the screen would never see the person change).
    await waitFor(() => expect(screen.getByTestId('rendered-path').textContent).toBe('/tree/ggm-jd'));
    expect(router.state.historyAction).toBe('PUSH');
    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() => expect(screen.getByTestId('rendered-path').textContent).toBe('/tree/p-mo'));
    expect(router.state.historyAction).toBe('POP');
    expect(await screen.findByRole('button', { name: /^Margaret O'Sullivan,.*center$/ })).toBeDefined();
  });

  it('the saved-views column can be hidden and shown again, and the choice is remembered', async () => {
    window.localStorage.removeItem('otlet.tree.savedViewsHidden');
    renderAt('/tree');
    await screen.findByRole('button', { name: /center$/ });
    const shell = document.querySelector('.x4-shell')!;
    expect(shell.className).not.toContain('is-side-hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Hide saved views' }));
    expect(shell.className).toContain('is-side-hidden');
    expect(screen.getByRole('button', { name: 'Show saved views' }).getAttribute('aria-expanded')).toBe('false');
    expect(window.localStorage.getItem('otlet.tree.savedViewsHidden')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'Show saved views' }));
    expect(shell.className).not.toContain('is-side-hidden');
    expect(window.localStorage.getItem('otlet.tree.savedViewsHidden')).toBe('0');
  });

  // Otlet 2.0, Story 32.5: on phones the saved-views column is a bottom sheet (CSS shows it below md).
  it('the Views button opens the saved-views sheet; Close and Escape shut it', async () => {
    renderAt('/tree/p-mo');
    await screen.findByRole('button', { name: /^Margaret O'Sullivan,.*center$/ });
    const shell = document.querySelector('.x4-shell')!;
    expect(shell.className).not.toContain('is-sheet-open');
    fireEvent.click(screen.getByRole('button', { name: 'Saved views and notes' }));
    expect(shell.className).toContain('is-sheet-open');
    fireEvent.click(screen.getByRole('button', { name: 'Close saved views' }));
    expect(shell.className).not.toContain('is-sheet-open');
    fireEvent.click(screen.getByRole('button', { name: 'Saved views and notes' }));
    fireEvent.keyDown(shell, { key: 'Escape' });
    expect(shell.className).not.toContain('is-sheet-open');
  });

  it('the legacy ?person= link is a redirect: it replaces', async () => {
    const router = renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /^Margaret O'Sullivan,.*center$/ });
    await waitFor(() => expect(router.state.location.pathname).toBe('/tree/p-mo'));
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('shows a start prompt when the archive has no people yet', async () => {
    savedViews = [];
    firstPerson = null;
    renderAt('/tree');
    expect(await screen.findByText('Start from someone')).toBeDefined();
    await act(async () => {});
    expect(calls.some((c) => c.url === '/api/tree_neighborhood')).toBe(false);
  });

  describe('search', () => {
    async function ready() {
      renderAt('/tree?person=p-mo');
      await screen.findByRole('button', { name: /center$/ });
      return screen.getByRole('combobox', { name: 'Find a person, place or year' });
    }

    it('keeps focus in the box while a result is clicked (Safari/Firefox do not focus buttons)', async () => {
      const box = await ready();
      fireEvent.change(box, { target: { value: 'Walsh' } });
      const list = await screen.findByRole('listbox');
      const down = createEvent.mouseDown(list);
      fireEvent(list, down);
      expect(down.defaultPrevented).toBe(true);
    });

    it('arrow keys choose a result and Enter starts from it', async () => {
      const box = await ready();
      fireEvent.change(box, { target: { value: 'Kelleher' } });
      await screen.findByRole('listbox');
      const options = screen.getAllByRole('option');
      fireEvent.keyDown(box, { key: 'ArrowDown' });
      expect(screen.getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true');
      const second = options[1]!.textContent!.replace(/\d.*$/, '').trim();
      fireEvent.keyDown(box, { key: 'Enter' });
      expect(await screen.findByRole('button', { name: new RegExp(`^${second},.*center$`) })).toBeDefined();
    });

    it('Enter before the server answers picks the first result when it arrives', async () => {
      const box = await ready();
      fireEvent.change(box, { target: { value: 'Lynch' } }); // only the server knows Honora (not loaded)
      fireEvent.keyDown(box, { key: 'Enter' });
      expect(await screen.findByRole('button', { name: /^Honora Lynch,.*center$/ })).toBeDefined();
    });
  });

  it('lists server results given-name first, like loaded people', async () => {
    const { givenFirst } = await import('./parts');
    expect(givenFirst('Walsh, Patrick (1832–1908)')).toBe('Patrick Walsh');
    expect(givenFirst('Plain Name')).toBe('Plain Name');
  });
});

describe('TreeExplorer branch markers', () => {
  afterEach(() => usePreferences.setState({ showBranchMarkers: true }));
  const onBranch = (place: BranchStatus['place'] = 'on this branch'): Partial<BranchStatus> => ({
    active: true,
    loaded: true,
    status: { 'p-jk': 'added', 'p-mo': 'modified', 'gp-jk': 'deleted' },
    place,
  });

  it('a new person gets the dashed outline class, a changed one the solid one; the word is in the label (no title repeating it), no chip', async () => {
    renderAt('/tree?person=p-mo', onBranch());
    const center = await screen.findByRole('button', { name: /center, changed on this branch$/ });
    expect(center.className).toContain('is-branch-changed');
    expect(center.hasAttribute('title')).toBe(false);
    const jk = card('James Kelleher');
    expect(jk.getAttribute('aria-label')).toMatch(/, new on this branch$/);
    expect(jk.className).toContain('is-branch-new');
    expect(jk.hasAttribute('title')).toBe(false);
    expect(document.querySelector('.x4-card [data-kind]')).toBeNull();
  });

  it('the words follow the branch kind', async () => {
    renderAt('/tree?person=p-mo', onBranch('on this hypothesis'));
    expect(await screen.findByRole('button', { name: /center, changed on this hypothesis$/ })).toBeDefined();
  });

  it('the quick view shows the full phrase as a chip', async () => {
    renderAt('/tree?person=p-mo', onBranch());
    await screen.findByRole('button', { name: /^James Kelleher,/ });
    fireEvent.click(card('James Kelleher'), { detail: 1, clientX: 200, clientY: 150 });
    expect(within(screen.getByRole('dialog')).getByTestId('quick-change-mark').textContent).toContain('New on this branch');
  });

  it('nothing with the preference off, or off a branch', async () => {
    usePreferences.setState({ showBranchMarkers: false });
    renderAt('/tree?person=p-mo', onBranch());
    const center = await screen.findByRole('button', { name: /center$/ });
    expect(center.className).not.toContain('is-branch');
    expect(center.hasAttribute('title')).toBe(false);
    expect(document.querySelector('.is-branch-new, .is-branch-changed')).toBeNull();
  });

  it('main: no outlines', async () => {
    renderAt('/tree?person=p-mo', { ...onBranch(), active: false });
    await screen.findByRole('button', { name: /center$/ });
    expect(document.querySelector('.is-branch-new, .is-branch-changed')).toBeNull();
  });
});
