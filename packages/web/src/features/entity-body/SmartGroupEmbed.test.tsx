import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { SmartGroupEmbed } from './SmartGroupEmbed';

/**
 * Story 8.5 Task 8 — `SmartGroupEmbed` slug-resolution tests.
 *
 * Covers AC #2 + AC #6: the three resolution paths (found, not_found,
 * ambiguous) each render the right surface inline, with no silent dropout.
 */

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX85EMBED00000000000000000',
    },
  });
}

function smartGroupDetail(name: string, id: string, queryText: string) {
  return {
    id,
    name,
    query: { text: queryText },
    created: '2026-05-19T12:00:00.000Z',
    updated: '2026-05-19T12:00:00.000Z',
  };
}

function searchResponse(hits: Array<{ id: string; type: string; displayName: string }>) {
  // /api/search returns SearchHitsResponse — { hits: SearchHit[] }. SearchHit
  // uses camelCase `displayName` per Story 8.1's pre-snake_case-discipline
  // exception (see packages/web/src/api/search.ts).
  return jsonResponse({
    hits: hits.map((h) => ({
      ...h,
      snippet: '',
      rank: 0,
    })),
  });
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{c}</MemoryRouter>
    </QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('SmartGroupEmbed (Story 8.5 AC #2 + #6)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    // Story 8.4 review patch P7: capture-and-restore globalThis.fetch.
    originalFetch = globalThis.fetch;
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('AC #2 + #3: kind=found → renders the SG name + live FTS5 results inline', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/smart_groups?slug=living-reppots')) {
        return Promise.resolve(
          jsonResponse({
            rows: [smartGroupDetail('Living Reppots', 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X', 'Reppot AND living')],
            match_count: 1,
          }),
        );
      }
      if (url.startsWith('/api/search')) {
        return Promise.resolve(
          searchResponse([
            { id: 'P-01HX0001000000000000000001', type: 'person', displayName: 'Otto Reppot' },
            { id: 'P-01HX0002000000000000000002', type: 'person', displayName: 'Anna Reppot' },
          ]),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(<SmartGroupEmbed slug="living-reppots" />);

    const embed = await screen.findByTestId('smart-group-embed');
    await waitFor(() => expect(embed.getAttribute('data-kind')).toBe('found'));
    expect(screen.getByText('Living Reppots')).toBeInTheDocument();
    expect(screen.getByText('Reppot AND living')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Otto Reppot')).toBeInTheDocument();
      expect(screen.getByText('Anna Reppot')).toBeInTheDocument();
    });
  });

  it('AC #6: kind=not_found → renders the "Embed not found" Alert', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/smart_groups?slug=')) {
        return Promise.resolve(jsonResponse({ rows: [], match_count: 0 }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(<SmartGroupEmbed slug="unknown-slug" />);

    const embed = await screen.findByTestId('smart-group-embed');
    await waitFor(() => expect(embed.getAttribute('data-kind')).toBe('not_found'));
    expect(embed.textContent).toMatch(/Embed not found/);
    expect(embed.textContent).toMatch(/unknown-slug/);
  });

  it('AC #6: kind=ambiguous → renders the "Embed ambiguous" Alert with the count', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/smart_groups?slug=')) {
        return Promise.resolve(
          jsonResponse({
            rows: [
              smartGroupDetail('Living Reppots', 'SG-01HX0001000000000000000001', 'q1'),
              smartGroupDetail('Living-Reppots', 'SG-01HX0002000000000000000002', 'q2'),
            ],
            match_count: 2,
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(<SmartGroupEmbed slug="living-reppots" />);

    const embed = await screen.findByTestId('smart-group-embed');
    await waitFor(() => expect(embed.getAttribute('data-kind')).toBe('ambiguous'));
    expect(embed.textContent).toMatch(/Embed ambiguous/);
    expect(embed.textContent).toMatch(/matches 2/);
  });
});

describe('SmartGroupEmbed — performance (AC #5 inline render budget)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('AC #5: renders 10 results inline within 200ms p100 over 5 warm runs', async () => {
    const hits = Array.from({ length: 10 }, (_, i) => ({
      id: `P-01HX${String(i).padStart(23, '0')}`,
      type: 'person',
      displayName: `Person ${i}`,
    }));
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/smart_groups?slug=')) {
        return Promise.resolve(
          jsonResponse({
            rows: [smartGroupDetail('Hub Group', 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X', 'foo')],
            match_count: 1,
          }),
        );
      }
      if (url.startsWith('/api/search')) {
        return Promise.resolve(searchResponse(hits));
      }
      return Promise.resolve(jsonResponse({}));
    });

    const times: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now();
      const { unmount } = renderWith(<SmartGroupEmbed slug={`hub-group-${i}`} />);
      // Wait for results to appear before measuring (this is the "render →
      // results visible" timing the AC budgets).
      await waitFor(() => {
        expect(screen.getByText('Person 0')).toBeInTheDocument();
      });
      times.push(performance.now() - start);
      unmount();
    }
    const slowest = Math.max(...times);
    // AC #5 budget: 200ms p95. Asserting p100 over 5 warm runs is tighter
    // (the max is strictly stricter than the 95th percentile). jsdom + React
    // typically lands well under 100ms; allow generous headroom for CI jitter.
    expect(slowest).toBeLessThanOrEqual(200);
  });
});
