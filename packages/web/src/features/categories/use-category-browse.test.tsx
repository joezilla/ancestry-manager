import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCategoryBrowse } from './use-category-browse';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73USECATBROWSE000000AA',
    },
  });
}

describe('useCategoryBrowse', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is disabled when tag is undefined', () => {
    renderHook(() => useCategoryBrowse(undefined), { wrapper });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fires GET /api/query with the encoded category_prefix when tag is given', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    const { result } = renderHook(
      () => useCategoryBrowse('category:family/reppot'),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('/api/query?');
    expect(url).toContain('category_prefix=category%3Afamily%2Freppot');
    expect(url).toContain('limit=200');
  });
});
