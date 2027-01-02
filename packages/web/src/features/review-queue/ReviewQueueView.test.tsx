import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation, useNavigate as useNavigateForTest } from 'react-router';
import { ReviewQueueView } from './ReviewQueueView';
import { whenQueriesSettle } from '../../test-utils/queries';

/**
 * Story 7.3 — ReviewQueueView happy path + empty state + URL ↔ store sync.
 */

function jsonResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73ROUTE0000000000000000',
      ...headers,
    },
  });
}

// Story 7.3 review patch P10: a fetch-mock factory that returns a fresh
// `Response` per call. `mockResolvedValue` reuses the same Response, which
// breaks once any consumer reads `.body` / `.json()` (Response bodies are
// one-shot streams).
function fetchMockForBody(body: unknown, headers: Record<string, string> = {}) {
  return vi.fn(() => Promise.resolve(jsonResponse(body, headers))) as unknown as typeof fetch;
}

// Story 7.3 review patch P16: location probe used to assert browser URL
// updates (not just outgoing API URLs).
function LocationProbe({ onChange }: { onChange: (search: string) => void }) {
  const loc = useLocation();
  onChange(loc.search);
  return null;
}

function renderViewAt(
  initialUrl = '/review-queue',
  onLocation?: (search: string) => void,
) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const r = render(
    <MemoryRouter initialEntries={[initialUrl]}>
      <QueryClientProvider client={qc}>
        <Routes>
          <Route
            path="/review-queue"
            element={
              <>
                <ReviewQueueView />
                {onLocation ? <LocationProbe onChange={onLocation} /> : null}
              </>
            }
          />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { ...r, qc };
}

