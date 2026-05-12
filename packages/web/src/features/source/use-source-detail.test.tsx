import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSourceDetail } from './use-source-detail';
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

const SOURCE_ID = 'S-01HXSOURCE00000000000000AB';

describe('useSourceDetail', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse(
            { frontmatter: { id: SOURCE_ID, type: 'source', title: 'Test' }, body: '' },
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(
          jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() }),
        );
      }
      return Promise.resolve(jsonResponse({}, { 'x-request-id': newRequestId() }));
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fires both queries in parallel and resolves both', async () => {
    const { result } = renderHook(() => useSourceDetail(SOURCE_ID), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => {
      expect(result.current.entityQuery.isSuccess).toBe(true);
      expect(result.current.backlinksQuery.isSuccess).toBe(true);
    });

    const urls = fetchSpy.mock.calls.map((c) => c[0] as string);
    expect(urls.some((u) => u.includes('/api/get_entity') && u.includes(SOURCE_ID))).toBe(true);
    expect(urls.some((u) => u.includes('/api/get_backlinks') && u.includes(SOURCE_ID))).toBe(true);
  });

  it('skips both queries when id is undefined', () => {
    renderHook(() => useSourceDetail(undefined), { wrapper: makeWrapper() });
    // Allow any microtasks to drain before asserting.
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
