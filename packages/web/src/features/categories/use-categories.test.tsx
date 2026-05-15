import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCategories } from './use-categories';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73USECATEGORIES00000AA',
    },
  });
}

describe('useCategories', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns rows + total on success', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [
          { tag: 'category:family/reppot', label: 'family/reppot', count: 3 },
        ],
        total: 1,
      }),
    );
    const { result } = renderHook(() => useCategories(), { wrapper });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.total).toBe(1);
    expect(result.current.data?.rows[0]?.tag).toBe('category:family/reppot');
  });

  it('hits GET /api/categories', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderHook(() => useCategories(), { wrapper });
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalled();
    });
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('/api/categories');
  });
});