describe('ReviewQueueView (Story 7.3)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the heading, filter bar, and table with rows from the server', async () => {
    globalThis.fetch = fetchMockForBody({
      rows: [
        {
          request_id: '01HX73REQ00000000000000ROW1',
          batch_id: '01HX73BATCH00000000000ROW1A',
          status: 'proposed',
          proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
          proposed_at: '2026-05-13T12:00:00.000Z',
          target_entity: 'S-01HX73SRC0000000000000ROW1',
          operation: 'create_source',
          file_path: 'staging/2026-05-13/01HX73REQ00000000000000ROW1.md',
          surety: null,
        },
      ],
      total: 1,
    });

    renderViewAt();
    expect(screen.getByRole('heading', { level: 1, name: 'Review queue' })).toBeTruthy();
    expect(screen.getByRole('region', { name: /review queue filters/i })).toBeTruthy();
    // Wait for the row to render.
    await waitFor(() => expect(screen.getByText('New source')).toBeTruthy());
    // Story 7.3 review patch P13: scope the 'proposed' assertion to the
    // data row — the filter bar chip also reads "proposed", so an
    // unscoped getAllByText is over-permissive.
    const row = screen.getByText('New source').closest('tr');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('proposed')).toBeTruthy();
  });

  it('shows the empty state when zero rows match', async () => {
    globalThis.fetch = fetchMockForBody({ rows: [], total: 0 });
    renderViewAt();
    await waitFor(() =>
      expect(screen.getByText(/No staged writes match these filters/i)).toBeTruthy(),
    );
    // "Clear all filters" button visible.
    expect(screen.getByRole('button', { name: /clear all filters/i })).toBeTruthy();
  });

  it('reads the filter from the URL query string on mount', async () => {
    const fetchSpy = vi.fn(() => Promise.resolve(jsonResponse({ rows: [], total: 0 })));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    renderViewAt('/review-queue?status=approved&entity_type=source&surety=high');
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const url = String(fetchSpy.mock.calls.at(-1)?.[0] ?? '');
    expect(url).toContain('status=approved');
    expect(url).toContain('entity_type=source');
    expect(url).toContain('surety=high');
    expect(screen.getByRole('button', { name: /toggle approved filter/i }).getAttribute('aria-pressed')).toBe('true');
  });

  it('story 35.13: Back and Forward rewind the filter (the URL is its only state)', async () => {
    globalThis.fetch = fetchMockForBody({ rows: [], total: 0 });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let nav: ((d: number) => void) | null = null;
    function Nav() {
      const n = useNavigateForTest();
      nav = (d) => void n(d);
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/review-queue?status=approved', '/review-queue?status=rejected']} initialIndex={1}>
        <QueryClientProvider client={qc}>
          <ReviewQueueView />
          <Nav />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    const pressed = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
    expect(pressed(/toggle rejected filter/i)).toBe('true');
    // A filter tweak replaces the entry (it doesn't add to Back).
    fireEvent.click(screen.getByRole('button', { name: /toggle proposed filter/i }));
    await waitFor(() => expect(pressed(/toggle proposed filter/i)).toBe('true'));
    nav!(-1);
    await waitFor(() => expect(pressed(/toggle approved filter/i)).toBe('true'));
    expect(pressed(/toggle rejected filter/i)).toBe('false');
    nav!(1);
    await waitFor(() => expect(pressed(/toggle rejected filter/i)).toBe('true'));
    expect(pressed(/toggle proposed filter/i)).toBe('true');
  });

  it('serializes filter changes to the API URL AND the browser URL (P16)', async () => {
    const fetchSpy = vi.fn(() =>
      Promise.resolve(jsonResponse({ rows: [], total: 0 })),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    let lastSearch = '';
    renderViewAt('/review-queue', (s) => {
      lastSearch = s;
    });
    // Wait for the initial fetch to settle.
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    // Pick an entity type in the filter bar; the query key is the filter, so a re-fetch follows.
    fetchSpy.mockClear();
    fireEvent.mouseDown(screen.getByLabelText('Entity type'));
    fireEvent.click(screen.getByRole('option', { name: 'source' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const lastUrl = String(fetchSpy.mock.calls.at(-1)?.[0] ?? '');
    expect(lastUrl).toContain('entity_type=source');
    // P16: also verify the *browser* URL got the new param.
    await waitFor(() => expect(lastSearch).toContain('entity_type=source'));
  });

  it('renders a ProblemDetailsDisplay on fetch error', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            type: 'https://ancestry-manager.dev/errors/internal',
            title: 'Server failure',
            status: 500,
            detail: 'something went wrong',
            instance: 'request:01HX73ERR0000000000000000A',
          }),
          {
            status: 500,
            headers: {
              'content-type': 'application/problem+json',
              'x-request-id': '01HX73ERR0000000000000000A',
            },
          },
        ),
      ),
    ) as unknown as typeof fetch;
    renderViewAt();
    await waitFor(() => expect(screen.getByText('Server failure')).toBeTruthy());
  });

  it('initializes page from ?page=N in URL (P4)', async () => {
    const fetchSpy = vi.fn(() =>
      Promise.resolve(jsonResponse({ rows: [], total: 250 })),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    renderViewAt('/review-queue?page=3');
    // Page 3 with PAGE_SIZE=50 means offset=100. Wait for the fetch
    // that uses that offset (the URL→store sync may issue an offset=0
    // request first before hydrating page).
    await waitFor(() => {
      const urls = fetchSpy.mock.calls.map((c) => String(c[0] ?? ''));
      expect(urls.some((u) => u.includes('offset=100'))).toBe(true);
    });
  });
});

// ────────────────────────────────────────────────────────────────────────
// Story 7.6 — SSE auto-refresh integration
// ────────────────────────────────────────────────────────────────────────

interface FakeESInstance {
  url: string;
  readyState: 0 | 1 | 2;
  closed: boolean;
  onerror: (() => void) | null;
  listeners: Map<string, Array<(e: MessageEvent) => void>>;
  addEventListener: (t: string, l: (e: MessageEvent) => void) => void;
  close: () => void;
  dispatch: (type: string, data: unknown) => void;
}

function makeFakeEventSourceCtor(): {
  Ctor: typeof EventSource;
  instances: FakeESInstance[];
} {
  const instances: FakeESInstance[] = [];

  class FakeES {
    static CONNECTING = 0 as const;
    static OPEN = 1 as const;
    static CLOSED = 2 as const;
    readonly CONNECTING = 0 as const;
    readonly OPEN = 1 as const;
    readonly CLOSED = 2 as const;
    url: string;
    readyState: 0 | 1 | 2 = 1;
    closed = false;
    onerror: (() => void) | null = null;
    listeners = new Map<string, Array<(e: MessageEvent) => void>>();
    constructor(url: string) {
      this.url = url;
      instances.push(this as unknown as FakeESInstance);
    }
    addEventListener(type: string, listener: (e: MessageEvent) => void): void {
      const arr = this.listeners.get(type) ?? [];
      arr.push(listener);
      this.listeners.set(type, arr);
    }
    close(): void {
      this.closed = true;
      this.readyState = 2;
    }
    dispatch(type: string, data: unknown): void {
      const arr = this.listeners.get(type) ?? [];
      const ev = { data: JSON.stringify(data) } as MessageEvent;
      for (const l of arr) l(ev);
    }
  }
  return { Ctor: FakeES as unknown as typeof EventSource, instances };
}

