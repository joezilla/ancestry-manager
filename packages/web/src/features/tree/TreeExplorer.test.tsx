/**
 * Epic 18 — tree explorer UI against a fake server serving the reference
 * prototype's sample data (the same cases the design was tuned on).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SAMPLE_LINKS, SAMPLE_PEOPLE, SAMPLE_UNIONS } from './__fixtures__/sample-data';
import { TreeExplorer } from './TreeExplorer';
import type { SavedViewDto } from '../../api/tree';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': '01HXTREE0TEST0000000000000' },
  });
}

let savedViews: SavedViewDto[] = [];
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
  calls = [];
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
    if (url.startsWith('/api/search')) return Promise.resolve(json({ hits: [] }));
    return Promise.resolve(json({ type: 'about:blank', title: 'Not found', status: 404, detail: url }, 404));
  });
});
afterEach(() => vi.restoreAllMocks());

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/tree', element: <TreeExplorer /> }, { path: '*', element: <div>elsewhere</div> }], { initialEntries: [path] });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}
const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name},`) });

describe('TreeExplorer', () => {
  it('opens the most recent saved view: center card, its people, and "new since saved"', async () => {
    renderAt('/tree');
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

  it('double-click re-centers; Escape closes the quick view', async () => {
    renderAt('/tree?person=p-mo');
    await screen.findByRole('button', { name: /center$/ });
    fireEvent.doubleClick(card('James Kelleher'));
    expect(screen.getByRole('button', { name: /^James Kelleher,.*center$/ })).toBeDefined();
    fireEvent.contextMenu(card('James Kelleher'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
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
    renderAt('/tree');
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

  it('shows a start prompt when there are no saved views', async () => {
    savedViews = [];
    renderAt('/tree');
    expect(await screen.findByText('Start from someone')).toBeDefined();
    await act(async () => {});
    expect(calls.some((c) => c.url === '/api/tree_neighborhood')).toBe(false);
  });
});
