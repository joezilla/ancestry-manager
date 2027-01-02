import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePersonDetail } from './use-person-detail';
import { newRequestId } from '../../api/types';

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('usePersonDetail', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fires both entity and backlinks queries in parallel', async () => {
    const id = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse(
            {
              frontmatter: { id, type: 'person', display_name: 'Synthetic, Person A (1900–1950)' },
              body: '',
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      if (url.includes('/api/get_backlinks')) {
        return Promise.resolve(
          jsonResponse(
            // P11 review patch: Story 6.4 added required `source_tags` +
            // `matched_tags` fields to `Backlink`. Include the empty
            // arrays so the fixture matches the type shape.
            {
              backlinks: [
                {
                  source_id: 'S-01HXSOURCE00000000000000AB',
                  link_kind: 'explicit',
                  display_name: null,
                  source_tags: [],
                  matched_tags: [],
                },
              ],
            },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const { result } = renderHook(() => usePersonDetail(id), { wrapper: makeWrapper() });

    // Both fire on mount.
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));

    await waitFor(() => expect(result.current.entityQuery.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.backlinksQuery.isSuccess).toBe(true));

    expect(result.current.entityQuery.data?.data.frontmatter.display_name).toBe(
      'Synthetic, Person A (1900–1950)',
    );
    expect(result.current.backlinksQuery.data?.data.backlinks).toHaveLength(1);
  });

  it('disables both queries when id is undefined', async () => {
    const { result } = renderHook(() => usePersonDetail(undefined), { wrapper: makeWrapper() });
    // Story 35.15 — the queries say they are disabled (idle, never started), so no fetch can follow
    // (was: a 30 ms sleep before checking the spy).
    await act(async () => {});
    expect(result.current.entityQuery.fetchStatus).toBe('idle');
    expect(result.current.backlinksQuery.fetchStatus).toBe('idle');
    expect(result.current.entityQuery.isPending).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