describe('ReviewQueueView — Story 7.6 SSE auto-refresh', () => {
  afterEach(() => {
    // F19 fix: unconditionally unstub globals so a test body that throws
    // before reaching its assertions does not leak a stub into the next test.
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('AC12 — opens an SSE connection when the view mounts', async () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    vi.stubGlobal('EventSource', Ctor);
    globalThis.fetch = fetchMockForBody({ rows: [], total: 0 });
    renderViewAt();
    await waitFor(() => expect(instances.length).toBeGreaterThanOrEqual(1));
    expect(instances[0]!.url).toBe('/api/staged-writes/stream');
  });

  it('AC12 — a `staged` SSE event triggers a refetch of list_staged_writes', async () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    vi.stubGlobal('EventSource', Ctor);

    const fetchSpy = vi.fn(() =>
      Promise.resolve(jsonResponse({ rows: [], total: 0 })),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    renderViewAt();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    await waitFor(() => expect(instances.length).toBeGreaterThanOrEqual(1));

    const initialCalls = fetchSpy.mock.calls.length;
    instances[0]!.dispatch('staged', {
      type: 'staged',
      request_id: '01HX9999999999999999999991',
      target_entity: 'S-01HX9999999999999999999992',
      operation: 'create_source',
      batch_id: '01HX9999999999999999999993',
      proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
      proposed_at: '2026-05-14T13:00:00.000Z',
    });
    await waitFor(() => expect(fetchSpy.mock.calls.length).toBeGreaterThan(initialCalls));
  });
});

describe('ReviewQueueView: branches waiting for review (Story 29.7)', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn((url: string) => {
      if (url === '/api/branches') {
        return Promise.resolve(
          jsonResponse({
            branches: [
              { name: 'main', ahead: 0, behind: 0, open: true },
              { name: 'ai/claude/keller', ahead: 2, behind: 0, open: false, title: 'Keller letters', kind: 'ai', opened_by: 'Claude', review: { requested: true, summary: 'Two Keller records', by: 'Claude', at: null }, pending_proposals: 0 },
            ],
          }),
        );
      }
      if (url.startsWith('/api/list_batches')) return Promise.resolve(jsonResponse({ batches: [] }));
      if (url.startsWith('/api/branches/changes')) return Promise.resolve(jsonResponse({ branch: 'x', from_sha: 'a', to_sha: 'b', summary: { total: 2, counts: { person: { added: 2 } }, ids: [] }, changes: [], names: {}, next_cursor: null }));
      return Promise.resolve(jsonResponse({ rows: [], total: 0, limit: 50, offset: 0 }));
    }) as unknown as typeof fetch;
  });

  it('shows them above the proposals', async () => {
    renderViewAt('/review-queue');
    expect(await screen.findByTestId('branch-review-list')).toHaveTextContent('Claude’s branch: Keller letters');
  });

  it('review 29.7: the merge toast shows once, then leaves the history entry', async () => {
    const states: unknown[] = [];
    function StateProbe() {
      states.push(useLocation().state);
      return null;
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <MemoryRouter initialEntries={[{ pathname: '/review-queue', state: { merged: 'Merged “Keller letters” into main: 2 approved, 0 rejected.' } }]}>
        <QueryClientProvider client={qc}>
          <Routes>
            <Route path="/review-queue" element={<><ReviewQueueView /><StateProbe /></>} />
          </Routes>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('merged-toast')).toHaveTextContent('2 approved, 0 rejected');
    await waitFor(() => expect(states[states.length - 1]).toBeNull());
    expect(screen.getByTestId('merged-toast')).toBeInTheDocument();
  });

  it('hides them while the queue shows one batch', async () => {
    const { qc } = renderViewAt('/review-queue?batch_id=01HXBATCH000000000000000000');
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await whenQueriesSettle(qc); // Story 35.15: every list answered (was: a 50 ms sleep)
    expect(screen.queryByTestId('branch-review-list')).toBeNull();
  });
});
